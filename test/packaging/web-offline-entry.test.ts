import { createRequire } from 'node:module';
import path from 'node:path';
import { build } from 'tsdown';
import { beforeAll, describe, expect, it } from 'vitest';
import * as webOffline from '@azx-pbc/axiom-web/offline';

/**
 * What the `@azx-pbc/axiom-web/offline` door actually ships.
 *
 * The door exists so a browser host can persist offline bytes without paying for a renderer. The
 * export key set is the published runtime surface, and the bundle is measured through the same
 * bundler the renderer's own cost gates use: the assertions read the modules Rolldown emits from
 * the built entry, so a React, stylesheet, locale or Node import arriving in the closure fails
 * here rather than in a device's first load.
 */

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const webRequire = createRequire(path.join(repoRoot, 'packages/web/package.json'));
const DOOR_ENTRY = webRequire.resolve('@azx-pbc/axiom-web/offline');

/** The only packages the runtime's canonical reader carries into a browser build. */
const BUNDLED_DEPENDENCIES = ['decimal.js', '@noble/hashes'] as const;

/** Directories whose emitted modules belong to the door. */
const ALLOWED_DIRECTORIES = [
  `${path.join(repoRoot, 'packages/web/dist/offline')}${path.sep}`,
  `${path.join(repoRoot, 'packages/runtime/dist')}${path.sep}`,
] as const;

/** Runtime subtrees that must never enter the browser offline store closure. */
const EXCLUDED_RUNTIME_DIRECTORIES = [
  `${path.join(repoRoot, 'packages/runtime/dist/eval')}${path.sep}`,
  `${path.join(repoRoot, 'packages/runtime/dist/offline-sqlite')}${path.sep}`,
  `${path.join(repoRoot, 'packages/runtime/dist/describe')}${path.sep}`,
] as const;

/** Runtime modules that must never enter the browser offline store closure. */
const EXCLUDED_RUNTIME_MODULES = [
  path.join('packages', 'runtime', 'dist', 'expr', 'messages.js'),
  path.join('packages', 'runtime', 'dist', 'expr', 'plural.js'),
  path.join('packages', 'runtime', 'dist', 'expr', 'builtin-docs.js'),
] as const;

let modules: readonly string[];

beforeAll(async () => {
  const handle = await build({
    cwd: repoRoot,
    entry: DOOR_ENTRY,
    outDir: 'dist/web-offline-entry',
    format: 'esm',
    platform: 'browser',
    dts: false,
    write: false,
    logLevel: 'error',
    // An externalised import would be invisible to this check even when the entry reaches it.
    deps: {
      alwaysBundle: ['@azx-pbc/axiom-runtime', ...BUNDLED_DEPENDENCIES],
      onlyBundle: ['@azx-pbc/axiom-runtime', ...BUNDLED_DEPENDENCIES],
      onlyImport: [],
    },
  });
  modules = handle.bundles
    .flatMap((bundle) => bundle.chunks)
    .flatMap((chunk) => (chunk.type === 'chunk' ? Object.keys(chunk.modules) : []));
}, 120_000);

/** Whether the bundle carries one emitted module. */
function includes(target: string): boolean {
  return modules.some((module) => module.endsWith(target));
}

/** Every module the browser door bundled from outside its own code and the runtime's. */
function foreignModules(): readonly string[] {
  return modules.filter(
    (module) =>
      module !== '\u0000rolldown/runtime.js' &&
      !ALLOWED_DIRECTORIES.some((directory) => module.startsWith(directory)) &&
      !BUNDLED_DEPENDENCIES.some((dependency) => module.includes(`/node_modules/${dependency}/`)),
  );
}

describe('the web offline door', () => {
  it('publishes the open function as its only runtime export', () => {
    expect(DOOR_ENTRY.endsWith(path.join('packages', 'web', 'dist', 'offline', 'index.js'))).toBe(
      true,
    );
    expect(Object.keys(webOffline).sort()).toEqual(['openIndexedDbOfflineStore']);
    expect(typeof webOffline.openIndexedDbOfflineStore).toBe('function');
  });

  it('reaches the storage contract and the canonical reader through the built entry', () => {
    expect(modules.length).toBeGreaterThan(0);
    expect(includes(path.join('packages', 'web', 'dist', 'offline', 'store.js'))).toBe(true);
    expect(includes(path.join('packages', 'runtime', 'dist', 'offline', 'index.js'))).toBe(true);
    expect(includes(path.join('packages', 'runtime', 'dist', 'canonical', 'jcs.js'))).toBe(true);
  });

  it('carries no renderer, stylesheet, locale or Node module into the browser door', () => {
    expect(foreignModules()).toEqual([]);
    for (const directory of EXCLUDED_RUNTIME_DIRECTORIES) {
      expect(modules.filter((module) => module.startsWith(directory))).toEqual([]);
    }
    for (const excluded of EXCLUDED_RUNTIME_MODULES) {
      expect(includes(excluded)).toBe(false);
    }
    // The exclusion is non-vacuous: the closure really does carry modules, so an empty foreign
    // list means the door excluded them rather than that the build measured nothing.
    expect(modules.length).toBeGreaterThan(3);
    expect(modules.some((module) => /node_modules/u.test(module))).toBe(true);
  });
});
