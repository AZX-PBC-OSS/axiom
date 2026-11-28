import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { canonicalizeRestricted, createEngine, evaluate } from '@azx-pbc/axiom-runtime';
import { evaluateAllNaive } from '@azx-pbc/axiom-runtime/testing';
import type {
  AccessOverlay,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EngineOperation,
  EvaluationEnv,
  ExprNode,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * Canonical-report parity between the incremental session and a deliberately separate
 * assembler, over generated operation sequences.
 *
 * The naive assembler shares the rule executor and the reader; it evaluates every rule once in
 * declaration order with a fresh reader and reuses no contribution. Equality of canonical
 * report bytes therefore proves the session's contribution cache and its dependency closure
 * are complete — a missed edge, a stale contribution or an untouched writer would show up as
 * different bytes even when every field value happened to match.
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const stringLiteral = (value: string): ExprNode => ({
  kind: 'literal',
  domain: 'string',
  value,
});
const call = (
  op: 'is_relevant' | 'no_blocking' | 'rule_ok' | '+' | '*',
  ...args: ExprNode[]
): ExprNode => ({ kind: 'call', op, args });
const compare = (op: '>=' | '==' | '<', left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op,
  args: [left, right],
});
const and = (...args: ExprNode[]): ExprNode => ({ kind: 'and', args });
const conditional = (cond: ExprNode, whenTrue: ExprNode, whenFalse: ExprNode): ExprNode => ({
  kind: 'if',
  args: [cond, whenTrue, whenFalse],
});

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_a', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_b', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_default', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_override', primitive: 'boolean', control: 'switch' },
  { fieldId: 'f_flag', primitive: 'boolean', control: 'switch' },
  { fieldId: 'f_conditional', primitive: 'string', control: 'text' },
  { fieldId: 'f_secret', primitive: 'string', control: 'text' },
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_id' },
    fields: [
      { fieldId: 'f_id', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_line', primitive: 'integer', control: 'integer' },
    ],
  },
];

const RULES: readonly CompiledRule[] = [
  {
    ruleId: 'r_total',
    kind: 'compute',
    scope: 'field',
    fieldId: 'f_total',
    evaluateOn: 'client',
    expr: call('+', path('f_a'), path('f_b')),
  },
  {
    ruleId: 'r_default',
    kind: 'defaultCompute',
    scope: 'field',
    fieldId: 'f_default',
    overrideFieldId: 'f_override',
    evaluateOn: 'client',
    expr: integer(7),
  },
  {
    ruleId: 'r_visible',
    kind: 'visible',
    scope: 'field',
    fieldId: 'f_conditional',
    evaluateOn: 'client',
    expr: path('f_flag'),
  },
  {
    ruleId: 'r_required',
    kind: 'required',
    scope: 'field',
    fieldId: 'f_a',
    evaluateOn: 'client',
    expr: path('f_flag'),
  },
  {
    ruleId: 'r_enabled',
    kind: 'enabled',
    scope: 'field',
    fieldId: 'f_b',
    evaluateOn: 'client',
    expr: compare('>=', path('f_a'), integer(0)),
  },
  {
    ruleId: 'r_a',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_a',
    evaluateOn: 'client',
    messageKey: 'validate.a',
    expr: compare('>=', path('f_a'), integer(0)),
  },
  {
    ruleId: 'r_server',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_a',
    evaluateOn: 'server',
    messageKey: 'validate.server',
    expr: compare('<', path('f_a'), integer(100)),
  },
  {
    ruleId: 'r_relevant',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_conditional',
    evaluateOn: 'client',
    messageKey: 'validate.relevant',
    expr: and(
      call('is_relevant', path('f_conditional')),
      compare('==', path('f_secret'), stringLiteral('s')),
    ),
  },
  {
    ruleId: 'r_context',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_conditional',
    evaluateOn: 'client',
    messageKey: 'validate.context',
    expr: compare('==', path('context.visitDate'), stringLiteral('2026-01-01')),
  },
  {
    ruleId: 'r_gate',
    kind: 'gate',
    scope: 'field',
    evaluateOn: 'client',
    expr: call('rule_ok', stringLiteral('r_a')),
    gate: {
      hard: true,
      activeWhen: path('f_flag'),
      items: [
        {
          itemId: 'i_total',
          expr: call('no_blocking', stringLiteral('validate')),
          messageKey: 'gate.total',
        },
      ],
    },
  },
  {
    ruleId: 'r_screen',
    kind: 'screen',
    scope: 'field',
    evaluateOn: 'client',
    expr: compare('>=', path('f_a'), integer(0)),
    referWhen: compare('<', path('f_b'), integer(0)),
    reasons: [
      { code: 'REVIEW', messageKey: 'screen.review', when: compare('>=', path('f_a'), integer(5)) },
    ],
  },
  {
    ruleId: 'r_line',
    kind: 'compute',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_line',
    evaluateOn: 'client',
    expr: call('*', path('$it.f_qty'), integer(2)),
  },
  {
    ruleId: 'r_row_qty',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_qty',
    evaluateOn: 'client',
    messageKey: 'validate.qty',
    expr: compare('>=', path('$it.f_qty'), integer(0)),
  },
];

