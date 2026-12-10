/**
 * `pnpm docs:snippets:check`: the documentation's code, compiled and run against the tarballs a
 * host installs.
 *
 * A snippet that names an export the packages no longer ship is a promise a reader finds out
 * about at their own terminal, and the README quickstart is the front door a visitor judges the
 * project by. This gate packs every published package **once**, unpacks the tarballs into a
 * consumer outside the workspace — so `exports` maps and sibling dependencies are the ones a host
 * resolves, not the workspace's aliases — compiles every snippet in
 * `spec/corpus/integration/snippets.json` against those declarations under the repository's strict
 * flags, and runs the snippet `extract-doc-snippets.ts` marks as the quickstart, asserting the
 * output the page prints.
 *
 * Two facts here are stated by the corpus rather than guessed from the source: `language` names the
 * file extension, and `reactNative` selects the program. React Native's own declarations redeclare
 * the DOM globals, so no `lib` set checks both kinds of snippet cleanly; a device snippet is
 * compiled with `skipLibCheck`, which still reports every error in the snippet's own file.
 *
 * The consumer directory is a unique temporary tree, removed in `finally` on success or failure.
 * A hard kill can leave it behind, but no later run discovers or reuses it.
 */
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isEntryPoint, repoRootFrom } from './cli.js';
import { CORPUS_PATH, QUICKSTART_ID } from './extract-doc-snippets.js';
import type { DocSnippet, SnippetCorpus } from './extract-doc-snippets.js';
import { workspacePackages } from './workspace-packages.js';

/** A hang guard for `pnpm pack`, `tar`, `tsc` and the snippet: never a latency budget. */
const HANG_GUARD_MS = 120_000;

/** The output the README quickstart prints, and the only claim this gate makes about running it. */
const QUICKSTART_OUTPUT = 'PASS PASS section';

/** One published package as this gate packs it: the directory it builds in and the name a host imports. */
interface PublishedPackage {
  readonly directory: string;
  readonly name: string;
}

/** One third-party module the packed declarations reach, and the package whose manifest declares it. */
interface PackedDependency {
  readonly specifier: string;
  readonly from: string;
}

/** The published packages, from the workspace manifest rather than a list that could miss one. */
function publishedPackages(root: string): readonly PublishedPackage[] {
  const packages = workspacePackages(root).filter(
    (entry) => entry.directory.startsWith('packages/') && !entry.private,
  );
  if (packages.length === 0) {
    throw new Error('pnpm-workspace.yaml names no published package under packages/');
  }
  return packages.map((entry) => ({ directory: entry.directory, name: entry.name }));
}

/**
 * The third-party module specifiers the packed declarations reach, derived from the manifests that
 * declare them: a dependency is part of the surface a host installs, and a peer is what the host
 * supplies. A workspace sibling is unpacked from its own tarball, so it is not linked.
 */
function packedDependencies(
  root: string,
  packages: readonly PublishedPackage[],
): readonly PackedDependency[] {
  const siblings = new Set(workspacePackages(root).map((entry) => entry.name));
  const found = new Map<string, string>();
  for (const entry of packages) {
    const manifest: unknown = JSON.parse(
      readFileSync(path.join(root, entry.directory, 'package.json'), 'utf8'),
    );
    if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) {
      throw new Error(`${entry.directory}/package.json is not a JSON object`);
    }
    const members: Record<string, unknown> = {};
    for (const member of ['dependencies', 'peerDependencies']) {
      Object.assign(members, (manifest as Readonly<Record<string, unknown>>)[member] ?? {});
    }
    for (const specifier of Object.keys(members)) {
      if (siblings.has(specifier)) continue;
      if (!found.has(specifier)) found.set(specifier, entry.directory);
    }
  }
  return [...found].map(([specifier, from]) => ({ specifier, from }));
}

/**
 * The directory a declared dependency resolves from in this workspace, or undefined when the
 * dependency is not installed.
 *
 * pnpm links a declared dependency beside the package that declares it, so the declaring package is
 * searched first; the repository root and the examples follow, because the peers a host supplies —
 * React, React Native — are installed for the application that renders a form rather than for a
 * library that declares them.
 */
function dependencySource(
  root: string,
  specifier: string,
  from: string,
  roots: readonly string[],
): string | undefined {
  for (const directory of [from, ...roots]) {
    const candidate = path.join(root, directory, 'node_modules', specifier);
    if (existsSync(candidate)) return realpathSync(candidate);
  }
  return undefined;
}

