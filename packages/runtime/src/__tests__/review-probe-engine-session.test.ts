import { describe, expect, it } from 'vitest';
import { createEngine } from '@azx-pbc/axiom-runtime';
import type { AccessOverlay, CompiledSchema, FormState } from '@azx-pbc/axiom-runtime';

/**
 * Review probes for the engine session, propose/apply and the delta.
 *
 * Each case states one question about the runtime engine's write doors, its refusal codes and
 * its candidate contract. A case that fails is the evidence for a finding in
 * `.shipwright/initiatives/I-20261127-pqsk/review-areas/runtime-engine-session/findings.md`.
 */

const OPEN: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };

const SIMPLE: CompiledSchema = {
  schemaId: 'probe_engine_session',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
  ],
  rules: [],
};

const RANK: CompiledSchema = {
  schemaId: 'probe_engine_session_rows',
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

function simple() {
  return createEngine(SIMPLE, { input: { values: { f_qty: 1, f_note: 'ok' }, overlay: OPEN } });
}

function rank() {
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
  return { session, minted: () => minted };
}

function rowKeysOf(form: FormState, fieldId: string): readonly (string | number)[] {
  return form.fields.find((field) => field.fieldId === fieldId)?.addressableRows ?? [];
}

describe('the positional move door', () => {
  it('refuses a field the artifact does not declare, like every sibling structural door', () => {
    const session = simple();
    // The sibling doors treat an artifact that does not declare the target as a caller's
    // refusal to branch on, not a programmer error.
    expect(session.append('f_gone', 'v', 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
    });
    expect(session.insert('f_gone', 0, 'v', 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
    });
    expect(session.remove('f_gone', 'r1', 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
    });
    expect(() => session.move('f_gone', 0, 1, 'user')).not.toThrow();
  });

  it('names ACCESS_DENIED for a declared field that is not an array, like the other doors', () => {
    const session = simple();
    expect(session.moveRow('f_note', 'r1', 1, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
    });
    expect(session.move('f_note', 0, 1, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
    });
  });
});

describe('a candidate a host carries across a boundary', () => {
  it('commits the row key the candidate displayed', () => {
    const { session, minted } = rank();
    const proposed = session.propose([
      { kind: 'append', fieldId: 'f_rank', value: 'b', origin: 'user' },
    ]);
    if (proposed.outcome !== 'proposed') throw new Error('the proposal was refused');
    const displayed = rowKeysOf(proposed.candidate.form, 'f_rank');
    expect(displayed).toHaveLength(2);

    // A structured clone, a worker hand-off or a spread all produce this: the same session, the
    // same basis, the same displayed state, and no session-side record of the derivation.
    const carried = { ...proposed.candidate };
    expect(session.commit(carried).outcome).toBe('committed');
    // [ENGINE-8.2.3]: the commit installs the key the candidate displayed.
    expect(rowKeysOf(session.getFormState(), 'f_rank')).toEqual(displayed);
    expect(minted()).toBe(2);
  });
});

describe('a refusal code', () => {
  it('states the drain bound as its cause, not an access denial of a write access permits', () => {
    const session = simple();
    // A listener that answers its own notification. The access answer permits every field here;
    // only the drain's round bound stops the loop.
    let written = 3;
    session.subscribe('f_qty', undefined, () => {
      written += 1;
      session.setValue({ fieldId: 'f_qty' }, written, 'user');
    });
    expect(session.setValue({ fieldId: 'f_qty' }, 3, 'user').outcome).toBe('committed');
    const dropped = session.lastPass().dropped;
    expect(dropped.length).toBeGreaterThan(0);
    expect(dropped[0]?.code).not.toBe('ACCESS_DENIED');
  });

  it('states a hydrate attempted during an emission as its cause, not an access denial', () => {
    const session = simple();
    let refusal: { readonly code?: string } | undefined;
    session.subscribe('f_note', undefined, () => {
      const outcome = session.hydrate({ f_qty: 1, f_note: 'stored' });
      if (outcome.outcome === 'refused') refusal = outcome;
    });
    expect(session.setValue({ fieldId: 'f_note' }, 'typed', 'user').outcome).toBe('committed');
    expect(refusal?.code).toBeDefined();
    // The overlay grants read_write to every field and the payload is well formed, so access
    // denied nothing: the session refused because a pass was emitting, which has no code.
    expect(refusal?.code).not.toBe('ACCESS_DENIED');
  });
});

describe('the pass trace', () => {
  it('is a frozen view, like every other door onto committed state', () => {
    const session = simple();
    const outcome = session.setValue({ fieldId: 'f_qty' }, 2, 'user');
    if (outcome.outcome !== 'committed') throw new Error('the write was refused');
    const pass = session.lastPass();
    // The patch list a door returns IS the committed trace's list, so a caller that edits the
    // answer it was handed edits the session's own record of the pass.
    expect(outcome.patches).toBe(pass.patches);
    expect(Object.isFrozen(pass)).toBe(true);
    expect(Object.isFrozen(pass.patches)).toBe(true);
  });
});

const ROWS: CompiledSchema = {
  schemaId: 'probe_engine_session_absent',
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
};

describe('the absent binding', () => {
  it('is a frozen view like the present one, so a caller cannot reshape it', () => {
    const session = createEngine(ROWS, {
      input: { values: { f_rows: [{ f_key: 'a', f_note: 'x' }] }, overlay: OPEN },
    });
    expect(Object.isFrozen(session.getFieldOrAbsent('f_note', 'a'))).toBe(true);
    const absent = session.getFieldOrAbsent('f_note', 'gone');
    // The binding a control outlives its row on is the one the engine caches and re-serves, so a
    // caller that edits it edits the answer every later read of the same binding receives.
    expect(absent).toBe(session.getFieldOrAbsent('f_note', 'gone'));
    expect(Object.isFrozen(absent)).toBe(true);
  });
});

/**
 * A host design that is not a runaway listener: each field's listener answers a dependent write
 * on the next field, so one change walks a finite chain of ten links, one notification round per
 * link. Every listener writes exactly once, so the cascade terminates on its own.
 */
const CHAIN: CompiledSchema = {
  schemaId: 'probe_engine_session_chain',
  schemaVersion: 1,
  exprVersion: 1,
  fields: Array.from({ length: 11 }, (_, index) => ({
    fieldId: `f_${String(index)}`,
    primitive: 'integer' as const,
    control: 'integer' as const,
  })),
  rules: [],
};

function chained() {
  const session = createEngine(CHAIN, { input: { values: {}, overlay: OPEN } });
  for (let index = 0; index < 10; index += 1) {
    const source = `f_${String(index)}`;
    const target = `f_${String(index + 1)}`;
    session.subscribe(source, undefined, () => {
      const value = session.getField(source).value;
      const next = value.kind === 'value' ? Number(value.value) + 1 : 1;
      session.setValue({ fieldId: target }, next, 'user');
    });
  }
  return session;
}

describe('a listener chain that terminates', () => {
  it('commits every link, and the door it was handed reports what happened', () => {
    const session = chained();
    expect(session.setValue({ fieldId: 'f_0' }, 1, 'user').outcome).toBe('committed');
    // Each listener wrote once, so the whole chain was queued by the session itself; nothing was
    // asked of the host after its one write.
    expect(Object.keys(session.values())).toHaveLength(11);
    expect(session.values()['f_10']).toBe(11);
  });
});
