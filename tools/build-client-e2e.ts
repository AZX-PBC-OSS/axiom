/**
 * Builds the single-file client replay bundle that the Hermes lane runs.
 *
 * The bundle carries the device's fixture registry, `@azx-pbc/axiom-runtime`, and its dependencies.
 * The application's own admission gate and evaluator are bundled as they are, so the lane
 * executes the code the device runs rather than a harness written for it. The compiler is a
 * build-time tool of the fixture step, so its presence anywhere in the bundle is a failure, and
 * so is any reference the Hermes V1 target cannot serve.
 *
 * Run it with `pnpm exec tsx tools/build-client-e2e.ts`; `tools/hermes-ci.sh dist/client-e2e.js`
 * then compiles it to bytecode and diffs its stdout against Node 26.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'tsdown';
import { isEntryPoint, repoRootFrom } from './cli.js';
import { forbiddenReferences } from './build-hermes-corpus.js';
import { forbiddenEntries } from './verify-client-bundle.js';

/** Where the bundle is written, relative to the repository root. */
export const CLIENT_BUNDLE_PATH = 'dist/client-e2e.js';

/** The generated entry tsdown bundles; it is removed once the bundle exists. */
const ENTRY_PATH = 'dist/client-e2e-entry.ts';

/** The module that carries the replay; the generated entry is one call into it. */
const RUNNER_SPECIFIER = '../examples/mobile-rn-expo/e2e/replay.js';

/** `@azx-pbc/axiom-runtime` and every runtime dependency the bundle must carry inline. */
const BUNDLED_DEPENDENCIES = [
  '@azx-pbc/axiom-runtime',
  'decimal.js',
  '@noble/hashes',
  'make-plural',
] as const;

/** One completed build. */
export interface ClientBundleBuild {
  readonly bundlePath: string;
  readonly bytes: number;
}

/** The generated entry: one call into the replay module. */
function renderEntry(): string {
  return [
    `import { emitReplay, replayLines } from ${JSON.stringify(RUNNER_SPECIFIER)};`,
    '',
    'emitReplay(replayLines());',
    '',
  ].join('\n');
}

/** Fails loudly when the declarations the bundle imports were never built. */
function requireRuntimeBuild(root: string): void {
  const entry = path.join(root, 'packages/runtime/dist/index.js');
  if (!existsSync(entry)) {
    throw new Error(
      'packages/runtime/dist is missing; run `pnpm typecheck` first, because the bundle is assembled from the entry points the packages publish',
    );
  }
}

/** Bundles the client replay, then refuses anything the target cannot serve or must not carry. */
export async function buildClientReplay(root: string): Promise<ClientBundleBuild> {
  requireRuntimeBuild(root);
  const bundlePath = path.join(root, CLIENT_BUNDLE_PATH);
  const entryPath = path.join(root, ENTRY_PATH);
  await rm(bundlePath, { force: true });
  await mkdir(path.dirname(entryPath), { recursive: true });
  await writeFile(entryPath, renderEntry(), 'utf8');
  try {
    await build({
      cwd: root,
      entry: { 'client-e2e': entryPath },
      outDir: 'dist',
      format: 'iife',
      platform: 'neutral',
      // Hermes V1 is the engine RN 0.88.1 ships; rolldown spells an engine target
      // `<name><version>`, and refuses the bare name.
      target: 'hermes1.0',
      dts: false,
      // `onlyBundle` is the whitelist that throws for any package from `node_modules` that
      // is inlined without being named here, so a newly added dependency fails the build
      // rather than passing silently; `onlyImport: []` refuses an import left in the output.
      deps: {
        alwaysBundle: [...BUNDLED_DEPENDENCIES],
        onlyBundle: [...BUNDLED_DEPENDENCIES],
        onlyImport: [],
      },
      clean: false,
      minify: false,
      logLevel: 'error',
      outputOptions: { entryFileNames: 'client-e2e.js', strict: true },
    });
  } finally {
    await rm(entryPath, { force: true });
  }

  const text = await readFile(bundlePath, 'utf8');
  const bundles = text
    .split('\n')
    .map((line, index) => ({ path: `${CLIENT_BUNDLE_PATH}#${String(index)}`, text: line }));
  const foreign = forbiddenEntries(bundles);
  if (foreign.length > 0) {
    throw new Error(
      `${CLIENT_BUNDLE_PATH} carries a build-time package: ${foreign
        .map((entry) => `"${entry.marker}"`)
        .join(', ')}`,
    );
  }
  const forbidden = forbiddenReferences(text);
  if (forbidden.length > 0) {
    throw new Error(
      `${CLIENT_BUNDLE_PATH} reaches what the target cannot serve:\n  ${forbidden.join('\n  ')}`,
    );
  }
  return { bundlePath, bytes: Buffer.byteLength(text, 'utf8') };
}

const moduleUrl = import.meta.url;
const repoRoot = repoRootFrom(moduleUrl);

if (isEntryPoint(moduleUrl)) {
  const result = await buildClientReplay(repoRoot);
  process.stdout.write(
    `${CLIENT_BUNDLE_PATH}: ${String(result.bytes)} bytes, no build-time package, no forbidden reference\n`,
  );
}
