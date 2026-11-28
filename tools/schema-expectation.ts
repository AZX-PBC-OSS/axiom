/**
 * What a schema vector claims, and the one judgement of it.
 *
 * A schema vector states a whole document, a record and the members of the report it expects.
 * The claim is parsed here and judged here, so the two things that read a claim — the
 * documentation gate and the Hermes bundle — cannot disagree about what it means. This module
 * imports only the runtime: it is carried by a bundle that has no compiler, so a claim is only
 * ever judged against an artifact the build step already compiled.
 */
import { andAll, canonicalizeRestricted, evaluate, exportSubmission } from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { DatasetDeclaration, LookupTableDocument } from '@azx-pbc/axiom-runtime/lookup';
import type {
  CompiledSchema,
  Diagnostic,
  EvaluationEnv,
  EvaluationInput,
  EvaluationReport,
  Outcome,
  RuleResult,
  ScreenOutcome,
} from '@azx-pbc/axiom-runtime';

/** Every outcome a rule result may state, in the order the runtime declares them. */
const OUTCOME_NAMES = ['PASS', 'FAIL', 'UNKNOWN', 'DEFERRED'] as const satisfies readonly Outcome[];

/** Every outcome a screen may state. */
const SCREEN_OUTCOME_NAMES = [
  'SCREEN_PASS',
  'SCREEN_FAIL',
  'SCREEN_REFER',
  'UNKNOWN',
  'DEFERRED',
] as const satisfies readonly ScreenOutcome[];

const EXPECTATION_MEMBERS = [
  'status',
  'rules',
  'gates',
  'screens',
  'diagnostics',
  'submission',
] as const;

export interface SchemaExpectation {
  /** `report.status`. */
  readonly status?: Outcome;
  /**
   * The verdict of each named rule, keyed by `ruleId`. An `item`-scoped rule reports once per
   * row, so the verdict stated here is the fold of every row, the way `rule_ok` folds it.
   */
  readonly rules?: Readonly<Record<string, Outcome>>;
  /** The status of each named gate, keyed by its rule's `ruleId`. */
  readonly gates?: Readonly<Record<string, Outcome>>;
  /** The five-state outcome of each named screen, keyed by its rule's `ruleId`. */
  readonly screens?: Readonly<Record<string, ScreenOutcome>>;
  /** Every diagnostic code the report carries, and no other, compared order-independently. */
  readonly diagnostics?: readonly string[];
  /** The whole submission projection, compared exactly, so an excluded value is absent. */
  readonly submission?: Readonly<Record<string, unknown>>;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOutcome(value: unknown): value is Outcome {
  return typeof value === 'string' && OUTCOME_NAMES.some((name) => name === value);
}

function isScreenOutcome(value: unknown): value is ScreenOutcome {
  return typeof value === 'string' && SCREEN_OUTCOME_NAMES.some((name) => name === value);
}

function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item: unknown) => typeof item === 'string');
}

export function refuse(where: string, detail: string): never {
  throw new Error(`${where}: ${detail}`);
}

/** Refuses a member the block does not define, so a misspelt expectation cannot pass. */
export function checkMembers(
  value: Record<string, unknown>,
  where: string,
  allowed: readonly string[],
): void {
  for (const name of Object.keys(value)) {
    if (!allowed.includes(name)) {
      refuse(where, `\`${name}\` is not a schema-vector member; expected ${allowed.join(', ')}`);
    }
  }
}

function readStatusMap<T extends string>(
  value: unknown,
  where: string,
  isMember: (candidate: unknown) => candidate is T,
): Readonly<Record<string, T>> {
  if (!isRecord(value)) refuse(where, 'expected an object keyed by rule identifier');
  const parsed: Record<string, T> = {};
  for (const [key, member] of Object.entries(value)) {
    if (!isMember(member)) {
      refuse(where, `\`${key}\` states ${JSON.stringify(member)}, which is not an outcome`);
    }
    parsed[key] = member;
  }
  if (Object.keys(parsed).length === 0) refuse(where, 'states no member; omit it instead');
  return parsed;
}

/** Reads one `expect` object. */
export function parseExpectation(value: unknown): SchemaExpectation {
  const where = 'expect';
  if (!isRecord(value)) refuse(where, 'expected an object of report members');
  checkMembers(value, where, EXPECTATION_MEMBERS);
  if (Object.keys(value).length === 0) {
    refuse(where, 'states no member; a vector that claims nothing checks nothing');
  }
  const status = value['status'];
  if (status !== undefined && !isOutcome(status)) {
    refuse(where, `\`status\` states ${JSON.stringify(status)}, which is not an outcome`);
  }
  const rules =
    value['rules'] === undefined
      ? undefined
      : readStatusMap(value['rules'], 'expect.rules', isOutcome);
  const gates =
    value['gates'] === undefined
      ? undefined
      : readStatusMap(value['gates'], 'expect.gates', isOutcome);
  const screens =
    value['screens'] === undefined
      ? undefined
      : readStatusMap(value['screens'], 'expect.screens', isScreenOutcome);
  const diagnostics = value['diagnostics'];
  if (diagnostics !== undefined && !isStringList(diagnostics)) {
    refuse('expect.diagnostics', 'expected a list of diagnostic codes');
  }
  const submission = value['submission'];
  if (submission !== undefined && !isRecord(submission)) {
    refuse('expect.submission', 'expected an object of projected values');
  }
  return {
    ...(status === undefined ? {} : { status }),
    ...(rules === undefined ? {} : { rules }),
    ...(gates === undefined ? {} : { gates }),
    ...(screens === undefined ? {} : { screens }),
    ...(diagnostics === undefined ? {} : { diagnostics }),
    ...(submission === undefined ? {} : { submission }),
  };
}

