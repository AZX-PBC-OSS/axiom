import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { fixtureDirectory } from '../fixtures.js';

/**
 * The regenerator's byte gate, in the direction that matters.
 *
 * `checkFixtures` exists to notice that the published command line no longer emits the bytes a
 * fixture commits, so a compiler change cannot land silently against a stale `artifact.json`. Its
 * accepting direction is proved by the harness run; this file proves the refusing one by moving
 * one committed file's bytes, which is exactly the state a stale copy is in. `readFileSync` is
 * doubled — it is the boundary the comparison reads — and every other read is answered as the
 * file system holds it, so the run still spawns the real command line seven times.
 */

/** The committed files whose bytes have moved for the case under test. */
const moved = new Set<string>();

// A worker keeps one mock registry across files when isolation is off. Resetting the module
// graph around `doMock` keeps earlier cached modules from shadowing the mock and hands the real
// module to whatever runs next.
afterAll(() => {
  vi.doUnmock('node:fs');
  vi.resetModules();
});

vi.resetModules();
vi.doMock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    readFileSync: (file: string, options?: 'utf8') => {
      const content =
        options === 'utf8' ? actual.readFileSync(file, 'utf8') : actual.readFileSync(file);
      if (!moved.has(path.resolve(file))) return content;
      return typeof content === 'string'
        ? `${content} `
        : Buffer.concat([content, Buffer.from(' ')]);
    },
  };
});

const { checkFixtures } = await import('../build-fixtures.js');

afterEach(() => {
  moved.clear();
});

describe('the fixture regenerator', () => {
  it('finds the committed files current when nothing has moved', async () => {
    expect(await checkFixtures()).toEqual([]);
  }, 120_000);

  it('reports the committed file the command line no longer reproduces', async () => {
    moved.add(path.resolve(fixtureDirectory('signup'), 'artifact.json'));
    const problems = await checkFixtures();
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(
      /signup\/artifact\.json: committed [0-9a-f]{64}, the command line now emits [0-9a-f]{64}/u,
    );
  }, 120_000);
});
