import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type * as ReactModule from '@azx-pbc/axiom-react';

/**
 * The onboarding proofs' shared boundary.
 *
 * `test/` is outside the workspace's package manifests, so the root install declares only the
 * runtime and the compiler. The React bindings are still proven as a consumer receives them: the
 * helper reads `packages/react/package.json`, resolves the target its `exports["."]` names, and
 * imports that file. The entry is therefore the published one rather than `packages/react/src`,
 * and a manifest that stops mapping `.` to `dist/index.js` fails here instead of silently proving
 * a stale path.
 */

/** The repository root, from this file's own location. */
export const REPOSITORY_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** The React surface as the package's own declarations state it. */
export type ReactSurface = typeof ReactModule;

function record(value: unknown, at: string): Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${at} must be a JSON object`);
  }
  return value as Readonly<Record<string, unknown>>;
}

function text(value: unknown, at: string): string {
  if (typeof value !== 'string') throw new Error(`${at} must be a string`);
  return value;
}

/** The file `packages/react/package.json` maps the bare specifier `.` to. */
function reactEntryTarget(): string {
  const manifest = record(
    JSON.parse(readFileSync(join(REPOSITORY_ROOT, 'packages', 'react', 'package.json'), 'utf8')),
    'packages/react/package.json',
  );
  const exportsField = record(manifest['exports'], 'packages/react/package.json exports');
  const root = record(exportsField['.'], 'packages/react/package.json exports["."]');
  return text(root['default'], 'packages/react/package.json exports["."].default');
}

/** The React package's public entry, loaded from the target its manifest publishes. */
export async function reactEntry(): Promise<ReactSurface> {
  const target = join(REPOSITORY_ROOT, 'packages', 'react', reactEntryTarget());
  if (!existsSync(target)) {
    throw new Error(
      `${target} is missing; the usability suite reads the built entries a consumer installs — run \`pnpm typecheck\` once on a clean checkout`,
    );
  }
  const loaded: unknown = await import(pathToFileURL(target).href);
  if (typeof loaded !== 'object' || loaded === null) {
    throw new Error(`${target} did not load as a module`);
  }
  const surface = loaded as Readonly<Record<string, unknown>>;
  // One export from each half of the surface, so a module that loaded the wrong file fails here
  // rather than in a test that reads a plausible `undefined`.
  for (const name of ['FormProvider', 'renderLayout', 'renderErrorSummary', 'useField']) {
    if (typeof surface[name] !== 'function') {
      throw new Error(`${target} publishes no \`${name}\` function`);
    }
  }
  return loaded as ReactSurface;
}
