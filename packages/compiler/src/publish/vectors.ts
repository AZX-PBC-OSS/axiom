import {
  AxiomError,
  assertNever,
  DATASET_BUILTINS,
  DEFAULT_EVIDENCE_TIER,
  evaluateForm,
  isRecord,
  toEvaluationEnv,
  toEvaluationInput,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  ExprNode,
  FormSnapshot,
  ReportFacts,
  RuleResult,
  StaleLookupProvenance,
} from '@azx-pbc/axiom-runtime';
import { branchCredit } from '../scenarios/branch.js';
import type { BranchCredit } from '../scenarios/branch.js';
import { overrideKeptValue } from '../scenarios/credit.js';
import { normalizeEnvironment } from '../scenarios/environment.js';
import type { CommittedEnvironment } from '../scenarios/environment.js';
import { compareObservation } from '../scenarios/expectations.js';
import { observationOfExpected } from './observation.js';

/**
 * Running the vectors embedded in a compiled artifact.
 *
 * A vector is a claim about one rule: the record it states, the environment it runs under, and
 * the outcome or value it expects. Running it is one `evaluate()` of that record, and the verdict
 * is read through the same expectation decoder publish readiness uses, so a `SCREEN_*` on a
 * non-screen rule is refused here with the wording a publisher is refused it.
 *
 * This is the browser-safe half of `axiom-cli test`: it holds no file, no terminal and no clock, so a
 * preview runs an embedded vector exactly as CI does.
 */

/** One embedded vector, read as the input it evaluates, the environment it runs under and the verdict it asserts. */
interface TestCase {
  readonly caseId: string;
  readonly expected: unknown;
  readonly input: EvaluationInput;
  /** The environment members this case declares, over the command's own baseline. */
  readonly env: EvaluationEnv;
}

/** One vector read, or the cause that stopped it being readable. */
type TestCaseRead =
  | { readonly ok: true; readonly testCase: TestCase }
  | { readonly ok: false; readonly detail: string };

/** Whether one case's claim held, and what the run observed when it did not. */
export type VectorVerdict =
  | {
      readonly ok: true;
      /** What the observation is worth as evidence, decided by the one credit predicate. */
      readonly credit: BranchCredit;
    }
  | {
      readonly ok: false;
      /**
       * The one gap kind a failed case states: a case that ran and did not hold, a case whose
       * expectation states nothing about the rule that carries it, or a case that was judged
       * against a table version this artifact pins and the table could not answer.
       */
      readonly kind: 'failed_vector' | 'unreadable_expectation' | 'stale_dataset';
      readonly detail: string;
      /** The lines an author reads to repair the case: absent operands, then the rule's diagnostics. */
      readonly explanation: readonly string[];
    };

/** One embedded vector, judged against one evaluation of the artifact. */
export interface EmbeddedVector {
  readonly ruleId: string;
  /** The member the vector was read from, so a failure names its location in the artifact. */
  readonly path: string;
  /** The vector's one-based position in its rule's `testCases`. */
  readonly position: number;
  /** The case id the vector declares; absent only when the vector was not readable at all. */
  readonly caseId?: string;
  /**
   * The environment this case actually evaluated under, after its own `tier`, `recordDate` and
   * `capabilities` overrode the run baseline. Absent only when the vector was not readable.
   */
  readonly environment?: CommittedEnvironment;
  readonly verdict: VectorVerdict;
}

/**
 * Reads one embedded vector.
 *
 * The artifact's closed metaschema already proved the vector's shape, so the request readers
 * that own the input and environment contracts are the whole boundary parse: a case is the
 * input and the environment `toEvaluationInput`/`toEvaluationEnv` admit, and nothing here
 * re-asserts a member those readers validate. A vector either reader refuses is reported
 * with the cause it gave, so a malformed date or reference is named rather than skipped.
 */
