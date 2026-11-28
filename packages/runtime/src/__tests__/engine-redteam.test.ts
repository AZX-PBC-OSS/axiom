import { describe, expect, it } from 'vitest';
import { createEngine, SessionRefusedError } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * The commit boundary an adversarial pass over the session's contract attacks: a batch is one
 * commit, one binding's snapshot states only that binding's facts, an observation that names no
 * row refuses instead of answering about another one, and an artifact with no recalculation
 * order is refused at open rather than answered from the state its opening pass produced.
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const multiply = (left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'call',
  op: '*',
  args: [left, right],
});

const SCALARS: readonly CompiledField[] = [
  { fieldId: 'f_a', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_b', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
];

const SCALAR_RULES: readonly CompiledRule[] = [
  {
    ruleId: 'r_total',
    kind: 'compute',
    scope: 'field',
    fieldId: 'f_total',
    evaluateOn: 'client',
    expr: multiply(path('f_a'), integer(2)),
  },
];

function schema(
  fields: readonly CompiledField[],
  rules: readonly CompiledRule[],
  schemaId = 'test_engine_commit',
): CompiledSchema {
  return { schemaId, schemaVersion: 1, exprVersion: 1, fields, rules };
}

const SCALAR_SCHEMA = schema(SCALARS, SCALAR_RULES);

const OPEN = { accessVersion: 1, defaultAccess: 'read_write' as const, rules: [] };

describe('a batch is one commit', () => {
  it('states one patch and one notification for every operation it committed', () => {
    const session = createEngine(SCALAR_SCHEMA, {
      input: { values: { f_a: 1, f_b: 2 }, overlay: OPEN },
      ports: {},
    });
    const notified: string[] = [];
    session.subscribe('f_a', undefined, () => notified.push('f_a'));
    session.subscribe('f_b', undefined, () => notified.push('f_b'));
    const outcome = session.batch([
      { kind: 'value', ref: { fieldId: 'f_a' }, value: 5, origin: 'user' },
      { kind: 'value', ref: { fieldId: 'f_b' }, value: 7, origin: 'user' },
    ]);
    expect(outcome.outcome).toBe('committed');
    if (outcome.outcome !== 'committed') return;
    // The committed record holds both writes, so the commit's own patch list must describe
    // both: a host that applied this list to the state it last observed would otherwise keep
    // the first operation's old value forever.
    expect(session.values()).toEqual({ f_a: 5, f_b: 7 });
    expect(outcome.patches).toContainEqual({ kind: 'value', fieldId: 'f_a', value: 5 });
    expect(outcome.patches).toContainEqual({ kind: 'value', fieldId: 'f_b', value: 7 });
    expect([...notified].sort()).toEqual(['f_a', 'f_b']);
  });

  it('states the change an earlier operation made when the last operation changes nothing', () => {
    const session = createEngine(SCALAR_SCHEMA, {
      input: { values: { f_a: 1, f_b: 2 }, overlay: OPEN },
      ports: {},
    });
    let formNotifications = 0;
    session.subscribeForm(() => {
      formNotifications += 1;
    });
    const outcome = session.batch([
      { kind: 'value', ref: { fieldId: 'f_a' }, value: 5, origin: 'user' },
      // Writing what committed state already holds evaluates and emits nothing of its own.
      { kind: 'value', ref: { fieldId: 'f_b' }, value: 2, origin: 'user' },
    ]);
    expect(outcome.outcome).toBe('committed');
    if (outcome.outcome !== 'committed') return;
    expect(outcome.patches).toContainEqual({ kind: 'value', fieldId: 'f_a', value: 5 });
    expect(session.lastPass().notified).toContain('f_a');
    expect(formNotifications).toBe(1);
  });

  it('states the committed delta, not a patch per staged operation', () => {
    const session = createEngine(SCALAR_SCHEMA, {
      input: { values: { f_a: 1, f_b: 2 }, overlay: OPEN },
      ports: {},
    });
    // The two staged writes cancel out, so the commit's patch list states no change at all.
    const reverted = session.batch([
      { kind: 'value', ref: { fieldId: 'f_a' }, value: 5, origin: 'user' },
      { kind: 'value', ref: { fieldId: 'f_a' }, value: 1, origin: 'user' },
    ]);
    expect(reverted).toEqual({ outcome: 'committed', patches: [] });
    // Two writes to one field state one patch, carrying the value the commit left.
    const doubled = session.batch([
      { kind: 'value', ref: { fieldId: 'f_a' }, value: 3, origin: 'user' },
      { kind: 'value', ref: { fieldId: 'f_a' }, value: 4, origin: 'user' },
    ]);
    if (doubled.outcome !== 'committed') throw new Error('the batch was refused');
    expect(doubled.patches.filter((patch) => patch.fieldId === 'f_a')).toEqual([
      { kind: 'value', fieldId: 'f_a', value: 4 },
    ]);
    expect(session.getField('f_total').computation).toEqual({ kind: 'value', value: 8 });
  });
});

const ROWS: CompiledField = {
  fieldId: 'f_rows',
  primitive: 'array',
  rowKey: { mode: 'natural', fieldId: 'f_id' },
  fields: [
    { fieldId: 'f_id', primitive: 'string', control: 'text' },
    { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_line', primitive: 'integer', control: 'integer' },
  ],
};

const ROW_SCHEMA = schema(
  [ROWS],
  [
    {
      ruleId: 'r_line',
      kind: 'compute',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_line',
      evaluateOn: 'client',
      expr: multiply(path('$it.f_qty'), integer(2)),
    },
  ],
  'test_engine_row_binding',
);

function rowSession() {
  return createEngine(ROW_SCHEMA, {
    input: {
      values: {
        f_rows: [
          { f_id: 'r0', f_qty: 1 },
          { f_id: 'r1', f_qty: 2 },
        ],
      },
      overlay: OPEN,
    },
    ports: {},
  });
}

describe('one binding states only its own facts', () => {
  it('keeps an untouched row binding identical when a sibling row changes', () => {
    const session = rowSession();
    const untouched = session.getField('f_line', 'r1');
    expect(untouched.rowKey).toBe('r1');
    expect(session.setValue({ fieldId: 'f_qty', rowKey: 'r0' }, 5, 'user').outcome).toBe(
      'committed',
    );
    // The sibling's binding is not notified, so its snapshot's facts did not change: a control
    // that memoises on the snapshot must not re-render it.
    expect(session.lastPass().notified).not.toContain('f_line@string:r1');
    expect(session.getField('f_line', 'r1')).toBe(untouched);
    // The edited row's binding is replaced, and the container binding states the new row list.
    expect(session.getField('f_line', 'r0')).not.toBe(untouched);
    expect(session.getField('f_line').rows?.map((row) => row.rowKey)).toEqual(['r0', 'r1']);
  });
});

describe('an observation names a binding that exists', () => {
  it('refuses an explanation for a row key no row of committed state carries', () => {
    const session = rowSession();
    expect(() => session.explainField('f_line', 'nope')).toThrow(/no row/);
    expect(session.explainField('f_line', 'r1').bindingKey).toBe('f_line@string:r1');
  });
});

describe('an artifact with no recalculation order', () => {
  it('is refused at open instead of answering from its opening pass', () => {
    const compiled = schema(
      [
        { fieldId: 'f_a', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
      ],
      [
        {
          ruleId: 'r_total_a',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_total',
          evaluateOn: 'client',
          expr: multiply(path('f_a'), integer(2)),
        },
        {
          ruleId: 'r_total_b',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_total',
          evaluateOn: 'client',
          expr: multiply(path('f_a'), integer(3)),
        },
      ],
      'test_engine_unorderable',
    );
    // Two writers for one field have no order to recalculate in, so no pass could answer a
    // write: a session that opened anyway would report the value its opening pass produced.
    // The refusal names the field and both writers, so an operator can find the document.
    expect(() =>
      createEngine(compiled, { input: { values: { f_a: 1 }, overlay: OPEN }, ports: {} }),
    ).toThrow(/recalculation order: DUPLICATE_WRITER at f_total from r_total_a, r_total_b/);
    // The refusal is the runtime's boundary error, not a silent session.
    expect(() =>
      createEngine(compiled, { input: { values: { f_a: 1 }, overlay: OPEN }, ports: {} }),
    ).not.toThrow(SessionRefusedError);
  });
});

describe('a structural operation never leaves identity behind', () => {
  it('refuses an append that repeats a natural key and keeps the row list untouched', () => {
    const session = rowSession();
    const before = JSON.stringify(session.values());
    expect(session.append('f_rows', { f_id: 'r1', f_qty: 9 }, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ROW_KEY_DUPLICATE',
      fieldId: 'f_rows',
      rowKey: 'r1',
    });
    expect(JSON.stringify(session.values())).toBe(before);
    expect(session.getFormState().fields[0]?.rows?.map((row) => row.rowKey)).toEqual(['r0', 'r1']);
  });

  it('emits no structure patch when staged structural operations cancel out', () => {
    const session = rowSession();
    const outcome = session.batch([
      { kind: 'append', fieldId: 'f_rows', value: { f_id: 'r9', f_qty: 3 }, origin: 'user' },
      { kind: 'removeRow', fieldId: 'f_rows', rowKey: 'r9', origin: 'user' },
    ]);
    expect(outcome).toEqual({ outcome: 'committed', patches: [] });
    expect(session.getFormState().fields[0]?.rows?.map((row) => row.rowKey)).toEqual(['r0', 'r1']);
  });

  it('refuses a batch whose tail is refused without keeping an earlier append', () => {
    const session = rowSession();
    const values = JSON.stringify(session.values());
    const rowIds = session.getFormState().fields[0]?.rows?.map((row) => row.rowKey);
    const outcome = session.batch([
      { kind: 'append', fieldId: 'f_rows', value: { f_id: 'r9', f_qty: 3 }, origin: 'user' },
      { kind: 'value', ref: { fieldId: 'f_id', rowKey: 'r0' }, value: null, origin: 'user' },
    ]);
    expect(outcome).toMatchObject({ outcome: 'refused', code: 'IDENTITY_UNSUPPORTED' });
    // A staged append that the tail's refusal abandoned must not survive in the record or in
    // the row identity: `values[i]` and `manifest.rowIds[i]` move in one step or not at all.
    expect(JSON.stringify(session.values())).toBe(values);
    expect(session.getFormState().fields[0]?.rows?.map((row) => row.rowKey)).toEqual(rowIds);
  });
});

describe('a context write crosses the declaration', () => {
  it('refuses a value outside the root’s domain and leaves the context it read untouched', () => {
    const compiled: CompiledSchema = {
      ...schema(
        [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
        [
          {
            ruleId: 'r_note',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_note',
            evaluateOn: 'client',
            messageKey: 'validate.note',
            expr: {
              kind: 'compare',
              op: '==',
              args: [path('context.visitDate'), { kind: 'literal', domain: 'string', value: 'x' }],
            },
          },
        ],
        'test_engine_context',
      ),
      context: { roots: [{ path: 'visitDate', primitive: 'string' }] },
    };
    const session = createEngine(compiled, {
      input: { values: { f_note: 'a' }, context: { visitDate: 'x' }, overlay: OPEN },
      ports: {},
    });
    const before = session.report().reportHash;
    expect(session.setContext('visitDate', 5)).toMatchObject({
      outcome: 'refused',
      code: 'INVALID_VALUE',
      root: 'visitDate',
    });
    expect(session.report().reportHash).toBe(before);
    expect(session.report().rules.find((rule) => rule.ruleId === 'r_note')?.status).toBe('PASS');
  });
});

describe('the opening context crosses the same declaration as a later write', () => {
  it('keeps a money array root’s currency and scale domain', () => {
    const compiled: CompiledSchema = {
      ...schema([], [], 'test_engine_context_money'),
      context: {
        roots: [
          {
            path: 'amounts',
            primitive: 'array',
            items: { primitive: 'money', currency: 'USD', scale: 2 },
          },
        ],
      },
    };
    expect(() =>
      createEngine(compiled, {
        input: {
          values: {},
          context: { amounts: [{ minor: '1', currency: 'EUR', scale: 2 }] },
          overlay: OPEN,
        },
        ports: {},
      }),
    ).toThrow(/money currency EUR disagrees with the declared USD/);
  });
});

describe('a refused write leaves committed state alone', () => {
  const GUARDED: CompiledSchema = schema(
    [
      { fieldId: 'f_a', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_name', primitive: 'string', control: 'text' },
      { fieldId: 'f_ro', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_sign', primitive: 'signature_ref', control: 'signature_capture' },
    ],
    [
      ...SCALAR_RULES,
      {
        ruleId: 'r_name_enabled',
        kind: 'enabled',
        scope: 'field',
        fieldId: 'f_name',
        evaluateOn: 'client',
        expr: { kind: 'compare', op: '==', args: [path('f_a'), integer(99)] },
      },
    ],
    'test_engine_guards',
  );

  const cases: readonly [string, { fieldId: string }, WireValue, string][] = [
    ['a signature', { fieldId: 'f_sign' }, null, 'ACCESS_DENIED'],
    ['a disabled control', { fieldId: 'f_name' }, 'x', 'DISABLED'],
    ['a value a writer owns', { fieldId: 'f_total' }, 9, 'ACCESS_DENIED'],
    ['a read-only reference', { fieldId: 'f_ro' }, 1, 'ACCESS_DENIED'],
  ];

  it.each(cases)('refuses %s without producing a new report', (_name, ref, value, code) => {
    const session = createEngine(GUARDED, {
      input: {
        values: { f_a: 1, f_name: 'ok', f_ro: 4, f_sign: null },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_ro', access: 'read_only' }],
        },
      },
      ports: {},
    });
    const hash = session.report().reportHash;
    const values = JSON.stringify(session.values());
    expect(session.setValue(ref, value, 'user')).toMatchObject({ outcome: 'refused', code });
    // A refusal returns before anything is assigned, so the sealed report and the record a
    // host already rendered are byte-identical.
    expect(session.report().reportHash).toBe(hash);
    expect(JSON.stringify(session.values())).toBe(values);
  });
});

describe('a refusal names the row it refused', () => {
  it('keeps the row key’s wire type so an integer row is not a text row', () => {
    const compiled = schema(
      [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_id' },
          fields: [
            { fieldId: 'f_id', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
      [
        {
          ruleId: 'r_qty_enabled',
          kind: 'enabled',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_qty',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: false },
        },
      ],
      'test_engine_refusal_row',
    );
    const session = createEngine(compiled, {
      input: { values: { f_rows: [{ f_id: 7, f_qty: 1 }] }, overlay: OPEN },
      ports: {},
    });
    const outcome = session.setValue({ fieldId: 'f_qty', rowKey: 7 }, 5, 'user');
    expect(outcome).toMatchObject({ outcome: 'refused', code: 'DISABLED' });
    if (outcome.outcome !== 'refused') return;
    // `[IDENT-4.1.3]`: the integer row `7` and the text row `"7"` are two rows, so a refusal
    // that named the text one would send the host to a row it never refused.
    expect(outcome.rowKey).toBe(7);
    // The identity refusal keeps it too: the duplicate it names is the integer row it found.
    const duplicate = session.append('f_rows', { f_id: 7, f_qty: 2 }, 'user');
    expect(duplicate).toMatchObject({ outcome: 'refused', code: 'ROW_KEY_DUPLICATE' });
    if (duplicate.outcome !== 'refused') return;
    expect(duplicate.rowKey).toBe(7);
  });
});

describe('a row binding states the access its row has', () => {
  function lockedSession() {
    return createEngine(ROW_SCHEMA, {
      input: {
        values: {
          f_rows: [
            { f_id: 'r0', f_qty: 1 },
            { f_id: 'r1', f_qty: 2 },
          ],
        },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_rows@string:r0', access: 'read_only' }],
        },
      },
      ports: {},
    });
  }

  it('delivers the row answer the guard resolves, not the field’s', () => {
    const session = lockedSession();
    const locked = session.getField('f_qty', 'r0');
    const open = session.getField('f_qty', 'r1');
    // The row the overlay locked states read_only, is not fillable, and its write is refused:
    // delivery and guard agree about one binding.
    expect(locked.access).toBe('read_only');
    expect(locked.fillable).toBe(false);
    expect(session.setValue({ fieldId: 'f_qty', rowKey: 'r0' }, 5, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
    });
    // A sibling row the overlay left writable states read_write and commits.
    expect(open.access).toBe('read_write');
    expect(open.fillable).toBe(true);
    expect(session.setValue({ fieldId: 'f_qty', rowKey: 'r1' }, 5, 'user').outcome).toBe(
      'committed',
    );
  });

  it('evicts a row subscription the narrowed overlay made unreadable', () => {
    const session = lockedSession();
    let calls = 0;
    session.subscribe('f_qty', 'r1', () => {
      calls += 1;
    });
    expect(session.subscriptionCount('f_qty', 'r1')).toBe(1);
    const outcome = session.setAccess({
      accessVersion: 2,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_rows@string:r1', access: 'masked' }],
    });
    expect(outcome.outcome).toBe('committed');
    // The row's own access became `masked`, so its binding is released before the emission
    // that would tell it anything, exactly as a field-level revocation is.
    expect(session.subscriptionCount('f_qty', 'r1')).toBe(0);
    expect(calls).toBe(0);
    expect(session.getField('f_qty', 'r0').access).toBe('read_write');
  });

  it('explains the row binding’s own access and delivery facts', () => {
    const session = lockedSession();
    expect(session.explainField('f_qty', 'r0').witness).toEqual({
      visible: true,
      enabled: false,
      required: false,
      fillable: false,
      access: 'read_only',
    });
  });
});

describe('session writes follow row identity', () => {
  const WRITE_ONLY_ROW = schema(
    [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_id' },
        fields: [
          { fieldId: 'f_id', primitive: 'string', control: 'text' },
          { fieldId: 'f_secret', primitive: 'string', control: 'text' },
        ],
      },
    ],
    [],
    'test_engine_write_only_identity',
  );
  const WRITE_ONLY = {
    accessVersion: 1,
    defaultAccess: 'read_write' as const,
    rules: [{ kind: 'exact' as const, match: 'f_secret', access: 'write_only' as const }],
  };

  it('does not unlock a stored value when another row later takes the written row’s key', () => {
    const session = createEngine(WRITE_ONLY_ROW, {
      input: {
        values: {
          f_rows: [
            { f_id: 'r0', f_secret: 'zero' },
            { f_id: 'r1', f_secret: 'one' },
          ],
        },
        overlay: WRITE_ONLY,
      },
      ports: {},
    });
    expect(session.setValue({ fieldId: 'f_secret', rowKey: 'r0' }, 'typed', 'user').outcome).toBe(
      'committed',
    );
    expect(session.setValue({ fieldId: 'f_id', rowKey: 'r0' }, 'r2', 'user').outcome).toBe(
      'committed',
    );
    expect(session.setValue({ fieldId: 'f_id', rowKey: 'r1' }, 'r0', 'user').outcome).toBe(
      'committed',
    );
    expect(session.values()).toEqual({
      f_rows: [
        { f_id: 'r2', f_secret: 'typed' },
        { f_id: 'r0', f_secret: 'one' },
      ],
    });
    expect(session.getField('f_secret', 'r2').value).toEqual({
      kind: 'value',
      value: 'typed',
    });
    expect(session.getField('f_secret', 'r0').value).toEqual({
      kind: 'withheld',
      reason: 'write_only',
    });
    expect(JSON.stringify(session.exportSubmission())).not.toContain('one');
  });

  it('drops a removed row’s unlock before another row takes its key', () => {
    const session = createEngine(WRITE_ONLY_ROW, {
      input: {
        values: {
          f_rows: [
            { f_id: 'r0', f_secret: 'zero' },
            { f_id: 'r1', f_secret: 'one' },
          ],
        },
        overlay: WRITE_ONLY,
      },
      ports: {},
    });
    session.setValue({ fieldId: 'f_secret', rowKey: 'r0' }, 'typed', 'user');
    expect(session.remove('f_rows', 'r0', 'user').outcome).toBe('committed');
    expect(session.setValue({ fieldId: 'f_id', rowKey: 'r1' }, 'r0', 'user').outcome).toBe(
      'committed',
    );
    expect(session.getField('f_secret', 'r0').value).toEqual({
      kind: 'withheld',
      reason: 'write_only',
    });
  });

  it('treats an appended row member as a value written in this session', () => {
    const session = createEngine(WRITE_ONLY_ROW, {
      input: { values: { f_rows: [] }, overlay: WRITE_ONLY },
      ports: {},
    });
    expect(session.append('f_rows', { f_id: 'r0', f_secret: 'typed' }, 'user').outcome).toBe(
      'committed',
    );
    expect(session.getField('f_secret', 'r0').value).toEqual({
      kind: 'value',
      value: 'typed',
    });
    expect(session.exportSubmission()).toEqual({
      f_rows: [{ f_id: 'r0', f_secret: 'typed' }],
    });
  });
});

describe('one row’s option verdict belongs to that row', () => {
  it('does not attribute a sibling’s invalid option to every row', () => {
    const compiled = schema(
      [
        {
          fieldId: 'f_choices',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'string' },
          options: [{ code: 'a', labelKey: 'a' }],
        },
      ],
      [],
      'test_engine_row_options',
    );
    const session = createEngine(compiled, {
      input: { values: { f_choices: ['a', 'x'] }, overlay: OPEN },
      ports: {},
    });
    expect(session.getField('f_choices', 'a').invalidValue).toBeUndefined();
    expect(session.getField('f_choices', 'x').invalidValue).toBe('x');
  });
});

describe('the session owns its opening access input', () => {
  it('does not change access when a caller later mutates the object it supplied', () => {
    const rules: { kind: 'exact'; match: string; access: 'hidden' }[] = [];
    const overlay = { accessVersion: 1, defaultAccess: 'read_write' as const, rules };
    const compiled = schema(
      [
        { fieldId: 'f_a', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_b', primitive: 'integer', control: 'integer' },
      ],
      [
        {
          ruleId: 'r_a',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_a',
          evaluateOn: 'client',
          messageKey: 'validate.a',
          expr: { kind: 'compare', op: '>=', args: [path('f_a'), integer(0)] },
        },
        {
          ruleId: 'r_b',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_b',
          evaluateOn: 'client',
          messageKey: 'validate.b',
          expr: { kind: 'compare', op: '>=', args: [path('f_b'), integer(0)] },
        },
      ],
      'test_engine_owned_overlay',
    );
    const session = createEngine(compiled, {
      input: { values: { f_a: 1, f_b: 2 }, overlay },
      ports: {},
    });
    rules.push({ kind: 'exact', match: 'f_b', access: 'hidden' });
    expect(session.setValue({ fieldId: 'f_a' }, 3, 'user').outcome).toBe('committed');
    expect(session.getField('f_b').access).toBe('read_write');
    expect(session.report().rules.find((rule) => rule.ruleId === 'r_b')?.status).toBe('PASS');
    expect(session.setValue({ fieldId: 'f_b' }, 4, 'user').outcome).toBe('committed');
  });
});

describe('an access version that cannot advance', () => {
  it('refuses the operation instead of throwing after staging it', () => {
    const session = createEngine(SCALAR_SCHEMA, {
      input: {
        values: { f_a: 1, f_b: 2 },
        overlay: {
          accessVersion: Number.MAX_SAFE_INTEGER,
          defaultAccess: 'read_write',
          rules: [],
        },
      },
      ports: {},
    });
    const before = session.report().reportHash;
    expect(
      session.setAccess({ accessVersion: 0, defaultAccess: 'read_write', rules: [] }),
    ).toMatchObject({ outcome: 'refused', code: 'INVALID_VALUE' });
    expect(session.report().reportHash).toBe(before);
  });
});

const SIGNATURE: WireValue = {
  id: 'sig_1',
  mediaRefId: 'media_1',
  signerRole: 'PATIENT',
  signedAt: '2026-01-01T00:00:00.000Z',
  schemaVersion: 1,
  coveredTargets: [{ fieldId: 'f_note' }],
  dataHash: 'a'.repeat(64),
  status: 'CAPTURED',
} as WireValue;

const SIGNED_CARD: CompiledSchema = schema(
  [
    {
      fieldId: 'f_card',
      primitive: 'record',
      fields: [
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
        { fieldId: 'f_sig', primitive: 'signature_ref', control: 'signature_capture' },
      ],
    },
  ],
  [],
  'test_engine_signature_container',
);

const SIGNED_ROWS: CompiledSchema = schema(
  [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_id' },
      fields: [
        { fieldId: 'f_id', primitive: 'string', control: 'text' },
        { fieldId: 'f_sig', primitive: 'signature_ref', control: 'signature_capture' },
      ],
    },
  ],
  [],
  'test_engine_signature_rows',
);

describe('a container write cannot reach a signature', () => {
  it('refuses a user write that would drop or replace a nested signature', () => {
    const session = createEngine(SIGNED_CARD, {
      input: { values: { f_card: { f_note: 'n', f_sig: SIGNATURE } }, overlay: OPEN },
      ports: {},
    });
    const before = JSON.stringify(session.values());
    // The signature itself is unreachable to a user write, whichever operation spells it.
    expect(session.setValue({ fieldId: 'f_sig' }, null, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
    });
    expect(session.removeValue({ fieldId: 'f_sig' }, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
    });
    // The card is the only way a write reaches its signature member, so a writable container
    // must not be the way around the denial: replacing, or dropping, the captured signature is
    // the same refusal named against the field the caller wrote (`[ACCESS-1.2.4]`).
    expect(
      session.setValue({ fieldId: 'f_card' }, { f_note: 'n', f_sig: null } as WireValue, 'user'),
    ).toMatchObject({ outcome: 'refused', code: 'ACCESS_DENIED', fieldId: 'f_card' });
    // A value that omits the signature the record holds is the shape a control that never
    // rendered the signature produces, and it would drop the capture just as surely.
    expect(
      session.setValue({ fieldId: 'f_card' }, { f_note: 'm' } as WireValue, 'user'),
    ).toMatchObject({ outcome: 'refused', code: 'ACCESS_DENIED', fieldId: 'f_card' });
    expect(session.removeValue({ fieldId: 'f_card' }, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_card',
    });
    expect(JSON.stringify(session.values())).toBe(before);
    // The capture ceremony writes one, so a `system` write still reaches the container.
    expect(
      session.setValue(
        { fieldId: 'f_card' },
        { f_note: 'n', f_sig: SIGNATURE } as WireValue,
        'system',
      ),
    ).toMatchObject({ outcome: 'committed' });
  });

  it('refuses the same reach through one row of a record array', () => {
    const session = createEngine(SIGNED_ROWS, {
      input: { values: { f_rows: [{ f_id: 'r0', f_sig: SIGNATURE }] }, overlay: OPEN },
      ports: {},
    });
    expect(
      session.setValue(
        { fieldId: 'f_rows', rowKey: 'r0' },
        { f_id: 'r0', f_sig: null } as WireValue,
        'user',
      ),
    ).toMatchObject({ outcome: 'refused', code: 'ACCESS_DENIED', fieldId: 'f_rows' });
    // `[ENGINE-2.1.7]` governs the container's *access*, not the reach of the signature
    // denial `[ACCESS-1.2.4]` states. A structural operation carries the row's members, so a
    // user append that would set a signature is the same refusal, named against the container
    // the caller wrote. An unsigned append, a `move`, and the host's `system` ceremony remain
    // the operations this guard does not refuse.
    expect(session.append('f_rows', { f_id: 'r1', f_sig: SIGNATURE }, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_rows',
    });
    expect(session.append('f_rows', { f_id: 'r1' }, 'user')).toMatchObject({
      outcome: 'committed',
    });
    expect(session.append('f_rows', { f_id: 'r2', f_sig: SIGNATURE }, 'system')).toMatchObject({
      outcome: 'committed',
    });
  });
});

describe('a commit states the row identity it changed', () => {
  it('states the new identity when a natural-key write re-keys a row', () => {
    const session = rowSession();
    const outcome = session.setValue({ fieldId: 'f_id', rowKey: 'r0' }, 'r2', 'user');
    expect(outcome.outcome).toBe('committed');
    if (outcome.outcome !== 'committed') return;
    // The write changed which row exists and where it sits, so the commit has to state the
    // new ordered identity: a host keeping a row-keyed store cannot learn it from a row patch
    // under the new key alone, and `[ENGINE-4.1.1]` makes the identity a patch's fact.
    const structure = outcome.patches.filter((patch) => patch.kind === 'structure');
    expect(structure).toHaveLength(1);
    expect(structure[0]).toMatchObject({
      kind: 'structure',
      fieldId: 'f_rows',
      rowIds: ['r2', 'r1'],
    });
    // The value-identified array answers the same way: its keys are the values, so a write
    // that changes one changes the ordered identity.
    const tags = createEngine(
      schema(
        [
          {
            fieldId: 'f_tags',
            primitive: 'array',
            control: 'tags',
            items: { primitive: 'string' },
          },
        ],
        [],
        'test_engine_tags_identity',
      ),
      { input: { values: { f_tags: ['a', 'b'] }, overlay: OPEN }, ports: {} },
    );
    const renamed = tags.setValue({ fieldId: 'f_tags', rowKey: 'a' }, 'c', 'user');
    expect(renamed.outcome).toBe('committed');
    if (renamed.outcome !== 'committed') return;
    expect(renamed.patches.filter((patch) => patch.kind === 'structure')).toHaveLength(1);
    expect(renamed.patches).toContainEqual({
      kind: 'structure',
      fieldId: 'f_tags',
      rowIds: ['c', 'b'],
      values: ['c', 'b'],
    });
  });

  it('states no identity patch when the commit left the order alone', () => {
    const session = rowSession();
    const outcome = session.setValue({ fieldId: 'f_qty', rowKey: 'r1' }, 5, 'user');
    expect(outcome.outcome).toBe('committed');
    if (outcome.outcome !== 'committed') return;
    expect(outcome.patches.filter((patch) => patch.kind === 'structure')).toEqual([]);
  });
});

describe('a subscription is released when the session stops delivering its binding', () => {
  const WRITE_ONLY_SECRET: CompiledSchema = schema(
    [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_id' },
        fields: [
          { fieldId: 'f_id', primitive: 'string', control: 'text' },
          { fieldId: 'f_secret', primitive: 'string', control: 'text' },
        ],
      },
    ],
    [],
    'test_engine_unlock_lapse',
  );
  const WRITE_ONLY_OVERLAY = {
    accessVersion: 1,
    defaultAccess: 'read_write' as const,
    rules: [{ kind: 'exact' as const, match: 'f_secret', access: 'write_only' as const }],
  };

  it('evicts a write-only binding the hydrated record took its unlock from', () => {
    const session = createEngine(WRITE_ONLY_SECRET, {
      input: {
        values: { f_rows: [{ f_id: 'r0', f_secret: 'stored' }] },
        overlay: WRITE_ONLY_OVERLAY,
      },
      ports: {},
    });
    expect(session.setValue({ fieldId: 'f_secret', rowKey: 'r0' }, 'typed', 'user').outcome).toBe(
      'committed',
    );
    let calls = 0;
    session.subscribe('f_secret', 'r0', () => {
      calls += 1;
    });
    // The hydrated payload is stored data, not this session's writes, so the unlock is cleared
    // and the binding is withheld again: its listener can never be told anything, exactly the
    // stale listener `[ENGINE-5.1.2`] releases.
    expect(session.hydrate({ f_rows: [{ f_id: 'r0', f_secret: 'stored' }] }).outcome).toBe(
      'committed',
    );
    expect(session.getField('f_secret', 'r0').value.kind).toBe('withheld');
    expect(session.subscriptionCount('f_secret', 'r0')).toBe(0);
    expect(calls).toBe(0);
  });

  it('keeps a write-only subscription this session never unlocked', () => {
    const session = createEngine(WRITE_ONLY_SECRET, {
      input: {
        values: {
          f_rows: [
            { f_id: 'r0', f_secret: 'stored' },
            { f_id: 'r1', f_secret: 'other' },
          ],
        },
        overlay: WRITE_ONLY_OVERLAY,
      },
      ports: {},
    });
    session.subscribe('f_secret', 'r1', () => {});
    // Another row's unlock lapsing says nothing about this binding: it never delivered, and a
    // host that subscribed to learn when its own write lands keeps its listener.
    expect(session.setValue({ fieldId: 'f_secret', rowKey: 'r0' }, 'typed', 'user').outcome).toBe(
      'committed',
    );
    expect(session.hydrate({ f_rows: [{ f_id: 'r0', f_secret: 'stored' }] }).outcome).toBe(
      'committed',
    );
    expect(session.subscriptionCount('f_secret', 'r1')).toBe(1);
  });
});

describe('an identity patch never states what the binding may not receive', () => {
  it('states no rows, and no row count, for a hidden container a hydrate changed', () => {
    const session = createEngine(ROW_SCHEMA, {
      input: {
        values: {
          f_rows: [
            { f_id: 'shown', f_qty: 1 },
            { f_id: 'SECRET-KEY', f_qty: 2 },
          ],
        },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_rows', access: 'hidden' }],
        },
      },
      ports: {},
    });
    const outcome = session.hydrate({
      f_rows: [
        { f_id: 'OTHER-SECRET', f_qty: 3 },
        { f_id: 'shown', f_qty: 1 },
      ],
    });
    expect(outcome.outcome).toBe('committed');
    if (outcome.outcome !== 'committed') return;
    // The container's value is withheld, so the commit states no identity for it: a structure
    // patch would carry a row count and, for a natural key, the withheld key itself.
    expect(JSON.stringify(outcome.patches)).not.toContain('SECRET');
    expect(outcome.patches.filter((patch) => patch.kind === 'structure')).toEqual([]);
  });
});

describe('the signature denial follows the value at any depth', () => {
  it('refuses a user write that would set a signature the record did not hold', () => {
    const session = createEngine(SIGNED_CARD, {
      input: { values: { f_card: { f_note: 'n' } }, overlay: OPEN },
      ports: {},
    });
    // The `next` direction: a value that carries a signature would set one, even though the
    // record held none to drop.
    expect(
      session.setValue(
        { fieldId: 'f_card' },
        { f_note: 'n', f_sig: SIGNATURE } as WireValue,
        'user',
      ),
    ).toMatchObject({ outcome: 'refused', code: 'ACCESS_DENIED', fieldId: 'f_card' });
  });

  it('refuses the reach through a record inside a container and inside a row', () => {
    const nested = (field: CompiledField): CompiledSchema =>
      schema(
        [field],
        [],
        field.primitive === 'array' ? 'test_engine_nested_row' : 'test_engine_nested_record',
      );
    const record: CompiledField = {
      fieldId: 'f_card',
      primitive: 'record',
      fields: [
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_sub',
          primitive: 'record',
          fields: [{ fieldId: 'f_sig', primitive: 'signature_ref', control: 'signature_capture' }],
        },
      ],
    };
    const card = createEngine(nested(record), {
      input: {
        values: { f_card: { f_note: 'n', f_sub: { f_sig: SIGNATURE } } },
        overlay: OPEN,
      },
      ports: {},
    });
    expect(card.setValue({ fieldId: 'f_sub' }, { f_sig: null } as WireValue, 'user')).toMatchObject(
      { outcome: 'refused', code: 'ACCESS_DENIED', fieldId: 'f_sub' },
    );
    expect(
      card.setValue(
        { fieldId: 'f_card' },
        { f_note: 'n', f_sub: { f_sig: null } } as WireValue,
        'user',
      ),
    ).toMatchObject({ outcome: 'refused', code: 'ACCESS_DENIED', fieldId: 'f_card' });
    // The same walk over one row's record member, and the refusal keeps the row it judged.
    const rows = createEngine(
      nested({
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_id' },
        fields: [
          { fieldId: 'f_id', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_sub',
            primitive: 'record',
            fields: [
              { fieldId: 'f_sig', primitive: 'signature_ref', control: 'signature_capture' },
            ],
          },
        ],
      }),
      {
        input: { values: { f_rows: [{ f_id: 'r0', f_sub: { f_sig: SIGNATURE } }] }, overlay: OPEN },
        ports: {},
      },
    );
    expect(
      rows.setValue({ fieldId: 'f_sub', rowKey: 'r0' }, { f_sig: null } as WireValue, 'user'),
    ).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_sub',
      rowKey: 'r0',
    });
    expect(
      rows.setValue(
        { fieldId: 'f_rows', rowKey: 'r0' },
        { f_id: 'r0', f_sub: { f_sig: null } } as WireValue,
        'user',
      ),
    ).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_rows',
      rowKey: 'r0',
    });
  });
});

