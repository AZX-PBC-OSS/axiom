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
 * The two transitive overrides that cross a major line, checked against the call shape their
 * parent actually makes.
 *
 * `tar` and `minimatch` are pinned by `overrides` in `pnpm-workspace.yaml` because the 7.x and
 * 10.x lines carry HIGH and moderate advisories. An override crosses a major line silently: the
 * name still resolves and still exports what the parent imports, so `pnpm sbom:gen` passed while
 * the runtime contract underneath had changed. `@cyclonedx/cdxgen` pinned `tar@7.5.22` and
 * pipelined `x()` — the tar 7 writable-stream form — and `tar@8` throws `extract needs input or
 * file` for that shape before reading a byte, which reached the operator as an unhandled rejection
 * in `cdxgen -t docker`. `patches/@cyclonedx__cdxgen@12.9.3.patch` moves its three call sites to
 * the `file` / `input` form the tar 8 migration names, so the archive extraction below is the
 * consumer's real path, not a stand-in for it.
 *
 * What this does not cover: the daemon's own image export needs a reachable Docker socket, so the
 * two `input`-shape sites are pinned here as tar's documented contract rather than executed
 * through `exportImage`. The minimatch cases execute all three parents' real matching paths;
 * end-to-end Expo native builds and non-pnpm cdxgen invocations remain tool-level lanes.
 */

const ROOT = path.resolve(import.meta.dirname, '..', '..');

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
  const cdxgenManifest = realpathSync(
    path.join(ROOT, 'node_modules/@cyclonedx/cdxgen/package.json'),
  );
  const requireFromCdxgen = createRequire(cdxgenManifest);
  const tarManifestPath = realpathSync(requireFromCdxgen.resolve('tar/package.json'));
  const tarManifest = requireFromCdxgen(tarManifestPath) as { readonly module?: unknown };
  if (typeof tarManifest.module !== 'string') throw new Error('tar states no ESM entry');
  const tarModule = pathToFileURL(
    path.resolve(path.dirname(tarManifestPath), tarManifest.module),
  ).href;
  return (await import(tarModule)) as TarModule;
}

const MINIMATCH_MINIMUM_VERSION = '11.0.10';

/** Resolves `minimatch/package.json` from a specific installed consumer manifest inside `ROOT`. */
function minimatchVersionFrom(consumerManifestPath: string): string {
  const canonicalRoot = realpathSync(ROOT);
  const requireFromConsumer = createRequire(realpathSync(consumerManifestPath));
  const minimatchManifestPath = realpathSync(requireFromConsumer.resolve('minimatch/package.json'));
  if (!minimatchManifestPath.startsWith(`${canonicalRoot}${path.sep}`)) {
    throw new Error(`minimatch resolved outside workspace root: ${minimatchManifestPath}`);
  }
  const manifest: unknown = requireFromConsumer(minimatchManifestPath);
  if (
    typeof manifest !== 'object' ||
    manifest === null ||
    !('version' in manifest) ||
    typeof manifest.version !== 'string'
  ) {
    throw new Error(`${minimatchManifestPath} declares no string version`);
  }
  return manifest.version;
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
    const cdxgenManifest = realpathSync(
      path.join(ROOT, 'node_modules/@cyclonedx/cdxgen/package.json'),
    );
    const mapWorkspaces = createRequire(cdxgenManifest)('@npmcli/map-workspaces') as {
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

  it('resolves minimatch >= 11.0.10 for every workspace consumer', () => {
    const cdxgenManifest = realpathSync(
      path.join(ROOT, 'node_modules/@cyclonedx/cdxgen/package.json'),
    );
    const requireFromCdxgen = createRequire(cdxgenManifest);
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
      const version = minimatchVersionFrom(consumerManifest);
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
});
