import { describe, expect, it } from 'vitest';
import {
  createEngine,
  describeFormState,
  evaluate,
  exportSubmission,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  Diagnostic,
  EvaluationInput,
  EvaluationReport,
  ExprNode,
  Outcome,
  RuleKind,
  RuleResult,
} from '@azx-pbc/axiom-runtime';
import { assertNever } from '../model/errors.js';

/**
 * An absent list stays absent when a writer owns one of its row members,
 * `spec/semantics/rules-v1.md` `RULES-2.1.15` and `RULES-1.1.10`.
 *
 * The overlay that carries a writer's value merged its members over the submission at the
 * declaration path. For a record that is right — a writer can own a member of a container the
 * caller omitted. Applied to a list it fabricated a present, malformed one: the read returned
 * an empty record where an array was declared, so every `item` rule over the same array raised
 * `f_rows is not a list` and the report blamed the rule for an error nothing evaluated produced.
 * A list has no rows without the submission, so no row member can exist for a writer to own; the
 * read must keep the absence the clause reports once against the array.
 */

const FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_code' },
    fields: [
      { fieldId: 'f_code', primitive: 'string', control: 'text' },
      { fieldId: 'f_points', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_points_override',
        primitive: 'record',
        fields: [
          { fieldId: 'f_override_original', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_override_reason', primitive: 'string', control: 'text' },
          { fieldId: 'f_override_note', primitive: 'string', control: 'textarea' },
          { fieldId: 'f_override_by', primitive: 'string', control: 'text' },
        ],
      },
    ],
  },
];

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const intLiteral = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const strLiteral = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });
const boolLiteral = (value: boolean): ExprNode => ({ kind: 'literal', domain: 'boolean', value });
const present = (expr: ExprNode): ExprNode => ({ kind: 'call', op: 'present', args: [expr] });
const divideByZero: ExprNode = {
  kind: 'call',
  op: '//',
  args: [intLiteral(1), intLiteral(0)],
};

/** The reproduction's own default writer: `item` scope, array in `fieldId`, member in target. */
const DEFAULT_WRITER: CompiledRule = {
  ruleId: 'r_default',
  kind: 'defaultCompute',
  scope: 'item',
  evaluateOn: 'client',
  fieldId: 'f_rows',
  targetFieldId: 'f_points',
  overrideFieldId: 'f_points_override',
  expr: intLiteral(1),
};

/** An unrelated item rule over the same array: it must not inherit a diagnostic either. */
const NOTE_ENABLED: CompiledRule = {
  ruleId: 'r_enabled',
  kind: 'enabled',
  scope: 'item',
  evaluateOn: 'client',
  fieldId: 'f_rows',
  targetFieldId: 'f_note',
  expr: present(path('$it.f_note')),
};

function schema(rules: readonly CompiledRule[]): CompiledSchema {
  return {
    schemaId: 's_item_default',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    rules,
  };
}

function resultsFor(report: EvaluationReport, ruleId: string): readonly RuleResult[] {
  return report.rules.filter((result) => result.ruleId === ruleId);
}

function engineErrorsFor(report: EvaluationReport, ruleId: string): readonly Diagnostic[] {
  return report.diagnostics.filter(
    (diagnostic) => diagnostic.code === 'ENGINE_ERROR' && diagnostic.ruleId === ruleId,
  );
}

