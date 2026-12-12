import { describe, expect, it } from 'vitest';
import { sealsPerformed } from '@azx-pbc/axiom-runtime/testing';
import type { EngineOperation } from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';
import type { Proposal, WriteProposal } from '../form-store.js';
import {
  openPending,
  PENDING_REOPEN_ACCESS,
  PENDING_SCHEMA,
  PENDING_VALUES,
  rebuiltProposal,
  serverStatus,
  visitStatus,
} from './pending-proposal-fixture.js';

/**
 * One pending proposal, its order, and the session inputs an accepted change set installs.
 *
 * These cases drive the store directly, because the facts under test are the store's: which
 * staged write is committable, what the summary reports while one waits, and whether a session
 * input the engine accepted is replayed by the next re-open.
 */

/** The proposal the store derived, failing the case when it refused the change set. */
function proposalOf(store: FormStore, operations: readonly EngineOperation[]): Proposal {
  const proposed = store.handle().propose(operations);
  if (proposed.outcome === 'refused') {
    throw new Error(`the store refused the proposal with ${proposed.code}`);
  }
  return proposed;
}

/** The documented combined change set, carrying the staged confirmation's order and binding. */
function combinedProposal(store: FormStore, pending: WriteProposal, flag: string): WriteProposal {
  const combined = proposalOf(store, [
    ...pending.operations,
    { kind: 'value', ref: { fieldId: 'f_flag' }, value: flag, origin: 'user' },
  ]);
  return Object.assign(rebuiltProposal(combined), {
    sequence: pending.sequence,
    binding: pending.binding,
  });
}

