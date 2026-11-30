import { readFileSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The wire primitive count is stated once.
 *
 * The tuple in `packages/runtime/src/model/types.ts` is the owner of the primitive set: the
 * metaschema enumerates the same members and the runtime's reader admits exactly them. Two
 * reader-facing pages drifted to `12` while the source said `17`, and nothing compared the
 * sentence with the tuple, so a reader was taught a set four members smaller than the one the
 * compiler accepts. This gate reads the union and refuses any document that states another count
 * or copies a different list.
 *
 * Scalar and item domains are checked with it because they are the same kind of hand-written
 * count, and they had drifted too. The item domain is now a tuple (`ITEM_PRIMITIVES`) that the
 * union derives from, so the check reads the tuple: a union read from a derived alias would be
 * empty, and an empty list would compare equal to anything.
 */

const ROOT = join(import.meta.dirname, '..', '..');
const TYPES = join(ROOT, 'packages', 'runtime', 'src', 'model', 'types.ts');

/**
 * The members of `export type Name = 'a' | 'b';` in a source file or a fenced copy of it.
 *
 * A missing declaration is a failure, not an empty list: a renamed union would otherwise make
 * every comparison below vacuous.
 */
function unionMembers(source: string, name: string): readonly string[] {
  const marker = `export type ${name} =`;
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`no ${name} declaration`);
  const end = source.indexOf(';', start + marker.length);
  if (end < 0) throw new Error(`${name} declaration has no terminator`);
  return [...source.slice(start + marker.length, end).matchAll(/'([a-z_]+)'/g)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );
}

/**
 * The members of `export const Name = ['a', 'b'] as const;` in a source file.
 *
 * A missing tuple is a failure for the same reason a missing union is: `ItemPrimitive` is derived
 * from `ITEM_PRIMITIVES` (`(typeof ITEM_PRIMITIVES)[number]`), so reading the alias would answer
 * an empty list and every comparison below would pass without checking a member.
 */
function tupleMembers(source: string, name: string): readonly string[] {
  const marker = `export const ${name} = [`;
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`no ${name} tuple`);
  const end = source.indexOf('] as const', start);
  if (end < 0) throw new Error(`${name} tuple has no terminator`);
  return [...source.slice(start + marker.length, end).matchAll(/'([a-z_]+)'/g)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );
}

const TYPES_SOURCE = readFileSync(TYPES, 'utf8');
const PRIMITIVES = unionMembers(TYPES_SOURCE, 'Primitive');
const SCALARS = unionMembers(TYPES_SOURCE, 'ScalarPrimitive');
const ITEMS = tupleMembers(TYPES_SOURCE, 'ITEM_PRIMITIVES');

/** Every Markdown page under `directory`, repository-relative and sorted. */
function markdownUnder(directory: string): readonly string[] {
  const found: string[] = [];
  for (const entry of readdirSync(join(ROOT, directory), { withFileTypes: true })) {
    const relative = posix.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...markdownUnder(relative));
    else if (entry.isFile() && entry.name.endsWith('.md')) found.push(relative);
  }
  return found;
}

/** The pages that teach the model, including the normative spec and the root README. */
const DOCUMENTED_PAGES = [
  'README.md',
  'spec/semantics/model-v1.md',
  ...markdownUnder('docs'),
].toSorted();

/** The numerals a page may spell a count with, up to the largest set a doc could plausibly state. */
const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
};

/**
 * A count claim: `17 wire primitives`, `the seventeen wire primitives`, or
 * `Twelve released wire primitives`. The adjective is optional because both pages use one.
 */
const COUNT_CLAIM = new RegExp(
  `\\b(\\d+|${Object.keys(NUMBER_WORDS).join('|')})\\s+(?:first-class\\s+|released\\s+)?wire primitives\\b`,
  'gi',
);

/** The 1-based line a match starts on, so a failure names the reader's line. */
function lineOf(text: string, index: number): number {
  return text.slice(0, index).split('\n').length;
}

/** One page as the scanner sees it. A fixture makes the refusal testable. */
interface DocFile {
  readonly path: string;
  readonly text: string;
}

