import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readWorkflow, runBlocks } from './workflow.js';
import type { WorkflowJob } from './workflow.js';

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
 * A hang guard for the child `pnpm pack`, `npm pack` and `git` processes a case spawns, not a
 * latency budget: the assertion reads the archive or the script's output, never how long the
 * process took. It is deliberately far above any observed duration, so a slow runner fails on a
 * real hang instead of on build load.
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

/**
 * One gate in the release list, and whether the escrow proof must name it.
 *
 * `escrow: true` is an obligation on `tools/escrow-check.sh`'s `GATES` array, not a description
 * of how the command is run. `escrow: false` names a gate a lane runs (the corpus oracle, the
 * browser journey) that the escrow proof deliberately does not repeat.
 */
export interface ReleaseGate {
  readonly command: string;
  readonly escrow: boolean;
}

/** One entry a manifest publishes: a door, the condition resolved and the file behind it. */
interface EntryTarget {
  readonly door: string;
  readonly condition: string;
  readonly target: string;
}

/** One `pnpm` invocation a lane or manifest names. */
interface ScriptReference {
  readonly kind: 'root' | 'package';
  readonly directory: string | undefined;
  readonly script: string;
  /** The file the reference was read from, so a dangling one names its owner. */
  readonly source: string;
}

/** Commands whose lane needs a browser, and the browser it needs. */
export const BROWSER_LANES: Readonly<Record<string, readonly string[]>> = {
  e2e: ['chromium'],
  'e2e:packed': ['chromium'],
  personas: ['chromium'],
};

/** `pnpm` subcommands that are not package scripts. */
const PNPM_BUILTINS: ReadonlySet<string> = new Set([
  'add',
  'audit',
  'bin',
  'config',
  'dedupe',
  'deploy',
  'dlx',
  'doctor',
  'env',
  'exec',
  'fetch',
  'find-hash',
  'help',
  'i',
  'import',
  'init',
  'install',
  'licenses',
  'link',
  'list',
  'ls',
  'outdated',
  'pack',
  'patch',
  'patch-commit',
  'patch-remove',
  'prune',
  'publish',
  'rb',
  'rebuild',
  'remove',
  'root',
  'run',
  'server',
  'setup',
  'store',
  'uninstall',
  'up',
  'update',
  'why',
]);

