/**
 * The declared bounds of the scenario-matrix CSV front-end, stated once.
 *
 * A scenario matrix is fed as a whole text document (often pasted from a spreadsheet into an
 * authoring UI or run in CI), so it enforces tight byte, row, column, and cell caps. Supporting
 * datasets (both CSV and JSON) declare their own higher unified bounds in `datasets/limits.ts`.
 *
 * The numbers are a contract, not a tuning knob: they are pinned by the scenario CSV tests, and
 * a caller that needs more must state a different, documented limit rather than raise one silently.
 */

export { exceedsUtf8Bytes, utf8Crossing } from '../ingest/utf8.js';

/** The 8 MiB bound on the input text, in UTF-8 bytes. */
export const MAX_INPUT_BYTES: number = 8 * 1024 * 1024;
/** The bound on data rows. */
export const MAX_DATA_ROWS: number = 1_000;
/** The bound on columns, header included. */
export const MAX_COLUMNS: number = 256;
/** The bound on one decoded cell, in UTF-8 bytes. */
export const MAX_CELL_BYTES: number = 64 * 1024;