describe('one pending proposal', () => {
  it('stages a monotonic sequence and states the newest one', () => {
    const store = openPending();
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });
    expect(store.handle().getState().pendingProposal).toBeUndefined();

    store.handle().setValue('f_plan', 'gold');
    const first = store.handle().getState().pendingProposal;
    expect(first?.sequence).toBe(1);
    expect(first?.binding).toEqual({ fieldId: 'f_plan' });

    store.handle().setValue('f_plan', 'silver');
    const second = store.handle().getState().pendingProposal;
    expect(second?.sequence).toBe(2);
    expect(second?.binding).toEqual({ fieldId: 'f_plan' });
    expect(proposals.map((proposal) => proposal.sequence)).toEqual([1, 2]);
    expect(store.handle().getValues()['f_plan']).toBe('bronze');
  });

  it('refuses the superseded proposal and commits the pending one', () => {
    const store = openPending();
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });

    store.handle().setValue('f_plan', 'gold');
    store.handle().setValue('f_plan', 'silver');
    const [older, newest] = proposals;
    if (older === undefined || newest === undefined) {
      throw new Error('both staged writes were reported');
    }

    // The older write is not the one the session holds, so it commits nothing and the newer
    // proposal stays pending for its own answer.
    expect(store.handle().applyProposal(older)).toMatchObject({
      outcome: 'refused',
      code: 'PROPOSAL_SUPERSEDED',
      sequence: 1,
      latest: 2,
    });
    expect(store.handle().getValues()['f_plan']).toBe('bronze');
    expect(store.handle().getState().pendingProposal).toEqual({
      sequence: newest.sequence,
      binding: newest.binding,
    });

    // A proposal the `propose` door derived has no sequence, so it is a second write door while
    // one staged write waits: the store refuses it too.
    const plain = proposalOf(store, [
      { kind: 'value', ref: { fieldId: 'f_flag' }, value: 'typed', origin: 'user' },
    ]);
    expect(store.handle().applyProposal(plain)).toMatchObject({
      outcome: 'refused',
      code: 'PROPOSAL_SUPERSEDED',
    });
    expect(store.handle().getValues()['f_flag']).toBe('ok');

    expect(store.handle().applyProposal(newest).outcome).toBe('committed');
    expect(store.handle().getValues()['f_plan']).toBe('silver');
    expect(store.handle().getState().pendingProposal).toBeUndefined();

    // The sequence keeps counting after the pending proposal is cleared, so the stale write is
    // still refused rather than reaching the engine's basis check.
    expect(store.handle().applyProposal(older)).toMatchObject({
      outcome: 'refused',
      code: 'PROPOSAL_SUPERSEDED',
    });
  });

  it('clears the pending proposal on discard, reset and unmount', () => {
    const discarded = openPending();
    const discardedProposals: WriteProposal[] = [];
    discarded.interceptWrites((proposal) => {
      discardedProposals.push(proposal);
    });
    discarded.handle().setValue('f_plan', 'gold');
    const [pending] = discardedProposals;
    if (pending === undefined) throw new Error('the write was not staged');
    discarded.handle().discardProposal(pending);
    expect(discarded.handle().getState().pendingProposal).toBeUndefined();
    expect(discarded.handle().getValues()['f_plan']).toBe('bronze');

    const reset = openPending();
    reset.interceptWrites(() => undefined);
    reset.handle().setValue('f_plan', 'gold');
    expect(reset.handle().getState().pendingProposal).toBeDefined();
    reset.handle().reset();
    expect(reset.handle().getState().pendingProposal).toBeUndefined();

    const unmounted = openPending();
    unmounted.interceptWrites(() => undefined);
    unmounted.handle().setValue('f_plan', 'gold');
    expect(unmounted.handle().getState().pendingProposal).toBeDefined();
    unmounted.unmount();
    expect(unmounted.handle().getState().pendingProposal).toBeUndefined();
  });

  it('clears the pending proposal when a newer write commits instead of staging', () => {
    const store = openPending();
    store.interceptWrites(() => undefined);
    store.handle().setValue('f_plan', 'gold');
    expect(store.handle().getState().pendingProposal).toBeDefined();

    // The flag write adds no suggestion-bearing blocker, so it commits; the confirmation that
    // named the plan write is no longer the write the record is about to take.
    expect(store.handle().setValue('f_flag', 'changed').outcome).toBe('committed');
    expect(store.handle().getState().pendingProposal).toBeUndefined();
  });

  it('drops a cached summary that stated the confirmation when the confirmation ends', () => {
    const store = openPending();
    store.interceptWrites(() => undefined);
    store.handle().setValue('f_plan', 'gold');

    // The host reads the summary while the confirmation waits, so the store holds a cached summary
    // that states it.
    const stated = store.getFormSummary();
    expect(stated.pendingProposal).toBeDefined();

    store.unmount();

    // A summary cached before the confirmation ended must not keep stating it.
    expect(store.getFormSummary().pendingProposal).toBeUndefined();
  });

  it('refuses a proposal a teardown cancelled when the store is mounted again', () => {
    const store = openPending();
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });
    store.handle().setValue('f_plan', 'gold');
    const [pending] = proposals;
    if (pending === undefined) throw new Error('the write was not staged');

    // A remount keeps the sequence counting, so only the ledger's cancellation state says this
    // staged write was cancelled with the session that held it.
    store.unmount();
    store.mount();

    expect(store.handle().applyProposal(pending)).toMatchObject({
      outcome: 'refused',
      code: 'PROPOSAL_SUPERSEDED',
      sequence: pending.sequence,
    });
    expect(store.handle().getValues()['f_plan']).toBe('bronze');
    expect(store.handle().getState().pendingProposal).toBeUndefined();
  });

  it('refuses a combined proposal a teardown cancelled when the store is mounted again', () => {
    const store = openPending();
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });
    store.handle().setValue('f_plan', 'gold');
    const [pending] = proposals;
    if (pending === undefined) throw new Error('the write was not staged');
    const rebuilt = combinedProposal(store, pending, 'typed');

    store.unmount();
    store.mount();

    expect(store.handle().applyProposal(rebuilt)).toMatchObject({
      outcome: 'refused',
      code: 'PROPOSAL_SUPERSEDED',
      sequence: pending.sequence,
    });
    expect(store.handle().getValues()).toMatchObject({ f_plan: 'bronze', f_flag: 'ok' });
  });

  it('declines a pending proposal through a rebuilt wrapper that omits its order', () => {
    const store = openPending();
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });
    store.handle().setValue('f_plan', 'gold');
    const [pending] = proposals;
    if (pending === undefined) throw new Error('the write was not staged');

    // The rebuilt wrapper states no sequence, so the candidate it names is what identifies the
    // confirmation the host is declining.
    store.handle().discardProposal(rebuiltProposal(pending));

    expect(store.handle().getState().pendingProposal).toBeUndefined();
    expect(store.handle().getValues()['f_plan']).toBe('bronze');
    expect(store.handle().applyProposal(pending)).toMatchObject({
      outcome: 'refused',
      code: 'PROPOSAL_SUPERSEDED',
      sequence: pending.sequence,
    });
  });

  it('declines the pending candidate when a rebuilt wrapper is identified by its order', () => {
    const store = openPending();
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });
    store.handle().setValue('f_plan', 'gold');
    const [pending] = proposals;
    if (pending === undefined) throw new Error('the write was not staged');
    // A host composing an alternative derives a new candidate and copies the original order onto
    // its wrapper. Cancelling it must cancel the candidate the session actually staged.
    const rebuilt = combinedProposal(store, pending, 'typed');
    const otherRebuilt = combinedProposal(store, pending, 'other');

    store.handle().discardProposal(rebuilt);

    expect(store.handle().getState().pendingProposal).toBeUndefined();
    expect(store.handle().applyProposal(pending)).toMatchObject({
      outcome: 'refused',
      code: 'PROPOSAL_SUPERSEDED',
      sequence: pending.sequence,
    });
    expect(store.handle().applyProposal(rebuilt)).toMatchObject({
      outcome: 'refused',
      code: 'PROPOSAL_SUPERSEDED',
      sequence: pending.sequence,
    });
    // Cancelling the confirmation cancels every combined candidate that claims its order, not
    // only the two wrappers the discard happened to name.
    expect(store.handle().applyProposal(otherRebuilt)).toMatchObject({
      outcome: 'refused',
      code: 'PROPOSAL_SUPERSEDED',
      sequence: pending.sequence,
    });
    expect(store.handle().getValues()).toMatchObject({ f_plan: 'bronze', f_flag: 'ok' });
  });

  it('leaves the pending confirmation standing when an unstaged proposal is declined', () => {
    const store = openPending();
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });
    store.handle().setValue('f_plan', 'gold');
    const [pending] = proposals;
    if (pending === undefined) throw new Error('the write was not staged');

    store
      .handle()
      .discardProposal(
        proposalOf(store, [
          { kind: 'value', ref: { fieldId: 'f_flag' }, value: 'typed', origin: 'user' },
        ]),
      );

    // A dry run was never a confirmation, so declining it cancels nothing.
    expect(store.handle().getState().pendingProposal).toEqual({
      sequence: pending.sequence,
      binding: pending.binding,
    });
    expect(store.handle().applyProposal(pending).outcome).toBe('committed');
    expect(store.handle().getValues()['f_plan']).toBe('gold');
  });

  it('refuses a proposal whose confirmation was declined, and records nothing', () => {
    const store = openPending();
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });

    store.handle().setValue('f_plan', 'gold');
    const [pending] = proposals;
    if (pending === undefined) throw new Error('the write was not staged');
    store.handle().discardProposal(pending);

    expect(store.handle().applyProposal(pending)).toMatchObject({
      outcome: 'refused',
      code: 'PROPOSAL_SUPERSEDED',
      sequence: pending.sequence,
    });
    // The declined write never reached the record: no value, dirty mark or touched mark.
    expect(store.handle().getValues()['f_plan']).toBe('bronze');
    expect(store.handle().getState().dirtyFields).toEqual([]);
    expect(store.handle().getState().touchedFields).toEqual([]);
    expect(store.handle().getState().pendingProposal).toBeUndefined();
  });

  it('still commits the newer write after the older one is declined', () => {
    const store = openPending();
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });

    store.handle().setValue('f_plan', 'gold');
    store.handle().setValue('f_plan', 'silver');
    const [older, newest] = proposals;
    if (older === undefined || newest === undefined) {
      throw new Error('both staged writes were reported');
    }

    // Declining the older write leaves the newer one pending for its own answer.
    store.handle().discardProposal(older);
    expect(store.handle().getState().pendingProposal).toEqual({
      sequence: newest.sequence,
      binding: newest.binding,
    });
    expect(store.handle().applyProposal(newest).outcome).toBe('committed');
    expect(store.handle().getValues()['f_plan']).toBe('silver');
  });

  it('refuses a proposal from a cleared confirmation without naming a latest one', () => {
    const store = openPending();
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });

    store.handle().setValue('f_plan', 'gold');
    store.handle().setValue('f_plan', 'silver');
    const [older, newest] = proposals;
    if (older === undefined || newest === undefined) {
      throw new Error('both staged writes were reported');
    }
    expect(store.handle().applyProposal(newest).outcome).toBe('committed');

    // No confirmation waits now, so the refusal does not claim a newer change set exists.
    const late = store.handle().applyProposal(older);
    expect(late).toMatchObject({
      outcome: 'refused',
      code: 'PROPOSAL_SUPERSEDED',
      sequence: older.sequence,
    });
    expect(late).not.toHaveProperty('latest');
  });
});

