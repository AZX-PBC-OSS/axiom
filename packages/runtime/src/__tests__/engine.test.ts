import { describe, expect, it } from 'vitest';
import { canonicalizeRestricted, createEngine, evaluate } from '@azx-pbc/axiom-runtime';
import { evaluateAllNaive } from '@azx-pbc/axiom-runtime/testing';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EngineFieldState,
  ExprNode,
} from '@azx-pbc/axiom-runtime';

/**
 * The stateful session: incremental passes, guarded writes, atomic batches, subscriptions and
 * the observation seams that make an evaluation count falsifiable.
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const stringLiteral = (value: string): ExprNode => ({
  kind: 'literal',
  domain: 'string',
  value,
});
const multiply = (left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'call',
  op: '*',
  args: [left, right],
});
const compare = (op: '>=' | '==', left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op,
  args: [left, right],
});

function field(fieldId: string, primitive: CompiledField['primitive']): CompiledField {
  return { fieldId, primitive, control: primitive === 'integer' ? 'integer' : 'text' };
}

function compute(ruleId: string, fieldId: string, expr: ExprNode): CompiledRule {
  return { ruleId, kind: 'compute', scope: 'field', fieldId, evaluateOn: 'client', expr };
}

function validate(ruleId: string, fieldId: string, expr: ExprNode): CompiledRule {
  return {
    ruleId,
    kind: 'validate',
    scope: 'field',
    fieldId,
    evaluateOn: 'client',
    messageKey: `validate.${ruleId}`,
    expr,
  };
}

function schema(fields: readonly CompiledField[], rules: readonly CompiledRule[]): CompiledSchema {
  return { schemaId: 'test_engine', schemaVersion: 1, exprVersion: 1, fields, rules };
}

const FIELDS: readonly CompiledField[] = [
  field('f_qty', 'integer'),
  field('f_total', 'integer'),
  field('f_note', 'string'),
  field('f_name', 'string'),
];

const RULES: readonly CompiledRule[] = [
  compute('r_total', 'f_total', multiply(path('f_qty'), integer(2))),
  validate('r_qty', 'f_qty', compare('>=', path('f_qty'), integer(0))),
  validate('r_note', 'f_note', compare('==', path('f_note'), stringLiteral('ok'))),
];

function engine(initial: Readonly<Record<string, unknown>> = { f_qty: 1, f_note: 'ok' }) {
  return createEngine(schema(FIELDS, RULES), {
    input: { values: initial, overlay: OPEN },
    ports: {},
  });
}

/** An overlay that grants the session's owner a write everywhere. */
const OPEN = { accessVersion: 1, defaultAccess: 'read_write' as const, rules: [] };

/** The delivered value of one binding: its own value, or the one a writer owns. */
function valueOf(field: EngineFieldState): unknown {
  if (field.value.kind === 'value') return field.value.value;
  if (field.computation.kind === 'value') return field.computation.value;
  return field.value.kind;
}

/** The status one rule's result states in the committed report. */
function statusOf(
  session: { report(): { rules: readonly { ruleId: string; status: string }[] } },
  ruleId: string,
): string | undefined {
  return session.report().rules.find((rule) => rule.ruleId === ruleId)?.status;
}