describe('an absent list with a written row member', () => {
  const artifact = schema([DEFAULT_WRITER, NOTE_ENABLED]);

  it('reports the default writer once, undetermined, and raises nothing', () => {
    const report = evaluate(artifact, { values: {} }, {});

    const written = resultsFor(report, 'r_default');
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({ status: 'UNKNOWN' });
    // The no-row result is about the array, not a row the absent list never held.
    expect(written[0]?.rowKey).toBeUndefined();
    expect(report.diagnostics).toEqual([]);
  });

  it('leaves a second item rule over the same array free of the writer’s error', () => {
    // The defect was shared state, not the writer: the fabricated list made every rule that
    // read the same array raise, and each blamed itself.
    const report = evaluate(artifact, { values: {} }, {});
    const enabled = resultsFor(report, 'r_enabled');

    expect(enabled).toHaveLength(1);
    expect(enabled[0]).toMatchObject({ status: 'UNKNOWN' });
    expect(enabled[0]?.rowKey).toBeUndefined();
    expect(engineErrorsFor(report, 'r_enabled')).toEqual([]);
    expect(engineErrorsFor(report, 'r_default')).toEqual([]);
    expect(report.status).toBe('UNKNOWN');
  });

  it('answers the second rule cleanly on its own', () => {
    // The baseline the defect contradicted: with no writer in the document the rule reports
    // UNKNOWN and nothing else, and adding the writer must not change that.
    const alone = evaluate(schema([NOTE_ENABLED]), { values: {} }, {});

    expect(resultsFor(alone, 'r_enabled')).toEqual([
      expect.objectContaining({ status: 'UNKNOWN' }),
    ]);
    expect(alone.diagnostics).toEqual([]);
  });

  it('invents neither the list nor a row for it', () => {
    const input: EvaluationInput = { values: {} };
    expect(exportSubmission(artifact, input, {})).toEqual({});

    const state = describeFormState(artifact, input);
    const points = state.fields.find((field) => field.fieldId === 'f_points');
    const note = state.fields.find((field) => field.fieldId === 'f_note');
    expect(points?.rows ?? []).toEqual([]);
    expect(note?.rows ?? []).toEqual([]);
  });

  it('answers the same report through a stateful session', () => {
    // The defect lived in the read fold both doors share, so the session must agree with the
    // stateless evaluation byte for byte (`ENGINE-7.1.4`) — and it must agree on the absence of
    // a diagnostic, not merely on the rule status.
    const input: EvaluationInput = { values: {} };
    const stateless = evaluate(artifact, input, {});
    const stateful = createEngine(artifact, { input }).report();

    expect(resultsFor(stateful, 'r_default')).toEqual([
      expect.objectContaining({ status: 'UNKNOWN' }),
    ]);
    expect(stateful.diagnostics).toEqual([]);
    expect(stateful.reportHash).toBe(stateless.reportHash);
  });

  it('produces no result and no diagnostic for a present empty list', () => {
    const report = evaluate(artifact, { values: { f_rows: [] } }, {});

    expect(report.rules).toEqual([]);
    expect(report.diagnostics).toEqual([]);
    expect(report.status).toBe('PASS');
  });

  it('evaluates the one row it is given', () => {
    const report = evaluate(artifact, { values: { f_rows: [{ f_code: 'a' }] } }, {});

    expect(resultsFor(report, 'r_default')).toEqual([
      expect.objectContaining({ rowKey: 'a', status: 'PASS', value: 1 }),
    ]);
    // `present($it.f_note)` is false for the row, so the control is not enabled: the declared
    // branch, not an error.
    expect(resultsFor(report, 'r_enabled')).toEqual([
      expect.objectContaining({ rowKey: 'a', status: 'FAIL' }),
    ]);
    expect(report.diagnostics).toEqual([]);
  });
});

/**
 * The same absent-list shape across every item kind. A background writer owns a member of the
 * list in each document, because that writer's overlay entry is what used to fabricate the
 * present value; the rule under test is a second reader of the same array.
 */
const SHADOW_WRITER: CompiledRule = {
  ruleId: 'r_shadow',
  kind: 'compute',
  scope: 'item',
  evaluateOn: 'client',
  fieldId: 'f_rows',
  targetFieldId: 'f_points',
  expr: intLiteral(1),
};

/** The item kinds this suite builds a rule for; a `gate` or `screen` is not an item rule. */
type RowMemberKind = Exclude<RuleKind, 'gate' | 'screen'>;

interface KindCase {
  readonly kind: RowMemberKind;
  readonly targetFieldId?: string;
  /** An expression whose answer is the one a single row takes for this kind. */
  readonly rowExpr: ExprNode;
  readonly rowStatus: Outcome;
}

const ROW_MEMBER_KINDS: readonly KindCase[] = [
  {
    kind: 'compute',
    targetFieldId: 'f_note',
    rowExpr: strLiteral('x'),
    rowStatus: 'PASS',
  },
  {
    kind: 'defaultCompute',
    targetFieldId: 'f_note',
    rowExpr: strLiteral('x'),
    rowStatus: 'PASS',
  },
  { kind: 'validate', rowExpr: boolLiteral(true), rowStatus: 'PASS' },
  { kind: 'required', targetFieldId: 'f_note', rowExpr: boolLiteral(true), rowStatus: 'PASS' },
  {
    kind: 'enabled',
    targetFieldId: 'f_note',
    rowExpr: present(path('$it.f_note')),
    rowStatus: 'FAIL',
  },
  // The compiler refuses an item-scoped `visible` rule; the runtime still answers the shape
  // total rather than raising, so a hand-built artifact cannot invent an error with it.
  { kind: 'visible', rowExpr: boolLiteral(true), rowStatus: 'PASS' },
];

