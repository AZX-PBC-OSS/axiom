/**
 * The `home-inspection` fixture: the seven-part close-out gate.
 *
 * A home inspection is closed out on a device that is often offline and is then re-judged by a
 * server that holds the case. Seven things have to hold for the close-out to mean anything, and
 * each is one exported part below: the safety tests and the switch that disables one of them,
 * the tagged attachments and recorded position, a signature that a later edit invalidates, the
 * prior-visit barrier read from context, a read-only intake that a mid-session overlay can
 * widen, the effective-dated and case-pinned tables, and the server checks that defer on the
 * device and fail on the server.
 */
import {
  canonicalizeRestricted,
  createEngine,
  describeFormState,
  evaluate,
  SessionRefusedError,
  signatureBinding,
  verifySignature,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  EvaluationInput,
  EvaluationReport,
  FormState,
  Outcome,
  SchemaCatalogue,
  StoredSignature,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type { Fixture } from '../artifacts.js';
import type { ClaimResult } from '../claim.js';
import { claim } from '../claim.js';
import { withOverlay, withValues } from './input.js';

/** The seven parts of the close-out gate, in the order the blueprint states them. */
export const CLOSE_OUT_PARTS = [
  'safety-tests',
  'attachments',
  'signature',
  'prior-visit',
  'access',
  'tables',
  'server-tier',
] as const;

/** One part of the close-out gate. */
export type CloseOutPartId = (typeof CLOSE_OUT_PARTS)[number];

/** What one part observed. */
export interface CloseOutPart {
  readonly id: CloseOutPartId;
  readonly claim: ClaimResult;
}

export interface InspectionProof {
  readonly parts: readonly CloseOutPart[];
  readonly claims: readonly ClaimResult[];
  readonly reportHash: string;
  readonly reportJson: string;
}

/** The gate the fixture designates, so a status is asked for by name. */
const CLOSE_OUT_GATE = 'r_gate_closeout';

function outcomeOf(
  report: { readonly rules: readonly { readonly ruleId: string; readonly status: Outcome }[] },
  ruleId: string,
): Outcome | 'MISSING' {
  return report.rules.find((rule) => rule.ruleId === ruleId)?.status ?? 'MISSING';
}

function gateItemStatus(report: EvaluationReport, itemId: string): Outcome | 'MISSING' {
  const gate = report.gates?.[CLOSE_OUT_GATE];
  if (gate === undefined || !('items' in gate)) return 'MISSING';
  return gate.items.find((item) => item.itemId === itemId)?.status ?? 'MISSING';
}

function fieldOf(form: FormState, fieldId: string): FormState['fields'][number] | undefined {
  return form.fields.find((entry) => entry.fieldId === fieldId);
}

/** The overlay a session opens with when the host has authenticated the inspector. */
const INSPECTOR_INTAKE: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_write',
  rules: [],
};

/** The overlay a device opens the session with: the whole record is read-only intake. */
const READ_ONLY_INTAKE: AccessOverlay = {
  accessVersion: 2,
  defaultAccess: 'read_only',
  rules: [],
};

/** The overlay the same session adopts after the host authenticates the inspector. */
const INSPECTOR_WRITES: AccessOverlay = {
  accessVersion: 3,
  defaultAccess: 'read_only',
  rules: [{ kind: 'exact', match: 'f_closeout_note', access: 'read_write' }],
};

/** Whether opening a session over this artifact refuses because no id factory was supplied. */
function opensWithoutFactory(
  artifact: Fixture['artifact'],
  input: EvaluationInput,
  env: Fixture['vector']['env'],
): boolean {
  try {
    createEngine(artifact, { input, env, ports: {} });
    return false;
  } catch (error) {
    // Only the expected refusal answers the question. Anything else is a defect in the session,
    // and reporting it as "the claim did not hold" would lose the cause — the same shape
    // `request-info.ts` gives its projection refusal.
    if (error instanceof SessionRefusedError) return error.refusal.code === 'ID_FACTORY_REQUIRED';
    throw error;
  }
}

/** The attachment the session appends in part (2), read through the media_ref contract. */
function attachment(): WireValue {
  return {
    id: 'm4',
    sha256: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
    mime: 'image/jpeg',
    byteSize: 512,
    tags: ['meter'],
    status: 'CAPTURED',
  };
}

/** Whether a value is a list, leaving each member for the caller to narrow. */
function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

/** Whether one stored attachment states `tag` among the tags it carries. */
function attachmentCarriesTag(stored: unknown, tag: string): boolean {
  if (typeof stored !== 'object' || stored === null) return false;
  const tags = 'tags' in stored ? stored['tags'] : undefined;
  return isUnknownArray(tags) && tags.includes(tag);
}

/** The value the derived form holds for a covered target, refused when it has none to sign. */
function coveredValue(form: FormState, fieldId: string): WireValue {
  const field = fieldOf(form, fieldId);
  if (field === undefined || field.value.kind !== 'value') {
    throw new Error(`the record holds no ${fieldId} to sign`);
  }
  return field.value.value;
}

