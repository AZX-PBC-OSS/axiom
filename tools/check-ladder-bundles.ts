/**
 * `pnpm arch:ladder`: build the five documented adoption-ladder consumers and prove each bundle's
 * module closure.
 *
 * `docs/architecture/adoption-ladder.md` promises that a consumer at level n imports only that
 * level and the levels below it. Each executable sample is written on the page as a fenced block
 * with a stable id (`ladder-l0`..`ladder-l4`); `tools/extract-doc-snippets.ts` compiles those
 * fences into `spec/corpus/integration/snippets.json`, and this gate reads the corpus rather than
 * scraping the Markdown a second time.
 *
 * Each sample is built with Vite against the workspace `exports` maps, and the proof is the
 * bundler's own assembly record: Rollup's `chunk.modules`. A module graph cannot be minified away,
 * so a package that a rung must not carry is refused even when the emitted bytes no longer spell
 * its name. The required side is checked the same way, so a build that tree-shook the rung's own
 * package away fails instead of passing vacuously. Emitted bytes are read for the design-token
 * prefixes a higher rung's stylesheets would leave behind.
 *
 * The scratch consumer lives under the repository root, where the workspace symlinks resolve, and
 * is removed on every exit path. `prearch:ladder` builds the packages first; a direct run also
 * checks `dist` freshness so it cannot grade stale bytes.
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'vite';
import { isEntryPoint, repoRootFrom } from './cli.js';
import { checkDistFreshness, formatStaleBuilds } from './dist-freshness.js';
import { readCorpus } from './extract-doc-snippets.js';
import type { DocSnippet } from './extract-doc-snippets.js';

/** The published name of each workspace package directory. */
const PACKAGE_NAMES: Readonly<Record<string, string>> = {
  runtime: '@azx-pbc/axiom-runtime',
  compiler: '@azx-pbc/axiom-compiler',
  react: '@azx-pbc/axiom-react',
  builder: '@azx-pbc/axiom-builder',
  web: '@azx-pbc/axiom-web',
  native: '@azx-pbc/axiom-native',
  'form-builder': '@azx-pbc/axiom-form-builder',
  axiom: '@azx-pbc/axiom',
};

/** The design-token namespaces the reference renderers publish; a lower rung ships none. */
const DESIGN_TOKENS = ['--ax-', '--ui-'] as const;

/** The UI kits a rung may never pull in through a sample. */
const DESIGN_SYSTEMS = ['@radix-ui/*', 'lucide*', '@mantine/*'] as const;

/** Every package above L0, named so a rung can state which ones it must not carry. */
const ABOVE_RUNTIME = [
  '@azx-pbc/axiom-compiler',
  '@azx-pbc/axiom-builder',
  '@azx-pbc/axiom-form-builder',
  '@azx-pbc/axiom-native',
  'react-native',
] as const;

/** One rung's closure contract: what the bundle must carry and what it must not. */
interface Rung {
  /** The snippet id the page states on the fence. */
  readonly id: string;
  /** Packages that must have at least one module in the bundle. */
  readonly required: readonly string[];
  /** Package names (a trailing `*` is a prefix) the bundle may not carry. */
  readonly forbidden: readonly string[];
  /** Text a lower rung's emitted bytes may not carry. */
  readonly forbiddenText: readonly string[];
}

export const RUNGS: readonly Rung[] = [
  {
    id: 'ladder-l0',
    required: ['@azx-pbc/axiom-runtime'],
    forbidden: [
      '@azx-pbc/axiom-react',
      'react',
      'react-dom',
      ...ABOVE_RUNTIME,
      '@azx-pbc/axiom-web',
      '@azx-pbc/axiom',
      ...DESIGN_SYSTEMS,
    ],
    forbiddenText: DESIGN_TOKENS,
  },
  {
    id: 'ladder-l1',
    required: ['@azx-pbc/axiom-runtime', '@azx-pbc/axiom-compiler'],
    forbidden: [
      '@azx-pbc/axiom-react',
      'react',
      'react-dom',
      '@azx-pbc/axiom-native',
      'react-native',
      '@azx-pbc/axiom-builder',
      '@azx-pbc/axiom-form-builder',
      '@azx-pbc/axiom-web',
      '@azx-pbc/axiom',
      ...DESIGN_SYSTEMS,
    ],
    forbiddenText: DESIGN_TOKENS,
  },
  {
    id: 'ladder-l2',
    required: ['@azx-pbc/axiom-runtime', '@azx-pbc/axiom-react'],
    forbidden: [
      ...ABOVE_RUNTIME,
      'react-dom',
      '@azx-pbc/axiom-web',
      '@azx-pbc/axiom',
      ...DESIGN_SYSTEMS,
    ],
    forbiddenText: DESIGN_TOKENS,
  },
  {
    id: 'ladder-l3',
    required: ['@azx-pbc/axiom-runtime', '@azx-pbc/axiom-react', '@azx-pbc/axiom-web'],
    forbidden: [...ABOVE_RUNTIME, '@azx-pbc/axiom', ...DESIGN_SYSTEMS],
    forbiddenText: [],
  },
  {
    id: 'ladder-l4',
    // The umbrella contributes no statements of its own, so Rollup removes it from the chunk's
    // module map once its re-exports are flattened. What the graph must still show is that the
    // umbrella reached the headless pair: a package that stopped re-exporting them would leave
    // one or both out, and the sample's `FormProvider` would resolve to nothing.
    required: ['@azx-pbc/axiom-runtime', '@azx-pbc/axiom-react'],
    forbidden: [...ABOVE_RUNTIME, 'react-dom', '@azx-pbc/axiom-web', ...DESIGN_SYSTEMS],
    forbiddenText: DESIGN_TOKENS,
  },
];

