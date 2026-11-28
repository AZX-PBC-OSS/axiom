import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { fixtureDirectory } from '../fixtures.js';

/**
 * The three boundaries a fixture crosses before any rule reads it.
 *
 * `loadFixture` refuses to evaluate a document whose bytes are not the ones the fixture pinned,
 * whose committed dataset is not the compilation of the declared sources, or whose pinned table
 * the device does not hold. Each refusal is the reason the harness proves what it claims: a
 * regenerated artifact with a stale pin, a dataset edited by hand, or a table published past the
 * artifact's pin would otherwise evaluate as if it were the committed fixture. The file system is
 * doubled — it is the boundary these checks read — so each case presents the real corpus with one
 * committed file replaced.
 */

/** The text one read of a path must answer with, for the case under test. */
const replaced = new Map<string, string>();

// A worker keeps one mock registry across files when isolation is off. Resetting the module
// graph around `doMock` keeps earlier cached modules from shadowing the mock and hands the real
// module to whatever runs next.
afterAll(() => {
  vi.doUnmock('node:fs/promises');
  vi.resetModules();
});

vi.resetModules();
vi.doMock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    readFile: async (file: string, options?: 'utf8') => {
      const override = replaced.get(path.resolve(file));
      if (override !== undefined) {
        // A byte read is answered with bytes, so an artifact the reader hash-checks is the
        // replaced document rather than its text.
        return options === 'utf8' ? override : Buffer.from(override, 'utf8');
      }
      return options === 'utf8' ? actual.readFile(file, 'utf8') : actual.readFile(file);
    },
  };
});

const { loadFixture } = await import('../artifacts.js');

afterEach(() => {
  replaced.clear();
});

/** One committed fixture file, as the file system holds it. */
function committed(name: 'signup' | 'scheduling', file: string): string {
  return readFileSync(path.join(fixtureDirectory(name), file), 'utf8');
}

/** Replace one committed file for the reads that follow. */
function replace(name: 'signup' | 'scheduling', file: string, text: string): void {
  replaced.set(path.resolve(fixtureDirectory(name), file), text);
}

describe('the fixture reader refuses a document it cannot stand behind', () => {
  it('refuses artifact bytes that do not hash to the digest the fixture pins', async () => {
    // The bytes still parse as the same artifact: only the pin can tell the difference, which is
    // what an author who regenerates `artifact.json` and forgets `fixture.json` produces.
    replace('signup', 'artifact.json', `${committed('signup', 'artifact.json')} `);
    await expect(loadFixture('signup')).rejects.toThrow(/pinned sha256/u);
  });

  it('refuses a committed dataset that is not the compilation of the declared sources', async () => {
    const dataset = JSON.parse(committed('scheduling', 'dataset.json')) as {
      tables: { tableVersion: number }[];
    };
    const first = dataset.tables[0];
    if (first === undefined) throw new Error('the scheduling dataset holds no table');
    replace(
      'scheduling',
      'dataset.json',
      JSON.stringify({
        ...dataset,
        tables: [{ ...first, tableVersion: 99 }, ...dataset.tables.slice(1)],
      }),
    );
    await expect(loadFixture('scheduling')).rejects.toThrow(/not the compilation/u);
  });

  it('refuses an artifact whose pinned table version the device does not hold', async () => {
    // A table published past the artifact's pin: the bytes are re-pinned so the byte check
    // passes, and only readiness can see that the record would be judged against a table the
    // artifact was never checked with.
    const artifact = JSON.parse(committed('scheduling', 'artifact.json')) as {
      datasets?: { tableId: string; tableVersion: number }[];
    };
    const refs = artifact.datasets ?? [];
    if (refs.length === 0) throw new Error('the scheduling artifact pins no table');
    const repinned = JSON.stringify({
      ...artifact,
      datasets: refs.map((ref) => ({ ...ref, tableVersion: ref.tableVersion + 1 })),
    });
    replace('scheduling', 'artifact.json', repinned);
    replace(
      'scheduling',
      'fixture.json',
      JSON.stringify({
        ...(JSON.parse(committed('scheduling', 'fixture.json')) as object),
        artifactSha256: createHash('sha256').update(repinned).digest('hex'),
      }),
    );
    await expect(loadFixture('scheduling')).rejects.toThrow(/cannot answer the artifact/u);
  });
});
