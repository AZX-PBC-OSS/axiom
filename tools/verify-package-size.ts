/**
 * Proves each published entry's import graph is the graph its door promises.
 *
 * Usage:
 *   tsx tools/verify-package-size.ts [--json]
 *
 * A consumer pays for two different things, and the repository measures them with two tools.
 * The shipped-bytes budget is `size-limit` (`.size-limit.ts`, `pnpm size:check`): what a
 * consumer's bundler emits after tree-shaking and minification. This tool measures the thing no
 * bundler number can describe: the module graph an entry instantiates. On Web and Node a bundler
 * drops an unused export, but Metro on Hermes does not: every module the entry reaches is
 * instantiated and parsed, so the closure is the device cost and an upper bound for the browser.
 *
 * The measurement is the static workspace-import closure of the built `dist` entry across both
 * relative specifiers and published `@azx-pbc/*` workspace package specifiers: sorted by path,
 * summed raw, and gzipped as one concatenation. No bundler and no third-party module take part, so
 * the number is a function of the commit and the toolchain, not of a minifier's version.
 *
 * What is left here is architecture, not budget: which modules a door reaches, that the JSON
 * compile path does not reach the YAML parser, and that every bare specifier a shipped module
 * imports is a declared dependency and every declared dependency is imported. Graph byte ceilings
 * stay here only where `size-limit` cannot bundle the door (such as the Node bin `compiler-cli`).
 * Every ceiling is re-measured on every run by `test/packaging/size-budget.test.ts`, which states
 * the delta.
 *
 * Published doors are derived directly from every published workspace package's `exports` and
 * `bin` maps, plus the explicit `door-*` single-name import entries: they are not separate published
 * doors, but they are the graph a caller who imports one function receives.
 */
import { readFileSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { parse } from '@babel/parser';
import { isEntryPoint, repoRootFrom } from './cli.js';
import { workspacePackages } from './workspace-packages.js';

/** One published door, and (where a bundler cannot measure it) the bytes its graph may not exceed. */
export interface EntryBudget {
  /** The workspace package directory under `packages/`. */
  readonly package: string;
  /** The name this report uses for the door. */
  readonly entry: string;
  /** The entry module, relative to the package directory. */
  readonly module: string;
  /**
   * The door's raw and gzip graph ceiling. Absent for every door `size-limit` budgets; present
   * only where a bundler cannot measure the door at all.
   */
  readonly ceilingRaw?: number;
  readonly ceilingGzip?: number;
}

/** One entry's measured graph. */
export interface MeasuredEntry {
  readonly budget: EntryBudget;
  /** Every module the entry reaches, relative to the repository root, sorted. */
  readonly modules: readonly string[];
  readonly raw: number;
  readonly gzip: number;
}

/** One published door derived from a workspace package manifest's `exports` or `bin` map. */
export interface PublishedDoor {
  /** The workspace package directory name under `packages/`. */
  readonly package: string;
  /** The published npm package name (`@azx-pbc/...`). */
  readonly packageName: string;
  /** The manifest key (`'.'`, `'./testing'`, `'bin:axiom-cli'`, `'./styles.css'`). */
  readonly exportKey: string;
  /** The full import specifier for `exports` entries, or the bin name for `bin` entries. */
  readonly specifier: string;
  /** The report name for this door. */
  readonly entry: string;
  /** The target path relative to the package directory, without a leading `./`. */
  readonly module: string;
  /** Whether the target is executable JS code or a non-JS published asset (such as CSS). */
  readonly kind: 'code' | 'asset';
}

interface PackageManifest {
  readonly name: string;
  readonly dependencies: Readonly<Record<string, string>>;
  readonly peerDependencies: Readonly<Record<string, string>>;
  readonly exports?: unknown;
  readonly bin?: unknown;
}

interface PublishedPackageRecord {
  readonly package: string;
  readonly directory: string;
  readonly name: string;
  readonly manifest: PackageManifest;
}

interface WorkspaceExportIndex {
  readonly specifiers: ReadonlyMap<string, string>;
  readonly packageNames: ReadonlySet<string>;
  readonly peerDependenciesByPackage: ReadonlyMap<string, ReadonlySet<string>>;
}

/** The repository root this tool measures from. */
export const REPOSITORY_ROOT = repoRootFrom(import.meta.url);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readStringMap(value: unknown): Readonly<Record<string, string>> {
  if (!isRecord(value)) return {};
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') result[key] = entry;
  }
  return result;
}

