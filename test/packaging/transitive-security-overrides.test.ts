import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { extractTar } from '@cyclonedx/cdxgen/managers/docker';
import semver from 'semver';
import { describe, expect, it } from 'vitest';

/**
 * The seven transitive overrides that cross a major line, checked against the call shape each
 * parent actually makes, plus the scoped `semver` 7.x override for `@cyclonedx/cdxgen`.
 *
 * `tar`, `minimatch`, and `css-what` are pinned by `overrides` in `pnpm-workspace.yaml` because
 * the 7.x, 10.x, and 6.x lines carry HIGH and moderate advisories. An override crosses a major
 * line silently: the name still resolves and still exports what the parent imports, so
 * `pnpm sbom:gen` passed while the runtime contract underneath had changed. `@cyclonedx/cdxgen`
 * pinned `tar@7.5.22` and pipelined `x()` — the tar 7 writable-stream form — and `tar@8` throws
 * `extract needs input or file` for that shape before reading a byte, which reached the operator
 * as an unhandled rejection in `cdxgen -t docker`. `patches/@cyclonedx__cdxgen@12.9.3.patch` moves
 * its three call sites to the `file` / `input` form the tar 8 migration names, so the archive
 * extraction below is the consumer's real path, not a stand-in for it.
 *
 * The minimatch override floor tracks GHSA-p9q2-3w37-w9wr (CVE-2026-162207), a superlinear
 * compile-time CPU DoS in mergeRows patched in 11.0.25, and the case below pins that floor on
 * every workspace consumer.
 *
 * The glob override floor tracks GHSA-c2rc-mfgr-7g6v (CVE-2026-162274),
 * GHSA-hp5p-9wvv-f553 (CVE-2026-162277), and GHSA-ph72-6qx5-m2gq. The first two are patched in
 * 14.0.9, while the third affects glob through 15.0.4 and no 14.x release carries the fix. The
 * cases below pin the resolved glob version and its minimatch edge through `@cyclonedx/cdxgen`
 * and exercise the map-workspaces consumer path against glob 15.
 *
 * `css-what` 8.x is ESM-only (`engines.node >= 20.19.0`), keeps `parse` / `stringify` /
 * `isTraversal` / `SelectorType` / `AttributeAction`, and hardens selector parsing against raw
 * structural delimiters and unbounded recursion. `@cyclonedx/cdxgen` imports `load` from
 * `cheerio`, which delegates selector queries to `cheerio-select` and `css-select`; the cases
 * below exercise both the ESM and CJS `cheerio` entry points against the overridden `css-what`.
 *
 * `plist@<5.0.1` is overridden to `^5.0.1` because `expo` -> `@expo/config-plugins` -> `xcode`
 * -> `simple-plist` pins `plist@3.1.1`, whose binary parser resolves shared object references
 * without memoisation and recurses without bound on cycles (GHSA-rwwr-mcmf-whxp). `plist@5` is
 * ESM while `simple-plist` is CommonJS and reaches it through `__importDefault(require("plist"))`;
 * the cases below resolve `plist` from the installed `simple-plist`/`xcode` chain, exercise
 * `simple-plist` XML parse and build and `xcode`'s project parse path, and prove a chained cyclic
 * binary plist is rejected instead of recursing without bound.
 *
 * `parse5@>=7.0.0 <8.1.1` is overridden to `^8.1.1` because `@cyclonedx/cdxgen` -> `cheerio`
 * pins `parse5@7.3.0` along with its 7.x tree adapter and parser stream. Two consecutive low
 * surrogates threw an uncaught `RangeError` in the 7.x parser (GHSA-wp8c-jm64-5g84); the cases
 * below resolve `parse5` through the installed `cheerio` consumer, exercise selector extraction
 * through both the ESM and CJS entries and streaming through the 7.x parser stream, and prove the
 * low-surrogate input parses without throwing. The older `parse5@5.1.1` and `parse5@6.0.1` copies
 * under `@arethetypeswrong/cli` -> `cli-highlight` stay outside the override range.
 *
 * `semver@>=7.0.0 <7.8.6` is overridden to `^7.8.6` because `@cyclonedx/cdxgen` pins `7.8.5`,
 * which is affected by GHSA-rfgr-cjwv-66j6 (CVE-2026-137201). Scoping the override to the
 * vulnerable 7.x range lifts `@cyclonedx/cdxgen` to `7.8.6` while leaving `@babel/core` on its
 * already-patched `6.3.2` line. The cases below pin both resolved versions and exercise the
 * `semver` API surface `@cyclonedx/cdxgen` calls from its resolved module.
 *
 * `domutils@<4.1.0` is overridden to exact `4.1.2` because the four installed direct parents of
 * `domutils` are `cheerio`, `cheerio-select`, `css-select`, and `htmlparser2` (all currently
 * declare `domutils` 3.x ranges), reached dev-only through
 * `@cyclonedx/cdxgen@12.9.3 -> cheerio@1.2.0` (`cheerio` directly depends on `htmlparser2` and
 * `cheerio-select`, and `cheerio-select` depends on `css-select`). `domutils@3.2.2` is affected
 * by two high advisories (GHSA-42h4-gpjh-8xhf removeSubsets excessive CPU, GHSA-67qx-9g9r-35qr
 * getFeed feed-item collection and nested media) and four moderate ones (quadratic find/findAll,
 * text-extraction and findOne/existsOne stack overflows, compareDocumentPosition quadratic
 * time), all patched in 4.1.0. The version pin on `4.1.2` (asserted below as `>= 4.1.2`)
 * carries the CPU/quadratic and stack-overflow advisories; the cases below are output
 * compatibility checks, not bounded-work proofs. `domutils@4.1.2` is ESM-only and dropped
 * `isTag` from its surface while css-select's default adapter and cheerio-select's `find` still
 * call it, so `patches/domutils@4.1.2.patch` re-exports it from `domhandler`; the cases below
 * pin the resolved version on all four consumer edges, execute cheerio's parse, selector, text
 * and traversal paths plus `getFeed`'s outermost-item and nested-media handling through the
 * installed consumers, and check deep and wide tree traversal output.
 *
 * What this does not cover: the daemon's own image export needs a reachable Docker socket, so the
 * two `input`-shape sites are pinned here as tar's documented contract rather than executed
 * through `exportImage`. The glob, minimatch, css-what, domutils, plist, parse5, and semver cases
 * execute their real parent paths; end-to-end Expo native builds and non-pnpm cdxgen invocations
 * remain tool-level lanes.
 */

const ROOT = path.resolve(import.meta.dirname, '..', '..');

/** The installed `@cyclonedx/cdxgen` manifest the SBOM path runs through. */
function cdxgenManifest(): string {
  return realpathSync(path.join(ROOT, 'node_modules/@cyclonedx/cdxgen/package.json'));
}