/**
 * The host's own JSX and type environment, which no packed package ships: a consumer installs
 * these beside the tarballs, and the declarations the snippets read are React-shaped without them.
 */
const HOST_TYPE_PACKAGES: readonly string[] = ['@types/react'];

/**
 * The compiler settings a consumer's own program uses: the floor's strict switches, `bundler`
 * resolution for the exports maps, and `lib.dom` because the guides are host code.
 */
const CONSUMER_COMPILER_OPTIONS = {
  strict: true,
  noUncheckedIndexedAccess: true,
  exactOptionalPropertyTypes: true,
  noImplicitOverride: true,
  noPropertyAccessFromIndexSignature: true,
  verbatimModuleSyntax: true,
  module: 'esnext',
  moduleResolution: 'bundler',
  jsx: 'react-jsx',
  target: 'es2023',
  lib: ['es2023', 'dom'],
  types: [],
  noEmit: true,
} as const;

/**
 * The program one group of snippets is compiled in.
 *
 * React Native's `globals.d.ts` redeclares the DOM globals `lib.dom` also states, and three
 * diagnostics sit inside its own generated declarations, so a device snippet is checked with
 * `skipLibCheck`: its own errors still surface because they land in its file, not a `.d.ts`. Every
 * other snippet keeps the declaration check, which is what proves the packed `.d.ts` files agree
 * with each other.
 */
function snippetTsconfig(reactNative: boolean, files: readonly string[]): string {
  return JSON.stringify(
    {
      compilerOptions: {
        ...CONSUMER_COMPILER_OPTIONS,
        ...(reactNative ? { skipLibCheck: true } : { skipLibCheck: false }),
      },
      include: files,
    },
    null,
    2,
  );
}

/** One snippet written into the consumer, with the file name it was written to. */
interface WrittenSnippet {
  readonly file: string;
  readonly snippet: DocSnippet;
}

/** The file name a snippet is written to: its position keeps two snippets of one id shape apart. */
function snippetFileName(snippet: DocSnippet, index: number): string {
  return `snippet-${String(index).padStart(2, '0')}.${snippet.language}`;
}

/**
 * Writes every snippet into the consumer and partitions the file names into the programs whose
 * settings can check them. Snippets appear in `spec/corpus/integration/snippets.json` order, so a
 * diagnostic names a stable file.
 */
function writeSnippets(
  dir: string,
  snippets: readonly DocSnippet[],
): readonly {
  readonly reactNative: boolean;
  readonly written: readonly WrittenSnippet[];
}[] {
  const plain: WrittenSnippet[] = [];
  const device: WrittenSnippet[] = [];
  snippets.forEach((snippet, index) => {
    const file = snippetFileName(snippet, index);
    writeFileSync(path.join(dir, file), snippet.source, 'utf8');
    (snippet.reactNative ? device : plain).push({ file, snippet });
  });
  return [
    { reactNative: false, written: plain },
    { reactNative: true, written: device },
  ].filter((program) => program.written.length > 0);
}

/** `execFileSync` attaches the piped stdout and stderr of the failed command to the error. */
function outputOf(error: unknown): string {
  const failure = error as { readonly stdout?: Uint8Array; readonly stderr?: Uint8Array };
  const decoder = new TextDecoder();
  const stdout = failure.stdout === undefined ? '' : decoder.decode(failure.stdout);
  const stderr = failure.stderr === undefined ? '' : decoder.decode(failure.stderr);
  const message = error instanceof Error ? error.message : String(error);
  return `${stdout}${stderr}${stdout === '' && stderr === '' ? message : ''}`;
}

/**
 * Rewrites the compiler's `snippet-07.ts(3,10): error TS2305: …` into the snippet's corpus id, so a
 * failure names the page and line a reader would open rather than a scratch file name.
 */
export function describeDiagnostics(
  output: string,
  ids: ReadonlyMap<string, string>,
): readonly string[] {
  return output
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line !== '')
    .map((line) => {
      const file = /^(\S+?)\(/u.exec(line)?.[1];
      const id = file === undefined ? undefined : ids.get(file);
      if (file === undefined || id === undefined) return line;
      return `${id}${line.slice(file.length)}`;
    });
}

/** The `tsc` invocation every program in this consumer uses. */
function typecheck(root: string, dir: string, project: string): readonly string[] {
  try {
    execFileSync(
      process.execPath,
      [path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '--project', project],
      { cwd: dir, stdio: 'pipe', timeout: HANG_GUARD_MS },
    );
    return [];
  } catch (error) {
    return [outputOf(error)];
  }
}

