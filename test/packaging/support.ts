import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * The facts the packaging contract reads.
 *
 * A packaging lane is only as strong as the tree it reads: the escrow script's package list, the
 * root scripts a lane names, a manifest's export doors and the tarball a consumer installs. Each
 * fact here is derived from the file that owns it — never from a copy — so the contract tests
 * compare authorities rather than restating them.
 */

export const ROOT = path.resolve(import.meta.dirname, '..', '..');

/** The repository the published packages publish from, and the issue tracker they name. */
export const REPOSITORY_URL = 'https://github.com/AZX-PBC-OSS/axiom';

/** The packages the initiative ships in lockstep. */
export const PACKAGE_DIRECTORIES = [
  'runtime',
  'compiler',
  'react',
  'builder',
  'web',
  'native',
  'form-builder',
  'axiom',
] as const;

/**
 * The timeout every packaging case carries.
 *
 * A hang guard for both the child `pnpm pack`, `npm pack`, and `git` processes a case spawns and
 * long in-process packaging walks (such as parsing every shipped `dist` file under parallel
 * coverage), not a latency budget: the assertion reads the archive, graph, or script output,
 * never how long the work took. It is deliberately far above any observed duration, so a slow
 * runner fails on a real hang instead of on build load.
 */
export const HANG_GUARD_MS = 120_000;

export type PackageDirectory = (typeof PACKAGE_DIRECTORIES)[number];

/**
 * The published name of one workspace directory.
 *
 * Every package is `@azx-pbc/axiom-<directory>` except the batteries-included meta package, whose
 * directory is `axiom` and whose published name is `@azx-pbc/axiom`. The exception is stated here
 * once, so a gate that compares a manifest name with its directory reads the published name rather
 * than guessing from the directory spelling.
 */
export function packageNameOf(directory: PackageDirectory): string {
  return directory === 'axiom' ? '@azx-pbc/axiom' : `@azx-pbc/axiom-${directory}`;
}

export interface PackageManifest {
  readonly name: string;
  readonly version: string;
  readonly description?: string;
  readonly homepage?: string;
  readonly bugs?: Readonly<{ url?: string }>;
  readonly keywords?: readonly string[];
  readonly private?: boolean;
  readonly license?: string;
  readonly author?: string;
  readonly type?: string;
  readonly sideEffects?: boolean | readonly string[];
  readonly engines?: Readonly<{ node?: string }>;
  readonly files?: readonly string[];
  readonly exports?: Readonly<Record<string, unknown>>;
  readonly bin?: Readonly<Record<string, string>>;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
  readonly scripts?: Readonly<Record<string, string>>;
  readonly publishConfig?: Readonly<{ access?: string; provenance?: boolean }>;
  readonly repository?: Readonly<{ url?: string; directory?: string }>;
}

/** One entry a manifest publishes: a door, the condition resolved and the file behind it. */
interface EntryTarget {
  readonly door: string;
  readonly condition: string;
  readonly target: string;
}