describe('the summary of a pending proposal', () => {
  it('projects the sequence and binding only, and clones and serialises without a value', () => {
    const store = openPending();
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });
    const secret = 'a-very-secret-token';
    expect(store.handle().setValue('f_secret', secret)).toEqual({ outcome: 'queued' });

    const [pending] = proposals;
    if (pending === undefined) throw new Error('the secret write was not staged');
    const summary = store.handle().getState();

    expect(summary.pendingProposal).toEqual({
      sequence: pending.sequence,
      binding: { fieldId: 'f_secret' },
    });
    // The projection names no operations and no candidate, so no typed value can be reached
    // through it.
    expect(Object.keys(summary.pendingProposal ?? {})).toEqual(['sequence', 'binding']);
    expect(summary.pendingProposal).not.toHaveProperty('operations');
    expect(summary.pendingProposal).not.toHaveProperty('candidate');

    const before = sealsPerformed();
    const clone: unknown = structuredClone(summary);
    const text = JSON.stringify(summary);
    // Plain data, not a lazy report: cloning succeeds and serialising seals nothing.
    expect(clone).toMatchObject({ pendingProposal: { sequence: pending.sequence } });
    expect(text).not.toContain(secret);
    expect(sealsPerformed() - before).toBe(0);
  });
});

describe('an imperative session input', () => {
  it('clears the pending proposal when an environment commits', () => {
    const store = openPending();
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });

    store.handle().setValue('f_plan', 'gold');
    const [pending] = proposals;
    if (pending === undefined) throw new Error('the write was not staged');

    expect(store.handle().setEnv({ tier: 'server' }).outcome).toBe('committed');
    expect(store.handle().getState().pendingProposal).toBeUndefined();
    expect(store.getFormSummary().pendingProposal).toBeUndefined();
    // The committed basis moved, so the old candidate is no longer the write it confirmed.
    expect(store.handle().applyProposal(pending)).toMatchObject({
      outcome: 'refused',
      code: 'STALE_BASIS',
    });
  });

  it('clears the pending proposal when a context root commits', () => {
    const store = openPending();
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });

    store.handle().setValue('f_plan', 'gold');
    const [pending] = proposals;
    if (pending === undefined) throw new Error('the write was not staged');

    expect(store.handle().setContext('visit_sequence', 4).outcome).toBe('committed');
    expect(store.handle().getState().pendingProposal).toBeUndefined();
    expect(store.handle().applyProposal(pending)).toMatchObject({
      outcome: 'refused',
      code: 'STALE_BASIS',
    });
  });

  it('clears the pending proposal when a commit adopts a re-opened engine', () => {
    const store = openPending();
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });

    store.handle().setValue('f_plan', 'gold');
    const [pending] = proposals;
    if (pending === undefined) throw new Error('the write was not staged');

    expect(store.commit(store.preview({ access: PENDING_REOPEN_ACCESS }))).toBe(true);
    expect(store.handle().getState().pendingProposal).toBeUndefined();
    expect(store.getFormSummary().pendingProposal).toBeUndefined();
    expect(store.handle().applyProposal(pending)).toMatchObject({
      outcome: 'refused',
      code: 'STALE_BASIS',
    });
  });
});

