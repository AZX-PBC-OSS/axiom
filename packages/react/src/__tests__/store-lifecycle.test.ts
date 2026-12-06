import { describe, expect, it } from 'vitest';
import type { WriteProposal } from '../form-store.js';
import { openPending } from './pending-proposal-fixture.js';

/**
 * An unmounted session's retired confirmation is still committable.
 *
 * `FormStore.unmount` retires the pending proposal, and `pending-proposal.test.ts` pins that
 * `getState().pendingProposal` is then undefined. `discardProposal` goes further and marks the
 * candidate declined, which is what makes a later `applyProposal` write nothing. The case asks
 * whether unmount leaves the same guarantee, because the same proposal object is the one the
 * host still holds from the `onWriteProposed` callback.
 */

function staged(store: ReturnType<typeof openPending>): WriteProposal {
  const proposals: WriteProposal[] = [];
  store.interceptWrites((proposal) => {
    proposals.push(proposal);
  });
  store.handle().setValue('f_plan', 'gold');
  const [pending] = proposals;
  if (pending === undefined) throw new Error('the write was not staged');
  return pending;
}

describe('a confirmation the session retired', () => {
  it('writes nothing and publishes nothing when the store has unmounted', () => {
    const store = openPending();
    const pending = staged(store);
    const before = store.handle().getValues();
    let publishes = 0;
    store.observePublishes(() => {
      publishes += 1;
    });

    store.unmount();
    expect(store.handle().getState().pendingProposal).toBeUndefined();
    const afterUnmount = publishes;

    expect(store.handle().applyProposal(pending).outcome).toBe('refused');
    expect(store.handle().getValues()).toEqual(before);
    expect(publishes).toBe(afterUnmount);
  });

  it('refuses cleanly and commits nothing when a plain proposal is applied after unmount', () => {
    const store = openPending();
    const before = store.handle().getValues();
    const proposed = store
      .handle()
      .propose([{ kind: 'value', ref: { fieldId: 'f_flag' }, value: 'after', origin: 'user' }]);
    if (proposed.outcome === 'refused') throw new Error('the proposal was refused');

    let publishes = 0;
    store.observePublishes(() => {
      publishes += 1;
    });

    store.unmount();
    const afterUnmount = publishes;
    const outcome = store.handle().applyProposal(proposed);
    expect(outcome).toEqual({
      outcome: 'refused',
      code: 'STALE_BASIS',
      basis: proposed.candidate.basis,
    });
    expect(store.handle().getValues()).toEqual(before);
    expect(publishes).toBe(afterUnmount);
  });
});