const COMPILED: CompiledSchema = {
  schemaId: 'test_engine_parity',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
  rules: RULES,
  context: {
    roots: [
      { path: 'visitDate', primitive: 'string' },
      { path: 'tier', primitive: 'string' },
    ],
  },
};

/** Every rule kind the artifact declares, so a new kind cannot silently skip the corpus. */
const DECLARED_KINDS: readonly string[] = [...new Set(RULES.map((rule) => rule.kind))].sort();

const OVERLAYS: readonly AccessOverlay[] = [
  { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
  {
    accessVersion: 1,
    defaultAccess: 'read_write',
    rules: [{ kind: 'exact', match: 'f_b', access: 'read_only' }],
  },
  {
    accessVersion: 1,
    defaultAccess: 'read_write',
    rules: [{ kind: 'template', match: 'f_rows@*', access: 'masked' }],
  },
  {
    accessVersion: 1,
    defaultAccess: 'read_write',
    rules: [{ kind: 'exact', match: 'f_secret', access: 'write_only' }],
  },
];

const INITIAL = {
  f_a: 1,
  f_b: 2,
  f_flag: false,
  f_conditional: 'x',
  f_rows: [
    { f_id: 'r0', f_qty: 1 },
    { f_id: 'r1', f_qty: 2 },
  ],
  f_secret: 's',
};

type Step =
  | {
      readonly kind: 'value';
      readonly fieldId: 'f_a' | 'f_b' | 'f_secret';
      readonly value: number | string;
    }
  | { readonly kind: 'flag'; readonly value: boolean }
  | { readonly kind: 'row'; readonly rowKey: string; readonly qty: number }
  | { readonly kind: 'append'; readonly suffix: number; readonly qty: number }
  | { readonly kind: 'insert'; readonly index: number; readonly suffix: number }
  | { readonly kind: 'remove'; readonly rowKey: string }
  | { readonly kind: 'move'; readonly rowKey: string; readonly toIndex: number }
  | { readonly kind: 'batch'; readonly first: number; readonly second: boolean }
  | { readonly kind: 'context'; readonly root: 'visitDate' | 'tier'; readonly value: string }
  | { readonly kind: 'env'; readonly recordDate: string }
  | { readonly kind: 'access'; readonly index: number };

const stepArb: fc.Arbitrary<Step> = fc.oneof(
  fc.record({
    kind: fc.constant('value' as const),
    fieldId: fc.constantFrom('f_a' as const, 'f_b' as const),
    value: fc.integer({ min: -3, max: 9 }),
  }),
  fc.record({
    kind: fc.constant('value' as const),
    fieldId: fc.constant('f_secret' as const),
    value: fc.constantFrom('s', 't', 'u'),
  }),
  fc.record({ kind: fc.constant('flag' as const), value: fc.boolean() }),
  fc.record({
    kind: fc.constant('row' as const),
    rowKey: fc.constantFrom('r0', 'r1', 'r2'),
    qty: fc.integer({ min: -2, max: 6 }),
  }),
  fc.record({
    kind: fc.constant('append' as const),
    suffix: fc.integer({ min: 0, max: 4 }),
    qty: fc.integer({ min: 0, max: 5 }),
  }),
  fc.record({
    kind: fc.constant('insert' as const),
    index: fc.integer({ min: 0, max: 3 }),
    suffix: fc.integer({ min: 0, max: 4 }),
  }),
  fc.record({
    kind: fc.constant('remove' as const),
    rowKey: fc.constantFrom('r0', 'r1', 'r2'),
  }),
  fc.record({
    kind: fc.constant('move' as const),
    rowKey: fc.constantFrom('r0', 'r1', 'r2'),
    toIndex: fc.integer({ min: 0, max: 3 }),
  }),
  fc.record({
    kind: fc.constant('batch' as const),
    first: fc.integer({ min: -3, max: 9 }),
    second: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant('context' as const),
    root: fc.constantFrom('visitDate' as const, 'tier' as const),
    value: fc.constantFrom('2026-01-01', '2026-02-02', 'gold'),
  }),
  fc.record({
    kind: fc.constant('env' as const),
    recordDate: fc.constantFrom('2026-01-01', '2026-06-30'),
  }),
  fc.record({
    kind: fc.constant('access' as const),
    index: fc.integer({ min: 0, max: OVERLAYS.length - 1 }),
  }),
);

/** One generated step as the engine operation it issues, with the state it needs to build it. */
function operationOf(
  step: Step,
  session: ReturnType<typeof createEngine>,
  sequence: { next: number },
): EngineOperation {
  switch (step.kind) {
    case 'value':
      return { kind: 'value', ref: { fieldId: step.fieldId }, value: step.value, origin: 'user' };
    case 'flag':
      return { kind: 'value', ref: { fieldId: 'f_flag' }, value: step.value, origin: 'user' };
    case 'row':
      return {
        kind: 'value',
        ref: { fieldId: 'f_qty', rowKey: step.rowKey },
        value: step.qty,
        origin: 'user',
      };
    case 'append': {
      const value = { f_id: `a${String(sequence.next)}${String(step.suffix)}`, f_qty: step.qty };
      sequence.next += 1;
      return { kind: 'append', fieldId: 'f_rows', value, origin: 'user' };
    }
    case 'insert': {
      const value = { f_id: `i${String(sequence.next)}${String(step.suffix)}`, f_qty: 1 };
      sequence.next += 1;
      return { kind: 'insert', fieldId: 'f_rows', index: step.index, value, origin: 'user' };
    }
    case 'remove':
      return { kind: 'removeRow', fieldId: 'f_rows', rowKey: step.rowKey, origin: 'user' };
    case 'move':
      return {
        kind: 'move',
        fieldId: 'f_rows',
        rowKey: step.rowKey,
        toIndex: step.toIndex,
        origin: 'user',
      };
    case 'batch':
      return {
        kind: 'value',
        ref: { fieldId: 'f_a' },
        value: step.first,
        origin: 'user',
      };
    case 'context':
      return { kind: 'context', root: step.root, value: step.value };
    case 'env':
      return { kind: 'env', env: { recordDate: step.recordDate } };
    case 'access':
      return { kind: 'access', overlay: OVERLAYS[step.index] ?? (OVERLAYS[0] as AccessOverlay) };
  }
}

describe('incremental parity with the separate assembler', () => {
  it('states the same canonical report bytes over every generated sequence', () => {
    const observedKinds = new Set<string>();
    fc.assert(
      fc.property(fc.array(stepArb, { minLength: 1, maxLength: 10 }), (steps) => {
        let context: Record<string, string> = { visitDate: '2026-01-01', tier: 'silver' };
        let env: EvaluationEnv = {};
        let overlay: AccessOverlay = OVERLAYS[0] ?? {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [],
        };
        const sessionWrites: { readonly fieldId: string }[] = [];
        const session = createEngine(COMPILED, {
          input: { values: INITIAL, context, overlay },
          env,
          ports: {},
        });
        const sequence = { next: 0 };
        for (const step of steps) {
          const operation = operationOf(step, session, sequence);
          const operations =
            step.kind === 'batch'
              ? [
                  operation,
                  {
                    kind: 'value' as const,
                    ref: { fieldId: 'f_flag' },
                    value: step.second,
                    origin: 'user' as const,
                  },
                ]
              : [operation];
          const outcome = session.batch(operations);
          if (outcome.outcome === 'refused') continue;
          if (step.kind === 'context') context = { ...context, [step.root]: step.value };
          if (step.kind === 'env') env = operation.kind === 'env' ? operation.env : env;
          if (step.kind === 'access') {
            overlay = {
              ...(operation.kind === 'access' ? operation.overlay : overlay),
              accessVersion: session.report().accessVersion,
            };
          }
          if (operation.kind === 'value' && operation.origin === 'user') {
            sessionWrites.push({ fieldId: operation.ref.fieldId });
          }
          const expected = evaluateAllNaive(
            COMPILED,
            {
              values: session.values(),
              context,
              overlay,
              sessionWrites,
            },
            env,
          );
          expect(canonicalizeRestricted(session.report())).toBe(canonicalizeRestricted(expected));
          for (const result of session.report().rules) observedKinds.add(result.kind);
        }
      }),
      { numRuns: 300 },
    );
    // The corpus is exhaustive over kinds: a new kind that skipped contribution replay would
    // otherwise leave this property green.
    expect([...observedKinds].sort()).toEqual(DECLARED_KINDS);
  }, 120_000);
});

describe('the closure edges an expression hides behind a call', () => {
  /**
   * Two edges the static read set cannot see: a compute that folds every block `validate`
   * through `no_blocking`, and a validate that asks `is_relevant` about a field a `visible`
   * rule decides. Each case changes only the input that moves the hidden answer, so a closure
   * missing that edge retains a stale contribution while the naive assembler recomputes it.
   */
  const FOLD_FIELDS: readonly CompiledField[] = [
    { fieldId: 'f_x', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_fold', primitive: 'integer', control: 'integer' },
  ];
  const FOLD_RULES: readonly CompiledRule[] = [
    {
      ruleId: 'r_check',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.check',
      expr: compare('>=', path('f_x'), integer(0)),
    },
    {
      ruleId: 'r_fold',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_fold',
      evaluateOn: 'client',
      expr: conditional(call('no_blocking', stringLiteral('validate')), integer(1), integer(0)),
    },
  ];
  const FOLD_SCHEMA: CompiledSchema = {
    schemaId: 'test_engine_parity_folded_kinds',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FOLD_FIELDS,
    rules: FOLD_RULES,
  };

  const RELEVANCE_FIELDS: readonly CompiledField[] = [
    { fieldId: 'f_hidden', primitive: 'string', control: 'text' },
    { fieldId: 'f_show', primitive: 'boolean', control: 'switch' },
  ];
  const RELEVANCE_RULES: readonly CompiledRule[] = [
    {
      ruleId: 'r_visible',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_hidden',
      evaluateOn: 'client',
      expr: path('f_show'),
    },
    {
      ruleId: 'r_relevance',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.relevance',
      expr: call('is_relevant', path('f_hidden')),
    },
  ];
  const RELEVANCE_SCHEMA: CompiledSchema = {
    schemaId: 'test_engine_parity_consults_visibility',
    schemaVersion: 1,
    exprVersion: 1,
    fields: RELEVANCE_FIELDS,
    rules: RELEVANCE_RULES,
  };

  const EDGE_OVERLAY: AccessOverlay = {
    accessVersion: 1,
    defaultAccess: 'read_write',
    rules: [],
  };

  function expectParity(schema: CompiledSchema, session: ReturnType<typeof createEngine>): void {
    const expected = evaluateAllNaive(
      schema,
      { values: session.values(), overlay: EDGE_OVERLAY },
      {},
    );
    expect(canonicalizeRestricted(session.report())).toBe(canonicalizeRestricted(expected));
  }

  it('re-enters a compute that folds a block rule through no_blocking', () => {
    const session = createEngine(FOLD_SCHEMA, {
      input: { values: { f_x: 1 }, overlay: EDGE_OVERLAY },
      ports: {},
    });
    expectParity(FOLD_SCHEMA, session);
    const folded = (): unknown =>
      session.report().rules.find((rule) => rule.ruleId === 'r_fold')?.value;
    expect(folded()).toBe(1);

    expect(session.setValue({ fieldId: 'f_x' }, -1, 'user').outcome).not.toBe('refused');
    expectParity(FOLD_SCHEMA, session);
    expect(folded()).toBe(0);

    expect(session.setValue({ fieldId: 'f_x' }, 1, 'user').outcome).not.toBe('refused');
    expectParity(FOLD_SCHEMA, session);
    expect(folded()).toBe(1);
  });

  it('re-enters a gate when visibility becomes a non-blocking branch', () => {
    const schema: CompiledSchema = {
      schemaId: 'test_engine_parity_branch_fold',
      schemaVersion: 1,
      exprVersion: 1,
      fields: RELEVANCE_FIELDS,
      rules: [
        {
          ruleId: 'r_visible',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_hidden',
          severity: 'block',
          evaluateOn: 'client',
          expr: path('f_show'),
        },
        {
          ruleId: 'r_gate',
          kind: 'gate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          expr: compare('==', integer(1), integer(1)),
          gate: {
            hard: true,
            items: [
              {
                itemId: 'i_visible',
                expr: call('no_blocking', stringLiteral('visible')),
                messageKey: 'gate.visible',
              },
            ],
          },
        },
      ],
    };
    const session = createEngine(schema, {
      input: { values: { f_hidden: 'h' }, overlay: EDGE_OVERLAY },
      ports: {},
    });
    const gateStatus = (): string | undefined => {
      const gate = session.report().gates?.['r_gate'];
      return gate !== undefined && 'items' in gate ? gate.items[0]?.status : undefined;
    };
    // An unreadable visibility condition blocks; a decided hidden branch does not. The
    // transition must invalidate both the retained gate and the report folded beside it.
    expect(session.report().status).toBe('FAIL');
    expect(gateStatus()).toBe('FAIL');
    expectParity(schema, session);

    expect(session.setValue({ fieldId: 'f_show' }, false, 'user').outcome).not.toBe('refused');
    expect(session.report().status).toBe('PASS');
    expect(gateStatus()).toBe('PASS');
    expectParity(schema, session);
  });

  it('re-enters a validate that consults a visible rule through is_relevant', () => {
    const session = createEngine(RELEVANCE_SCHEMA, {
      input: { values: { f_hidden: 'h', f_show: true }, overlay: EDGE_OVERLAY },
      ports: {},
    });
    expectParity(RELEVANCE_SCHEMA, session);
    const relevance = (): string | undefined =>
      session.report().rules.find((rule) => rule.ruleId === 'r_relevance')?.status;
    expect(relevance()).toBe('PASS');

    expect(session.setValue({ fieldId: 'f_show' }, false, 'user').outcome).not.toBe('refused');
    expectParity(RELEVANCE_SCHEMA, session);
    expect(relevance()).toBe('FAIL');

    expect(session.setValue({ fieldId: 'f_show' }, true, 'user').outcome).not.toBe('refused');
    expectParity(RELEVANCE_SCHEMA, session);
    expect(relevance()).toBe('PASS');
  });
});

describe('assigned-row parity', () => {
  /**
   * The same property over an array whose identity is the host's manifest. The naive assembler
   * is handed the session's own manifest, so item rules on an assigned row are compared against
   * the same rows; without that, an item rule would have no row key at all and this corpus would
   * not exist to notice.
   */
  const ASSIGNED_FIELDS: readonly CompiledField[] = [
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_line', primitive: 'integer', control: 'integer' },
      ],
    },
  ];
  const ASSIGNED_RULES: readonly CompiledRule[] = [
    {
      ruleId: 'r_line',
      kind: 'compute',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_line',
      evaluateOn: 'client',
      expr: call('*', path('$it.f_qty'), integer(3)),
    },
    {
      ruleId: 'r_line_qty',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_qty',
      evaluateOn: 'client',
      messageKey: 'validate.qty',
      expr: compare('>=', path('$it.f_qty'), integer(0)),
    },
    {
      ruleId: 'r_note',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_note',
      evaluateOn: 'client',
      expr: stringLiteral('n'),
    },
  ];
  const ASSIGNED: CompiledSchema = {
    schemaId: 'test_engine_parity_assigned',
    schemaVersion: 1,
    exprVersion: 1,
    fields: ASSIGNED_FIELDS,
    rules: ASSIGNED_RULES,
  };

  it('states the same canonical report bytes for item rules over manifest rows', () => {
    let minted = 0;
    fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            fc.record({
              kind: fc.constant('append' as const),
              qty: fc.integer({ min: -2, max: 6 }),
            }),
            fc.record({
              kind: fc.constant('insert' as const),
              index: fc.integer({ min: 0, max: 2 }),
              qty: fc.integer({ min: -2, max: 6 }),
            }),
            fc.record({
              kind: fc.constant('remove' as const),
              index: fc.integer({ min: 0, max: 2 }),
            }),
            fc.record({
              kind: fc.constant('move' as const),
              from: fc.integer({ min: 0, max: 2 }),
              to: fc.integer({ min: 0, max: 2 }),
            }),
            fc.record({
              kind: fc.constant('qty' as const),
              index: fc.integer({ min: 0, max: 2 }),
              value: fc.integer({ min: -2, max: 6 }),
            }),
            fc.record({ kind: fc.constant('note' as const), value: fc.constantFrom('a', 'b') }),
          ),
          { minLength: 1, maxLength: 8 },
        ),
        (steps) => {
          minted = 0;
          const overlay: AccessOverlay = {
            accessVersion: 1,
            defaultAccess: 'read_write',
            rules: [],
          };
          const session = createEngine(ASSIGNED, {
            input: {
              values: { f_note: 'x', f_rows: [{ f_qty: 1 }, { f_qty: 2 }] },
              overlay,
            },
            ports: {
              idFactory: () => {
                minted += 1;
                return `row-${String(minted)}`;
              },
            },
          });
          // The corpus is only meaningful if item rules actually ran against manifest rows.
          const baseline = session.report().rules.filter((result) => result.ruleId === 'r_line');
          expect(baseline.map((result) => result.rowKey)).toEqual(
            session.getField('f_rows').addressableRows,
          );
          expect(baseline.map((result) => result.status)).toEqual(['PASS', 'PASS']);
          for (const step of steps) {
            const ids = session.getField('f_rows').addressableRows ?? [];
            const rowKey = ids[step.kind === 'append' ? 0 : 'index' in step ? step.index : 0];
            const outcome =
              step.kind === 'append'
                ? session.append('f_rows', { f_qty: step.qty }, 'user')
                : step.kind === 'insert'
                  ? session.insert('f_rows', step.index, { f_qty: step.qty }, 'user')
                  : step.kind === 'remove'
                    ? session.remove('f_rows', rowKey ?? '', 'user')
                    : step.kind === 'move'
                      ? session.moveRow('f_rows', ids[step.from] ?? '', step.to, 'user')
                      : step.kind === 'qty'
                        ? session.setValue(
                            { fieldId: 'f_qty', rowKey: rowKey ?? '' },
                            step.value,
                            'user',
                          )
                        : session.setValue({ fieldId: 'f_note' }, step.value, 'user');
            if (outcome.outcome === 'refused') continue;
            const expected = evaluateAllNaive(
              ASSIGNED,
              { values: session.values(), overlay },
              {},
              (fieldId) => session.getField(fieldId).addressableRows,
            );
            expect(canonicalizeRestricted(session.report())).toBe(canonicalizeRestricted(expected));
          }
        },
      ),
      { numRuns: 150 },
    );
  }, 120_000);
});