describe('a session input an accepted proposal installs', () => {
  it('survives the next re-open after applyProposal commits it', () => {
    const store = openPending();
    expect(serverStatus(store)).toBe('DEFERRED');
    const proposal = proposalOf(store, [{ kind: 'env', env: { tier: 'server' } }]);

    expect(store.handle().applyProposal(proposal).outcome).toBe('committed');
    expect(serverStatus(store)).toBeUndefined();

    // A changed access answer makes the next render re-open the engine from the store's inputs.
    expect(store.commit(store.preview({ access: PENDING_REOPEN_ACCESS }))).toBe(true);
    store.publish();

    // The accepted environment is the one the re-opened session evaluates at, not the one it
    // replaced.
    expect(serverStatus(store)).toBeUndefined();
  });

  it('survives the next re-open after handle.batch commits it', () => {
    const store = openPending();
    expect(serverStatus(store)).toBe('DEFERRED');

    expect(store.handle().batch([{ kind: 'env', env: { tier: 'server' } }]).outcome).toBe(
      'committed',
    );
    expect(serverStatus(store)).toBeUndefined();

    expect(store.commit(store.preview({ access: PENDING_REOPEN_ACCESS }))).toBe(true);
    store.publish();

    expect(serverStatus(store)).toBeUndefined();
  });

  it('keeps a committed context root across the next re-open', () => {
    const store = openPending();
    expect(visitStatus(store)).toBe('UNKNOWN');

    expect(
      store.handle().batch([{ kind: 'context', root: 'visit_sequence', value: 4 }]).outcome,
    ).toBe('committed');
    expect(visitStatus(store)).toBeUndefined();

    expect(store.commit(store.preview({ access: PENDING_REOPEN_ACCESS }))).toBe(true);
    store.publish();

    expect(visitStatus(store)).toBeUndefined();
  });

  it('replays an accepted access overlay at its committed version on the next re-open', () => {
    const store = new FormStore(
      { compiled: PENDING_SCHEMA, initialValues: PENDING_VALUES },
      'pending',
    );
    expect(store.getFieldProps('f_plan').access).toBe('read_only');

    const outcome = store.handle().batch([
      {
        kind: 'access',
        overlay: { accessVersion: 20, defaultAccess: 'read_write', rules: [] },
      },
    ]);
    expect(outcome.outcome).toBe('committed');
    const committedVersion = store.accessVersion();
    const committedField = store.handle().getField('f_plan');
    expect(committedField.access).toBe('read_write');

    // A newly stated context root forces a re-open while no host access prop takes ownership.
    store.configure({ context: { visit_sequence: 4 } });

    expect(store.handle().getField('f_plan')).not.toBe(committedField);
    expect(store.getFieldProps('f_plan').access).toBe('read_write');
    expect(store.accessVersion()).toBe(committedVersion);
  });
});

