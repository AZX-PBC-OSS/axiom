import { AxiomError, isRecord, projectSubmission } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  Diagnostic,
  EvaluationInput,
  FormFieldState,
  FormGateState,
  FormScreenState,
  FormSnapshot,
  FormState,
  GateItemResult,
  RuleResult,
  SubmissionSnapshot,
} from '@azx-pbc/axiom-runtime';

/**
 * What one scenario's assertions are judged against, and how it is read once.
 *
 * One evaluation produces the report, the access answer, the writer overlay and the derived form
 * state; this module turns those into the indexes every judgement reads, so a scenario of thirty
 * assertions walks the rules and results once rather than thirty times.
 */

/**
 * What one scenario's submission projects to.
 *
 * A refusal is an answer, not a failure: a record whose signature would travel without a value it
 * covers has no submission, and a suite asserts that with `exportRefused`. Any other error is a
 * programmer error and reaches the caller.
 */
export type SubmissionProjection =
  | { readonly kind: 'values'; readonly values: Readonly<Record<string, unknown>> }
  | { readonly kind: 'refused'; readonly code: string };

/** Everything one scenario's assertions are judged against. */
export interface ScenarioEvidence {
  readonly compiled: CompiledSchema;
  readonly input: EvaluationInput;
  readonly snapshot: FormSnapshot;
  readonly state: FormState;
}

/** The projection of one evaluation's submission, from the snapshot the evaluation already holds. */
export function projectScenarioSubmission(evidence: ScenarioEvidence): SubmissionProjection {
  const snapshot: SubmissionSnapshot = {
    report: evidence.snapshot.report,
    access: evidence.snapshot.access.snapshotAccess(),
    window: evidence.snapshot.access,
  };
  try {
    return {
      kind: 'values',
      values: projectSubmission(evidence.compiled, evidence.input, snapshot),
    };
  } catch (cause) {
    if (!(cause instanceof AxiomError) || cause.code !== 'SIGNATURE_COVER_EXCLUDED') throw cause;
    return { kind: 'refused', code: cause.code };
  }
}

/** Everything one judgement reads, indexed from one evaluation. */
export interface ScenarioFacts {
  readonly compiled: CompiledSchema;
  readonly results: ReadonlyMap<string, readonly RuleResult[]>;
  readonly fields: ReadonlyMap<string, FormFieldState>;
  readonly gates: ReadonlyMap<string, FormGateState>;
  readonly screens: ReadonlyMap<string, FormScreenState>;
  readonly computed: FormSnapshot['computed'];
  readonly state: FormState;
  readonly projection: SubmissionProjection;
  readonly diagnostics: readonly Diagnostic[];
}

/** The indexes one evaluation's assertions read. */
export function factsOf(
  evidence: ScenarioEvidence,
  projection: SubmissionProjection,
): ScenarioFacts {
  return {
    compiled: evidence.compiled,
    results: indexResults(evidence.snapshot.report.rules),
    fields: new Map(evidence.state.fields.map((field) => [field.fieldId, field] as const)),
    gates: new Map(evidence.state.gates.map((gate) => [gate.gateId, gate] as const)),
    screens: new Map(evidence.state.screens.map((screen) => [screen.screenId, screen] as const)),
    computed: evidence.snapshot.computed,
    state: evidence.state,
    projection,
    diagnostics: evidence.snapshot.report.diagnostics,
  };
}

/** One rule's results, which an item-scoped rule states once per row. */
export function resultsOf(facts: ScenarioFacts, ruleId: string): readonly RuleResult[] {
  return facts.results.get(ruleId) ?? [];
}

/** The artifact's declaration of one rule, when it declares it. */
export function ruleOf(facts: ScenarioFacts, ruleId: string): CompiledRule | undefined {
  return (facts.compiled.rules ?? []).find((rule) => rule.ruleId === ruleId);
}

/** One gate item's result, when the report states it. */
export function itemOf(
  facts: ScenarioFacts,
  gateId: string,
  itemId: string,
): GateItemResult | undefined {
  return facts.gates.get(gateId)?.items.find((item) => item.itemId === itemId);
}

/** The index every result is read through, keyed by the rule that produced it. */
export function indexResults(
  results: readonly RuleResult[],
): ReadonlyMap<string, readonly RuleResult[]> {
  const index = new Map<string, RuleResult[]>();
  for (const result of results) {
    const list = index.get(result.ruleId);
    if (list === undefined) index.set(result.ruleId, [result]);
    else list.push(result);
  }
  return index;
}

/** Whether a rule raised `ENGINE_ERROR`, which leaves its reported outcome unproven. */
export function hasEngineError(facts: ScenarioFacts, ruleId: string): boolean {
  return facts.diagnostics.some(
    (diagnostic) => diagnostic.code === 'ENGINE_ERROR' && diagnostic.ruleId === ruleId,
  );
}

/**
 * The one field-scope writer of a target, or `undefined` when no rule or several rules write it.
 *
 * A compiled artifact refuses two writers of one target, so "several" is a hand-built artifact's
 * shape rather than an author's.
 */
export function writerOf(facts: ScenarioFacts, fieldId: string): CompiledRule | undefined {
  const writers = writersOf(facts, fieldId);
  return writers.length === 1 ? writers[0] : undefined;
}

