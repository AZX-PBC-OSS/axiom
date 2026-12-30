import { describe, expect, it } from 'vitest';
import {
  canonicalizeRestricted,
  createEngine,
  evaluateGate,
  gateInputHash,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  AccessOverlay,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EngineOperation,
  ExprNode,
  FieldRef,
  LookupPort,
} from '@azx-pbc/axiom-runtime';
import { ruleResultsRead } from '../../dist/eval/state/measurement.js';

/**
 * The session's lifecycle: a listener's write is queued and committed after the emission, a
 * candidate never assigns committed state, and a narrowed overlay evicts a revoked listener
 * before the next emission.
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const stringLiteral = (value: string): ExprNode => ({
  kind: 'literal',
  domain: 'string',
  value,
});
const call = (op: '+' | '*', ...args: ExprNode[]): ExprNode => ({ kind: 'call', op, args });
const compare = (op: '>=' | '==', left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op,
  args: [left, right],
});

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_note', primitive: 'string', control: 'text' },
  { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
];

const RULES: readonly CompiledRule[] = [
  {
    ruleId: 'r_total',
    kind: 'compute',
    scope: 'field',
    fieldId: 'f_total',
    evaluateOn: 'client',
    expr: call('*', path('f_qty'), integer(2)),
  },
  {
    ruleId: 'r_qty',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_qty',
    evaluateOn: 'client',
    messageKey: 'validate.qty',
    expr: compare('>=', path('f_qty'), integer(0)),
  },
];

const COMPILED: CompiledSchema = {
  schemaId: 'test_engine_lifecycle',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
  rules: RULES,
};

const OPEN: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };

const NATURAL_ROW_SECRET_SCHEMA: CompiledSchema = {
  schemaId: 'test_engine_whole_row_natural_rekey',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_row_secret', primitive: 'string', control: 'text' },
      ],
    },
  ],
  rules: [],
};

const NATURAL_ROW_SECRET_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_key', access: 'read_write' },
  { fieldId: 'f_row_secret', access: 'write_only' },
];

function engine(values: Readonly<Record<string, unknown>> = { f_qty: 1, f_note: 'ok' }) {
  return createEngine(COMPILED, { input: { values, overlay: OPEN }, ports: {} });
}

describe('the session lifecycle', () => {
  it('queues a listener write and commits it after the emission', () => {
    const session = engine();
    const calls: string[] = [];
    session.subscribe('f_qty', undefined, () => {
      calls.push('qty');
      const queued = session.setValue({ fieldId: 'f_note' }, 'from-listener', 'user');
      expect(queued.outcome).toBe('queued');
    });
    expect(session.setValue({ fieldId: 'f_qty' }, 3, 'user').outcome).toBe('committed');
    expect(calls).toEqual(['qty']);
    expect(session.values()['f_note']).toBe('from-listener');
    // The drained write reads no rule, so the last pass is that write's own: the queue did
    // not re-run the pass that was emitting when it was issued.
    expect(session.lastPass().ruleEvaluations).toEqual({});
  });

  it('commits the writes queued by one emission as one atomic batch', () => {
    const session = engine();
    let entered = false;
    let during: ReturnType<typeof session.report> | undefined;
    session.subscribe('f_qty', undefined, () => {
      if (entered) return;
      entered = true;
      session.setValue({ fieldId: 'f_note' }, 'from-listener', 'user');
      session.setValue({ fieldId: 'f_qty' }, 'not-an-integer', 'user');
      during = session.report();
    });
    expect(session.setValue({ fieldId: 'f_qty' }, 3, 'user').outcome).toBe('committed');
    // ENGINE-2.1.8 puts one emission's queued writes under ENGINE-2.1.3's all-or-nothing
    // boundary. The invalid tail therefore abandons the earlier staged note as well.
    expect(session.values()).toMatchObject({ f_qty: 3, f_note: 'ok' });
    expect(session.lastPass().dropped).toContainEqual(
      expect.objectContaining({ code: 'INVALID_VALUE', queued: true, operationIndex: 1 }),
    );
    // Recording the dropped refusal changes the trace, not the report body or its memoised seal.
    expect(session.report()).toBe(during);
  });

  it('stamps a drain-split refusal with its place in the batch the door was handed', () => {
    const session = engine();
    session.subscribe('f_qty', undefined, () => {
      const queued = session.batch([
        { kind: 'value', ref: { fieldId: 'f_note' }, value: 'from-listener', origin: 'user' },
        {
          kind: 'access',
          overlay: { accessVersion: 2, defaultAccess: 'read_write', rules: [] },
        },
        { kind: 'value', ref: { fieldId: 'f_qty' }, value: 'not-an-integer', origin: 'user' },
      ]);
      expect(queued.outcome).toBe('queued');
    });
    expect(session.setValue({ fieldId: 'f_qty' }, 3, 'user').outcome).toBe('committed');
    // The listener's one batch splits around the access barrier into `[A]`, `[access]`, `[C]`.
    // The refusal of `C` names its position in the batch the door was handed (2), not its
    // position in the sub-batch the barrier created (0).
    expect(session.lastPass().dropped).toContainEqual(
      expect.objectContaining({ code: 'INVALID_VALUE', queued: true, operationIndex: 2 }),
    );
    expect(session.report().accessVersion).toBe(2);
    expect(session.values()).toMatchObject({ f_note: 'from-listener', f_qty: 3 });
  });

  it('drops a queued write the overlay revoked, naming ACCESS_DENIED', () => {
    const session = engine();
    session.subscribe('f_qty', undefined, () => {
      session.setAccess({
        accessVersion: 2,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_qty', access: 'hidden' }],
      });
      session.setValue({ fieldId: 'f_qty' }, 9, 'user');
    });
    expect(session.setValue({ fieldId: 'f_qty' }, 3, 'user').outcome).toBe('committed');
    expect(session.report().accessVersion).toBe(2);
    expect(session.values()['f_qty']).toBe(3);
    expect(session.lastPass().dropped).toContainEqual(
      expect.objectContaining({ code: 'ACCESS_DENIED', queued: true }),
    );
  });

  it('previews without committing and refuses a candidate with a stale basis', () => {
    const session = engine();
    const candidate = session.preview([
      { kind: 'value', ref: { fieldId: 'f_qty' }, value: 5, origin: 'user' },
    ]);
    expect(candidate.outcome).toBe('candidate');
    if (candidate.outcome !== 'candidate') return;
    expect(session.values()['f_qty']).toBe(1);
    expect(candidate.report.rules.find((rule) => rule.ruleId === 'r_total')?.value).toBe(10);
    expect(session.commit(candidate).outcome).toBe('committed');
    expect(session.values()['f_qty']).toBe(5);

    const stale = session.preview([
      { kind: 'value', ref: { fieldId: 'f_qty' }, value: 7, origin: 'user' },
    ]);
    if (stale.outcome !== 'candidate') throw new Error('the preview was refused');
    session.setValue({ fieldId: 'f_note' }, 'moved-on', 'user');
    expect(session.commit(stale)).toMatchObject({ outcome: 'refused', code: 'STALE_BASIS' });
    expect(session.values()['f_qty']).toBe(5);
  });

  it('refuses a genuine candidate from another session at the same numeric basis', () => {
    const source = engine({ f_qty: 1, f_note: 'source' });
    const destination = engine({ f_qty: 100, f_note: 'destination' });
    const foreign = source.preview([
      { kind: 'value', ref: { fieldId: 'f_qty' }, value: 5, origin: 'user' },
    ]);
    if (foreign.outcome !== 'candidate') throw new Error('the preview was refused');
    expect(foreign.basis).toBe(0);

    expect(destination.commit(foreign)).toMatchObject({
      outcome: 'refused',
      code: 'STALE_BASIS',
      basis: 0,
    });
    expect(destination.values()).toMatchObject({ f_qty: 100, f_note: 'destination' });
    expect(source.values()['f_qty']).toBe(1);
  });

  it('seals a previewed environment without freezing the host’s lookup port', () => {
    const neverCalled = (): never => {
      throw new Error('the preview resolves no table');
    };
    const store: LookupPort & { readonly cache: Record<string, number> } = {
      cache: {},
      contains: neverCalled,
      resolve: neverCalled,
      decide: neverCalled,
      decideKeys: neverCalled,
    };
    const session = engine();
    const candidate = session.preview([
      { kind: 'env', env: { recordDate: '2026-01-01', lookup: store } },
    ]);
    if (candidate.outcome !== 'candidate') throw new Error('the preview was refused');
    const operation = candidate.operations[0];
    if (operation?.kind !== 'env') throw new Error('the preview carried no environment');

    // The copy is sealed, so the port cannot be swapped for another after the preview.
    expect(Object.isFrozen(candidate.operations)).toBe(true);
    expect(Object.isFrozen(operation)).toBe(true);
    expect(Object.isFrozen(operation.env)).toBe(true);
    // The port is the host's, borrowed rather than copied: a preview must not make the host's
    // own store immutable in the host's hands.
    expect(Object.isFrozen(store)).toBe(false);
    expect(Object.isFrozen(store.cache)).toBe(false);
    store.cache['t_service'] = 1;
    expect(store.cache['t_service']).toBe(1);
  });

  it('commits the operations a candidate presented, not a caller’s later mutation', () => {
    const session = engine();
    const operations: EngineOperation[] = [
      { kind: 'value', ref: { fieldId: 'f_qty' }, value: 5, origin: 'user' },
    ];
    const candidate = session.preview(operations);
    if (candidate.outcome !== 'candidate') throw new Error('the preview was refused');
    expect(candidate.report.rules.find((rule) => rule.ruleId === 'r_total')?.value).toBe(10);
    expect(Object.isFrozen(candidate)).toBe(true);
    expect(Object.isFrozen(candidate.operations)).toBe(true);
    expect(Object.isFrozen(candidate.operations[0])).toBe(true);
    operations[0] = { kind: 'value', ref: { fieldId: 'f_qty' }, value: 9, origin: 'user' };
    expect(session.commit(candidate).outcome).toBe('committed');
    expect(session.values()['f_qty']).toBe(5);
    expect(session.report().rules.find((rule) => rule.ruleId === 'r_total')?.value).toBe(10);
  });

  it('never spells a write-only, masked or excluded value in a seam a caller reads', () => {
    const secret = 'SENTINEL-SECRET-7';
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_open', primitive: 'string', control: 'text' },
      { fieldId: 'f_secret', primitive: 'string', control: 'text' },
      { fieldId: 'f_masked', primitive: 'string', control: 'text' },
      { fieldId: 'f_hidden', primitive: 'string', control: 'text', onHide: 'exclude' },
    ];
    const rules: readonly CompiledRule[] = [
      {
        ruleId: 'r_reads',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_open',
        evaluateOn: 'client',
        messageKey: 'validate.open',
        expr: compare(
          '==',
          call('+', path('f_secret'), path('f_masked')),
          stringLiteral(`${secret}${secret}`),
        ),
      },
      {
        ruleId: 'r_hide',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_hidden',
        evaluateOn: 'client',
        expr: compare('==', path('f_open'), stringLiteral('show')),
      },
    ];
    const compiled: CompiledSchema = {
      schemaId: 'test_engine_leakage',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      rules,
    };
    const overlay: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [
        { kind: 'exact', match: 'f_secret', access: 'write_only' },
        { kind: 'exact', match: 'f_masked', access: 'masked' },
      ],
    };
    const session = createEngine(compiled, {
      input: {
        values: {
          f_open: 'x',
          f_secret: secret,
          f_masked: secret,
          f_hidden: 'EXCLUDED-SENTINEL-3',
        },
        overlay,
      },
      ports: {},
    });
    const outcome = session.setValue({ fieldId: 'f_open' }, 'y', 'user');
    const patches = outcome.outcome === 'committed' ? outcome.patches : [];
    const seams = [
      canonicalizeRestricted(session.report()),
      canonicalizeRestricted(session.getFormState()),
      JSON.stringify(session.explainField('f_open')),
      JSON.stringify(session.inspectFieldDeps('f_open')),
      JSON.stringify(patches),
      JSON.stringify(session.exportSubmission()),
      JSON.stringify(session.getField('f_secret')),
      JSON.stringify(session.getField('f_masked')),
      JSON.stringify(session.getField('f_hidden')),
    ];
    for (const seam of seams) expect(seam).not.toContain(secret);
    // A hidden value is still the record's value: hiding is a projection policy, not access.
    // What the `onHide: "exclude"` policy must keep out is the submission.
    expect(JSON.stringify(session.exportSubmission())).not.toContain('EXCLUDED-SENTINEL-3');
    // The field states still say why: the test cannot pass by delivering nothing.
    expect(session.getField('f_secret').value).toEqual({ kind: 'withheld', reason: 'write_only' });
    expect(session.getField('f_masked').value).toEqual({ kind: 'withheld', reason: 'masked' });
    expect(session.getField('f_hidden').visible).toBe(false);
  });

  it('reports the session’s current write references as a frozen, value-free view', () => {
    const session = engine();
    expect(session.sessionWrites()).toEqual([]);

    session.setValue({ fieldId: 'f_note' }, 'written', 'user');
    const writes = session.sessionWrites();

    expect(writes).toEqual([{ fieldId: 'f_note' }]);
    expect(session.sessionWrites()).toBe(writes);
    expect(Object.isFrozen(writes)).toBe(true);
    expect(Object.isFrozen(writes[0])).toBe(true);
    expect(JSON.stringify(writes)).not.toContain('written');
  });

  it('does not let a caller mutate the reference a session write retained', () => {
    const session = createEngine(
      {
        schemaId: 'test_engine_write_ref_ownership',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          { fieldId: 'f_secret', primitive: 'string', control: 'text' },
          { fieldId: 'f_other', primitive: 'string', control: 'text' },
          { fieldId: 'f_note', primitive: 'string', control: 'text' },
        ],
      },
      {
        input: {
          values: { f_other: 'STORED-OTHER' },
          overlay: {
            accessVersion: 1,
            defaultAccess: 'read_write',
            rules: [
              { kind: 'exact', match: 'f_secret', access: 'write_only' },
              { kind: 'exact', match: 'f_other', access: 'write_only' },
            ],
          },
        },
        ports: {},
      },
    );
    const ref = { fieldId: 'f_secret' };
    session.setValue(ref, 'TYPED', 'user');

    ref.fieldId = 'f_other';
    session.setValue({ fieldId: 'f_note' }, 'next', 'user');

    expect(session.getField('f_secret').value).toEqual({ kind: 'value', value: 'TYPED' });
    expect(session.getField('f_other').value).toEqual({
      kind: 'withheld',
      reason: 'write_only',
    });
    expect(session.sessionWrites()).toContainEqual({ fieldId: 'f_secret' });
    expect(session.sessionWrites()).not.toContainEqual({ fieldId: 'f_other' });
  });

  it('reads a write_only value the caller states this session already wrote', () => {
    // The input contract carries the session's writes beside the record, so a host that resumes
    // a draft sees the value the user typed before the page changed — exactly as it would from
    // `evaluateForm` on the same input. A reference for another binding unlocks nothing.
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_open', primitive: 'string', control: 'text' },
      { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    ];
    const compiled: CompiledSchema = {
      schemaId: 'test_engine_session_writes',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      rules: [],
    };
    const overlay: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_only',
      rules: [{ kind: 'exact', match: 'f_secret', access: 'write_only' }],
    };
    const opened = (sessionWrites?: readonly FieldRef[]) =>
      createEngine(compiled, {
        input: {
          values: { f_secret: 'STORED-SECRET' },
          overlay,
          ...(sessionWrites === undefined ? {} : { sessionWrites }),
        },
        ports: {},
      });

    expect(opened().getField('f_secret').value).toEqual({
      kind: 'withheld',
      reason: 'write_only',
    });
    expect(opened([{ fieldId: 'f_secret' }]).getField('f_secret').value).toEqual({
      kind: 'value',
      value: 'STORED-SECRET',
    });
    expect(opened([{ fieldId: 'f_open' }]).getField('f_secret').value).toEqual({
      kind: 'withheld',
      reason: 'write_only',
    });
  });

  it('unlocks a write_only member the written container carries', () => {
    // A record control cannot render a member it may not read, so the record it writes is the
    // only write that member will ever receive; the session must treat that member as written
    // in this session (`[ACCESS-1.3.1]`), not only the container the write named.
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_profile',
        primitive: 'record',
        fields: [
          { fieldId: 'f_name', primitive: 'string', control: 'text' },
          { fieldId: 'f_iban', primitive: 'string', control: 'text' },
        ],
      },
    ];
    const compiled: CompiledSchema = {
      schemaId: 'test_engine_carried_write_only',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      rules: [],
    };
    const overlay: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_iban', access: 'write_only' }],
    };
    const session = createEngine(compiled, {
      input: { values: { f_profile: { f_name: 'a', f_iban: 'STORED' } }, overlay },
      ports: {},
    });
    // A container carrying a member this device may not read is withheld whole, never in part.
    expect(session.getField('f_profile').value).toEqual({ kind: 'withheld', reason: 'hidden' });

    const outcome = session.setValue(
      { fieldId: 'f_profile' },
      { f_name: 'a', f_iban: 'DE00' },
      'user',
    );

    expect(outcome.outcome).toBe('committed');
    expect(session.getField('f_iban').value).toEqual({ kind: 'value', value: 'DE00' });
    expect(session.getField('f_profile').value).toEqual({
      kind: 'value',
      value: { f_name: 'a', f_iban: 'DE00' },
    });
  });

  it('unlocks a carried member under its row-specific write_only access', () => {
    const session = createEngine(
      {
        schemaId: 'test_engine_row_carried_write_only',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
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
      },
      {
        input: {
          values: { f_rows: [{ f_id: 'r0', f_secret: 'STORED' }] },
          access: [
            { fieldId: 'f_rows', access: 'read_write' },
            { fieldId: 'f_id', access: 'read_only' },
            { fieldId: 'f_secret', access: 'read_write' },
            { fieldId: 'f_secret', rowKey: 'r0', access: 'write_only' },
          ],
        },
        ports: {},
      },
    );

    const outcome = session.setValue(
      { fieldId: 'f_rows', rowKey: 'r0' },
      { f_id: 'r0', f_secret: 'TYPED' },
      'user',
    );

    expect(outcome.outcome).toBe('committed');
    expect(session.getField('f_secret', 'r0').value).toEqual({
      kind: 'value',
      value: 'TYPED',
    });
  });

  it('skips the report index for a write that changed no fact', () => {
    // `[ENGINE-4.1.2]`: writing what committed state already holds evaluates nothing. A pass
    // still records the commit, but it must not re-index the report and re-derive readiness
    // for facts that cannot have moved.
    const session = engine({ f_qty: 1, f_note: 'ok' });
    const counted = ruleResultsRead();

    const outcome = session.setValue({ fieldId: 'f_qty' }, 1, 'user');

    expect(outcome).toEqual({ outcome: 'committed', patches: [] });
    expect(ruleResultsRead() - counted).toBe(0);
    expect(session.lastPass().ruleEvaluations).toEqual({});
    expect(session.lastPass().notified).toEqual([]);
  });

  it('evaluates nothing when a container write spells what the record already holds', () => {
    // `[ENGINE-4.1.2]`: writing what committed state already holds "emits, notifies and
    // evaluates nothing". A container control that re-applies the record it was handed — an
    // autofill-driven record, a save that re-sends the same value — must therefore not run the
    // record's rules, exactly as a leaf control writing its unchanged value does not.
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_profile',
        primitive: 'record',
        fields: [
          { fieldId: 'f_name', primitive: 'string', control: 'text' },
          { fieldId: 'f_note', primitive: 'string', control: 'text' },
        ],
      },
    ];
    const compiled: CompiledSchema = {
      schemaId: 'test_engine_noop_container',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      rules: [
        {
          ruleId: 'r_name',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_name',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.name',
          expr: {
            kind: 'compare',
            op: '!=',
            args: [
              { kind: 'path', path: 'f_profile.f_name' },
              { kind: 'literal', domain: 'string', value: 'bad' },
            ],
          },
        },
      ],
    };
    const session = createEngine(compiled, {
      input: {
        values: { f_profile: { f_name: 'a', f_note: 'n' } },
        access: [{ fieldId: 'f_profile', access: 'read_write' }],
      },
      ports: {},
    });
    const before = session.lastPass();

    const outcome = session.setValue(
      { fieldId: 'f_profile' },
      { f_name: 'a', f_note: 'n' },
      'user',
    );

    expect(outcome).toEqual({ outcome: 'committed', patches: [] });
    expect(session.lastPass().ruleEvaluations).toEqual({});
    expect(session.lastPass().notified).toEqual([]);
    expect(session.lastPass()).not.toBe(before);
  });

  it('replaces an array container from a field reference and one element from a row reference', () => {
    // A multiselect or a tags control writes its whole value, so a field-level reference must
    // replace the container; a row reference still names one element of it.
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_tags', primitive: 'array', control: 'tags', items: { primitive: 'string' } },
    ];
    const compiled: CompiledSchema = {
      schemaId: 'test_engine_array_container',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      rules: [],
    };
    const session = createEngine(compiled, {
      input: { values: {}, access: [{ fieldId: 'f_tags', access: 'read_write' }] },
      ports: {},
    });

    expect(session.setValue({ fieldId: 'f_tags' }, ['a', 'b'], 'user').outcome).toBe('committed');
    expect(session.getField('f_tags').value).toEqual({ kind: 'value', value: ['a', 'b'] });

    expect(session.setValue({ fieldId: 'f_tags', rowKey: 'b' }, 'bee', 'user').outcome).toBe(
      'committed',
    );
    expect(session.getField('f_tags').value).toEqual({ kind: 'value', value: ['a', 'bee'] });
  });

  it.each(['replace', 'null', 'remove'] as const)(
    'retires row session writes when an array container is %s',
    (operation) => {
      const compiled: CompiledSchema = {
        schemaId: 'test_engine_array_container_retires_writes',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_rows',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_row_key' },
            fields: [
              { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
              { fieldId: 'f_row_secret', primitive: 'string', control: 'text' },
            ],
          },
        ],
        rules: [],
      };
      const session = createEngine(compiled, {
        input: {
          values: { f_rows: [{ f_row_key: 'r0', f_row_secret: 'stored-secret' }] },
          access: [
            { fieldId: 'f_rows', access: 'read_write' },
            { fieldId: 'f_row_key', access: 'read_write' },
            { fieldId: 'f_row_secret', access: 'write_only' },
          ],
        },
        ports: {},
      });

      expect(
        session.setValue({ fieldId: 'f_row_secret', rowKey: 'r0' }, 'typed', 'user').outcome,
      ).toBe('committed');
      expect(session.getField('f_row_secret', 'r0').value).toEqual({
        kind: 'value',
        value: 'typed',
      });

      const containerOutcome =
        operation === 'replace'
          ? session.setValue({ fieldId: 'f_rows' }, [], 'user')
          : operation === 'null'
            ? session.setNull({ fieldId: 'f_rows' }, 'user')
            : session.removeValue({ fieldId: 'f_rows' }, 'user');
      expect(containerOutcome.outcome).toBe('committed');
      expect(session.sessionWrites()).toEqual([{ fieldId: 'f_rows' }]);

      expect(
        session.setValue(
          { fieldId: 'f_rows' },
          [{ f_row_key: 'r0', f_row_secret: 'fresh-stored' }],
          'user',
        ).outcome,
      ).toBe('committed');
      expect(session.getField('f_row_secret', 'r0').value).toEqual({
        kind: 'withheld',
        reason: 'write_only',
      });
    },
  );

  it('keeps sibling element unlocks when one element of an array is written', () => {
    const compiled: CompiledSchema = {
      schemaId: 'test_engine_array_element_keeps_siblings',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_tags',
          primitive: 'array',
          control: 'tags',
          items: { primitive: 'string' },
          rowKey: { mode: 'assigned' },
        },
      ],
      rules: [],
    };
    const session = createEngine(compiled, {
      input: {
        values: { f_tags: ['a', 'b'] },
        access: [{ fieldId: 'f_tags', access: 'read_write' }],
      },
      identity: { f_tags: ['e1', 'e2'] },
      ports: { idFactory: () => 'unused' },
    });

    expect(session.setValue({ fieldId: 'f_tags', rowKey: 'e1' }, 'A', 'user').outcome).toBe(
      'committed',
    );
    expect(session.setValue({ fieldId: 'f_tags', rowKey: 'e2' }, 'B', 'user').outcome).toBe(
      'committed',
    );
    expect(session.getField('f_tags').value).toEqual({ kind: 'value', value: ['A', 'B'] });
    expect(session.sessionWrites()).toEqual([
      { fieldId: 'f_tags', rowKey: 'e1' },
      { fieldId: 'f_tags', rowKey: 'e2' },
    ]);
  });

  it('moves session write unlocks to the new natural key on a whole-row rewrite', () => {
    const session = createEngine(NATURAL_ROW_SECRET_SCHEMA, {
      input: {
        values: { f_rows: [{ f_row_key: 'r0', f_row_secret: 'stored-secret' }] },
        access: NATURAL_ROW_SECRET_ACCESS,
      },
      ports: {},
    });

    const renamed = session.setValue(
      { fieldId: 'f_rows', rowKey: 'r0' },
      { f_row_key: 'r1', f_row_secret: 'typed-secret' },
      'user',
    );
    expect(renamed.outcome).toBe('committed');
    expect(session.getField('f_row_secret', 'r1').value).toEqual({
      kind: 'value',
      value: 'typed-secret',
    });
    expect(session.sessionWrites()).toContainEqual({ fieldId: 'f_rows', rowKey: 'r1' });
    expect(session.sessionWrites()).toContainEqual({ fieldId: 'f_row_secret', rowKey: 'r1' });
    expect(session.sessionWrites().filter((ref) => ref.rowKey === 'r0')).toEqual([]);
  });

  it('keeps a sibling row withheld when it takes the vacated key after a whole-row rewrite', () => {
    const session = createEngine(NATURAL_ROW_SECRET_SCHEMA, {
      input: {
        values: {
          f_rows: [
            { f_row_key: 'r0', f_row_secret: 'stored-zero' },
            { f_row_key: 'r2', f_row_secret: 'stored-two' },
          ],
        },
        access: NATURAL_ROW_SECRET_ACCESS,
      },
      ports: {},
    });

    expect(
      session.setValue(
        { fieldId: 'f_rows', rowKey: 'r0' },
        { f_row_key: 'r1', f_row_secret: 'typed-secret' },
        'user',
      ).outcome,
    ).toBe('committed');
    expect(session.setValue({ fieldId: 'f_row_key', rowKey: 'r2' }, 'r0', 'user').outcome).toBe(
      'committed',
    );
    expect(session.getField('f_row_secret', 'r0').value).toEqual({
      kind: 'withheld',
      reason: 'write_only',
    });
  });

  it('refreshes the report access when a whole-array replacement swaps same-cardinality writes', () => {
    const compiled: CompiledSchema = {
      schemaId: 'test_engine_array_container_report_access',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_key' },
          fields: [
            { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_row_secret', primitive: 'string', control: 'text' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_rows_present',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_rows',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.rows',
          expr: {
            kind: 'compare',
            op: '>=',
            args: [
              { kind: 'call', op: 'len', args: [{ kind: 'path', path: 'f_rows' }] },
              { kind: 'literal', domain: 'integer', value: 1 },
            ],
          },
        },
      ],
    };
    const session = createEngine(compiled, {
      input: {
        values: { f_rows: [{ f_row_key: 'r0', f_row_secret: 'stored' }] },
        access: [
          { fieldId: 'f_rows', access: 'read_write' },
          { fieldId: 'f_rows', rowKey: 'r0', access: 'write_only' },
          { fieldId: 'f_row_key', access: 'read_write' },
          { fieldId: 'f_row_secret', access: 'read_write' },
        ],
      },
      ports: {},
    });
    expect(session.report().access).toContainEqual({ fieldId: 'f_rows', access: 'hidden' });

    expect(
      session.setValue(
        { fieldId: 'f_rows', rowKey: 'r0' },
        { f_row_key: 'r0', f_row_secret: 'typed' },
        'user',
      ).outcome,
    ).toBe('committed');
    expect(session.sessionWrites()).toEqual([{ fieldId: 'f_rows', rowKey: 'r0' }]);
    expect(session.report().access).toContainEqual({ fieldId: 'f_rows', access: 'read_write' });

    expect(
      session.setValue({ fieldId: 'f_rows' }, [{ f_row_key: 'r0', f_row_secret: 'fresh' }], 'user')
        .outcome,
    ).toBe('committed');
    expect(session.sessionWrites()).toEqual([{ fieldId: 'f_rows' }]);
    expect(session.report().access).toContainEqual({ fieldId: 'f_rows', access: 'hidden' });
  });

  it('refreshes the report on a same-cardinality write swap and reuses it when unchanged', () => {
    const compiled: CompiledSchema = {
      schemaId: 'test_engine_report_session_write_identity',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_key' },
          fields: [
            { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_row_value', primitive: 'string', control: 'text' },
          ],
        },
      ],
      rules: [],
    };
    const session = createEngine(compiled, {
      input: {
        values: { f_rows: [{ f_row_key: 'r0', f_row_value: 'stored' }] },
        access: [
          { fieldId: 'f_rows', access: 'read_write' },
          { fieldId: 'f_row_key', access: 'read_write' },
          { fieldId: 'f_row_value', access: 'read_write' },
        ],
      },
      ports: {},
    });

    expect(
      session.setValue(
        { fieldId: 'f_rows', rowKey: 'r0' },
        { f_row_key: 'r0', f_row_value: 'typed' },
        'user',
      ).outcome,
    ).toBe('committed');
    expect(session.sessionWrites()).toHaveLength(1);
    const afterFirstWrite = session.report();

    expect(
      session.setValue({ fieldId: 'f_rows' }, [{ f_row_key: 'r0', f_row_value: 'fresh' }], 'user')
        .outcome,
    ).toBe('committed');
    expect(session.sessionWrites()).toHaveLength(1);
    const afterSwap = session.report();
    expect(afterSwap).not.toBe(afterFirstWrite);

    expect(
      session.setValue({ fieldId: 'f_rows' }, [{ f_row_key: 'r0', f_row_value: 'fresh' }], 'user')
        .outcome,
    ).toBe('committed');
    expect(session.report()).toBe(afterSwap);
  });

  it.each(['append', 'insert'] as const)(
    'owns the record supplied to %s after the caller mutates it',
    (operation) => {
      const session = createEngine(
        {
          schemaId: 'test_engine_structural_ownership',
          schemaVersion: 1,
          exprVersion: 1,
          fields: [
            {
              fieldId: 'f_rows',
              primitive: 'array',
              rowKey: { mode: 'natural', fieldId: 'f_id' },
              fields: [
                { fieldId: 'f_id', primitive: 'string', control: 'text' },
                { fieldId: 'f_note', primitive: 'string', control: 'text' },
              ],
            },
          ],
        },
        { input: { values: {}, overlay: OPEN }, ports: {} },
      );
      const row = { f_id: 'r0', f_note: 'committed' };
      const outcome =
        operation === 'append'
          ? session.append('f_rows', row, 'user')
          : session.insert('f_rows', 0, row, 'user');
      expect(outcome.outcome).toBe('committed');

      row.f_note = 'mutated later';

      expect(session.values()).toEqual({
        f_rows: [{ f_id: 'r0', f_note: 'committed' }],
      });
      expect(session.getField('f_note', 'r0').value).toEqual({
        kind: 'value',
        value: 'committed',
      });
    },
  );

  it('notifies the form channel once per commit and releases it idempotently', () => {
    const session = engine();
    let formNotifications = 0;
    const release = session.subscribeForm(() => {
      formNotifications += 1;
    });
    session.setValue({ fieldId: 'f_qty' }, 2, 'user');
    expect(formNotifications).toBe(1);
    release();
    release();
    session.setValue({ fieldId: 'f_qty' }, 3, 'user');
    expect(formNotifications).toBe(1);
    expect(session.lastPass().ruleEvaluations).toEqual({ r_qty: 1, r_total: 1 });
  });

  it('reports a throwing listener without stopping the rest or rolling back', () => {
    const reported: string[] = [];
    const session = createEngine(COMPILED, {
      input: { values: { f_qty: 1, f_note: 'ok' }, overlay: OPEN },
      ports: {
        onListenerError: (_error, bindingKey) => {
          reported.push(bindingKey);
        },
      },
    });
    const calls: string[] = [];
    session.subscribe('f_qty', undefined, () => {
      throw new Error('listener bug');
    });
    session.subscribe('f_qty', undefined, () => {
      calls.push('second');
    });
    expect(session.setValue({ fieldId: 'f_qty' }, 4, 'user').outcome).toBe('committed');
    expect(reported).toEqual(['f_qty']);
    expect(calls).toEqual(['second']);
    expect(session.values()['f_qty']).toBe(4);
  });

  it('does not swallow a listener failure when no error port is installed', () => {
    const session = engine();
    session.subscribe('f_qty', undefined, () => {
      // A listener that wrote before it threw: the emission aborted, so its write must not be
      // adopted by the next, unrelated host operation.
      session.setValue({ fieldId: 'f_note' }, 'from-listener', 'user');
      throw new Error('listener bug');
    });
    expect(() => session.setValue({ fieldId: 'f_qty' }, 4, 'user')).toThrow('listener bug');
    // The commit is not rolled back; surfacing the host failure must not pretend otherwise.
    expect(session.values()['f_qty']).toBe(4);
    expect(session.values()['f_note']).toBe('ok');
    // A later write stands on its own: the abandoned emission's queued write is gone.
    expect(session.setValue({ fieldId: 'f_note' }, 'later', 'user').outcome).toBe('committed');
    expect(session.values()['f_note']).toBe('later');
  });

  it('abandons writes queued by a hydrate emission whose listener fails', () => {
    const session = engine();
    let failed = false;
    session.subscribe('f_note', undefined, () => {
      if (failed) return;
      failed = true;
      session.setValue({ fieldId: 'f_qty' }, 9, 'user');
      throw new Error('hydrate listener bug');
    });
    expect(() => session.hydrate({ f_qty: 1, f_note: 'stored' })).toThrow('hydrate listener bug');
    expect(session.values()).toMatchObject({ f_qty: 1, f_note: 'stored' });
    expect(session.setValue({ fieldId: 'f_note' }, 'later', 'user').outcome).toBe('committed');
    expect(session.values()).toMatchObject({ f_qty: 1, f_note: 'later' });
  });

  it('bounds a listener that writes on every notification and names what it dropped', () => {
    const session = engine();
    // A listener that writes in response to its own notification would livelock the host. The
    // drain stops once its operation budget is exhausted and states every write it abandoned
    // with `DRAIN_BUDGET_EXCEEDED` rather than losing them or blaming access.
    let written = 3;
    session.subscribe('f_qty', undefined, () => {
      written += 1;
      session.setValue({ fieldId: 'f_qty' }, written, 'user');
    });
    expect(session.setValue({ fieldId: 'f_qty' }, 3, 'user').outcome).toBe('committed');
    const pass = session.lastPass();
    const dropped = pass.dropped;
    expect(dropped.length).toBeGreaterThan(0);
    expect(dropped[0]).toMatchObject({
      outcome: 'refused',
      code: 'DRAIN_BUDGET_EXCEEDED',
      queued: true,
      fieldId: 'f_qty',
    });
    expect(Object.isFrozen(pass)).toBe(true);
    expect(Object.isFrozen(dropped)).toBe(true);
    expect(Object.isFrozen(dropped[0])).toBe(true);
    // The bound is a bound: the form settles before the runaway writes all apply, and the
    // one that was abandoned is stated rather than silently applied.
    expect(session.values()['f_qty']).toBeLessThan(written);
  });

  it('drains a finite multi-link listener cascade longer than eight links to completion', () => {
    const links = 16;
    const chainSchema: CompiledSchema = {
      schemaId: 'test_engine_finite_cascade',
      schemaVersion: 1,
      exprVersion: 1,
      fields: Array.from({ length: links + 1 }, (_, index) => ({
        fieldId: `f_${String(index)}`,
        primitive: 'integer' as const,
        control: 'integer' as const,
      })),
      rules: [],
    };
    const session = createEngine(chainSchema, { input: { values: {}, overlay: OPEN }, ports: {} });
    for (let index = 0; index < links; index += 1) {
      const source = `f_${String(index)}`;
      const target = `f_${String(index + 1)}`;
      session.subscribe(source, undefined, () => {
        const current = session.getField(source).value;
        const next = current.kind === 'value' ? Number(current.value) + 1 : 1;
        session.setValue({ fieldId: target }, next, 'user');
      });
    }

    expect(session.setValue({ fieldId: 'f_0' }, 1, 'user').outcome).toBe('committed');
    expect(session.lastPass().dropped).toEqual([]);
    expect(Object.keys(session.values())).toHaveLength(links + 1);
    expect(session.values()[`f_${String(links)}`]).toBe(links + 1);
  });

  it('refuses hydrate during an emission with EMISSION_IN_PROGRESS and succeeds afterwards', () => {
    const session = engine();
    let duringEmission: ReturnType<typeof session.hydrate> | undefined;
    session.subscribe('f_note', undefined, () => {
      if (duringEmission !== undefined) return;
      duringEmission = session.hydrate({ f_qty: 9, f_note: 'hydrated' });
    });

    expect(session.setValue({ fieldId: 'f_note' }, 'typed', 'user').outcome).toBe('committed');
    expect(duringEmission).toEqual({ outcome: 'refused', code: 'EMISSION_IN_PROGRESS' });
    expect(session.values()).toMatchObject({ f_qty: 1, f_note: 'typed' });

    expect(session.hydrate({ f_qty: 9, f_note: 'hydrated' }).outcome).toBe('committed');
    expect(session.values()).toMatchObject({ f_qty: 9, f_note: 'hydrated' });
  });

  it('returns frozen lastPass and patches views across open, no-op, and write commits', () => {
    const session = engine();
    const opened = session.lastPass();
    expect(Object.isFrozen(opened)).toBe(true);
    expect(Object.isFrozen(opened.patches)).toBe(true);

    const noop = session.setValue({ fieldId: 'f_qty' }, 1, 'user');
    if (noop.outcome !== 'committed') throw new Error('the no-op write was refused');
    const afterNoop = session.lastPass();
    expect(noop.patches).toBe(afterNoop.patches);
    expect(Object.isFrozen(afterNoop)).toBe(true);
    expect(Object.isFrozen(afterNoop.patches)).toBe(true);

    const written = session.setValue({ fieldId: 'f_qty' }, 4, 'user');
    if (written.outcome !== 'committed') throw new Error('the write was refused');
    const afterWrite = session.lastPass();
    expect(written.patches).toBe(afterWrite.patches);
    expect(Object.isFrozen(afterWrite)).toBe(true);
    expect(Object.isFrozen(afterWrite.patches)).toBe(true);
    expect(Object.isFrozen(afterWrite.patches[0])).toBe(true);
    expect(Object.isFrozen(afterWrite.consideredReads)).toBe(true);
    expect(Object.isFrozen(afterWrite.notified)).toBe(true);
  });

  it('freezes the cached absent row binding returned by getFieldOrAbsent', () => {
    const session = createEngine(
      {
        schemaId: 'test_engine_frozen_absent',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_rows',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_key' },
            fields: [
              { fieldId: 'f_key', primitive: 'string', control: 'text' },
              { fieldId: 'f_note', primitive: 'string', control: 'text' },
            ],
          },
        ],
        rules: [],
      },
      { input: { values: { f_rows: [{ f_key: 'a', f_note: 'x' }] }, overlay: OPEN }, ports: {} },
    );

    const absent = session.getFieldOrAbsent('f_note', 'missing');
    expect(absent).toBe(session.getFieldOrAbsent('f_note', 'missing'));
    expect(Object.isFrozen(absent)).toBe(true);
    expect(Object.isFrozen(absent.value)).toBe(true);
    expect(Object.isFrozen(absent.messages)).toBe(true);
  });

  it.each(['user', 'system', 'hydrate', 'sync'] as const)(
    'refuses Engine.move with ACCESS_DENIED for undeclared and non-array fields under %s origin',
    (origin) => {
      const session = engine();
      expect(session.move('f_gone', 0, 1, origin)).toEqual({
        outcome: 'refused',
        code: 'ACCESS_DENIED',
        origin,
        fieldId: 'f_gone',
        operationIndex: 0,
      });
      expect(session.move('f_note', 0, 1, origin)).toEqual({
        outcome: 'refused',
        code: 'ACCESS_DENIED',
        origin,
        fieldId: 'f_note',
        operationIndex: 0,
      });
    },
  );

  it('refuses a session that owns its access from a flattened projection', () => {
    const session = createEngine(COMPILED, {
      input: {
        values: { f_qty: 1, f_note: 'ok' },
        // The other first-class access input: a host that already resolved per reference.
        access: [{ fieldId: 'f_qty', access: 'read_write' }],
        // A value the server withheld is present to the record and unreadable here.
        redacted: [{ fieldId: 'f_note' }],
      },
      ports: {},
      env: {},
    });
    expect(session.getField('f_note').value.kind).toBe('withheld');
    expect(session.exportSubmission()).toEqual({ f_qty: 1, f_total: 2 });
    expect(session.report().rules.some((rule) => rule.ruleId === 'r_qty')).toBe(true);
    // The session cannot stamp a new overlay over an answer it did not resolve, so the
    // operation is refused instead of silently mixing the two access models.
    expect(
      session.setAccess({ accessVersion: 1, defaultAccess: 'read_write', rules: [] }),
    ).toMatchObject({ outcome: 'refused', code: 'INVALID_VALUE' });
  });

  it('marks a gate input stale in the same pass that edits a covered target', () => {
    const gateRule: CompiledRule = {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'field',
      evaluateOn: 'client',
      expr: compare('>=', path('f_qty'), integer(0)),
      gate: {
        hard: false,
        onReadOnlyError: 'defer',
        items: [
          {
            itemId: 'i_qty',
            expr: compare('>=', path('f_qty'), integer(0)),
            messageKey: 'gate.qty',
          },
        ],
      },
    };
    const compiled: CompiledSchema = {
      ...COMPILED,
      rules: [...RULES, gateRule],
      primaryGateId: 'r_gate',
    };
    const session = createEngine(compiled, {
      input: { values: { f_qty: 1, f_note: 'ok' }, overlay: OPEN },
      ports: {},
    });
    const input = { values: session.values(), overlay: OPEN };
    const before = gateInputHash(compiled, input, {}, session.report(), 'r_gate');
    const ruleHash = session.report().rules.find((rule) => rule.ruleId === 'r_gate')?.ruleHash;
    expect(ruleHash).toBeDefined();
    expect(session.setValue({ fieldId: 'f_qty' }, -1, 'user').outcome).toBe('committed');
    expect(session.lastPass().ruleEvaluations).toHaveProperty('r_gate', 1);
    const after = gateInputHash(
      compiled,
      { values: session.values(), overlay: OPEN },
      {},
      session.report(),
      'r_gate',
    );
    expect(after).not.toBe(before);
    const outcome = evaluateGate(compiled, { values: session.values(), overlay: OPEN }, {}, [
      {
        gateId: 'r_gate',
        actor: 'reviewer',
        reasonCode: 'ACCEPTED',
        inputHash: before,
        ruleHash: ruleHash ?? '',
        behaviorHash: session.report().behaviorHash,
      },
    ]);
    expect(outcome.hasGate).toBe(true);
    if (outcome.hasGate !== true) return;
    expect(outcome.overrides.refused).toContainEqual(expect.objectContaining({ reason: 'stale' }));
  });
});

describe('a hydrate round trip restores identity and recomputes writers', () => {
  const ROUND_TRIP: CompiledSchema = {
    schemaId: 'test_hydrate_round_trip',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_double', primitive: 'integer', control: 'integer' },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_double',
        kind: 'compute',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_double',
        evaluateOn: 'client',
        expr: call('*', path('$it.f_qty'), integer(2)),
      },
    ],
  };

  it('restores the manifest and the writer’s values, never persisting them as input', () => {
    let next = 0;
    const idFactory = (): string => {
      next += 1;
      return `id${String(next)}`;
    };
    const session = createEngine(ROUND_TRIP, {
      input: { values: { f_rows: [{ f_qty: 1 }] }, overlay: OPEN },
      ports: { idFactory },
    });
    expect(session.rowManifest()).toEqual({ f_rows: ['id1'] });
    expect(session.getField('f_double', 'id1').value).toEqual({ kind: 'value', value: 2 });
    // The computed cell is the writer's answer, not this session's input.
    expect(session.values()).toEqual({ f_rows: [{ f_qty: 1 }] });

    const outcome = session.hydrate(
      { f_rows: [{ f_qty: 4 }, { f_qty: 5 }] },
      {
        f_rows: ['stored_a', 'stored_b'],
      },
    );
    expect(outcome.outcome).toBe('committed');
    // The manifest the payload carries is the sole authority for the rows it addresses.
    expect(session.rowManifest()).toEqual({ f_rows: ['stored_a', 'stored_b'] });
    const field = session.getFormState().fields.find((entry) => entry.fieldId === 'f_rows');
    expect(field?.addressableRows).toEqual(['stored_a', 'stored_b']);
    expect(session.getField('f_double', 'stored_b').value).toEqual({ kind: 'value', value: 10 });
    // A persisted draft carries the record, not a value a writer produced.
    expect(session.values()).toEqual({ f_rows: [{ f_qty: 4 }, { f_qty: 5 }] });
    // The stateless door agrees with the session about the hydrated record.
    const stateless = createEngine(ROUND_TRIP, {
      input: { values: { f_rows: [{ f_qty: 4 }, { f_qty: 5 }] }, overlay: OPEN },
      identity: { f_rows: ['stored_a', 'stored_b'] },
      ports: { idFactory },
    });
    expect(stateless.getFormState()).toEqual(session.getFormState());
    expect(stateless.report().reportHash).toBe(session.report().reportHash);
  });
});
