import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * The leaf package's perimeter, proven from the manifest and the tarball.
 *
 * The builder is the fourth lockstep package, and its contract is its boundary: one export map
 * with `types` first and the browser condition before `default`, no `react-native` condition (it
 * renders nothing), no React dependency, exactly the compiler and the runtime beneath it, and a
 * tarball that carries `dist` and no build metadata. `pnpm packages:check` proves the manifest
 * with publint and attw; this case proves the facts those tools do not state, and that the packed
 * declarations reach neither React nor a Node built-in.
 */

const packageRoot = join(import.meta.dirname, '..', '..');
const packagesRoot = join(packageRoot, '..');

/**
 * A hang guard for the one `pnpm pack` and the one extraction this file runs, never a latency
 * budget: the assertions read the archive's members, never how long the package manager took.
 *
 * The budget is stated where the work lives. Module-scope work would have no budget at all, and
 * a per-assertion budget would make the cases depend on how many members the archive happens to
 * hold, so both operations run once in `beforeAll` and every case reads the extracted tree.
 */
const HANG_GUARD_MS = 120_000;

interface Manifest {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly sideEffects: boolean;
  readonly type: string;
  readonly files: readonly string[];
  readonly exports: Readonly<Record<string, string | Readonly<Record<string, string>>>>;
  readonly dependencies: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly scripts: Readonly<Record<string, string>>;
}

function manifestOf(name: string): Manifest {
  const parsed: unknown = JSON.parse(
    readFileSync(join(packagesRoot, name, 'package.json'), 'utf8'),
  );
  if (typeof parsed !== 'object' || parsed === null) throw new Error(`${name} has no manifest`);
  return parsed as Manifest;
}

const manifest = manifestOf('builder');

/**
 * A directory no other worker can see.
 *
 * `mkdtemp` already makes the suffix unique; naming the pid as well keeps two workers of the same
 * run visibly distinct in a `ps`/temp sweep, and the whole tree is removed in `afterAll`. The
 * tarball is packed here rather than into the package directory, so a test file that reads
 * `packages/builder` cannot race this one through a stray `.tgz`.
 */
function scratchRoot(): string {
  return mkdtempSync(join(tmpdir(), `axiom-builder-pack-${process.pid}-`));
}

interface Packed {
  readonly tarball: string;
  readonly extracted: string;
}

/**
 * Runs `pnpm pack` once and extracts it once.
 *
 * Reading a member with `tar -xzOf` would start a process per assertion and put an O(members)
 * cost inside each test's budget; the extraction is O(archive) once, and the cases then read
 * plain files with no child process at all.
 */
function packed(root: string): Packed {
  const destination = join(root, 'pack');
  mkdirSync(destination);
  execFileSync('pnpm', ['pack', '--pack-destination', destination], {
    cwd: packageRoot,
    stdio: 'pipe',
    timeout: HANG_GUARD_MS,
  });
  const tarball = readdirSync(destination).find((entry) => entry.endsWith('.tgz'));
  if (tarball === undefined) throw new Error('pnpm pack produced no tarball');
  const tarballPath = join(destination, tarball);

  const extracted = join(root, 'extracted');
  mkdirSync(extracted);
  execFileSync('tar', ['-xzf', tarballPath, '-C', extracted], { timeout: HANG_GUARD_MS });
  return { tarball: tarballPath, extracted };
}

let root: string | undefined;
let archive: Packed;
let members: readonly string[];

beforeAll(() => {
  const scratch = scratchRoot();
  root = scratch;
  archive = packed(scratch);
  members = tarMembers(archive.extracted);
}, HANG_GUARD_MS);

afterAll(() => {
  if (root !== undefined) rmSync(root, { recursive: true, force: true });
});

/** The archive's member paths, spelled the way `tar -tzf` spells them (`package/…`). */
function tarMembers(extracted: string): readonly string[] {
  const found: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const full = join(directory, entry.name);
      const member = relative(extracted, full).split(sep).join('/');
      if (entry.isDirectory()) walk(full);
      else found.push(member);
    }
  };
  walk(extracted);
  return found.sort();
}

