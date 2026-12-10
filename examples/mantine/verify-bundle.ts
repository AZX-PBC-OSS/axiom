/**
 * `pnpm --dir examples/mantine run verify-bundle`: the custom-UI host ships Axiom's headless layer
 * and no Axiom UI.
 *
 * The page paints every control, container and sentence with Mantine. That is only an integration
 * proof if the application's own bytes contain no reference renderer, no authoring surface, no
 * design-system primitive from elsewhere and no `--ax-*` token. A production Vite build is the
 * measurement, and Rollup's `chunk.modules` is the assembly record: it names every module the
 * bundler read, including one whose contribution was tree-shaken out of the emitted bytes.
 *
 * The build writes into a scratch directory outside the repository and removes it on every exit
 * path, so this gate never leaves a `dist` for a later consumer to mistake for the example's own.
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'vite';

const EXAMPLE_DIR = import.meta.dirname;

/** The only Axiom packages a host that owns its own UI may ship. */
const ALLOWED_AXIOM_PACKAGES: ReadonlySet<string> = new Set([
  '@azx-pbc/axiom-react',
  '@azx-pbc/axiom-runtime',
]);

/** The published names of the two workspace packages this host may carry. */
const PACKAGE_NAMES: Readonly<Record<string, string>> = {
  runtime: '@azx-pbc/axiom-runtime',
  react: '@azx-pbc/axiom-react',
};

/** Text that reaches the bundle only through an Axiom UI package or its stylesheets. */
const FORBIDDEN_TEXT: readonly { readonly pattern: RegExp; readonly because: string }[] = [
  { pattern: /radix/iu, because: 'a Radix primitive is not a Mantine dependency' },
  { pattern: /lucide/iu, because: 'an icon set is not part of this host' },
  { pattern: /axiom-form-builder/u, because: 'the authoring UI is above this level' },
  { pattern: /@azx-pbc\/axiom-web/u, because: 'the reference renderer is above this level' },
  { pattern: /--ax-/u, because: 'the page ships Mantine CSS and no Axiom token sheet' },
];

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

/** The Axiom package one module id belongs to, or undefined when it is not an Axiom module. */
function axiomPackageOf(moduleId: string): string | undefined {
  const normalised = moduleId.replaceAll('\\', '/');
  const installed = normalised.lastIndexOf('node_modules/@azx-pbc/');
  if (installed >= 0) {
    const name = normalised.slice(installed + 'node_modules/@azx-pbc/'.length).split('/')[0];
    return name === undefined || name === '' ? undefined : `@azx-pbc/${name}`;
  }
  const workspace = /(?:^|\/)packages\/([a-z0-9-]+)\//u.exec(normalised);
  const directory = workspace?.[1];
  if (directory === undefined) return undefined;
  // A workspace package this host does not know is refused by the closed allowlist, so the
  // spelling only needs to be one the caller can report.
  return PACKAGE_NAMES[directory] ?? `packages/${directory}`;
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
    const problems: string[] = [];
    if (scripts.length === 0) problems.push('the build emitted no JavaScript');
    if (styles.length === 0) problems.push('the build emitted no CSS');

    const modules = modulesOf(result);
    if (modules.length === 0) problems.push('the build emitted no Rollup module map');
    const shipped = new Set(
      modules.flatMap((moduleId) => {
        const name = axiomPackageOf(moduleId);
        return name === undefined ? [] : [name];
      }),
    );
    if (shipped.size === 0) {
      problems.push('the module graph carries no Axiom package, so the build did not exercise one');
    }
    for (const name of [...shipped].sort()) {
      if (!ALLOWED_AXIOM_PACKAGES.has(name)) {
        problems.push(`the module graph carries ${name}, which is above this host's level`);
      }
    }

    const text = files
      .filter((file) => !file.endsWith('.map'))
      .map((file) => readFileSync(file, 'utf8'))
      .join('\n');
    for (const { pattern, because } of FORBIDDEN_TEXT) {
      if (pattern.test(text)) {
        problems.push(`the emitted bytes match ${String(pattern)}: ${because}`);
      }
    }

    if (problems.length > 0) {
      for (const problem of problems) console.error(`verify-bundle: ${problem}`);
      return 1;
    }
    console.log(
      `verify-bundle: ${String(scripts.length)} JavaScript and ${String(styles.length)} CSS file(s) carry ${[...shipped].sort().join(', ')} and no Axiom UI`,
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