function readTestCase(value: unknown): TestCaseRead {
  if (!isRecord(value)) return { ok: false, detail: 'a test case must be an object' };
  const caseId = value['caseId'];
  if (typeof caseId !== 'string') return { ok: false, detail: 'a test case declares a caseId' };
  try {
    // A case may declare the environment it runs under. Absent members leave the caller's
    // baseline untouched, so a vector written before the member existed runs unchanged.
    const input = toEvaluationInput({
      values: value['values'],
      ...(value['context'] === undefined ? {} : { context: value['context'] }),
      ...(value['redacted'] === undefined ? {} : { redacted: value['redacted'] }),
      ...(value['sessionWrites'] === undefined ? {} : { sessionWrites: value['sessionWrites'] }),
      ...(value['accessOverlay'] === undefined ? {} : { overlay: value['accessOverlay'] }),
    });
    const env = toEvaluationEnv({
      ...(value['capabilities'] === undefined ? {} : { capabilities: value['capabilities'] }),
      ...(value['recordDate'] === undefined ? {} : { recordDate: value['recordDate'] }),
      ...(value['tier'] === undefined ? {} : { tier: value['tier'] }),
    });
    return { ok: true, testCase: { caseId, expected: value['expected'], input, env } };
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    return { ok: false, detail: `${error.path ?? '$'}: ${error.message}` };
  }
}

/**
 * Whether one case's expectation held, and what its observation is worth as evidence.
 *
 * The comparison is the one `compareObservation` a scenario assertion also uses, so a screen
 * section, a row fold and a produced value are read identically down both paths. Credit is the
 * one `branchCredit` the suite classifier also reads, so a deferral that proves nothing is
 * reported the same way here as it is there — and a `defaultCompute` whose stored value an
 * override kept earns nothing, exactly as the suite path refuses it.
 */
function verdictOf(
  compiledRule: CompiledRule,
  rule: RuleResult,
  results: readonly RuleResult[],
  report: ReportFacts,
  expected: unknown,
  computed: FormSnapshot['computed'],
): VectorVerdict {
  const decoded = observationOfExpected(rule.kind, expected);
  if (!decoded.ok) {
    return { ok: false, kind: 'unreadable_expectation', detail: decoded.detail, explanation: [] };
  }
  const observation = decoded.observation;
  const compared = compareObservation(
    rule.ruleId,
    { kind: rule.kind, results, screen: report.screens?.[rule.ruleId]?.outcome },
    observation,
  );
  if (compared !== undefined) {
    return { ok: false, kind: 'failed_vector', detail: compared, explanation: [] };
  }
  // A retained stored value is the record's, not the writer's: the case agrees with the record
  // rather than proving the rule produced what it states. The suite path states the same refusal.
  if (overrideKeptValue(compiledRule, results, computed)) {
    return { ok: true, credit: { coverageEligible: false, refusal: 'override' } };
  }
  return { ok: true, credit: branchCredit(rule.kind, observation) };
}

/** The field ids a case supplies at the top level; a record member travels inside its container. */
function suppliedFieldIds(testCase: TestCase): ReadonlySet<string> {
  return new Set(Object.keys(testCase.input.values));
}

/**
 * Each declared field's top-level ancestor, so a nested or row member counts as supplied when
 * the case supplies the container it travels inside.
 */
function topLevelAncestors(fields: readonly CompiledField[]): ReadonlyMap<string, string> {
  const ancestors = new Map<string, string>();
  const visit = (declarations: readonly CompiledField[], root: string | undefined): void => {
    for (const field of declarations) {
      const container = root ?? field.fieldId;
      ancestors.set(field.fieldId, container);
      if (field.fields !== undefined) visit(field.fields, container);
    }
  };
  visit(fields, undefined);
  return ancestors;
}

/**
 * Why a case could not decide: the operands it never supplied, then the rule's own diagnostics.
 *
 * The verdict alone says "expected PASS, observed UNKNOWN", which could be any undecided operand.
 * The result already names the fields the rule read, so the one line an author needs is the field
 * the case left out; a diagnostic the rule raised says the rest. A nested field counts as supplied
 * when its container is, because the case carries record and row members inside the container
 * rather than as flat keys.
 */