function readPackageManifest(manifestPath: string): PackageManifest {
  const parsed: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (!isRecord(parsed) || typeof parsed['name'] !== 'string') {
    throw new Error(`${manifestPath} is not a valid package manifest`);
  }
  return {
    name: parsed['name'],
    dependencies: readStringMap(parsed['dependencies']),
    peerDependencies: readStringMap(parsed['peerDependencies']),
    exports: parsed['exports'],
    bin: parsed['bin'],
  };
}

/** Resolves the runtime JS/asset file path from one `exports` target entry. */
function resolveExportTarget(target: unknown): string | undefined {
  if (typeof target === 'string') return target;
  if (!isRecord(target)) return undefined;
  for (const condition of ['default', 'react-native', 'browser', 'import'] as const) {
    if (condition in target) {
      const resolved = resolveExportTarget(target[condition]);
      if (resolved !== undefined) return resolved;
    }
  }
  return undefined;
}

function normalizeRelativeModule(target: string): string {
  return target.replace(/^\.\//, '');
}

function doorEntryName(packageDir: string, exportKey: string): string {
  if (exportKey === '.') return `${packageDir}-root`;
  if (exportKey.startsWith('bin:')) {
    const binName = exportKey.slice('bin:'.length).replace(/^axiom-/, '');
    return `${packageDir}-${binName}`;
  }
  const subpath = exportKey.replace(/^\.\//, '');
  if (packageDir === 'runtime' && subpath === 'messages/categories') {
    return 'runtime-message-categories';
  }
  return `${packageDir}-${subpath.replace(/\//g, '-')}`;
}

function exportSpecifier(packageName: string, exportKey: string): string {
  if (exportKey === '.') return packageName;
  return `${packageName}/${exportKey.replace(/^\.\//, '')}`;
}

function isCodeModule(modulePath: string): boolean {
  return modulePath.endsWith('.js') || modulePath.endsWith('.mjs') || modulePath.endsWith('.cjs');
}

/** Every published (non-private) workspace package under `packages/`, sorted by directory. */
function publishedPackages(root: string): readonly PublishedPackageRecord[] {
  const found: PublishedPackageRecord[] = [];
  for (const entry of workspacePackages(root)) {
    if (entry.private || !entry.directory.startsWith('packages/')) continue;
    const packageDir = entry.directory.slice('packages/'.length);
    const manifest = readPackageManifest(path.join(root, entry.directory, 'package.json'));
    found.push({
      package: packageDir,
      directory: entry.directory,
      name: entry.name,
      manifest,
    });
  }
  return found;
}

/**
 * Every published door derived directly from each published workspace package's `exports` and
 * `bin` maps (excluding `./package.json`).
 */
export function publishedDoors(root: string = REPOSITORY_ROOT): readonly PublishedDoor[] {
  const doors: PublishedDoor[] = [];
  for (const pkg of publishedPackages(root)) {
    const exportsField = pkg.manifest.exports;
    if (isRecord(exportsField)) {
      for (const [exportKey, target] of Object.entries(exportsField)) {
        if (exportKey === './package.json') continue;
        const rawTarget = resolveExportTarget(target);
        if (rawTarget === undefined || rawTarget.endsWith('package.json')) continue;
        const modulePath = normalizeRelativeModule(rawTarget);
        doors.push({
          package: pkg.package,
          packageName: pkg.name,
          exportKey,
          specifier: exportSpecifier(pkg.name, exportKey),
          entry: doorEntryName(pkg.package, exportKey),
          module: modulePath,
          kind: isCodeModule(modulePath) ? 'code' : 'asset',
        });
      }
    }
    const binField = pkg.manifest.bin;
    if (typeof binField === 'string') {
      const modulePath = normalizeRelativeModule(binField);
      const binName = pkg.name.split('/').at(-1) ?? pkg.package;
      doors.push({
        package: pkg.package,
        packageName: pkg.name,
        exportKey: `bin:${binName}`,
        specifier: binName,
        entry: doorEntryName(pkg.package, `bin:${binName}`),
        module: modulePath,
        kind: isCodeModule(modulePath) ? 'code' : 'asset',
      });
    } else if (isRecord(binField)) {
      for (const [binName, target] of Object.entries(binField)) {
        if (typeof target !== 'string') continue;
        const modulePath = normalizeRelativeModule(target);
        doors.push({
          package: pkg.package,
          packageName: pkg.name,
          exportKey: `bin:${binName}`,
          specifier: binName,
          entry: doorEntryName(pkg.package, `bin:${binName}`),
          module: modulePath,
          kind: isCodeModule(modulePath) ? 'code' : 'asset',
        });
      }
    }
  }
  return doors;
}

/** Every published JS code door derived from the workspace manifests' `exports` and `bin` maps. */
export function publishedCodeDoors(root: string = REPOSITORY_ROOT): readonly PublishedDoor[] {
  return publishedDoors(root).filter((door) => door.kind === 'code');
}

/** Every published non-JS asset door (such as stylesheets) derived from `exports` maps. */
export function publishedAssetDoors(root: string = REPOSITORY_ROOT): readonly PublishedDoor[] {
  return publishedDoors(root).filter((door) => door.kind === 'asset');
}

const WORKSPACE_INDEX_CACHE = new Map<string, WorkspaceExportIndex>();

/** Maps every published workspace package specifier to its built absolute `.js` path. */
function workspaceExportIndex(root: string): WorkspaceExportIndex {
  const cached = WORKSPACE_INDEX_CACHE.get(root);
  if (cached !== undefined) return cached;
  const specifiers = new Map<string, string>();
  const packageNames = new Set<string>();
  const peerDependenciesByPackage = new Map<string, ReadonlySet<string>>();
  for (const pkg of publishedPackages(root)) {
    packageNames.add(pkg.name);
    peerDependenciesByPackage.set(pkg.name, new Set(Object.keys(pkg.manifest.peerDependencies)));
  }
  for (const door of publishedCodeDoors(root)) {
    if (door.exportKey.startsWith('bin:')) continue;
    specifiers.set(door.specifier, path.resolve(root, 'packages', door.package, door.module));
  }
  const index: WorkspaceExportIndex = {
    specifiers,
    packageNames,
    peerDependenciesByPackage,
  };
  WORKSPACE_INDEX_CACHE.set(root, index);
  return index;
}

/**
 * Upper-bound graph byte ceilings for doors that `size-limit` cannot bundle for a browser target.
 *
 * `compiler-cli` is a Node bin importing `node:fs` and friends; its closure spans both
 * `packages/compiler/dist` and the `@azx-pbc/axiom-runtime` doors it imports.
 */
const GRAPH_CEILINGS: Readonly<
  Record<string, { readonly ceilingRaw: number; readonly ceilingGzip: number }>
> = {
  'compiler-cli': {
    ceilingRaw: 3_750_000,
    ceilingGzip: 875_000,
  },
};

/**
 * Single-name import entries that are not separate manifest `exports` entries.
 *
 * `door-compile` fails if the YAML front door is ever folded back into `compile.ts`;
 * `door-form-provider` is the heaviest single-function import in the repository and is reported
 * explicitly rather than hidden inside a barrel measurement.
 */
export const SINGLE_NAME_DOORS: readonly EntryBudget[] = [
  { package: 'compiler', entry: 'door-compile', module: 'dist/compile.js' },
  { package: 'compiler', entry: 'door-parse-expr', module: 'dist/expr/parser.js' },
  { package: 'react', entry: 'door-form-provider', module: 'dist/FormProvider.js' },
  { package: 'builder', entry: 'door-create-empty', module: 'dist/schema/document.js' },
];

/**
 * Every published code door across all workspace packages (derived from each manifest's `exports`
 * and `bin` maps), plus the single-name import entries, measured by the cross-package graph walk
 * on every run.
 *
 * Bytes are reported for every door and gated here where `size-limit` cannot bundle the door.
 * Every other door carries its byte budget in `.size-limit.ts`, and
 * `test/packaging/size-budget.test.ts` enforces bidirectional parity.
 */
export const ENTRY_BUDGETS: readonly EntryBudget[] = [
  ...publishedCodeDoors(REPOSITORY_ROOT).map((door): EntryBudget => {
    const ceiling = GRAPH_CEILINGS[door.entry];
    return {
      package: door.package,
      entry: door.entry,
      module: door.module,
      ...(ceiling === undefined ? {} : ceiling),
    };
  }),
  ...SINGLE_NAME_DOORS,
];

/**
 * The specifiers one module reaches through a static import or re-export.
 *
 * `@babel/parser` reads the emitted JavaScript rather than a pattern matching its text: a
 * refusal sentence that happens to contain the word "import" and a quoted string is not a
 * module, and a regex cannot tell the two apart. The parser is already a root devDependency
 * (`@babel/parser`, MIT) for gates that must read code rather than text.
 */
export function importSpecifiersOf(text: string): readonly string[] {
  const ast = parse(text, { sourceType: 'module' });
  const found: string[] = [];
  for (const statement of ast.program.body) {
    if (statement.type === 'ImportDeclaration') {
      found.push(statement.source.value);
      continue;
    }
    if (statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportAllDeclaration') {
      const source = statement.source;
      if (source !== null && source !== undefined) found.push(source.value);
    }
  }
  return found;
}

/** Whether a specifier names a file in this package rather than a module a host resolves. */
function isRelative(specifier: string): boolean {
  return specifier.startsWith('./') || specifier.startsWith('../');
}

/** The package name a bare specifier names: `@scope/name` or the first segment. */
export function packageNameOf(specifier: string): string {
  const segments = specifier.split('/');
  const [first, second] = segments;
  if (first === undefined) return specifier;
  return first.startsWith('@') && second !== undefined ? `${first}/${second}` : first;
}

interface GraphReadCache {
  readonly specifiers: Map<string, Promise<readonly string[]>>;
  readonly bytes: Map<string, Promise<Buffer>>;
}

function readSpecifiersCached(
  file: string,
  cache: GraphReadCache | undefined,
): Promise<readonly string[]> {
  if (cache === undefined) {
    return readFile(file, 'utf8').then(importSpecifiersOf);
  }
  const existing = cache.specifiers.get(file);
  if (existing !== undefined) return existing;
  const pending = readFile(file, 'utf8').then(importSpecifiersOf);
  cache.specifiers.set(file, pending);
  return pending;
}

function readBytesCached(file: string, cache: GraphReadCache | undefined): Promise<Buffer> {
  if (cache === undefined) return readFile(file);
  const existing = cache.bytes.get(file);
  if (existing !== undefined) return existing;
  const pending = readFile(file);
  cache.bytes.set(file, pending);
  return pending;
}

async function walkModuleGraph(
  root: string,
  packageDirectory: string,
  entryModule: string,
  cache: GraphReadCache | undefined,
): Promise<readonly string[]> {
  const workspace = workspaceExportIndex(root);
  const entry = path.join(root, packageDirectory, entryModule);
  const reached = new Set<string>();
  const pending = [entry];
  while (pending.length > 0) {
    const file = pending.pop();
    if (file === undefined || reached.has(file)) continue;
    reached.add(file);
    for (const specifier of await readSpecifiersCached(file, cache)) {
      if (isRelative(specifier)) {
        pending.push(path.resolve(path.dirname(file), specifier));
        continue;
      }
      const workspaceTarget = workspace.specifiers.get(specifier);
      if (workspaceTarget !== undefined) {
        pending.push(workspaceTarget);
        continue;
      }
      if (workspace.packageNames.has(packageNameOf(specifier))) {
        throw new Error(
          `unresolved workspace specifier "${specifier}" imported from ${path.relative(root, file)}`,
        );
      }
    }
  }
  return [...reached].sort();
}

/**
 * Every JavaScript module one entry reaches through static relative and workspace `@azx-pbc/*`
 * imports, sorted.
 *
 * A missing module or an unresolved workspace package subpath is an error rather than a short
 * graph: an entry whose graph cannot be read has not been built, and a gate that measured
 * nothing would pass.
 */
export async function moduleGraphOf(
  root: string,
  packageDirectory: string,
  entryModule: string,
): Promise<readonly string[]> {
  return walkModuleGraph(root, packageDirectory, entryModule, undefined);
}

async function measureEntryWithCache(
  root: string,
  budget: EntryBudget,
  cache: GraphReadCache | undefined,
): Promise<MeasuredEntry> {
  const modules = await walkModuleGraph(
    root,
    path.join('packages', budget.package),
    budget.module,
    cache,
  );
  const contents = await Promise.all(modules.map((file) => readBytesCached(file, cache)));
  const raw = contents.reduce((total, content) => total + content.length, 0);
  // One concatenation of the graph in a fixed order: the same bytes on every run, so a dither
  // in one module cannot be lost against another's.
  const gzip = gzipSync(Buffer.concat(contents), { level: 9 }).length;
  return {
    budget,
    modules: modules.map((file) => path.relative(root, file)),
    raw,
    gzip,
  };
}

/** One entry's graph, measured. */
export async function measureEntry(root: string, budget: EntryBudget): Promise<MeasuredEntry> {
  return measureEntryWithCache(root, budget, undefined);
}

/** Every budgeted entry, measured. */
export async function measureBudgets(
  root: string = REPOSITORY_ROOT,
  budgets: readonly EntryBudget[] = ENTRY_BUDGETS,
): Promise<readonly MeasuredEntry[]> {
  // Doors share most of the runtime/compiler closure; request-scoped memoization avoids
  // re-reading and re-parsing the same built `.js` modules across all entries.
  const cache: GraphReadCache = { specifiers: new Map(), bytes: new Map() };
  return Promise.all(budgets.map((budget) => measureEntryWithCache(root, budget, cache)));
}

/** Bytes as the report spells them: KiB below a mebibyte, MiB above. */
export function formatBytes(bytes: number): string {
  const kib = bytes / 1024;
  return kib >= 1024 ? `${(kib / 1024).toFixed(2)} MiB` : `${kib.toFixed(1)} KiB`;
}

/** How much room a ceiling leaves over the measured value, as a percentage of the measurement. */
export function headroomPercent(current: number, ceiling: number): number {
  if (current === 0) return 0;
  return ((ceiling - current) / current) * 100;
}

/** One entry's line: the graph's raw and gzip bytes, and the ceiling where one exists. */
export function describeMeasurement(measured: MeasuredEntry): string {
  const { budget, raw, gzip, modules } = measured;
  const graph = `${budget.entry.padEnd(26)} ${String(modules.length).padStart(4)} modules   raw ${formatBytes(raw).padStart(9)}   gzip ${formatBytes(gzip).padStart(8)}`;
  if (budget.ceilingRaw === undefined || budget.ceilingGzip === undefined) return graph;
  const rawRoom = headroomPercent(raw, budget.ceilingRaw);
  const gzipRoom = headroomPercent(gzip, budget.ceilingGzip);
  return `${graph}   ceiling raw ${formatBytes(budget.ceilingRaw).padStart(9)} (${rawRoom.toFixed(1)}% headroom)   gzip ${formatBytes(budget.ceilingGzip).padStart(8)} (${gzipRoom.toFixed(1)}% headroom)`;
}

/**
 * The entries that outgrew a ceiling, each naming the current value, the ceiling and the overage.
 *
 * Only doors that `size-limit` cannot bundle carry a ceiling here; a door without one is reported
 * by `describeMeasurement` and gated by `.size-limit.ts`.
 */
export function budgetProblems(measured: readonly MeasuredEntry[]): readonly string[] {
  const problems: string[] = [];
  for (const entry of measured) {
    const { budget, raw, gzip } = entry;
    const { ceilingRaw, ceilingGzip } = budget;
    if (ceilingRaw === undefined || ceilingGzip === undefined) continue;
    const overRaw = raw - ceilingRaw;
    const overGzip = gzip - ceilingGzip;
    if (overRaw > 0) {
      problems.push(
        `${budget.entry}: raw ${formatBytes(raw)} exceeds its ${formatBytes(ceilingRaw)} ceiling by ${formatBytes(overRaw)}`,
      );
    }
    if (overGzip > 0) {
      problems.push(
        `${budget.entry}: gzip ${formatBytes(gzip)} exceeds its ${formatBytes(ceilingGzip)} ceiling by ${formatBytes(overGzip)}`,
      );
    }
  }
  return problems;
}

/**
 * Peers a platform UI package declares for the host's own mount, not for an import in its modules.
 *
 * `react-dom` and `expo` are the host's runtime contracts beside `react`: a component tree is
 * painted through `react`, and the host supplies the DOM or Expo runtime. Every other declared
 * member is still held to a direct import or a peer forwarded from an imported workspace package.
 */
const HOST_PLATFORM_PEERS: ReadonlySet<string> = new Set(['react-dom', 'expo']);

/** Every shipped JavaScript module and declaration file under one package's built `dist`. */
async function shippedDistFiles(
  directory: string,
): Promise<{ readonly js: readonly string[]; readonly dts: readonly string[] }> {
  const js: string[] = [];
  const dts: string[] = [];
  const pending = [directory];
  while (pending.length > 0) {
    const current = pending.pop();
    if (current === undefined) continue;
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) pending.push(file);
      else if (entry.name.endsWith('.js')) js.push(file);
      else if (entry.name.endsWith('.d.ts')) dts.push(file);
    }
  }
  return { js: js.sort(), dts: dts.sort() };
}

