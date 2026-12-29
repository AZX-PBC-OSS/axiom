/**
 * The served application's Node process: the built client, plus the API the client talks to.
 *
 * It is the only place the two halves of the trust boundary can be executed. The device is
 * untrusted (`[ACCESS-7.1.1]`): this process decides which values a principal may read, which
 * fields it may write, and what its report says. The client receives a projection with the
 * withheld values *absent* — not hidden by CSS — it submits values with an artifact version and
 * idempotency key, and every answer it renders comes from this process. A client that sends its
 * own report hash, gate verdict or submission projection is ignored: none of those members is read.
 *
 * It serves the built `dist`, never a dev server, so what the browser runs is what was built.
 * Run it with `pnpm --dir examples/web run serve`; `pnpm e2e` starts it through Playwright.
 */
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import path from 'node:path';
import {
  canonicalizeRestricted,
  compareCodePoints,
  describeFormState,
  evaluate,
  evaluateSubmission,
  fieldKey,
  parseRestrictedJson,
  sha256HexOfBytes,
  readArtifact,
  resolveOverlay,
  sameWireValue,
  signatureBinding,
  toEvaluationEnv,
  toEvaluationInput,
  toWireValue,
  wireDeclarationOf,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  AccessOverlayRule,
  CapturedSignature,
  CompiledField,
  CoveredValue,
  CompiledSchema,
  EvaluationEnv,
  EvaluationEnvDocument,
  EvaluationInput,
  FormFieldState,
  LookupTableDocument,
  OptionItem,
  StoredSignature,
  SubmissionTrust,
  TimeslotValue,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { admitOfflineArtifact } from '@azx-pbc/axiom-runtime/cache';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { isServiceDay, nextServiceDay, serviceWindow } from './src/service-zone.js';

/** One admitted fixture: its artifact, its tables and the record it starts from. */
interface ServedFixture {
  readonly name: string;
  readonly artifact: CompiledSchema;
  readonly store: MemoryLookupStore;
  readonly values: Readonly<Record<string, WireValue>>;
  readonly context: Readonly<Record<string, unknown>>;
  readonly env: EvaluationEnv;
}

/**
 * One principal's server-side authorisation decision.
 *
 * `readable` and `writable` are this process's answers, not the client's: a field the principal
 * may not read is absent from the payload, and a field it may not write refuses the submission
 * even when the projection it was sent said otherwise. `drifted` is the deliberate inconsistency
 * the boundary test drives: the projection says writable, the policy does not.
 */
interface Principal {
  readonly name: string;
  readonly capabilities: readonly string[];
  readonly readable: (fieldId: string, fixture: string) => boolean;
  readonly writable: (fieldId: string, fixture: string) => boolean;
  readonly overlay: (fixture: ServedFixture) => AccessOverlay;
}

const WRITABLE_EVERYTHING = (): boolean => true;

/** The staff-only fields: the artifact gates one of them, and this policy withholds them all. */
const STAFF_FIELDS: ReadonlySet<string> = new Set(['f_staff_ref', 'f_staff_notes']);
/** Contact details one principal may not read. */
const AUDITOR_WITHHELD: ReadonlySet<string> = new Set(['f_email', 'f_phone']);
const CONTACT_WITHHELD: ReadonlySet<string> = AUDITOR_WITHHELD;
/** The one field whose write the `drifted` principal refuses while its projection permits it. */
const DRIFTED_REFUSAL: ReadonlySet<string> = new Set(['f_budget']);
/** The handover fields: the server holds a name it never sends, a masked case reference, and a
 * triage note it accepts but does not deliver. */
const HANDOVER_REDACTED: ReadonlySet<string> = new Set(['f_client_name']);
const HANDOVER_MASKED: ReadonlySet<string> = new Set(['f_case_ref']);
const HANDOVER_WRITE_ONLY: ReadonlySet<string> = new Set(['f_triage_note']);
/** The capability that lets a caller act as the agent on its own record. */
const AGENT_FILL: readonly string[] = ['agent_fill'];
/** The fields an agent may fill: contact and pet details, and nothing signature-covered. */
const AGENT_FILLABLE: ReadonlySet<string> = new Set([
  'f_email',
  'f_phone',
  'f_pet_name',
  'f_response_ref',
]);

/**
 * The per-fixture authourisation extras.
 *
 * Everything in this table names field ids that only some documents declare, so a fixture with
 * no entry behaves as the generic default: every declared field readable and writable, no table
 * overlay beyond the whole-record grant, and an agent that may fill whatever the record shows.
 * A fixture added to `FIXTURES` is therefore served without a line here; an entry is only needed
 * when a document wants a narrower demonstration.
 */
interface FixturePolicy {
  /** Fields the `staff_notes` capability gates. */
  readonly capabilityGated: ReadonlySet<string>;
  /** Fields the auditor may neither read nor write. */
  readonly auditorWithheld: ReadonlySet<string>;
  /** Fields the server holds and redacts on read. */
  readonly readWithheld: ReadonlySet<string>;
  /** Fields whose write the `drifted` principal refuses though its projection permits it. */
  readonly writeRefused: ReadonlySet<string>;
  /** The fields an agent may fill; `null` means every declared field. */
  readonly agentFillable: ReadonlySet<string> | null;
  /** Fields whose overlay answer is `masked`: the record holds a value the page may not show. */
  readonly masked: ReadonlySet<string>;
  /** Fields whose overlay answer is `write_only`: the record holds a value it may not deliver. */
  readonly writeOnly: ReadonlySet<string>;
}

const EMPTY_POLICY: FixturePolicy = {
  capabilityGated: new Set(),
  auditorWithheld: new Set(),
  readWithheld: new Set(),
  writeRefused: new Set(),
  agentFillable: null,
  masked: new Set(),
  writeOnly: new Set(),
};

const FIXTURE_POLICIES: Readonly<Record<string, Partial<FixturePolicy>>> = {
  signup: {
    capabilityGated: STAFF_FIELDS,
    auditorWithheld: AUDITOR_WITHHELD,
    readWithheld: CONTACT_WITHHELD,
    writeRefused: DRIFTED_REFUSAL,
    agentFillable: AGENT_FILLABLE,
  },
  // A record the backend partly holds: a client name it redacts, a case reference the overlay
  // masks, a triage note it accepts but never delivers, and a staff section the capability opens.
  // The four states are the same record served four ways, so a journey can compare them.
  'access-handover': {
    capabilityGated: STAFF_FIELDS,
    readWithheld: HANDOVER_REDACTED,
    masked: HANDOVER_MASKED,
    writeOnly: HANDOVER_WRITE_ONLY,
  },
};

function policyOf(name: string): FixturePolicy {
  const extra = FIXTURE_POLICIES[name];
  if (extra === undefined) return EMPTY_POLICY;
  return {
    capabilityGated: extra.capabilityGated ?? EMPTY_POLICY.capabilityGated,
    auditorWithheld: extra.auditorWithheld ?? EMPTY_POLICY.auditorWithheld,
    readWithheld: extra.readWithheld ?? EMPTY_POLICY.readWithheld,
    writeRefused: extra.writeRefused ?? EMPTY_POLICY.writeRefused,
    agentFillable: extra.agentFillable === undefined ? null : extra.agentFillable,
    masked: extra.masked ?? EMPTY_POLICY.masked,
    writeOnly: extra.writeOnly ?? EMPTY_POLICY.writeOnly,
  };
}

/** Which narrower read policy a principal states on top of the capability gate. */
type ReadKind = 'open' | 'auditor' | 'contact' | 'agent' | 'overlay';

/**
 * The read policy a principal's capabilities imply.
 *
 * A field the artifact gates behind a capability is unreadable to a principal the capability is
 * not granted to, whatever else that principal's policy says: two principals holding the same
 * capabilities answer the same question the same way, and the answer never widens because a
 * hand-written list forgot one of them. The per-fixture extras are the principal's own narrower
 * policy on top.
 *
 * An `overlay` read refuses every value this principal is not delivered: a masked value the page
 * shows a placeholder for, a stored `write_only` value it may accept but never deliver, a field
 * the capability gate hides, and the values this fixture's policy redacts. The payload must not
 * carry any of them (`[ACCESS-1.3.3]`), so the device learns a value exists from the projection's
 * own reason list, not from a delivered value.
 */
function readableAnswer(
  capabilities: readonly string[],
  kind: ReadKind,
  fixture: string,
): (fieldId: string) => boolean {
  const policy = policyOf(fixture);
  return (fieldId) => {
    if (!capabilities.includes('staff_notes') && policy.capabilityGated.has(fieldId)) return false;
    if (kind === 'auditor' && policy.auditorWithheld.has(fieldId)) return false;
    if (kind === 'contact' && policy.readWithheld.has(fieldId)) return false;
    if (kind === 'agent' && policy.auditorWithheld.has(fieldId)) return false;
    if (kind === 'overlay') {
      if (policy.masked.has(fieldId) || policy.writeOnly.has(fieldId)) return false;
      if (policy.readWithheld.has(fieldId)) return false;
      if (policy.capabilityGated.has(fieldId) && !capabilities.includes('staff_notes')) {
        return false;
      }
    }
    return true;
  };
}

/** Which narrower write policy a principal states. */
type WriteKind = 'everything' | 'capability' | 'auditor' | 'agent' | 'drifted' | 'overlay';

function writableAnswer(
  kind: WriteKind,
  fixture: string,
  capabilities: readonly string[],
): (fieldId: string) => boolean {
  const policy = policyOf(fixture);
  switch (kind) {
    case 'everything':
      return WRITABLE_EVERYTHING;
    case 'capability':
      return (fieldId) => !policy.capabilityGated.has(fieldId);
    case 'auditor':
      return (fieldId) => !policy.auditorWithheld.has(fieldId);
    case 'agent':
      return (fieldId) => policy.agentFillable === null || policy.agentFillable.has(fieldId);
    case 'drifted':
      return (fieldId) => !policy.writeRefused.has(fieldId);
    case 'overlay':
      // A masked or hidden field is not a write target: the page cannot show what it would
      // replace. A `write_only` one is, which is what makes the empty arm fillable, and a
      // redacted value is the server's to settle. The capability gate closes a write only to a
      // principal that does not hold it, exactly as the overlay hides the field from that one.
      return (fieldId) =>
        !policy.masked.has(fieldId) &&
        !policy.readWithheld.has(fieldId) &&
        !(policy.capabilityGated.has(fieldId) && !capabilities.includes('staff_notes'));
  }
}

/** Which overlay a principal states. */
type OverlayKind = 'whole' | 'capability' | 'auditor' | 'agent' | 'overlay';

function overlayAnswer(
  kind: OverlayKind,
  fixture: ServedFixture,
  capabilities: readonly string[],
): AccessOverlay {
  const policy = policyOf(fixture.name);
  switch (kind) {
    case 'whole':
      return wholeRecordOverlay(fixture, 'read_write');
    case 'capability':
      return wholeRecordOverlay(fixture, 'read_write', policy.capabilityGated);
    case 'auditor':
      return wholeRecordOverlay(fixture, 'read_write', policy.auditorWithheld);
    case 'agent': {
      const fillable = policy.agentFillable;
      return exactOverlay(
        fixture,
        (fieldId) => (fillable === null || fillable.has(fieldId) ? 'read_write' : 'read_only'),
        3,
      );
    }
    case 'overlay':
      return exactOverlay(
        fixture,
        (fieldId) => {
          if (policy.capabilityGated.has(fieldId) && !capabilities.includes('staff_notes')) {
            return 'hidden';
          }
          if (policy.masked.has(fieldId)) return 'masked';
          if (policy.writeOnly.has(fieldId)) return 'write_only';
          // A value the server holds and the page may read but not rewrite is the handoff arm:
          // the control states the deferral and no write is offered that the server would keep.
          if (policy.readWithheld.has(fieldId)) return 'read_only';
          return 'read_write';
        },
        1 +
          policy.masked.size +
          policy.writeOnly.size +
          policy.readWithheld.size +
          policy.capabilityGated.size,
      );
  }
}

/** The one capability these fixtures gate a field behind. */
const STAFF_NOTES: readonly string[] = ['staff_notes'];
const NO_CAPABILITIES: readonly string[] = [];

/** One principal assembled from a capability list and a read/write/overlay policy. */
function principal(
  name: string,
  capabilities: readonly string[],
  read: ReadKind,
  write: WriteKind,
  overlay: OverlayKind,
): Principal {
  return {
    name,
    capabilities,
    readable: (fieldId, fixture) => readableAnswer(capabilities, read, fixture)(fieldId),
    writable: (fieldId, fixture) => writableAnswer(write, fixture, capabilities)(fieldId),
    overlay: (fixture) => overlayAnswer(overlay, fixture, capabilities),
  };
}

const PRINCIPALS: Readonly<Record<string, Principal>> = {
  default: principal('default', STAFF_NOTES, 'open', 'everything', 'whole'),
  guest: principal('guest', NO_CAPABILITIES, 'open', 'capability', 'capability'),
  auditor: principal('auditor', STAFF_NOTES, 'auditor', 'auditor', 'auditor'),
  // Contact details are withheld on read and the overlay states them `read_only`: the page
  // states the handoff and offers no write the server would discard. The requirement is the
  // server's to settle, so the record stays submittable.
  withheld: principal('withheld', STAFF_NOTES, 'contact', 'overlay', 'overlay'),
  // The projection served to the client says `read_write`; the submission refuses this one.
  drifted: principal('drifted', STAFF_NOTES, 'open', 'drifted', 'whole'),
  // The agent holds the capability that names its act, and nothing else: the staff fields are
  // withheld from it exactly as they are from the guest, because an agent that cannot see a
  // staff field must not be sent one either. A caller without `agent_fill` may not use the route.
  agent: principal('agent', AGENT_FILL, 'agent', 'agent', 'agent'),
  // The handover record: a name the server holds and redacts, a case reference the page masks,
  // a triage note it accepts but never delivers, and a summary the respondent must write. The
  // projection names which value the server holds and which state withholds it, so the page
  // states every handoff and offers Submit for the record it can complete.
  referrer: principal('referrer', NO_CAPABILITIES, 'overlay', 'overlay', 'overlay'),
  // The same record with the staff capability: the section and its fields appear, and the
  // handoffs are otherwise identical.
  supervisor: principal('supervisor', STAFF_NOTES, 'overlay', 'overlay', 'overlay'),
};

/**
 * The demo's session cookie.
 *
 * The value is an opaque name for a session this process holds, not the principal itself: the
 * cookie carries nothing a caller can read or rewrite into another identity, and the server is
 * the only place a session becomes a principal. This process establishes *demo* sessions; it
 * does not authenticate anyone, because a demo has no accounts to log in with. The property that
 * matters is narrower and exact: a record request carries no principal of its own — no query
 * member, no body member — and the identity it acts under is resolved here, per request, from
 * the session the request names.
 */
const SESSION_COOKIE = 'axiom_demo_session';
/** A session id is this many random bytes, base64url: 43 characters, not guessable. */
const SESSION_ID_BYTES = 32;
/** The bearer spelling a background flush uses in place of the ambient cookie. */
const BEARER_SESSION = /^Bearer ([A-Za-z0-9_-]{16,200})$/;

/** One cookie's value, or `undefined` when the request carries no such cookie. */
function cookieValueOf(request: IncomingMessage, name: string): string | undefined {
  const header = request.headers.cookie;
  if (header === undefined) return undefined;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    return part.slice(separator + 1).trim();
  }
  return undefined;
}