describe('a batch that moves a session input beside a user write', () => {
  it('stages the user write and applies the environment only on commit', () => {
    const store = openPending();
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });
    const pass = store.lastPass();

    const outcome = store.handle().batch([
      { kind: 'env', env: { tier: 'server' } },
      { kind: 'value', ref: { fieldId: 'f_plan' }, value: 'gold', origin: 'user' },
    ]);

    expect(outcome.outcome).toBe('queued');
    expect(proposals).toHaveLength(1);
    expect(proposals[0]?.binding).toEqual({ fieldId: 'f_plan' });
    expect(store.handle().getState().pendingProposal).toEqual({
      sequence: proposals[0]?.sequence,
      binding: proposals[0]?.binding,
    });
    // Nothing was written and no pass ran: the environment is not in committed state yet.
    expect(store.handle().getValues()['f_plan']).toBe('bronze');
    expect(serverStatus(store)).toBe('DEFERRED');
    expect(store.lastPass()).toBe(pass);

    const [proposal] = proposals;
    if (proposal === undefined) throw new Error('the mixed write was not staged');
    expect(store.handle().applyProposal(proposal).outcome).toBe('committed');
    expect(store.handle().getValues()['f_plan']).toBe('gold');
    expect(serverStatus(store)).toBeUndefined();
  });
});

describe('a write that waits for confirmation', () => {
  it('retires a stated refusal when the pending user write commits', async () => {
    const store = openPending();
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });
    await store.handle().handleSubmit(() => undefined);
    store.handle().setValue('f_plan', 'gold');
    const [pending] = proposals;
    if (pending === undefined) throw new Error('the write was not staged');

    expect(store.handle().applyProposal(pending).outcome).toBe('committed');

    expect(store.handle().getValues()['f_plan']).toBe('gold');
    expect(store.getFormSummary()).toMatchObject({ verdictStated: false, verdictSequence: 1 });
  });

  it('leaves a stated refusal standing until the user actually edits the record', async () => {
    const store = openPending();
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });
    await store.handle().handleSubmit(() => undefined);
    const refused = store.getFormSummary();
    expect(refused.verdictStated).toBe(true);

    store.handle().setValue('f_plan', 'gold');
    expect(store.getFormSummary().pendingProposal).toBeDefined();
    // Nothing was written, so the sentence the user was told still describes the record.
    expect(store.getFormSummary()).toMatchObject({
      verdictStated: true,
      verdictSequence: refused.verdictSequence,
    });

    const [pending] = proposals;
    if (pending === undefined) throw new Error('the write was not staged');
    store.handle().discardProposal(pending);
    // Declining a proposal writes nothing either: only a commit retires the announcement.
    expect(store.getFormSummary().verdictStated).toBe(true);
  });
});
