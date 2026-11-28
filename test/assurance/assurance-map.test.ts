import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The assurance page maps each guarantee to the tests that would fail if the guarantee stopped
 * being true. That map is prose, so nothing checked it until this gate: a renamed test, a
 * deleted test, or a guarantee that quietly lost one of several citations left the claim
 * standing with nothing behind it.
 *
 * The gate reads `docs/architecture/assurance.md` by the structure the page itself states —
 * "Each section states one guarantee", and the paths in that section's **Evidence.**
 * paragraph are the tests that prove it — and holds every citation in both directions:
 *
 * - every path-shaped citation in an **Evidence.** paragraph resolves on disk to a test file;
 * - every test path the page names (outside a **Not evidence.** paragraph) is cited by a
 *   guarantee's Evidence paragraph, so a guarantee with several citations loses none silently;
 * - every test file in `test/assurance/`, at any depth, is named by a guarantee or declared
 *   not-evidence by the page.
 *
 * The page, not this file, decides which tests are not evidence: a file that proves the map
 * rather than a guarantee is named in a **Not evidence.** paragraph. That is why this gate
 * appears in the page's introduction instead of in an exclusion here.
 *
 * A citation is only checked when it has a directory component. The attack table names tests by
 * bare filename (`offline-no-network.test.ts`) as prose shorthand, and a bare name cannot be
 * resolved without guessing its lane — `withheld-data.test.ts`, for one, exists in two lanes.
 */

const ROOT = join(import.meta.dirname, '../..');
const DOC_PATH = 'docs/architecture/assurance.md';
const LANE = 'test/assurance';

/** One guarantee as a numbered section states it, with every test path its evidence names. */
interface Guarantee {
  readonly number: number;
  readonly heading: string;
  readonly tests: readonly string[];
}

const NUMBERED_HEADING = /^## (\d+)\. (.+)$/gmu;
/** A repository-relative test path: at least one directory, then a `.test.*` file. */
const TEST_PATH = /(?:[\w.-]+\/)+[\w.-]+\.test\.(?:tsx?|mts)(?![\w])/gu;
/** The next bold sentence that ends an evidence paragraph (`**Not claimed.**`, `**Attacks.**`). */
const NEXT_BOLD_LINE = /^\*\*/mu;
/** The end of a one-paragraph declaration: a blank line or the next bold sentence. */
const PARAGRAPH_END = /\n\s*\n|\n\*\*/u;
const EVIDENCE = '**Evidence.**';
const NOT_EVIDENCE = '**Not evidence.**';
const TEST_FILE = /\.test\.(?:ts|tsx|mts)$/u;

/** Every test path stated anywhere in the text, deduplicated. */
function testPathsIn(text: string): readonly string[] {
  return [...new Set([...text.matchAll(TEST_PATH)].map((match) => match[0]))];
}

/** The section body from its `**Evidence.**` marker to the next bold sentence that ends it. */
function evidenceOf(body: string): string {
  const markerAt = body.indexOf(EVIDENCE);
  if (markerAt === -1) return '';
  const afterMarker = body.slice(markerAt + EVIDENCE.length);
  const endAt = afterMarker.search(NEXT_BOLD_LINE);
  return endAt === -1 ? afterMarker : afterMarker.slice(0, endAt);
}

/** The test paths the page itself declares not to be evidence for a guarantee. */
function nonEvidenceIn(text: string): readonly string[] {
  const paths: string[] = [];
  let markerAt = text.indexOf(NOT_EVIDENCE);
  while (markerAt !== -1) {
    const afterMarker = text.slice(markerAt + NOT_EVIDENCE.length);
    const endAt = afterMarker.search(PARAGRAPH_END);
    paths.push(...testPathsIn(endAt === -1 ? afterMarker : afterMarker.slice(0, endAt)));
    markerAt = text.indexOf(NOT_EVIDENCE, markerAt + NOT_EVIDENCE.length);
  }
  return [...new Set(paths)];
}