/** The session id a bearer header names, or `undefined` when the header is not one. */
function bearerValueOf(request: IncomingMessage): string | undefined {
  const header = request.headers.authorization;
  if (header === undefined) return undefined;
  return BEARER_SESSION.exec(header)?.[1];
}

/** Every declared field, record members included. */
function visitFields(
  fields: readonly CompiledField[],
  visit: (field: CompiledField) => void,
): void {
  for (const field of fields) {
    visit(field);
    if (field.fields !== undefined) visitFields(field.fields, visit);
  }
}

/** An overlay that names every declared field, in declaration order. */
function exactOverlay(
  fixture: ServedFixture,
  accessOf: (fieldId: string) => AccessOverlayRule['access'],
  accessVersion: number,
): AccessOverlay {
  const rules: AccessOverlayRule[] = [];
  visitFields(fixture.artifact.fields, (field) => {
    rules.push({ kind: 'exact', match: field.fieldId, access: accessOf(field.fieldId) });
  });
  return { accessVersion, defaultAccess: 'read_only', rules };
}

/** An overlay that grants `access` on every field, narrowing the named ones to `hidden`. */
function wholeRecordOverlay(
  fixture: ServedFixture,
  access: 'read_write',
  hidden: ReadonlySet<string> = new Set(),
): AccessOverlay {
  return exactOverlay(
    fixture,
    (fieldId) => (hidden.has(fieldId) ? 'hidden' : access),
    hidden.size > 0 ? 1 + hidden.size : 1,
  );
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown, at: string): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) throw new Error(`${at} must be an object`);
  return value;
}

/**
 * The module the corpus list comes from, named by a variable rather than a literal.
 *
 * The Node project this file is typechecked in resolves modules with `nodenext`, while the shared
 * package is authored for a bundler that omits file extensions from relative imports. Importing
 * it as a type-visible literal would make the Node program compile the browser package's source
 * and fail on those extensions, so the list is read at run time and narrowed here. The specifier
 * is the same package export the browser imports.
 */
const SHARED_FIXTURES = '@azx-pbc/example-shared/fixtures';

/** The fixture names the shared `FIXTURES` tuple declares, in its order. */
async function fixtureNames(): Promise<readonly string[]> {
  let shared: unknown;
  try {
    shared = await import(SHARED_FIXTURES);
  } catch (error) {
    process.stderr.write(
      `axiom web: the fixture list could not be read: ${
        error instanceof Error ? error.message : 'unknown failure'
      }\n`,
    );
    return [];
  }
  if (!isRecord(shared)) return [];
  const fixtures = shared['FIXTURES'];
  if (!Array.isArray(fixtures)) return [];
  const names: string[] = [];
  for (const entry of fixtures) {
    if (!isRecord(entry)) continue;
    const name = entry['name'];
    if (typeof name === 'string' && name !== '') names.push(name);
  }
  return names;
}

/** The fixture directory, from this file's own location. */
function corpusDirectory(): string {
  return path.resolve(import.meta.dirname, '../../spec/corpus/business-process');
}

/** The one digest this device is told to expect for the artifact. */
function pinnedDigest(value: unknown, at: string): string {
  const pin = record(value, at);
  const digest = pin['artifactCanonicalSha256'];
  if (typeof digest !== 'string') throw new Error(`${at} declares no artifact hash`);
  return digest;
}

/** One fixture's committed files, admitted exactly as a client does before it reads anything. */
async function loadFixture(directory: string, name: string): Promise<ServedFixture> {
  const at = path.join(directory, name);
  const admission = readArtifact(
    parseRestrictedJson(await readFile(path.join(at, 'artifact.json'), 'utf8')),
  );
  if (!admission.ok) {
    throw new Error(`${name}/artifact.json ${admission.refusal.path}: ${admission.refusal.detail}`);
  }
  const artifact = admission.artifact;
  const pin = pinnedDigest(
    parseRestrictedJson(await readFile(path.join(at, 'fixture.json'), 'utf8')),
    `${name}/fixture.json`,
  );
  const vector = record(
    parseRestrictedJson(await readFile(path.join(at, 'vector.json'), 'utf8')),
    `${name}/vector.json`,
  );
  const input = toEvaluationInput(record(vector['input'], `${name}/vector input`));
  const env = toEvaluationEnv(vector['env']);
  const tables = await readTables(at);
  const admitted = admitOfflineArtifact({
    artifact,
    expectedSha256: pin,
    tables,
    recordDate: env.recordDate,
  });
  if (admitted.kind === 'refused') {
    throw new Error(`${name} was refused by its own pin: ${admitted.reason}`);
  }
  return {
    name,
    artifact,
    store: new MemoryLookupStore(tables),
    values: wireValues(artifact, input.values),
    context: input.context ?? {},
    env,
  };
}

/**
 * Every fixture this process can serve, keyed by the name the client asks for.
 *
 * The names are the shared `FIXTURES` tuple's; the files are the corpus directories of the same
 * name. A fixture whose files this process cannot admit is reported and skipped, so one broken
 * document does not take the demonstration down.
 */
async function loadFixtures(): Promise<Map<string, ServedFixture>> {
  const fixtures = new Map<string, ServedFixture>();
  const directory = corpusDirectory();
  for (const name of await fixtureNames()) {
    try {
      fixtures.set(name, await loadFixture(directory, name));
    } catch (error) {
      process.stderr.write(
        `axiom web: skipping ${name}: ${
          error instanceof Error ? error.message : 'the fixture could not be admitted'
        }\n`,
      );
    }
  }
  return fixtures;
}