export function readText(relative: string): string {
  return readFileSync(path.join(ROOT, relative), 'utf8');
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error(`npm pack --dry-run --json for packages/${directory} printed no pack record`);
  }
  const record = parsed[0];
  if (!isRecord(record) || !Array.isArray(record['files'])) {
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

/** The workspace siblings a package imports, in the manifest's order. */
function workspaceDependencies(directory: PackageDirectory): readonly PackageDirectory[] {
  const dependencies = manifestOf(directory).dependencies ?? {};
  return PACKAGE_DIRECTORIES.filter(
    (candidate) => dependencies[`@azx-pbc/axiom-${candidate}`]?.startsWith('workspace:') === true,
  );
}

/**
 * The publish order the dependency graph allows.
 *
 * A package's tarball names its workspace siblings by version, so a sibling published later would
 * leave the registry with a range that resolves to nothing. The order is a topological sort with
 * a stable tie-break, so two valid orders cannot disagree between a test and the workflow.
 */
export function publishOrder(): readonly PackageDirectory[] {
  const ordered: PackageDirectory[] = [];
  const remaining = new Set<PackageDirectory>(PACKAGE_DIRECTORIES);
  while (remaining.size > 0) {
    const next = PACKAGE_DIRECTORIES.find(
      (candidate) =>
        remaining.has(candidate) &&
        workspaceDependencies(candidate).every((dependency) => !remaining.has(dependency)),
    );
    if (next === undefined) {
      throw new Error(`the workspace dependencies contain a cycle: ${[...remaining].join(', ')}`);
    }
    ordered.push(next);
    remaining.delete(next);
  }
  return ordered;
}

/** The `for package in …; do` lists one shell command or workflow owns. */
function packageLoops(text: string): readonly (readonly string[])[] {
  const loops: string[][] = [];
  for (const match of text.matchAll(/for package in ([^;\n]+); do/g)) {
    const list = (match[1] ?? '').trim();
    if (list !== '') loops.push(list.split(/\s+/));
  }
  return loops;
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

/**
 * Every `for package in …; do` list the escrow script owns: the pack-and-digest loop and the
 * cross-extraction comparison loop.
 */
export function escrowPackLoops(script: string): readonly (readonly string[])[] {
  return packageLoops(script);
}

/** The packages a loop omits, in the order the contract names them. */
export function missingPackages(
  packed: readonly string[],
  expected: readonly string[],
): readonly string[] {
  return expected.filter((name) => !packed.includes(name));
}

/** Every package the escrow proof packs when it packs and compares `loops`. */
export function missingPackagesAcross(
  loops: readonly (readonly string[])[],
  expected: readonly string[],
): readonly string[] {
  return expected.filter((name) => !loops.every((loop) => loop.includes(name)));
}

/**
 * The gate commands the escrow script runs, in the order it executes them.
 *
 * The script reads `spec/release/gates.json`, so the contract is what the script *runs*, not the
 * text it contains: `--list` resolves the same array and exits before any git work, which makes a
 * declarative rewrite of the script invisible to this assertion while a dropped gate still fails.
 */
export function escrowGateCommands(): readonly string[] {
  const output = execFileSync('bash', [path.join(ROOT, 'tools', 'escrow-check.sh'), '--list'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: HANG_GUARD_MS,
  });
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/** The root package scripts, keyed by name. */
export function rootScripts(): Readonly<Record<string, string>> {
  return manifestAt('package.json').scripts ?? {};
}

/**
 * The `run:` commands one workflow owns.
 *
 * The steps come from the parsed document, so a `run:` folded across lines, a comment that names
 * `pnpm`, or a `pnpm` inside a job's display name cannot enter the list. The run block itself is
 * shell, and the shell is what the runner executes, so its lines are read as the text they are.
 */
function workflowCommands(relative: string): readonly string[] {
  return runBlocks(readWorkflow(relative)).flatMap(({ run }) =>
    run
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => !line.startsWith('#'))
      .filter((line) => /(^|\s)pnpm\s/.test(line)),
  );
}

/**
 * The tracked release gate list.
 *
 * `spec/release/gates.json` is the one authority for what a release gate is. It is tracked, so a
 * clean checkout has it; `.shipwright/` is gitignored and **no test may require it**, because a
 * gate that cannot read its input on a clean checkout cannot go red there either. The release
 * owner reads this same file for `tools/escrow-check.sh`.
 */
export function readReleaseGates(root: string = ROOT): readonly ReleaseGate[] {
  const relative = path.join('spec', 'release', 'gates.json');
  const absolute = path.join(root, relative);
  if (!existsSync(absolute)) {
    throw new Error(`${relative} is missing; it is the tracked authority for the release gates`);
  }
  const parsed: unknown = JSON.parse(readFileSync(absolute, 'utf8'));
  if (!isRecord(parsed) || !Array.isArray(parsed['gates'])) {
    throw new Error(`${relative} states no gates list`);
  }
  const candidates: readonly unknown[] = parsed['gates'];
  if (candidates.length === 0) throw new Error(`${relative} states an empty gates list`);
  const gates: ReleaseGate[] = [];
  for (const candidate of candidates) {
    if (!isRecord(candidate)) {
      throw new Error(`${relative} has a gate without a command and an escrow flag`);
    }
    const command = candidate['command'];
    const escrow = candidate['escrow'];
    if (typeof command !== 'string' || command.trim() === '' || typeof escrow !== 'boolean') {
      throw new Error(`${relative} has a gate without a command and an escrow flag`);
    }
    gates.push({ command, escrow });
  }
  const commands = gates.map((gate) => gate.command);
  const duplicate = commands.find((command, index) => commands.indexOf(command) !== index);
  if (duplicate !== undefined) throw new Error(`${relative} names \`${duplicate}\` more than once`);
  return gates;
}

/** The tracked release gate list beside the repository it describes. */
export function releaseGates(): readonly ReleaseGate[] {
  return readReleaseGates();
}

/** Every command in the tracked release gate list, in order. */
export function releaseGateCommands(): readonly string[] {
  return releaseGates().map((gate) => gate.command);
}

/** The commands the escrow proof must name, in the order the list states them. */
export function escrowRequiredCommands(): readonly string[] {
  return releaseGates()
    .filter((gate) => gate.escrow)
    .map((gate) => gate.command);
}

/**
 * Why the escrow `GATES` array is not the tracked list's escrow obligations.
 *
 * The comparison is positional: the list is ordered, and a gate inserted, dropped or reordered
 * in the script must be a red test rather than a script that quietly runs a different set.
 */
export function escrowGateProblems(gates: readonly ReleaseGate[]): readonly string[] {
  const required = gates.filter((gate) => gate.escrow).map((gate) => gate.command);
  const actual = escrowGateCommands();
  const problems: string[] = [];
  if (actual.length !== required.length) {
    problems.push(
      `tools/escrow-check.sh runs ${String(actual.length)} gates; spec/release/gates.json requires ${String(required.length)}`,
    );
  }
  const length = Math.max(actual.length, required.length);
  for (let index = 0; index < length; index += 1) {
    if (required[index] !== actual[index]) {
      problems.push(
        `gate ${String(index + 1)}: spec/release/gates.json states \`${required[index] ?? '(none)'}\`; tools/escrow-check.sh runs \`${actual[index] ?? '(none)'}\``,
      );
    }
  }
  return problems;
}

/** The workflow files the lanes live in. */
export function workflowFiles(): readonly string[] {
  return readdirSync(path.join(ROOT, '.github', 'workflows'))
    .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
    .map((name) => `.github/workflows/${name}`);
}

/** Every `pnpm` invocation one command string names. */
export function scriptReferences(command: string, source: string): readonly ScriptReference[] {
  const references: ScriptReference[] = [];
  const pattern = /pnpm\s+(?:(?:--dir|-C)\s+(\S+)\s+)?(run\s+)?([A-Za-z0-9:_-]+)/g;
  for (const match of command.matchAll(pattern)) {
    const [, directory, runWord, name] = match;
    if (name === undefined || name.startsWith('-')) continue;
    if (directory !== undefined) {
      if (name === 'exec' || (runWord === undefined && PNPM_BUILTINS.has(name))) continue;
      references.push({ kind: 'package', directory, script: name, source });
      continue;
    }
    if (runWord !== undefined || PNPM_BUILTINS.has(name)) continue;
    references.push({ kind: 'root', directory: undefined, script: name, source });
  }
  return references;
}

/** Every command string a lane or manifest owns, with the file that owns it. */
function laneCommands(): readonly { command: string; source: string }[] {
  return [
    ...Object.entries(rootScripts()).map(([name, body]) => ({
      command: body,
      source: `package.json scripts.${name}`,
    })),
    ...workflowFiles().flatMap((file) =>
      workflowCommands(file).map((command) => ({ command, source: file })),
    ),
    ...escrowGateCommands().map((command) => ({
      command,
      source: 'tools/escrow-check.sh GATES',
    })),
    ...releaseGateCommands().map((command) => ({
      command,
      source: 'spec/release/gates.json',
    })),
  ];
}

/** The commands one lane kind names, each with the file it was read from. */
function referencesOf(kind: 'root' | 'package'): readonly ScriptReference[] {
  return laneCommands().flatMap(({ command, source }) =>
    scriptReferences(command, source).filter((reference) => reference.kind === kind),
  );
}

/** Every root script the workflows, the escrow gates, the passing commands and the manifests name. */
export function referencedRootScripts(): readonly ScriptReference[] {
  return referencesOf('root');
}

/** Every package script a lane names, with the directory that must define it. */
export function referencedPackageScripts(): readonly ScriptReference[] {
  return referencesOf('package');
}

/** The scripts a package directory defines, or `undefined` when the directory has no manifest. */
export function scriptsOf(directory: string): Readonly<Record<string, string>> | undefined {
  const relative = path.join(directory, 'package.json');
  if (!existsSync(path.join(ROOT, relative))) return undefined;
  return manifestAt(relative).scripts ?? {};
}

/** One reference to a script no manifest defines. */
interface DanglingScript {
  readonly script: string;
  readonly source: string;
}

/** The referenced scripts no manifest defines, naming the file that referenced each one. */
export function danglingRootScripts(
  references: readonly ScriptReference[],
  defined: ReadonlySet<string>,
): readonly DanglingScript[] {
  const seen = new Set<string>();
  const dangling: DanglingScript[] = [];
  for (const reference of references) {
    if (reference.kind !== 'root' || defined.has(reference.script)) continue;
    if (seen.has(reference.script)) continue;
    seen.add(reference.script);
    dangling.push({ script: reference.script, source: reference.source });
  }
  return dangling;
}

/** The install command that fetches one browser, read from the example that owns the lane. */
export function browserInstallCommand(browser: string): string {
  const scripts = scriptsOf('examples/web') ?? {};
  for (const [name, body] of Object.entries(scripts)) {
    if (body.includes('playwright install') && body.includes(browser)) {
      return `pnpm --dir examples/web run ${name}`;
    }
  }
  throw new Error(`no examples/web script runs "playwright install ${browser}"`);
}

/** The browsers every command in `commands` needs. */
function browsersRequiredBy(commands: readonly string[]): readonly string[] {
  const needed = new Set<string>();
  for (const command of commands) {
    for (const reference of scriptReferences(command, 'lane')) {
      for (const browser of BROWSER_LANES[reference.script] ?? []) needed.add(browser);
    }
  }
  return [...needed].sort();
}

/**
 * The browser installs a CI job's steps must carry for the commands it runs.
 *
 * A job that runs a browser lane without fetching the browser leaves the lane to fail at launch,
 * so the install command is required beside the lane rather than by convention. The caller passes
 * the job's parsed `run:` blocks — or a shell script's text — because both are shell the runner is
 * about to execute.
 */
export function missingBrowserInstalls(
  runs: readonly string[],
  commands: readonly string[],
): readonly string[] {
  const missing: string[] = [];
  for (const browser of browsersRequiredBy(commands)) {
    const install = browserInstallCommand(browser);
    if (!runs.some((run) => run.includes(install))) missing.push(`${browser} -> ${install}`);
  }
  return missing;
}

/** The run scripts of one parsed job, in execution order. */
export function runScriptsOf(job: WorkflowJob): readonly string[] {
  return job.steps.flatMap((step) => (step.run === undefined ? [] : [step.run]));
}

/** The packages a job publishes, in the order its own loop names them. */
export function releasePublishOrder(job: WorkflowJob): readonly string[] {
  const loops = job.steps.flatMap((step) => (step.run === undefined ? [] : packageLoops(step.run)));
  if (loops.length !== 1) {
    throw new Error(`job "${job.id}" declares ${loops.length} package loops, expected one`);
  }
  return loops[0] ?? [];
}

/** The workflow job that runs the escrow proof, parsed rather than sliced by indentation. */
export function escrowJob(): Readonly<{ workflow: string; name: string; job: WorkflowJob }> {
  for (const file of workflowFiles()) {
    const workflow = readWorkflow(file);
    for (const job of workflow.jobs) {
      if (runScriptsOf(job).some((run) => run.includes('tools/escrow-check.sh'))) {
        return { workflow: file, name: job.id, job };
      }
    }
  }
  throw new Error('no workflow job runs tools/escrow-check.sh');
}