/**
 * The specifiers one declaration file names, type-only imports included.
 *
 * A types-only dependency is real: `dist/index.d.ts` naming `@azx-pbc/axiom-builder` is a package
 * a consumer's compiler must resolve, and the manifest has to declare it even when no shipped
 * module imports it at runtime. Without this half, the "declared but never imported" check would
 * report a correct manifest as an unused install.
 */
export function declarationSpecifiersOf(text: string): readonly string[] {
  const ast = parse(text, { sourceType: 'module', plugins: ['typescript'] });
  const found: string[] = [];
  for (const statement of ast.program.body) {
    if (statement.type === 'ImportDeclaration') {
      found.push(statement.source.value);
      continue;
    }
    if (statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportAllDeclaration') {
      const source = statement.source;
      if (source !== null && source !== undefined) found.push(source.value);
    }
  }
  return found;
}

/**
 * The manifest problems of one package: a bare import nobody declared, and a declared
 * dependency no published module imports.
 *
 * Both published members count as an import: a `.js` module is executed by a consumer, and a
 * `.d.ts` beside it is what their compiler reads. `devDependencies` are not considered: a
 * specifier that only a development tool installed is a missing dependency, not an oversight the
 * consumer can repair. A peer dependency declared because a directly imported workspace package
 * requires that peer (such as `@azx-pbc/axiom` forwarding `react` from `@azx-pbc/axiom-react`)
 * is valid peer forwarding.
 */
