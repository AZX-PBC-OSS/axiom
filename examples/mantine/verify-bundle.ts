/**
 * `pnpm --dir examples/mantine run verify-bundle`: the custom-UI host ships Axiom's headless layer
 * and no Axiom UI.
 *
 * The page paints every control, container and sentence with Mantine. That is only an integration
 * proof if the application's own bytes contain no reference renderer, no authoring surface and no
 * `--ax-*` token. A production Vite build is the measurement, and Rollup's `chunk.modules` is the
 * assembly record: it names every module the bundler read, including one whose contribution was
 * tree-shaken out of the emitted bytes, so the package closure is decided there and not from text
 * in minified JavaScript. `bundle-policy.ts` holds that policy.
 *
 * The build writes into a scratch directory outside the repository and removes it on every exit
 * path, so this gate never leaves a `dist` for a later consumer to mistake for the example's own.
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'vite';
import { bundleProblems, packageOf, ALLOWED_AXIOM_PACKAGES } from './bundle-policy.ts';

const EXAMPLE_DIR = import.meta.dirname;

/** Every file under one directory, recursively. */
function filesUnder(directory: string): readonly string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...filesUnder(file));
    else if (statSync(file).isFile()) found.push(file);
  }
  return found.sort();
}

/** The package roots one Vite build read, from Rollup's own chunk module maps. */
function modulesOf(result: Awaited<ReturnType<typeof build>>): readonly string[] {
  const outputs = Array.isArray(result) ? result : [result];
  return outputs.flatMap((output) =>
    'output' in output
      ? output.output.flatMap((chunk) => (chunk.type === 'chunk' ? Object.keys(chunk.modules) : []))
      : [],
  );
}

/** Builds the page into a scratch output and reports the problems the bundle has. */
async function verify(): Promise<number> {
  const outDir = mkdtempSync(path.join(tmpdir(), 'axiom-mantine-bundle-'));
  try {
    const result = await build({
      root: EXAMPLE_DIR,
      configFile: path.join(EXAMPLE_DIR, 'vite.config.ts'),
      // The JS API does not read `NODE_ENV` from the shell the way the `vite` CLI does, so the
      // production mode is stated: a development React build would be a different measurement.
      mode: 'production',
      define: { 'process.env.NODE_ENV': '"production"' },
      logLevel: 'silent',
      build: { outDir, emptyOutDir: true },
    });

    const files = filesUnder(outDir);
    const scripts = files.filter((file) => file.endsWith('.js'));
    const styles = files.filter((file) => file.endsWith('.css'));
    const text = files
      .filter((file) => !file.endsWith('.map'))
      .map((file) => readFileSync(file, 'utf8'))
      .join('\n');
    const modules = modulesOf(result);

    const problems = bundleProblems({ modules, scripts, styles, text });
    if (problems.length > 0) {
      for (const problem of problems) console.error(`verify-bundle: ${problem}`);
      return 1;
    }
    const shipped = [
      ...new Set(
        modules.flatMap((moduleId) => {
          const name = packageOf(moduleId);
          return name === undefined || !ALLOWED_AXIOM_PACKAGES.has(name) ? [] : [name];
        }),
      ),
    ].sort();
    console.log(
      `verify-bundle: ${String(scripts.length)} JavaScript and ${String(styles.length)} CSS file(s) carry ${shipped.join(', ')} and no Axiom UI`,
    );
    return 0;
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

try {
  process.exitCode = await verify();
} catch (error) {
  console.error(`verify-bundle: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