/** One built rung: the package roots Rollup read, and the bytes it emitted. */
interface Bundle {
  readonly packages: ReadonlySet<string>;
  readonly text: string;
}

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

/** The package one module id belongs to, or undefined for the sample's own code and virtual modules. */
function packageRootOf(moduleId: string): string | undefined {
  const normalised = moduleId.replaceAll('\\', '/');
  const installed = normalised.lastIndexOf('node_modules/');
  if (installed >= 0) {
    const parts = normalised.slice(installed + 'node_modules/'.length).split('/');
    const first = parts[0];
    if (first === undefined || first === '') return undefined;
    if (!first.startsWith('@')) return first;
    const second = parts[1];
    return second === undefined ? undefined : `${first}/${second}`;
  }
  const workspace = /(?:^|\/)packages\/([a-z0-9-]+)\//u.exec(normalised);
  const directory = workspace?.[1];
  if (directory === undefined) return undefined;
  const name = PACKAGE_NAMES[directory];
  if (name === undefined) {
    throw new Error(
      `the bundle carries ${moduleId}, a workspace package no rung's contract registers; state it in tools/check-ladder-bundles.ts before it ships`,
    );
  }
  return name;
}

/** Whether one package name matches a forbidden rule, where a trailing `*` is a prefix. */
function matches(rule: string, name: string): boolean {
  return rule.endsWith('*') ? name.startsWith(rule.slice(0, -1)) : name === rule;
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

/** Builds one snippet with Vite and reads the assembly record and the emitted text. */
async function bundleOf(directory: string, snippet: DocSnippet): Promise<Bundle> {
  const entry = path.join(directory, `${snippet.id}.${snippet.language}`);
  const outDir = path.join(directory, `out-${snippet.id}`);
  writeFileSync(entry, snippet.source, 'utf8');

  const result = await build({
    configFile: false,
    root: directory,
    logLevel: 'silent',
    oxc: { jsx: { runtime: 'automatic' } },
    build: {
      outDir,
      emptyOutDir: true,
      minify: true,
      target: 'es2024',
      lib: { entry, formats: ['es'], fileName: 'bundle' },
    },
  });

  const modules = modulesOf(result);
  if (modules.length === 0) {
    throw new Error(`the ${snippet.id} build emitted no Rollup module map`);
  }
  const packages = new Set(
    modules.flatMap((moduleId) => {
      const root = packageRootOf(moduleId);
      return root === undefined ? [] : [root];
    }),
  );
  const text = filesUnder(outDir)
    .filter((file) => !file.endsWith('.map'))
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n');
  return { packages, text };
}

/** The closure promises one rung's bundle breaks, empty when the rung is honest. */
export function closureProblems(rung: Rung, bundle: Bundle): readonly string[] {
  const problems: string[] = [];
  for (const required of rung.required) {
    if (!bundle.packages.has(required)) {
      problems.push(
        `${rung.id} carries no module of ${required}, so the build did not exercise it`,
      );
    }
  }
  for (const name of [...bundle.packages].sort()) {
    for (const rule of rung.forbidden) {
      if (matches(rule, name)) {
        problems.push(`${rung.id} carries ${name}, which is above this rung`);
        break;
      }
    }
  }
  for (const needle of rung.forbiddenText) {
    if (bundle.text.includes(needle)) {
      problems.push(`${rung.id} emits ${JSON.stringify(needle)}, which belongs to a higher rung`);
    }
  }
  return problems;
}

/** Every rung's sample, keyed by the id the page states. */
function samplesOf(root: string): ReadonlyMap<string, DocSnippet> {
  const corpus = readCorpus(root);
  const samples = new Map(
    corpus.snippets.map((snippet): [string, DocSnippet] => [snippet.id, snippet]),
  );
  for (const rung of RUNGS) {
    if (!samples.has(rung.id)) {
      throw new Error(
        `spec/corpus/integration/snippets.json holds no \`${rung.id}\` snippet; the adoption-ladder page states that id on its fence and \`pnpm docs:gen\` regenerates the corpus`,
      );
    }
  }
  return samples;
}

/** Builds and judges every rung, returning the problems rather than throwing on a red bundle. */
async function ladder(root: string): Promise<readonly string[]> {
  const stale = checkDistFreshness(root);
  if (stale.length > 0) throw new Error(formatStaleBuilds(stale));

  const samples = samplesOf(root);
  // The consumer lives inside the workspace root so a bare specifier resolves through the same
  // symlinks and `exports` maps a host's package manager creates.
  const workspace = mkdtempSync(path.join(root, '.ladder-'));
  try {
    const problems: string[] = [];
    for (const rung of RUNGS) {
      const sample = samples.get(rung.id);
      if (sample === undefined) throw new Error(`missing sample ${rung.id}`);
      const bundle = await bundleOf(workspace, sample);
      const found = closureProblems(rung, bundle);
      problems.push(...found);
      const carried = [...bundle.packages].sort().join(', ');
      console.log(`arch-ladder: ${rung.id} carries ${carried === '' ? 'no package' : carried}`);
    }
    return problems;
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

if (isEntryPoint(import.meta.url)) {
  const root = repoRootFrom(import.meta.url);
  try {
    const problems = await ladder(root);
    if (problems.length > 0) {
      for (const problem of problems) console.error(`arch-ladder: ${problem}`);
      process.exitCode = 1;
    } else {
      console.log(
        `arch-ladder: ${String(RUNGS.length)} consumer bundles keep their module closures`,
      );
    }
  } catch (error) {
    console.error(`arch-ladder: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
