import type { EvaluationState } from './state.js';

/**
 * The row one body is being evaluated for.
 *
 * Two facts travel together because an engine output cannot derive one from the other. The key
 * addresses the row for the engine's own bookkeeping — a denial, a handoff, a computed cell and a
 * suggestion target all name the row they concern. Whether an output may *state* that key is a
 * separate answer: a natural key is the record's own data, so a key the access answer refuses to
 * quote is one the report, the diagnostics and the derived row entries must not spell even though
 * every one of them may still decide about it (`[ACCESS-1.3.4]`, `[ACCESS-7.1.6]`).
 */
export interface CurrentRow {
  readonly key: string | number;
  /** Whether an engine output may name this row's key. */
  readonly stateable: boolean;
}

/** Binds the row in force, with whether an engine output may name it. */
export function bindRow(state: EvaluationState, key: string | number, stateable: boolean): void {
  state.currentRowKey = key;
  state.currentRowStateable = stateable;
}

/** Leaves the row in force, for a body that judges none. */
export function clearRow(state: EvaluationState): void {
  state.currentRowKey = undefined;
  state.currentRowStateable = false;
}

/** The row in force, saved so a nested body can restore the one it interrupted. */
export function saveRow(state: EvaluationState): CurrentRow | undefined {
  const key = state.currentRowKey;
  return key === undefined ? undefined : { key, stateable: state.currentRowStateable };
}

/** Restores the row one nested body interrupted. */
export function restoreRow(state: EvaluationState, saved: CurrentRow | undefined): void {
  if (saved === undefined) clearRow(state);
  else bindRow(state, saved.key, saved.stateable);
}

/**
 * The row identity an engine output may state for the row in force, or `undefined`.
 *
 * Every surface that spells a row key — a result, a diagnostic, a field reference — reads this
 * rather than {@link EvaluationState.currentRowKey}, so no one of them can state a key the others
 * withhold.
 */
export function statedRowKey(state: EvaluationState): string | number | undefined {
  const key = state.currentRowKey;
  return key !== undefined && state.currentRowStateable ? key : undefined;
}