/** A one-file archive: `h`, containing `hello`. */
const ONE_FILE_ARCHIVE = gunzipSync(
  Buffer.from(
    'H4sIAHUEEGsAA8tgoD0wMDAwMzFRANHmZqZgGghgNAiYKRiaGhuYGBgYGZoYKhgYGhqZmzIoGNDBbQylxSWJRUCnFGUmZ+BTV56RmpqDRx7VUwrUdSTtQEZqTk4+10C7YhSMglEwCkYBvQEA7ffIpwAIAAA=',
    'base64',
  ),
);

function extractedEntry(directory: string): string {
  return readFileSync(path.join(directory, 'h'), 'utf8');
}

/** Run `body` against a fresh archive directory, removed whatever it leaves behind. */
async function inArchiveDirectory(
  body: (archive: string, root: string) => Promise<void>,
  archiveBytes: Uint8Array = ONE_FILE_ARCHIVE,
): Promise<void> {
  const workspace = mkdtempSync(path.join(tmpdir(), 'axiom-tar-override-'));
  try {
    const archive = path.join(workspace, 'image.tar.gz');
    const root = path.join(workspace, 'root');
    writeFileSync(archive, archiveBytes);
    mkdirSync(root);
    await body(archive, root);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

/** The tar contracts the patched consumer and these archive fixtures use. */
interface TarModule {
  readonly x: (options: { readonly C: string; readonly input: Readable }) => Promise<void>;
  readonly WriteEntry: new (
    data: {
      readonly path: string;
      readonly type?: 'File' | 'SymbolicLink';
      readonly linkpath?: string;
    },
    body?: string,
  ) => unknown;
  readonly createSync: (
    options: { readonly portable: true; readonly preservePaths?: true },
    entries: readonly unknown[],
  ) => Iterable<Uint8Array>;
}

/** The ESM entry cdxgen's `import { x } from "tar"` resolves, from the installed consumer. */
async function tarFromCdxgen(): Promise<TarModule> {
  // Resolve from the real installed consumer, not the workspace root or an unrelated store.
  const requireFromCdxgen = createRequire(cdxgenManifest());
  const tarManifestPath = realpathSync(requireFromCdxgen.resolve('tar/package.json'));
  const tarManifest = requireFromCdxgen(tarManifestPath) as { readonly module?: unknown };
  if (typeof tarManifest.module !== 'string') throw new Error('tar states no ESM entry');
  const tarModule = pathToFileURL(
    path.resolve(path.dirname(tarManifestPath), tarManifest.module),
  ).href;
  return (await import(tarModule)) as TarModule;
}

const GLOB_MINIMUM_VERSION = '15.0.5';
const MINIMATCH_MINIMUM_VERSION = '11.0.25';
const CSS_WHAT_MINIMUM_VERSION = '8.1.0';
const DOMUTILS_MINIMUM_VERSION = '4.1.2';
const PLIST_MINIMUM_VERSION = '5.0.1';
const PARSE5_MINIMUM_VERSION = '8.1.1';
const SEMVER_MINIMUM_VERSION = '7.8.6';
const BABEL_SEMVER_MINIMUM_VERSION = '6.3.2';

/** Subset of the `semver` surface `@cyclonedx/cdxgen` imports across its helpers and Arborist. */
interface CdxgenSemverModule {
  readonly clean: (version: string) => string | null;
  readonly coerce: (version: string) => { readonly version: string } | null;
  readonly compareLoose: (a: string, b: string) => -1 | 0 | 1;
  readonly gte: (a: string, b: string) => boolean;
  readonly intersects: (r1: string, r2: string) => boolean;
  readonly maxSatisfying: (versions: readonly string[], range: string) => string | null;
  readonly parse: (version: string) => { readonly version: string } | null;
  readonly satisfies: (
    version: string,
    range: string,
    optionsOrLoose?: boolean | { readonly includePrerelease?: boolean; readonly loose?: boolean },
  ) => boolean;
  readonly valid: (version: string) => string | null;
}

function isCdxgenSemverModule(value: unknown): value is CdxgenSemverModule {
  return (
    typeof value === 'object' &&
    value !== null &&
    'clean' in value &&
    typeof value.clean === 'function' &&
    'coerce' in value &&
    typeof value.coerce === 'function' &&
    'compareLoose' in value &&
    typeof value.compareLoose === 'function' &&
    'gte' in value &&
    typeof value.gte === 'function' &&
    'intersects' in value &&
    typeof value.intersects === 'function' &&
    'maxSatisfying' in value &&
    typeof value.maxSatisfying === 'function' &&
    'parse' in value &&
    typeof value.parse === 'function' &&
    'satisfies' in value &&
    typeof value.satisfies === 'function' &&
    'valid' in value &&
    typeof value.valid === 'function'
  );
}

/** The `semver` module resolved from the installed `@cyclonedx/cdxgen` consumer. */
function semverFromCdxgen(): CdxgenSemverModule {
  const loaded: unknown = createRequire(cdxgenManifest())('semver');
  if (!isCdxgenSemverModule(loaded)) {
    throw new Error('semver resolved from @cyclonedx/cdxgen is missing expected exports');
  }
  return loaded;
}

/** Minimal Cheerio selector surface exercised by `@cyclonedx/cdxgen` and selector checks. */
interface CheerioSelection {
  readonly length: number;
  readonly text: () => string;
  readonly attr: (name: string) => string | undefined;
  readonly first: () => CheerioSelection;
  readonly last: () => CheerioSelection;
  readonly next: () => CheerioSelection;
  readonly prev: () => CheerioSelection;
  readonly siblings: () => CheerioSelection;
}

type CheerioApi = (selector: string) => CheerioSelection;

interface CheerioModule {
  readonly load: (html: string) => CheerioApi;
  readonly stringStream: (
    options: Readonly<Record<string, never>>,
    callback: (error: Error | null | undefined, loaded: CheerioApi) => void,
  ) => {
    readonly write: (chunk: string) => void;
    readonly end: (chunk: string) => void;
  };
}

/** The ESM entry cdxgen's `import { load } from "cheerio"` resolves, from the installed consumer. */
async function cheerioEsmFromCdxgen(): Promise<CheerioModule> {
  const requireFromCdxgen = createRequire(cdxgenManifest());
  const cheerioManifestPath = realpathSync(requireFromCdxgen.resolve('cheerio/package.json'));
  const cheerioManifest = requireFromCdxgen(cheerioManifestPath) as { readonly module?: unknown };
  if (typeof cheerioManifest.module !== 'string') throw new Error('cheerio states no ESM entry');
  const cheerioModule = pathToFileURL(
    path.resolve(path.dirname(cheerioManifestPath), cheerioManifest.module),
  ).href;
  return (await import(cheerioModule)) as CheerioModule;
}

/** The CJS entry resolved from `@cyclonedx/cdxgen` to verify synchronous `require(esm)` on Node. */
function cheerioCjsFromCdxgen(): CheerioModule {
  return createRequire(cdxgenManifest())('cheerio') as CheerioModule;
}

/** The `domutils` surface css-select's default adapter, cheerio-select, and the feed path use. */
interface DomutilsModule {
  readonly DocumentPosition: {
    readonly PRECEDING: number;
    readonly FOLLOWING: number;
    readonly CONTAINS: number;
    readonly CONTAINED_BY: number;
  };
  readonly compareDocumentPosition: (nodeA: unknown, nodeB: unknown) => number;
  readonly findAll: (isMatch: (node: unknown) => boolean, nodes: readonly unknown[]) => unknown[];
  readonly findOne: (isMatch: (node: unknown) => boolean, nodes: readonly unknown[]) => unknown;
  readonly getAttributeValue: (element: unknown, name: string) => string | undefined;
  readonly getFeed: (document: readonly unknown[]) => unknown;
  readonly getElementById: (id: string, nodes: readonly unknown[]) => unknown;
  readonly getName: (element: unknown) => string;
  readonly isTag: (node: unknown) => boolean;
  readonly removeSubsets: (nodes: readonly unknown[]) => unknown[];
  readonly textContent: (node: unknown) => string;
  readonly uniqueSort: <T>(nodes: readonly T[]) => T[];
}

function isDomutilsDocumentPosition(value: unknown): value is DomutilsModule['DocumentPosition'] {
  return (
    typeof value === 'object' &&
    value !== null &&
    'PRECEDING' in value &&
    typeof value.PRECEDING === 'number' &&
    'FOLLOWING' in value &&
    typeof value.FOLLOWING === 'number' &&
    'CONTAINS' in value &&
    typeof value.CONTAINS === 'number' &&
    'CONTAINED_BY' in value &&
    typeof value.CONTAINED_BY === 'number'
  );
}

function isDomutilsModule(value: unknown): value is DomutilsModule {
  return (
    typeof value === 'object' &&
    value !== null &&
    'DocumentPosition' in value &&
    isDomutilsDocumentPosition(value.DocumentPosition) &&
    'compareDocumentPosition' in value &&
    typeof value.compareDocumentPosition === 'function' &&
    'findAll' in value &&
    typeof value.findAll === 'function' &&
    'findOne' in value &&
    typeof value.findOne === 'function' &&
    'getAttributeValue' in value &&
    typeof value.getAttributeValue === 'function' &&
    'getFeed' in value &&
    typeof value.getFeed === 'function' &&
    'getElementById' in value &&
    typeof value.getElementById === 'function' &&
    'getName' in value &&
    typeof value.getName === 'function' &&
    'isTag' in value &&
    typeof value.isTag === 'function' &&
    'removeSubsets' in value &&
    typeof value.removeSubsets === 'function' &&
    'textContent' in value &&
    typeof value.textContent === 'function' &&
    'uniqueSort' in value &&
    typeof value.uniqueSort === 'function'
  );
}

/** The `domutils` module the CJS consumers `require(esm)`-load, from a specific consumer. */
function domutilsFromConsumer(consumerManifest: string): DomutilsModule {
  const loaded: unknown = createRequire(consumerManifest)('domutils');
  if (!isDomutilsModule(loaded)) {
    throw new Error(`domutils resolved from ${consumerManifest} is missing expected exports`);
  }
  return loaded;
}

/** A parsed feed: the shape `getFeed` produces from an RSS or Atom document. */
interface ParsedFeed {
  readonly type: string;
  readonly items: readonly {
    readonly title?: string;
    readonly media: readonly { readonly url?: string; readonly medium?: string }[];
  }[];
}

/** The htmlparser2 entry cheerio's htmlparser2 parse path runs through. */
interface Htmlparser2Module {
  readonly parseDocument: (html: string) => unknown;
  readonly parseFeed: (feed: string) => ParsedFeed | null;
}

function isHtmlparser2Module(value: unknown): value is Htmlparser2Module {
  return (
    typeof value === 'object' &&
    value !== null &&
    'parseDocument' in value &&
    typeof value.parseDocument === 'function' &&
    'parseFeed' in value &&
    typeof value.parseFeed === 'function'
  );
}

/** The htmlparser2 module resolved from the installed `cheerio` consumer. */
function htmlparser2FromCheerio(cheerioManifest: string): Htmlparser2Module {
  const loaded: unknown = createRequire(cheerioManifest)('htmlparser2');
  if (!isHtmlparser2Module(loaded)) {
    throw new Error(`htmlparser2 resolved from ${cheerioManifest} is missing expected exports`);
  }
  return loaded;
}

/** The domutils and htmlparser2 modules reached from the installed cdxgen -> cheerio chain. */
function domutilsConsumer(): {
  readonly domutils: DomutilsModule;
  readonly htmlparser2: Htmlparser2Module;
} {
  const cheerioManifest = dependencyManifestFrom(cdxgenManifest(), 'cheerio');
  const cheerioSelectManifest = dependencyManifestFrom(cheerioManifest, 'cheerio-select');
  return {
    domutils: domutilsFromConsumer(dependencyManifestFrom(cheerioSelectManifest, 'css-select')),
    htmlparser2: htmlparser2FromCheerio(cheerioManifest),
  };
}

function isJsonObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readJsonObject(filePath: string): Readonly<Record<string, unknown>> {
  const value: unknown = JSON.parse(readFileSync(filePath, 'utf8'));
  if (!isJsonObject(value)) throw new Error(`${filePath} is not a JSON object`);
  return value;
}

/** Resolves the installed manifest of `packageName` reached from a specific consumer file. */
function dependencyManifestFrom(consumerFilePath: string, packageName: string): string {
  const canonicalRoot = realpathSync(ROOT);
  const requireFromConsumer = createRequire(realpathSync(consumerFilePath));
  const entry = realpathSync(requireFromConsumer.resolve(packageName));
  for (let directory = path.dirname(entry); ; directory = path.dirname(directory)) {
    const candidate = path.join(directory, 'package.json');
    if (existsSync(candidate)) {
      const manifestPath = realpathSync(candidate);
      if (readJsonObject(manifestPath)['name'] === packageName) {
        if (!manifestPath.startsWith(`${canonicalRoot}${path.sep}`)) {
          throw new Error(`${packageName} resolved outside workspace root: ${manifestPath}`);
        }
        return manifestPath;
      }
    }
    if (path.dirname(directory) === directory) {
      throw new Error(`${packageName} resolved to ${entry}, which has no package manifest`);
    }
  }
}

/** Resolves the version of `packageName` installed for a specific consumer file inside `ROOT`. */
function dependencyVersionFrom(consumerFilePath: string, packageName: string): string {
  const manifestPath = dependencyManifestFrom(consumerFilePath, packageName);
  const manifest = readJsonObject(manifestPath);
  const version = manifest['version'];
  if (typeof version !== 'string') {
    throw new Error(`${manifestPath} declares no string version`);
  }
  return version;
}

/** The `@expo/config-plugins` manifest the mobile example reaches through `expo`. */
function expoConfigPluginsManifest(): string {
  const requireFromExample = createRequire(path.join(ROOT, 'examples/mobile-rn-expo/package.json'));
  const expoManifest = realpathSync(requireFromExample.resolve('expo/package.json'));
  return dependencyManifestFrom(expoManifest, '@expo/config-plugins');
}

interface SimplePlistModule {
  readonly parse: (value: string | Buffer) => unknown;
  readonly stringify: (value: Readonly<Record<string, unknown>>) => string;
}

interface PlistModule {
  readonly parseBinary: (data: Uint8Array) => unknown;
}

interface XcodeProject {
  readonly parseSync: () => XcodeProject;
  readonly writeSync: () => string;
  readonly getFirstProject: () => {
    readonly uuid: string;
    readonly firstProject: { readonly isa: string };
  };
}

interface XcodeModule {
  readonly project: (filePath: string) => XcodeProject;
}

interface ExpoPlistConsumer {
  readonly xcode: XcodeModule;
  readonly simplePlist: SimplePlistModule;
  readonly plist: PlistModule;
}

/** The installed xcode, simple-plist, and plist modules reached from the Expo chain. */
function expoPlistConsumer(): ExpoPlistConsumer {
  const configPluginsManifest = expoConfigPluginsManifest();
  const requireFromConfigPlugins = createRequire(configPluginsManifest);
  const xcodeManifest = dependencyManifestFrom(configPluginsManifest, 'xcode');
  const requireFromXcode = createRequire(xcodeManifest);
  const simplePlistEntry = realpathSync(requireFromXcode.resolve('simple-plist'));
  return {
    xcode: requireFromConfigPlugins('xcode') as XcodeModule,
    simplePlist: requireFromXcode('simple-plist') as SimplePlistModule,
    plist: createRequire(simplePlistEntry)('plist') as PlistModule,
  };
}

/** The `cli-highlight` manifest reached from the type-checker CLI's `marked-terminal` edge. */
function cliHighlightManifest(): string {
  const attwManifest = realpathSync(
    path.join(ROOT, 'node_modules/@arethetypeswrong/cli/package.json'),
  );
  return dependencyManifestFrom(
    dependencyManifestFrom(attwManifest, 'marked-terminal'),
    'cli-highlight',
  );
}

/** A minimal Xcode project document in the shape `xcode.project().parseSync()` reads. */
const XCODE_PROJECT_FIXTURE = `// !$*UTF8*$!
{
\tarchiveVersion = 1;
\tclasses = {
\t};
\tobjectVersion = 46;
\tobjects = {

/* Begin PBXProject section */
\t\tA00000000000000000000001 /* Project object */ = {
\t\t\tisa = PBXProject;
\t\t\tbuildConfigurationList = A00000000000000000000002 /* Build configuration list for PBXProject */;
\t\t\tcompatibilityVersion = "Xcode 3.2";
\t\t\tdevelopmentRegion = English;
\t\t\thasScannedForEncodings = 0;
\t\t\tknownRegions = (
\t\t\t\ten,
\t\t\t);
\t\t\tmainGroup = A00000000000000000000003;
\t\t\ttargets = (
\t\t\t);
\t\t};
/* End PBXProject section */
\t};
\trootObject = A00000000000000000000001 /* Project object */;
}
`;

/** Serialises small objects into a binary plist with one-byte offsets and object references. */
function smallBinaryPlist(objects: readonly Uint8Array[]): Uint8Array {
  const header = Buffer.from('bplist00', 'ascii');
  const body = Buffer.concat(objects);
  const offsets: number[] = [];
  let offset = header.length;
  for (const object of objects) {
    offsets.push(offset);
    offset += object.length;
  }
  const trailer = Buffer.alloc(32);
  trailer.writeUInt8(1, 6);
  trailer.writeUInt8(1, 7);
  trailer.writeBigUInt64BE(BigInt(objects.length), 8);
  trailer.writeBigUInt64BE(0n, 16);
  trailer.writeBigUInt64BE(BigInt(header.length + body.length), 24);
  return Buffer.concat([header, body, Buffer.from(offsets), trailer]);
}

describe('the transitive security overrides', () => {
  it('extracts a Docker image archive through cdxgen with the overridden tar', async () => {
    await inArchiveDirectory(async (archive, root) => {
      await expect(extractTar(archive, root, {})).resolves.toBe(true);
      expect(extractedEntry(root)).toBe('hello\n');
    });
  });

  it('keeps the streamed input shape cdxgen hands tar for daemon image exports', async () => {
    const { x } = await tarFromCdxgen();
    await inArchiveDirectory(async (_archive, root) => {
      await x({ C: root, input: Readable.from([ONE_FILE_ARCHIVE]) });
      expect(extractedEntry(root)).toBe('hello\n');
    });
  });

  it('still applies cdxgen filters to entries the overridden tar reads', async () => {
    const { createSync, WriteEntry } = await tarFromCdxgen();
    const archive = Buffer.concat([
      ...createSync({ portable: true }, [
        new WriteEntry({ path: 'h' }, 'hello\n'),
        new WriteEntry({ path: '.wh.deleted' }, 'whiteout'),
        new WriteEntry({ path: 'image.png' }, 'image'),
        new WriteEntry({ path: 'etc/passwd' }, 'secret'),
        new WriteEntry({ path: 'link', type: 'SymbolicLink', linkpath: '/tmp' }),
      ]),
    ]);

    await inArchiveDirectory(async (archivePath, root) => {
      await expect(extractTar(archivePath, root, {})).resolves.toBe(true);
      expect(extractedEntry(root)).toBe('hello\n');
      for (const excluded of ['.wh.deleted', 'image.png', 'etc/passwd', 'link']) {
        expect(existsSync(path.join(root, excluded)), excluded).toBe(false);
      }
    }, archive);
  });

  it('refuses an archive entry that escapes the extraction directory', async () => {
    const { createSync, WriteEntry } = await tarFromCdxgen();
    const archive = Buffer.concat([
      ...createSync({ portable: true, preservePaths: true }, [
        new WriteEntry({ path: 'h' }, 'hello\n'),
        new WriteEntry({ path: '../escape.txt' }, 'escaped'),
      ]),
    ]);

    await inArchiveDirectory(async (archivePath, root) => {
      await expect(extractTar(archivePath, root, {})).resolves.toBe(false);
      expect(extractedEntry(root)).toBe('hello\n');
      expect(existsSync(path.join(path.dirname(root), 'escape.txt'))).toBe(false);
    }, archive);
  });

  it('preserves workspace exclusion and re-inclusion through map-workspaces', () => {
    const mapWorkspaces = createRequire(cdxgenManifest())('@npmcli/map-workspaces') as {
      readonly virtual: (options: {
        readonly cwd: string;
        readonly lockfile: {
          readonly packages: Readonly<
            Record<string, { readonly name?: string; readonly workspaces?: readonly string[] }>
          >;
        };
      }) => ReadonlyMap<string, string>;
    };

    const map = (workspaces: readonly string[]): ReadonlyMap<string, string> =>
      mapWorkspaces.virtual({
        cwd: ROOT,
        lockfile: {
          packages: {
            '': { workspaces },
            'packages/a': { name: 'a' },
            'packages/b/a': { name: 'b-a' },
            'packages/b/c': { name: 'b-c' },
            'node_modules/external': { name: 'external' },
          },
        },
      });

    expect(Object.fromEntries(map(['packages/**', '!packages/b/**']))).toEqual({
      a: path.join(ROOT, 'packages/a'),
    });
    expect(Object.fromEntries(map(['packages/**', '!packages/b/**', 'packages/b/a']))).toEqual({
      a: path.join(ROOT, 'packages/a'),
      'b-a': path.join(ROOT, 'packages/b/a'),
      'b-c': path.join(ROOT, 'packages/b/c'),
    });
  });

  it('preserves Expo fingerprint ignore matching through the CJS consumer', () => {
    const requireFromExample = createRequire(
      path.join(ROOT, 'examples/mobile-rn-expo/package.json'),
    );
    const requireFromExpo = createRequire(requireFromExample.resolve('expo'));
    const { isIgnoredPath } = requireFromExpo('@expo/fingerprint/build/utils/Path') as {
      readonly isIgnoredPath: (filePath: string, ignorePaths: readonly string[]) => boolean;
    };

    expect(isIgnoredPath('src/generated/file.ts', ['src/generated/**'])).toBe(true);
    expect(isIgnoredPath('src/generated/file.ts', ['src/other/**'])).toBe(false);
    expect(isIgnoredPath('src/.hidden/file.ts', ['**/*.ts'])).toBe(true);
  });

  it('preserves the default source matching Stryker performs through ESM', async () => {
    const requireFromRoot = createRequire(path.join(ROOT, 'package.json'));
    const strykerEntry = requireFromRoot.resolve('@stryker-mutator/core');
    const matcherModule = pathToFileURL(
      path.join(path.dirname(strykerEntry), 'config/file-matcher.js'),
    ).href;
    const { FileMatcher } = (await import(matcherModule)) as {
      readonly FileMatcher: new (
        pattern: boolean,
      ) => {
        readonly matches: (fileName: string) => boolean;
      };
    };
    const matcher = new FileMatcher(true);

    expect(matcher.matches(path.join(ROOT, 'packages/runtime/src/index.ts'))).toBe(true);
    expect(matcher.matches(path.join(ROOT, 'README.md'))).toBe(false);
  });

  it('resolves glob >= 15.0.5 and minimatch >= 11.0.25 for every workspace consumer', () => {
    const globVersion = dependencyVersionFrom(cdxgenManifest(), 'glob');
    expect(
      semver.valid(globVersion),
      `@cyclonedx/cdxgen resolved invalid glob version ${globVersion}`,
    ).toBeTruthy();
    expect(
      semver.gte(globVersion, GLOB_MINIMUM_VERSION),
      `@cyclonedx/cdxgen resolved glob@${globVersion}, expected >= ${GLOB_MINIMUM_VERSION}`,
    ).toBe(true);

    const requireFromCdxgen = createRequire(cdxgenManifest());
    const mapWorkspacesManifest = requireFromCdxgen.resolve('@npmcli/map-workspaces/package.json');
    const globManifest = requireFromCdxgen.resolve('glob/package.json');

    const requireFromExample = createRequire(
      path.join(ROOT, 'examples/mobile-rn-expo/package.json'),
    );
    const requireFromExpo = createRequire(requireFromExample.resolve('expo/package.json'));
    const fingerprintManifest = requireFromExpo.resolve('@expo/fingerprint/package.json');

    const requireFromRoot = createRequire(path.join(ROOT, 'package.json'));
    const strykerManifest = requireFromRoot.resolve('@stryker-mutator/core/package.json');

    const consumers = [
      ['@npmcli/map-workspaces', mapWorkspacesManifest],
      ['glob (via @cyclonedx/cdxgen)', globManifest],
      ['@expo/fingerprint', fingerprintManifest],
      ['@stryker-mutator/core', strykerManifest],
    ] as const;

    for (const [label, consumerManifest] of consumers) {
      const version = dependencyVersionFrom(consumerManifest, 'minimatch');
      expect(
        semver.valid(version),
        `${label} resolved invalid minimatch version ${version}`,
      ).toBeTruthy();
      expect(
        semver.gte(version, MINIMATCH_MINIMUM_VERSION),
        `${label} resolved minimatch@${version}, expected >= ${MINIMATCH_MINIMUM_VERSION}`,
      ).toBe(true);
    }
  });

  it.each([
    ['ESM', () => cheerioEsmFromCdxgen()],
    ['CJS', () => Promise.resolve(cheerioCjsFromCdxgen())],
  ] as const)(
    'executes cheerio selector queries through cheerio-select, css-select, and css-what@8 (%s)',
    async (_mode, loadCheerio) => {
      const cheerio = await loadCheerio();
      const $ = cheerio.load(
        [
          '<main>',
          '  <section id="LICENSE" class="License">',
          '    <h2>MIT, Apache-2.0</h2>',
          '    <ul>',
          '      <li class="entry" data-kind="primary" data-tags="spdx approved"><a href="https://spdx.org/licenses/MIT.html">MIT</a></li>',
          '      <li class="entry" data-kind="secondary" data-label="notice-ok">BSD-2-Clause</li>',
          '      <li class="entry hit" data-kind="tertiary">ISC</li>',
          '    </ul>',
          '  </section>',
          '</main>',
        ].join('\n'),
      );

      // Child combinators matching cdxgen's own license extraction queries.
      expect($('#LICENSE > h2').text().trim()).toBe('MIT, Apache-2.0');
      expect($('section.License > h2').text().trim()).toBe('MIT, Apache-2.0');

      // Descendant and attribute selectors.
      expect($('main .entry').length).toBe(3);
      expect($('li[data-kind="primary"]').text()).toBe('MIT');
      expect($('li[data-tags~="spdx"] a[href^="https://"]').attr('href')).toBe(
        'https://spdx.org/licenses/MIT.html',
      );
      expect($('li[data-label$="-ok"]').text()).toBe('BSD-2-Clause');

      // Sibling combinators (adjacent and general).
      expect($('li[data-kind="primary"] + li').text()).toBe('BSD-2-Clause');
      expect($('li[data-kind="primary"] ~ li.hit').text()).toBe('ISC');

      // Positional, structural, and nested pseudo-class selectors.
      expect($('li:not([data-kind="primary"]):first').text()).toBe('BSD-2-Clause');
      expect($('li:nth-child(3)').text()).toBe('ISC');
      expect($('li:is(.hit, [data-kind="primary"])').length).toBe(2);
      expect($('section:has(> ul > li.hit)').attr('id')).toBe('LICENSE');

      // Raw structural delimiter injection rejected by css-what >= 8.1.0.
      expect(() => $('div{color:red}')).toThrow(/Unmatched selector/u);
    },
  );

  it('resolves css-what >= 8.1.0 for every workspace consumer under cdxgen', () => {
    const requireFromCdxgen = createRequire(cdxgenManifest());
    const cheerioManifest = realpathSync(requireFromCdxgen.resolve('cheerio/package.json'));
    const requireFromCheerio = createRequire(cheerioManifest);
    const cheerioSelectEntry = realpathSync(requireFromCheerio.resolve('cheerio-select'));
    const requireFromCheerioSelect = createRequire(cheerioSelectEntry);
    const cssSelectEntry = realpathSync(requireFromCheerioSelect.resolve('css-select'));

    const consumers = [
      ['cheerio-select (via @cyclonedx/cdxgen -> cheerio)', cheerioSelectEntry],
      ['css-select (via @cyclonedx/cdxgen -> cheerio -> cheerio-select)', cssSelectEntry],
    ] as const;

    for (const [label, consumerEntry] of consumers) {
      const version = dependencyVersionFrom(consumerEntry, 'css-what');
      expect(
        semver.valid(version),
        `${label} resolved invalid css-what version ${version}`,
      ).toBeTruthy();
      expect(
        semver.gte(version, CSS_WHAT_MINIMUM_VERSION),
        `${label} resolved css-what@${version}, expected >= ${CSS_WHAT_MINIMUM_VERSION}`,
      ).toBe(true);
    }
  });

  it('resolves semver >= 7.8.6 for cdxgen while keeping @babel/core on patched 6.x', () => {
    const cdxgenSemverVersion = dependencyVersionFrom(cdxgenManifest(), 'semver');
    expect(
      semver.valid(cdxgenSemverVersion),
      `@cyclonedx/cdxgen resolved invalid semver version ${cdxgenSemverVersion}`,
    ).toBeTruthy();
    expect(
      semver.gte(cdxgenSemverVersion, SEMVER_MINIMUM_VERSION),
      `@cyclonedx/cdxgen resolved semver@${cdxgenSemverVersion}, expected >= ${SEMVER_MINIMUM_VERSION}`,
    ).toBe(true);

    const requireFromReact = createRequire(path.join(ROOT, 'packages/react/package.json'));
    const babelCoreManifest = realpathSync(requireFromReact.resolve('@babel/core/package.json'));
    const babelSemverVersion = dependencyVersionFrom(babelCoreManifest, 'semver');
    expect(
      semver.valid(babelSemverVersion),
      `@babel/core resolved invalid semver version ${babelSemverVersion}`,
    ).toBeTruthy();
    expect(
      semver.gte(babelSemverVersion, BABEL_SEMVER_MINIMUM_VERSION),
      `@babel/core resolved semver@${babelSemverVersion}, expected >= ${BABEL_SEMVER_MINIMUM_VERSION}`,
    ).toBe(true);
    expect(
      semver.lt(babelSemverVersion, '7.0.0'),
      `@babel/core resolved semver@${babelSemverVersion}, expected to stay on 6.x`,
    ).toBe(true);
  });

  it('executes cdxgen semver helpers and range matching through its resolved semver module', () => {
    const cdxgenSemver = semverFromCdxgen();

    expect(cdxgenSemver.satisfies('7.8.6', '^7.8.6')).toBe(true);
    expect(cdxgenSemver.satisfies('7.8.5', '>=7.0.0 <7.8.6')).toBe(true);
    expect(cdxgenSemver.satisfies('7.8.6', '>=7.0.0 <7.8.6')).toBe(false);
    expect(cdxgenSemver.satisfies('1.2.3', '=v1.2.3', true)).toBe(true);
    expect(
      cdxgenSemver.satisfies('2.0.0-alpha.1', '^2.0.0-alpha.0', { includePrerelease: true }),
    ).toBe(true);

    expect(cdxgenSemver.intersects('^7.8.0', '>=7.8.6 <8.0.0')).toBe(true);
    expect(cdxgenSemver.intersects('^6.3.2', '>=7.0.0 <7.8.6')).toBe(false);
    expect(cdxgenSemver.maxSatisfying(['7.8.5', '7.8.6', '8.0.0'], '^7.8.0')).toBe('7.8.6');

    expect(cdxgenSemver.clean('  =v7.8.6  ')).toBe('7.8.6');
    expect(cdxgenSemver.coerce('v7.8')?.version).toBe('7.8.0');
    expect(cdxgenSemver.parse('7.8.6')?.version).toBe('7.8.6');
    expect(cdxgenSemver.valid('7.8.6')).toBe('7.8.6');
    expect(cdxgenSemver.valid('not-a-version')).toBeNull();
    expect(cdxgenSemver.compareLoose('v7.8.6', '7.8.5')).toBe(1);
    expect(cdxgenSemver.gte('7.8.6', '7.8.5')).toBe(true);
  });

  it('resolves plist >= 5.0.1 from simple-plist under xcode', () => {
    const xcodeManifest = dependencyManifestFrom(expoConfigPluginsManifest(), 'xcode');
    const simplePlistManifest = dependencyManifestFrom(xcodeManifest, 'simple-plist');
    const plistVersion = dependencyVersionFrom(simplePlistManifest, 'plist');
    expect(
      semver.valid(plistVersion),
      `simple-plist resolved invalid plist version ${plistVersion}`,
    ).toBeTruthy();
    expect(
      semver.gte(plistVersion, PLIST_MINIMUM_VERSION),
      `simple-plist resolved plist@${plistVersion}, expected >= ${PLIST_MINIMUM_VERSION}`,
    ).toBe(true);
  });

  it('parses and builds XML plists through simple-plist and loads xcode to parse a project', () => {
    const { xcode, simplePlist } = expoPlistConsumer();
    const bundle = {
      CFBundleIdentifier: 'com.example.axiom',
      CFBundleShortVersionString: '1.2.3',
      UISupportedInterfaceOrientations: ['UIInterfaceOrientationPortrait'],
    };

    const xml = simplePlist.stringify(bundle);
    expect(xml).toContain('<key>CFBundleIdentifier</key>');
    expect(simplePlist.parse(Buffer.from(xml))).toEqual(bundle);

    const workspace = mkdtempSync(path.join(tmpdir(), 'axiom-xcode-project-'));
    try {
      const projectPath = path.join(workspace, 'project.pbxproj');
      writeFileSync(projectPath, XCODE_PROJECT_FIXTURE, 'utf8');
      const project = xcode.project(projectPath).parseSync();
      expect(project.getFirstProject().firstProject.isa).toBe('PBXProject');
      expect(project.writeSync()).toContain('A00000000000000000000001');
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it('parses shared binary plist references and rejects chained cycles', () => {
    const { plist } = expoPlistConsumer();
    const shared = smallBinaryPlist([
      Buffer.from([0xa2, 0x01, 0x01]),
      Buffer.from([0xa1, 0x02]),
      Buffer.from([0x51, 0x78]),
    ]);
    const parsed = plist.parseBinary(shared);
    expect(parsed).toEqual([['x'], ['x']]);
    if (!Array.isArray(parsed)) throw new Error('shared binary plist did not parse to an array');
    expect(parsed[0]).toBe(parsed[1]);

    const depth = 16;
    const cyclic = Array.from({ length: depth }, (_, index) =>
      Buffer.from([0xa2, (index + 1) % depth, (index + 1) % depth]),
    );
    expect(() => plist.parseBinary(smallBinaryPlist(cyclic))).toThrowError(
      'circular object reference',
    );
  });

  it('resolves parse5 >= 8.1.1 under cheerio without moving the legacy pins', () => {
    const cheerioManifest = dependencyManifestFrom(cdxgenManifest(), 'cheerio');
    const upgradedConsumers = [
      ['cheerio', cheerioManifest],
      [
        'parse5-htmlparser2-tree-adapter (via cheerio)',
        dependencyManifestFrom(cheerioManifest, 'parse5-htmlparser2-tree-adapter'),
      ],
      [
        'parse5-parser-stream (via cheerio)',
        dependencyManifestFrom(cheerioManifest, 'parse5-parser-stream'),
      ],
    ] as const;

    for (const [label, consumerManifest] of upgradedConsumers) {
      const version = dependencyVersionFrom(consumerManifest, 'parse5');
      expect(
        semver.valid(version),
        `${label} resolved invalid parse5 version ${version}`,
      ).toBeTruthy();
      expect(
        semver.gte(version, PARSE5_MINIMUM_VERSION),
        `${label} resolved parse5@${version}, expected >= ${PARSE5_MINIMUM_VERSION}`,
      ).toBe(true);
    }

    const cliHighlight = cliHighlightManifest();
    const legacyConsumers = [
      ['cli-highlight', cliHighlight, '5.1.1'],
      [
        'parse5-htmlparser2-tree-adapter (via cli-highlight)',
        dependencyManifestFrom(cliHighlight, 'parse5-htmlparser2-tree-adapter'),
        '6.0.1',
      ],
    ] as const;

    for (const [label, consumerManifest, expectedVersion] of legacyConsumers) {
      const version = dependencyVersionFrom(consumerManifest, 'parse5');
      expect(
        semver.valid(version),
        `${label} resolved invalid parse5 version ${version}`,
      ).toBeTruthy();
      expect(
        version,
        `${label} resolved parse5@${version}, expected untouched ${expectedVersion}`,
      ).toBe(expectedVersion);
    }
  });

  it.each([
    ['ESM', () => cheerioEsmFromCdxgen()],
    ['CJS', () => Promise.resolve(cheerioCjsFromCdxgen())],
  ] as const)(
    'parses consecutive low surrogates through the installed cheerio consumer (%s)',
    async (_mode, loadCheerio) => {
      const cheerio = await loadCheerio();
      const text = 'before\uDC00\uDC00after';
      const $ = cheerio.load(`<main><p>${text}</p></main>`);
      expect($('main > p').text()).toBe(text);
    },
  );

  it('streams low-surrogate HTML through cheerio with its 7.x parse5 parser stream', async () => {
    const cheerio = await cheerioEsmFromCdxgen();
    const text = 'streamed\uDC00\uDC00';
    const $ = await new Promise<CheerioApi>((resolve, reject) => {
      const stream = cheerio.stringStream({}, (error, loaded) => {
        if (error) reject(error);
        else resolve(loaded);
      });
      stream.write('<main><p>streamed\uDC00');
      stream.end('\uDC00</p></main>');
    });
    expect($('main > p').text()).toBe(text);
  });

  it('resolves domutils >= 4.1.2 for every consumer under cdxgen', () => {
    const cheerioManifest = dependencyManifestFrom(cdxgenManifest(), 'cheerio');
    const cheerioSelectManifest = dependencyManifestFrom(cheerioManifest, 'cheerio-select');

    const consumers = [
      ['cheerio', cheerioManifest],
      ['cheerio-select (via cheerio)', cheerioSelectManifest],
      [
        'css-select (via cheerio -> cheerio-select)',
        dependencyManifestFrom(cheerioSelectManifest, 'css-select'),
      ],
      ['htmlparser2 (via cheerio)', dependencyManifestFrom(cheerioManifest, 'htmlparser2')],
    ] as const;

    for (const [label, consumerManifest] of consumers) {
      const version = dependencyVersionFrom(consumerManifest, 'domutils');
      expect(
        semver.valid(version),
        `${label} resolved invalid domutils version ${version}`,
      ).toBeTruthy();
      expect(
        semver.gte(version, DOMUTILS_MINIMUM_VERSION),
        `${label} resolved domutils@${version}, expected >= ${DOMUTILS_MINIMUM_VERSION}`,
      ).toBe(true);
    }
  });

  it.each([
    ['ESM', () => cheerioEsmFromCdxgen()],
    ['CJS', () => Promise.resolve(cheerioCjsFromCdxgen())],
  ] as const)(
    'traverses parsed HTML in document order through the installed cheerio consumer (%s)',
    async (_mode, loadCheerio) => {
      const cheerio = await loadCheerio();
      const $ = cheerio.load(
        [
          '<main>',
          '  <ul>',
          '    <li>first</li>',
          '    <li>second</li>',
          '    <li>third</li>',
          '  </ul>',
          '</main>',
        ].join('\n'),
      );

      // cheerio's traversing delegates to domutils' nextElementSibling / prevElementSibling /
      // getSiblings / uniqueSort, so document order and sibling sets come from the overridden
      // module on every call.
      const items = $('main li');
      expect(items.length).toBe(3);
      expect(items.first().text()).toBe('first');
      expect(items.first().next().text()).toBe('second');
      expect(items.last().prev().text()).toBe('second');
      expect(items.last().text()).toBe('third');
      expect($('li:first').siblings().length).toBe(2);
    },
  );

  it('removes contained subsets and orders siblings through the installed domutils', () => {
    const { domutils, htmlparser2 } = domutilsConsumer();

    // css-select's default adapter is this namespace and its first call is `isTag`, the export
    // domutils 4 dropped; without the patch the selector queries below cannot even compile.
    expect(typeof domutils.isTag).toBe('function');

    const document = htmlparser2.parseDocument(
      '<main><ul><li>first</li><li>second</li><li>third</li></ul></main>',
    );
    const isNode = (value: unknown): value is { readonly children: unknown[] } =>
      typeof value === 'object' &&
      value !== null &&
      Array.isArray((value as { children?: unknown }).children);
    if (!isNode(document)) throw new Error('htmlparser2 parsed no document node');
    const main = document.children.at(-1);
    if (!isNode(main)) throw new Error('document parsed without a <main> element');
    const list = main.children.at(-1);
    if (!isNode(list)) throw new Error('<main> parsed without a <ul> element');
    const [first, second, third] = list.children as [unknown, unknown, unknown];

    // Output compatibility for GHSA-42h4-gpjh-8xhf (removeSubsets CPU): the version pin carries
    // the advisory fix, and this checks that an ancestor set collapses to its outermost members.
    const outermost = domutils.removeSubsets([third, list, main, document, second, first]);
    expect(outermost.length).toBe(1);
    expect(outermost[0]).toBe(document);

    // Output compatibility for GHSA-pvqx-4ghw-x6gp (compareDocumentPosition quadratic time):
    // document-order comparisons and the sort they feed.
    const { PRECEDING, FOLLOWING, CONTAINS, CONTAINED_BY } = domutils.DocumentPosition;
    expect(domutils.compareDocumentPosition(first, second) & PRECEDING).toBeTruthy();
    expect(domutils.compareDocumentPosition(third, second) & FOLLOWING).toBeTruthy();
    expect(domutils.compareDocumentPosition(main, third) & CONTAINS).toBeTruthy();
    expect(domutils.compareDocumentPosition(third, main) & CONTAINED_BY).toBeTruthy();
    expect(domutils.uniqueSort([third, first, third, second])).toEqual([first, second, third]);
  });

  it('sorts large mixed ancestor and sibling selections in document order', () => {
    const { domutils, htmlparser2 } = domutilsConsumer();
    const document = htmlparser2.parseDocument(
      `<main><ul>${Array.from({ length: 40 }, (_, index) => `<li>${index}</li>`).join('')}</ul></main>`,
    );
    const main = domutils.findOne((node) => domutils.getName(node) === 'main', [document]);
    const list = domutils.findOne((node) => domutils.getName(node) === 'ul', [document]);
    if (!main || !list) throw new Error('document parsed without its main and list elements');
    const items = domutils.findAll((node) => domutils.getName(node) === 'li', [document]);
    expect(items).toHaveLength(40);

    // Output compatibility for GHSA-pvqx-4ghw-x6gp's quadratic-time uniqueSort; the version pin
    // carries the fixing algorithm. At 32 unique nodes uniqueSort switches from pairwise
    // comparisons to its single tree walk, so include ancestors and a duplicate to check
    // containment, ordering and deduping.
    const sorted = domutils.uniqueSort([...items.toReversed(), list, main, document, list]);
    expect(sorted).toEqual([document, main, list, ...items]);
  });

  it('searches deep and wide trees through the installed domutils', () => {
    const { domutils, htmlparser2 } = domutilsConsumer();

    // Output compatibility for the stack-overflow and quadratic find advisories
    // (GHSA-f3vc-4w2g-4762, GHSA-5pwf-qwq7-cwxj, GHSA-qx47-vpjg-465w). The version pin on
    // 4.1.2 carries the iterative implementation; these checks cover deep and wide traversal
    // results, not bounded work.
    const depth = 10_000;
    const deep = htmlparser2.parseDocument(
      `<main>${'<div>'.repeat(depth)}<p class="bottom">deep</p>${'</div>'.repeat(depth)}</main>`,
    );
    const bottom = domutils.findOne(
      (node) => domutils.getAttributeValue(node, 'class') === 'bottom',
      [deep],
    );
    if (!bottom) throw new Error('findOne did not reach the bottom of a deep tree');
    expect(domutils.textContent(bottom)).toBe('deep');
    expect(domutils.textContent([deep])).toBe('deep');
    expect(domutils.findAll((node) => domutils.getName(node) === 'p', [deep])).toHaveLength(1);

    const width = 10_000;
    const wide = htmlparser2.parseDocument(
      `<ul>${Array.from({ length: width }, (_, index) => `<li id="s${index}">x</li>`).join('')}</ul>`,
    );
    const last = domutils.getElementById(`s${width - 1}`, [wide]);
    if (!last) throw new Error('getElementById missed the end of a wide sibling list');
    expect(domutils.findAll((node) => domutils.getName(node) === 'li', [wide]).length).toBe(width);
    expect(
      domutils.findOne(
        (node) => domutils.getAttributeValue(node, 'data-kind') === 'missing',
        [wide],
      ),
    ).toBeNull();
  });

  it('collects each feed media entry once through the installed htmlparser2 getFeed', () => {
    const cheerioManifest = dependencyManifestFrom(cdxgenManifest(), 'cheerio');
    const htmlparser2 = htmlparser2FromCheerio(cheerioManifest);

    // GHSA-67qx-9g9r-35qr's subject: getFeed collects only the outermost item or entry elements
    // below the feed root, with each media element collected once. `parseFeed` is htmlparser2's
    // own path into domutils' `getFeed`.
    const feed = htmlparser2.parseFeed(
      [
        '<?xml version="1.0"?>',
        '<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">',
        '<channel><title>security fixes</title>',
        '<item><title>outer</title>',
        '  <media:content url="https://m/outer.jpg" medium="image">',
        '    <media:content url="https://m/inner.mp4" medium="video"/>',
        '  </media:content>',
        '  <item><title>nested item</title>',
        '    <media:content url="https://m/nested-item.jpg" medium="image"/>',
        '  </item>',
        '</item>',
        '<item><title>grouped</title>',
        '  <media:group>',
        '    <media:content url="https://m/g1.jpg" medium="image"/>',
        '    <media:content url="https://m/g2.mp4" medium="video"/>',
        '  </media:group>',
        '</item>',
        '</channel></rss>',
      ].join('\n'),
    );

    expect(feed?.type).toBe('rss');
    expect(
      feed?.items.map((item) => [item.title, item.media.map((m) => [m.url, m.medium])]),
    ).toEqual([
      [
        'outer',
        [
          ['https://m/outer.jpg', 'image'],
          ['https://m/inner.mp4', 'video'],
          ['https://m/nested-item.jpg', 'image'],
        ],
      ],
      [
        'grouped',
        [
          ['https://m/g1.jpg', 'image'],
          ['https://m/g2.mp4', 'video'],
        ],
      ],
    ]);

    // A document without feed items is reported as no feed rather than an empty one.
    expect(htmlparser2.parseFeed('<main><p>not a feed</p></main>')).toBeNull();
  });
});