/** One tarball's name inside the directory `pnpm pack` wrote it to. */
function tarballIn(directory: string): string {
  const [file] = readdirSync(directory).filter((entry) => entry.endsWith('.tgz'));
  if (file === undefined) throw new Error(`pnpm pack produced no tarball in ${directory}`);
  return path.join(directory, file);
}

/** Packs every published package once, and unpacks each into the consumer's `node_modules`. */
function packAll(root: string, dir: string, packages: readonly PublishedPackage[]): void {
  const tarballs = path.join(dir, 'tarballs');
  mkdirSync(tarballs, { recursive: true });
  for (const entry of packages) {
    const destination = path.join(tarballs, path.basename(entry.directory));
    mkdirSync(destination, { recursive: true });
    execFileSync('pnpm', ['pack', '--pack-destination', destination], {
      cwd: path.join(root, entry.directory),
      stdio: 'pipe',
      timeout: HANG_GUARD_MS,
    });
    const installed = path.join(dir, 'node_modules', entry.name);
    mkdirSync(installed, { recursive: true });
    execFileSync('tar', ['-xzf', tarballIn(destination), '-C', installed, '--strip-components=1'], {
      timeout: HANG_GUARD_MS,
    });
  }
}

/** Links every declared dependency and the host's type environment into the consumer. */
function linkDependencies(root: string, dir: string, packages: readonly PublishedPackage[]): void {
  const roots = workspacePackages(root).map((entry) => entry.directory);
  const wanted = [
    ...packedDependencies(root, packages),
    ...HOST_TYPE_PACKAGES.map((specifier) => ({ specifier, from: '.' })),
  ];
  const missing: string[] = [];
  for (const { specifier, from } of wanted) {
    const source = dependencySource(root, specifier, from, roots);
    if (source === undefined) {
      missing.push(specifier);
      continue;
    }
    const target = path.join(dir, 'node_modules', specifier);
    mkdirSync(path.dirname(target), { recursive: true });
    symlinkSync(source, target, 'dir');
  }
  if (missing.length > 0) {
    throw new Error(
      `the workspace installs none of ${missing.join(', ')}; run \`pnpm install\` before this gate`,
    );
  }
}

/**
 * Reads the committed corpus. The artifact is generated, but it is still read at a boundary: a
 * missing or malformed entry is a named refusal rather than a crash inside the compile step.
 */
export function readCorpus(root: string): SnippetCorpus {
  const text = readFileSync(path.join(root, CORPUS_PATH), 'utf8');
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${CORPUS_PATH}: expected an object`);
  }
  const snippets = (parsed as { readonly snippets?: unknown }).snippets;
  if (!Array.isArray(snippets) || snippets.length === 0) {
    throw new Error(`${CORPUS_PATH}: names no snippets; run \`pnpm docs:gen\``);
  }
  for (const [index, value] of snippets.entries()) {
    const where = `${CORPUS_PATH}: snippet ${String(index)}`;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error(`${where} is not an object`);
    }
    const entry = value as Partial<Record<keyof DocSnippet, unknown>>;
    if (typeof entry.id !== 'string' || entry.id === '') throw new Error(`${where} has no id`);
    if (typeof entry.file !== 'string') throw new Error(`${where} names no page`);
    if (typeof entry.line !== 'number') throw new Error(`${where} names no line`);
    if (entry.language !== 'ts' && entry.language !== 'tsx') {
      throw new Error(`${where} states no language; run \`pnpm docs:gen\``);
    }
    if (typeof entry.reactNative !== 'boolean' || typeof entry.source !== 'string') {
      throw new Error(`${where} states no reactNative flag or source; run \`pnpm docs:gen\``);
    }
  }
  return parsed as SnippetCorpus;
}

/** What one run proved, or the reasons it refused. */
interface SnippetCheck {
  readonly snippets: number;
  readonly packages: number;
  readonly quickstartPrinted: string;
  readonly problems: readonly string[];
}

/**
 * The two programs' live controls, run with the snippets' own settings.
 *
 * The host control holds a snippet naming an export no package ships and a declaration file whose
 * own error only a declaration check reaches, so `skipLibCheck: false` is proved live rather than
 * assumed. The device control holds the same missing export beside a React Native import: its
 * relaxed declaration check must still report the snippet's own error.
 */
