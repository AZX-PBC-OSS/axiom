/**
 * The derived facts a session has already handed out, keyed so a repeated read costs a map
 * lookup instead of a rebuild.
 *
 * Two caches live here, both keyed by identity rather than by value so the work behind them is
 * paid once. The per-binding snapshot cache returns the same frozen object while the form entry
 * it was built from is the committed object: a container entry that did not move cannot state a
 * different snapshot, and rebuilding one would walk and freeze every row to answer the same fact.
 * The identity memo seals a report body, or freezes a session-write list, once per committed
 * object, which keeps a per-keystroke derivation off a canonicalisation and hash.
 *
 * Nothing here imports `create-engine.ts`: the session passes its committed state in. The
 * declared-field resolver `fieldOf` lives here for the same reason the cache does: a read of an
 * undeclared field is refused identically by the snapshot cache and by the explanation door.
 */

import { AxiomError } from '../../model/errors.js';
import { fieldKey } from '../access/projection.js';
import type { FormFieldState } from '../state/field-state.js';
import type { SessionState } from './session.js';
import {
  absentRowSnapshot,
  addresses,
  fieldIndex,
  refOfBindingKey,
  sameData,
  snapshotOf,
} from './snapshot.js';
import type { EngineFieldState } from './snapshot.js';

/**
 * Which answer a read gives when the record does not address the requested row.
 *
 * `throw` is a caller asking a question about a binding that does not exist; `state` is a control
 * painting an answer about a row that has gone.
 */
type AbsentBindingPolicy = 'state' | 'throw';

/** One binding's snapshot beside the derived entry it was built from. */
interface CachedBindingSnapshot {
  readonly field: FormFieldState;
  readonly snapshot: EngineFieldState;
}

/** The field entry one identifier names, refusing one the artifact does not declare. */
export function fieldOf(state: SessionState, fieldId: string): FormFieldState {
  const field = fieldIndex(state.form).get(fieldId);
  if (field === undefined) {
    throw new AxiomError('ENGINE_ERROR', `no field is named ${fieldId}`, fieldId);
  }
  return field;
}

/** Remembers, per binding, the snapshot object a control already holds. */
export interface FieldSnapshotCache {
  /**
   * One binding's derived state, with the absent arm chosen by `absent`.
   *
   * `getField` refuses a row the record does not address — that is a caller's mistake and the
   * explanation door keeps the same rule. `getFieldOrAbsent` answers the absent binding instead,
   * because a control can outlive its row and a read is not the place to refuse what the record
   * did. Both share this cache and the identity rule, so the two doors cannot disagree about a
   * binding that does exist.
   */
  read(
    state: SessionState,
    fieldId: string,
    rowKey: string | number | undefined,
    absent: AbsentBindingPolicy,
  ): EngineFieldState;
  /** Forgets the cached snapshots whose binding no longer names a row of committed state. */
  prune(state: SessionState): void;
}

/** Opens the per-binding snapshot cache one session owns. */
export function createFieldSnapshotCache(): FieldSnapshotCache {
  const snapshots = new Map<string, CachedBindingSnapshot>();

  const read = (
    state: SessionState,
    fieldId: string,
    rowKey: string | number | undefined,
    absent: AbsentBindingPolicy,
  ): EngineFieldState => {
    const field = fieldOf(state, fieldId);
    const key = fieldKey(rowKey === undefined ? { fieldId } : { fieldId, rowKey });
    // A derived entry is reused across every pass its facts survive, so its identity is the
    // snapshot's validity: a container entry that did not move cannot state a different
    // snapshot, and rebuilding one would walk and freeze every row to answer the same fact.
    const cached = snapshots.get(key);
    if (cached !== undefined && cached.field === field) return cached.snapshot;
    let candidate = snapshotOf(field, rowKey);
    if (candidate === undefined) {
      if (rowKey === undefined || absent === 'throw') {
        throw new AxiomError(
          'ENGINE_ERROR',
          `no row ${String(rowKey)} is addressed by ${fieldId}`,
          fieldId,
        );
      }
      candidate = absentRowSnapshot(field, rowKey);
    }
    if (cached !== undefined && rowKey !== undefined && sameData(cached.snapshot, candidate)) {
      // Re-deriving a member states a new row entry per row, so a sibling's write replaces
      // this row's entry object even when this row's facts are untouched. The binding is the
      // same fact, so the snapshot a control already holds stays the delivered object; the
      // fresh entry is cached beside it so the compare happens once, not once per read.
      snapshots.set(key, { field, snapshot: cached.snapshot });
      return cached.snapshot;
    }
    snapshots.set(key, { field, snapshot: candidate });
    return candidate;
  };

  return {
    read,
    prune: (state: SessionState): void => {
      for (const key of [...snapshots.keys()]) {
        if (!addresses(state.form, refOfBindingKey(key))) snapshots.delete(key);
      }
    },
  };
}

/**
 * Memoises one derivation per body identity.
 *
 * The caller's body is an object the session replaces on each commit, so identity is exactly the
 * lifetime of the derived value and no explicit invalidation can disagree with it.
 */
export function createIdentityMemo<TBody extends object, TValue>(
  build: (body: TBody) => TValue,
): (body: TBody) => TValue {
  let entry: { readonly body: TBody; readonly value: TValue } | undefined;
  return (body: TBody): TValue => {
    if (entry?.body !== body) entry = { body, value: build(body) };
    return entry.value;
  };
}
