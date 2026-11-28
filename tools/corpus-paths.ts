/**
 * The corpus locations the release gates read.
 *
 * These are values rather than prose so `tools/expr-lock.ts` can check the sealed answers in a
 * clean checkout, before `tsc -b` has produced a `dist` the runtime entry resolves through.
 * Keeping them in a module with no package import is what lets the release preflight run before
 * the build.
 */

/** The registry of golden vectors, relative to the repository root. */
export const MANIFEST_PATH = 'spec/corpus/manifest.json';

/** The corpus directory the manifest's entry paths are relative to. */
export const CORPUS_ROOT = 'spec/corpus';