/** Every count claim whose number is not the tuple's length. */
function countProblems(files: readonly DocFile[]): readonly string[] {
  const problems: string[] = [];
  for (const file of files) {
    for (const match of file.text.matchAll(COUNT_CLAIM)) {
      const stated = NUMBER_WORDS[(match[1] ?? '').toLowerCase()] ?? Number(match[1]);
      if (stated !== PRIMITIVES.length) {
        problems.push(
          `${file.path}:${String(lineOf(file.text, match.index))} states "${match[0]}", but types.ts declares ${String(PRIMITIVES.length)}`,
        );
      }
    }
  }
  return problems;
}

/** One backticked member list, in the order the page states it. */
function backtickedMembers(text: string): readonly string[] {
  return [...text.matchAll(/`([a-z_]+)`/g)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );
}

describe('the wire primitive count', () => {
  it('reads the same seventeen members from the tuple the runtime declares', () => {
    // The count is not the point by itself: this is the set every page below must copy.
    expect(PRIMITIVES).toEqual([
      'string',
      'boolean',
      'integer',
      'decimal',
      'money',
      'date',
      'instant',
      'time',
      'media_ref',
      'signature_ref',
      'timeslot',
      'quantity',
      'duration',
      'address',
      'coordinate',
      'record',
      'array',
    ]);
  });

  it('states that count wherever a documented page states a wire-primitive count', () => {
    const pages = DOCUMENTED_PAGES.map((path) => ({
      path,
      text: readFileSync(join(ROOT, path), 'utf8'),
    }));
    // A scan that reached no page would pass the comparison without checking a sentence.
    expect(pages.length).toBeGreaterThan(20);
    expect(countProblems(pages)).toEqual([]);
  });

  it.each([
    {
      label: 'a digit count',
      text: 'The 12 wire primitives are closed.',
      claim: '12 wire primitives',
    },
    {
      label: 'a spelled count',
      text: '**Twelve released wire primitives** — each has one spelling.',
      claim: 'Twelve released wire primitives',
    },
  ])('refuses $label that disagrees with the tuple', ({ text, claim }) => {
    expect(countProblems([{ path: 'docs/planted.md', text: `# Planted\n\n${text}\n` }])).toEqual([
      `docs/planted.md:3 states "${claim}", but types.ts declares ${String(PRIMITIVES.length)}`,
    ]);
  });

  it('enumerates exactly the tuple on the capabilities row', () => {
    const text = readFileSync(join(ROOT, 'docs', 'capabilities.md'), 'utf8');
    const claim = /wire primitives\*\*\s*[:—-]\s*([^.—\n]+)/.exec(text);
    expect(claim, 'docs/capabilities.md states no wire-primitives row').not.toBeNull();
    expect(backtickedMembers(claim?.[1] ?? '')).toEqual(PRIMITIVES);
  });

  it('copies the tuple and the two narrower domains on the layers page', () => {
    const text = readFileSync(join(ROOT, 'docs', 'architecture', 'layers.md'), 'utf8');
    expect(unionMembers(text, 'Primitive')).toEqual(PRIMITIVES);
    expect(unionMembers(text, 'ScalarPrimitive')).toEqual(SCALARS);
    expect(unionMembers(text, 'ItemPrimitive')).toEqual(ITEMS);
  });

  it('reads a non-empty item tuple, so the comparisons above cannot pass vacuously', () => {
    expect(ITEMS).toEqual([
      'string',
      'integer',
      'decimal',
      'money',
      'date',
      'media_ref',
      'quantity',
      'duration',
    ]);
  });

  it('counts the scalar and item domains at the lengths their unions declare', () => {
    const text = readFileSync(join(ROOT, 'docs', 'architecture', 'layers.md'), 'utf8');
    const row = /wire primitives, the (\d+) scalar and (\d+) item domains/.exec(text);
    expect(row, 'docs/architecture/layers.md states no scalar/item count').not.toBeNull();
    expect(Number(row?.[1])).toBe(SCALARS.length);
    expect(Number(row?.[2])).toBe(ITEMS.length);
  });
});
