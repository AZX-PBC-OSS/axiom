import { describe, expect, it } from 'vitest';
import type { EngineOperation } from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';
import type { Proposal, PublishTrace } from '../form-store.js';
import { HOOKS_ACCESS, HOOKS_SCHEMA, HOOKS_VALUES } from './hooks-fixture.js';

/**
 * Proposing a change set, applying it and declining it, `[ENGINE-8.1.1]`.
 *
 * A proposal is what a confirmation dialog is about, so the three doors are proved against the
 * keystroke they stand in for: applying must commit exactly what a control's own write commits,
 * and declining must leave the record, the marks and the engine's pass untouched.
 */

function open(): FormStore {
  return new FormStore(
    {
      compiled: HOOKS_SCHEMA,
      initialValues: HOOKS_VALUES,
      access: HOOKS_ACCESS,
    },
    'test',
  );
}

/** The change set a confirmed alternative applies: two bindings written in one commit. */
const ALTERNATIVE: readonly EngineOperation[] = [
  { kind: 'value', ref: { fieldId: 'f_name' }, value: 'Grace', origin: 'user' },
  { kind: 'value', ref: { fieldId: 'f_amount' }, value: '9', origin: 'user' },
];

/** The proposal the store derived, failing the case when it refused the change set. */
function proposalOf(store: FormStore, operations: readonly EngineOperation[]): Proposal {
  const proposed = store.handle().propose(operations);
  if (proposed.outcome === 'refused') {
    throw new Error(`the store refused the proposal with ${proposed.code}`);
  }
  return proposed;
}

/** Every publish the store delivers from now on. */
function tracesOf(store: FormStore): PublishTrace[] {
  const traces: PublishTrace[] = [];
  store.observePublishes((trace) => {
    traces.push(trace);
  });
  return traces;
}

describe('proposing a change set', () => {
  it('answers the candidate and what applying it would move, and commits nothing', () => {
    const store = open();
    const traces = tracesOf(store);
    const values = store.handle().getValues();
    const pass = store.lastPass();

    const proposal = proposalOf(store, ALTERNATIVE);

    expect(proposal.operations).toEqual(ALTERNATIVE);
    expect(proposal.candidate.outcome).toBe('candidate');
    // The proposal states the whole effect before anything is written: the computed total the
    // change set would move and the blockers it adds.
    expect(proposal.delta.changedComputations).toEqual([
      { fieldId: 'f_total', before: '3', after: '10' },
    ]);
    expect(proposal.delta.addedBlockers).toEqual([]);

    expect(store.handle().getValues()).toEqual(values);
    // No pass ran, no publish was delivered and no dirtiness was recorded.
    expect(store.lastPass()).toBe(pass);
    expect(traces).toEqual([]);
    expect(store.handle().getState().dirtyFields).toEqual([]);
  });

  it('reports a refused change set instead of deriving one', () => {
    const store = open();

    expect(
      store
        .handle()
        .propose([{ kind: 'value', ref: { fieldId: 'f_hidden' }, value: 'x', origin: 'user' }]),
    ).toMatchObject({ outcome: 'refused', code: 'ACCESS_DENIED', fieldId: 'f_hidden' });
    expect(store.handle().getValues()['f_hidden']).toBe('EXCLUDED-SENTINEL');
  });
});