export function readText(relative: string): string {
  return readFileSync(path.join(ROOT, relative), 'utf8');
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

/** One manifest, parsed from the file that owns it. */
export function manifestAt(relative: string): PackageManifest {
  const parsed = JSON.parse(readText(relative)) as PackageManifest;
  if (!isRecord(parsed)) throw new Error(`${relative} is not a JSON object`);
  return parsed;
}

export function manifestOf(directory: PackageDirectory): PackageManifest {
  return manifestAt(`packages/${directory}/package.json`);
}

export function readmeOf(directory: PackageDirectory): string {
  return readText(`packages/${directory}/README.md`);
}

/**
 * The one subpath that resolves to the manifest rather than to code.
 *
 * A door normally names an entry point with a `types` declaration and a `default` target. The
 * manifest is metadata: nothing is imported from it, so it must not be counted as an entry door
 * or held to the "resolves under `dist`" rule, but it must still be published so tooling can
 * read the manifest through the package specifier.
 */
export const MANIFEST_DOOR = './package.json';

/** The declared public entry doors of one package, in manifest order. */
export function entryDoors(manifest: PackageManifest): readonly string[] {
  return Object.keys(manifest.exports ?? {}).filter((door) => door !== MANIFEST_DOOR);
}

/** Every file an `exports` map resolves to, with the door and condition that reach it. */
export function entryTargets(manifest: PackageManifest): readonly EntryTarget[] {
  const targets: EntryTarget[] = [];
  for (const [door, value] of Object.entries(manifest.exports ?? {})) {
    if (door === MANIFEST_DOOR) continue;
    if (typeof value === 'string') {
      targets.push({ door, condition: 'default', target: value });
      continue;
    }
    if (!isRecord(value)) continue;
    for (const [condition, target] of Object.entries(value)) {
      if (typeof target === 'string') targets.push({ door, condition, target });
    }
  }
  return targets;
}

/** The tarball facts one worker has already read; a pack is a fact of the tree, not of the test. */
const packedEntriesCache = new Map<PackageDirectory, readonly string[]>();
const npmPackedEntriesCache = new Map<PackageDirectory, readonly string[]>();
const packedManifestCache = new Map<PackageDirectory, PackageManifest>();

/**
 * The package files `pnpm pack` would ship, read without writing a tarball.
 *
 * `--dry-run` prints the same member list `pack` archives, so a resolution claim rests on the
 * listing a publish would produce, not on `files` alone.
 */
export function packedEntries(directory: PackageDirectory): readonly string[] {
  const cached = packedEntriesCache.get(directory);
  if (cached !== undefined) return cached;
  const output = execFileSync('pnpm', ['pack', '--dry-run'], {
    cwd: path.join(ROOT, 'packages', directory),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: HANG_GUARD_MS,
  });
  const lines = output.split('\n').map((line) => line.trim());
  const start = lines.indexOf('Tarball Contents');
  const end = lines.indexOf('Tarball Details');
  if (start < 0 || end <= start) {
    throw new Error(`pnpm pack --dry-run for packages/${directory} printed no tarball listing`);
  }
  const entries = lines
    .slice(start + 1, end)
    .filter((line) => line !== '')
    .map((line) => line.replace(/^package\//, ''));
  packedEntriesCache.set(directory, entries);
  return entries;
}

/**
 * The package files `npm pack` would ship, read as JSON so a name is matched exactly.
 *
 * `npm` is the archiver the registry itself runs; its listing is the authority for the files a
 * publish uploads, `files` plus the members npm always adds (README, LICENSE, package.json).
 */
export function npmPackedEntries(directory: PackageDirectory): readonly string[] {
  const cached = npmPackedEntriesCache.get(directory);
  if (cached !== undefined) return cached;
  const output = execFileSync('npm', ['pack', '--dry-run', '--json'], {
    cwd: path.join(ROOT, 'packages', directory),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: HANG_GUARD_MS,
  });
  const parsed: unknown = JSON.parse(output);
  if (!isUnknownArray(parsed) || parsed.length === 0) {
    throw new Error(`npm pack --dry-run --json for packages/${directory} printed no pack record`);
  }
  const record: unknown = parsed[0];
  if (!isRecord(record) || !isUnknownArray(record['files'])) {
    throw new Error(`npm pack --dry-run --json for packages/${directory} printed no file list`);
  }
  const entries = record['files'].flatMap((file) =>
    isRecord(file) && typeof file['path'] === 'string' ? [file['path']] : [],
  );
  npmPackedEntriesCache.set(directory, entries);
  return entries;
}

/**
 * The manifest inside the tarball a publish would upload.
 *
 * `pnpm pack` is the archiver that rewrites the protocols a registry cannot resolve —
 * `workspace:*` becomes the lockstep version and `catalog:` the pinned one — so the published
 * dependency ranges are read from the archive, not from the workspace manifest.
 */
export function packedManifest(directory: PackageDirectory): PackageManifest {
  const cached = packedManifestCache.get(directory);
  if (cached !== undefined) return cached;
  const destination = mkdtempSync(path.join(os.tmpdir(), 'axiom-pack-'));
  try {
    execFileSync('pnpm', ['pack', '--pack-destination', destination], {
      cwd: path.join(ROOT, 'packages', directory),
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: HANG_GUARD_MS,
    });
    const tarball = readdirSync(destination).find((name) => name.endsWith('.tgz'));
    if (tarball === undefined) {
      throw new Error(`pnpm pack for packages/${directory} wrote no tarball`);
    }
    const text = execFileSync(
      'tar',
      ['-xzOf', path.join(destination, tarball), 'package/package.json'],
      { encoding: 'utf8', timeout: HANG_GUARD_MS },
    );
    const manifest = JSON.parse(text) as PackageManifest;
    packedManifestCache.set(directory, manifest);
    return manifest;
  } finally {
    rmSync(destination, { recursive: true, force: true });
  }
}

/** The licence a package must ship, and the problems that stop it being the root MIT text. */
export function licenceProblems(
  directory: PackageDirectory,
  packageLicence: string | undefined,
  rootLicence: string,
  entries: readonly string[],
): readonly string[] {
  const problems: string[] = [];
  if (packageLicence === undefined) problems.push(`packages/${directory} has no LICENSE`);
  else if (packageLicence !== rootLicence) {
    problems.push(`packages/${directory}/LICENSE differs from the root LICENSE`);
  }
  if (!entries.includes('LICENSE')) {
    problems.push(`the packages/${directory} tarball carries no LICENSE`);
  }
  return problems;
}

/**
 * The publishability metadata a registry page and a consumer read, checked against the tree.
 *
 * A missing description, homepage, issue tracker or keyword list is not a build failure, so
 * nothing else refuses it; these are the values npm renders before a host installs the package.
 */
export function manifestMetadataProblems(manifest: PackageManifest): readonly string[] {
  const problems: string[] = [];
  if (typeof manifest.description !== 'string' || manifest.description.trim() === '') {
    problems.push('missing description');
  }
  if (manifest.homepage !== REPOSITORY_URL) problems.push(`homepage is not ${REPOSITORY_URL}`);
  if (manifest.bugs?.url !== `${REPOSITORY_URL}/issues`) {
    problems.push(`bugs.url is not ${REPOSITORY_URL}/issues`);
  }
  // The clone URL npm renders beside the package. It is checked for the same reason as the other
  // two: the account name was once typed two ways across the manifests, and a link to an account
  // that does not exist is discovered by an adopter rather than by a gate.
  if (manifest.repository?.url !== `git+${REPOSITORY_URL}.git`) {
    problems.push(`repository.url is not git+${REPOSITORY_URL}.git`);
  }
  const keywords = manifest.keywords;
  // A keyword list a registry renders: at least one name, each non-empty, none repeated. How
  // many beyond that is the author's judgement, so no count is the contract.
  if (
    !Array.isArray(keywords) ||
    keywords.length === 0 ||
    keywords.some((keyword) => typeof keyword !== 'string' || keyword.trim() === '') ||
    new Set(keywords).size !== keywords.length
  ) {
    problems.push('keywords is not a non-empty list of distinct names');
  }
  if (manifest.license !== 'MIT') problems.push('license is not MIT');
  return problems;
}

/** The export targets the packed tarball does not carry, as `door condition -> target`. */
export function unresolvedTargets(
  manifest: PackageManifest,
  entries: readonly string[],
): readonly string[] {
  const present = new Set(entries);
  const missing: string[] = [];
  for (const { door, condition, target } of entryTargets(manifest)) {
    const file = target.replace(/^\.\//, '');
    if (!present.has(file)) missing.push(`${door} ${condition} -> ${target}`);
  }
  return missing;
}

/** The documented doors a manifest does not publish, and the published doors it does not document. */
export function doorProblems(
  manifest: PackageManifest,
  documented: readonly string[],
): readonly string[] {
  const published = new Set(entryDoors(manifest));
  const declared = new Set(documented);
  const problems: string[] = [];
  for (const door of documented) {
    if (!published.has(door)) problems.push(`documented door ${door} is not in the exports map`);
  }
  for (const door of published) {
    if (!declared.has(door)) problems.push(`published door ${door} is not documented`);
  }
  return problems;
}

/** The doors a README states on its "Every door is an `exports` entry" line. */
export function documentedRuntimeDoors(readme: string): readonly string[] {
  const match = /Every door is an `exports` entry of the manifest:([\s\S]*?)\.\n/.exec(readme);
  if (match?.[1] === undefined) return [];
  return [...match[1].matchAll(/`([^`]+)`/g)].flatMap((found) =>
    found[1] === undefined ? [] : [found[1]],
  );
}

/** The escrow proof's own text. */
export function escrowScript(): string {
  return readText('tools/escrow-check.sh');
}