/** A filesystem error's stable code, without assuming every thrown value has one. */
function errorCode(error: unknown): string | undefined {
  if (!(error instanceof Error) || !('code' in error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}

export async function readTables(directory: string): Promise<readonly LookupTableDocument[]> {
  try {
    const parsed = record(
      parseRestrictedJson(await readFile(path.join(directory, 'dataset.json'), 'utf8')),
      'dataset.json',
    );
    const tables = parsed['tables'];
    return Array.isArray(tables) ? (tables as readonly LookupTableDocument[]) : [];
  } catch (error) {
    // Only absence is an empty installation. Malformed JSON, an unreadable file and every other
    // failure keep their cause rather than masquerading as a device with no tables.
    if (errorCode(error) === 'ENOENT') return [];
    throw error;
  }
}

/** Canonical wire values for the fields a fixture starts with. */
function wireValues(artifact: CompiledSchema, raw: unknown): Readonly<Record<string, WireValue>> {
  const source = isRecord(raw) ? raw : {};
  const wire: Record<string, WireValue> = {};
  visitFields(artifact.fields, (field) => {
    const value = source[field.fieldId];
    if (value === undefined) return;
    wire[field.fieldId] = toWireValue(value, `$.values.${field.fieldId}`, wireDeclarationOf(field));
  });
  return wire;
}

/**
 * The values a principal may read, and the projection's two handoff lists.
 *
 * A value the principal may not read is absent from `values`, never blanked. Which list names it
 * is the projection's answer about *why*: a `redacted` entry is a value the server holds under
 * an overlay that otherwise permits a read, and a `withheld` entry is one the overlay itself
 * withholds (`masked` or a stored `write_only`). A `hidden` field appears in neither: naming a
 * value the page does not deliver is the existence oracle `[ACCESS-1.3.3]` forbids.
 */
function readableValues(
  fixture: ServedFixture,
  principal: Principal,
): {
  readonly values: Readonly<Record<string, WireValue>>;
  readonly redacted: readonly { readonly fieldId: string }[];
  readonly withheld: readonly {
    readonly fieldId: string;
    readonly reason: 'masked' | 'write_only';
  }[];
} {
  const overlay = principal.overlay(fixture);
  const resolved = resolveOverlay(fixture.artifact.fields, overlay);
  const accessOf = (fieldId: string): string =>
    resolved.entries.entries.get(fieldKey({ fieldId })) ?? overlay.defaultAccess;
  const values: Record<string, WireValue> = {};
  const redacted: { fieldId: string }[] = [];
  const withheld: { fieldId: string; reason: 'masked' | 'write_only' }[] = [];
  for (const [fieldId, value] of Object.entries(fixture.values)) {
    if (principal.readable(fieldId, fixture.name)) {
      values[fieldId] = value;
      continue;
    }
    const access = accessOf(fieldId);
    if (access === 'hidden') continue;
    if (access === 'masked' || access === 'write_only') withheld.push({ fieldId, reason: access });
    else redacted.push({ fieldId });
  }
  return { values, redacted, withheld };
}

/**
 * The environment a device evaluates in: the client tier and this principal's capability flags.
 *
 * The vector's own tier is the tier its committed report was decided at — a fixture whose report
 * settles a host table was decided at the server tier — and it is not the device's: the device is
 * always the client, and the server decides a submission at its own tier.
 */
function envOfPrincipal(fixture: ServedFixture, principal: Principal): EvaluationEnvDocument {
  const { lookup: _omitted, ...envDoc } = fixture.env;
  return { ...envDoc, tier: 'client', capabilities: principal.capabilities };
}

/** The canonical report of a record, evaluated in this process. */
function reportOf(
  fixture: ServedFixture,
  principal: Principal,
  values: Readonly<Record<string, WireValue>>,
): string {
  const input: EvaluationInput = {
    values,
    context: fixture.context,
    overlay: principal.overlay(fixture),
  };
  // A submission is decided at the server tier: the checks the device deferred are this
  // process's to settle, and the report it returns states their outcome rather than a handoff.
  const report = evaluate(fixture.artifact, input, {
    ...envOfPrincipal(fixture, principal),
    tier: 'server',
    lookup: fixture.store,
  });
  return canonicalizeRestricted(report);
}

/**
 * One window a service day offers, in service-clock minutes after midnight.
 *
 * `booked` is a window the service has already taken: the page still offers it, so a reader
 * sees what the day looks like, and the control refuses the booking rather than hiding it.
 */
interface AvailabilityWindow {
  readonly fromMinutes: number;
  readonly toMinutes: number;
  readonly booked?: true;
}

/**
 * The demonstration's availability, one rota per service day.
 *
 * The first day runs a daytime rota; the second holds a late block. Between them the served
 * domain carries a window whose UTC range ends at midnight and one that spans it, which is what
 * any service outside UTC produces and what the picker has to paint honestly. The nights are
 * stated in service time and turned into the wire's instants by the service zone.
 */
const SERVICE_ROTA: readonly (readonly AvailabilityWindow[])[] = [
  [
    { fromMinutes: 8 * 60, toMinutes: 10 * 60 },
    { fromMinutes: 10 * 60, toMinutes: 12 * 60 },
    { fromMinutes: 12 * 60, toMinutes: 14 * 60, booked: true },
    { fromMinutes: 14 * 60, toMinutes: 16 * 60 },
    { fromMinutes: 16 * 60, toMinutes: 18 * 60 },
    { fromMinutes: 18 * 60, toMinutes: 20 * 60 },
    { fromMinutes: 21 * 60, toMinutes: 23 * 60 },
  ],
  [{ fromMinutes: 22 * 60, toMinutes: 24 * 60 }],
];

/** How many windows one page carries, so a reader asks for the rest rather than waiting. */
const AVAILABILITY_PAGE_SIZE = 4;

/** Maximum number of active pagination cursors retained in memory by this demo server. */
const MAX_OPTION_CURSORS = 256;

/** Stable chronological ordering key for an offered timeslot window. */
interface SlotCursorKey {
  readonly start: string;
  readonly slotId: string;
}

/**
 * One immutable availability projection bound to the request scope that opened it.
 *
 * A page cursor names a specific position (`after`) inside this frozen list rather than a live
 * index into regenerated windows. A concurrent record write that adds, removes or moves a held
 * slot changes future fresh loads without shifting or duplicating pages for an in-flight cursor.
 */
interface OptionCursorEntry {
  readonly scope: string;
  readonly windows: readonly OptionItem<TimeslotValue>[];
  readonly after: SlotCursorKey;
}

function compareSlotKey(left: SlotCursorKey, right: SlotCursorKey): number {
  return compareCodePoints(left.start, right.start) || compareCodePoints(left.slotId, right.slotId);
}

function rememberOptionCursor(
  cursors: Map<string, OptionCursorEntry>,
  entry: OptionCursorEntry,
): string {
  const token = randomBytes(16).toString('base64url');
  if (cursors.size >= MAX_OPTION_CURSORS) {
    const oldest = cursors.keys().next().value;
    if (oldest !== undefined) cursors.delete(oldest);
  }
  cursors.set(token, entry);
  return token;
}

/** What one option request is answered with: the page the caller asked for, or its refusal. */
type OptionsAnswer =
  | {
      readonly kind: 'page';
      readonly items: readonly OptionItem<TimeslotValue>[];
      readonly nextCursor: string | null;
    }
  | { readonly kind: 'refused'; readonly reason: string; readonly detail: string };

/**
 * The service days the demonstration offers, in chronological order.
 *
 * The requested window always starts at `start`, followed by the next service day while `end`
 * still covers it. A record holding a window on another date inside `[start, end]` joins those
 * days rather than displacing earlier legal days from the requested window. A held window outside
 * `[start, end]` is deliberately not offered: the record then correctly reports it as no longer
 * available.
 */
function availabilityDays(
  start: string,
  end: string,
  held: Readonly<Record<string, WireValue>>,
): readonly string[] {
  const days: string[] = [start];
  const second = nextServiceDay(start);
  if (second <= end) days.push(second);
  const heldSlot = held['f_slot'];
  const heldDate =
    isRecord(heldSlot) && typeof heldSlot['localDate'] === 'string'
      ? heldSlot['localDate']
      : undefined;
  if (
    heldDate !== undefined &&
    isServiceDay(heldDate) &&
    heldDate >= start &&
    heldDate <= end &&
    !days.includes(heldDate)
  ) {
    days.push(heldDate);
    days.sort(compareCodePoints);
  }
  return days;
}

/**
 * Every window the served days offer, in service-clock order.
 *
 * A window's id names its place in the day's rota and the day it falls on, rather than its clock:
 * the id is part of the value the wire compares, a record that holds a window matches the offered
 * one by id as well as by its instants, and the same hours on two days are two different bookings.
 * The ids are a function of the served days alone, so they are stable for the same basis.
 */
function offeredWindows(
  days: readonly string[],
  held: TimeslotValue | undefined,
): readonly OptionItem<TimeslotValue>[] {
  const windows: OptionItem<TimeslotValue>[] = [];
  for (const [index, day] of days.entries()) {
    // Reordering days to put a booking first must not move that booking to another rota. When one
    // of the rotas contains the exact held value, it is the rota that admitted this booking; other
    // days keep their existing position in the served sequence.
    const admitting =
      held?.localDate === day
        ? SERVICE_ROTA.find((rota) =>
            rota.some((window, windowIndex) =>
              sameWireValue(
                serviceWindow({
                  slotId: `slot_${String(windowIndex + 1)}_${day}`,
                  localDate: day,
                  fromMinutes: window.fromMinutes,
                  toMinutes: window.toMinutes,
                }),
                held,
              ),
            ),
          )
        : undefined;
    for (const [windowIndex, window] of (admitting ?? SERVICE_ROTA[index] ?? []).entries()) {
      windows.push({
        value: serviceWindow({
          slotId: `slot_${String(windowIndex + 1)}_${day}`,
          localDate: day,
          fromMinutes: window.fromMinutes,
          toMinutes: window.toMinutes,
        }),
        // The artifact declares no message key for a host-offered slot, so the host states none
        // and the control prints the value's own text.
        labelKey: '',
        ...(window.booked === true ? { available: false } : {}),
      });
    }
  }
  return windows;
}

/** The held booking, whose four members the server admitted with the record that carries it. */
function heldTimeslotOf(held: Readonly<Record<string, WireValue>>): TimeslotValue | undefined {
  const slot = held['f_slot'];
  if (!isRecord(slot)) return undefined;
  const { slotId, localDate, start, end } = slot;
  if (
    typeof slotId !== 'string' ||
    typeof localDate !== 'string' ||
    typeof start !== 'string' ||
    typeof end !== 'string'
  ) {
    return undefined;
  }
  return { slotId, localDate, start, end };
}

/**
 * The complete, chronologically ordered availability projection for one requested window.
 *
 * A held booking inside the requested days stays offered with its admitted rota (or joins the
 * domain directly when regeneration did not already include it), without displacing earlier legal
 * days in `[start, end]`.
 */
function windowProjection(
  start: string,
  end: string,
  held: Readonly<Record<string, WireValue>>,
): readonly OptionItem<TimeslotValue>[] {
  const days = availabilityDays(start, end, held);
  const heldWindow = heldTimeslotOf(held);
  const offered = offeredWindows(days, heldWindow);
  const heldIsOffered =
    heldWindow !== undefined && offered.some((item) => sameWireValue(item.value, heldWindow));
  const windows =
    heldWindow !== undefined && days.includes(heldWindow.localDate) && !heldIsOffered
      ? offered.filter((item) => item.value.slotId !== heldWindow.slotId)
      : [...offered];
  if (heldWindow !== undefined && days.includes(heldWindow.localDate) && !heldIsOffered) {
    windows.push({ value: heldWindow, labelKey: '' });
  }
  windows.sort((left, right) => compareSlotKey(left.value, right.value));
  return windows;
}

/**
 * The options the host offers for one source, one page at a time.
 *
 * A `timeslot` source is answered from the window the caller states, which is what makes the
 * request count meaningful: a journey can assert one load for a changed field and none for an
 * unrelated one. Cursors advance over an immutable projection of the requested window using
 * stable `(start, slotId)` keys rather than live array indices, so a concurrent record write
 * never skips or duplicates options. A cursor this process never issued for the same scope is
 * refused rather than answered with the first page.
 */
function optionsFor(
  sourceId: string,
  query: URLSearchParams,
  held: Readonly<Record<string, WireValue>>,
  cursors: Map<string, OptionCursorEntry>,
  scopeKey: string,
): OptionsAnswer {
  if (sourceId !== 's_availability') {
    return { kind: 'refused', reason: 'unknown_source', detail: `${sourceId} has no host source` };
  }
  // A field whose declared dependencies the form does not hold yet asks for nothing: the picker
  // states that the domain is unanswered rather than offering a window it cannot place.
  const start = query.get('start') ?? '';
  const end = query.get('end') ?? '';
  if (start === '' || end === '') {
    return { kind: 'page', items: [], nextCursor: null };
  }
  if (!isServiceDay(start) || !isServiceDay(end) || start > end) {
    return {
      kind: 'refused',
      reason: 'invalid_window',
      detail: 'the requested window is not an ordered pair of civil dates',
    };
  }
  const scope = `${sourceId}\u0000${scopeKey}\u0000${start}\u0000${end}`;
  const cursor = query.get('cursor');
  let windows: readonly OptionItem<TimeslotValue>[];
  let remaining: readonly OptionItem<TimeslotValue>[];
  if (cursor === null) {
    windows = windowProjection(start, end, held);
    remaining = windows;
  } else {
    const entry = cursors.get(cursor);
    if (entry === undefined || entry.scope !== scope) {
      return { kind: 'refused', reason: 'unknown_cursor', detail: 'this page was never issued' };
    }
    windows = entry.windows;
    remaining = windows.filter((item) => compareSlotKey(item.value, entry.after) > 0);
  }
  const items = remaining.slice(0, AVAILABILITY_PAGE_SIZE);
  const last = items[items.length - 1];
  const nextCursor =
    remaining.length > AVAILABILITY_PAGE_SIZE && last !== undefined
      ? rememberOptionCursor(cursors, {
          scope,
          windows,
          after: { start: last.value.start, slotId: last.value.slotId },
        })
      : null;
  return { kind: 'page', items, nextCursor };
}

/** One field in the agent's answer: what it is, whether it may be filled, and its value. */
export interface AgentFieldAnswer {
  readonly fieldId: string;
  readonly fillable: boolean;
  readonly value?: WireValue;
}

/**
 * The fields an agent's answer carries.
 *
 * A value appears only for a field the record shows this principal. `visible` is the artifact's
 * answer about what this record shows — a `visible` rule that failed for a principal without the
 * capability, or a branch this record did not take — and a host whose own readability list
 * disagrees must not turn that into a disclosure. The field is still named, so the agent knows it
 * exists and whether it may fill it.
 */
export function agentFieldsOf(fields: readonly FormFieldState[]): readonly AgentFieldAnswer[] {
  return fields.map((field) => ({
    fieldId: field.fieldId,
    fillable: field.fillable,
    ...(field.visible && field.value.kind === 'value' ? { value: field.value.value } : {}),
  }));
}

/** One running server: the port it listens on, what it holds, and how to stop it. */
export interface RunningServer {
  readonly url: string;
  /**
   * The media ids this process still stores.
   *
   * A cancelled upload never learns the id its bytes would have been given, so a caller outside
   * the process has no route to ask about it. The handle reports what the store retains, which is
   * how the demo proves an abandoned upload left nothing behind.
   */
  readonly retainedMediaIds: () => readonly string[];
  readonly close: () => Promise<void>;
}

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

/** ASCII text at an offset, for the container formats a recording produces. */
function asciiAt(bytes: Buffer, start: number, length: number): string {
  return bytes.subarray(start, start + length).toString('ascii');
}

/** Whether the bytes contain one ASCII marker anywhere in the head of the file. */
function hasAscii(bytes: Buffer, marker: string): boolean {
  return bytes.subarray(0, Math.min(bytes.length, 65_536)).includes(Buffer.from(marker, 'ascii'));
}

/** Whether the bytes are an EBML/WebM container. */
function looksLikeWebm(bytes: Buffer): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3 &&
    hasAscii(bytes, 'webm')
  );
}

