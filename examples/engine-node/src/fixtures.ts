/**
 * The four business-process fixtures, named once.
 *
 * The names and their directory are the only things the reader (`artifacts.ts`) and the
 * regenerator (`build-fixtures.ts`) share, so this module imports nothing: the builder must be
 * able to name a fixture without pulling the compiler into its process, and the reader is free
 * to import everything it needs.
 */
import path from 'node:path';

/** The four fixtures this harness proves, in the order it proves them. */
export const FIXTURE_NAMES = ['signup', 'scheduling', 'home-inspection', 'request-info'] as const;

/** One fixture's name, closed to the set the corpus carries. */
export type FixtureName = (typeof FIXTURE_NAMES)[number];

/** The repository root, found from this file rather than from a caller's depth. */
export const REPOSITORY_ROOT: string = path.resolve(import.meta.dirname, '../../..');

/** The corpus directory that holds one directory per fixture. */
export const CORPUS_DIRECTORY: string = path.join(REPOSITORY_ROOT, 'spec/corpus/business-process');

/**
 * Resolves one fixture's directory.
 *
 * The corpus is the default. A regenerator test passes a copied corpus so the authored
 * documents there can be edited and compiled without touching the committed fixtures.
 */
export type FixtureDirectoryResolver = (name: FixtureName) => string;

/** The directory one fixture's authored and compiled files live in. */
export function fixtureDirectory(name: FixtureName): string {
  return path.join(CORPUS_DIRECTORY, name);
}
