import babel from '@rolldown/plugin-babel';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defineConfig, transformWithOxc } from 'vite';
import type { Plugin } from 'vite';

/** The worker source, and the name it is written under at the site root. */
const SERVICE_WORKER_SOURCE = 'src/offline/sw.ts';
const SERVICE_WORKER_OUTPUT = 'sw.js';

/** A short, stable digest of the build's emitted files, for the versioned cache name. */
function buildDigest(
  files: readonly { readonly path: string; readonly size: number }[],
  shell: string,
): string {
  let hash = 2166136261;
  for (const file of files) {
    const line = `${file.path}:${String(file.size)}\n`;
    for (let index = 0; index < line.length; index += 1) {
      hash ^= line.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
  }
  for (let index = 0; index < shell.length; index += 1) {
    hash ^= shell.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Every regular file under a directory, relative to it and in a stable order. */
async function filesUnder(
  directory: string,
  prefix = '',
): Promise<readonly { readonly path: string; readonly size: number }[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: { path: string; size: number }[] = [];
  for (const entry of entries) {
    const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await filesUnder(absolute, relative)));
    } else if (entry.isFile()) {
      const details = await stat(absolute);
      files.push({ path: relative, size: details.size });
    }
  }
  return files.sort((left, right) => left.path.localeCompare(right.path));
}

/**
 * Emits the offline shell after the client build.
 *
 * The worker is deliberately outside Vite's module graph: it is a standalone script at the site
 * root, so its scope is the whole application and it cannot accidentally pull a runtime module
 * into a worker that has no DOM. The build's own file list supplies both the cache version and
 * the precache list, which is what makes the cache name a fact about this build rather than a
 * value someone has to remember to bump.
 */
function offlineShell(): Plugin {
  let root = '';
  let outDir = '';
  return {
    name: 'axiom-offline-shell',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      root = config.root;
      outDir = path.resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      const files = (await filesUnder(outDir)).filter(
        (file) => file.path !== SERVICE_WORKER_OUTPUT && !file.path.endsWith('.map'),
      );
      const shell = await readFile(path.join(outDir, 'index.html'), 'utf8');
      const version = buildDigest(files, shell);
      const precache = [
        '/',
        '/index.html',
        ...files.filter((file) => file.path !== 'index.html').map((file) => `/${file.path}`),
      ];
      const source = await readFile(path.join(root, SERVICE_WORKER_SOURCE), 'utf8');
      const transformed = await transformWithOxc(source, path.join(root, SERVICE_WORKER_SOURCE), {
        lang: 'ts',
        target: 'es2022',
        define: {
          __AXIOM_SW_VERSION__: JSON.stringify(version),
          __AXIOM_SW_PRECACHE__: JSON.stringify([...new Set(precache)]),
        },
      });
      await writeFile(path.join(outDir, SERVICE_WORKER_OUTPUT), transformed.code, 'utf8');
    },
  };
}

/**
 * Emits a real source map for `?raw` text imports so Rolldown's split raw chunks record the
 * original corpus file in `sources` instead of an empty stub map that `verify-client-bundle.ts`
 * rightly refuses under `--require-map`.
 */
function rawSourceMaps(): Plugin {
  return {
    name: 'axiom-raw-source-maps',
    enforce: 'pre',
    async load(id) {
      if (!id.endsWith('?raw')) return null;
      const filePath = id.slice(0, -'?raw'.length);
      const text = await readFile(filePath, 'utf8');
      return {
        code: `export default ${JSON.stringify(text)};\n`,
        map: {
          version: 3,
          sources: [filePath],
          sourcesContent: [text],
          names: [],
          mappings: 'AAAA',
        },
      };
    },
  };
}

export default defineConfig({
  plugins: [
    rawSourceMaps(),
    react(),
    // React Compiler runs as a Babel preset ahead of the JSX transform. The example is the
    // place the compiler is proven on this codebase: the library ships source that consumers
    // compile, and this build shows the hooks and components are eligible for memoisation.
    babel({ presets: [reactCompilerPreset()] }),
    // The build emits the offline shell beside the client assets, after their names are known.
    offlineShell(),
  ],
  // The emitted source map records the modules the bundle was assembled from, so the bundle
  // check reads real module paths instead of guessing from minified output. It is a
  // verification artifact, not a shipped one: the default build carries no map, and the lane
  // that runs `verify-bundle` sets `AXIOM_SOURCEMAP=1` so the check has one to read. Server-side,
  // a map request is refused for the same reason (`server.ts`).
  build: { sourcemap: process.env['AXIOM_SOURCEMAP'] === '1' },
});