export async function dependencyProblems(
  root: string,
  packageName: string,
): Promise<readonly string[]> {
  const directory = path.join(root, 'packages', packageName);
  const manifest = readPackageManifest(path.join(directory, 'package.json'));
  const declared = new Set([
    ...Object.keys(manifest.dependencies),
    ...Object.keys(manifest.peerDependencies),
  ]);
  const builtins = new Set(builtinModules);
  const imported = new Set<string>();
  const undeclared = new Set<string>();
  const dist = path.join(directory, 'dist');
  const { js, dts } = await shippedDistFiles(dist);
  const published = [
    ...js.map(async (file) => [file, importSpecifiersOf(await readFile(file, 'utf8'))] as const),
    ...dts.map(
      async (file) => [file, declarationSpecifiersOf(await readFile(file, 'utf8'))] as const,
    ),
  ];

  for (const [, specifiers] of await Promise.all(published)) {
    for (const specifier of specifiers) {
      if (isRelative(specifier)) continue;
      const bare = specifier.startsWith('node:') ? specifier.slice('node:'.length) : specifier;
      if (builtins.has(bare)) continue;
      const packageRoot = packageNameOf(specifier);
      imported.add(packageRoot);
      if (!declared.has(packageRoot)) undeclared.add(packageRoot);
    }
  }

  const problems: string[] = [];
  for (const dependency of [...undeclared].sort()) {
    problems.push(
      `packages/${packageName}: a published module imports "${dependency}", which the manifest does not declare`,
    );
  }
  const platformPeers = new Set(
    [...HOST_PLATFORM_PEERS].filter(
      (name) =>
        manifest.peerDependencies[name] !== undefined &&
        manifest.peerDependencies['react'] !== undefined,
    ),
  );
  const workspace = workspaceExportIndex(root);
  const forwardedPeers = new Set<string>();
  for (const importedPkg of imported) {
    const depPeers = workspace.peerDependenciesByPackage.get(importedPkg);
    if (depPeers === undefined) continue;
    for (const peer of depPeers) {
      if (manifest.peerDependencies[peer] !== undefined) forwardedPeers.add(peer);
    }
  }
  for (const dependency of [...declared].sort()) {
    if (
      imported.has(dependency) ||
      platformPeers.has(dependency) ||
      forwardedPeers.has(dependency)
    ) {
      continue;
    }
    problems.push(
      `packages/${packageName}: "${dependency}" is declared but no published module imports it`,
    );
  }
  return problems;
}