function explanationLines(
  result: RuleResult,
  testCase: TestCase,
  report: ReportFacts,
  ruleId: string,
  ancestors: ReadonlyMap<string, string>,
): readonly string[] {
  const lines: string[] = [];
  const supplied = suppliedFieldIds(testCase);
  const absent = new Set<string>();
  for (const field of result.fields ?? []) {
    const container = ancestors.get(field.fieldId) ?? field.fieldId;
    if (!supplied.has(container)) absent.add(field.fieldId);
  }
  if (absent.size > 0) {
    lines.push(
      `  the case supplies no value for ${[...absent].map((fieldId) => `\`${fieldId}\``).join(', ')}, which the rule reads`,
    );
  }
  for (const diagnostic of report.diagnostics) {
    if (diagnostic.ruleId !== ruleId) continue;
    const field = diagnostic.fieldId === undefined ? '' : ` on \`${diagnostic.fieldId}\``;
    lines.push(`  diagnostic ${diagnostic.code}${field}`);
  }
  return lines;
}

/**
 * A table this rule's own expression names and a lookup that could not answer, or `undefined`.
 *
 * A report's `lookups` are the whole evaluation's, not one rule's, and a form evaluates every
 * rule for every vector. Crediting a rule with another rule's stale table would name a case that
 * never read it, so the table has to be one this rule's own expressions name. A rule that reads a
 * stale table through a computed member decides `UNKNOWN` from it, which the branch table already
 * refuses; this answers the direct operand, which is the one a report can name.
 */
function staleLookupOf(rule: CompiledRule, report: ReportFacts): StaleLookupProvenance | undefined {
  const stale = report.lookups.filter(isStaleLookup);
  if (stale.length === 0) return undefined;
  const named = datasetTablesOf(rule);
  return stale.find((entry) => named.has(entry.tableId));
}

/** Whether a report's lookup entry states a table that could not answer. */
function isStaleLookup(entry: ReportFacts['lookups'][number]): entry is StaleLookupProvenance {
  return 'reason' in entry;
}

/** Every expression slot of one rule, including the items and reasons a composing kind carries. */
function ruleExpressionsOf(rule: CompiledRule): readonly ExprNode[] {
  return [
    rule.expr,
    ...(rule.referWhen === undefined ? [] : [rule.referWhen]),
    ...Object.values(rule.params ?? {}),
    ...(rule.kind === 'screen' ? (rule.reasons ?? []).map((reason) => reason.when) : []),
    ...(rule.gate?.activeWhen === undefined ? [] : [rule.gate.activeWhen]),
    ...(rule.gate?.items ?? []).flatMap((item) => [item.expr, ...Object.values(item.params ?? {})]),
  ];
}

/** Every table id the dataset built-ins of one rule's expressions name. */
function datasetTablesOf(rule: CompiledRule): ReadonlySet<string> {
  const tables = new Set<string>();
  const visit = (node: ExprNode): void => {
    switch (node.kind) {
      case 'literal':
      case 'path':
        return;
      case 'list':
        for (const item of node.items) visit(item);
        return;
      case 'and':
      case 'or':
      case 'coalesce':
        for (const arg of node.args) visit(arg);
        return;
      case 'not':
        visit(node.args[0]);
        return;
      case 'compare':
        visit(node.args[0]);
        visit(node.args[1]);
        return;
      case 'if':
        for (const arg of node.args) visit(arg);
        return;
      case 'call': {
        const table = node.args[0];
        if (DATASET_BUILTINS.has(node.op) && table !== undefined && table.kind === 'path') {
          tables.add(table.path);
        }
        for (const arg of node.args) visit(arg);
        return;
      }
      case 'comprehension':
        visit(node.source);
        if (node.valueExpr !== undefined) visit(node.valueExpr);
        if (node.predicate !== undefined) visit(node.predicate);
        return;
      default:
        return assertNever(node);
    }
  };
  for (const expression of ruleExpressionsOf(rule)) visit(expression);
  return tables;
}