describe('an assigned array states the identity a hydrate restored', () => {
  it('states the manifest rows a later hydrate made addressable again', () => {
    const compiled: CompiledSchema = {
      schemaId: 'test_engine_assigned_recovery',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [{ fieldId: 'f_qty', primitive: 'integer', control: 'integer' }],
        },
      ],
      rules: [],
    };
    let minted = 0;
    const session = createEngine(compiled, {
      input: { values: { f_rows: [{ f_qty: 1 }, { f_qty: 2 }] }, overlay: OPEN },
      ports: { idFactory: () => `id-${String((minted += 1))}` },
    });
    // A payload without its manifest leaves the reconciliation unsupported, and the commit says
    // so: no row is addressable until a manifest arrives (`[IDENT-3.1.1]`).
    const unsupported = session.hydrate({ f_rows: [{ f_qty: 3 }] });
    expect(unsupported.outcome).toBe('committed');
    if (unsupported.outcome !== 'committed') return;
    expect(unsupported.patches).toContainEqual({
      kind: 'structure',
      fieldId: 'f_rows',
      rowIds: [],
    });
    expect(session.getField('f_rows').addressableRows).toEqual([]);
    // The manifest that follows restores the identity, and the commit states it: a host
    // applying drafts by row could otherwise never address the restored row.
    const restored = session.hydrate({ f_rows: [{ f_qty: 3 }] }, { f_rows: ['a'] });
    expect(restored.outcome).toBe('committed');
    if (restored.outcome !== 'committed') return;
    expect(restored.patches).toContainEqual({
      kind: 'structure',
      fieldId: 'f_rows',
      rowIds: ['a'],
      values: [{ f_qty: 3 }],
    });
  });
});