/** Whether a WebM or MP4 container carries a video track, rather than audio alone. */
function hasVideoTrack(bytes: Buffer): boolean {
  return [
    'V_VP8',
    'V_VP9',
    'V_AV1',
    'V_MPEG4/ISO/AVC',
    'avc1',
    'hvc1',
    'hev1',
    'vp09',
    'av01',
  ].some((marker) => hasAscii(bytes, marker));
}

/** Whether the bytes are an ISO base media file (MP4 or QuickTime). */
function looksLikeMp4(bytes: Buffer): boolean {
  return bytes.length >= 12 && asciiAt(bytes, 4, 4) === 'ftyp';
}

/** Whether the bytes are an MPEG audio frame or an ID3-tagged MP3. */
function looksLikeMp3(bytes: Buffer): boolean {
  if (bytes.length >= 3 && asciiAt(bytes, 0, 3) === 'ID3') return true;
  return (
    bytes.length >= 2 &&
    bytes[0] === 0xff &&
    (bytes[1] === undefined ? false : (bytes[1] & 0xe0) === 0xe0)
  );
}

/**
 * The types this process is willing to store and serve, each confirmed from the bytes.
 *
 * The caller's `Content-Type` is a claim, not a fact: it may say `image/png` over an HTML
 * document, and reflecting it back would make this route serve a document the browser then
 * executes. The table below is the whole allowlist, and SVG is deliberately absent because it
 * can carry script. Bytes matching no signature are refused at the boundary rather than stored
 * and served as `application/octet-stream`.
 *
 * The container entries are ordered most-specific first: a WebM with a video track is
 * `video/webm`, the same container without one is `audio/webm`, and an MP4 with a video codec
 * is `video/mp4` rather than the audio type its soundtrack would also satisfy.
 */
