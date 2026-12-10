/**
 * Proves a client bundle was assembled without the build-time packages.
 *
 * Usage:
 *   tsx tools/verify-client-bundle.ts <output-dir> <required-marker>... \
 *     [--expect <path-substring>]... [--require-map]
 *
 * Every emitted code file is read and searched for a module path or string literal that only the
 * compiler carries, so a build that quietly pulls `@azx-pbc/axiom-compiler` into a client fails
 * here instead of shipping it. `--expect` names a bundle kind that must be present (an export
 * that silently produced one platform would otherwise pass), and each required marker must
 * appear somewhere in the output so an empty directory cannot pass. A source map is not code and
 * is left out of that search: its `sourcesContent` embeds the original text of every module,
 * comments included, so a doc comment naming a package would read as a leak. What a map records
 * is searched where it belongs, in its `sources` list.
 *
 * `--require-map` makes the absence claim rest on a source map rather than on emitted bytes.
 * A compiled bundle — Hermes bytecode above all — spells no module path, so searching it proves
 * nothing about which modules went in. The map's `sources` list is the assembly record, so this
 * mode requires one parsed map beside each expected bundle — `<bundle>.map` — and refuses a
 * compiler entry in any of them; a build that lost its maps fails rather than passing the
 * absence half by default.
 *
 * The markers alone are a denylist, so the map path also holds an allowlist: every module the
 * map records under `node_modules` names a package root, and a root outside `ALLOWED_PACKAGES`
 * is a dependency the client did not declare. A `node:` built-in is refused outright. The map
 * must also be the one that records this bundle: a JavaScript map names it in `file`, and every
 * map must carry non-empty `mappings` and at least one source of the application itself.
 */
import { readdir, readFile } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { isEntryPoint } from './cli.js';

/**
 * A module path or literal that reaches a bundle only through a package a client must not ship:
 * the compiler, the authoring store and the authoring UI beside it, and the compiler's own
 * dependency and refusal text. The two path forms matter because a source map records the file a
 * module came from (`packages/compiler/dist/compile.js`), not the specifier a source wrote.
 */
const FORBIDDEN_MARKERS = [
  '@azx-pbc/axiom-compiler',
  '@azx-pbc/axiom-builder',
  '@azx-pbc/axiom-form-builder',
  'packages/compiler/src/',
  'packages/compiler/dist/',
  'packages/builder/src/',
  'packages/builder/dist/',
  'packages/form-builder/src/',
  'packages/form-builder/dist/',
  '@cfworker/json-schema',
  'EXPR_SOURCE_NOT_COMPILED',
  'expression source text requires the Expr v1 parser',
] as const;

/**
 * The package roots a client bundle may carry.
 *
 * The list is closed on purpose: a module under `node_modules` is a dependency the build
 * inlined, and an inlined dependency is shipped code. It names the runtime and the bindings,
 * the runtime's three declared dependencies, React and its scheduler, and the host platform the
 * Expo example builds against — including the Metro require shim and React Native's polyfills,
 * which Metro injects rather than this repository importing them. A root outside the set is a
 * dependency nobody declared for the device, so the gate refuses it instead of shipping it.
 */
const ALLOWED_PACKAGES: ReadonlySet<string> = new Set([
  '@azx-pbc/axiom-runtime',
  '@azx-pbc/axiom-react',
  '@azx-pbc/axiom-native',
  'decimal.js',
  // The reference renderer's own declared dependencies: the month grid and its date maths, the
  // signature pad, and the focusable/tabbable discovery the reveal resolver reads. `AGENTS.md`
  // names each with its licence; the allowlist lagged behind.
  'react-day-picker',
  'date-fns',
  '@date-fns/tz',
  'signature_pad',
  'tabbable',
  '@noble/hashes',
  'make-plural',
  'react',
  'react-dom',
  'scheduler',
  // The React Native / Expo host platform. Metro injects its require shim (`@expo/cli`) and
  // the polyfills React Native installs (`@react-native/js-polyfills`, `promise`,
  // `whatwg-fetch`, `regenerator-runtime`, …) into every device bundle.
  '@expo/cli',
  '@react-native/asset-utils',
  '@react-native/js-polyfills',
  '@react-native/normalize-colors',
  '@react-native/virtualized-lists',
  '@ungap/structured-clone',
  'base64-js',
  'expo',
  'expo-asset',
  'expo-constants',
  'expo-modules-core',
  'flow-enums-runtime',
  'invariant',
  'memoize-one',
  'nullthrows',
  'promise',
  'react-native',
  'regenerator-runtime',
  'stacktrace-parser',
  'whatwg-fetch',
  'whatwg-url-minimum',
  // The Expo example's own declared dependencies. The offline proof is a real database on the
  // device, so `expo-sqlite` is in the graph by declaration, and `await-lock` is the write lock
  // it serialises transactions with. Expo's entry imports its devtools client on the device as
  // it does the CLI's require shim, and Babel emits `@babel/runtime`'s async-generator helpers
  // for the same platform target. Each is code the example asked for, not a build-time package
  // arriving unnoticed, which is what this list exists to catch.
  'expo-sqlite',
  'await-lock',
  'react-native-safe-area-context',
  '@expo/devtools',
  '@babel/runtime',
]);

