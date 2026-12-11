import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { announce, assertAsyncProperty } from '../../../../test/support/systematic.js';
import {
  applyOperation,
  checkAfter,
  openStore,
  snapshotOf,
  storeOpArbitrary,
} from './store-machine.js';
import type { StoreOp } from './store-machine.js';

/**
 * The `FormStore` state machine.
 *
 * Four invariants, each about a fact a session owns rather than a fact a record does:
 *
 * - a value moves only when an operation names it, and a refused operation moves nothing;
 * - dirty is exactly "some value differs from the baseline", never a separate history;
 * - touched only grows within a session and a `reset` starts a new one;
 * - every subscription released leaves no count behind, and unmount does not throw.
 *
 * **What is excluded, and why.** The brief names `undo`/`redo`. `FormStore` exposes no such
 * operation: the runtime engine has no history, and the builder's undo stack is the authoring
 * store's, not a form session's. The session's one rewind is `reset`, which re-baselines from
 * a record, and that is the operation this machine models. Inventing an undo stack here would
 * test a surface the package does not ship.
 *
 * `exportSubmission` is not an operation in the model; it is checked after every step by the
 * fourth invariant in `checkAfter`: the exported value is never a value the record does not
 * hold, because `projectSubmission` may omit but never invent.
 */

const REGRESSION_IMPORTS = [
  'import {',
  '  applyOperation,',
  '  checkAfter,',
  '  openStore,',
  '  snapshotOf,',
  "} from '../../../packages/react/src/__tests__/store-machine.js';",
  "import type { StoreOp } from '../../../packages/react/src/__tests__/store-machine.js';",
];

beforeAll(() => {
  announce('store-state-machine');
});

describe('the FormStore state machine', () => {
  it('moves values only on an operation and keeps dirty, touched and subscriptions honest', {
    timeout: 300_000,
  }, async () => {
    await assertAsyncProperty({
      name: 'generated FormStore operations hold the session invariants',
      area: 'store',
      arbitrary: fc.array(storeOpArbitrary, { maxLength: 12 }),
      render: (ops) => JSON.stringify(ops),
      async: true,
      imports: REGRESSION_IMPORTS,
      regression: (ops) =>
        [
          'const store = openStore();',
          // The annotation is what keeps the replayed literals `StoreOp`s: a bare array of parsed
          // JSON widens every `kind` to `string`, so the generated case would not typecheck.
          `const ops: readonly StoreOp[] = ${JSON.stringify(ops)};`,
          'for (const op of ops) {',
          '  const before = snapshotOf(store);',
          '  await applyOperation(store, op);',
          '  checkAfter(store, op, before);',
          '}',
          // `checkAfter` carries the invariants; this states the one a replay can check about
          // the session itself, and gives the case an assertion the lint gate can see.
          "expect(store.subscriptionCount('f_name'), 'the replay left a subscription behind').toBe(0);",
        ].join('\n'),
      predicate: async (ops: readonly StoreOp[]) => {
        const store = openStore();
        const releases = [
          store.subscribe('f_name', () => undefined),
          store.subscribe('f_rows', () => undefined),
          store.subscribeForm(() => undefined),
          store.subscribeArray('f_rows', () => undefined),
        ];
        try {
          let touched = new Set(store.getFormSummary().touchedFields);
          for (const op of ops) {
            const before = snapshotOf(store);
            const firstBefore = store.getArrayView('f_rows').rows[0];
            const previous = touched;
            await applyOperation(store, op);
            checkAfter(store, op, before);

            const firstAfter = store.getArrayView('f_rows').rows[0];
            if (op.kind === 'renameFirst' && firstBefore !== undefined) {
              expect(
                firstAfter?.renderKey,
                `renameFirst changed renderKey while renaming ${String(firstBefore.rowKey)} to ${op.key}`,
              ).toBe(firstBefore.renderKey);
            }

            const current = store.getFormSummary().touchedFields;
            const currentSet = new Set(current);
            if (op.kind === 'reset') {
              expect(current, 'reset did not start a new touched set').toEqual([]);
            } else if (
              op.kind === 'removeFirst' &&
              firstBefore !== undefined &&
              !store
                .getArrayView('f_rows')
                .rows.some((row) => row.renderKey === firstBefore.renderKey)
            ) {
              const retiredSuffix = `@string:${String(firstBefore.rowKey)}`;
              for (const key of previous) {
                if (key.endsWith(retiredSuffix)) {
                  expect(
                    currentSet.has(key),
                    `removeFirst retained retired touched key ${key}`,
                  ).toBe(false);
                  continue;
                }
                expect(currentSet.has(key), `touched lost ${key} after ${op.kind}`).toBe(true);
              }
            } else if (
              op.kind === 'renameFirst' &&
              firstBefore !== undefined &&
              firstAfter !== undefined &&
              firstAfter.rowKey !== firstBefore.rowKey
            ) {
              const fromSuffix = `@string:${String(firstBefore.rowKey)}`;
              const toSuffix = `@string:${String(firstAfter.rowKey)}`;
              for (const key of previous) {
                const expected = key.endsWith(fromSuffix)
                  ? `${key.slice(0, -fromSuffix.length)}${toSuffix}`
                  : key;
                expect(currentSet.has(expected), `touched lost ${expected} after ${op.kind}`).toBe(
                  true,
                );
              }
            } else {
              for (const key of previous) {
                expect(currentSet.has(key), `touched lost ${key} after ${op.kind}`).toBe(true);
              }
            }
            touched = currentSet;

            // The projection is a narrowing of the record: every exported member is held.
            const currentRecord = snapshotOf(store);
            const exported = store.exportSubmission();
            expect(
              isNarrowingOf(exported, currentRecord),
              `export widened the record after ${op.kind}`,
            ).toBe(true);
            const writable = store.exportSubmission({ writableOnly: true });
            expect(
              isNarrowingOf(writable, currentRecord),
              `the writable projection widened the record after ${op.kind}`,
            ).toBe(true);
          }
        } finally {
          for (const release of releases) release();
        }
        expect(store.subscriptionCount('f_name'), 'a field subscription leaked').toBe(0);
        expect(store.subscriptionCount('f_rows'), 'a field subscription leaked').toBe(0);
        expect(() => {
          store.mount();
          store.unmount();
        }).not.toThrow();
      },
    });
  });
});

/**
 * Whether every value `narrow` states is at the same path in `full`.
 *
 * An array is compared by position and may be shorter: a projection that omits a hidden row
 * element is narrowing. A record may omit a member. Anything else must be equal.
 */
function isNarrowingOf(narrow: unknown, full: unknown): boolean {
  if (Array.isArray(narrow)) {
    if (!Array.isArray(full) || narrow.length > full.length) return false;
    return narrow.every((item, index) => isNarrowingOf(item, full[index]));
  }
  if (typeof narrow === 'object' && narrow !== null) {
    if (typeof full !== 'object' || full === null || Array.isArray(full)) return false;
    return Object.entries(narrow).every(
      ([key, value]) => Object.hasOwn(full, key) && isNarrowingOf(value, Reflect.get(full, key)),
    );
  }
  return narrow === full;
}