function ruleUnderTest(entry: KindCase, expr: ExprNode, ruleId: string): CompiledRule {
  const base = {
    ruleId,
    scope: 'item' as const,
    fieldId: 'f_rows',
    evaluateOn: 'client' as const,
    expr,
    ...(entry.targetFieldId === undefined ? {} : { targetFieldId: entry.targetFieldId }),
  };
  switch (entry.kind) {
    case 'validate':
      return { ...base, kind: 'validate', severity: 'warn', messageKey: 'validate.row' };
    case 'compute':
    case 'defaultCompute':
    case 'required':
    case 'enabled':
    case 'visible':
      return { ...base, kind: entry.kind };
    default:
      return assertNever(entry.kind);
  }
}

function statusFor(
  report: EvaluationReport,
  ruleId: string,
): readonly { readonly rowKey: string | number | undefined; readonly status: Outcome }[] {
  return resultsFor(report, ruleId).map(({ rowKey, status }) => ({ rowKey, status }));
}

describe('every item kind over an absent list', () => {
  const CASES: readonly KindCase[] = ROW_MEMBER_KINDS;

  it.each(CASES)('answers $kind once against the array and raises nothing', (entry: KindCase) => {
    const rule = ruleUnderTest(entry, entry.rowExpr, 'r_under_test');
    const report = evaluate(schema([SHADOW_WRITER, rule]), { values: {} }, {});

    expect(statusFor(report, 'r_under_test')).toEqual([{ rowKey: undefined, status: 'UNKNOWN' }]);
    expect(engineErrorsFor(report, 'r_under_test')).toEqual([]);
    expect(engineErrorsFor(report, 'r_shadow')).toEqual([]);
    // A `required` rule that cannot read its rows is unsatisfied *and* says why; that cause
    // is its own and is not an engine refusal.
    expect(report.diagnostics.filter((entry) => entry.code === 'ENGINE_ERROR')).toEqual([]);
  });

  it.each(CASES)('produces no result for $kind over a present empty list', (entry: KindCase) => {
    const rule = ruleUnderTest(entry, entry.rowExpr, 'r_under_test');
    const report = evaluate(schema([SHADOW_WRITER, rule]), { values: { f_rows: [] } }, {});

    expect(resultsFor(report, 'r_under_test')).toEqual([]);
    expect(report.diagnostics).toEqual([]);
  });

  it.each(CASES)('answers the one row it is given for $kind', (entry: KindCase) => {
    const rule = ruleUnderTest(entry, entry.rowExpr, 'r_under_test');
    const report = evaluate(
      schema([SHADOW_WRITER, rule]),
      { values: { f_rows: [{ f_code: 'a' }] } },
      {},
    );

    expect(statusFor(report, 'r_under_test')).toEqual([{ rowKey: 'a', status: entry.rowStatus }]);
    expect(report.diagnostics.filter((entry) => entry.code === 'ENGINE_ERROR')).toEqual([]);
  });

  it.each(CASES)('still reports $kind’s genuine raise', (entry: KindCase) => {
    const rule = ruleUnderTest(entry, divideByZero, 'r_under_test');
    const report = evaluate(
      schema([SHADOW_WRITER, rule]),
      { values: { f_rows: [{ f_code: 'a', f_points: 2 }] } },
      {},
    );

    // The row's expression raises, so the row is undecided and the engine refusal is stated
    // against that rule — the fix must not turn a real error into a silent answer.
    expect(statusFor(report, 'r_under_test')).toEqual([{ rowKey: 'a', status: 'UNKNOWN' }]);
    expect(engineErrorsFor(report, 'r_under_test')).toHaveLength(1);
    expect(engineErrorsFor(report, 'r_under_test')[0]).toMatchObject({ rowKey: 'a' });
  });

  it('attributes a requirement’s own cause to that requirement only', () => {
    const requirement: CompiledRule = {
      ruleId: 'r_under_test',
      kind: 'required',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_note',
      evaluateOn: 'client',
      expr: boolLiteral(true),
    };
    const report = evaluate(schema([SHADOW_WRITER, requirement]), { values: {} }, {});

    // An unreadable requirement is unsatisfied and says why with its own code (`RULES-2.1.5`).
    // The cause is not an engine refusal, and it names only the rule that decided it.
    expect(report.diagnostics).toEqual([
      expect.objectContaining({
        code: 'REQUIRED_UNKNOWN',
        ruleId: 'r_under_test',
        fieldId: 'f_note',
      }),
    ]);
    expect(report.diagnostics.filter((entry) => entry.code === 'ENGINE_ERROR')).toEqual([]);
  });
});