function tarText(member: string): string {
  return readFileSync(join(archive.extracted, ...member.split('/')), 'utf8');
}

describe('the builder package perimeter', () => {
  it('is the fourth lockstep leaf package', () => {
    const siblings = ['runtime', 'compiler', 'react'].map((name) => manifestOf(name));

    expect(manifest.name).toBe('@azx-pbc/axiom-builder');
    expect(manifest.version).toBe(siblings[0]?.version);
    for (const sibling of siblings.slice(1)) expect(manifest.version).toBe(sibling.version);
    expect(manifest.license).toBe('MIT');
    expect(manifest.type).toBe('module');
    expect(manifest.sideEffects).toBe(false);
    expect(manifest.files).toEqual(['dist', 'LICENSE']);
  });

  it('states one code export map, types first, no react-native, and its manifest', () => {
    expect(Object.keys(manifest.exports)).toEqual(['.', './package.json']);
    const conditionMap = manifest.exports['.'];
    if (conditionMap === undefined || typeof conditionMap === 'string') {
      throw new Error('the root export is missing or is not a condition map');
    }

    expect(Object.keys(conditionMap)).toEqual(['types', 'browser', 'default']);
    expect(conditionMap['types']).toBe('./dist/index.d.ts');
    expect(conditionMap['browser']).toBe('./dist/index.js');
    expect(conditionMap['default']).toBe('./dist/index.js');
    // Metadata is a published door beside the code door: tooling reads the manifest through the
    // package specifier rather than guessing an install path.
    expect(manifest.exports['./package.json']).toBe('./package.json');
    expect(JSON.stringify(manifest.exports)).not.toContain('react-native');
  });

  it('depends on the compiler and the runtime and nothing else', () => {
    expect(manifest.dependencies).toEqual({
      '@azx-pbc/axiom-compiler': 'workspace:*',
      '@azx-pbc/axiom-runtime': 'workspace:*',
    });
    expect(manifest.peerDependencies).toBeUndefined();
    expect(manifest.scripts['check:publish']).toBe('publint && attw --pack . --profile esm-only');
  });

  it('packs its built surface and no build metadata', () => {
    expect(members).toContain('package/dist/index.js');
    expect(members).toContain('package/dist/index.d.ts');
    expect(members.some((member) => member.endsWith('.tsbuildinfo'))).toBe(false);
    expect(members.some((member) => member.startsWith('package/src/'))).toBe(false);
    expect(members.some((member) => member.endsWith('.test.ts'))).toBe(false);
  });

  it('carries no React, React Native or Node built-in in its packed declarations', () => {
    const declarations = members.filter((member) => member.endsWith('.d.ts'));
    expect(declarations.length).toBeGreaterThan(0);

    // The claim is about what the declarations *reach*: an import, a re-export or a dynamic
    // import. A prose mention of a package in a doc comment is not a dependency, and matching the
    // bare name would refuse a declaration that merely explains itself.
    const SPECIFIERS = [
      /\bfrom\s+['"]react(?:\/[^'"]*)?['"]/u,
      /\bfrom\s+['"]@azx-pbc\/axiom-react(?:\/[^'"]*)?['"]/u,
      /\bfrom\s+['"]node:[^'"]*['"]/u,
      /\bfrom\s+['"]react-native(?:\/[^'"]*)?['"]/u,
      /\bimport\(\s*['"](?:react|react-native|@azx-pbc\/axiom-react|node:)/u,
      /\brequire\(\s*['"](?:react|react-native|@azx-pbc\/axiom-react|node:)/u,
    ];
    const foreign = declarations.flatMap((member) => {
      const text = tarText(member);
      return SPECIFIERS.filter((specifier) => specifier.test(text)).map(
        (specifier) => `${member}: ${String(specifier)}`,
      );
    });

    expect(foreign).toEqual([]);
  });

  it('keeps the ambient Intl and clock surface out of its emitted code', () => {
    const emitted = members.filter((member) => member.endsWith('.js'));

    const forbidden = emitted.filter((member) =>
      /\bIntl\.|\bnew Date\(|\bDate\.now\(|Math\.random\(/u.test(tarText(member)),
    );

    expect(forbidden).toEqual([]);
  });
});
