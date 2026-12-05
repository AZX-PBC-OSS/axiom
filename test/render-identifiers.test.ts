import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parse } from '@babel/parser';
import { describe, expect, it } from 'vitest';

/**
 * The renderer and its adapters carry no fixture identifier.
 *
 * Field-id prefixes are author guidance, not a grammar: nothing stops a document naming its
 * fields `a`, `b`, `c`. So "zero schema-specific UI" is a property of the code, not of the
 * spelling an author chose. This check parses the renderer, both tree adapters and both control
 * tables and refuses a *decoded* string literal equal to any identifier the committed fixtures
 * declare — the shape a document-specific branch always takes, whether as a comparison, a switch
 * case or a lookup key, and whether the literal is spelled plainly or with a Unicode escape.
 *
 * The parse is a real one. The repository pins TypeScript 7, whose published entry point exposes
 * no parser, so `@babel/parser` (MIT) reads the source: comments and regular-expression literals
 * are syntax rather than text, and every string literal arrives decoded, so `'f_\u0065mail'` is
 * the same value as `'f_email'`. A tokenizer would have to re-implement all of that.
 *
 * The planted violations below prove the check can fail. A test that only inspected clean files
 * would pass after the checker itself was broken.
 */

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '..');

/**
 * The source that must stay document-agnostic: the renderer, both tree adapters, and the two
 * control tables the adapters paint from. The DOM adapter and its control table are the published
 * `@azx-pbc/axiom-web`; the native adapter and its table stay with the React Native example. A
 * control table is where a document-specific branch would be most tempting, so it is guarded with
 * the renderer rather than beside it.
 */
const GUARDED_DIRECTORIES = [
  'packages/react/src/render',
  'packages/web/src/render',
  'packages/native/src/render',
] as const;

const GUARDED_FILES = ['packages/web/src/controls.tsx', 'packages/native/src/fields.tsx'] as const;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Every identifier one declaration tree declares, its members included. */
function identifiersOf(declarations: readonly unknown[]): readonly string[] {
  const identifiers: string[] = [];
  for (const declaration of declarations) {
    if (!isRecord(declaration)) continue;
    const fieldId = declaration['fieldId'];
    if (typeof fieldId === 'string') identifiers.push(fieldId);
    const members = declaration['fields'];
    if (Array.isArray(members)) identifiers.push(...identifiersOf(members));
  }
  return identifiers;
}

/** Every field and schema identifier the four business-process fixtures declare. */
async function fixtureIdentifiers(): Promise<readonly string[]> {
  const directory = path.join(REPOSITORY_ROOT, 'spec/corpus/business-process');
  const names = (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const identifiers: string[] = [];
  for (const name of names) {
    const source = JSON.parse(
      await readFile(path.join(directory, name, 'artifact.json'), 'utf8'),
    ) as unknown;
    if (!isRecord(source)) throw new Error(`${name}/artifact.json is not an object`);
    const schemaId = source['schemaId'];
    if (typeof schemaId !== 'string') throw new Error(`${name}/artifact.json declares no schemaId`);
    identifiers.push(schemaId);
    const fields = source['fields'];
    if (!Array.isArray(fields)) throw new Error(`${name}/artifact.json declares no fields`);
    identifiers.push(...identifiersOf(fields));
  }
  return identifiers;
}

/**
 * Every `.ts`/`.tsx` file under one directory, nested ones included.
 *
 * Recursive on purpose: an adapter split into `render/dom/section.tsx` is a move, not a new
 * exemption, and a walk that read only the top level would leave it unscanned while a file list
 * of what it did read still looked complete.
 */
export async function sourcesUnder(directory: string): Promise<readonly string[]> {
  const files: string[] = [];
  const walk = async (current: string): Promise<void> => {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const entryPath = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(entryPath);
      else if (entry.isFile() && /\.tsx?$/.test(entry.name)) files.push(entryPath);
    }
  };
  await walk(directory);
  return files.sort();
}

/** Every file the renderer and its adapters are written in, directories expanded. */
async function guardedSources(): Promise<readonly string[]> {
  const files: string[] = [];
  for (const directory of GUARDED_DIRECTORIES) {
    files.push(...(await sourcesUnder(path.join(REPOSITORY_ROOT, directory))));
  }
  for (const file of GUARDED_FILES) files.push(path.join(REPOSITORY_ROOT, file));
  return files.sort();
}

/** One string literal in a source file that spells a fixture identifier. */
export interface IdentifierLiteral {
  readonly file: string;
  readonly line: number;
  readonly identifier: string;
}

/** The node shapes this walk reads, without pulling Babel's own type package in. */
interface ParsedNode {
  readonly type: string;
  readonly [member: string]: unknown;
}

/** Every literal string a parsed module holds, decoded, as `{ value, line }`. */
function decodedLiterals(source: string): readonly { value: string; line: number }[] {
  const file = parse(source, {
    sourceType: 'module',
    plugins: ['typescript', 'jsx'],
    errorRecovery: false,
  }) as unknown as ParsedNode;
  const literals: { value: string; line: number }[] = [];
  const visit = (node: ParsedNode): void => {
    if (node.type === 'StringLiteral' && typeof node['value'] === 'string') {
      literals.push({ value: node['value'], line: node['loc'] === undefined ? 1 : lineOf(node) });
    }
    // A template element's `cooked` value is the decoded text of one static chunk; a template
    // with a substitution simply contributes its chunks, and no chunk of a computed name equals
    // a whole identifier.
    if (node.type === 'TemplateElement') {
      const value = node['value'];
      if (isRecord(value) && typeof value['cooked'] === 'string') {
        literals.push({
          value: value['cooked'],
          line: node['loc'] === undefined ? 1 : lineOf(node),
        });
      }
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === 'loc' || key === 'extra' || key === 'comments' || key === 'leadingComments') {
        continue;
      }
      if (Array.isArray(child)) {
        for (const entry of child)
          if (isRecord(entry) && typeof entry['type'] === 'string') visit(entry as ParsedNode);
      } else if (isRecord(child) && typeof child['type'] === 'string') {
        visit(child as ParsedNode);
      }
    }
  };
  visit(file);
  return literals;
}