/** Every field-scope writer of one target, in declaration order. */
export function writersOf(facts: ScenarioFacts, fieldId: string): readonly CompiledRule[] {
  return writerRulesOf(facts.compiled, fieldId);
}

/**
 * Every field-scope writer of one target, read from the artifact alone.
 *
 * The same answer a caller with facts asks, for a consumer that holds only the artifact — a
 * publish report counting an attempt against the rule a `computed` target names, for example —
 * so "who writes this field" has one derivation rather than two.
 */
export function writerRulesOf(compiled: CompiledSchema, fieldId: string): readonly CompiledRule[] {
  return (compiled.rules ?? []).filter(
    (rule) =>
      rule.scope !== 'item' &&
      rule.fieldId === fieldId &&
      (rule.kind === 'compute' || rule.kind === 'defaultCompute'),
  );
}

/** The row one result states, as a suffix a failure message names. */
export function atRow(result: RuleResult | undefined): string {
  return result?.rowKey === undefined ? '' : ` at row ${String(result.rowKey)}`;
}

/**
 * Where a submission projection carries one field, or why no export assertion can address it.
 *
 * A record member travels inside its container's object, so the projection carries it at the
 * path its declaration nests it at. A field inside a list is carried once per row, and an
 * export assertion states no row key, so no path addresses one.
 */
export type ProjectionPath =
  | { readonly kind: 'path'; readonly path: readonly string[] }
  | { readonly kind: 'under_list' }
  | { readonly kind: 'undeclared' };

/** The path one declared field's value takes in a submission projection. */
export function projectionPathOf(compiled: CompiledSchema, fieldId: string): ProjectionPath {
  const visit = (
    members: readonly CompiledField[],
    prefix: readonly string[],
    underList: boolean,
  ): ProjectionPath | undefined => {
    for (const member of members) {
      const path = [...prefix, member.fieldId];
      if (member.fieldId === fieldId) {
        return underList ? { kind: 'under_list' } : { kind: 'path', path };
      }
      if (member.fields === undefined) continue;
      const found = visit(member.fields, path, underList || member.primitive === 'array');
      if (found !== undefined) return found;
    }
    return undefined;
  };
  return visit(compiled.fields, [], false) ?? { kind: 'undeclared' };
}

/**
 * Whether the submission carries one declared field, or `undefined` when the projection cannot
 * say.
 *
 * The projection is the one authority for what a record exports — access, `onHide` and signature
 * coverage already decided it — so a consumer that must not reach a withheld value asks this
 * rather than re-deriving the policy. `true` means the field is present in the submission,
 * `false` means it is not, and `undefined` means the field has no addressable path: the
 * projection itself refused (a signature that would travel without a value it binds), the field
 * sits inside a list and is carried per row, or the artifact does not declare it.
 */
export function submissionCarries(
  compiled: CompiledSchema,
  projection: SubmissionProjection,
  fieldId: string,
): boolean | undefined {
  if (projection.kind !== 'values') return undefined;
  const located = projectionPathOf(compiled, fieldId);
  if (located.kind !== 'path') return undefined;
  let node: unknown = projection.values;
  for (const step of located.path) {
    if (!isRecord(node) || !Object.hasOwn(node, step)) return false;
    node = node[step];
  }
  return true;
}

/** The value one writer states, as the submission can be asked whether it carries it. */
export type ValueSubject =
  | { readonly kind: 'field'; readonly fieldId: string }
  | { readonly kind: 'row'; readonly arrayFieldId: string; readonly memberId: string };

/**
 * The value one rule produces, when its kind states one.
 *
 * An item-scoped writer states one value per row, under the member it names on each row; every
 * other writer states its declared field.
 */
export function valueSubjectOf(rule: CompiledRule | undefined): ValueSubject | undefined {
  if (rule === undefined) return undefined;
  if (rule.kind !== 'compute' && rule.kind !== 'defaultCompute') return undefined;
  if (rule.fieldId === undefined) return undefined;
  if (rule.scope !== 'item') return { kind: 'field', fieldId: rule.fieldId };
  return rule.targetFieldId === undefined
    ? undefined
    : { kind: 'row', arrayFieldId: rule.fieldId, memberId: rule.targetFieldId };
}

/**
 * Whether the submission carries one produced value, or `undefined` when it cannot say.
 *
 * A row-scoped writer's value is carried only when *every* projected row holds its member: a
 * projection that withholds it on any row is one where the observed row may be a row the record
 * does not export, and a diagnostic that printed the value could print a withheld one.
 */
export function submissionCarriesValue(
  compiled: CompiledSchema,
  projection: SubmissionProjection,
  subject: ValueSubject,
): boolean | undefined {
  if (subject.kind === 'field') return submissionCarries(compiled, projection, subject.fieldId);
  if (projection.kind !== 'values') return undefined;
  const located = projectionPathOf(compiled, subject.arrayFieldId);
  if (located.kind !== 'path') return undefined;
  let node: unknown = projection.values;
  for (const step of located.path) {
    if (!isRecord(node) || !Object.hasOwn(node, step)) return false;
    node = node[step];
  }
  if (!Array.isArray(node)) return undefined;
  return node.every((row) => isRecord(row) && Object.hasOwn(row, subject.memberId));
}