/** The catalogue a seven-year verification resolves the recorded version through. */
function catalogueOf(fixture: Fixture): SchemaCatalogue {
  return new Map([[fixture.artifact.schemaVersion, fixture.artifact]]);
}

export function proveInspection(fixture: Fixture): InspectionProof {
  const input = fixture.vector.input;
  const env = { ...fixture.vector.env, lookup: fixture.store };
  // The engine sessions open with a host overlay that lets the inspector write; the stateless
  // evaluations keep the fail-closed default, which is what a report on its own states.
  const writable = withOverlay(input, INSPECTOR_INTAKE);
  const report = evaluate(fixture.artifact, input, env);
  const reportJson = canonicalizeRestricted(report);
  const ports = { idFactory: (): string => 'row_1' };

  // (1) Multi-test safety, and the switch that disables one test. `enabled` is fail-disabled:
  // a disabled control refuses the write, so a waiver cannot be recorded by turning a test off.
  const waived = withOverlay(withValues(input, { f_waiver: true }), INSPECTOR_INTAKE);
  const safetySession = createEngine(fixture.artifact, { input: waived, env, ports });
  const disabledWrite = safetySession.setValue({ fieldId: 'f_test_rcbo' }, false, 'user');
  const enabledSession = createEngine(fixture.artifact, { input: writable, env, ports });
  const enabledWrite = enabledSession.setValue({ fieldId: 'f_test_rcbo' }, false, 'user');
  const failedTest = evaluate(fixture.artifact, withValues(input, { f_test_smoke: false }), env);

  // (2) Tagged attachments and a recorded position: the photo array carries an assigned row key,
  // so a session that cannot mint one refuses to open at all, and with a factory it appends.
  let minted = 0;
  const assigned = createEngine(fixture.artifact, {
    input: writable,
    env,
    ports: { idFactory: (): string => `photo_${String((minted += 1))}` },
  });
  const appended = assigned.append('f_photos', attachment(), 'user');
  const appendedRows = assigned.values()['f_photos'];
  const refusedOpen = opensWithoutFactory(fixture.artifact, writable, env);
  const unpositioned = withValues(input, {
    f_photos: [],
    f_geo_lat: '-91',
  });
  const attachmentsReport = evaluate(fixture.artifact, unpositioned, env);
  // The session's own derived state after the append: the seeded photo and the appended one, each
  // addressed by the key the factory minted rather than by a position.
  const attached = assigned.getFormState().fields.find((entry) => entry.fieldId === 'f_photos');

  // (3) A signature that binds the values it covers, and a later edit that invalidates it.
  const coveredTargets = [{ fieldId: 'f_meter_reading' }, { fieldId: 'f_reading' }] as const;
  const signedForm = describeFormState(fixture.artifact, input, env);
  const signedHash = signatureBinding(
    coveredTargets.map((target) => ({
      target: { fieldId: target.fieldId },
      value: coveredValue(signedForm, target.fieldId),
    })),
    fixture.artifact.schemaVersion,
  );
  const stored: StoredSignature = {
    coveredTargets: coveredTargets.map((target) => ({ fieldId: target.fieldId })),
    schemaVersion: fixture.artifact.schemaVersion,
    dataHash: signedHash,
  };
  const signature = {
    id: 'sig_1',
    mediaRefId: 'm2',
    signerRole: 'OCCUPANT',
    signedAt: '2026-09-10T11:00:00.000Z',
    schemaVersion: fixture.artifact.schemaVersion,
    coveredTargets: stored.coveredTargets,
    dataHash: signedHash,
    status: 'SIGNED',
  } satisfies Readonly<Record<string, unknown>>;
  const signedInput = withValues(input, { f_signature: signature });
  const beforeEdit = verifySignature(catalogueOf(fixture), signedInput, 'f_signature', stored);
  const afterEdit = verifySignature(
    catalogueOf(fixture),
    withValues(signedInput, { f_reading: '0.9' }),
    'f_signature',
    stored,
  );

  // (4) The prior-visit barrier reads the host's context, never a clock.
  const recentVisit = withValues(input, {});
  const recentReport = evaluate(
    fixture.artifact,
    { ...recentVisit, context: { ...(input.context ?? {}), last_inspected_on: '2026-09-01' } },
    env,
  );

  // (5) Read-only intake, then a mid-session overlay that widens exactly one field.
  const opened = createEngine(fixture.artifact, { input: writable, env, ports });
  const intakeVersion = opened.report().accessVersion;
  const intakeWrite = opened.setValue({ fieldId: 'f_closeout_note' }, 'arrived', 'user');
  opened.setAccess(READ_ONLY_INTAKE);
  const downgraded = opened.report().accessVersion;
  const downgradedWrite = opened.setValue({ fieldId: 'f_closeout_note' }, 'arrived', 'user');
  opened.setAccess(INSPECTOR_WRITES);
  const widenedWrite = opened.setValue({ fieldId: 'f_closeout_note' }, 'arrived', 'user');
  const widenedAccess = opened.getField('f_closeout_note').access;
  // The widening is one field and not the record: a second writable-in-intake field must stay
  // read-only, so an overlay that granted everything cannot pass as the narrow one.
  const stillClosedWrite = opened.setValue({ fieldId: 'f_test_smoke' }, false, 'user');

  // (6) An effective-dated set and a case-pinned decision table, resolved at the record date.
  const serverReport = evaluate(fixture.artifact, input, { ...env, tier: 'server' });
  const jurisdiction = serverReport.lookups.find(
    (entry) => entry.tableId === 't_jurisdiction_codes',
  );
  const severity = serverReport.lookups.find((entry) => entry.tableId === 't_severity');

  // (7) The same artifact, the same record, judged on the device and on the server.
  const clientReport = report;
  const failedAudit = evaluate(fixture.artifact, withValues(input, { f_meter_reading: 999999 }), {
    ...env,
    tier: 'server',
  });

  const parts: readonly CloseOutPart[] = [
    {
      id: 'safety-tests',
      claim: claim(
        'a failing safety test fails the close-out, and a disabled control refuses the write that would record it',
        gateItemStatus(report, 'g_smoke') === 'PASS' &&
          gateItemStatus(failedTest, 'g_smoke') === 'FAIL' &&
          outcomeOf(failedTest, CLOSE_OUT_GATE) === 'FAIL' &&
          disabledWrite.outcome === 'refused' &&
          disabledWrite.code === 'DISABLED' &&
          enabledWrite.outcome === 'committed',
      ),
    },
    {
      id: 'attachments',
      claim: claim(
        'the photo array carries an assigned row key: a session without a factory refuses to open, and with one an appended photo commits',
        refusedOpen &&
          appended.outcome === 'committed' &&
          isUnknownArray(appendedRows) &&
          appendedRows.length === 2 &&
          attached?.value.kind === 'value' &&
          isUnknownArray(attached.value.value) &&
          attached.value.value.length === 2 &&
          attached.value.value.some((photo) => attachmentCarriesTag(photo, 'meter')) &&
          outcomeOf(attachmentsReport, 'r_geo_range') === 'FAIL' &&
          gateItemStatus(attachmentsReport, 'g_geo') === 'FAIL',
      ),
    },
    {
      id: 'signature',
      claim: claim(
        'the signature verifies against the values it binds and a later edit to a covered value invalidates it',
        beforeEdit.kind === 'verified' &&
          afterEdit.kind === 'tampered' &&
          afterEdit.expectedDataHash !== afterEdit.actualDataHash,
      ),
    },
    {
      id: 'prior-visit',
      claim: claim(
        'the prior-visit barrier reads the host context: a visit nine days after the last one fails it and one eight months later passes',
        outcomeOf(recentReport, 'r_prior_visit_gap') === 'FAIL' &&
          outcomeOf(report, 'r_prior_visit_gap') === 'PASS' &&
          gateItemStatus(recentReport, 'g_prior_visit') === 'FAIL',
      ),
    },
    {
      id: 'access',
      claim: claim(
        'a mid-session overlay downgrades the session, and a later one widens exactly one field, each advancing the access version',
        intakeWrite.outcome === 'committed' &&
          intakeVersion === 1 &&
          downgraded === 2 &&
          downgradedWrite.outcome === 'refused' &&
          downgradedWrite.code === 'ACCESS_DENIED' &&
          widenedWrite.outcome === 'committed' &&
          widenedAccess === 'read_write' &&
          opened.getField('f_test_smoke').access === 'read_only' &&
          stillClosedWrite.outcome === 'refused' &&
          stillClosedWrite.code === 'ACCESS_DENIED' &&
          opened.report().accessVersion === 3,
      ),
    },
    {
      id: 'tables',
      claim: claim(
        'the effective-dated set resolves at the record date and the case-pinned decision table takes no date, each recording the version the artifact pins',
        jurisdiction !== undefined &&
          'hit' in jurisdiction &&
          jurisdiction.asOfDate === fixture.vector.env.recordDate &&
          jurisdiction.tableVersion === 1 &&
          severity !== undefined &&
          'hit' in severity &&
          severity.asOfDate === undefined &&
          severity.matchedRowId !== null,
      ),
    },
    {
      id: 'server-tier',
      claim: claim(
        'the server checks defer on the device and fail on the server, and the close-out gate reports that status rather than only the rule status',
        outcomeOf(clientReport, 'r_server_audit') === 'DEFERRED' &&
          gateItemStatus(clientReport, 'g_audit') === 'DEFERRED' &&
          outcomeOf(clientReport, CLOSE_OUT_GATE) === 'DEFERRED' &&
          outcomeOf(failedAudit, 'r_server_audit') === 'FAIL' &&
          gateItemStatus(failedAudit, 'g_audit') === 'FAIL' &&
          outcomeOf(failedAudit, CLOSE_OUT_GATE) === 'FAIL' &&
          failedAudit.reportHash !== clientReport.reportHash,
      ),
    },
  ];

  return {
    parts,
    claims: parts.map((part) => part.claim),
    reportHash: report.reportHash,
    reportJson,
  };
}