/**
 * Runs every vector the artifact embeds, in artifact order.
 *
 * A vector that cannot run and a vector that ran and did not hold are the same fact for the
 * publisher — the rule has no evidence — so both are reported as a failed verdict carrying the
 * reason. A vector whose rule read a table that could not answer is reported as the stale case it
 * is: the comparison may pass, but the evidence was judged against data the artifact does not
 * hold, so it grants no credit and names the case rather than folding it into "not firing".
 *
 * `env` is the caller's baseline; a case's own `tier`, `capabilities` and `recordDate` override it
 * member by member.
 */
export function runEmbeddedVectors(
  schema: CompiledSchema,
  env: EvaluationEnv,
): readonly EmbeddedVector[] {
  const ancestors = topLevelAncestors(schema.fields ?? []);
  const vectors: EmbeddedVector[] = [];
  for (const [index, rule] of (schema.rules ?? []).entries()) {
    const path = `$.rules[${String(index)}].testCases`;
    for (const [position, entry] of (rule.testCases ?? []).entries()) {
      const location = { ruleId: rule.ruleId, path, position: position + 1 };
      const read = readTestCase(entry);
      if (!read.ok) {
        vectors.push({
          ...location,
          verdict: {
            ok: false,
            kind: 'failed_vector',
            detail: `the vector is not a readable test case: ${read.detail}`,
            explanation: [],
          },
        });
        continue;
      }
      const testCase = read.testCase;
      // The case's own members win over the baseline; this is the evidence door, so an omitted
      // tier is the evidence default rather than the local evaluation default.
      const inherited: EvaluationEnv = { ...env, ...testCase.env };
      const evaluated: EvaluationEnv = {
        ...inherited,
        tier: inherited.tier ?? DEFAULT_EVIDENCE_TIER,
      };
      const environment = normalizeEnvironment(evaluated);
      const where = { ...location, caseId: testCase.caseId, environment };
      const snapshot = evaluateForm(schema, testCase.input, evaluated);
      const report = snapshot.report;
      const results = report.rules.filter((result) => result.ruleId === rule.ruleId);
      // An expression that raised reports `UNKNOWN`, which is also what a designed undetermined
      // input reports. A case that matched on `UNKNOWN` alone would record a broken rule as
      // working behaviour, so the raised diagnostic decides it.
      const raised = report.diagnostics.some(
        (diagnostic) => diagnostic.code === 'ENGINE_ERROR' && diagnostic.ruleId === rule.ruleId,
      );
      if (raised) {
        vectors.push({
          ...where,
          verdict: {
            ok: false,
            kind: 'failed_vector',
            detail: 'the rule raised ENGINE_ERROR, so the case proves nothing',
            explanation: [],
          },
        });
        continue;
      }
      const stale = staleLookupOf(rule, report);
      if (stale !== undefined) {
        vectors.push({
          ...where,
          verdict: {
            ok: false,
            kind: 'stale_dataset',
            detail: `table \`${stale.tableId}\` could not answer at the pinned version (${stale.reason})`,
            explanation: [],
          },
        });
        continue;
      }
      const [first] = results;
      if (first === undefined) {
        vectors.push({
          ...where,
          verdict: {
            ok: false,
            kind: 'failed_vector',
            detail: 'the record produced no result for this rule',
            explanation: [],
          },
        });
        continue;
      }
      const verdict = verdictOf(rule, first, results, report, testCase.expected, snapshot.computed);
      vectors.push({
        ...where,
        verdict: verdict.ok
          ? verdict
          : {
              ...verdict,
              explanation: explanationLines(first, testCase, report, rule.ruleId, ancestors),
            },
      });
    }
  }
  return vectors;
}