describe('a row-set change reaches every item rule over the array', () => {
  /**
   * An item rule answers once per row, so the array's row set is an input to it even when its
   * expression names no row member: `expr: 'true'` is an unconditional requirement and `$i` is
   * a supported binder (`RULES-1.1.10`, `RULES-2.1.5`). Before the pass stated membership
   * changes, append/remove/move left the previous rows' results in place, so the session
   * report disagreed with a stateless evaluation of the same record (`ENGINE-7.1.4`) and a
   * blocking row failure never reached readiness.
   */
  const MEMBERSHIP_FIELDS: readonly CompiledField[] = [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_id' },
      fields: [
        { fieldId: 'f_id', primitive: 'string', control: 'text' },
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
      ],
    },
  ];
  const MEMBERSHIP_RULES: readonly CompiledRule[] = [
    {
      ruleId: 'r_first_only',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_qty',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.qty',
      expr: compare('==', path('$i'), integer(0)),
    },
    {
      ruleId: 'r_always',
      kind: 'required',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_amount',
      severity: 'block',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
  ];
  const MEMBERSHIP: CompiledSchema = {
    schemaId: 'test_engine_membership',
    schemaVersion: 1,
    exprVersion: 1,
    fields: MEMBERSHIP_FIELDS,
    rules: MEMBERSHIP_RULES,
  };
  const OPEN: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };

  const open = (rows: readonly WireValue[]) =>
    createEngine(MEMBERSHIP, {
      input: { values: { f_rows: rows }, overlay: OPEN },
      ports: {},
    });

  /** The session report must be the report a stateless evaluation of the same record states. */
  const expectParity = (session: ReturnType<typeof open>): void => {
    const stateless = evaluate(MEMBERSHIP, { values: session.values(), overlay: OPEN }, {});
    expect(session.report().reportHash).toBe(stateless.reportHash);
    expect(canonicalizeRestricted(session.report())).toBe(canonicalizeRestricted(stateless));
  };

  const rowsOf = (session: ReturnType<typeof open>, ruleId: string): readonly unknown[] =>
    session
      .report()
      .rules.filter((result) => result.ruleId === ruleId)
      .map((result) => [result.rowKey, result.status]);

  const row = (id: string, qty: number, amount?: number): Readonly<Record<string, WireValue>> => ({
    f_id: id,
    f_qty: qty,
    ...(amount === undefined ? {} : { f_amount: amount }),
  });

  it('answers a row appended to the array and blocks it', () => {
    const session = open([row('r0', 1, 1)]);
    expect(rowsOf(session, 'r_first_only')).toEqual([['r0', 'PASS']]);
    expectParity(session);

    expect(session.append('f_rows', row('r1', 9), 'user').outcome).toBe('committed');
    // The new row runs the rule: `$i` is 1 there, so it fails the position check.
    expect(rowsOf(session, 'r_first_only')).toEqual([
      ['r0', 'PASS'],
      ['r1', 'FAIL'],
    ]);
    expect(session.report().status).toBe('FAIL');
    // The unconditional row requirement decides presence rather than staying undecided.
    expect(session.getField('f_amount', 'r1').missingRequired).toBe('missing');
    expect(
      session
        .getFormState()
        .blockers.some(
          (blocker) =>
            blocker.kind === 'rule' && blocker.ruleId === 'r_first_only' && blocker.rowKey === 'r1',
        ),
    ).toBe(true);
    expectParity(session);
  });

  it('drops a removed row rather than reporting it against the array', () => {
    const session = open([row('r0', 0, 1), row('r1', 1, 1)]);
    expect(rowsOf(session, 'r_first_only')).toEqual([
      ['r0', 'PASS'],
      ['r1', 'FAIL'],
    ]);
    expect(session.remove('f_rows', 'r1', 'user').outcome).toBe('committed');
    expect(rowsOf(session, 'r_first_only')).toEqual([['r0', 'PASS']]);
    expect(session.report().status).toBe('PASS');
    expectParity(session);
  });

  it('re-keys the position answer when a row moves', () => {
    const session = open([row('r0', 1, 1), row('r1', 1, 1), row('r2', 1, 1)]);
    expect(rowsOf(session, 'r_first_only')).toEqual([
      ['r0', 'PASS'],
      ['r1', 'FAIL'],
      ['r2', 'FAIL'],
    ]);
    expect(session.moveRow('f_rows', 'r0', 2, 'user').outcome).toBe('committed');
    // The answer belongs to the position, so it travels with the row now in position 0.
    expect(rowsOf(session, 'r_first_only')).toEqual([
      ['r1', 'PASS'],
      ['r2', 'FAIL'],
      ['r0', 'FAIL'],
    ]);
    expectParity(session);
  });

  it('re-keys every row result when the natural key is rewritten', () => {
    const session = open([row('r0', 1, 1), row('r1', 1, 1)]);
    expect(session.setValue({ fieldId: 'f_id', rowKey: 'r0' }, 'r9', 'user').outcome).toBe(
      'committed',
    );
    expect(rowsOf(session, 'r_first_only')).toEqual([
      ['r9', 'PASS'],
      ['r1', 'FAIL'],
    ]);
    expect(session.getField('f_rows').addressableRows).toEqual(['r9', 'r1']);
    expectParity(session);
  });

  it('does not re-evaluate the position rule when one row member is written', () => {
    const session = open([row('r0', 1, 1), row('r1', 1, 1), row('r2', 1, 1)]);
    expect(session.setValue({ fieldId: 'f_qty', rowKey: 'r1' }, 4, 'user').outcome).toBe(
      'committed',
    );
    // A member write changes one row's value, not which rows exist, so the rule spends no
    // evaluation at all; charging every item rule for it is the per-keystroke cost the
    // membership change set exists to avoid.
    expect(session.lastPass().ruleEvaluations['r_first_only']).toBeUndefined();
    expectParity(session);
  });
});