/** The 1-based line a parsed node starts on. */
function lineOf(node: ParsedNode): number {
  const loc = node['loc'];
  if (!isRecord(loc)) return 1;
  const start = loc['start'];
  if (!isRecord(start) || typeof start['line'] !== 'number') return 1;
  return start['line'];
}

/**
 * Every string literal equal to one of `identifiers`, with the line it sits on.
 *
 * `fileName` only labels the answer; the source is what is parsed.
 */
export function identifierLiterals(
  fileName: string,
  source: string,
  identifiers: readonly string[],
): readonly IdentifierLiteral[] {
  const declared = new Set(identifiers);
  return decodedLiterals(source).flatMap((literal) =>
    declared.has(literal.value)
      ? [{ file: fileName, line: literal.line, identifier: literal.value }]
      : [],
  );
}

describe('the renderer carries no fixture identifier', () => {
  it('scans the renderer, both adapters and both control tables', async () => {
    const files = (await guardedSources()).map((file) => path.relative(REPOSITORY_ROOT, file));
    expect(files).toEqual([
      'packages/native/src/fields.tsx',
      'packages/native/src/render/focus.ts',
      'packages/native/src/render/layout.ts',
      'packages/native/src/render/native.ts',
      'packages/native/src/render/tree.tsx',
      'packages/native/src/render/viewport.ts',
      'packages/react/src/render/field-value.ts',
      'packages/react/src/render/nodes.ts',
      'packages/react/src/render/schema.ts',
      'packages/react/src/render/value-text.ts',
      'packages/web/src/controls.tsx',
      'packages/web/src/render/dom.tsx',
      'packages/web/src/render/layout.ts',
    ]);
  });

  it('finds no field or schema identifier in the renderer or its adapters', async () => {
    const identifiers = await fixtureIdentifiers();
    expect(identifiers.length).toBeGreaterThan(0);
    const violations: IdentifierLiteral[] = [];
    for (const file of await guardedSources()) {
      violations.push(...identifierLiterals(file, await readFile(file, 'utf8'), identifiers));
    }
    expect(
      violations.map(
        (violation) =>
          `${path.relative(REPOSITORY_ROOT, violation.file)}:${String(violation.line)} names ${violation.identifier}`,
      ),
    ).toEqual([]);
  });

  it('flags a planted document-specific branch', async () => {
    const identifiers = await fixtureIdentifiers();
    const planted = [
      'export function Label({ fieldId }: { fieldId: string }): string {',
      "  return fieldId === 'f_email' ? 'Email address' : 'Other';",
      '}',
    ].join('\n');
    expect(identifierLiterals('planted.ts', planted, identifiers)).toEqual([
      { file: 'planted.ts', line: 2, identifier: 'f_email' },
    ]);
  });

  it('decodes an escaped identifier in a document-specific branch', async () => {
    const identifiers = await fixtureIdentifiers();
    const source = String.raw`const branch = fieldId === 'f_\u0065mail';`;
    expect(identifierLiterals('planted.ts', source, identifiers)).toEqual([
      { file: 'planted.ts', line: 1, identifier: 'f_email' },
    ]);
  });

  it('ignores prose in comments and a computed template', async () => {
    const identifiers = await fixtureIdentifiers();
    const source = [
      '// f_email is named here only in prose.',
      '/* f_phone is prose too. */',
      'const label = `${fieldId}`;',
      "const other = 'f_absent_identifier';",
    ].join('\n');
    expect(identifierLiterals('clean.ts', source, identifiers)).toEqual([]);
  });

  it('sees a violation on the same line as a pattern holding a quote', async () => {
    const identifiers = await fixtureIdentifiers();
    const source = [
      'export function labelOf(fieldId: string): string {',
      "  return /['\"]/.test(fieldId) && fieldId === 'f_email' ? 'Email' : 'Other';",
      '}',
    ].join('\n');
    expect(identifierLiterals('planted.ts', source, identifiers)).toEqual([
      { file: 'planted.ts', line: 2, identifier: 'f_email' },
    ]);
  });

  it('reads a division as a division and still sees the literal after it', async () => {
    const identifiers = await fixtureIdentifiers();
    const source = [
      'const ratio = total / count;',
      'const scaled = (ratio * 2) / 3;',
      "const branch = fieldId === 'f_email'; // f_phone is prose",
    ].join('\n');
    expect(identifierLiterals('planted.ts', source, identifiers)).toEqual([
      { file: 'planted.ts', line: 3, identifier: 'f_email' },
    ]);
  });

  it('walks nested directories, so a moved adapter is still scanned', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'axiom-guarded-'));
    try {
      await mkdir(path.join(root, 'render', 'dom'), { recursive: true });
      await writeFile(path.join(root, 'render', 'native.ts'), 'export const a = 1;', 'utf8');
      await writeFile(path.join(root, 'render', 'dom', 'section.tsx'), '<p />', 'utf8');
      await writeFile(path.join(root, 'render', 'dom', 'notes.md'), 'prose', 'utf8');
      expect(await sourcesUnder(path.join(root, 'render'))).toEqual([
        path.join(root, 'render', 'dom', 'section.tsx'),
        path.join(root, 'render', 'native.ts'),
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
