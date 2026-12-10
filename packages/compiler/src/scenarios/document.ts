import {
  AxiomError,
  assertNever,
  compareCodePoints,
  DEFAULT_EVIDENCE_TIER,
  isRecord,
  isWireValue,
  TIERS,
  JsonIngestError,
  parseRestrictedJson,
  toAccessOverlay,
  toEvaluationEnv,
  toEvaluationInput,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  EvaluationEnv,
  EvaluationInput,
  Tier,
  GateOutcome,
  Observation,
  Outcome,
  RequiredStatus,
  ScreenOutcome,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { documentPath } from '../document-path.js';
import { nonTextSourceDetail } from '../ingest/document.js';
import { scenarioMetaschemaErrors } from '../schema/metaschema.js';
import type { RowFact, ScenarioDiagnostic } from './diagnostics.js';
import {
  isGateOutcome,
  isOutcome,
  isRequiredStatus,
  isScreenOutcome,
  isVectorScreenOutcome,
} from './vocabulary.js';

/**
 * The closed scenario-suite document, `spec/metaschema/scenarios.v1.json`.
 *
 * A suite states what a whole form must do for one record at a time: the values and
 * environment the record is judged in, and the assertions its evaluation must satisfy. Reading
 * it is one boundary parse — restricted-JSON ingestion, the closed metaschema, then the
 * narrowing that turns a validated tree into the shape a runner consumes. Nothing here
 * evaluates anything, so a malformed document is refused before a single rule runs.
 */

/** One scenario's environment: everything about the call that is not the record. */
export interface ScenarioEnvironment {
  readonly context?: Readonly<Record<string, unknown>>;
  readonly overlay?: AccessOverlay;
  readonly recordDate?: string;
  readonly capabilities?: readonly string[];
  readonly tier?: Tier;
  /** The declared tables this scenario exposes to its evaluation. */
  readonly datasets?: readonly string[];
}

/**
 * The environment members a run judges under and a report commits.
 *
 * The set is exactly the members an expression or a dataset resolution can read (`tier` decides
 * whether a server rule defers, `recordDate` is the host's date, `capabilities` answers
 * `has_cap`), plus nothing a report already states: the access version travels through the
 * resolved overlay and the table pins through `lookups`.
 */
export type DeclaredEnvironment = Pick<ScenarioEnvironment, 'tier' | 'recordDate' | 'capabilities'>;

/**
 * One assertion a scenario states.
 *
 * The variants are the tagged wire members, one per assertion kind, so a failure names the fact
 * that did not hold instead of a generic mismatch. Expectations that are a fixed fact — a field
 * is visible, a gate item is undecided — are carried by the variant itself, which is why only
 * the ones with a value to compare state an `expected`.
 */
export type ScenarioAssertion =
  | {
      readonly kind: 'rule';
      readonly ruleId: string;
      readonly rowKey?: string | number;
      readonly observation: Observation;
    }
  | {
      readonly kind: 'gateItem';
      readonly ruleId: string;
      readonly itemId: string;
      readonly observation: Observation;
    }
  | { readonly kind: 'ready'; readonly expected: boolean }
  | { readonly kind: 'fieldVisible'; readonly fieldId: string }
  | { readonly kind: 'fieldHidden'; readonly fieldId: string }
  | { readonly kind: 'fieldRequired'; readonly fieldId: string }
  | { readonly kind: 'fieldMissingRequired'; readonly fieldId: string }
  | { readonly kind: 'fieldDisabled'; readonly fieldId: string }
  | {
      readonly kind: 'rowFact';
      readonly fieldId: string;
      readonly rowKeyText: string;
      readonly fact: RowFact;
      /** The fact's stated value: a boolean, or `missingRequired`'s three-state answer. */
      readonly expected: boolean | RequiredStatus;
    }
  | { readonly kind: 'computed'; readonly fieldId: string; readonly expected: WireValue }
  | { readonly kind: 'gateStatus'; readonly ruleId: string; readonly expected: Outcome }
  | { readonly kind: 'gateOutcome'; readonly ruleId: string; readonly expected: GateOutcome }
  | { readonly kind: 'gateUndeterminedItem'; readonly ruleId: string; readonly itemId: string }
  | { readonly kind: 'screenOutcome'; readonly ruleId: string; readonly expected: ScreenOutcome }
  | { readonly kind: 'screenReason'; readonly ruleId: string; readonly code: string }
  | { readonly kind: 'exportIncludes'; readonly fieldId: string }
  | { readonly kind: 'exportExcludes'; readonly fieldId: string }
  | { readonly kind: 'exportValue'; readonly fieldId: string; readonly expected: WireValue }
  | { readonly kind: 'exportRefused'; readonly code: string };

/** One record a suite judges, with everything its evaluation reads. */
export interface Scenario {
  readonly scenarioId: string;
  readonly description?: string;
  /** The record and its access overlay, read by the runtime's own input boundary. */
  readonly input: EvaluationInput;
  /** The environment, with the suite's defaults folded in. */
  readonly env: EvaluationEnv;
  /** The declared tables this scenario exposes, in canonical order. */
  readonly datasets: readonly string[];
  readonly assertions: readonly ScenarioAssertion[];
}

/** A suite document, read and narrowed. */
export interface ScenarioSuiteDocument {
  readonly suiteVersion: 1;
  readonly description?: string;
  readonly defaults: ScenarioEnvironment;
  readonly scenarios: readonly Scenario[];
}

/** A suite document or the reasons it is not one. */
export type ScenarioSuiteParse =
  | { readonly ok: true; readonly suite: ScenarioSuiteDocument }
  | { readonly ok: false; readonly diagnostics: readonly ScenarioDiagnostic[] };

const ROW_FACTS: readonly RowFact[] = ['required', 'enabled', 'fillable', 'missingRequired'];

/**
 * Reads one suite document.
 *
 * Ingestion runs first and refuses a duplicate member name before the metaschema sees the tree,
 * because `JSON.parse` would keep the last member and silently drop the conflict. The
 * validator's reasons are reported with the path an author can act on, and only then does the
 * narrowing run — so a document that is not a suite never reaches the code that builds one.
 */
export function parseScenarioSuite(source: string): ScenarioSuiteParse {
  const nonText = nonTextSourceDetail(source, 'the scenario suite');
  if (nonText !== undefined) {
    return {
      ok: false,
      diagnostics: [{ code: 'SCENARIOS_INVALID', path: '$', detail: nonText }],
    };
  }
  let document: unknown;
  try {
    document = parseRestrictedJson(source);
  } catch (cause) {
    if (!(cause instanceof JsonIngestError)) throw cause;
    return {
      ok: false,
      diagnostics: [
        {
          code: 'SCENARIOS_INVALID',
          path: cause.path === '' ? '$' : cause.path,
          detail: cause.message,
        },
      ],
    };
  }
  const errors = scenarioMetaschemaErrors(document);
  if (errors.length > 0) {
    return {
      ok: false,
      diagnostics: errors.map((error) => {
        const path = documentPath(error.instanceLocation, document);
        return {
          code: 'SCENARIOS_INVALID',
          path,
          // A tier is a closed pair; name both tiers the reader accepts rather than the
          // metaschema's generic enum sentence, so one typo has one repair.
          detail: path.endsWith('.tier')
            ? `tier must be ${TIERS.map((tier) => `"${tier}"`).join(' or ')}`
            : `${error.keyword}: ${error.error}`,
        };
      }),
    };
  }
  if (!isRecord(document)) {
    // The metaschema admits an object only, so this is a compiler bug rather than an author's.
    throw new Error('the scenario metaschema accepted a document that is not an object');
  }
  return readSuite(document);
}

/** The narrowing that follows a validated tree. */
function readSuite(document: Readonly<Record<string, unknown>>): ScenarioSuiteParse {
  const diagnostics: ScenarioDiagnostic[] = [];
  const defaults = readEnvironment(document['defaults'], '$.defaults', diagnostics);
  const seen = new Set<string>();
  const scenarios: Scenario[] = [];
  const rawScenarios = document['scenarios'];
  // The metaschema proved an array of scenario objects; the guard carries that into the type.
  for (const [index, raw] of (Array.isArray(rawScenarios) ? rawScenarios : []).entries()) {
    if (!isRecord(raw)) continue;
    const path = `$.scenarios[${String(index)}]`;
    const scenario = readScenario(raw, path, defaults, diagnostics);
    if (scenario === undefined) continue;
    if (seen.has(scenario.scenarioId)) {
      diagnostics.push({
        code: 'SCENARIOS_INVALID',
        path: `${path}.scenarioId`,
        detail: `scenario \`${scenario.scenarioId}\` is declared more than once`,
      });
      continue;
    }
    seen.add(scenario.scenarioId);
    scenarios.push(scenario);
  }
  if (diagnostics.length > 0) return { ok: false, diagnostics };
  return {
    ok: true,
    suite: {
      suiteVersion: 1,
      ...(typeof document['description'] === 'string'
        ? { description: document['description'] }
        : {}),
      defaults,
      scenarios,
    },
  };
}

/**
 * One environment block, read as the host-supplied vocabulary it is.
 *
 * The overlay is parsed by the runtime's own boundary reader and the record date by the
 * environment reader's civil-date check, so a suite cannot hand an evaluation an overlay or a
 * date the engine would refuse at its own boundary.
 */
function readEnvironment(
  value: unknown,
  path: string,
  diagnostics: ScenarioDiagnostic[],
): ScenarioEnvironment {
  if (value === undefined) return {};
  if (!isRecord(value)) {
    diagnostics.push({
      code: 'SCENARIOS_INVALID',
      path,
      detail: 'an environment block is an object',
    });
    return {};
  }
  const context = value['context'];
  const overlay = value['accessOverlay'];
  const datasets = value['datasets'];
  const environment = readWireEnvironment(value, path, diagnostics);
  const parsedOverlay =
    overlay === undefined ? undefined : readOverlay(overlay, `${path}.accessOverlay`, diagnostics);
  return {
    ...(context === undefined ? {} : { context: expectRecord(context, `${path}.context`) }),
    ...(parsedOverlay === undefined ? {} : { overlay: parsedOverlay }),
    ...environment,
    ...(datasets === undefined ? {} : { datasets: expectTexts(datasets, `${path}.datasets`) }),
  };
}

/** The environment members the runtime's own reader validates: date, capabilities and tier. */
function readWireEnvironment(
  value: Readonly<Record<string, unknown>>,
  path: string,
  diagnostics: ScenarioDiagnostic[],
): ScenarioEnvironment {
  const stated: Record<string, unknown> = {};
  for (const member of ['recordDate', 'capabilities', 'tier'] as const) {
    if (value[member] !== undefined) stated[member] = value[member];
  }
  if (Object.keys(stated).length === 0) return {};
  try {
    const environment = toEvaluationEnv(stated);
    return {
      ...(environment.recordDate === undefined ? {} : { recordDate: environment.recordDate }),
      ...(environment.capabilities === undefined ? {} : { capabilities: environment.capabilities }),
      ...(environment.tier === undefined ? {} : { tier: environment.tier }),
    };
  } catch (cause) {
    if (!(cause instanceof AxiomError)) throw cause;
    diagnostics.push({
      code: 'SCENARIOS_INVALID',
      path: `${path}${(cause.path ?? '').replace(/^\$/, '')}`,
      detail: cause.message,
    });
    return {};
  }
}

/** One scenario, with the suite's defaults folded in under the members it states. */
function readScenario(
  raw: Readonly<Record<string, unknown>>,
  path: string,
  defaults: ScenarioEnvironment,
  diagnostics: ScenarioDiagnostic[],
): Scenario | undefined {
  const scenarioId = raw['scenarioId'];
  if (typeof scenarioId !== 'string') return undefined;
  const given = isRecord(raw['given']) ? raw['given'] : {};
  const environment = readEnvironment(given, `${path}.given`, diagnostics);
  const context = environment.context ?? defaults.context;
  const overlay = environment.overlay ?? defaults.overlay;
  const recordDate = environment.recordDate ?? defaults.recordDate;
  const capabilities = environment.capabilities ?? defaults.capabilities;
  const tier = environment.tier ?? defaults.tier;
  const datasets = environment.datasets ?? defaults.datasets;
  const input = readInput(given, `${path}.given`, { context, overlay }, diagnostics);
  if (input === undefined) return undefined;
  return {
    scenarioId,
    ...(typeof raw['description'] === 'string' ? { description: raw['description'] } : {}),
    input,
    env: {
      ...(recordDate === undefined ? {} : { recordDate }),
      ...(capabilities === undefined ? {} : { capabilities }),
      // A suite states what the artifact does, and a client-tier run reports every
      // server-tier rule deferred, so a scenario starts from the evidence default tier every
      // authoring and evidence path answers.
      tier: tier ?? DEFAULT_EVIDENCE_TIER,
    },
    datasets: datasets === undefined ? [] : [...new Set(datasets)].sort(compareCodePoints),
    assertions: readExpectations(raw['expect'], `${path}.expect`, diagnostics),
  };
}

function readInput(
  given: Readonly<Record<string, unknown>>,
  path: string,
  environment: {
    readonly context: Readonly<Record<string, unknown>> | undefined;
    readonly overlay: AccessOverlay | undefined;
  },
  diagnostics: ScenarioDiagnostic[],
): EvaluationInput | undefined {
  const values = given['values'];
  if (!isRecord(values)) return undefined;
  const redacted = given['redacted'];
  const sessionWrites = given['sessionWrites'];
  try {
    return toEvaluationInput({
      values,
      ...(environment.context === undefined ? {} : { context: environment.context }),
      ...(environment.overlay === undefined ? {} : { overlay: environment.overlay }),
      ...(redacted === undefined ? {} : { redacted }),
      ...(sessionWrites === undefined ? {} : { sessionWrites }),
    });
  } catch (cause) {
    if (!(cause instanceof AxiomError)) throw cause;
    diagnostics.push({
      code: 'SCENARIOS_INVALID',
      path: `${path}${(cause.path ?? '').replace(/^\$/, '')}`,
      detail: cause.message,
    });
    return undefined;
  }
}

function readOverlay(
  value: unknown,
  path: string,
  diagnostics: ScenarioDiagnostic[],
): AccessOverlay | undefined {
  // The runtime's reader either admits the overlay or refuses it with a path; a suite never
  // re-implements the 5×5 vocabulary it hands the engine.
  try {
    return toAccessOverlay(value, path);
  } catch (cause) {
    if (!(cause instanceof AxiomError)) throw cause;
    diagnostics.push({ code: 'SCENARIOS_INVALID', path, detail: cause.message });
    return undefined;
  }
}

/** Every assertion one `expect` block states, in a fixed order so a report is reproducible. */
function readExpectations(
  value: unknown,
  path: string,
  diagnostics: ScenarioDiagnostic[],
): readonly ScenarioAssertion[] {
  const expect = isRecord(value) ? value : {};
  const assertions: ScenarioAssertion[] = [];
  const add = (assertion: ScenarioAssertion | undefined): void => {
    if (assertion !== undefined) assertions.push(assertion);
  };
  for (const [index, entry] of listOf(expect['rules']).entries()) {
    add(readRuleAssertion(entry, `${path}.rules[${String(index)}]`, diagnostics));
  }
  for (const [index, entry] of listOf(expect['gateItems']).entries()) {
    add(readGateItemAssertion(entry, `${path}.gateItems[${String(index)}]`, diagnostics));
  }
  const ready = expect['ready'];
  if (typeof ready === 'boolean') assertions.push({ kind: 'ready', expected: ready });
  addFieldList(expect, 'visibleFields', 'fieldVisible', assertions);
  addFieldList(expect, 'hiddenFields', 'fieldHidden', assertions);
  addFieldList(expect, 'requiredFields', 'fieldRequired', assertions);
  addFieldList(expect, 'missingRequiredFields', 'fieldMissingRequired', assertions);
  addFieldList(expect, 'disabledFields', 'fieldDisabled', assertions);
  readRows(expect['rows'], `${path}.rows`, diagnostics, assertions);
  for (const [fieldId, expected] of recordEntries(expect['computed'])) {
    if (!isWireValue(expected)) continue;
    assertions.push({ kind: 'computed', fieldId, expected });
  }
  for (const [ruleId, gate] of recordEntries(expect['gates'])) {
    if (!isRecord(gate)) continue;
    const status = gate['status'];
    if (typeof status === 'string' && isOutcome(status)) {
      assertions.push({ kind: 'gateStatus', ruleId, expected: status });
    }
    const outcome = gate['outcome'];
    if (typeof outcome === 'string' && isGateOutcome(outcome)) {
      assertions.push({ kind: 'gateOutcome', ruleId, expected: outcome });
    }
    for (const itemId of listOf(gate['undeterminedItems'])) {
      if (typeof itemId === 'string') {
        assertions.push({ kind: 'gateUndeterminedItem', ruleId, itemId });
      }
    }
  }
  for (const [ruleId, screen] of recordEntries(expect['screens'])) {
    if (!isRecord(screen)) continue;
    const outcome = screen['outcome'];
    if (typeof outcome === 'string' && isScreenOutcome(outcome)) {
      assertions.push({ kind: 'screenOutcome', ruleId, expected: outcome });
    }
    for (const code of listOf(screen['reasonCodes'])) {
      if (typeof code === 'string') assertions.push({ kind: 'screenReason', ruleId, code });
    }
  }
  readExport(expect['exportSubmission'], assertions);
  const refused = expect['exportRefused'];
  if (isRecord(refused) && typeof refused['code'] === 'string') {
    assertions.push({ kind: 'exportRefused', code: refused['code'] });
  }
  // Two assertions on one target say the same thing twice or disagree; either way the report
  // could not state one answer, so the document is refused rather than resolved by order.
  const seen = new Set<string>();
  for (const assertion of assertions) {
    const key = assertionKey(assertion);
    if (seen.has(key)) {
      diagnostics.push({
        code: 'SCENARIOS_INVALID',
        path,
        detail: `${key} is asserted more than once`,
      });
    }
    seen.add(key);
  }
  for (const contradiction of contradictionsOf(assertions)) {
    diagnostics.push({ code: 'SCENARIOS_INVALID', path, detail: contradiction });
  }
  return assertions;
}

/**
 * Expectations that cannot both hold, in the terms the author wrote them.
 *
 * Each pair is one fact stated two ways, so a document that states both is refused rather than
 * resolved by whichever assertion the walk happened to reach first.
 */
function contradictionsOf(assertions: readonly ScenarioAssertion[]): readonly string[] {
  const hidden = new Set(
    assertions.flatMap((assertion) =>
      assertion.kind === 'fieldHidden' ? [assertion.fieldId] : [],
    ),
  );
  const carried = new Set(
    assertions.flatMap((assertion) =>
      assertion.kind === 'exportIncludes' || assertion.kind === 'exportValue'
        ? [assertion.fieldId]
        : [],
    ),
  );
  const contradictions: string[] = [];
  for (const assertion of assertions) {
    if (assertion.kind === 'fieldVisible' && hidden.has(assertion.fieldId)) {
      contradictions.push(`\`${assertion.fieldId}\` is asserted both visible and hidden`);
    }
    if (assertion.kind === 'exportExcludes' && carried.has(assertion.fieldId)) {
      contradictions.push(
        `\`${assertion.fieldId}\` is asserted both excluded from and carried by the submission`,
      );
    }
  }
  return contradictions;
}

function readRuleAssertion(
  value: unknown,
  path: string,
  diagnostics: ScenarioDiagnostic[],
): ScenarioAssertion | undefined {
  if (!isRecord(value) || typeof value['ruleId'] !== 'string') return undefined;
  const observation = observationOf(value, path, diagnostics);
  if (observation === undefined) return undefined;
  const rowKey = value['rowKey'];
  return {
    kind: 'rule',
    ruleId: value['ruleId'],
    ...(typeof rowKey === 'string' || typeof rowKey === 'number' ? { rowKey } : {}),
    observation,
  };
}

function readGateItemAssertion(
  value: unknown,
  path: string,
  diagnostics: ScenarioDiagnostic[],
): ScenarioAssertion | undefined {
  if (!isRecord(value)) return undefined;
  const ruleId = value['ruleId'];
  const itemId = value['itemId'];
  if (typeof ruleId !== 'string' || typeof itemId !== 'string') return undefined;
  const observation = observationOf(value, path, diagnostics);
  if (observation === undefined) return undefined;
  return { kind: 'gateItem', ruleId, itemId, observation };
}

/** The tagged observation one assertion states; the metaschema proved exactly one tag. */
function observationOf(
  value: Readonly<Record<string, unknown>>,
  path: string,
  diagnostics: ScenarioDiagnostic[],
): Observation | undefined {
  const outcome = value['outcome'];
  if (typeof outcome === 'string' && isOutcome(outcome)) {
    return { kind: 'outcome', outcome };
  }
  const screen = value['screen'];
  if (typeof screen === 'string' && isVectorScreenOutcome(screen)) {
    return { kind: 'screen', outcome: screen };
  }
  const expected = value['value'];
  if (isWireValue(expected)) return { kind: 'value', value: expected };
  diagnostics.push({
    code: 'SCENARIOS_INVALID',
    path,
    detail: 'an assertion states one of outcome, screen or value',
  });
  return undefined;
}

function addFieldList(
  expect: Readonly<Record<string, unknown>>,
  member: string,
  kind: 'fieldVisible' | 'fieldHidden' | 'fieldRequired' | 'fieldMissingRequired' | 'fieldDisabled',
  assertions: ScenarioAssertion[],
): void {
  for (const fieldId of listOf(expect[member])) {
    if (typeof fieldId === 'string') assertions.push({ kind, fieldId });
  }
}

function readRows(
  value: unknown,
  path: string,
  diagnostics: ScenarioDiagnostic[],
  assertions: ScenarioAssertion[],
): void {
  for (const [fieldId, rows] of recordEntries(value)) {
    for (const [rowKeyText, expectation] of recordEntries(rows)) {
      if (!isRecord(expectation)) continue;
      for (const fact of ROW_FACTS) {
        const stated = expectation[fact];
        if (stated === undefined) continue;
        const at = `${path}.${fieldId}.${rowKeyText}.${fact}`;
        if (fact === 'missingRequired') {
          if (typeof stated !== 'string' || !isRequiredStatus(stated)) {
            diagnostics.push({
              code: 'SCENARIOS_INVALID',
              path: at,
              detail: 'missingRequired is missing, satisfied, undetermined or deferred',
            });
            continue;
          }
          assertions.push({
            kind: 'rowFact',
            fieldId,
            rowKeyText,
            fact,
            expected: stated,
          });
          continue;
        }
        if (typeof stated !== 'boolean') {
          diagnostics.push({ code: 'SCENARIOS_INVALID', path: at, detail: `${fact} is a boolean` });
          continue;
        }
        assertions.push({ kind: 'rowFact', fieldId, rowKeyText, fact, expected: stated });
      }
    }
  }
}

function readExport(value: unknown, assertions: ScenarioAssertion[]): void {
  if (!isRecord(value)) return;
  for (const fieldId of listOf(value['includes'])) {
    if (typeof fieldId === 'string') assertions.push({ kind: 'exportIncludes', fieldId });
  }
  for (const fieldId of listOf(value['excludes'])) {
    if (typeof fieldId === 'string') assertions.push({ kind: 'exportExcludes', fieldId });
  }
  for (const [fieldId, expected] of recordEntries(value['values'])) {
    if (isWireValue(expected)) assertions.push({ kind: 'exportValue', fieldId, expected });
  }
}

/**
 * The identity two assertions share when they state the same target.
 *
 * The row text is part of a row's identity here because the row key's wire type is not known
 * until the record is read; the runner refuses an ambiguous text and names the typed key.
 */
function assertionKey(assertion: ScenarioAssertion): string {
  switch (assertion.kind) {
    case 'rule':
      return `rule ${assertion.ruleId}${assertion.rowKey === undefined ? '' : ` at ${String(assertion.rowKey)}`}`;
    case 'gateItem':
      return `gate item ${assertion.ruleId}/${assertion.itemId}`;
    case 'rowFact':
      return `row ${assertion.fieldId} at ${assertion.rowKeyText} ${assertion.fact}`;
    case 'screenReason':
      return `screen reason ${assertion.ruleId} ${assertion.code}`;
    case 'gateUndeterminedItem':
      return `undetermined gate item ${assertion.ruleId}/${assertion.itemId}`;
    case 'exportRefused':
      return 'export refusal';
    case 'exportIncludes':
      return `export includes ${assertion.fieldId}`;
    case 'exportExcludes':
      return `export excludes ${assertion.fieldId}`;
    case 'exportValue':
      return `export value ${assertion.fieldId}`;
    case 'computed':
      return `computed ${assertion.fieldId}`;
    case 'gateStatus':
      return `gate status ${assertion.ruleId}`;
    case 'gateOutcome':
      return `gate outcome ${assertion.ruleId}`;
    case 'screenOutcome':
      return `screen ${assertion.ruleId}`;
    case 'ready':
      return 'ready';
    case 'fieldVisible':
    case 'fieldHidden':
    case 'fieldRequired':
    case 'fieldMissingRequired':
    case 'fieldDisabled':
      return `${assertion.kind} ${assertion.fieldId}`;
    default:
      return assertNever(assertion);
  }
}

/** The members of one record, or nothing when the member is absent or not a record. */
function recordEntries(value: unknown): readonly (readonly [string, unknown])[] {
  return isRecord(value) ? Object.entries(value) : [];
}

function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

/**
 * A member the metaschema proved is an object, carried into the type.
 *
 * Reaching the throw means the validator and this reader disagree about the contract, which is
 * a compiler defect rather than an author's mistake: a refusal here would report it as a bad
 * document.
 */
function expectRecord(value: unknown, path: string): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) throw new Error(`the scenario metaschema accepted a non-object at ${path}`);
  return value;
}

function expectTexts(value: unknown, path: string): readonly string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new Error(`the scenario metaschema accepted a non-text list at ${path}`);
  }
  return value;
}
