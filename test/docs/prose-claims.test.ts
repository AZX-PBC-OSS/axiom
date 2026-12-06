/// <reference types="node" />
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BUILTIN_OPERATORS } from '@azx-pbc/axiom-runtime';
import { applyBrandAccent } from '@azx-pbc/axiom-web';

/**
 * The hand-written pages, held to the tree.
 *
 * Two of the three documentation proofs already exist. `pnpm docs:check` byte-compares the
 * generated pages with the registries they project, `test/integration-docs.test.ts` typechecks
 * every fenced TypeScript block of `docs/integration/` and of the pages `GUIDE_PAGES` names
 * against the packed tarballs, and `test/docs/*` compares a handful of counts. Everything else a
 * page states is prose nobody reads back: the ladder page's fourteen code blocks, the capability
 * sheet's 132 cited paths, the quality plan's measured counts, and the sentences the adoption
 * guides put beside their snippets.
 *
 * This file is that missing gate, case by case, for the claims the review found false. Each case
 * states the fact the tree owns (an export, a count, a typecheck) and reads the page that claims
 * it, so the page cannot drift from the tree without failing here.
 */

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** The pages whose subject is what this tree is and how to adopt it today. */
const ADOPTER_PAGES = [
  'README.md',
  'AGENTS.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  'GOVERNANCE.md',
  'SUPPORT.md',
  'docs/capabilities.md',
  'docs/release.md',
  'spec/release/evidence.md',
  ...guidePages(),
  ...packageReadmes(),
] as const;

/**
 * The design pages, which describe future additive doors or splits.
 *
 * `docs/architecture/layers.md` proposes additive doors such as `./wire` and an opt-in editor
 * package, and `docs/architecture/boundaries.md` records splits a later pass performs. A path a
 * design page proposes is not a broken citation, so the resolver below reads the adopter-facing
 * set only.
 */
function guidePages(): readonly string[] {
  return readdirSync(join(ROOT, 'docs', 'integration'))
    .filter((entry) => entry.endsWith('.md'))
    .sort()
    .map((entry) => `docs/integration/${entry}`);
}

