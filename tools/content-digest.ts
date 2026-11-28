/**
 * One deterministic content digest for a named directory.
 *
 * The digest is the SHA-256 of the lines `"<sha256 of the file>  <relative path>"` sorted by
 * relative path, so two trees are equal exactly when they hold the same files with the same
 * bytes under the same relative paths. Sorting the finished list rather than each directory's
 * entries is what makes the order a property of the paths alone: `a.js` precedes `a/b.js`, and
 * an auditor who sorts the lines with any standard tool recomputes the same digest. Names, not
 * metadata, decide the order and the content decides the bytes — a build tree rebuilt in a
 * different directory or at a different time digests the same, which is the property the
 * escrow proof compares across two extractions of one archive. The digest of an empty
 * directory is the SHA-256 of the empty string.
 *
 * `node_modules` and `.git` are always excluded; anything else — `coverage`,
 * build-info files, scratch output — is excluded by a named argument, either a path
 * member's exact name or a `*.suffix` pattern.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { isEntryPoint } from './cli.js';

/** Directories that are never content, in any tree, without asking. */
const ALWAYS_EXCLUDED = new Set(['node_modules', '.git']);

/** Whether a relative path's members are always, or by argument, excluded. */
function isExcluded(relativePath: string, excludes: readonly string[]): boolean {
  return relativePath
    .split(sep)
    .some(
      (member) =>
        ALWAYS_EXCLUDED.has(member) ||
        excludes.some((exclude) =>
          exclude.startsWith('*.') ? member.endsWith(exclude.slice(1)) : member === exclude,
        ),
    );
}

function walk(root: string, directory: string, excludes: readonly string[]): readonly string[] {
  return readdirSync(directory)
    .sort()
    .flatMap((entry) => {
      const full = join(directory, entry);
      const relativePath = relative(root, full);
      if (isExcluded(relativePath, excludes)) return [];
      if (statSync(full).isDirectory()) return walk(root, full, excludes);
      return [relativePath];
    });
}

/** Every included file's relative path, in the one order the digest states. */
function sortedPaths(root: string, excludes: readonly string[]): readonly string[] {
  return [...walk(root, root, excludes)].sort();
}

/** The digest of one directory's content, under the given exclusions. */
export function contentDigest(root: string, excludes: readonly string[] = []): string {
  const hash = createHash('sha256');
  for (const relativePath of sortedPaths(root, excludes)) {
    hash.update(
      createHash('sha256')
        .update(readFileSync(join(root, relativePath)))
        .digest('hex'),
    );
    hash.update('  ');
    hash.update(relativePath);
    hash.update('\n');
  }
  return hash.digest('hex');
}

/** The lines the digest covers, for a test that asserts the composition, not just the sum. */
export function contentDigestLines(
  root: string,
  excludes: readonly string[] = [],
): readonly string[] {
  return sortedPaths(root, excludes).map(
    (relativePath) =>
      `${createHash('sha256')
        .update(readFileSync(join(root, relativePath)))
        .digest('hex')}  ${relativePath}`,
  );
}

/**
 * The digest of the named directory on stdout, which is how `tools/escrow-check.sh` reads it.
 *
 * A missing argument or an unreadable directory is a refusal with a non-zero exit, never an
 * empty line: the escrow compares two captured digests, and two empty captures compare equal.
 */
if (isEntryPoint(import.meta.url)) {
  const directory = process.argv[2];
  if (directory === undefined) {
    console.error('content-digest: name the directory to digest');
    process.exitCode = 2;
  } else {
    try {
      console.log(contentDigest(directory));
    } catch (error) {
      console.error(`content-digest: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    }
  }
}