const CONFIRMED_TYPES: readonly {
  readonly mime: string;
  readonly matches: (bytes: Buffer) => boolean;
}[] = [
  {
    mime: 'image/png',
    matches: (bytes) =>
      bytes.length >= 8 &&
      bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  {
    mime: 'image/jpeg',
    matches: (bytes) =>
      bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  },
  {
    mime: 'image/gif',
    matches: (bytes) =>
      bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii')),
  },
  {
    mime: 'image/webp',
    matches: (bytes) =>
      bytes.length >= 12 &&
      bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
      bytes.subarray(8, 12).toString('ascii') === 'WEBP',
  },
  {
    mime: 'application/pdf',
    matches: (bytes) => bytes.length >= 5 && bytes.subarray(0, 5).toString('ascii') === '%PDF-',
  },
  {
    mime: 'video/webm',
    matches: (bytes) => looksLikeWebm(bytes) && hasVideoTrack(bytes),
  },
  {
    mime: 'audio/webm',
    matches: (bytes) => looksLikeWebm(bytes),
  },
  {
    mime: 'video/quicktime',
    matches: (bytes) => looksLikeMp4(bytes) && asciiAt(bytes, 8, 4) === 'qt  ',
  },
  {
    mime: 'video/mp4',
    matches: (bytes) => looksLikeMp4(bytes) && hasVideoTrack(bytes),
  },
  {
    mime: 'audio/mp4',
    matches: (bytes) => looksLikeMp4(bytes),
  },
  {
    mime: 'audio/ogg',
    matches: (bytes) => bytes.length >= 4 && asciiAt(bytes, 0, 4) === 'OggS',
  },
  {
    mime: 'audio/wav',
    matches: (bytes) =>
      bytes.length >= 12 && asciiAt(bytes, 0, 4) === 'RIFF' && asciiAt(bytes, 8, 4) === 'WAVE',
  },
  {
    mime: 'audio/mpeg',
    matches: (bytes) => looksLikeMp3(bytes),
  },
];

/** The one type the stored bytes confirm, or `undefined` when none does. */
function confirmedMimeOf(bytes: Buffer): string | undefined {
  return CONFIRMED_TYPES.find((entry) => entry.matches(bytes))?.mime;
}

/** Whether a wire value (or an array of them) carries the media reference `mediaId`. */
function referencesMedia(value: unknown, mediaId: string): boolean {
  if (Array.isArray(value)) return value.some((entry) => referencesMedia(entry, mediaId));
  if (!isRecord(value)) return false;
  if (value['id'] === mediaId && typeof value['mime'] === 'string') return true;
  return Object.values(value).some((entry) => referencesMedia(entry, mediaId));
}

/**
 * The built client, served from `dist` — never through a dev server.
 *
 * A source map is a build-time verification artifact, not a served file. The bundle check reads
 * it from disk to learn which modules were assembled; a response carrying one would hand the
 * application's sources to anyone who asks, and the map is larger than the bundle it describes.
 */
async function serveStatic(
  root: string,
  pathname: string,
  response: ServerResponse,
): Promise<void> {
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\//, '');
  const file = path.join(root, relative);
  // The boundary is the root as a directory, not a prefix: a sibling named `dist-evil` extends
  // the text of a root called `dist` without being inside it.
  const inside = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (!file.startsWith(inside)) {
    response.writeHead(403).end();
    return;
  }
  if (path.extname(file) === '.map') {
    response.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(file);
    response.writeHead(200, {
      'content-type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream',
    });
    response.end(path.extname(file) === '.html' ? markServed(body.toString('utf8')) : body);
  } catch (error) {
    const code = errorCode(error);
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
    // A missing asset is not a client-side route: returning HTML here hides the failed load.
    if (path.extname(file) !== '') {
      response.writeHead(404).end();
      return;
    }
    const shell = await readFile(path.join(root, 'index.html'), 'utf8');
    response.writeHead(200, { 'content-type': CONTENT_TYPES['.html'] ?? 'text/html' });
    response.end(markServed(shell));
  }
}

/**
 * Marks the shell this process serves, so the client knows synchronously that an API is behind it.
 *
 * The static build has no such marker and evaluates offline; that difference is the only thing
 * the client reads to choose a path, and it is a fact about how the page was served rather than a
 * guess made after a failed request.
 */
function markServed(shell: string): string {
  return shell.replace('</head>', '<meta name="axiom-api" content="/api" />\n  </head>');
}

function json(response: ServerResponse, status: number, body: unknown): void {
  // Every JSON answer is one session's projection. `no-store` keeps a browser HTTP cache from
  // replaying it to another session on the same origin — the same cross-principal leak the
  // service worker no longer creates, one layer down.
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

/**
 * A request body, read through the runtime's restricted JSON reader.
 *
 * The reader is the one a client's bytes cross: duplicate members, a non-integer number and the
 * profile's other refusals are answered here rather than becoming a `JSON.parse` last-one-wins
 * document. A body that is not JSON, or not an object, is a refusal the handler returns as a 400.
 */
type ParsedBody =
  | { readonly kind: 'body'; readonly body: Readonly<Record<string, unknown>> }
  | { readonly kind: 'refused'; readonly detail: string };

async function readJsonBody(request: IncomingMessage): Promise<ParsedBody> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  if (text === '') return { kind: 'refused', detail: 'the request carries no body' };
  try {
    const parsed = parseRestrictedJson(text);
    if (!isRecord(parsed)) return { kind: 'refused', detail: 'the body must be a JSON object' };
    return { kind: 'body', body: parsed };
  } catch (error) {
    return {
      kind: 'refused',
      detail: error instanceof Error ? error.message : 'the body is not restricted JSON',
    };
  }
}

/**
 * The values one submission carries, or the member that is not one the artifact declares.
 *
 * A client's body is untrusted, so an undeclared member is refused by name rather than dropped:
 * silently ignoring it lets a client bug submit a body that omits every real value, and the
 * merge then reads the omission as a deletion. A declared member whose value the wire cannot
 * carry is refused the same way, with the field it names.
 */
type SubmittedValues =
  | { readonly kind: 'values'; readonly values: Readonly<Record<string, WireValue>> }
  | {
      readonly kind: 'refused';
      readonly reason: 'undeclared_value' | 'invalid_value';
      readonly fieldId: string;
      readonly detail: string;
    };

function submittedValues(
  artifact: CompiledSchema,
  raw: Readonly<Record<string, unknown>>,
): SubmittedValues {
  const declarations = new Map<string, CompiledField>();
  visitFields(artifact.fields, (field) => {
    declarations.set(field.fieldId, field);
  });
  const values: Record<string, WireValue> = {};
  for (const [fieldId, value] of Object.entries(raw)) {
    const declaration = declarations.get(fieldId);
    if (declaration === undefined) {
      return {
        kind: 'refused',
        reason: 'undeclared_value',
        fieldId,
        detail: `${fieldId} is not a field the artifact declares`,
      };
    }
    try {
      values[fieldId] = toWireValue(value, `$.values.${fieldId}`, wireDeclarationOf(declaration));
    } catch (error) {
      return {
        kind: 'refused',
        reason: 'invalid_value',
        fieldId,
        detail: error instanceof Error ? error.message : 'the value is not a wire value',
      };
    }
  }
  return { kind: 'values', values };
}

/** Maximum number of sealed submissions retained in memory, evicting the oldest first. */
const MAX_STORED_SUBMISSIONS = 256;

/** The allow-list one client id must satisfy on both write routes and queue status reads. */
const CLIENT_ID_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/;

function isClientId(value: unknown): value is string {
  return typeof value === 'string' && CLIENT_ID_PATTERN.test(value);
}

/** Decodes one status-route segment; malformed escapes are invalid ids, not server failures. */
function clientIdFromPath(segment: string | undefined): string | undefined {
  if (segment === undefined) return undefined;
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
}

/** One sealed record's process-named facts, held only in memory. */
interface StoredRecord {
  readonly id: string;
  readonly submittedAt: string;
  readonly status: string;
  readonly reportHash: string;
  readonly behaviorHash: string;
}

/** One sealed submission in the shared bounded ledger, keyed by the device's client id. */
interface SealedSubmission {
  readonly principal: string;
  readonly fixture: string;
  readonly artifactVersion: number;
  readonly fingerprint: string;
  readonly report: string;
  readonly record: StoredRecord;
}

/** The record facts a client may read without the report. */
interface PublicRecord {
  readonly id: string;
  readonly fixture: string;
  readonly principal: string;
  readonly submittedAt: string;
  readonly status: string;
  readonly reportHash: string;
  readonly behaviorHash: string;
}

function publicRecordOf(sealed: SealedSubmission): PublicRecord {
  return {
    id: sealed.record.id,
    fixture: sealed.fixture,
    principal: sealed.principal,
    submittedAt: sealed.record.submittedAt,
    status: sealed.record.status,
    reportHash: sealed.record.reportHash,
    behaviorHash: sealed.record.behaviorHash,
  };
}

/** Inserts one sealed submission, evicting the oldest entry when the cap is reached. */
function rememberSubmission(
  ledger: Map<string, SealedSubmission>,
  clientId: string,
  sealed: SealedSubmission,
): void {
  if (ledger.size >= MAX_STORED_SUBMISSIONS) {
    const oldest = ledger.keys().next().value;
    if (oldest !== undefined) ledger.delete(oldest);
  }
  ledger.set(clientId, sealed);
}

/**
 * The stable identity of one submission intent: fixture, artifact version and values with the
 * declared signature field omitted, because a queued retry recaptures the signature the signer
 * issues on every attempt.
 */
function submissionFingerprint(
  fixture: ServedFixture,
  artifactVersion: unknown,
  values: Readonly<Record<string, unknown>>,
): string {
  const signatureFieldId = signatureFieldOf(fixture.artifact)?.fieldId;
  const fingerprinted = Object.fromEntries(
    Object.entries(values).filter(([fieldId]) => fieldId !== signatureFieldId),
  );
  const text = canonicalizeRestricted({
    fixture: fixture.name,
    // An absent version has no restricted-JSON form; null keeps the fingerprint total and the
    // fresh-key version check still refuses the request.
    artifactVersion: artifactVersion ?? null,
    values: fingerprinted,
  });
  return sha256HexOfBytes(Buffer.from(text, 'utf8'));
}

/** The verdict and the two hashes a sealed report states, or the fallbacks it could not. */
function reportFactsOf(report: string): {
  readonly status: string;
  readonly reportHash: string;
  readonly behaviorHash: string;
} {
  let parsed: unknown;
  try {
    parsed = parseRestrictedJson(report);
  } catch {
    parsed = undefined;
  }
  if (!isRecord(parsed)) return { status: 'UNKNOWN', reportHash: '', behaviorHash: '' };
  const status = parsed['status'];
  const reportHash = parsed['reportHash'];
  const behaviorHash = parsed['behaviorHash'];
  return {
    status: typeof status === 'string' ? status : 'UNKNOWN',
    reportHash: typeof reportHash === 'string' ? reportHash : '',
    behaviorHash: typeof behaviorHash === 'string' ? behaviorHash : '',
  };
}

/** What a submission or a report request decided. */
type SubmissionDecision =
  | { readonly kind: 'report'; readonly report: string }
  | { readonly kind: 'refused'; readonly status: number; readonly body: unknown };

/**
 * The values a submission leaves behind.
 *
 * A submission is a diff against the record this process holds: a field the client could not
 * read keeps the server's value (it never saw one), as does one it may not write — omission is a
 * write too. A readable, writable field it did not send is absent from its record, and
 * everything it sent replaces what was there.
 */
function mergedValues(
  fixture: ServedFixture,
  principal: Principal,
  held: Readonly<Record<string, WireValue>>,
  sent: Readonly<Record<string, WireValue>>,
): Record<string, WireValue> {
  const merged: Record<string, WireValue> = {};
  for (const [fieldId, value] of Object.entries(held)) {
    if (!principal.readable(fieldId, fixture.name) || !principal.writable(fieldId, fixture.name)) {
      merged[fieldId] = value;
    } else {
      const replacement = sent[fieldId];
      if (replacement !== undefined) merged[fieldId] = replacement;
    }
  }
  for (const [fieldId, value] of Object.entries(sent)) merged[fieldId] = value;
  return merged;
}

/**
 * One submission body decided: the report this process seals, or the refusal the caller repairs.
 *
 * Only `values` is read. A client-supplied report, hash, gate verdict or projection is not a
 * decision this process accepts. The body crosses the wire boundary once, before anything reads
 * it: an undeclared member or a value the declaration does not admit is a refusal the caller can
 * repair, never a 500 and never a silent omission the merge would read as a deletion.
 */
function decideSubmission(
  fixture: ServedFixture,
  principal: Principal,
  held: Readonly<Record<string, WireValue>>,
  body: Readonly<Record<string, unknown>>,
  signatures: readonly CapturedSignature[],
  mode: 'preview' | 'store',
): SubmissionDecision {
  const submitted = isRecord(body['values']) ? body['values'] : {};
  const read = submittedValues(fixture.artifact, submitted);
  if (read.kind === 'refused') {
    return {
      kind: 'refused',
      status: 400,
      body: {
        refused: {
          reason: read.reason,
          fieldId: read.fieldId,
          detail: read.detail,
          by: 'server',
        },
      },
    };
  }
  const sent = read.values;
  for (const fieldId of Object.keys(sent)) {
    if (!principal.writable(fieldId, fixture.name)) {
      return {
        kind: 'refused',
        status: 403,
        body: { refused: { reason: 'write_forbidden', fieldId, by: 'server' } },
      };
    }
  }
  const values = mergedValues(fixture, principal, held, sent);
  if (mode === 'preview') {
    // The Report view asks what this record would decide, including when it would be refused:
    // a preview is not a store, and showing the trial report is the point of the view.
    return { kind: 'report', report: reportOf(fixture, principal, values) };
  }
  const input: EvaluationInput = {
    values,
    context: fixture.context,
    overlay: principal.overlay(fixture),
  };
  // The door's authority is what only this process states; the record is the body, never a
  // member here. The table store travels on the authority, not the environment: the door reads
  // `authority.lookup` and refuses a `lookup` member in the environment.
  const authority = {
    context: fixture.context,
    overlay: principal.overlay(fixture),
    lookup: fixture.store,
  };
  const doorEnv: EvaluationEnvDocument = {
    ...envOfPrincipal(fixture, principal),
    tier: 'server',
  };
  const env: EvaluationEnv = {
    ...envOfPrincipal(fixture, principal),
    tier: 'server',
    lookup: fixture.store,
  };
  // The verdict is this process's own answer, not the device's claim. A record the server
  // cannot submit is refused with the blockers it found, and nothing is sealed: a FAIL report
  // in the store is a decision the record did not earn.
  const state = describeFormState(fixture.artifact, input, env);
  if (state.verdict !== 'SUBMIT') {
    return {
      kind: 'refused',
      status: 409,
      body: {
        refused: {
          reason: 'not_submittable',
          verdict: state.verdict,
          blockers: state.blockers,
          undetermined: state.undeterminedChecks,
          by: 'server',
        },
      },
    };
  }
  // Signature verification is the runtime's own door: the capture list is this process's, and
  // a body signature that matches none of it is a claim rather than a capture. An artifact
  // that declares no signature needs only the write authority already checked above.
  const trust: SubmissionTrust =
    signatureFieldOf(fixture.artifact) === undefined
      ? {
          kind: 'trusted-host',
          reason: 'the server resolved this principal and its writes before evaluating the body',
        }
      : { kind: 'verified', signatures };
  const evaluation = evaluateSubmission(fixture.artifact, { values }, doorEnv, authority, trust);
  if (evaluation.outcome === 'refused') {
    return {
      kind: 'refused',
      status: 400,
      body: {
        refused: { reason: 'verification_failed', refusal: evaluation.refusal, by: 'server' },
      },
    };
  }
  return { kind: 'report', report: canonicalizeRestricted(evaluation.report) };
}

/** The members a stored signature verification reads, narrowed from a record value. */
function storedSignatureOfValue(value: unknown): StoredSignature | undefined {
  if (!isRecord(value)) return undefined;
  const coveredTargets = value['coveredTargets'];
  const schemaVersion = value['schemaVersion'];
  const dataHash = value['dataHash'];
  if (!Array.isArray(coveredTargets)) return undefined;
  const targets: { readonly fieldId: string; readonly rowKey?: string | number }[] = [];
  for (const target of coveredTargets) {
    if (!isRecord(target) || typeof target['fieldId'] !== 'string') return undefined;
    const rowKey = target['rowKey'];
    targets.push(
      typeof rowKey === 'string' || typeof rowKey === 'number'
        ? { fieldId: target['fieldId'], rowKey }
        : { fieldId: target['fieldId'] },
    );
  }
  if (typeof schemaVersion !== 'number' || typeof dataHash !== 'string') return undefined;
  return { coveredTargets: targets, schemaVersion, dataHash };
}

/**
 * The server. Every route answers from this process's own decisions; nothing a request carries is
 * trusted as a decision.
 */
export async function createServedServer(options: {
  readonly root: string;
  readonly port?: number;
}): Promise<RunningServer> {
  const fixtures = await loadFixtures();

  /** Requests one option source received, per source: the journey's counting instrument. */
  const optionRequests = new Map<string, number>();

  /** Active option pagination cursors, each pinned to the window projection that issued it. */
  const optionCursors = new Map<string, OptionCursorEntry>();

  /**
   * Values written by an agent, which the browser then reads back.
   *
   * The hand-off is over HTTP: an agent fills one field, the server owns the change, and the
   * browser's next read of the record carries it. Nothing about the fill comes from the agent's
   * own claim of what the record is. The writes are keyed by fixture and caller: an agent acting
   * for one principal edits that principal's record, never a record every principal shares.
   */
  const agentWrites = new Map<string, Record<string, WireValue>>();

  /** The demo's sessions: opaque ids this process issued, and the principal each names. */
  const sessions = new Map<string, string>();

  const issueSession = (principal: Principal): string => {
    const id = randomBytes(SESSION_ID_BYTES).toString('base64url');
    sessions.set(id, principal.name);
    return id;
  };

  /**
   * The session a request names, and the principal it resolves to.
   *
   * A bearer session, when present, wins over the ambient cookie: that is what lets a background
   * flush state the principal its record belongs to without touching the browser's session. Both
   * spellings name an id this process issued; neither carries a principal the caller can choose.
   */
  const resolved = (
    id: string | undefined,
  ): { readonly id: string; readonly principal: Principal } | undefined => {
    if (id === undefined) return undefined;
    const name = sessions.get(id);
    const principal = name === undefined ? undefined : PRINCIPALS[name];
    return principal === undefined ? undefined : { id, principal };
  };

  const sessionOf = (request: IncomingMessage): ReturnType<typeof resolved> => {
    const bearer = bearerValueOf(request);
    // A stated bearer session is authoritative. Falling back to the cookie when it does not
    // resolve would let a failed background flush quietly become the tab's principal, which is
    // the swap this route exists to prevent.
    if (bearer !== undefined) return resolved(bearer);
    return resolved(cookieValueOf(request, SESSION_COOKIE));
  };

  /** Signatures this process has captured, numbered so each one names itself. */
  let capturedSignatures = 0;
  /**
   * The captures this process issued, by fixture, principal and signature field.
   *
   * The store verifies a submitted signature against one of these — or against the signature
   * already in the record this process holds. A body signature that matches neither is a claim,
   * not a capture, and is refused before anything is sealed.
   */
  const captures = new Map<string, StoredSignature[]>();
  const captureKeyOf = (fixture: ServedFixture, principal: Principal, fieldId: string): string =>
    `${fixture.name}\u0000${principal.name}\u0000${fieldId}`;
  const recordCapture = (
    fixture: ServedFixture,
    principal: Principal,
    fieldId: string,
    signature: StoredSignature,
  ): void => {
    const key = captureKeyOf(fixture, principal, fieldId);
    const held = captures.get(key) ?? [];
    held.push(signature);
    captures.set(key, held);
  };

  /**
   * The sealed submissions this process holds, keyed by the device's client id.
   *
   * One insertion-ordered map is the idempotency ledger, the records list, the record detail and
   * the queue status at once: memory only, gone when the process stops, and bounded so it cannot
   * grow without limit. The oldest entry is evicted first; refusals never enter it.
   */
  const ledger = new Map<string, SealedSubmission>();
  /**
   * Photo bytes for this process only; the wire carries the reference, never the file.
   *
   * The id is random rather than a sequence, and each record names the principal that captured
   * it, because the bytes are a per-principal resource: a sequential id is an existence oracle,
   * and an unowned blob is readable by whoever guesses it.
   */
  const media = new Map<
    string,
    { readonly bytes: Buffer; readonly mime: string; readonly owner: string }
  >();
  let recordSequence = 0;

  /** Seals one evaluated report into a record this process names, without storing it yet. */
  const sealRecord = (report: string): StoredRecord => {
    recordSequence += 1;
    const facts = reportFactsOf(report);
    return {
      id: `rec_${String(recordSequence)}`,
      submittedAt: new Date().toISOString(),
      status: facts.status,
      reportHash: facts.reportHash,
      behaviorHash: facts.behaviorHash,
    };
  };

  /**
   * The signatures this process may accept for one record.
   *
   * Two sources, both the server's: the signature already present in the record it holds (a
   * seed or a previous capture), and every capture this process issued for this fixture and
   * principal. A signature the device invented matches neither.
   */
  const signaturesFor = (
    fixture: ServedFixture,
    principal: Principal,
    held: Readonly<Record<string, WireValue>>,
  ): readonly CapturedSignature[] => {
    const accepted: CapturedSignature[] = [];
    visitFields(fixture.artifact.fields, (field) => {
      if (field.covers === undefined || field.covers.length === 0) return;
      const ref = { fieldId: field.fieldId };
      // Issued captures first: the door takes the first capture for a binding, and a server
      // capture is the authoritative one when a stale blob sits in the record it holds.
      for (const capture of captures.get(captureKeyOf(fixture, principal, field.fieldId)) ?? []) {
        accepted.push({ ref, signature: capture });
      }
      const stored = storedSignatureOfValue(held[field.fieldId]);
      if (stored !== undefined) accepted.push({ ref, signature: stored });
    });
    return accepted;
  };

  /**
   * The principal this request acts for.
   *
   * It is the session this process issued, never a query or body member. `?principal=…` is not
   * read here: a request that carries no session is the default principal's request, and one
   * that names a principal it has no session for is exactly that. What a caller cannot do is
   * state an identity on the request that reads or writes someone's record.
   */
  const principalOf = (request: IncomingMessage): Principal =>
    sessionOf(request)?.principal ?? (PRINCIPALS['default'] as Principal);

  const fixtureOf = (name: string): ServedFixture => {
    const fixture = fixtures.get(name);
    if (fixture === undefined) throw new Error(`unknown fixture ${name}`);
    return fixture;
  };

  /** The key an agent's write is held under: one caller's record of one fixture. */
  const agentWritesKeyOf = (fixture: ServedFixture, principal: Principal): string =>
    `${fixture.name}\u0000${principal.name}`;

  /** One fixture with the writes this principal's agent holds applied. */
  const currentValues = (
    fixture: ServedFixture,
    principal: Principal,
  ): Readonly<Record<string, WireValue>> => ({
    ...fixture.values,
    ...(agentWrites.get(agentWritesKeyOf(fixture, principal)) ?? {}),
  });

  /**
   * Decides one submission posted to either write route.
   *
   * Both routes share this path so a retried intent sees one ledger and one set of conflicts,
   * whatever route carried its first attempt. The body has already been read through restricted
   * JSON; from here through the ledger insert there is no `await`, so the first request with a
   * key inserts before yielding and a concurrent request with the same key replays that entry.
   */
  const handleSubmission = (
    response: ServerResponse,
    principal: Principal,
    fixtureName: unknown,
    body: Readonly<Record<string, unknown>>,
  ): void => {
    const clientId = body['clientId'];
    if (!isClientId(clientId)) {
      json(response, 400, { refused: { reason: 'invalid_client_id', by: 'server' } });
      return;
    }
    const values = body['values'];
    if (!isRecord(values)) {
      json(response, 400, {
        refused: { reason: 'invalid_body', detail: 'values must be an object', by: 'server' },
      });
      return;
    }
    const fixture = typeof fixtureName === 'string' ? fixtures.get(fixtureName) : undefined;
    if (fixture === undefined) {
      json(response, 404, { refused: { reason: 'unknown_fixture', by: 'server' } });
      return;
    }
    const artifactVersion = body['artifactVersion'];
    const fingerprint = submissionFingerprint(fixture, artifactVersion, values);
    const held = ledger.get(clientId);
    if (held !== undefined) {
      if (held.principal !== principal.name) {
        json(response, 409, { refused: { reason: 'client_id_conflict', by: 'server' } });
        return;
      }
      if (held.fingerprint !== fingerprint) {
        json(response, 409, { refused: { reason: 'client_id_payload_conflict', by: 'server' } });
        return;
      }
      json(response, 200, {
        report: held.report,
        by: 'server',
        record: publicRecordOf(held),
        duplicate: true,
      });
      return;
    }
    if (
      typeof artifactVersion !== 'number' ||
      !Number.isInteger(artifactVersion) ||
      artifactVersion !== fixture.artifact.schemaVersion
    ) {
      json(response, 409, {
        refused: {
          reason: 'artifact_version_mismatch',
          expected: fixture.artifact.schemaVersion,
          offered: typeof artifactVersion === 'number' ? artifactVersion : 'absent',
          by: 'server',
        },
      });
      return;
    }
    const heldValues = currentValues(fixture, principal);
    const decision = decideSubmission(
      fixture,
      principal,
      heldValues,
      { values },
      signaturesFor(fixture, principal, heldValues),
      'store',
    );
    if (decision.kind === 'refused') {
      json(response, decision.status, decision.body);
      return;
    }
    const stored = sealRecord(decision.report);
    const sealed: SealedSubmission = {
      principal: principal.name,
      fixture: fixture.name,
      artifactVersion,
      fingerprint,
      report: decision.report,
      record: stored,
    };
    rememberSubmission(ledger, clientId, sealed);
    json(response, 200, {
      report: decision.report,
      by: 'server',
      record: publicRecordOf(sealed),
      duplicate: false,
    });
  };

  /**
   * Whether these bytes are reachable for this principal.
   *
   * The uploader may see its own capture before the record that references it exists. Everyone
   * else must be able to read the record that references it: the media reference is found in a
   * fixture record's readable values, and a principal that cannot read that field cannot read
   * the bytes either. Absence and refusal answer the same 404, so the route is not an existence
   * oracle across principals.
   */
  const mediaReadableFor = (
    principal: Principal,
    stored: { readonly owner: string },
    id: string,
  ): boolean => {
    if (stored.owner === principal.name) return true;
    for (const fixture of fixtures.values()) {
      const values = currentValues(fixture, principal);
      for (const [fieldId, value] of Object.entries(values)) {
        if (!principal.readable(fieldId, fixture.name)) continue;
        if (referencesMedia(value, id)) return true;
      }
    }
    return false;
  };

  const handler = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const url = new URL(request.url ?? '/', 'http://served');
    const segments = url.pathname.split('/').filter((segment) => segment !== '');
    // URL pathname parsing normalizes `.` and `..`, both valid opaque client ids. Queue routing
    // reads the raw request target so those ids reach the same validator instead of disappearing.
    const queuePath = request.url?.split('?', 1)[0] ?? '/';
    const queueSegments = queuePath.split('/').filter((segment) => segment !== '');

    if (url.pathname === '/api/fixtures' && request.method === 'GET') {
      json(response, 200, { fixtures: [...fixtures.keys()] });
      return;
    }
    if (segments[0] === 'api' && segments[1] === 'options' && request.method === 'GET') {
      const sourceId = segments[2] ?? '';
      optionRequests.set(sourceId, (optionRequests.get(sourceId) ?? 0) + 1);
      const principal = principalOf(request);
      const fixtureName = url.searchParams.get('fixture');
      const held =
        fixtureName !== null && fixtures.has(fixtureName)
          ? currentValues(fixtureOf(fixtureName), principal)
          : {};
      const scopeKey = `${fixtureName ?? ''}\u0000${principal.name}`;
      const answer = optionsFor(sourceId, url.searchParams, held, optionCursors, scopeKey);
      if (answer.kind === 'refused') {
        json(response, 400, {
          refused: { reason: answer.reason, detail: answer.detail, by: 'server' },
        });
        return;
      }
      json(response, 200, { items: answer.items, nextCursor: answer.nextCursor });
      return;
    }
    if (url.pathname === '/api/ledger' && request.method === 'GET') {
      json(response, 200, { options: Object.fromEntries(optionRequests) });
      return;
    }
    if (url.pathname === '/api/health') {
      json(response, 200, { ok: true });
      return;
    }
    if (url.pathname === '/api/media' && request.method === 'POST') {
      const session = sessionOf(request);
      if (session === undefined) {
        json(response, 401, { refused: { reason: 'authentication_required', by: 'server' } });
        return;
      }
      const chunks: Buffer[] = [];
      try {
        for await (const chunk of request) chunks.push(chunk as Buffer);
      } catch {
        // The caller closed the connection before its body arrived. Nothing has been stored and
        // there is no one left to answer, so the request ends here rather than as a half-read
        // object.
        response.destroy();
        return;
      }
      const bytes = Buffer.concat(chunks);
      if (bytes.length === 0) {
        json(response, 400, { error: 'the media request carries no bytes' });
        return;
      }
      if (bytes.length > 5_000_000) {
        json(response, 413, { error: 'the media file is larger than 5 MB' });
        return;
      }
      // The caller's content type is a claim about the bytes, not evidence of it. The bytes are
      // read here and the answer states what they are; bytes no signature confirms are refused.
      const mime = confirmedMimeOf(bytes);
      if (mime === undefined) {
        json(response, 415, { refused: { reason: 'unsupported_media_type', by: 'server' } });
        return;
      }
      if (response.destroyed) return;
      // A wire identifier is lower-case (`[a-z][a-z0-9_]{0,63}`), so base64url is not a valid
      // spelling: 24 random bytes as hex keep the unguessable 192-bit id inside the contract.
      const id = `media_${randomBytes(24).toString('hex')}`;
      media.set(id, { bytes, mime, owner: session.principal.name });
      // An upload is kept only while its confirmation can reach the caller. A reader who cancelled
      // the capture, or whose upload deadline passed, has already closed the connection, so the
      // bytes are withdrawn rather than left as an object no record will ever reference.
      response.once('close', () => {
        if (!response.writableFinished) media.delete(id);
      });
      json(response, 200, {
        media: {
          id,
          sha256: sha256HexOfBytes(bytes),
          mime,
          byteSize: bytes.length,
          tags: [],
          status: 'CAPTURED',
        },
      });
      return;
    }
    if (segments[0] === 'api' && segments[1] === 'media' && segments[2] !== undefined) {
      const session = sessionOf(request);
      if (session === undefined) {
        json(response, 401, { refused: { reason: 'authentication_required', by: 'server' } });
        return;
      }
      const id = segments[2];
      const stored = media.get(id);
      // Not found and not yours are the same answer: the route does not confirm which ids exist.
      if (stored === undefined || !mediaReadableFor(session.principal, stored, id)) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, {
        'content-type': stored.mime,
        'x-content-type-options': 'nosniff',
        // The bytes are inert even if a future reader disagrees with the type above: no script,
        // no frame, no navigation.
        'content-security-policy': "default-src 'none'; sandbox",
        // A URL-keyed browser cache would hand the same bytes to the next session; these are
        // one principal's capture and are not a shared resource.
        'cache-control': 'private, no-store',
        'content-length': String(stored.bytes.length),
      });
      response.end(stored.bytes);
      return;
    }
    if (url.pathname === '/api/principals' && request.method === 'GET') {
      json(response, 200, {
        principals: Object.keys(PRINCIPALS),
        current: principalOf(request).name,
      });
      return;
    }
    if (url.pathname === '/api/session') {
      if (request.method === 'GET') {
        json(response, 200, { principal: principalOf(request).name });
        return;
      }
      if (request.method !== 'POST') {
        json(response, 405, { error: 'method not allowed' });
        return;
      }
      const parsed = await readJsonBody(request);
      if (parsed.kind === 'refused') {
        json(response, 400, {
          refused: { reason: 'invalid_body', detail: parsed.detail, by: 'server' },
        });
        return;
      }
      const requested = parsed.body['principal'];
      const principal = typeof requested === 'string' ? PRINCIPALS[requested] : undefined;
      if (principal === undefined) {
        json(response, 400, {
          refused: { reason: 'unknown_principal', by: 'server' },
        });
        return;
      }
      const mode = parsed.body['mode'] ?? 'cookie';
      if (mode !== 'cookie' && mode !== 'bearer') {
        json(response, 400, { refused: { reason: 'unknown_session_mode', by: 'server' } });
        return;
      }
      const id = issueSession(principal);
      if (mode === 'bearer') {
        // A background flush presents this on one request and does not touch the browser's
        // session, so it cannot swap the identity an open tab is working under.
        json(response, 200, { principal: principal.name, token: id });
        return;
      }
      response.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'set-cookie': `${SESSION_COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`,
      });
      response.end(JSON.stringify({ principal: principal.name }));
      return;
    }
    if (url.pathname === '/api/records' && request.method === 'GET') {
      const principal = principalOf(request);
      const fixture = url.searchParams.get('fixture');
      const visible = [...ledger.values()]
        .reverse()
        .filter(
          (sealed) =>
            sealed.principal === principal.name && (fixture === null || sealed.fixture === fixture),
        );
      // Newest first: the record view opens on the submission the user just made.
      json(response, 200, { records: visible.map(publicRecordOf) });
      return;
    }
    if (segments[0] === 'api' && segments[1] === 'records' && segments[2] !== undefined) {
      if (request.method !== 'GET') {
        json(response, 405, { error: 'method not allowed' });
        return;
      }
      const principal = principalOf(request);
      const entry = [...ledger.values()].find(
        (sealed) => sealed.record.id === segments[2] && sealed.principal === principal.name,
      );
      // A record belongs to the principal that submitted it. Another principal's id is answered
      // as one this process does not hold, rather than as a report it may read.
      if (entry === undefined) {
        json(response, 404, { error: 'no such record' });
        return;
      }
      json(response, 200, { record: { ...publicRecordOf(entry), report: entry.report } });
      return;
    }
    if (
      queueSegments[0] === 'api' &&
      queueSegments[1] === 'queue' &&
      queueSegments[2] === 'submissions'
    ) {
      if (request.method !== 'POST' && request.method !== 'GET') {
        json(response, 405, { error: 'method not allowed' });
        return;
      }
      const principal = principalOf(request);
      if (request.method === 'GET') {
        const clientId = clientIdFromPath(queueSegments[3]);
        if (!isClientId(clientId)) {
          json(response, 400, { refused: { reason: 'invalid_client_id', by: 'server' } });
          return;
        }
        const held = ledger.get(clientId);
        json(response, 200, {
          clientId,
          // A client id belongs to the principal that minted it; another principal's id is
          // answered as one this process does not hold.
          record:
            held !== undefined && held.principal === principal.name ? publicRecordOf(held) : null,
        });
        return;
      }
      if (queueSegments[3] !== undefined) {
        json(response, 404, { error: 'no such queue endpoint' });
        return;
      }
      const parsed = await readJsonBody(request);
      if (parsed.kind === 'refused') {
        json(response, 400, {
          refused: { reason: 'invalid_body', detail: parsed.detail, by: 'server' },
        });
        return;
      }
      handleSubmission(response, principal, parsed.body['fixture'], parsed.body);
      return;
    }
    if (segments[0] === 'api' && segments[1] === 'fixtures' && segments[2] !== undefined) {
      const fixtureName = segments[2];
      const principal = principalOf(request);
      const action = segments[3] ?? '';

      if (action === 'submissions' && request.method === 'POST') {
        const parsed = await readJsonBody(request);
        if (parsed.kind === 'refused') {
          json(response, 400, {
            refused: { reason: 'invalid_body', detail: parsed.detail, by: 'server' },
          });
          return;
        }
        handleSubmission(response, principal, fixtureName, parsed.body);
        return;
      }

      const fixture = fixtureOf(fixtureName);

      if (action === '' && request.method === 'GET') {
        const { values, redacted, withheld } = readableValues(
          { ...fixture, values: currentValues(fixture, principal) },
          principal,
        );
        json(response, 200, {
          schemaId: fixture.artifact.schemaId,
          values,
          context: fixture.context,
          env: envOfPrincipal(fixture, principal),
          overlay: principal.overlay(fixture),
          redacted,
          withheld,
        });
        return;
      }

      if (action === 'access' && request.method === 'GET') {
        const held = currentValues(fixture, principal);
        const { values, redacted, withheld } = readableValues(
          { ...fixture, values: held },
          principal,
        );
        const overlay = principal.overlay(fixture);
        const resolved = resolveOverlay(fixture.artifact.fields, overlay);
        const fields: unknown[] = [];
        visitFields(fixture.artifact.fields, (field) => {
          fields.push({
            fieldId: field.fieldId,
            access:
              resolved.entries.entries.get(fieldKey({ fieldId: field.fieldId })) ??
              overlay.defaultAccess,
            readable: principal.readable(field.fieldId, fixture.name),
            writable: principal.writable(field.fieldId, fixture.name),
            present: Object.hasOwn(values, field.fieldId),
          });
        });
        json(response, 200, {
          principal: principal.name,
          fields,
          // The payload this principal actually receives: a withheld value is absent from it,
          // and the two lists name which handoff produced each absence.
          projection: { values, redacted, withheld },
        });
        return;
      }

      if (action === 'report' && request.method === 'POST') {
        const parsed = await readJsonBody(request);
        if (parsed.kind === 'refused') {
          json(response, 400, {
            refused: { reason: 'invalid_body', detail: parsed.detail, by: 'server' },
          });
          return;
        }
        const decision = decideSubmission(
          fixture,
          principal,
          currentValues(fixture, principal),
          parsed.body,
          signaturesFor(fixture, principal, currentValues(fixture, principal)),
          'preview',
        );
        if (decision.kind === 'refused') {
          json(response, decision.status, decision.body);
          return;
        }
        json(response, 200, { report: decision.report, by: 'server' });
        return;
      }

      if (action === 'agent' && request.method === 'POST') {
        // Acting as the agent is a capability the caller holds, not a door the route opens for
        // whoever reaches it. The record the agent edits is the caller's own.
        if (!principal.capabilities.includes('agent_fill')) {
          json(response, 403, {
            refused: { reason: 'agent_capability_required', by: 'server' },
          });
          return;
        }
        const parsed = await readJsonBody(request);
        if (parsed.kind === 'refused') {
          json(response, 400, {
            refused: { reason: 'invalid_body', detail: parsed.detail, by: 'server' },
          });
          return;
        }
        const { body } = parsed;
        const rawFieldId = body['fieldId'];
        if (typeof rawFieldId !== 'string') {
          json(response, 400, {
            refused: { reason: 'invalid_body', detail: 'fieldId must be a string', by: 'server' },
          });
          return;
        }
        const fieldId = rawFieldId;
        const agent = PRINCIPALS['agent'];
        if (agent === undefined) throw new Error('the agent principal is not configured');
        const { values } = readableValues(
          { ...fixture, values: currentValues(fixture, principal) },
          agent,
        );
        const state = describeFormState(
          fixture.artifact,
          { values, context: fixture.context, overlay: agent.overlay(fixture) },
          { ...envOfPrincipal(fixture, agent), lookup: fixture.store },
        );
        const target = state.fields.find((field) => field.fieldId === fieldId);
        if (target === undefined || target.fillable !== true) {
          json(response, 403, { refused: { reason: 'not_fillable', fieldId, by: 'server' } });
          return;
        }
        const declaration = declarationOf(fixture.artifact, fieldId);
        if (declaration === undefined) {
          json(response, 403, { refused: { reason: 'not_fillable', fieldId, by: 'server' } });
          return;
        }
        let written: WireValue;
        try {
          written = toWireValue(body['value'], '$.value', wireDeclarationOf(declaration));
        } catch (error) {
          json(response, 400, {
            refused: {
              reason: 'invalid_value',
              fieldId,
              detail: error instanceof Error ? error.message : 'the value is not a wire value',
              by: 'server',
            },
          });
          return;
        }
        const writeKey = agentWritesKeyOf(fixture, principal);
        agentWrites.set(writeKey, {
          ...(agentWrites.get(writeKey) ?? {}),
          [fieldId]: written,
        });
        const next = { ...values, [fieldId]: written };
        const filled = describeFormState(
          fixture.artifact,
          { values: next, context: fixture.context, overlay: agent.overlay(fixture) },
          { ...envOfPrincipal(fixture, agent), lookup: fixture.store },
        );
        json(response, 200, {
          filled: fieldId,
          ready: filled.ready,
          // A withheld value never appears in what the agent receives, and neither does a value
          // the record does not show this principal.
          fields: agentFieldsOf(filled.fields),
        });
        return;
      }

      // The host capability a signature needs after the record it signed has changed. The
      // signer signs the record this process holds, not the one the device says it holds: every
      // declared covered target must be readable, visible and present on the held record (an
      // absent or hidden target is refused by name rather than narrowed), and a stated value that
      // disagrees with it is refused rather than signed. A client can therefore neither add a
      // target nor shrink the covered set.
      if (action === 'signature' && request.method === 'POST') {
        const parsed = await readJsonBody(request);
        if (parsed.kind === 'refused') {
          json(response, 400, {
            refused: { reason: 'invalid_body', detail: parsed.detail, by: 'server' },
          });
          return;
        }
        const { body } = parsed;
        const stated = isRecord(body['values']) ? body['values'] : {};
        // A signature image the reader captured is stored first, and the signer binds the
        // reference rather than a digest the device guessed. An id this process did not store
        // for this principal is refused: a signature cannot point at someone else's bytes.
        const statedMediaId =
          typeof body['mediaRefId'] === 'string' ? body['mediaRefId'] : undefined;
        if (statedMediaId !== undefined) {
          const stored = media.get(statedMediaId);
          if (
            stored === undefined ||
            stored.owner !== principal.name ||
            !mediaReadableFor(principal, stored, statedMediaId)
          ) {
            json(response, 409, {
              refused: { reason: 'signature_media_unknown', by: 'server' },
            });
            return;
          }
        }
        const outcome = captureSignature(
          fixture,
          principal,
          currentValues(fixture, principal),
          stated,
          capturedSignatures + 1,
          statedMediaId,
        );
        if (outcome.kind === 'refused') {
          json(response, 409, {
            refused: { reason: outcome.reason, fieldId: outcome.fieldId, by: 'server' },
          });
          return;
        }
        capturedSignatures += 1;
        const signatureFieldId = signatureFieldOf(fixture.artifact)?.fieldId;
        if (signatureFieldId !== undefined) {
          recordCapture(fixture, principal, signatureFieldId, outcome.capture);
        }
        json(response, 200, { signature: outcome.signature });
        return;
      }
    }

    await serveStatic(options.root, url.pathname, response);
  };

  const server: Server = createServer((request, response) => {
    void handler(request, response).catch((error: unknown) => {
      json(response, 500, { error: error instanceof Error ? error.message : 'server error' });
    });
  });
  const port = options.port ?? Number(process.env['PORT'] ?? '4173');
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const address = server.address();
  const bound = typeof address === 'object' && address !== null ? address.port : port;
  return {
    url: `http://127.0.0.1:${String(bound)}`,
    retainedMediaIds: () => [...media.keys()],
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error === undefined ? resolve() : reject(error))),
      ),
  };
}

