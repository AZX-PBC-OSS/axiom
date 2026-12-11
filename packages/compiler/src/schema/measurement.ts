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

/**
 * The owner and candidate checks the `propertyNames` fold has performed.
 *
 * A measurement hook, never an input. Indexing `propertyNames` children once by parent location
 * and keyword location keeps folding linear in the error list; counting the visits lets a test
 * prove linear scaling without a wall-clock assertion.
 */
let propertyNameFoldVisitCount = 0;

/** Records one entry or owner check visited while folding `propertyNames` errors. */
export function notePropertyNameFoldVisit(): void {
  propertyNameFoldVisitCount += 1;
}

/** The visits the `propertyNames` fold performed since the process started. */
export function propertyNameFoldVisits(): number {
  return propertyNameFoldVisitCount;
}

/**
 * The reasons, wrappers, member spellings, union branches and union reasons the cascade collapse
 * visited.
 *
 * A measurement hook, never an input. The collapse indexes its causes, its member-refusing
 * wrappers and its failing unions once, so one wide failure costs visits linear in the reasons it
 * produced; counting them is how a test states that without a wall-clock assertion.
 */
let cascadeCollapseVisitCount = 0;

/** Records one reason, wrapper, member spelling, union branch or union reason a collapse visited. */
export function noteCascadeCollapseVisit(): void {
  cascadeCollapseVisitCount += 1;
}

/** The visits the cascade collapse made since the process started. */
export function cascadeCollapseVisits(): number {
  return cascadeCollapseVisitCount;
}
