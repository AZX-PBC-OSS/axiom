import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * The README's quickstart, executed from the tarballs a host installs.
 *
 * The snippet is the front door: a visitor copies it, runs it and decides whether the project is
 * worth another ten minutes. Proving it against the workspace would excuse the one thing the
 * README cannot: the packages as they are packed, with their `exports` maps and their sibling
 * dependencies. So this test packs `runtime`, `compiler`, `react` and the composition package
 * `@azx-pbc/axiom`, extracts the tarballs into a consumer outside the workspace, typechecks the
 * extracted snippet under the repository's strict flags, and runs it.
 *
 * The snippet is not a second copy of the claims beside it: `compile`, `evaluate`,
 * `evaluatePresentation` and `renderLayout` are the calls a host makes, and the asserted output
 * states the one rule's outcome (`PASS`) and the kind of the rendered root (`section`).
 */

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** A hang guard for `pnpm pack`, `tsc` and the snippet, never a latency budget. */
const HANG_GUARD_MS = 120_000;

/** One packed package: the directory it is built in and the name a consumer imports. */
interface Package {
  readonly directory: 'runtime' | 'compiler' | 'react' | 'axiom';
  readonly name: string;
}

const PACKAGES: readonly Package[] = [
  { directory: 'runtime', name: '@azx-pbc/axiom-runtime' },
  { directory: 'compiler', name: '@azx-pbc/axiom-compiler' },
  { directory: 'react', name: '@azx-pbc/axiom-react' },
  { directory: 'axiom', name: '@azx-pbc/axiom' },
];

/** The dependencies each package reaches at run time, resolved from the workspace's install. */
const DEPENDENCIES: Readonly<Record<'runtime' | 'compiler', readonly string[]>> = {
  runtime: ['@noble/hashes', 'decimal.js', 'make-plural'],
  compiler: ['@cfworker/json-schema', '@messageformat/parser', 'leven', 'papaparse', 'yaml'],
};

interface Consumer {
  readonly dir: string;
  readonly cleanup: () => void;
}

/** The quickstart as it appears in `README.md`, with the line that opens its fence. */
interface Quickstart {
  readonly source: string;
  readonly line: number;
}

