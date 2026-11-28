// @vitest-environment jsdom
import { expect, it } from 'vitest';
import {
  applyOperation,
  checkAfter,
  openStoreSession,
  snapshotOf,
} from '../../support/store-replay.js';
import type { StoreOp } from '../../support/store-replay.js';

/**
 * The first replay of a proposal applied through the handle, shrunk by the systematic run at
 * seed 20261124.
 *
 * An applied proposal writes the value it derived and nothing else, exactly as a keystroke does.
 * Runs through the published `@azx-pbc/axiom-react` (`FormProvider`, `useFormHandle`, `useField`)
 * door so the root regression exercises the same built surface a host mounts.
 */
it('replays generated FormStore operations hold the session invariants', async () => {
  const session = openStoreSession();
  try {
    const ops: readonly StoreOp[] = [{ kind: 'applyName', value: '' }];
    for (const op of ops) {
      const before = snapshotOf(session);
      await applyOperation(session, op);
      checkAfter(session, op, before);
    }

    // Releasing the mounted field listeners must leave no `f_name` binding subscribed.
    session.unmountFieldListeners();
    session.clearTraces();
    await applyOperation(session, { kind: 'setName', value: 'after-unmount' });
    expect(session.recentBindings(), 'the replay left a subscription behind').not.toContain(
      'f_name',
    );
  } finally {
    session.dispose();
  }
});
