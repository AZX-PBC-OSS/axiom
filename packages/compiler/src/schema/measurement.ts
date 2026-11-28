/**
 * The metaschema validations this process has performed.
 *
 * A measurement hook, never an input: no decision reads it. One authored-document check is one
 * validation, however many times the validator is asked to retry a document it cannot walk
 * exhaustively — the retry is the same check, not a second one. A compile validates the authored
 * document once and the emitted artifact once, so a dispatch costs two; a store that checks the
 * same authored document again first spends three, and the count makes that visible where a
 * stopwatch cannot. The hook lives beside the validator rather than in it so a caller reads the
 * count without importing the validator library's types.
 */
let validationCount = 0;

/** Records one metaschema validation. */
export function noteMetaschemaValidation(): void {
  validationCount += 1;
}

/** The number of metaschema validations since the process started. */
export function metaschemaValidations(): number {
  return validationCount;
}

/**
 * The writer pairs the duplicate-writer check has inspected.
 *
 * A measurement hook, never an input. The check indexes the writers it has already seen by the
 * declaration each one writes and by the declarations above it, so one writer is a handful of
 * map hits; counting the writers it visits is how a test states the check is linear in them
 * rather than the writers squared.
 */
let writerComparisonCount = 0;

/** Records one writer the duplicate-writer check inspected. */
export function noteWriterComparison(): void {
  writerComparisonCount += 1;
}

/** The writers the duplicate-writer check inspected since the process started. */
export function writerComparisons(): number {
  return writerComparisonCount;
}