/**
 * The `signature_ref` declaration a fixture captures against, and the coverage it declares.
 *
 * A fixture that declares no captured signature has no signer, and asking for one is a request
 * this process has nothing to answer rather than a signature it invents.
 */
function signatureFieldOf(artifact: CompiledSchema): CompiledField | undefined {
  let found: CompiledField | undefined;
  visitFields(artifact.fields, (field) => {
    if (field.covers !== undefined) found = field;
  });
  return found;
}

/**
 * What the signer answers: the signature it captured, or the covered target that is absent,
 * hidden, unreadable, or disagrees with the device's stated value.
 */
type SignatureOutcome =
  | {
      readonly kind: 'captured';
      readonly signature: Readonly<Record<string, unknown>>;
      /** The members verification reads: this process's own record of what it signed. */
      readonly capture: StoredSignature;
    }
  | {
      readonly kind: 'refused';
      readonly reason: 'signature_value_mismatch' | 'signature_target_absent';
      readonly fieldId: string;
    };

/**
 * One captured signature, or the covered target that prevented capture.
 *
 * Every target the artifact's `covers` list names must be readable by this principal, visible
 * under the record's current state, and present (non-null) on the held record. Narrowing the
 * covered set around a hidden or missing field would mint a signature that verifies as uncovered
 * forever, so any absent target refuses capture and names that field. A value the device states
 * for a covered target must equal the held value; one it omits changes nothing, so a client can
 * neither widen nor shrink the binding. The digest is `signatureBinding`, the same one a
 * `digest(...)` rule recomputes, so a host that stores this record and a verifier years later
 * compare the same bytes.
 */