function guaranteesIn(text: string): readonly Guarantee[] {
  const headings = [...text.matchAll(NUMBERED_HEADING)];
  return headings.map((heading, index) => {
    const start = (heading.index ?? 0) + heading[0].length;
    const end = headings[index + 1]?.index ?? text.length;
    return {
      number: Number(heading[1] ?? ''),
      heading: `## ${heading[1] ?? ''}. ${heading[2] ?? ''}`,
      tests: testPathsIn(evidenceOf(text.slice(start, end))),
    };
  });
}

/** Every test file under a repository-relative directory, at any depth. */
function testFilesUnder(relative: string): readonly string[] {
  return readdirSync(join(ROOT, relative), { withFileTypes: true })
    .flatMap((entry) => {
      const child = `${relative}/${entry.name}`;
      if (entry.isDirectory()) return testFilesUnder(child);
      return entry.isFile() && TEST_FILE.test(entry.name) ? [child] : [];
    })
    .sort();
}

/** Why a path is not a test file on disk, or `undefined` when it is one. */
function resolutionProblem(path: string): string | undefined {
  let stats: ReturnType<typeof statSync>;
  try {
    stats = statSync(join(ROOT, path));
  } catch {
    return 'is not on disk';
  }
  if (!stats.isFile()) return 'is not a file';
  return TEST_FILE.test(path) ? undefined : 'is not a test file';
}

const doc = readFileSync(join(ROOT, DOC_PATH), 'utf8');
const guarantees = guaranteesIn(doc);
const cited = new Set(guarantees.flatMap((guarantee) => guarantee.tests));
const declaredNotEvidence = new Set(nonEvidenceIn(doc));
const stated = testPathsIn(doc);
const laneTests = testFilesUnder(LANE);

describe('the assurance claim-to-test map', () => {
  it('numbers the guarantees as one contiguous sequence', () => {
    // The page states whatever count it states: this proves the sections are a numbered
    // sequence with no gap or repeat, not that the count reaches a constant.
    expect(guarantees).not.toEqual([]);
    expect(guarantees.map((guarantee) => guarantee.number)).toEqual(
      guarantees.map((_guarantee, index) => index + 1),
    );
  });

  it('names a test for every guarantee', () => {
    const unmapped = guarantees
      .filter((guarantee) => guarantee.tests.length === 0)
      .map((guarantee) => guarantee.heading);
    expect(unmapped).toEqual([]);
  });

  it('resolves every cited test, one citation at a time', () => {
    // Each path is checked on its own: dropping one citation from a guarantee with several
    // must fail here or in the reverse direction below, never go unnoticed until the list empties.
    const problems = guarantees.flatMap((guarantee) =>
      guarantee.tests.flatMap((path) => {
        const problem = resolutionProblem(path);
        return problem === undefined ? [] : [`${guarantee.heading} -> ${path} ${problem}`];
      }),
    );
    expect(problems).toEqual([]);
  });

  it('gives every test path the page states a guarantee that cites it', () => {
    // The reverse direction: a test the page relies on as evidence cannot lose its place in a
    // guarantee's Evidence paragraph while its name survives elsewhere on the page.
    const unresolvable = stated.flatMap((path) => {
      const problem = resolutionProblem(path);
      return problem === undefined ? [] : [`${path} ${problem}`];
    });
    expect(unresolvable).toEqual([]);
    const uncited = stated
      .filter((path) => !declaredNotEvidence.has(path) && !cited.has(path))
      .map((path) => `${path} is named on the page but no guarantee's Evidence paragraph cites it`);
    expect(uncited).toEqual([]);
  });

  it('names every test in the lane, at any depth, from a guarantee', () => {
    expect(laneTests).not.toEqual([]);
    const orphans = laneTests.filter((path) => !cited.has(path) && !declaredNotEvidence.has(path));
    expect(orphans).toEqual([]);
  });
});
