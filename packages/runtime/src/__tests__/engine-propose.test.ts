import { describe, expect, it } from 'vitest';
import { createEngine, SessionRefusedError } from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EngineCandidate,
  EngineOperation,
  ExprNode,
  FormState,
  LookupPort,
  ScalarWireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * A proposed change set, `[ENGINE-8.2.1]`.
 *
 * `propose` is the preview a host already knew plus the delta that describes it: it derives the
 * state the operations would commit, states what applying them moves, and assigns nothing. The
 * candidate it returns is the state `commit` installs, so the row key an append minted is the
 * row key that lands and an assigned array's factory is asked once.
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const string = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });

const OPEN: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };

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
    expr: { kind: 'call', op: '*', args: [path('f_qty'), integer(2)] },
  },
  {
    ruleId: 'r_qty',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_qty',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.qty',
    expr: { kind: 'compare', op: '>=', args: [path('f_qty'), integer(0)] },
  },
];

const COMPILED: CompiledSchema = {
  schemaId: 'engine_propose',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
  rules: RULES,
};

function open(values: Readonly<Record<string, unknown>> = { f_qty: 1, f_note: 'ok' }) {
  return createEngine(COMPILED, { input: { values, overlay: OPEN }, ports: {} });
}

/** The row keys one field addresses in a derived state, in committed order. */
function rowKeysOf(form: FormState, fieldId: string): readonly (string | number)[] {
  return form.fields.find((field) => field.fieldId === fieldId)?.addressableRows ?? [];
}

const RAISE_QTY: readonly EngineOperation[] = [
  { kind: 'value', ref: { fieldId: 'f_qty' }, value: 5, origin: 'user' },
];

