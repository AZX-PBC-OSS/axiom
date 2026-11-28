import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { contentDigest, contentDigestLines } from '../tools/content-digest.js';

/**
 * A hang guard for the content-digest tool child, never a latency budget.
 *
 * The child is `pnpm exec tsx tools/content-digest.ts`, which starts a package manager and
 * transpiles the tool's module graph before it prints: O(tool graph), not O(fixture). The
 * assertions here read what the child printed or the exit code it returned; none compares
 * elapsed time. The budget is stated on the child as well as the case because `execFileSync`
 * blocks the worker's event loop, so a test timeout alone cannot interrupt it.
 */
const HANG_GUARD_MS = 60_000;
vi.setConfig({ testTimeout: HANG_GUARD_MS });

/**
 * The digest the escrow proof compares two extractions of one archive with: ordering by
 * relative path, exclusion of what never counts as content, and determinism — the same
 * bytes under the same names digest the same, different bytes do not.
 */

const ROOT = mkdtempSync(join(tmpdir(), 'content-digest-'));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));
const REPOSITORY = join(import.meta.dirname, '..');

function write(relativePath: string, content: string): void {
  const full = join(ROOT, relativePath);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

/** The tool as the escrow script runs it: `tsx tools/content-digest.ts <directory>`, stdout read. */
function digestPrinted(directory?: string): string {
  return execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      join(REPOSITORY, 'tools', 'content-digest.ts'),
      ...(directory === undefined ? [] : [directory]),
    ],
    {
      cwd: REPOSITORY,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: HANG_GUARD_MS,
    },
  ).trim();
}

function exitStatusOf(run: () => unknown): number | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return (error as { status?: number }).status;
  }
}

write('a.txt', 'a\n');
write('b/c.txt', 'c\n');
write('b/d.txt', 'd\n');
write('scratch.tsbuildinfo', 'stale build state\n');

describe('the content digest', () => {
  it('lists one sorted line per file, relative path and bytes only', () => {
    const lines = contentDigestLines(ROOT);
    expect(lines).toHaveLength(4);
    expect(lines.map((line) => line.split('  ')[1])).toEqual([
      'a.txt',
      join('b', 'c.txt'),
      join('b', 'd.txt'),
      'scratch.tsbuildinfo',
    ]);
  });

  it('excludes what an argument names, by member or by pattern', () => {
    const withExcludes = contentDigest(ROOT, ['scratch.tsbuildinfo']);
    const bare = contentDigest(ROOT);
    expect(withExcludes).not.toBe(bare);
    expect(contentDigestLines(ROOT, ['*.tsbuildinfo'])).toHaveLength(3);
  });

  it('never includes node_modules or .git, excluded or not', () => {
    write('node_modules/left-pad/index.js', 'dependency\n');
    write('.git/HEAD', 'ref\n');
    expect(contentDigestLines(ROOT, [])).toHaveLength(4);
    expect(contentDigestLines(ROOT, ['node_modules'])).toHaveLength(4);
  });

  it('is deterministic and content-sensitive', () => {
    const before = contentDigest(ROOT);
    expect(contentDigest(ROOT)).toBe(before);
    write('b/c.txt', 'changed\n');
    expect(contentDigest(ROOT)).not.toBe(before);
  });

  it('orders the lines by relative path, not by the order the tree was walked', () => {
    const root = mkdtempSync(join(tmpdir(), 'content-digest-order-'));
    try {
      mkdirSync(join(root, 'a'));
      writeFileSync(join(root, 'a', 'b.js'), 'b\n', 'utf8');
      writeFileSync(join(root, 'a.js'), 'a\n', 'utf8');
      // A directory named `a` walks before the file `a.js`; the digest's stated order is the
      // sorted relative path, so the composition must not depend on the walk.
      expect(contentDigestLines(root).map((line) => line.split('  ')[1])).toEqual([
        'a.js',
        join('a', 'b.js'),
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('prints the digest of a named directory, and refuses to print nothing', () => {
    const first = mkdtempSync(join(tmpdir(), 'content-digest-cli-a-'));
    const second = mkdtempSync(join(tmpdir(), 'content-digest-cli-b-'));
    try {
      writeFileSync(join(first, 'f.txt'), 'one\n', 'utf8');
      writeFileSync(join(second, 'f.txt'), 'two\n', 'utf8');
      // The escrow script compares the two printed digests with `cmp`, so a tool that printed
      // nothing would make every extraction equal: the output is the proof, and it is the
      // library's digest, not a second implementation of it.
      expect(digestPrinted(first)).toBe(contentDigest(first));
      expect(digestPrinted(second)).not.toBe(digestPrinted(first));
      expect(exitStatusOf(() => digestPrinted())).toBe(2);
      // The other refusal branch: a path that cannot be read exits non-zero rather than
      // printing an empty line the escrow's `cmp` would compare as equal.
      expect(exitStatusOf(() => digestPrinted(join(first, 'no-such-directory')))).toBe(1);
    } finally {
      rmSync(first, { recursive: true, force: true });
      rmSync(second, { recursive: true, force: true });
    }
  });

  it('digests an empty directory as the empty content', () => {
    const empty = mkdtempSync(join(tmpdir(), 'content-digest-empty-'));
    try {
      expect(contentDigest(empty)).toBe(
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      );
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});
