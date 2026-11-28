import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The TypeScript strictness floor gate, asserted rather than assumed.
 *
 * Removing `strict`, `noUncheckedIndexedAccess`, or `exactOptionalPropertyTypes` from
 * `tsconfig.base.json` produces fewer errors rather than different ones, so every build and test
 * lane stays green while the static floor quietly erodes. These cases read `tsconfig.base.json`,
 * every published package tsconfig under `packages/*`, and `AGENTS.md` to ensure all twelve
 * strictness flags stay enabled on the base and every published package and stay documented in
 * the team standard. Each predicate is backed by a planted negative case below.
 */

const ROOT = path.resolve(import.meta.dirname, '..', '..');

/**
 * The floor, restated here so the compiler's contract is a red case rather than a comment.
 *
 * Every entry is a `true`-valued boolean in `tsconfig.base.json`. `target`, `module`, `lib` and
 * the emit switches are not here: they choose an output shape, and this list is the set whose
 * removal silently stops checking something.
 */
const FLOOR = [
  'strict',
  'noUncheckedIndexedAccess',
  'exactOptionalPropertyTypes',
  'noImplicitOverride',
  'noFallthroughCasesInSwitch',
  'noImplicitReturns',
  'noPropertyAccessFromIndexSignature',
  'noUncheckedSideEffectImports',
  'isolatedModules',
  'isolatedDeclarations',
  'verbatimModuleSyntax',
  'erasableSyntaxOnly',
] as const;

/** Removes `//` comments from JSONC without disturbing string contents. */
function stripLineComments(text: string): string {
  let json = '';
  let index = 0;
  let inString = false;
  let escaped = false;
  while (index < text.length) {
    const character = text.charAt(index);
    if (inString) {
      json += character;
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      index += 1;
      continue;
    }
    if (character === '"') {
      inString = true;
      json += character;
      index += 1;
      continue;
    }
    if (character === '/' && text.charAt(index + 1) === '/') {
      const newline = text.indexOf('\n', index);
      index = newline === -1 ? text.length : newline;
      continue;
    }
    json += character;
    index += 1;
  }
  return json;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The `compilerOptions` of `tsconfig.base.json`, as it actually resolves. */
function baseCompilerOptions(): Readonly<Record<string, unknown>> {
  const text = readFileSync(path.join(ROOT, 'tsconfig.base.json'), 'utf8');
  const parsed: unknown = JSON.parse(stripLineComments(text));
  if (!isRecord(parsed)) throw new Error('tsconfig.base.json is not an object');
  const options = parsed['compilerOptions'];
  if (!isRecord(options)) throw new Error('tsconfig.base.json declares no compilerOptions');
  return options;
}

/** The flags a set of compiler options states as `true`. */
function enabledFlags(options: Readonly<Record<string, unknown>>): readonly string[] {
  return Object.entries(options)
    .filter(([, value]) => value === true)
    .map(([name]) => name)
    .sort();
}

/** The floor flags a config fails to keep. */
function missingFromFloor(options: Readonly<Record<string, unknown>>): readonly string[] {
  return FLOOR.filter((flag) => options[flag] !== true);
}

/** The `## The floor` section of `AGENTS.md`, and nothing after the next heading. */
function agentsFloorSection(): string {
  const text = readFileSync(path.join(ROOT, 'AGENTS.md'), 'utf8');
  const start = text.indexOf('## The floor');
  if (start === -1) throw new Error('AGENTS.md no longer has a "The floor" section');
  const rest = text.slice(start + '## The floor'.length);
  const next = rest.search(/^## /mu);
  return next === -1 ? rest : rest.slice(0, next);
}

/** The floor flags that section never names. */
function missingFromAgents(
  options: Readonly<Record<string, unknown>>,
  section: string,
): readonly string[] {
  return FLOOR.filter((flag) => enabledFlags(options).includes(flag)).filter(
    (flag) => !section.includes(`\`${flag}\``),
  );
}

/** The floor flags a child tsconfig explicitly lowers below `true`. */
function loweredInProject(options: Readonly<Record<string, unknown>>): readonly string[] {
  return FLOOR.filter((flag) => flag in options && options[flag] !== true);
}

/** Every tsconfig file under published `packages/*` directories. */
function publishedPackageTsconfigs(): readonly string[] {
  const packagesDir = path.join(ROOT, 'packages');
  const found: string[] = [];
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const directory = path.join(packagesDir, entry.name);
    for (const file of readdirSync(directory)) {
      if (file.startsWith('tsconfig') && file.endsWith('.json')) {
        found.push(path.join('packages', entry.name, file));
      }
    }
  }
  return found.sort();
}

function projectCompilerOptions(relativePath: string): Readonly<Record<string, unknown>> {
  const text = readFileSync(path.join(ROOT, relativePath), 'utf8');
  const parsed: unknown = JSON.parse(stripLineComments(text));
  if (!isRecord(parsed)) throw new Error(`${relativePath} is not an object`);
  const options = parsed['compilerOptions'];
  if (options === undefined) return {};
  if (!isRecord(options)) throw new Error(`${relativePath} compilerOptions is not an object`);
  return options;
}

describe('the type floor', () => {
  it('keeps every strictness flag the base config declares', () => {
    expect(missingFromFloor(baseCompilerOptions())).toEqual([]);
  });

  it('names every flag it enforces in the standard the team is held to', () => {
    expect(missingFromAgents(baseCompilerOptions(), agentsFloorSection())).toEqual([]);
  });

  it('prevents every published package tsconfig from lowering any floor flag', () => {
    const configs = publishedPackageTsconfigs();
    expect(configs.length).toBeGreaterThan(0);
    const violations = configs.flatMap((relativePath) =>
      loweredInProject(projectCompilerOptions(relativePath)).map(
        (flag) => `${relativePath} lowers ${flag}`,
      ),
    );
    expect(violations).toEqual([]);
  });

  it('planted: a flag lowered to false is refused', () => {
    const weakened = { ...baseCompilerOptions(), strict: false };

    expect(missingFromFloor(weakened)).toEqual(['strict']);
  });

  it('planted: a flag dropped entirely is refused, because absence is not a level', () => {
    const options = baseCompilerOptions();
    const dropped: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(options)) {
      if (name !== 'noUncheckedIndexedAccess') dropped[name] = value;
    }

    expect(missingFromFloor(dropped)).toEqual(['noUncheckedIndexedAccess']);
  });

  it('planted: a published package lowering isolatedDeclarations is refused', () => {
    expect(loweredInProject({ isolatedDeclarations: false })).toEqual(['isolatedDeclarations']);
  });

  it('planted: a section that names only some of the flags it enforces is refused', () => {
    const section = '`strict`, `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`.';

    expect(missingFromAgents(baseCompilerOptions(), section)).toContain('noImplicitReturns');
  });
});