describe('a proposed change set', () => {
  it('commits nothing: no value, report, form, pass or listener moves', () => {
    const session = open();
    let notified = 0;
    let bindingNotified = 0;
    session.subscribeForm(() => {
      notified += 1;
    });
    session.subscribe('f_qty', undefined, () => {
      bindingNotified += 1;
    });
    const before = session.values();
    const report = session.report();
    const form = session.getFormState();
    const pass = session.lastPass();

    const proposed = session.propose(RAISE_QTY);
    if (proposed.outcome !== 'proposed') throw new Error('the proposal was refused');

    // The candidate is a different state, and committed state is exactly the one it was.
    expect(proposed.candidate.report.reportHash).not.toBe(report.reportHash);
    expect(session.values()).toEqual(before);
    expect(session.report()).toBe(report);
    expect(session.getFormState()).toBe(form);
    expect(session.lastPass()).toBe(pass);
    expect(notified).toBe(0);
    expect(bindingNotified).toBe(0);
    // The basis is unchanged, so the candidate is still committable.
    expect(session.commit(proposed.candidate).outcome).toBe('committed');
    expect(session.values()['f_qty']).toBe(5);
    expect(notified).toBe(1);
    expect(bindingNotified).toBe(1);
  });

  it('states the candidate preview states, plus the delta between them', () => {
    const previewed = open();
    const proposed = open();
    const preview = previewed.preview(RAISE_QTY);
    const proposal = proposed.propose(RAISE_QTY);
    if (preview.outcome !== 'candidate') throw new Error('the preview was refused');
    if (proposal.outcome !== 'proposed') throw new Error('the proposal was refused');

    expect(proposal.candidate.basis).toBe(preview.basis);
    expect(proposal.candidate.form).toEqual(preview.form);
    expect(proposal.candidate.report).toEqual(preview.report);
    expect(proposal.candidate.operations).toEqual(preview.operations);
    // The delta names the two reports, so a host can tell a change that moved the digest from
    // one that did not without sealing either report itself.
    expect(proposal.delta.baseReportHash).toBe(proposed.report().reportHash);
    expect(proposal.delta.candidateReportHash).toBe(proposal.candidate.report.reportHash);
    expect(proposal.delta.baseReportHash).not.toBe(proposal.delta.candidateReportHash);
  });

  it('refuses a candidate whose basis moved after the proposal, writing nothing', () => {
    const session = open();
    const proposed = session.propose(RAISE_QTY);
    if (proposed.outcome !== 'proposed') throw new Error('the proposal was refused');
    session.setValue({ fieldId: 'f_note' }, 'moved-on', 'user');

    expect(session.commit(proposed.candidate)).toMatchObject({
      outcome: 'refused',
      code: 'STALE_BASIS',
    });
    expect(session.values()).toMatchObject({ f_qty: 1, f_note: 'moved-on' });
  });

  it('keeps the derivation basis when an evaluation observer commits reentrantly', () => {
    let session: ReturnType<typeof open> | undefined;
    let reentered = false;
    session = createEngine(COMPILED, {
      input: { values: { f_qty: 1, f_note: 'ok' }, overlay: OPEN },
      ports: {
        observer: {
          onRuleEvaluated: () => {
            if (reentered || session === undefined) return;
            reentered = true;
            session.setValue({ fieldId: 'f_note' }, 'from-observer', 'user');
          },
        },
      },
    });

    const baseReportHash = session.report().reportHash;
    const proposed = session.propose(RAISE_QTY);
    if (proposed.outcome !== 'proposed') throw new Error('the proposal was refused');
    expect(proposed.candidate.basis).toBe(0);
    expect(proposed.delta.baseReportHash).toBe(baseReportHash);
    expect(proposed.delta.baseReportHash).not.toBe(proposed.delta.candidateReportHash);
    // The observer's commit advanced the session while derivation was in flight. The candidate
    // belongs to the basis it read, so it cannot adopt that old view over the intervening write.
    expect(session.commit(proposed.candidate)).toMatchObject({
      outcome: 'refused',
      code: 'STALE_BASIS',
      basis: 0,
    });
    expect(session.values()).toMatchObject({ f_qty: 1, f_note: 'from-observer' });
  });

  it('refuses the whole batch when one operation is refused', () => {
    const session = open();
    const before = session.values();
    const proposed = session.propose([
      { kind: 'value', ref: { fieldId: 'f_note' }, value: 'fine', origin: 'user' },
      { kind: 'value', ref: { fieldId: 'f_qty' }, value: 'not-an-integer', origin: 'user' },
    ]);

    // The refusal names the operation's place in the batch, not a row position an operation may
    // also carry, so a host can point at the write that stopped the set.
    expect(proposed).toMatchObject({
      outcome: 'refused',
      code: 'INVALID_VALUE',
      operationIndex: 1,
    });
    expect(session.values()).toEqual(before);
  });

  it('names the refused operation of a batch on the apply door too', () => {
    const session = open();
    const before = session.values();
    const outcome = session.batch([
      { kind: 'value', ref: { fieldId: 'f_note' }, value: 'fine', origin: 'user' },
      { kind: 'value', ref: { fieldId: 'f_qty' }, value: 'not-an-integer', origin: 'user' },
    ]);

    expect(outcome).toMatchObject({
      outcome: 'refused',
      code: 'INVALID_VALUE',
      operationIndex: 1,
    });
    expect(session.values()).toEqual(before);
  });

  it('states the same refused operation index at the preview and propose doors', () => {
    const operations: readonly EngineOperation[] = [
      { kind: 'value', ref: { fieldId: 'f_note' }, value: 'fine', origin: 'user' },
      { kind: 'value', ref: { fieldId: 'f_qty' }, value: 'not-an-integer', origin: 'user' },
    ];
    const session = open();
    expect(session.preview(operations)).toMatchObject({
      outcome: 'refused',
      code: 'INVALID_VALUE',
      operationIndex: 1,
    });
    expect(session.propose(operations)).toMatchObject({
      outcome: 'refused',
      code: 'INVALID_VALUE',
      operationIndex: 1,
    });
  });

  it('refuses a structural operation on a binding that is not a declared array, carrying its origin', () => {
    const session = open();
    // `f_note` is declared, but it holds one value rather than rows. The refusal is a caller's
    // `ACCESS_DENIED` naming the operation it judged, not a programmer error.
    expect(session.append('f_note', 'value', 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_note',
      origin: 'user',
      operationIndex: 0,
    });
  });

  it('refuses a candidate the access answer withdrew a target write from, writing nothing', () => {
    const session = open();
    const proposed = session.propose([
      { kind: 'value', ref: { fieldId: 'f_note' }, value: 'staged', origin: 'user' },
    ]);
    if (proposed.outcome !== 'proposed') throw new Error('the proposal was refused');
    // The overlay is the session's own commit, so it advances the basis the candidate named and
    // the candidate can no longer be accepted. The refusal is whole: no part of it lands.
    session.setAccess({
      accessVersion: 2,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_note', access: 'read_only' }],
    });

    expect(session.commit(proposed.candidate)).toMatchObject({
      outcome: 'refused',
      code: 'STALE_BASIS',
    });
    expect(session.values()).toMatchObject({ f_qty: 1, f_note: 'ok' });
    expect(session.getField('f_note').access).toBe('read_only');
  });

  it('refuses a batch whose own access change withdraws one target write', () => {
    const session = open();
    const before = session.values();
    const proposed = session.propose([
      {
        kind: 'access',
        overlay: {
          accessVersion: 2,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_note', access: 'read_only' }],
        },
      },
      { kind: 'value', ref: { fieldId: 'f_note' }, value: 'staged', origin: 'user' },
    ]);

    expect(proposed).toMatchObject({ outcome: 'refused', code: 'ACCESS_DENIED' });
    expect(session.values()).toEqual(before);
    expect(session.report().accessVersion).toBe(1);
  });

  it('refuses a removeRow naming a row the array does not hold', () => {
    const session = createEngine(
      {
        schemaId: 'engine_propose_rows',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_rows',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_key' },
            fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }],
          },
        ],
        rules: [],
      },
      { input: { values: { f_rows: [{ f_key: 'a' }] }, overlay: OPEN }, ports: {} },
    );

    expect(
      session.propose([{ kind: 'removeRow', fieldId: 'f_rows', rowKey: 'gone', origin: 'user' }]),
    ).toMatchObject({ outcome: 'refused', code: 'ROW_KEY_NOT_FOUND', rowKey: 'gone' });
    expect(session.values()).toEqual({ f_rows: [{ f_key: 'a' }] });
  });

  it('reports a blocker the change set trips, and applies nothing', () => {
    const session = createEngine(
      {
        schemaId: 'engine_propose_suggestion',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_slot',
            primitive: 'string',
            control: 'select',
            options: [
              { code: 's1', labelKey: 'm.s1' },
              { code: 's2', labelKey: 'm.s2' },
            ],
          },
          {
            fieldId: 'f_ram',
            primitive: 'string',
            control: 'select',
            options: [
              { code: 'r64', labelKey: 'm.r64' },
              { code: 'r128', labelKey: 'm.r128' },
            ],
          },
        ],
        rules: [
          {
            ruleId: 'r_slot',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_slot',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm.slot',
            expr: { kind: 'compare', op: '==', args: [path('f_slot'), string('s1')] },
            suggests: [
              {
                labelKey: 'm.alt.slot',
                operations: [
                  { kind: 'value', ref: { fieldId: 'f_slot' }, value: string('s1') },
                  { kind: 'value', ref: { fieldId: 'f_ram' }, value: string('r128') },
                ],
              },
            ],
          },
          {
            ruleId: 'r_ram_limit',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_ram',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm.ram',
            expr: { kind: 'compare', op: '==', args: [path('f_ram'), string('r64')] },
          },
        ],
      },
      { input: { values: { f_slot: 's2', f_ram: 'r64' }, overlay: OPEN }, ports: {} },
    );

    // The alternative the failing rule offers, applied as the operations a host would batch.
    const alternative: readonly EngineOperation[] = [
      { kind: 'value', ref: { fieldId: 'f_slot' }, value: 's1', origin: 'user' },
      { kind: 'value', ref: { fieldId: 'f_ram' }, value: 'r128', origin: 'user' },
    ];
    const proposed = session.propose(alternative);
    if (proposed.outcome !== 'proposed') throw new Error('the proposal was refused');

    // The alternative clears the rule it belongs to and trips another one. The new blocker is
    // reported rather than hidden, and the engine applied neither write: the host decides.
    expect(proposed.delta.clearedBlockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_slot',
        fieldId: 'f_slot',
        messageKey: 'm.slot',
        // The cleared blocker is the base blocker whole, alternative payload included.
        suggestions: [
          {
            labelKey: 'm.alt.slot',
            operations: [
              { kind: 'value', ref: { fieldId: 'f_slot' }, value: 's1' },
              { kind: 'value', ref: { fieldId: 'f_ram' }, value: 'r128' },
            ],
          },
        ],
      },
    ]);
    expect(proposed.delta.addedBlockers).toEqual([
      { kind: 'rule', ruleId: 'r_ram_limit', fieldId: 'f_ram', messageKey: 'm.ram' },
    ]);
    expect(session.values()).toMatchObject({ f_slot: 's2', f_ram: 'r64' });
    expect(session.getFormState().verdict).toBe('BLOCKED');
    expect(session.getFormState().blockers).toHaveLength(1);
  });

  it('keeps two alternatives that set one field differently apart, and merges neither', () => {
    const session = open();
    const first = session.propose([
      { kind: 'value', ref: { fieldId: 'f_note' }, value: 'one', origin: 'user' },
    ]);
    const second = session.propose([
      { kind: 'value', ref: { fieldId: 'f_note' }, value: 'two', origin: 'user' },
    ]);
    if (first.outcome !== 'proposed' || second.outcome !== 'proposed') {
      throw new Error('a proposal was refused');
    }

    // Each candidate is its own single write: the engine holds no pool of alternatives to merge.
    expect(first.candidate.operations).toHaveLength(1);
    expect(second.candidate.operations).toHaveLength(1);
    expect(first.delta.overwrittenValues).toEqual([{ fieldId: 'f_note' }]);
    expect(second.delta.overwrittenValues).toEqual([{ fieldId: 'f_note' }]);
    expect(session.values()['f_note']).toBe('ok');

    expect(session.commit(first.candidate).outcome).toBe('committed');
    expect(session.values()['f_note']).toBe('one');
    // The second alternative was derived from the basis the first commit replaced.
    expect(session.commit(second.candidate)).toMatchObject({
      outcome: 'refused',
      code: 'STALE_BASIS',
    });
    expect(session.values()['f_note']).toBe('one');
  });
});