/** A value as canonical restricted text, so the two sides of a claim compare as text. */
function describeValue(value: unknown): string {
  try {
    return canonicalizeRestricted(value);
  } catch {
    return JSON.stringify(value);
  }
}

function diagnosticsOf(diagnostics: readonly Diagnostic[]): readonly string[] {
  return diagnostics.map((diagnostic) => diagnostic.code).toSorted();
}

/**
 * The verdict of each rule the report carries, keyed by `ruleId`.
 *
 * A rule is not one result: an `item`-scoped rule reports once per row, and every row keeps
 * the same `ruleId`. Keying a map by `ruleId` alone would silently keep the last row, so a
 * claim about a row-scoped rule would be answered by whichever row happened to be written
 * last. The fold is `andAll` — the same fold `rule_ok` reads — so a vector states the rule's
 * own verdict rather than one row's. The report's status instead classifies the individual row
 * results under `RULES-1.1.5`.
 */
function ruleVerdicts(results: readonly RuleResult[]): ReadonlyMap<string, Outcome> {
  const byRule = new Map<string, Outcome[]>();
  for (const result of results) {
    const rows = byRule.get(result.ruleId);
    if (rows === undefined) byRule.set(result.ruleId, [result.status]);
    else rows.push(result.status);
  }
  return new Map([...byRule].map(([ruleId, statuses]) => [ruleId, andAll(statuses)]));
}

/** The problems one executed report has against the members the vector declares. */
function reportExpectationProblems(
  report: EvaluationReport,
  expectation: SchemaExpectation,
  submission: () => Readonly<Record<string, unknown>>,
): readonly string[] {
  const problems: string[] = [];
  if (expectation.status !== undefined && report.status !== expectation.status) {
    problems.push(`expect.status: the report states ${report.status}`);
  }
  const statuses = ruleVerdicts(report.rules);
  for (const [ruleId, expected] of Object.entries(expectation.rules ?? {})) {
    const actual = statuses.get(ruleId);
    if (actual === undefined) {
      problems.push(`expect.rules.${ruleId}: the report declares no rule by that id`);
    } else if (actual !== expected) {
      problems.push(`expect.rules.${ruleId}: the rule states ${actual}`);
    }
  }
  for (const [gateId, expected] of Object.entries(expectation.gates ?? {})) {
    if (report.gates?.[gateId] === undefined) {
      problems.push(`expect.gates.${gateId}: the report declares no gate by that id`);
      continue;
    }
    const actual = statuses.get(gateId);
    if (actual !== expected) {
      problems.push(`expect.gates.${gateId}: the gate states ${actual ?? 'no status'}`);
    }
  }
  for (const [screenId, expected] of Object.entries(expectation.screens ?? {})) {
    const actual = report.screens?.[screenId]?.outcome;
    if (actual === undefined) {
      problems.push(`expect.screens.${screenId}: the report declares no screen by that id`);
    } else if (actual !== expected) {
      problems.push(`expect.screens.${screenId}: the screen states ${actual}`);
    }
  }
  if (expectation.diagnostics !== undefined) {
    const expected = [...expectation.diagnostics].toSorted();
    const actual = diagnosticsOf(report.diagnostics);
    if (describeValue(actual) !== describeValue(expected)) {
      problems.push(
        `expect.diagnostics: expected ${describeValue(expected)} but the report carries ${describeValue(actual)}`,
      );
    }
  }
  if (expectation.submission !== undefined) {
    let projected: Readonly<Record<string, unknown>>;
    try {
      projected = submission();
    } catch (cause) {
      // A projection that refuses (a signature travelling without a value it binds, say) is a
      // claim the document cannot satisfy, reported against the block rather than thrown past
      // the gate without its location.
      const detail = cause instanceof Error ? cause.message : String(cause);
      problems.push(`expect.submission: the projection refused: ${detail}`);
      return problems;
    }
    const expected = describeValue(expectation.submission);
    const actual = describeValue(projected);
    if (expected !== actual) {
      problems.push(`expect.submission: expected ${expected} but the projection is ${actual}`);
    }
  }
  return problems;
}

/** The compiled tables a vector evaluates against, and the declarations it compiled with. */
export interface SchemaTables {
  /**
   * The expression-facing declaration plus the version and canonical digest the compiled table
   * pins. It stays a runtime-only shape: the bundle that judges a vector carries no compiler.
   */
  readonly declarations: readonly (DatasetDeclaration & {
    readonly tableVersion: number;
    readonly sha256: string;
  })[];
  readonly documents: readonly LookupTableDocument[];
}

/** One schema vector, ready to evaluate on a host that carries no compiler. */
export interface SchemaVectorCase {
  readonly schema: CompiledSchema;
  readonly input: EvaluationInput;
  /** The declared environment, without a lookup store: a bundle inlines it as data. */
  readonly env: EvaluationEnv;
  readonly tables: SchemaTables | undefined;
  readonly expect: SchemaExpectation;
}

/** The environment a vector evaluates in: what it declares, plus the tables it carries. */
function evaluationEnvironment(
  env: EvaluationEnv,
  tables: SchemaTables | undefined,
): EvaluationEnv {
  return tables === undefined ? env : { ...env, lookup: new MemoryLookupStore(tables.documents) };
}

/** Every claim one schema vector makes that the result does not satisfy. */
export function schemaVectorProblems(vector: SchemaVectorCase): readonly string[] {
  const env = evaluationEnvironment(vector.env, vector.tables);
  const report = evaluate(vector.schema, vector.input, env);
  return reportExpectationProblems(report, vector.expect, () =>
    exportSubmission(vector.schema, vector.input, env),
  );
}