describe('applying a proposal', () => {
  it('commits every operation through the bookkeeping a keystroke performs', () => {
    const confirmed = open();
    const proposal = proposalOf(confirmed, ALTERNATIVE);
    expect(confirmed.handle().applyProposal(proposal).outcome).toBe('committed');

    // The same change set written through the control door: the two must agree on the record,
    // on dirtiness, on the visits a write records and on the summary a host renders.
    const keystroke = open();
    expect(keystroke.handle().batch(ALTERNATIVE).outcome).toBe('committed');

    expect(confirmed.handle().getValues()).toEqual(keystroke.handle().getValues());
    expect(confirmed.handle().getValues()).toMatchObject({ f_name: 'Grace', f_amount: '9' });
    expect(confirmed.handle().getState().dirtyFields).toEqual(
      keystroke.handle().getState().dirtyFields,
    );
    expect(confirmed.handle().getState().touchedFields).toEqual(
      keystroke.handle().getState().touchedFields,
    );
    expect(confirmed.handle().getState().blockers).toEqual(keystroke.handle().getState().blockers);
    expect(confirmed.exportSubmission()).toEqual(keystroke.exportSubmission());
  });

  it('evaluates once and publishes once', () => {
    const confirmed = open();
    const confirmedTraces = tracesOf(confirmed);
    confirmed.handle().applyProposal(proposalOf(confirmed, ALTERNATIVE));

    const keystroke = open();
    const keystrokeTraces = tracesOf(keystroke);
    keystroke.handle().batch(ALTERNATIVE);

    expect(confirmedTraces).toHaveLength(1);
    expect(keystrokeTraces).toHaveLength(1);
    // One pass: the same rules, counted the same number of times, and the same bindings told.
    expect(confirmedTraces[0]?.ruleEvaluations).toEqual(keystrokeTraces[0]?.ruleEvaluations);
    expect([...(confirmedTraces[0]?.bindings ?? [])].sort()).toEqual(
      [...(keystrokeTraces[0]?.bindings ?? [])].sort(),
    );
  });

  it('uses the candidate operations for bookkeeping when a host reconstructed the wrapper', () => {
    const confirmed = open();
    const derived = proposalOf(confirmed, ALTERNATIVE);
    const reconstructed: Proposal = { ...derived, operations: [] };

    expect(confirmed.handle().applyProposal(reconstructed).outcome).toBe('committed');

    const keystroke = open();
    keystroke.handle().batch(ALTERNATIVE);
    expect(confirmed.handle().getValues()).toEqual(keystroke.handle().getValues());
    expect(confirmed.handle().getState().touchedFields).toEqual(
      keystroke.handle().getState().touchedFields,
    );
  });

  it('refuses a proposal derived before the committed state moved, writing nothing', () => {
    const store = open();
    const proposal = proposalOf(store, ALTERNATIVE);
    store.handle().setValue('f_note', 'typed');
    const values = store.handle().getValues();

    expect(store.handle().applyProposal(proposal)).toMatchObject({
      outcome: 'refused',
      code: 'STALE_BASIS',
    });
    expect(store.handle().getValues()).toEqual(values);
  });
});

describe('declining a proposal', () => {
  it('repaints a system-origin binding without recording it as a user write', () => {
    const store = open();
    const told: string[] = [];
    store.subscribe('f_name', () => {
      told.push('f_name');
    });
    const before = store.getFieldProps('f_name');
    const proposal = proposalOf(store, [
      { kind: 'value', ref: { fieldId: 'f_name' }, value: 'Captured', origin: 'system' },
    ]);

    store.handle().discardProposal(proposal);

    expect(told).toEqual(['f_name']);
    expect(store.getFieldProps('f_name')).not.toBe(before);
    expect(store.getFieldProps('f_name').value).toBe('Ada');
    expect(store.handle().getState().touchedFields).toEqual([]);
  });

  it('repaints the candidate operations when a host reconstructed the wrapper', () => {
    const store = open();
    const told: string[] = [];
    store.subscribe('f_name', () => {
      told.push('f_name');
    });
    const before = store.getFieldProps('f_name');
    const derived = proposalOf(store, ALTERNATIVE);

    store.handle().discardProposal({ ...derived, operations: [] });

    expect(told).toEqual(['f_name']);
    expect(store.getFieldProps('f_name')).not.toBe(before);
    expect(store.getFieldProps('f_name').value).toBe('Ada');
  });

  it('writes nothing, marks nothing and repaints the bindings it was about', () => {
    const store = open();
    const told: string[] = [];
    store.subscribe('f_name', () => {
      told.push('f_name');
    });
    store.subscribe('f_amount', () => {
      told.push('f_amount');
    });
    // A binding the change set does not name keeps its props object and is not repainted.
    store.subscribe('f_note', () => {
      told.push('f_note');
    });
    const before = store.getFieldProps('f_name');
    const untouched = store.getFieldProps('f_note');
    const values = store.handle().getValues();
    const pass = store.lastPass();
    const proposal = proposalOf(store, ALTERNATIVE);

    store.handle().discardProposal(proposal);

    expect(store.handle().getValues()).toEqual(values);
    // No evaluation ran, so the draft, the autosave baseline and the offline queue are untouched.
    expect(store.lastPass()).toBe(pass);
    expect(store.handle().getState().dirtyFields).toEqual([]);
    expect(store.handle().getState().touchedFields).toEqual([]);
    // The paint is the one fact a decline changes: the written bindings re-derive, so a control
    // shows the value the record still holds.
    expect(told.sort()).toEqual(['f_amount', 'f_name']);
    expect(store.getFieldProps('f_name')).not.toBe(before);
    expect(store.getFieldProps('f_name').value).toBe('Ada');
    expect(store.getFieldProps('f_amount').value).toBe('2');
    expect(store.getFieldProps('f_note')).toBe(untouched);
  });
});