describe('the stateful session', () => {
  it('derives the computed value and the report a stateless evaluation produces', () => {
    const session = engine();
    expect(valueOf(session.getField('f_total'))).toBe(2);
    const input = { values: session.values(), overlay: OPEN };
    expect(canonicalizeRestricted(session.report())).toBe(
      canonicalizeRestricted(evaluate(schema(FIELDS, RULES), input, {})),
    );
    expect(canonicalizeRestricted(session.report())).toBe(
      canonicalizeRestricted(evaluateAllNaive(schema(FIELDS, RULES), input, {})),
    );
  });

  it('recalculates only the dependents of the edited field', () => {
    const session = engine();
    expect(session.setValue({ fieldId: 'f_note' }, 'changed', 'user').outcome).toBe('committed');
    expect(session.lastPass().ruleEvaluations).toEqual({ r_note: 1 });
    expect(session.lastPass().consideredReads.map((ref) => ref.fieldId)).toEqual(['f_note']);
    expect(valueOf(session.getField('f_total'))).toBe(2);
  });

  it('revalidates user input and a computed reader when their shared input changes', () => {
    const rules: readonly CompiledRule[] = [
      ...RULES,
      validate('r_total_valid', 'f_total', compare('>=', path('f_total'), integer(0))),
    ];
    const session = createEngine(schema(FIELDS, rules), {
      input: { values: { f_qty: 1, f_note: 'ok' }, overlay: OPEN },
      ports: {},
    });
    expect(statusOf(session, 'r_qty')).toBe('PASS');
    expect(statusOf(session, 'r_total_valid')).toBe('PASS');

    expect(session.setValue({ fieldId: 'f_qty' }, -1, 'user').outcome).toBe('committed');
    expect(session.lastPass().ruleEvaluations).toEqual({
      r_qty: 1,
      r_total: 1,
      r_total_valid: 1,
    });
    expect(valueOf(session.getField('f_total'))).toBe(-2);
    expect(statusOf(session, 'r_qty')).toBe('FAIL');
    expect(statusOf(session, 'r_total_valid')).toBe('FAIL');
    expect(canonicalizeRestricted(session.report())).toBe(
      canonicalizeRestricted(
        evaluate(schema(FIELDS, rules), { values: session.values(), overlay: OPEN }, {}),
      ),
    );
  });

  it('evaluates nothing and notifies nobody when a write does not change the value', () => {
    const session = engine();
    const notified: string[] = [];
    session.subscribe('f_total', undefined, () => notified.push('f_total'));
    expect(session.setValue({ fieldId: 'f_qty' }, 1, 'user').outcome).toBe('committed');
    expect(session.lastPass().ruleEvaluations).toEqual({});
    expect(session.lastPass().notified).toEqual([]);
    expect(notified).toEqual([]);
  });

  it('moves a computed value in one patch for the binding it belongs to', () => {
    const session = engine();
    const outcome = session.setValue({ fieldId: 'f_qty' }, 4, 'user');
    expect(outcome).toMatchObject({ outcome: 'committed' });
    if (outcome.outcome !== 'committed') return;
    expect(outcome.patches).toContainEqual({
      kind: 'value',
      fieldId: 'f_total',
      value: 8,
    });
  });

  it('keeps a refused batch uncommitted and byte-identical', () => {
    const session = engine();
    const before = canonicalizeRestricted(session.report());
    const outcome = session.batch([
      { kind: 'value', ref: { fieldId: 'f_name' }, value: 'renamed', origin: 'user' },
      { kind: 'value', ref: { fieldId: 'f_qty' }, value: 'not an integer', origin: 'user' },
    ]);
    expect(outcome).toMatchObject({ outcome: 'refused', code: 'INVALID_VALUE', fieldId: 'f_qty' });
    expect(canonicalizeRestricted(session.report())).toBe(before);
    expect(session.lastPass().patches).toEqual([]);
  });

  it('refuses a user write to a signature and a write to a disabled field', () => {
    const signature: CompiledField = {
      fieldId: 'f_sign',
      primitive: 'signature_ref',
      control: 'signature_capture',
    };
    const disabledRule: CompiledRule = {
      ruleId: 'r_name_enabled',
      kind: 'enabled',
      scope: 'field',
      fieldId: 'f_name',
      evaluateOn: 'client',
      expr: compare('==', path('f_qty'), integer(99)),
    };
    const session = createEngine(schema([...FIELDS, signature], [...RULES, disabledRule]), {
      input: { values: { f_qty: 1, f_note: 'ok', f_sign: null }, overlay: OPEN },
      ports: {},
    });
    expect(session.setValue({ fieldId: 'f_sign' }, null, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_sign',
    });
    expect(session.setValue({ fieldId: 'f_name' }, 'x', 'user')).toMatchObject({
      outcome: 'refused',
      code: 'DISABLED',
      fieldId: 'f_name',
    });
  });

  it('isolates a context change to the rules that read that root', () => {
    const contextFields = [field('f_date_note', 'string'), field('f_tier_note', 'string')];
    const rules: readonly CompiledRule[] = [
      validate(
        'r_date',
        'f_date_note',
        compare('==', { kind: 'path', path: 'context.visitDate' }, stringLiteral('x')),
      ),
      validate(
        'r_tier',
        'f_tier_note',
        compare('==', { kind: 'path', path: 'context.tier' }, stringLiteral('x')),
      ),
    ];
    const compiled: CompiledSchema = {
      ...schema(contextFields, rules),
      context: {
        roots: [
          { path: 'visitDate', primitive: 'string' },
          { path: 'tier', primitive: 'string' },
        ],
      },
    };
    const session = createEngine(compiled, {
      input: { values: {}, context: { visitDate: 'a', tier: 'b' }, overlay: OPEN },
      ports: {},
    });
    expect(session.setContext('visitDate', 'c').outcome).toBe('committed');
    expect(session.lastPass().ruleEvaluations).toEqual({ r_date: 1 });
    expect(session.lastPass().consideredContextReads).toEqual(['visitDate']);
    expect(session.setContext('visitDate', 'c').outcome).toBe('committed');
    expect(session.lastPass().ruleEvaluations).toEqual({});
    expect(session.lastPass().notified).toEqual([]);
    // An undeclared root and a root the environment owns are both refused before anything is set.
    expect(session.setContext('nope', 'x')).toMatchObject({
      outcome: 'refused',
      code: 'UNKNOWN_CONTEXT_ROOT',
      root: 'nope',
    });
    expect(session.setContext('record_date', '2026-01-01')).toMatchObject({
      outcome: 'refused',
      code: 'UNKNOWN_CONTEXT_ROOT',
    });
    expect(canonicalizeRestricted(session.report())).toBe(
      canonicalizeRestricted(
        evaluateAllNaive(
          compiled,
          { values: {}, context: { visitDate: 'c', tier: 'b' }, overlay: OPEN },
          {},
        ),
      ),
    );
  });

  it('names exactly the edited row binding and no sibling', () => {
    const rowFields: readonly CompiledField[] = [
      { fieldId: 'f_id', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_line_total', primitive: 'integer', control: 'integer' },
    ];
    const rows: CompiledField = {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_id' },
      fields: rowFields,
    };
    const rules: readonly CompiledRule[] = [
      {
        ruleId: 'r_line_total',
        kind: 'compute',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_line_total',
        evaluateOn: 'client',
        expr: multiply(path('$it.f_qty'), integer(2)),
      },
    ];
    const values = {
      f_rows: Array.from({ length: 20 }, (_, index) => ({
        f_id: `r${String(index)}`,
        f_qty: 1,
      })),
    };
    const session = createEngine(schema([rows], rules), {
      input: { values, overlay: OPEN },
      ports: {},
    });
    const notified: string[] = [];
    for (let index = 0; index < 20; index += 1) {
      session.subscribe('f_line_total', `r${String(index)}`, () =>
        notified.push(`r${String(index)}`),
      );
    }
    expect(session.setValue({ fieldId: 'f_qty', rowKey: 'r3' }, 5, 'user').outcome).toBe(
      'committed',
    );
    // The edited row's computed member changed and notified; no sibling row did.
    expect(notified).toEqual(['r3']);
    expect(session.lastPass().notified).not.toContain('f_line_total@string:r7');
    expect(session.lastPass().patches).toContainEqual({
      kind: 'value',
      fieldId: 'f_line_total',
      rowKey: 'r3',
      value: 10,
    });
    expect(
      session.lastPass().patches.filter((patch) => patch.fieldId === 'f_line_total'),
    ).toHaveLength(1);
    expect(valueOf(session.getField('f_line_total', 'r7'))).toBe(2);
    expect(valueOf(session.getField('f_line_total', 'r3'))).toBe(10);
    // The binding states that a writer owns the value, so a caller can tell an edit from a
    // computed change without holding a second copy of the artifact's rules.
    expect(session.getField('f_line_total', 'r3').systemComputed).toBe(true);
    expect(session.getField('f_qty', 'r3').systemComputed).toBe(false);
  });

  it('refuses a user write to a value a writer owns', () => {
    const session = engine();
    expect(session.setValue({ fieldId: 'f_total' }, 99, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_total',
    });
    expect(valueOf(session.getField('f_total'))).toBe(2);
  });

  it('distinguishes an explicit null from an absent value', () => {
    const session = engine();
    expect(session.setNull({ fieldId: 'f_note' }, 'user').outcome).toBe('committed');
    expect(session.getField('f_note').value).toEqual({ kind: 'value', value: null });
    expect(session.lastPass().patches).toContainEqual({
      kind: 'value',
      fieldId: 'f_note',
      value: null,
    });
    expect(session.removeValue({ fieldId: 'f_note' }, 'user').outcome).toBe('committed');
    expect(session.getField('f_note').value).toEqual({ kind: 'absent' });
    expect(session.lastPass().patches).toContainEqual({ kind: 'removed', fieldId: 'f_note' });
  });

  it('invalidates every retained result when the environment changes', () => {
    const session = engine();
    expect(session.setEnv({ recordDate: '2026-05-01' }).outcome).toBe('committed');
    expect(session.lastPass().ruleEvaluations).toEqual({ r_note: 1, r_qty: 1, r_total: 1 });
    expect(canonicalizeRestricted(session.report())).toBe(
      canonicalizeRestricted(
        evaluateAllNaive(
          schema(FIELDS, RULES),
          { values: session.values(), overlay: OPEN },
          { recordDate: '2026-05-01' },
        ),
      ),
    );
  });

  it('explains a binding from the retained contributions and stages nothing', () => {
    const session = engine();
    const explanation = session.explainField('f_qty');
    expect(explanation.witness).toEqual({
      visible: true,
      enabled: true,
      required: false,
      fillable: true,
      access: 'read_write',
    });
    expect(explanation.rules.map((rule) => rule.ruleId)).toEqual(['r_qty', 'r_total']);
    expect(explanation.reportHash).toBe(session.report().reportHash);
    expect(session.inspectFieldDeps('f_qty').rules).toContain('r_total');
  });

  it('returns one frozen snapshot per binding while its facts hold', () => {
    const session = engine();
    const first = session.getField('f_total');
    expect(session.getField('f_total')).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);
    session.setValue({ fieldId: 'f_note' }, 'other', 'user');
    expect(session.getField('f_total')).toBe(first);
    expect(session.lastPass().ruleEvaluations).toEqual({ r_note: 1 });
    session.setValue({ fieldId: 'f_qty' }, 5, 'user');
    expect(session.getField('f_total')).not.toBe(first);
    const replaced = session.getField('f_total');
    expect(session.getField('f_total')).toBe(replaced);
    expect(valueOf(session.getField('f_total'))).toBe(10);
  });

  it('attributes rule evaluations to the observer port', () => {
    const seen: string[] = [];
    const session = createEngine(schema(FIELDS, RULES), {
      input: { values: { f_qty: 1, f_note: 'ok' }, overlay: OPEN },
      ports: { observer: { onRuleEvaluated: (ruleId) => seen.push(ruleId) } },
    });
    seen.length = 0;
    session.setValue({ fieldId: 'f_note' }, 'changed', 'user');
    expect(seen).toEqual(['r_note']);
    expect(session.lastPass().ruleEvaluations).toEqual({ r_note: 1 });
  });

  it('opens and hydrates a duplicate natural row key as an unaddressable array', () => {
    const rows: CompiledField = {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_id' },
      fields: [{ fieldId: 'f_id', primitive: 'string', control: 'text' }],
    };
    const compiled = schema([rows], []);
    const duplicate = { f_rows: [{ f_id: 'a' }, { f_id: 'a' }] };
    // A natural-key duplicate is data the record carries, so the session opens and reports the
    // array as unaddressable instead of refusing a record the user can repair (`IDENT-2.1.9`).
    const session = createEngine(compiled, {
      input: { values: { f_rows: [{ f_id: 'a' }] }, overlay: OPEN },
      ports: {},
    });
    expect(session.hydrate(duplicate)).toMatchObject({ outcome: 'committed' });
    expect(
      session.getFormState().fields.find((field) => field.fieldId === 'f_rows')?.rowAddressing,
    ).toBe('unsupported');
    expect(
      createEngine(compiled, { input: { values: duplicate, overlay: OPEN }, ports: {} })
        .getFormState()
        .fields.find((field) => field.fieldId === 'f_rows')?.rowAddressing,
    ).toBe('unsupported');
  });

  it('drops a default value once its override is active', () => {
    const fields: readonly CompiledField[] = [
      field('f_default', 'integer'),
      { fieldId: 'f_override', primitive: 'boolean', control: 'switch' },
      field('f_check', 'string'),
    ];
    const rules: readonly CompiledRule[] = [
      {
        ruleId: 'r_default',
        kind: 'defaultCompute',
        scope: 'field',
        fieldId: 'f_default',
        overrideFieldId: 'f_override',
        evaluateOn: 'client',
        expr: integer(7),
      },
      // A reader of the defaulted field: what makes a retained computed entry observable.
      validate('r_check', 'f_check', compare('==', path('f_default'), integer(3))),
    ];
    const session = createEngine(schema(fields, rules), {
      input: { values: { f_default: 3, f_override: null }, overlay: OPEN },
      ports: {},
    });
    expect(session.getField('f_default').computation).toEqual({ kind: 'value', value: 7 });
    expect(statusOf(session, 'r_check')).toBe('FAIL');
    expect(session.setValue({ fieldId: 'f_override' }, true, 'user').outcome).toBe('committed');
    expect(session.lastPass().ruleEvaluations).toEqual({ r_check: 1, r_default: 1 });
    expect(session.getField('f_default').value).toEqual({ kind: 'value', value: 3 });
    expect(statusOf(session, 'r_check')).toBe('PASS');
    expect(session.setValue({ fieldId: 'f_override' }, null, 'user').outcome).toBe('committed');
    expect(session.getField('f_default').computation).toEqual({ kind: 'value', value: 7 });
    expect(statusOf(session, 'r_check')).toBe('FAIL');
  });

  it('accepts a host-resolved flattened projection as the session access source', () => {
    const session = createEngine(schema(FIELDS, RULES), {
      input: {
        values: { f_qty: 1, f_note: 'ok' },
        access: [
          { fieldId: 'f_qty', access: 'read_write' },
          { fieldId: 'f_note', access: 'read_write' },
        ],
      },
      ports: {},
    });
    expect(session.getField('f_note').access).toBe('read_write');
    expect(session.setValue({ fieldId: 'f_note' }, 'typed', 'user').outcome).toBe('committed');
    // A session reads one access source, so replacing a projection with an overlay is refused
    // rather than resolved by precedence.
    expect(
      session.setAccess({ accessVersion: 2, defaultAccess: 'read_write', rules: [] }),
    ).toMatchObject({ outcome: 'refused', code: 'INVALID_VALUE' });
  });

  it('evicts a revoked listener before the next emission and advances the access version', () => {
    const session = engine();
    let calls = 0;
    session.subscribe('f_qty', undefined, () => {
      calls += 1;
    });
    expect(session.subscriptionCount('f_qty')).toBe(1);
    const outcome = session.setAccess({
      accessVersion: 2,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_qty', access: 'hidden' }],
    });
    expect(outcome.outcome).toBe('committed');
    expect(session.report().accessVersion).toBe(2);
    expect(session.subscriptionCount('f_qty')).toBe(0);
    expect(calls).toBe(0);
    expect(session.report().access).toContainEqual({ fieldId: 'f_qty', access: 'hidden' });
  });
});