/** Every Node built-in, bare and `node:`-prefixed, so either spelling is refused. */
const NODE_BUILTINS: ReadonlySet<string> = new Set(
  builtinModules.flatMap((name) => [name, `node:${name}`]),
);

/** One emitted file and its text. A binary bundle keeps its ASCII literals. */
export interface BundleFile {
  readonly path: string;
  readonly text: string;
}

/** One emitted source map's assembly record. */
export interface BundleSourceMap {
  readonly path: string;
  readonly sources: readonly string[];
  /**
   * The bundle basename a JavaScript map records. Hermes external maps omit it; for those the
   * application source stands in for the association.
   */
  readonly file: string | undefined;
  /** The encoded mappings; an empty string is a map that records no assembly. */
  readonly mappings: string;
}

/** The package root one map source belongs to, or `undefined` when it is not a package. */
function packageNameOf(source: string): string | undefined {
  const normalised = source.replaceAll('\\', '/');
  // The last `node_modules/` is the package's own directory: pnpm's `.pnpm/<id>/node_modules/`
  // nests one, and a hoisted install has only the one.
  const index = normalised.lastIndexOf('node_modules/');
  if (index < 0) return undefined;
  const parts = normalised.slice(index + 'node_modules/'.length).split('/');
  const first = parts[0];
  if (first === undefined || first === '') return undefined;
  if (!first.startsWith('@')) return first;
  const second = parts[1];
  return second === undefined ? undefined : `${first}/${second}`;
}

/** The Node built-in one map source names, bare or `node:`-prefixed, or `undefined`. */
function nodeBuiltinOf(source: string): string | undefined {
  const named = source.startsWith('\u0000') ? source.slice(1) : source;
  if (named.startsWith('node:')) return named.slice('node:'.length);
  return NODE_BUILTINS.has(named) ? named : undefined;
}

/**
 * Whether a map source is the application's own code rather than a dependency or a virtual
 * module. It is the association a `file`-less Hermes map can still state.
 */
function isApplicationSource(source: string): boolean {
  if (source.startsWith('\u0000')) return false;
  if (source.includes('node_modules/')) return false;
  return !source.includes('packages/');
}

/** One forbidden marker found in the bundle. */
export interface ForeignEntry {
  readonly marker: string;
  readonly file: string;
}

async function filesUnder(directory: string): Promise<readonly string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await filesUnder(entryPath)));
    } else if (entry.isFile()) {
      files.push(entryPath);
    }
  }
  return files;
}

/** Every file under `directory`, in a stable order so a failure is reproducible. */
export async function readBundle(directory: string): Promise<readonly BundleFile[]> {
  const paths = await filesUnder(directory);
  const files: BundleFile[] = [];
  for (const file of [...paths].sort()) {
    files.push({ path: path.relative(directory, file), text: await readFile(file, 'utf8') });
  }
  return files;
}

/**
 * Every forbidden marker the emitted code carries, with the file that carries it.
 *
 * A source map is skipped. It is the assembly record rather than code: its `sourcesContent`
 * embeds the original text of every module, comments included, so a doc comment naming the
 * authoring package would read as a leak while nothing of that package went in. The record is
 * read where it belongs, by name, in `forbiddenSources`.
 */
export function forbiddenEntries(files: readonly BundleFile[]): readonly ForeignEntry[] {
  const found: ForeignEntry[] = [];
  for (const file of files) {
    if (file.path.endsWith('.map')) continue;
    for (const marker of FORBIDDEN_MARKERS) {
      if (file.text.includes(marker)) found.push({ marker, file: file.path });
    }
  }
  return found;
}

/**
 * One source map's assembly record, or the reason it is not one.
 *
 * An empty `sources` list is the one shape a parser accepts while recording no assembly at all,
 * so it is refused here: a gate that counted it as evidence would pass a map that proves
 * nothing. `sourceRoot` is resolved into each source before any package check, because the map's
 * assembly record is the root and the entry together. `mappings` and `file` are read for the
 * association check, and a non-string value of any of them is a map no bundler wrote.
 */