function packageReadmes(): readonly string[] {
  return readdirSync(join(ROOT, 'packages'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((entry) => `packages/${entry.name}/README.md`)
    .filter((path) => reads(join(ROOT, path)) !== undefined);
}

function reads(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

/** One repository path a page states, with the 1-based line that states it. */
interface Citation {
  readonly file: string;
  readonly line: number;
  readonly path: string;
}

const CITED_PATH =
  /(?<![A-Za-z0-9_/.-])((?:docs|spec|packages|test|examples|tools|\.github)\/[A-Za-z0-9_./-]*[A-Za-z0-9_-])/gu;

/**
 * Every path a page names under a repository directory.
 *
 * A glob (`spec/corpus/expr/expr.money.*`) names a set, and a changelog entry names a file the
 * change deleted; neither is a citation of something a reader should find, so `CHANGELOG.md` is
 * outside this gate and a `*` entry is skipped.
 */
function citedPaths(file: string): readonly Citation[] {
  const text = reads(join(ROOT, file)) ?? '';
  const cited: Citation[] = [];
  text.split('\n').forEach((line, index) => {
    for (const match of line.matchAll(CITED_PATH)) {
      // The wildcard sits outside the matched path, so it is read before the trailing
      // punctuation is trimmed: `spec/corpus/expr/expr.money.*` is a set, not a missing file.
      const span = /^[^`\s]*/u.exec(line.slice(match.index))?.[0] ?? '';
      if (span.includes('*')) continue;
      const path = (match[1] ?? '').replace(/[.,;:]+$/u, '');
      if (path !== '') cited.push({ file, line: index + 1, path });
    }
  });
  return cited;
}

function exists(repositoryPath: string): boolean {
  return reads(join(ROOT, repositoryPath)) !== undefined || isDirectory(repositoryPath);
}

function isDirectory(repositoryPath: string): boolean {
  try {
    readdirSync(join(ROOT, repositoryPath));
    return true;
  } catch {
    return false;
  }
}

describe('a path an adopter-facing page names', () => {
  it('resolves in the tree, or the page sends a reader to nothing', () => {
    const unresolved = ADOPTER_PAGES.flatMap((file) => citedPaths(file))
      .filter((citation) => !exists(citation.path))
      .map((citation) => `${citation.file}:${String(citation.line)} names ${citation.path}`);
    // A scan that reached no page would pass the comparison without checking a citation.
    expect(ADOPTER_PAGES.length).toBeGreaterThan(20);
    expect(unresolved).toEqual([]);
  });

  it.each([
    {
      label: 'a setup file that does not exist',
      citation: { file: 'AGENTS.md', line: 186, path: 'test/support/dist-freshness.setup.ts' },
    },
    {
      label: 'a renamed test suite',
      citation: { file: 'docs/capabilities.md', line: 112, path: 'test/runtime/gate.test.ts' },
    },
  ])('reports $label', ({ citation }) => {
    // Stated here as a fixture, so the refusal above is proved rather than asserted: the two
    // paths are the ones the tree does not hold.
    expect(exists(citation.path)).toBe(false);
  });
});

/** The door labels a ladder row states, as the row spells them. */
interface DoorClaim {
  readonly door: string;
  readonly name: string;
}

/**
 * The door and the names one ladder row states.
 *
 * The row is written as `Root: \`a\`, \`b\`. \`/evaluate\`: \`c\`.`, so a backticked token that
 * starts with `/` opens a door and every other backticked token after it is a name that door is
 * said to publish. The labels are read from the page rather than restated, so a row that
 * renames or adds a door is checked rather than skipped.
 */
function doorClaims(row: string): readonly DoorClaim[] {
  const claims: DoorClaim[] = [];
  let door = '.';
  for (const match of row.matchAll(/`([^`]+)`/gu)) {
    const token = match[1] ?? '';
    if (token.startsWith('/')) {
      door = token;
      continue;
    }
    // A type name is declared in a declaration file, not a runtime export, and this row states
    // none; a token that is neither an identifier nor a dotted member is prose.
    if (/^[A-Za-z_$][\w$]*$/u.test(token) && door !== '.') claims.push({ door, name: token });
    else if (/^[A-Za-z_$][\w$]*$/u.test(token) && door === '.') claims.push({ door, name: token });
  }
  return claims;
}

/** The ladder table's row for one level, as the cells a reader sees. */
function ladderRow(level: string): readonly string[] {
  const text = reads(join(ROOT, 'docs', 'architecture', 'layers.md')) ?? '';
  const row = text.split('\n').find((line) => line.startsWith(`| ${level} `));
  if (row === undefined)
    throw new Error(`docs/architecture/layers.md states no level ${level} row`);
  return row
    .replace(/^\|/u, '')
    .replace(/\|$/u, '')
    .split('|')
    .map((cell) => cell.trim());
}

describe('a door the ladder table names', () => {
  it('publishes every name the row states for it', async () => {
    // The door cell of the level-2 row: the one rung whose row names each subpath door and the
    // names a consumer imports from it.
    const doorCell = ladderRow('2')[2] ?? '';
    const claims = doorClaims(doorCell);
    expect(claims.length).toBeGreaterThan(10);
    const missing: string[] = [];
    for (const claim of claims) {
      const specifier = `@azx-pbc/axiom-runtime${claim.door === '.' ? '' : claim.door}`;
      const door: Record<string, unknown> = await import(specifier);
      if (door[claim.name] === undefined) missing.push(`${specifier} -> ${claim.name}`);
    }
    expect(missing).toEqual([]);
  });

  it('records @azx-pbc/axiom-native as shipped on level 5', () => {
    const row = ladderRow('5');
    expect(row[2]).toContain('@azx-pbc/axiom-native');
    expect(row[2]).toContain('./copy');
    expect(row[2]).toContain('./projection');
    expect(row[5]).toBe('shipped');
  });
});

describe('a count a page states', () => {
  it('matches the tuple the runtime declares, for the built-in set', () => {
    const capabilities = reads(join(ROOT, 'docs', 'capabilities.md')) ?? '';
    const claim = /built-in set \((\d+) names([^)]*)\)/u.exec(capabilities);
    expect(claim, 'docs/capabilities.md states no built-in-set count').not.toBeNull();
    expect(Number(claim?.[1])).toBe(BUILTIN_OPERATORS.length);
  });

  it('matches the sealed answers the lock holds, in the quality plan', () => {
    const lockRaw: unknown = JSON.parse(
      reads(join(ROOT, 'spec', 'release', 'expr-v1-answers.json')) ?? '{}',
    );
    const answers =
      typeof lockRaw === 'object' && lockRaw !== null && 'answers' in lockRaw
        ? lockRaw.answers
        : undefined;
    const sealed =
      typeof answers === 'object' && answers !== null ? Object.keys(answers).length : 0;

    const manifestRaw: unknown = JSON.parse(
      reads(join(ROOT, 'spec', 'corpus', 'manifest.json')) ?? '{}',
    );
    const vectors =
      typeof manifestRaw === 'object' &&
      manifestRaw !== null &&
      'vectors' in manifestRaw &&
      Array.isArray(manifestRaw.vectors)
        ? manifestRaw.vectors
        : [];
    const derived = vectors.filter(
      (entry: unknown) =>
        typeof entry === 'object' &&
        entry !== null &&
        'hashSource' in entry &&
        entry.hashSource === 'python',
    ).length;

    expect(sealed).toBeGreaterThan(0);
    expect(derived).toBeGreaterThan(0);
    const plan = reads(join(ROOT, 'docs', 'architecture', 'quality-plan.md')) ?? '';
    const totals = [
      ...[...plan.matchAll(/\b(\d+) (?:sealed )?answers\b/gu)].map((match) => Number(match[1])),
      ...[...plan.matchAll(/\b(\d+)\/(\d+) unchanged\b/gu)].flatMap((match) => [
        Number(match[1]),
        Number(match[2]),
      ]),
      ...[...plan.matchAll(/\b\d+ of (\d+) vectors\b/gu)].map((match) => Number(match[1])),
      ...[...plan.matchAll(/reproduces all (\d+)/gu)].map((match) => Number(match[1])),
    ];
    const derivedClaims = [...plan.matchAll(/\b(\d+) of \d+ vectors\b/gu)].map((match) =>
      Number(match[1]),
    );
    const uncoveredClaims = [
      ...plan.matchAll(/\b(\d+) vectors whose\s+provenance is something other\b/gu),
    ].map((match) => Number(match[1]));
    // The plan is the page that states the measured metrics, so it must state each accurately.
    expect(totals.length).toBeGreaterThan(0);
    expect([...new Set(totals)]).toEqual([sealed]);
    expect(derivedClaims).toEqual([derived]);
    expect(uncoveredClaims).toEqual([sealed - derived]);
  });

  it('lists every shipped CLI command and no nonexistent command in docs/capabilities.md', () => {
    const capabilities = reads(join(ROOT, 'docs', 'capabilities.md')) ?? '';
    const cliRow = capabilities.split('\n').find((line) => line.includes('**The command line**'));
    expect(cliRow, 'docs/capabilities.md has no command line row').toBeDefined();
    const row = cliRow ?? '';
    for (const command of ['check', 'compile', 'compile-dataset', 'test', 'diff', 'explain-deps']) {
      expect(row).toContain(`\`${command}\``);
    }
    expect(row).not.toContain('`fixtures`');
    expect(row).not.toContain('`vectors`');
  });
});

describe('a TypeScript block on the ladder page', () => {
  it('compiles against the packages it imports', () => {
    const text = reads(join(ROOT, 'docs', 'architecture', 'layers.md')) ?? '';
    const blocks = [...text.matchAll(/^```(ts|tsx)\n([\s\S]*?)^```$/gmu)];
    // The page hands one complete program per level; an empty extraction would prove nothing.
    expect(blocks.length).toBeGreaterThan(10);
    const directory = mkdtempSync(join(ROOT, '.layers-blocks-'));
    try {
      const files = blocks.map((block, index) => {
        const file = `block-${String(index).padStart(2, '0')}.${block[1] === 'tsx' ? 'tsx' : 'ts'}`;
        writeFileSync(join(directory, file), `${block[2] ?? ''}\n`, 'utf8');
        return file;
      });
      writeFileSync(
        join(directory, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            strict: true,
            noUncheckedIndexedAccess: true,
            exactOptionalPropertyTypes: true,
            noImplicitOverride: true,
            noPropertyAccessFromIndexSignature: true,
            verbatimModuleSyntax: true,
            module: 'esnext',
            moduleResolution: 'bundler',
            jsx: 'react-jsx',
            target: 'es2023',
            lib: ['es2023', 'dom'],
            types: [],
            noEmit: true,
            skipLibCheck: true,
          },
          include: files,
        }),
        'utf8',
      );
      expect(diagnosticsOf(directory)).toBe('');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 120_000);
});

/**
 * What `tsc` printed for the scratch project, or an empty string when it accepted every block.
 *
 * `execFileSync` attaches the piped stdout and stderr of the failed compiler to the error, so the
 * failure names the block and the TypeScript code rather than the exit status.
 */
function diagnosticsOf(directory: string): string {
  try {
    execFileSync(
      process.execPath,
      [join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '--project', 'tsconfig.json'],
      { cwd: directory, stdio: 'pipe', timeout: 100_000 },
    );
    return '';
  } catch (error) {
    if (!(error instanceof Error)) return 'tsc failed with a non-Error';
    const output = error as Error & { stdout?: Uint8Array; stderr?: Uint8Array };
    const decoder = new TextDecoder();
    return `${output.stdout === undefined ? '' : decoder.decode(output.stdout)}${
      output.stderr === undefined ? '' : decoder.decode(output.stderr)
    }${error.message}`;
  }
}

describe('a fact a page states about the renderer', () => {
  it('does not credit the web renderer with a formatter its own gate forbids', () => {
    const readme = reads(join(ROOT, 'README.md')) ?? '';
    // `packages/web/src/__tests__/intl-free-rendering.test.tsx` poisons `Intl` and the
    // locale-sensitive prototype formatters across nine-locale rendering, so a page that says
    // the renderer formats with the platform's `Intl` states the opposite of what the package
    // proves at runtime.
    expect(readme).not.toMatch(/renderer uses the platform's `Intl`/u);
  });

  it('does not deny an option the package exports', () => {
    const page = reads(join(ROOT, 'docs', 'integration', 'host-a-form.md')) ?? '';
    // The accent is restated through a call the package ships. While it exists, no host guide
    // may tell an adopter there is no accent option: the guide's reader would hand-write five
    // tokens that nothing measures, and `applyBrandAccent` refuses a pair below 4.5:1.
    expect(typeof applyBrandAccent).toBe('function');
    expect(page).not.toMatch(/no accent option/iu);
  });
});

describe('a citation in shipped source', () => {
  it('names a document the repository tracks', () => {
    const ignored = reads(join(ROOT, '.gitignore')) ?? '';
    // `references/` holds the working blueprints and is ignored, so a comment that cites one by
    // section names a document a cloner cannot open. The gate reads the ignore rule rather than
    // trusting this note: a tracked blueprint would make the citation followable.
    expect(ignored).toMatch(/^\/references\/$/mu);
    const cited: string[] = [];
    for (const file of shippedSources('packages')) cited.push(...blueprintCitations(file));
    for (const file of shippedSources('spec/corpus/tools')) cited.push(...blueprintCitations(file));
    expect(cited).toEqual([]);
  });
});

/** Every TypeScript source under one directory, repository-relative. */
function shippedSources(directory: string): readonly string[] {
  const found: string[] = [];
  const walk = (relative: string): void => {
    for (const entry of readdirSync(join(ROOT, relative), { withFileTypes: true })) {
      const path = `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== 'dist' && entry.name !== 'node_modules') walk(path);
      } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
        found.push(path);
      }
    }
  };
  walk(directory);
  return found.sort();
}

/** The lines of one source file that cite a blueprint by section. */
function blueprintCitations(file: string): readonly string[] {
  return (reads(join(ROOT, file)) ?? '')
    .split('\n')
    .flatMap((line, index) =>
      /blueprint §/u.test(line)
        ? [`${file}:${String(index + 1)} cites a blueprint: ${line.trim()}`]
        : [],
    );
}