const PLANTED_CONTROLS = [
  {
    name: 'host',
    reactNative: false,
    files: {
      'planted.host.ts': "import { createForm } from '@azx-pbc/axiom';\nvoid createForm;\n",
      // A `.d.ts` beside a `.ts` of the same name is the one TypeScript drops, so this file keeps
      // its own stem: it is here to be checked, not shadowed.
      'planted-declarations.d.ts':
        'export interface Base {\n  readonly value: string;\n}\nexport interface Derived extends Base {\n  readonly value: number;\n}\n',
    },
    refused: ['TS2305: Module', 'TS2430: Interface'],
  },
  {
    name: 'device',
    reactNative: true,
    files: {
      'planted.device.ts':
        "import { View } from 'react-native';\nimport { useNoSuchHook } from '@azx-pbc/axiom-react';\n\nvoid View;\nuseNoSuchHook('f_note');\n",
    },
    refused: ['TS2305: Module'],
  },
] as const satisfies readonly {
  readonly name: string;
  readonly reactNative: boolean;
  readonly files: Readonly<Record<string, string>>;
  readonly refused: readonly string[];
}[];

/** Compiles every snippet and runs the quickstart against a packed consumer. */
function checkPackedSnippets(root: string): SnippetCheck {
  const corpus = readCorpus(root);
  const packages = publishedPackages(root);
  const quickstart = corpus.snippets.find((snippet) => snippet.id === QUICKSTART_ID);
  if (quickstart === undefined) {
    throw new Error(
      `${CORPUS_PATH} holds no snippet id \`${QUICKSTART_ID}\`; the README's quickstart fence states it`,
    );
  }
  const dir = mkdtempSync(path.join(tmpdir(), 'axiom-docs-snippets-'));
  try {
    packAll(root, dir, packages);
    linkDependencies(root, dir, packages);
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }), 'utf8');

    const problems: string[] = [];
    for (const program of writeSnippets(dir, corpus.snippets)) {
      const project = `${program.reactNative ? 'tsconfig.react-native' : 'tsconfig'}.json`;
      const files = program.written.map((entry) => entry.file);
      writeFileSync(path.join(dir, project), snippetTsconfig(program.reactNative, files), 'utf8');
      const ids = new Map(
        program.written.map((entry): [string, string] => [entry.file, entry.snippet.id]),
      );
      for (const output of typecheck(root, dir, project)) {
        problems.push(...describeDiagnostics(output, ids));
      }
    }

    // The gate bites, in both programs: the same compiler, the same settings, and a defect the
    // program is supposed to catch. A program that included nothing would pass every snippet, and
    // a `skipLibCheck` folded onto both would stop the declaration check the packed `.d.ts` trees
    // depend on.
    for (const { name, reactNative, files, refused } of PLANTED_CONTROLS) {
      const names = Object.keys(files);
      for (const [file, source] of Object.entries(files)) {
        writeFileSync(path.join(dir, file), source, 'utf8');
      }
      const project = `tsconfig.planted.${name}.json`;
      writeFileSync(path.join(dir, project), snippetTsconfig(reactNative, names), 'utf8');
      const planted = typecheck(root, dir, project).join('\n');
      for (const expected of refused) {
        if (!planted.includes(expected)) {
          problems.push(
            `the planted control (${name}) was not refused with ${expected}, so the program is not checking what it claims: ${planted === '' ? 'no diagnostics' : planted}`,
          );
        }
      }
    }

    const quickstartFile = `quickstart.${quickstart.language}`;
    writeFileSync(path.join(dir, quickstartFile), quickstart.source, 'utf8');
    const printed = execFileSync(process.execPath, [quickstartFile], {
      cwd: dir,
      encoding: 'utf8',
      timeout: HANG_GUARD_MS,
    }).trim();
    if (printed !== QUICKSTART_OUTPUT) {
      problems.push(
        `${quickstart.file}: the quickstart printed ${JSON.stringify(printed)}; ${quickstart.id} claims ${JSON.stringify(QUICKSTART_OUTPUT)}`,
      );
    }

    return {
      snippets: corpus.snippets.length,
      packages: packages.length,
      quickstartPrinted: printed,
      problems,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (isEntryPoint(import.meta.url)) {
  const root = repoRootFrom(import.meta.url);
  try {
    const result = checkPackedSnippets(root);
    if (result.problems.length === 0) {
      console.log(
        `docs-snippets: ${String(result.snippets)} snippets typecheck against ${String(result.packages)} packed tarballs, and ${QUICKSTART_ID} printed ${result.quickstartPrinted}`,
      );
    } else {
      for (const problem of result.problems) console.error(`docs-snippets: ${problem}`);
      process.exitCode = 1;
    }
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    console.error(`docs-snippets: ${cause}`);
    process.exitCode = 1;
  }
}