describe('a proposed structural change', () => {
  const RANK: CompiledSchema = {
    schemaId: 'engine_propose_assigned',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rank',
        primitive: 'array',
        control: 'rank',
        items: { primitive: 'string' },
        rowKey: { mode: 'assigned' },
      },
    ],
    rules: [],
  };

  it('refuses to open an assigned array without a factory, so no proposal exists', () => {
    let refusal: unknown;
    try {
      createEngine(RANK, { input: { values: { f_rank: ['a'] }, overlay: OPEN }, ports: {} });
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(SessionRefusedError);
    expect((refusal as SessionRefusedError).refusal).toMatchObject({
      outcome: 'refused',
      code: 'ID_FACTORY_REQUIRED',
      fieldId: 'f_rank',
    });
  });

  it('installs the row key a previewed append minted, asking the factory once', () => {
    let minted = 0;
    const session = createEngine(RANK, {
      input: { values: { f_rank: ['a'] }, overlay: OPEN },
      ports: {
        idFactory: () => {
          minted += 1;
          return `id${String(minted)}`;
        },
      },
    });
    // Opening mints one id per committed row.
    expect(minted).toBe(1);
    const committedManifest = session.rowManifest();
    const committedWrites = session.sessionWrites();

    const proposed = session.propose([
      { kind: 'append', fieldId: 'f_rank', value: 'b', origin: 'user' },
    ]);
    if (proposed.outcome !== 'proposed') throw new Error('the proposal was refused');
    expect(minted).toBe(2);
    const candidateRows = rowKeysOf(proposed.candidate.form, 'f_rank');
    expect(candidateRows).toHaveLength(2);
    expect(proposed.delta.structuralChanges).toEqual([
      { kind: 'append', fieldId: 'f_rank', rowKey: candidateRows[1] },
    ]);
    // A proposal writes nothing, including the identity and write-only unlock bookkeeping.
    expect(session.values()).toEqual({ f_rank: ['a'] });
    expect(session.rowManifest()).toEqual(committedManifest);
    expect(session.sessionWrites()).toEqual(committedWrites);

    expect(session.commit(proposed.candidate).outcome).toBe('committed');
    // One factory call for the preview and its commit together: the commit adopted what the
    // candidate derived rather than minting a second row identity.
    expect(minted).toBe(2);
    expect(rowKeysOf(session.getFormState(), 'f_rank')).toEqual(candidateRows);
    expect(session.values()).toEqual({ f_rank: ['a', 'b'] });
    // The committed state is the state the candidate showed, digest included.
    expect(session.getFormState()).toBe(proposed.candidate.form);
    expect(session.report()).toEqual(proposed.candidate.report);

    // An append committed without a proposal mints its own id in the usual way.
    expect(session.append('f_rank', 'c', 'user').outcome).toBe('committed');
    expect(minted).toBe(3);
  });

  it('installs the row key a preview append minted, asking the factory once', () => {
    let minted = 0;
    const session = createEngine(RANK, {
      input: { values: { f_rank: ['a'] }, overlay: OPEN },
      ports: {
        idFactory: () => {
          minted += 1;
          return `id${String(minted)}`;
        },
      },
    });
    const preview = session.preview([
      { kind: 'append', fieldId: 'f_rank', value: 'b', origin: 'user' },
    ]);
    if (preview.outcome !== 'candidate') throw new Error('the preview was refused');
    const candidateRows = rowKeysOf(preview.form, 'f_rank');

    expect(session.commit(preview).outcome).toBe('committed');
    expect(minted).toBe(2);
    expect(rowKeysOf(session.getFormState(), 'f_rank')).toEqual(candidateRows);
    expect(session.getFormState()).toBe(preview.form);
    expect(session.report()).toEqual(preview.report);
    expect(session.values()).toEqual({ f_rank: ['a', 'b'] });
  });

  it('commits the candidate a listener proposed while the pass was emitting', () => {
    let minted = 0;
    const session = createEngine(RANK, {
      input: { values: { f_rank: [] }, overlay: OPEN },
      ports: {
        idFactory: () => {
          minted += 1;
          return `id${String(minted)}`;
        },
      },
    });
    let proposedRows: readonly (string | number)[] = [];
    let queued: string | undefined;
    session.subscribe('f_rank', undefined, () => {
      if (queued !== undefined) return;
      const proposed = session.propose([
        { kind: 'append', fieldId: 'f_rank', value: 'b', origin: 'user' },
      ]);
      if (proposed.outcome !== 'proposed') throw new Error('the proposal was refused');
      proposedRows = rowKeysOf(proposed.candidate.form, 'f_rank');
      queued = String(session.commit(proposed.candidate).outcome);
    });

    expect(session.append('f_rank', 'a', 'user').outcome).toBe('committed');
    expect(queued).toBe('queued');
    // The drain installed the candidate the listener was handed, with its row keys intact and
    // no second factory call.
    expect(minted).toBe(2);
    expect(rowKeysOf(session.getFormState(), 'f_rank')).toEqual(proposedRows);
    expect(session.values()).toEqual({ f_rank: ['a', 'b'] });
  });

  it('refuses a queued candidate an earlier queued write made stale, writing nothing of it', () => {
    let next = 0;
    const session = createEngine(RANK, {
      input: { values: { f_rank: [] }, overlay: OPEN },
      ports: {
        idFactory: () => {
          next += 1;
          return `id${String(next)}`;
        },
      },
    });
    let entered = false;
    let proposedBasis = -1;
    session.subscribe('f_rank', undefined, () => {
      if (entered) return;
      entered = true;
      const proposed = session.propose([
        { kind: 'append', fieldId: 'f_rank', value: 'b', origin: 'user' },
      ]);
      if (proposed.outcome !== 'proposed') throw new Error('the proposal was refused');
      proposedBasis = proposed.candidate.basis;
      // The candidate is committed after another queued write has moved the basis, so the state
      // it displayed can no longer be installed and the session says so instead.
      session.append('f_rank', 'a', 'user');
      session.commit(proposed.candidate);
    });

    expect(session.insert('f_rank', 0, 'z', 'user').outcome).toBe('committed');
    // The earlier queued write lands, the stale candidate writes nothing, and the refusal is
    // readable from the pass rather than silently replacing the row keys the host was shown.
    expect(session.values()).toEqual({ f_rank: ['z', 'a'] });
    expect(session.lastPass().dropped).toContainEqual(
      expect.objectContaining({ code: 'STALE_BASIS', queued: true, basis: proposedBasis }),
    );
  });

  it('checks the basis of a queued candidate this session did not derive', () => {
    const session = open();
    let entered = false;
    let proposedBasis = -1;
    session.subscribe('f_qty', undefined, () => {
      if (entered) return;
      entered = true;
      const proposed = session.propose(RAISE_QTY);
      if (proposed.outcome !== 'proposed') throw new Error('the proposal was refused');
      proposedBasis = proposed.candidate.basis;
      // A candidate copied across a host boundary has no entry in the session's WeakMap, but the
      // public commit contract still judges its basis when the drain reaches it.
      const carried = { ...proposed.candidate };
      session.setValue({ fieldId: 'f_note' }, 'queued-first', 'user');
      session.commit(carried);
    });

    expect(session.setValue({ fieldId: 'f_qty' }, 3, 'user').outcome).toBe('committed');
    expect(session.values()).toMatchObject({ f_qty: 3, f_note: 'queued-first' });
    expect(session.lastPass().dropped).toContainEqual(
      expect.objectContaining({ code: 'STALE_BASIS', queued: true, basis: proposedBasis }),
    );
  });

  it('commits a deep-cloned by-value candidate with the exact displayed row keys and one factory call', () => {
    let minted = 0;
    const session = createEngine(RANK, {
      input: { values: { f_rank: ['a'] }, overlay: OPEN },
      ports: {
        idFactory: () => {
          minted += 1;
          return `id${String(minted)}`;
        },
      },
    });
    const proposed = session.propose([
      { kind: 'append', fieldId: 'f_rank', value: 'b', origin: 'user' },
    ]);
    if (proposed.outcome !== 'proposed') throw new Error('the proposal was refused');
    const displayed = rowKeysOf(proposed.candidate.form, 'f_rank');
    const cloned = structuredClone({
      outcome: proposed.candidate.outcome,
      basis: proposed.candidate.basis,
      form: proposed.candidate.form,
      report: proposed.candidate.report,
      operations: proposed.candidate.operations,
    });
    const carried: EngineCandidate = { ...cloned, session };

    expect(session.commit(carried).outcome).toBe('committed');
    expect(minted).toBe(2);
    expect(rowKeysOf(session.getFormState(), 'f_rank')).toEqual(displayed);
    expect(session.values()).toEqual({ f_rank: ['a', 'b'] });
  });

  it('matches the displayed proposal when two identical appends were proposed on the same basis', () => {
    let minted = 0;
    const session = createEngine(RANK, {
      input: { values: { f_rank: ['a'] }, overlay: OPEN },
      ports: {
        idFactory: () => {
          minted += 1;
          return `id${String(minted)}`;
        },
      },
    });
    const first = session.propose([
      { kind: 'append', fieldId: 'f_rank', value: 'b', origin: 'user' },
    ]);
    const second = session.propose([
      { kind: 'append', fieldId: 'f_rank', value: 'b', origin: 'user' },
    ]);
    if (first.outcome !== 'proposed' || second.outcome !== 'proposed') {
      throw new Error('a proposal was refused');
    }
    const firstKeys = rowKeysOf(first.candidate.form, 'f_rank');
    const secondKeys = rowKeysOf(second.candidate.form, 'f_rank');
    expect(firstKeys).not.toEqual(secondKeys);

    const carriedFirst: EngineCandidate = { ...first.candidate };
    expect(session.commit(carriedFirst).outcome).toBe('committed');
    expect(minted).toBe(3);
    expect(rowKeysOf(session.getFormState(), 'f_rank')).toEqual(firstKeys);
    expect(session.commit({ ...second.candidate })).toMatchObject({
      outcome: 'refused',
      code: 'STALE_BASIS',
      basis: 0,
    });
  });

  it('refuses an unknown candidate with STALE_BASIS rather than re-deriving its operations', () => {
    let minted = 0;
    const session = createEngine(RANK, {
      input: { values: { f_rank: ['a'] }, overlay: OPEN },
      ports: {
        idFactory: () => {
          minted += 1;
          return `id${String(minted)}`;
        },
      },
    });
    const fabricated: EngineCandidate = {
      outcome: 'candidate',
      session,
      basis: 0,
      form: session.getFormState(),
      report: session.report(),
      operations: [{ kind: 'append', fieldId: 'f_rank', value: 'b', origin: 'user' }],
    };

    expect(session.commit(fabricated)).toEqual({
      outcome: 'refused',
      code: 'STALE_BASIS',
      basis: 0,
    });
    expect(minted).toBe(1);
    expect(session.values()).toEqual({ f_rank: ['a'] });
  });

  it('refuses an unknown candidate even when committed during an emission', () => {
    let minted = 0;
    const session = createEngine(RANK, {
      input: { values: { f_rank: ['a'] }, overlay: OPEN },
      ports: {
        idFactory: () => {
          minted += 1;
          return `id${String(minted)}`;
        },
      },
    });
    let nestedOutcome: ReturnType<typeof session.commit> | undefined;
    session.subscribe('f_rank', undefined, () => {
      if (nestedOutcome !== undefined) return;
      const fabricated: EngineCandidate = {
        outcome: 'candidate',
        session,
        basis: 1,
        form: session.getFormState(),
        report: session.report(),
        operations: [{ kind: 'append', fieldId: 'f_rank', value: 'c', origin: 'user' }],
      };
      nestedOutcome = session.commit(fabricated);
    });

    expect(session.append('f_rank', 'b', 'user').outcome).toBe('committed');
    expect(nestedOutcome).toEqual({ outcome: 'refused', code: 'STALE_BASIS', basis: 1 });
    expect(minted).toBe(2);
    expect(session.values()).toEqual({ f_rank: ['a', 'b'] });
  });

  it('matches env.lookup identity on by-value candidate commits and refuses a swapped port', () => {
    const neverCalled = (): never => {
      throw new Error('the preview resolves no table');
    };
    const lookupA: LookupPort = {
      contains: neverCalled,
      resolve: neverCalled,
      decide: neverCalled,
      decideKeys: neverCalled,
    };
    const lookupB: LookupPort = {
      contains: neverCalled,
      resolve: neverCalled,
      decide: neverCalled,
      decideKeys: neverCalled,
    };
    const session = open();
    const preview = session.preview([
      { kind: 'env', env: { recordDate: '2026-01-01', lookup: lookupA } },
    ]);
    if (preview.outcome !== 'candidate') throw new Error('the preview was refused');

    const swapped: EngineCandidate = {
      ...preview,
      operations: [{ kind: 'env', env: { recordDate: '2026-01-01', lookup: lookupB } }],
    };
    expect(session.commit(swapped)).toEqual({
      outcome: 'refused',
      code: 'STALE_BASIS',
      basis: 0,
    });

    expect(session.commit({ ...preview }).outcome).toBe('committed');
  });

  it('commits a queued by-value candidate with its displayed row keys when the basis holds', () => {
    let minted = 0;
    const session = createEngine(RANK, {
      input: { values: { f_rank: [] }, overlay: OPEN },
      ports: {
        idFactory: () => {
          minted += 1;
          return `id${String(minted)}`;
        },
      },
    });
    let displayed: readonly (string | number)[] = [];
    let queuedOutcome: string | undefined;
    session.subscribe('f_rank', undefined, () => {
      if (queuedOutcome !== undefined) return;
      const proposed = session.propose([
        { kind: 'append', fieldId: 'f_rank', value: 'b', origin: 'user' },
      ]);
      if (proposed.outcome !== 'proposed') throw new Error('the proposal was refused');
      displayed = rowKeysOf(proposed.candidate.form, 'f_rank');
      queuedOutcome = session.commit({ ...proposed.candidate }).outcome;
    });

    expect(session.append('f_rank', 'a', 'user').outcome).toBe('committed');
    expect(queuedOutcome).toBe('queued');
    expect(minted).toBe(2);
    expect(rowKeysOf(session.getFormState(), 'f_rank')).toEqual(displayed);
    expect(session.values()).toEqual({ f_rank: ['a', 'b'] });
  });

  it('bounds by-value candidate retention across hundreds of previews while preserving recent assigned row keys (C-14)', () => {
    let minted = 0;
    const session = createEngine(RANK, {
      input: { values: { f_rank: ['a'] }, overlay: OPEN },
      ports: {
        idFactory: () => {
          minted += 1;
          return `id${String(minted)}`;
        },
      },
    });
    const first = session.preview([
      { kind: 'append', fieldId: 'f_rank', value: 'row-0', origin: 'user' },
    ]);
    if (first.outcome !== 'candidate') throw new Error('the first preview was refused');

    // Issue hundreds of distinct previews on the same basis without advancing it.
    let latest: EngineCandidate = first;
    for (let index = 1; index <= 250; index += 1) {
      const next = session.preview([
        { kind: 'append', fieldId: 'f_rank', value: `row-${String(index)}`, origin: 'user' },
      ]);
      if (next.outcome !== 'candidate') throw new Error('a preview was refused');
      latest = next;
    }

    // The oldest candidate fell out of the bounded by-value retention window, so a by-value copy
    // is refused rather than growing memory without bound or silently re-deriving.
    expect(session.commit({ ...first })).toEqual({
      outcome: 'refused',
      code: 'STALE_BASIS',
      basis: 0,
    });

    // A recent by-value candidate still commits with its exact displayed row keys and zero new
    // `idFactory` invocations.
    const mintedBeforeCommit = minted;
    const displayedKeys = rowKeysOf(latest.form, 'f_rank');
    expect(session.commit({ ...latest }).outcome).toBe('committed');
    expect(minted).toBe(mintedBeforeCommit);
    expect(rowKeysOf(session.getFormState(), 'f_rank')).toEqual(displayedKeys);
    expect(session.values()).toEqual({ f_rank: ['a', 'row-250'] });
  });

  it('keeps live candidate identity commits working even after by-value eviction', () => {
    let minted = 0;
    const session = createEngine(RANK, {
      input: { values: { f_rank: ['a'] }, overlay: OPEN },
      ports: {
        idFactory: () => {
          minted += 1;
          return `id${String(minted)}`;
        },
      },
    });
    const first = session.preview([
      { kind: 'append', fieldId: 'f_rank', value: 'first', origin: 'user' },
    ]);
    if (first.outcome !== 'candidate') throw new Error('the first preview was refused');
    const firstKeys = rowKeysOf(first.form, 'f_rank');

    for (let index = 0; index < 40; index += 1) {
      const next = session.preview([
        { kind: 'append', fieldId: 'f_rank', value: `other-${String(index)}`, origin: 'user' },
      ]);
      if (next.outcome !== 'candidate') throw new Error('a preview was refused');
    }

    const mintedBeforeCommit = minted;
    // The identity WeakMap fast path still resolves a live candidate reference.
    expect(session.commit(first).outcome).toBe('committed');
    expect(minted).toBe(mintedBeforeCommit);
    expect(rowKeysOf(session.getFormState(), 'f_rank')).toEqual(firstKeys);
    expect(session.values()).toEqual({ f_rank: ['a', 'first'] });
  });

  it('retains distinct by-value candidates on the same basis when a stateful LookupPort changes computed results', () => {
    let rate = 100;
    const tableSha256 = 'a'.repeat(64);
    const table = { tableId: 't_rate', tableVersion: 1, tableSha256 } as const;
    const lookup: LookupPort = {
      contains: (_tableId, value) => ({ outcome: 'MEMBER', table, key: [value] }),
      resolve: (_tableId, keys) => ({
        outcome: 'HIT',
        table,
        key: keys,
        hitPolicy: 'UNIQUE',
        rows: [{ rowId: 'r_rate', key: keys, output: { f_price: rate } }],
      }),
      decide: () => ({ outcome: 'STALE', reason: 'missing_table', tableId: 't_rate' }),
      decideKeys: () => ({ outcome: 'STALE', reason: 'missing_table', tableId: 't_rate' }),
    };
    const lookupSchema: CompiledSchema = {
      schemaId: 'engine_propose_stateful_lookup',
      schemaVersion: 1,
      exprVersion: 1,
      datasets: [{ tableId: 't_rate', tableVersion: 1, sha256: tableSha256 }],
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_price', primitive: 'integer', control: 'integer' },
      ],
      rules: [
        {
          ruleId: 'r_price',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_price',
          evaluateOn: 'client',
          expr: {
            kind: 'call',
            op: 'member',
            args: [
              {
                kind: 'call',
                op: 'lookup',
                args: [path('t_rate'), { kind: 'list', items: [path('f_code')] }],
              },
              string('f_price'),
            ],
          },
        },
      ],
    };
    const session = createEngine(lookupSchema, {
      input: { values: { f_code: 'init' }, overlay: OPEN },
      env: { lookup },
      ports: {},
    });
    const ops: readonly EngineOperation[] = [
      { kind: 'value', ref: { fieldId: 'f_code' }, value: 'sku-1', origin: 'user' },
    ];

    rate = 100;
    const first = session.preview(ops);
    if (first.outcome !== 'candidate') throw new Error('the first preview was refused');
    expect(first.form.fields.find((field) => field.fieldId === 'f_price')?.value).toEqual({
      kind: 'value',
      value: 100,
    });

    rate = 200;
    const second = session.preview(ops);
    if (second.outcome !== 'candidate') throw new Error('the second preview was refused');
    expect(second.form.fields.find((field) => field.fieldId === 'f_price')?.value).toEqual({
      kind: 'value',
      value: 200,
    });

    // Committing a by-value copy of the second preview must install 200 rather than colliding on
    // `(opKey, manifestKey)` and refusing `STALE_BASIS`.
    expect(session.commit({ ...second }).outcome).toBe('committed');
    expect(session.getField('f_price').value).toEqual({ kind: 'value', value: 200 });
  });

  it('refuses malformed env.capabilities cleanly at setEnv, preview, and propose without throwing', () => {
    const session = open();
    const envWithCapabilities = (capabilities: unknown): Record<string, unknown> => {
      const env: Record<string, unknown> = {};
      Object.defineProperty(env, 'capabilities', {
        value: capabilities,
        enumerable: true,
        configurable: true,
      });
      return env;
    };
    const sparse: unknown[] = [];
    sparse[1] = 'offline';
    const invalidCases: readonly unknown[] = [
      [123],
      [() => undefined],
      [Symbol('cap')],
      sparse,
      'offline',
    ];

    for (const capabilities of invalidCases) {
      const malformedEnv = envWithCapabilities(capabilities);
      const envOp: EngineOperation = { kind: 'env', env: malformedEnv };
      expect(session.setEnv(malformedEnv)).toMatchObject({
        outcome: 'refused',
        code: 'INVALID_VALUE',
      });
      expect(session.preview([envOp])).toMatchObject({
        outcome: 'refused',
        code: 'INVALID_VALUE',
        operationIndex: 0,
      });
      expect(session.propose([envOp])).toMatchObject({
        outcome: 'refused',
        code: 'INVALID_VALUE',
        operationIndex: 0,
      });
    }
  });

  it('re-evaluates when setEnv replaces a class-based LookupPort carrying private state', () => {
    const tableSha256 = 'b'.repeat(64);
    const table = { tableId: 't_rate', tableVersion: 1, tableSha256 } as const;
    class PrivateLookupPort implements LookupPort {
      #rate: number;

      constructor(rate: number) {
        this.#rate = rate;
      }

      contains(_tableId: string, value: ScalarWireValue) {
        return { outcome: 'MEMBER' as const, table, key: [value] };
      }

      resolve(_tableId: string, keys: readonly ScalarWireValue[]) {
        return {
          outcome: 'HIT' as const,
          table,
          key: keys,
          hitPolicy: 'UNIQUE' as const,
          rows: [{ rowId: 'r_rate', key: keys, output: { f_price: this.#rate } }],
        };
      }

      decide() {
        return { outcome: 'STALE' as const, reason: 'missing_table' as const, tableId: 't_rate' };
      }

      decideKeys() {
        return { outcome: 'STALE' as const, reason: 'missing_table' as const, tableId: 't_rate' };
      }
    }

    const lookupSchema: CompiledSchema = {
      schemaId: 'engine_class_lookup_port',
      schemaVersion: 1,
      exprVersion: 1,
      datasets: [{ tableId: 't_rate', tableVersion: 1, sha256: tableSha256 }],
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_price', primitive: 'integer', control: 'integer' },
      ],
      rules: [
        {
          ruleId: 'r_price',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_price',
          evaluateOn: 'client',
          expr: {
            kind: 'call',
            op: 'member',
            args: [
              {
                kind: 'call',
                op: 'lookup',
                args: [path('t_rate'), { kind: 'list', items: [path('f_code')] }],
              },
              string('f_price'),
            ],
          },
        },
      ],
    };

    const portA = new PrivateLookupPort(100);
    const portB = new PrivateLookupPort(250);
    expect(Object.keys(portA)).toEqual([]);
    expect(Object.keys(portB)).toEqual([]);

    const session = createEngine(lookupSchema, {
      input: { values: { f_code: 'sku-1' }, overlay: OPEN },
      env: { lookup: portA },
      ports: {},
    });
    expect(session.getField('f_price').value).toEqual({ kind: 'value', value: 100 });

    expect(session.setEnv({ lookup: portB }).outcome).toBe('committed');
    expect(session.getField('f_price').value).toEqual({ kind: 'value', value: 250 });

    // Re-applying the exact same port instance remains a no-op.
    expect(session.setEnv({ lookup: portB })).toEqual({ outcome: 'committed', patches: [] });
    expect(session.lastPass().ruleEvaluations).toEqual({});
  });

  it('refuses malformed tier, recordDate, accessVersion, and lookup in env and guards TOCTOU getters', () => {
    const session = open();
    const envWith = (key: string, value: unknown): Record<string, unknown> => {
      const env: Record<string, unknown> = {};
      Object.defineProperty(env, key, { value, enumerable: true, configurable: true });
      return env;
    };

    const malformedEnvs: readonly {
      readonly label: string;
      readonly env: Record<string, unknown>;
    }[] = [
      { label: 'numeric tier', env: envWith('tier', 123) },
      { label: 'numeric recordDate', env: envWith('recordDate', 123) },
      { label: 'invalid calendar recordDate', env: envWith('recordDate', '2026-02-30') },
      { label: 'fractional accessVersion', env: envWith('accessVersion', 1.5) },
      { label: 'negative accessVersion', env: envWith('accessVersion', -1) },
      { label: 'numeric lookup', env: envWith('lookup', 123) },
      { label: 'incomplete lookup object', env: envWith('lookup', {}) },
    ];

    for (const { env } of malformedEnvs) {
      const envOp: EngineOperation = { kind: 'env', env };
      expect(session.setEnv(env)).toMatchObject({ outcome: 'refused', code: 'INVALID_VALUE' });
      expect(session.preview([envOp])).toMatchObject({
        outcome: 'refused',
        code: 'INVALID_VALUE',
        operationIndex: 0,
      });
      expect(session.propose([envOp])).toMatchObject({
        outcome: 'refused',
        code: 'INVALID_VALUE',
        operationIndex: 0,
      });
    }

    // A TOCTOU getter on `env.capabilities` that turns malformed on a second read must only be
    // read once during staging and never re-read by `candidateOf` outside `try/catch`.
    const makeToctouEnv = () => {
      let reads = 0;
      const env: Record<string, unknown> = {};
      Object.defineProperty(env, 'capabilities', {
        enumerable: true,
        configurable: true,
        get() {
          reads += 1;
          return reads === 1 ? ['offline'] : [123];
        },
      });
      return { env, reads: () => reads };
    };

    const previewTarget = makeToctouEnv();
    const preview = session.preview([{ kind: 'env', env: previewTarget.env }]);
    expect(preview.outcome).toBe('candidate');
    expect(previewTarget.reads()).toBe(1);
    if (preview.outcome === 'candidate') {
      expect(preview.operations).toEqual([{ kind: 'env', env: { capabilities: ['offline'] } }]);
    }

    const proposeTarget = makeToctouEnv();
    const proposal = session.propose([{ kind: 'env', env: proposeTarget.env }]);
    expect(proposal.outcome).toBe('proposed');
    expect(proposeTarget.reads()).toBe(1);
    if (proposal.outcome === 'proposed') {
      expect(proposal.candidate.operations).toEqual([
        { kind: 'env', env: { capabilities: ['offline'] } },
      ]);
    }
  });

  it('disambiguates or refuses ambiguous by-value commits for hidden assigned-array proposals', () => {
    const HIDDEN_OVERLAY: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_rank', access: 'hidden' }],
    };

    // Case 1: No rule references the hidden array, so both proposals have identical visible `form`
    // and identical `report` while holding distinct minted manifests. A by-value copy carries no
    // distinguishing identity and must be refused with `STALE_BASIS` rather than committing the
    // wrong minted row key.
    let mintedNoRules = 0;
    const sessionNoRules = createEngine(RANK, {
      input: { values: { f_rank: ['a'] }, overlay: HIDDEN_OVERLAY },
      ports: {
        idFactory: () => {
          mintedNoRules += 1;
          return `h${String(mintedNoRules)}`;
        },
      },
    });
    const appendSystem: readonly EngineOperation[] = [
      { kind: 'append', fieldId: 'f_rank', value: 'b', origin: 'system' },
    ];
    const firstHidden = sessionNoRules.propose(appendSystem);
    const secondHidden = sessionNoRules.propose(appendSystem);
    if (firstHidden.outcome !== 'proposed' || secondHidden.outcome !== 'proposed') {
      throw new Error('a hidden-array proposal was refused');
    }
    expect(firstHidden.candidate.form).toEqual(secondHidden.candidate.form);
    expect(firstHidden.candidate.report).toEqual(secondHidden.candidate.report);

    expect(sessionNoRules.commit({ ...secondHidden.candidate })).toEqual({
      outcome: 'refused',
      code: 'STALE_BASIS',
      basis: 0,
    });
    expect(sessionNoRules.rowManifest()).toEqual({ f_rank: ['h1'] });

    // The live candidate reference still commits unambiguously with its own minted row key (`h3`).
    expect(sessionNoRules.commit(secondHidden.candidate).outcome).toBe('committed');
    expect(sessionNoRules.rowManifest()).toEqual({ f_rank: ['h1', 'h3'] });

    // Case 2: An item rule over a hidden array lifted by `allowMaskedRead` keeps visible `form`
    // identical across proposals while recording distinct minted row keys in `report`, so a
    // by-value copy of the second proposal disambiguates via `candidate.report` and installs `r3`
    // instead of `r2`.
    const HIDDEN_ALLOW_READ: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      allowMaskedRead: ['f_rank'],
      rules: [{ kind: 'exact', match: 'f_rank', access: 'hidden' }],
    };
    const RANK_WITH_ITEM_RULE: CompiledSchema = {
      ...RANK,
      schemaId: 'engine_propose_hidden_assigned_rule',
      rules: [
        {
          ruleId: 'r_item',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_rank',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.item',
          expr: { kind: 'compare', op: '!=', args: [path('$it'), string('')] },
        },
      ],
    };
    let mintedWithRule = 0;
    const sessionWithRule = createEngine(RANK_WITH_ITEM_RULE, {
      input: { values: { f_rank: ['a'] }, overlay: HIDDEN_ALLOW_READ },
      ports: {
        idFactory: () => {
          mintedWithRule += 1;
          return `r${String(mintedWithRule)}`;
        },
      },
    });
    const firstWithRule = sessionWithRule.propose(appendSystem);
    const secondWithRule = sessionWithRule.propose(appendSystem);
    if (firstWithRule.outcome !== 'proposed' || secondWithRule.outcome !== 'proposed') {
      throw new Error('a hidden-array proposal with rule was refused');
    }
    expect(firstWithRule.candidate.form.fields).toEqual(secondWithRule.candidate.form.fields);
    expect(firstWithRule.candidate.report.reportHash).not.toBe(
      secondWithRule.candidate.report.reportHash,
    );

    expect(sessionWithRule.commit({ ...secondWithRule.candidate }).outcome).toBe('committed');
    expect(sessionWithRule.rowManifest()).toEqual({ f_rank: ['r1', 'r3'] });
  });

  it('refuses an evicted by-value hidden assigned-array candidate instead of committing a later minted row key', () => {
    const SCHEMA_WITH_NOTE: CompiledSchema = {
      schemaId: 'engine_propose_hidden_eviction',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_rank',
          primitive: 'array',
          control: 'rank',
          items: { primitive: 'string' },
          rowKey: { mode: 'assigned' },
        },
      ],
      rules: [],
    };
    const HIDDEN_RANK: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_rank', access: 'hidden' }],
    };

    let minted = 0;
    const session = createEngine(SCHEMA_WITH_NOTE, {
      input: { values: { f_note: 'init', f_rank: ['a', 'b'] }, overlay: HIDDEN_RANK },
      ports: {
        idFactory: () => {
          minted += 1;
          return `erow_${String(minted)}`;
        },
      },
    });
    expect(session.rowManifest()).toEqual({ f_rank: ['erow_1', 'erow_2'] });

    const appendOp: readonly EngineOperation[] = [
      { kind: 'append', fieldId: 'f_rank', value: 'c', origin: 'system' },
    ];
    // Preview e1 mints `erow_3`.
    const e1 = session.preview(appendOp);
    if (e1.outcome !== 'candidate') throw new Error('preview e1 was refused');
    expect(minted).toBe(3);

    // Fill the remaining 31 slots of the 32-entry LRU window with unrelated previews.
    for (let index = 0; index < 31; index += 1) {
      const unrelated = session.preview([
        {
          kind: 'value',
          ref: { fieldId: 'f_note' },
          value: `note-${String(index)}`,
          origin: 'user',
        },
      ]);
      if (unrelated.outcome !== 'candidate') throw new Error('unrelated preview was refused');
    }

    // Preview e2 mints `erow_4` and evicts `e1` from the 32-entry window.
    const e2 = session.preview(appendOp);
    if (e2.outcome !== 'candidate') throw new Error('preview e2 was refused');
    expect(minted).toBe(4);

    // Committing a by-value copy of evicted `e1` must refuse with STALE_BASIS and never commit `erow_4`.
    const e1Clone: EngineCandidate = { ...e1 };
    expect(session.commit(e1Clone)).toEqual({
      outcome: 'refused',
      code: 'STALE_BASIS',
      basis: 0,
    });
    expect(session.rowManifest()).toEqual({ f_rank: ['erow_1', 'erow_2'] });
    expect(session.values()).toEqual({ f_note: 'init', f_rank: ['a', 'b'] });

    // The live reference for `e2` still resolves through the identity map and installs `erow_4`.
    expect(session.commit(e2).outcome).toBe('committed');
    expect(session.rowManifest()).toEqual({ f_rank: ['erow_1', 'erow_2', 'erow_4'] });
  });

  it('commits a retained visible assigned-array by-value candidate after an earlier one is evicted while refusing the evicted copy', () => {
    const SCHEMA_WITH_NOTE: CompiledSchema = {
      schemaId: 'engine_propose_visible_eviction',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_rank',
          primitive: 'array',
          control: 'rank',
          items: { primitive: 'string' },
          rowKey: { mode: 'assigned' },
        },
      ],
      rules: [],
    };

    let minted = 0;
    const session = createEngine(SCHEMA_WITH_NOTE, {
      input: { values: { f_note: 'init', f_rank: ['a', 'b'] }, overlay: OPEN },
      ports: {
        idFactory: () => {
          minted += 1;
          return `vrow_${String(minted)}`;
        },
      },
    });
    const appendOp: readonly EngineOperation[] = [
      { kind: 'append', fieldId: 'f_rank', value: 'c', origin: 'user' },
    ];
    const e1 = session.preview(appendOp);
    if (e1.outcome !== 'candidate') throw new Error('preview e1 was refused');

    for (let index = 0; index < 31; index += 1) {
      const unrelated = session.preview([
        {
          kind: 'value',
          ref: { fieldId: 'f_note' },
          value: `note-${String(index)}`,
          origin: 'user',
        },
      ]);
      if (unrelated.outcome !== 'candidate') throw new Error('unrelated preview was refused');
    }

    const e2 = session.preview(appendOp);
    if (e2.outcome !== 'candidate') throw new Error('preview e2 was refused');
    const e2Keys = rowKeysOf(e2.form, 'f_rank');
    expect(e2Keys).toEqual(['vrow_1', 'vrow_2', 'vrow_4']);

    // Evicted `e1` is refused by value.
    expect(session.commit({ ...e1 })).toEqual({
      outcome: 'refused',
      code: 'STALE_BASIS',
      basis: 0,
    });
    expect(session.rowManifest()).toEqual({ f_rank: ['vrow_1', 'vrow_2'] });

    // Retained `e2` still commits by value with its exact displayed row keys and zero extra factory calls.
    const mintedBefore = minted;
    expect(session.commit({ ...e2 }).outcome).toBe('committed');
    expect(minted).toBe(mintedBefore);
    expect(session.rowManifest()).toEqual({ f_rank: ['vrow_1', 'vrow_2', 'vrow_4'] });
  });

  it('returns STALE_BASIS instead of throwing when commit receives a by-value candidate with TOCTOU mutating getters', () => {
    const session = open();

    // Case 1: Mutating getter on `candidate.operations[0].env.capabilities[0]`.
    const envPreview = session.preview([{ kind: 'env', env: { capabilities: ['offline'] } }]);
    if (envPreview.outcome !== 'candidate') throw new Error('env preview was refused');

    let capReads = 0;
    const evilCaps: string[] = [];
    Object.defineProperty(evilCaps, '0', {
      enumerable: true,
      configurable: true,
      get() {
        capReads += 1;
        return capReads === 1 ? 'offline' : Symbol('boom');
      },
    });
    const evilEnvClone: EngineCandidate = {
      ...envPreview,
      operations: [{ kind: 'env', env: { capabilities: evilCaps } }],
    };
    expect(session.commit(evilEnvClone)).toEqual({
      outcome: 'refused',
      code: 'STALE_BASIS',
      basis: 0,
    });

    // Case 2: Mutating getter on `candidate.operations[0].value` directly.
    const valuePreview = session.preview([
      { kind: 'value', ref: { fieldId: 'f_note' }, value: 'staged', origin: 'user' },
    ]);
    if (valuePreview.outcome !== 'candidate') throw new Error('value preview was refused');

    let valueReads = 0;
    const evilValueOp: EngineOperation = {
      kind: 'value',
      ref: { fieldId: 'f_note' },
      origin: 'user',
      value: 'staged',
    };
    Object.defineProperty(evilValueOp, 'value', {
      enumerable: true,
      configurable: true,
      get() {
        valueReads += 1;
        return valueReads === 1 ? 'staged' : Symbol('boom');
      },
    });
    const evilValueClone: EngineCandidate = {
      ...valuePreview,
      operations: [evilValueOp],
    };
    expect(session.commit(evilValueClone)).toEqual({
      outcome: 'refused',
      code: 'STALE_BASIS',
      basis: 0,
    });

    // Case 3: Mutating getter inside a nested record passed as `candidate.operations[0].value`.
    const nestedRecord: Record<string, string> = {};
    let nestedReads = 0;
    Object.defineProperty(nestedRecord, 'k', {
      enumerable: true,
      configurable: true,
      get() {
        nestedReads += 1;
        return nestedReads === 1 ? 'ok' : Symbol('boom');
      },
    });
    const evilNestedClone: EngineCandidate = {
      ...valuePreview,
      operations: [
        { kind: 'value', ref: { fieldId: 'f_note' }, value: nestedRecord, origin: 'user' },
      ],
    };
    expect(session.commit(evilNestedClone)).toEqual({
      outcome: 'refused',
      code: 'STALE_BASIS',
      basis: 0,
    });
    expect(session.values()).toEqual({ f_qty: 1, f_note: 'ok' });
  });

  it('refuses with STALE_BASIS without throwing on read #1 and read #2 throwing getters in by-value commit operations', () => {
    const session = open();

    const envPreview = session.preview([{ kind: 'env', env: { capabilities: ['offline'] } }]);
    if (envPreview.outcome !== 'candidate') throw new Error('env preview was refused');

    const valuePreview = session.preview([
      { kind: 'value', ref: { fieldId: 'f_note' }, value: 'staged', origin: 'user' },
    ]);
    if (valuePreview.outcome !== 'candidate') throw new Error('value preview was refused');

    const nextOverlay: AccessOverlay = {
      accessVersion: 2,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_note', access: 'read_only' }],
    };
    const accessPreview = session.preview([{ kind: 'access', overlay: nextOverlay }]);
    if (accessPreview.outcome !== 'candidate') throw new Error('access preview was refused');

    for (const throwOnRead of [1, 2] as const) {
      // Throwing getter on `env.capabilities[0]`.
      let capReads = 0;
      const throwingCaps: string[] = [];
      Object.defineProperty(throwingCaps, '0', {
        enumerable: true,
        configurable: true,
        get() {
          capReads += 1;
          if (capReads === throwOnRead) throw new Error('boom-cap');
          return 'offline';
        },
      });
      const envClone: EngineCandidate = {
        ...envPreview,
        operations: [{ kind: 'env', env: { capabilities: throwingCaps } }],
      };
      expect(session.commit(envClone)).toEqual({
        outcome: 'refused',
        code: 'STALE_BASIS',
        basis: 0,
      });

      // Throwing getter on `value`.
      let valueReads = 0;
      const throwingValueOp: EngineOperation = {
        kind: 'value',
        ref: { fieldId: 'f_note' },
        origin: 'user',
        value: 'staged',
      };
      Object.defineProperty(throwingValueOp, 'value', {
        enumerable: true,
        configurable: true,
        get() {
          valueReads += 1;
          if (valueReads === throwOnRead) throw new Error('boom-value');
          return 'staged';
        },
      });
      const valueClone: EngineCandidate = {
        ...valuePreview,
        operations: [throwingValueOp],
      };
      expect(session.commit(valueClone)).toEqual({
        outcome: 'refused',
        code: 'STALE_BASIS',
        basis: 0,
      });

      // Throwing getter on `overlay.rules`.
      let rulesReads = 0;
      const throwingOverlay: AccessOverlay = {
        accessVersion: 2,
        defaultAccess: 'read_write',
        rules: nextOverlay.rules,
      };
      Object.defineProperty(throwingOverlay, 'rules', {
        enumerable: true,
        configurable: true,
        get() {
          rulesReads += 1;
          if (rulesReads === throwOnRead) throw new Error('boom-rules');
          return nextOverlay.rules;
        },
      });
      const accessClone: EngineCandidate = {
        ...accessPreview,
        operations: [{ kind: 'access', overlay: throwingOverlay }],
      };
      expect(session.commit(accessClone)).toEqual({
        outcome: 'refused',
        code: 'STALE_BASIS',
        basis: 0,
      });
    }

    // A Proxy that throws on read #1 refuses with STALE_BASIS, and a Proxy that throws only on
    // read #2 is read strictly once during single-pass normalization and commits cleanly.
    const throwingProxyCaps = new Proxy(['offline'], {
      get(target, prop, receiver) {
        if (prop === '0') throw new Error('proxy-read-1');
        return Reflect.get(target, prop, receiver);
      },
    });
    expect(
      session.commit({
        ...envPreview,
        operations: [{ kind: 'env', env: { capabilities: throwingProxyCaps } }],
      }),
    ).toEqual({
      outcome: 'refused',
      code: 'STALE_BASIS',
      basis: 0,
    });

    let proxyReads = 0;
    const singleReadCaps = new Proxy(['offline'], {
      get(target, prop, receiver) {
        if (prop === '0') {
          proxyReads += 1;
          if (proxyReads > 1) throw new Error('proxy-read-2');
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    expect(
      session.commit({
        ...envPreview,
        operations: [{ kind: 'env', env: { capabilities: singleReadCaps } }],
      }).outcome,
    ).toBe('committed');
    expect(proxyReads).toBe(1);
  });

  it('commits a retained visible-array by-value candidate after LRU eviction even when an unrelated hidden assigned array exists', () => {
    const SCHEMA_BOTH: CompiledSchema = {
      schemaId: 'engine_propose_hidden_plus_visible_eviction',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_hidden',
          primitive: 'array',
          control: 'rank',
          items: { primitive: 'string' },
          rowKey: { mode: 'assigned' },
        },
        {
          fieldId: 'f_visible',
          primitive: 'array',
          control: 'rank',
          items: { primitive: 'string' },
          rowKey: { mode: 'assigned' },
        },
      ],
      rules: [],
    };
    const PARTIAL_HIDDEN: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_hidden', access: 'hidden' }],
    };

    let minted = 0;
    const session = createEngine(SCHEMA_BOTH, {
      input: {
        values: { f_hidden: ['secret-row'], f_visible: ['seed'] },
        overlay: PARTIAL_HIDDEN,
      },
      ports: {
        idFactory: () => {
          minted += 1;
          return `row_${String(minted)}`;
        },
      },
    });
    expect(session.rowManifest()).toEqual({
      f_hidden: ['row_1'],
      f_visible: ['row_2'],
    });

    const appendVisible: readonly EngineOperation[] = [
      { kind: 'append', fieldId: 'f_visible', value: 'next', origin: 'user' },
    ];
    const previews: EngineCandidate[] = [];
    for (let index = 0; index < 34; index += 1) {
      const candidate = session.preview(appendVisible);
      if (candidate.outcome !== 'candidate') throw new Error(`preview ${String(index)} refused`);
      previews.push(candidate);
    }
    const v1 = previews[0];
    const v34 = previews[33];
    if (v1 === undefined || v34 === undefined) throw new Error('missing preview candidates');

    // `v1` was evicted from the 32-entry LRU window and refuses by value.
    expect(session.commit({ ...v1 })).toEqual({
      outcome: 'refused',
      code: 'STALE_BASIS',
      basis: 0,
    });
    expect(session.rowManifest()).toEqual({
      f_hidden: ['row_1'],
      f_visible: ['row_2'],
    });

    // `v34` is retained; the pre-existing unchanged hidden manifest must not trigger false STALE_BASIS.
    const mintedBefore = minted;
    const expectedVisibleKeys = rowKeysOf(v34.form, 'f_visible');
    expect(session.commit({ ...v34 }).outcome).toBe('committed');
    expect(minted).toBe(mintedBefore);
    expect(session.rowManifest()).toEqual({
      f_hidden: ['row_1'],
      f_visible: expectedVisibleKeys,
    });
    expect(session.values()).toEqual({
      f_hidden: ['secret-row'],
      f_visible: ['seed', 'next'],
    });
  });
});