function parseMap(file: BundleFile): BundleSourceMap | string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(file.text);
  } catch {
    return 'is not JSON';
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return 'is not a source map object';
  }
  const record = parsed as Readonly<Record<string, unknown>>;
  const sources = record['sources'];
  if (!Array.isArray(sources) || sources.some((entry) => typeof entry !== 'string')) {
    return 'has no string `sources` list';
  }
  if (sources.length === 0) return 'has an empty `sources` list';
  const sourceRoot = record['sourceRoot'];
  if (sourceRoot !== undefined && typeof sourceRoot !== 'string') {
    return 'has a non-string `sourceRoot`';
  }
  const mappings = record['mappings'];
  if (typeof mappings !== 'string') return 'has no string `mappings`';
  const named = record['file'];
  if (named !== undefined && typeof named !== 'string') return 'has a non-string `file`';
  const entries = sources as readonly string[];
  const rooted =
    sourceRoot === undefined || sourceRoot === ''
      ? entries
      : entries.map((source) => `${sourceRoot}${source}`);
  return { path: file.path, sources: rooted, file: named, mappings };
}

/** Every emitted source map under the output, parsed into its assembly record. */
export function sourceMapsOf(files: readonly BundleFile[]): readonly BundleSourceMap[] {
  const maps: BundleSourceMap[] = [];
  for (const file of files) {
    if (!file.path.endsWith('.map')) continue;
    const map = parseMap(file);
    if (typeof map === 'string') {
      throw new Error(`${file.path} ${map}, so the bundle's assembly cannot be checked`);
    }
    maps.push(map);
  }
  return maps;
}

/** The forbidden modules any map's source list names. */
export function forbiddenSources(maps: readonly BundleSourceMap[]): readonly ForeignEntry[] {
  const found: ForeignEntry[] = [];
  for (const map of maps) {
    for (const source of map.sources) {
      for (const marker of FORBIDDEN_MARKERS) {
        if (source.includes(marker)) found.push({ marker, file: `${map.path} :: ${source}` });
      }
    }
  }
  return found;
}

/**
 * Every map source that is a Node built-in or a package root outside the allowlist.
 *
 * A `node:` reference is refused by name, because a bundler that could not resolve it may have
 * left the specifier in the map. A package root is refused when the allowlist does not name it,
 * so an inlined dependency is a declared decision rather than a silent arrival.
 */
export function disallowedSources(maps: readonly BundleSourceMap[]): readonly ForeignEntry[] {
  const found: ForeignEntry[] = [];
  for (const map of maps) {
    for (const source of map.sources) {
      const builtin = nodeBuiltinOf(source);
      if (builtin !== undefined) {
        found.push({ marker: `node:${builtin}`, file: `${map.path} :: ${source}` });
        continue;
      }
      const dependency = packageNameOf(source);
      if (dependency !== undefined && !ALLOWED_PACKAGES.has(dependency)) {
        found.push({ marker: dependency, file: `${map.path} :: ${source}` });
      }
    }
  }
  return found;
}

/** The required markers no emitted code file carries, and the bundle kinds no code path matches. */
export function missingEvidence(
  files: readonly BundleFile[],
  required: readonly string[],
  expected: readonly string[],
): readonly string[] {
  const emitted = files.filter((file) => !file.path.endsWith('.map'));
  const missing: string[] = [];
  for (const marker of required) {
    if (!emitted.some((file) => file.text.includes(marker))) {
      missing.push(`no file carries the required marker "${marker}"`);
    }
  }
  for (const kind of expected) {
    if (!emitted.some((file) => file.path.includes(kind))) {
      missing.push(`no emitted file is part of the required "${kind}" bundle`);
    }
  }
  return missing;
}

/**
 * The one map's problems recording `bundlePath`, without the expected-kind prefix.
 *
 * A JavaScript map names the bundle it records in `file`, so a map copied from another chunk
 * fails on the name. Hermes external maps omit `file`; for those the application source is the
 * association. Every format must record non-empty `mappings`, because a map with none is a
 * parsed object that proves no assembly.
 */
function associationProblems(bundlePath: string, map: BundleSourceMap): readonly string[] {
  const problems: string[] = [];
  if (!bundlePath.endsWith('.hbc')) {
    const basename = path.basename(bundlePath);
    if (map.file === undefined) {
      problems.push('does not name the bundle in `file`');
    } else if (map.file !== basename) {
      problems.push(`names "${map.file}" in \`file\`, not "${basename}"`);
    }
  }
  if (map.mappings.trim() === '') problems.push('records no `mappings`');
  if (!map.sources.some(isApplicationSource)) {
    problems.push('names no source of this application');
  }
  return problems;
}

/**
 * The bundles whose source map is missing or does not record that bundle.
 *
 * A map counts only when it sits beside the bundle it records, as `<bundle>.map`, and its own
 * record agrees: the name a JavaScript map states, non-empty mappings, and a source of the
 * application. A map that merely shares a directory with the bundle — a sibling emitted for
 * another chunk — says nothing about what went into this one.
 */