function captureSignature(
  fixture: ServedFixture,
  principal: Principal,
  held: Readonly<Record<string, WireValue>>,
  stated: Readonly<Record<string, unknown>>,
  sequence: number,
  mediaRefId?: string,
): SignatureOutcome {
  const field = signatureFieldOf(fixture.artifact);
  if (field === undefined) throw new Error(`${fixture.name} declares no captured signature`);
  const state = describeFormState(
    fixture.artifact,
    { values: held, context: fixture.context, overlay: principal.overlay(fixture) },
    { ...envOfPrincipal(fixture, principal), tier: 'server', lookup: fixture.store },
  );
  const fieldStates = new Map(state.fields.map((entry) => [entry.fieldId, entry]));
  const covered: CoveredValue[] = [];
  for (const fieldId of field.covers ?? []) {
    if (!principal.readable(fieldId, fixture.name)) {
      return { kind: 'refused', reason: 'signature_target_absent', fieldId };
    }
    const fieldState = fieldStates.get(fieldId);
    if (fieldState !== undefined && !fieldState.visible) {
      return { kind: 'refused', reason: 'signature_target_absent', fieldId };
    }
    const heldValue = held[fieldId];
    if (heldValue === undefined || heldValue === null) {
      return { kind: 'refused', reason: 'signature_target_absent', fieldId };
    }
    if (Object.hasOwn(stated, fieldId)) {
      const declaration = declarationOf(fixture.artifact, fieldId);
      if (declaration === undefined) {
        return { kind: 'refused', reason: 'signature_target_absent', fieldId };
      }
      const statedValue = statedWireValue(stated[fieldId], fieldId, declaration);
      if (statedValue === undefined || !sameWireValue(statedValue, heldValue)) {
        return { kind: 'refused', reason: 'signature_value_mismatch', fieldId };
      }
    }
    covered.push({ target: { fieldId }, value: heldValue });
  }
  const schemaVersion = fixture.artifact.schemaVersion;
  const dataHash = signatureBinding(covered, schemaVersion);
  return {
    kind: 'captured',
    capture: {
      coveredTargets: covered.map((entry) => entry.target),
      schemaVersion,
      dataHash,
    },
    signature: {
      id: `sig_captured_${String(sequence)}`,
      // The stored signature image when the client captured one, or this process's own
      // placeholder for a signer that was only asked for a record.
      mediaRefId: mediaRefId ?? `m_captured_${String(sequence)}`,
      signerRole: 'RESPONDENT',
      signedAt: signedAtOf(fixture, field),
      schemaVersion,
      coveredTargets: covered.map((entry) => entry.target),
      dataHash,
      status: 'SIGNED',
    },
  };
}