/** The manifest problems of every published workspace package. */
export async function allDependencyProblems(
  root: string = REPOSITORY_ROOT,
  budgets?: readonly EntryBudget[],
): Promise<readonly string[]> {
  const packages =
    budgets === undefined
      ? publishedPackages(root)
          .map((pkg) => pkg.package)
          .sort()
      : [...new Set(budgets.map((budget) => budget.package))].sort();
  const perPackage = await Promise.all(
    packages.map((packageName) => dependencyProblems(root, packageName)),
  );
  return perPackage.flat();
}

interface Arguments {
  readonly json: boolean;
}

function parseArguments(argv: readonly string[]): Arguments {
  let json = false;
  for (const argument of argv) {
    if (argument === '--json') {
      json = true;
      continue;
    }
    throw new Error(`unknown argument "${argument}"; usage: verify-package-size.ts [--json]`);
  }
  return { json };
}

async function main(argv: readonly string[]): Promise<number> {
  const { json } = parseArguments(argv);
  const measured = await measureBudgets();
  const problems = [...budgetProblems(measured), ...(await allDependencyProblems())];

  if (json) {
    process.stdout.write(
      `${JSON.stringify(
        measured.map((entry) => ({
          entry: entry.budget.entry,
          package: entry.budget.package,
          modules: entry.modules.length,
          raw: entry.raw,
          gzip: entry.gzip,
          ceilingRaw: entry.budget.ceilingRaw,
          ceilingGzip: entry.budget.ceilingGzip,
        })),
        null,
        2,
      )}\n`,
    );
  } else {
    const lines = measured.map(describeMeasurement);
    process.stdout.write(`${lines.join('\n')}\n`);
  }

  if (problems.length > 0) {
    process.stderr.write(
      `package size gate failed:\n${problems.map((problem) => `  ${problem}`).join('\n')}\n`,
    );
    return 1;
  }
  return 0;
}

// Compared by real path, so the gate runs however the caller reached it: `tsx` resolves the
// entry module to its real path while `process.argv[1]` keeps the path that was typed.
if (isEntryPoint(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : 'package size gate failed'}\n`,
    );
    process.exitCode = 1;
  }
}
