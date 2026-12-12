/**
 * The unified dataset bounds, stated once and shared with the compiler.
 *
 * A host parses untrusted table text through the closed reader while the compiler compiles the
 * same documents from authoring tools, so both doors must refuse the same oversized table rather
 * than two near-identical ceilings that can drift apart. The compiler imports this contract to
 * derive its `MAX_DATASET_*` constants rather than maintaining a second copy. These bounds sit
 * on `./lookup` rather than the root because they describe datasets alone, and a rule-only host
 * must not pay for a door it never opens.
 */

/** The four bounds shared by dataset compiler and runtime front-ends. */
export interface DatasetLimits {
  /** The bound on dataset input text, in UTF-8 bytes. */
  readonly maxInputBytes: number;
  /** The bound on dataset data rows (`lookup` / `decision_table`) or entries (`set` `values`). */
  readonly maxRows: number;
  /** The bound on logical table columns, reserved columns included. */
  readonly maxColumns: number;
  /** The bound on one scalar string cell or value, in UTF-8 bytes. */
  readonly maxCellBytes: number;
}

/** The authoritative numeric bounds for dataset compiler and runtime consumers. */
export const DATASET_LIMITS: DatasetLimits = Object.freeze({
  maxInputBytes: 16 * 1024 * 1024,
  maxRows: 50_000,
  maxColumns: 256,
  maxCellBytes: 64 * 1024,
});