/** A stated value read through the wire contract, or `undefined` when it is not one. */
function statedWireValue(
  raw: unknown,
  fieldId: string,
  declaration: CompiledField,
): WireValue | undefined {
  try {
    return toWireValue(raw, `$.values.${fieldId}`, wireDeclarationOf(declaration));
  } catch {
    // A value the contract refuses is a value the record cannot agree with: it is a mismatch,
    // not a server fault, so the signer refuses the capture rather than failing the request.
    return undefined;
  }
}

/**
 * The instant this process states for a capture.
 *
 * A signing time is the signer's claim, and this process is the signer: it states its record's
 * date when the fixture declares one, and otherwise keeps the instant the record's own signature
 * states, so a capture is the same bytes on every run. A real deployment reads its own clock.
 */
function signedAtOf(fixture: ServedFixture, field: CompiledField): string {
  const recordDate = fixture.env.recordDate;
  if (recordDate !== undefined) return `${recordDate}T00:00:00.000Z`;
  const existing = fixture.values[field.fieldId];
  if (isRecord(existing)) {
    const stated = existing['signedAt'];
    if (typeof stated === 'string') return stated;
  }
  throw new Error(`${fixture.name} states no instant for a signature`);
}

/** The declaration one field id names, record members included. */
function declarationOf(artifact: CompiledSchema, fieldId: string): CompiledField | undefined {
  let found: CompiledField | undefined;
  visitFields(artifact.fields, (field) => {
    if (field.fieldId === fieldId) found = field;
  });
  return found;
}

const isEntry = (): boolean =>
  process.argv[1] !== undefined && import.meta.filename === process.argv[1];

if (isEntry()) {
  const root = path.resolve(import.meta.dirname, 'dist');
  const running = await createServedServer({ root });
  process.stdout.write(`serving ${root} and the fixture API on ${running.url}\n`);
}