export function missingMaps(
  files: readonly BundleFile[],
  expected: readonly string[],
  maps: readonly BundleSourceMap[] = sourceMapsOf(files),
): readonly string[] {
  const mapByPath = new Map(maps.map((map) => [map.path, map]));
  if (expected.length === 0) {
    return maps.length === 0
      ? ['the bundle carries no source map, so its assembly is unknown']
      : [];
  }
  const problems: string[] = [];
  for (const kind of expected) {
    const bundles = files.filter((file) => !file.path.endsWith('.map') && file.path.includes(kind));
    const unassociated: string[] = [];
    let associated = false;
    for (const bundle of bundles) {
      const map = mapByPath.get(`${bundle.path}.map`);
      if (map === undefined) continue;
      const found = associationProblems(bundle.path, map);
      if (found.length === 0) {
        associated = true;
        break;
      }
      for (const problem of found) {
        unassociated.push(`the "${kind}" bundle's source map ${problem}`);
      }
    }
    if (associated) continue;
    if (unassociated.length > 0) problems.push(...unassociated);
    else {
      problems.push(
        `the "${kind}" bundle carries no adjacent source map, so its assembly is unknown`,
      );
    }
  }
  return problems;
}

interface Arguments {
  readonly directory: string;
  readonly required: readonly string[];
  readonly expected: readonly string[];
  readonly requireMap: boolean;
}

function parseArguments(argv: readonly string[]): Arguments {
  const positional: string[] = [];
  const expected: string[] = [];
  let requireMap = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === undefined) continue;
    if (argument === '--expect') {
      const kind = argv[index + 1];
      if (kind === undefined) throw new Error('--expect needs a path substring');
      expected.push(kind);
      index += 1;
    } else if (argument === '--require-map') {
      requireMap = true;
    } else {
      positional.push(argument);
    }
  }
  const [directory, ...required] = positional;
  if (directory === undefined || required.length === 0) {
    throw new Error(
      'usage: verify-client-bundle.ts <output-dir> <required-marker>... [--expect <path-substring>]... [--require-map]',
    );
  }
  return { directory, required, expected, requireMap };
}

/** The problems one bundle has, or none. */
async function verifyBundle(
  directory: string,
  required: readonly string[],
  expected: readonly string[],
  requireMap: boolean,
): Promise<readonly string[]> {
  const files = await readBundle(directory);
  if (files.length === 0) {
    throw new Error(`no files under ${directory}; build the bundle before verifying it`);
  }
  const problems = [
    ...forbiddenEntries(files).map(
      (entry) => `${entry.file} carries the forbidden marker "${entry.marker}"`,
    ),
    ...missingEvidence(files, required, expected),
  ];
  const maps = sourceMapsOf(files);
  const assemblyProblems = [
    ...forbiddenSources(maps).map(
      (entry) => `${entry.file} names the forbidden marker "${entry.marker}"`,
    ),
    ...disallowedSources(maps).map(
      (entry) =>
        `${entry.file} names "${entry.marker}", which is not an allowed dependency of a client bundle`,
    ),
  ];
  if (!requireMap) return [...problems, ...assemblyProblems];
  return [...problems, ...missingMaps(files, expected, maps), ...assemblyProblems];
}

async function main(argv: readonly string[]): Promise<number> {
  const { directory, required, expected, requireMap } = parseArguments(argv);
  const problems = await verifyBundle(directory, required, expected, requireMap);
  if (problems.length > 0) {
    process.stderr.write(
      `bundle verification failed for ${directory}:\n${problems.map((problem) => `  ${problem}`).join('\n')}\n`,
    );
    return 1;
  }
  const files = await readBundle(directory);
  const kinds = expected.length === 0 ? '' : `, bundles ${expected.join(', ')}`;
  const maps = requireMap ? ', source maps checked, packages allowed' : '';
  process.stdout.write(
    `${directory}: ${String(files.length)} files${kinds}${maps}, no forbidden marker, carries ${required.join(', ')}\n`,
  );
  return 0;
}

// Compared by real path, so the gate runs however the caller reached it: `tsx` resolves the
// entry module to its real path while `process.argv[1]` keeps the path that was typed, and a
// symlinked invocation — a package `bin`, a checkout behind a link — would otherwise exit 0
// having verified nothing.
if (isEntryPoint(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    // A usage mistake or an unbuilt output directory: the message is the report, and a
    // stack trace would bury it.
    process.stderr.write(
      `${error instanceof Error ? error.message : 'bundle verification failed'}\n`,
    );
    process.exitCode = 1;
  }
}