function quickstartIn(markdown: string): Quickstart {
  const lines = markdown.split('\n');
  const heading = lines.findIndex((line) => /^##\s+Quickstart\s*$/.test(line));
  if (heading < 0) throw new Error('README.md has no `## Quickstart` heading');
  for (let index = heading + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    // The section ends at the next level-two heading; a fence in another section is not this one.
    if (/^##\s+/.test(line)) break;
    if (!/^```(?:ts|typescript)\s*$/.test(line.trim())) continue;
    const open = index + 1;
    const body: string[] = [];
    for (let cursor = open; cursor < lines.length; cursor += 1) {
      const content = lines[cursor] ?? '';
      if (content.trim() === '```') return { source: body.join('\n'), line: open };
      body.push(content);
    }
    throw new Error(`README.md: fence opened at line ${String(open)} is never closed`);
  }
  throw new Error('README.md has no TypeScript fence under `## Quickstart`');
}

function packOnce(): Consumer {
  const dir = mkdtempSync(join(tmpdir(), 'axiom-quickstart-'));
  const tarballs = join(dir, 'tarballs');
  const target = (name: string): string => join(dir, 'node_modules', name);
  try {
    for (const entry of PACKAGES) {
      const destination = join(tarballs, entry.directory);
      mkdirSync(destination, { recursive: true });
      execFileSync('pnpm', ['pack', '--pack-destination', destination], {
        cwd: join(ROOT, 'packages', entry.directory),
        stdio: 'pipe',
        timeout: HANG_GUARD_MS,
      });
      const [tarball] = readdirSync(destination).filter((file) => file.endsWith('.tgz'));
      if (tarball === undefined) {
        throw new Error(`pnpm pack produced no tarball for ${entry.directory}`);
      }
      const installed = target(entry.name);
      mkdirSync(installed, { recursive: true });
      execFileSync(
        'tar',
        ['-xzf', join(destination, tarball), '-C', installed, '--strip-components=1'],
        { timeout: HANG_GUARD_MS },
      );
    }
    // A package's own dependencies resolve from the workspace's install: the proof is about
    // these declarations and this dependency direction, and a second fetch would prove neither.
    for (const packageName of ['runtime', 'compiler'] as const) {
      for (const dependency of DEPENDENCIES[packageName]) {
        const from = join(ROOT, 'packages', packageName, 'node_modules', dependency);
        if (!existsSync(from)) continue;
        const to = target(dependency);
        mkdirSync(dirname(to), { recursive: true });
        if (!existsSync(to)) symlinkSync(realpathSync(from), to, 'dir');
      }
    }
    // React is the peer both `axiom-react` and the composition package declare; its types are
    // needed because the declarations the snippet reads are React-shaped.
    for (const dependency of ['react', '@types/react']) {
      const from = join(ROOT, 'examples', 'web', 'node_modules', dependency);
      if (!existsSync(from)) continue;
      const to = target(dependency);
      mkdirSync(dirname(to), { recursive: true });
      if (!existsSync(to)) symlinkSync(realpathSync(from), to, 'dir');
    }
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module' }), 'utf8');
    return {
      dir,
      cleanup: () => rmSync(dir, { recursive: true, force: true }),
    };
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

function consumerTsconfig(include: readonly string[]): string {
  return JSON.stringify(
    {
      compilerOptions: {
        strict: true,
        noUncheckedIndexedAccess: true,
        exactOptionalPropertyTypes: true,
        noImplicitOverride: true,
        noPropertyAccessFromIndexSignature: true,
        verbatimModuleSyntax: true,
        module: 'nodenext',
        moduleResolution: 'nodenext',
        target: 'es2023',
        lib: ['es2023', 'dom'],
        types: [],
        noEmit: true,
        skipLibCheck: false,
      },
      include,
    },
    null,
    2,
  );
}

function typecheck(dir: string, include: readonly string[]): string {
  writeFileSync(join(dir, 'tsconfig.json'), consumerTsconfig(include), 'utf8');
  try {
    execFileSync(
      process.execPath,
      [join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '--project', 'tsconfig.json'],
      { cwd: dir, stdio: 'pipe', timeout: HANG_GUARD_MS },
    );
    return '';
  } catch (error) {
    const failure = error as { readonly stdout?: Uint8Array; readonly stderr?: Uint8Array };
    const decoder = new TextDecoder();
    return `${failure.stdout === undefined ? '' : decoder.decode(failure.stdout)}${
      failure.stderr === undefined ? '' : decoder.decode(failure.stderr)
    }`;
  }
}

let consumer: Consumer;
let quickstart: Quickstart;

beforeAll(() => {
  consumer = packOnce();
  quickstart = quickstartIn(readFileSync(join(ROOT, 'README.md'), 'utf8'));
  writeFileSync(join(consumer.dir, 'quickstart.mts'), quickstart.source, 'utf8');
}, HANG_GUARD_MS);

afterAll(() => consumer?.cleanup());

describe('the README quickstart', () => {
  it('extracts one TypeScript block from the Quickstart section', () => {
    expect(quickstart.source).toContain("import { compile } from '@azx-pbc/axiom-compiler';");
    expect(quickstart.source).toContain('console.log(');
    expect(quickstart.line).toBeGreaterThan(0);
  });

  it(
    'typechecks against the packed declarations under the repository flags',
    () => {
      expect(typecheck(consumer.dir, ['quickstart.mts'])).toBe('');
      // The gate bites: a name the packages do not ship is reported by the same compiler.
      writeFileSync(
        join(consumer.dir, 'missing-export.mts'),
        "import { createForm } from '@azx-pbc/axiom';\nvoid createForm;\n",
        'utf8',
      );
      const refused = typecheck(consumer.dir, ['missing-export.mts']);
      expect(refused).toContain('TS2305');
      expect(refused).toContain('createForm');
    },
    HANG_GUARD_MS,
  );

  it(
    'compiles, renders and evaluates one rule as written',
    () => {
      const printed = execFileSync(process.execPath, ['quickstart.mts'], {
        cwd: consumer.dir,
        encoding: 'utf8',
        timeout: HANG_GUARD_MS,
      }).trim();
      // `PASS` is the report's status and the one rule's status; `section` is the rendered root.
      expect(printed).toBe('PASS PASS section');
    },
    HANG_GUARD_MS,
  );
});
