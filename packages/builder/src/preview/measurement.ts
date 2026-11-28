/**
 * Measurement hooks for the preview's compile.
 *
 * A preview compiles the draft's single-locale source once, unless the store's candidate gate
 * already compiled that exact document and filed its artifact. The count is how a test states
 * that, as a count rather than a stopwatch. The spelling follows the runtime's `wireValidations`
 * and `restrictedCanonicalizations`.
 */
let compiles = 0;

/** Records one compile the preview performed. */
export function notePreviewCompile(): void {
  compiles += 1;
}

/** The compiles the preview performed since the process started. */
export function previewCompiles(): number {
  return compiles;
}
