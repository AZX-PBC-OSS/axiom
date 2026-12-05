import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { guideFiles } from '../tools/extract-doc-snippets.js';

/**
 * The guides are executable: every fenced TypeScript block in `docs/integration/` and in the guide
 * pages named beside it is extracted into `spec/corpus/integration/snippets.json` by
 * `tools/extract-doc-snippets.ts` and typechecked here against what a host actually installs, the
 * packed tarballs, not the workspace. A snippet naming an export the packages do not ship fails with
 * its TypeScript code, so the guides cannot drift from the published surface.
 *
 * React and its types resolve from the example app's real install, and each package's own
 * dependencies from the workspace: the proof is about this repository's declarations, and
 * fetching a second dependency tree would prove nothing extra. The scratch directory lives
 * under the example so Node's resolution finds that install.
 */

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CONSUMER_PARENT = join(ROOT, 'examples', 'web');
const CORPUS = join(ROOT, 'spec', 'corpus', 'integration', 'snippets.json');

/**
 * A hang guard for the packed-consumer setup and each child `tsc` run, never a latency budget.
 * Every assertion reads what the compiler printed; none compares elapsed time.
 */
const HANG_GUARD_MS = 120_000;

interface Packed {
  readonly dir: string;
  readonly cleanup: () => void;
}

/**
 * Packed and installed in `beforeAll`, not at module scope: eight `pnpm pack` runs and the
 * consumer's install are exactly the work a hang guard should bound, and module-scope setup has
 * no budget at all.
 */
let packed: Packed;

beforeAll(() => {
  packed = packOnce();
  prepareConsumer();
}, HANG_GUARD_MS);
afterAll(() => {
  packed?.cleanup();
});

function packOnce(): Packed {
  const dir = mkdtempSync(join(CONSUMER_PARENT, '.integration-docs-'));
  const tarballs = join(dir, 'tarballs');
  mkdirSync(tarballs);
  // Packed in dependency order, all eight: a snippet that names `@azx-pbc/axiom-web` or
  // `@azx-pbc/axiom-native` has to resolve the package a host installs, not a workspace alias.
  for (const name of [
    'runtime',
    'compiler',
    'react',
    'web',
    'native',
    'builder',
    'form-builder',
    'axiom',
  ]) {
    execFileSync('pnpm', ['pack', '--pack-destination', tarballs], {
      cwd: join(ROOT, 'packages', name),
      stdio: 'pipe',
      timeout: HANG_GUARD_MS,
    });
  }
  return {
    dir,
    cleanup: () => {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function tarballOf(name: string): string {
  const directory = join(packed.dir, 'tarballs');
  // pnpm names a tarball after the package's real name, so the meta package is
  // `azx-pbc-axiom-0.0.1.tgz` and a substring match for `axiom-axiom-` finds nothing. Read the
  // manifest and match the stem exactly, then require a version to start: without the second
  // condition `axiom` would also match `azx-pbc-axiom-runtime-…`.
  const manifest: { readonly name: string } = JSON.parse(
    readFileSync(join(ROOT, 'packages', name, 'package.json'), 'utf8'),
  );
  const stem = manifest.name.replace('@', '').replace('/', '-');
  const file = readdirSync(directory).find(
    (entry) => entry.startsWith(`${stem}-`) && /^\d/u.test(entry.slice(stem.length + 1)),
  );
  if (file === undefined) throw new Error(`pnpm pack produced no tarball for ${name}`);
  return join(directory, file);
}

/** Unpacks one tarball as the package a consumer installs into `node_modules`. */
function install(name: string, tarball: string): void {
  const target = join(packed.dir, 'node_modules', '@azx-pbc', name);
  mkdirSync(target, { recursive: true });
  execFileSync('tar', ['-xzf', tarball, '-C', target, '--strip-components=1'], {
    timeout: HANG_GUARD_MS,
  });
}

function symlinkDependency(from: string, name: string): void {
  if (!exists(from)) return;
  const to = join(packed.dir, 'node_modules', name);
  mkdirSync(join(to, '..'), { recursive: true });
  symlinkSync(realpathSync(from), to, 'dir');
}

function exists(path: string): boolean {
  try {
    realpathSync(path);
    return true;
  } catch {
    return false;
  }
}

function prepareConsumer(): void {
  install('axiom-runtime', tarballOf('runtime'));
  install('axiom-compiler', tarballOf('compiler'));
  install('axiom-react', tarballOf('react'));
  install('axiom-web', tarballOf('web'));
  install('axiom-native', tarballOf('native'));
  install('axiom-builder', tarballOf('builder'));
  install('axiom-form-builder', tarballOf('form-builder'));
  install('axiom', tarballOf('axiom'));
  for (const dependency of ['@noble/hashes', 'decimal.js', 'make-plural']) {
    symlinkDependency(join(ROOT, 'packages', 'runtime', 'node_modules', dependency), dependency);
  }
  for (const dependency of [
    '@cfworker/json-schema',
    '@messageformat/parser',
    'leven',
    'papaparse',
  ]) {
    symlinkDependency(join(ROOT, 'packages', 'compiler', 'node_modules', dependency), dependency);
  }
  symlinkDependency(
    join(ROOT, 'packages', 'web', 'node_modules', 'react-day-picker'),
    'react-day-picker',
  );
  // The web renderer's declarations name `date-fns/locale` directly, so the packed consumer needs
  // the same dependency its installed manifest declares.
  symlinkDependency(join(ROOT, 'packages', 'web', 'node_modules', 'date-fns'), 'date-fns');
  // `@azx-pbc/axiom-native` declares `react-native` as a peer dependency; symlink its real install
  // from the mobile example so native guide snippets typecheck against the packed tarball.
  symlinkDependency(
    join(ROOT, 'examples', 'mobile-rn-expo', 'node_modules', 'react-native'),
    'react-native',
  );
  symlinkDependency(join(CONSUMER_PARENT, 'node_modules', 'react'), 'react');
  symlinkDependency(
    join(CONSUMER_PARENT, 'node_modules', '@types', 'react'),
    join('@types', 'react'),
  );
  writeFileSync(join(packed.dir, 'package.json'), JSON.stringify({ type: 'module' }), 'utf8');
}

/**
 * The compiler settings a consumer's own program uses: the floor's strict switches,
 * `moduleResolution: bundler` for the exports maps, and `lib.dom` because the web guides are
 * browser code. `skipLibCheck` is off, so the check also reaches the declaration files the
 * tarballs install.
 */
const TSCONFIG = {
  compilerOptions: {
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
    skipLibCheck: false,
  },
};

/**
 * React Native's `globals.d.ts` redeclares `FormData`, `AbortController`, `Blob`, `URL` and the
 * rest against `lib.dom.d.ts`, and three diagnostics sit inside its own generated declarations,
 * so no `lib` reaches a clean program: a snippet whose imports reach React Native is checked with
 * `skipLibCheck` on, and its own errors still surface because they land in its file, not a
 * `.d.ts`. Every other snippet keeps the declaration check above.
 */
const REACT_NATIVE_TSCONFIG = {
  ...TSCONFIG,
  compilerOptions: { ...TSCONFIG.compilerOptions, skipLibCheck: true },
};

/** One `tsc` program: the tsconfig file it is written to, its settings, and its snippet files. */
interface SnippetProgram {
  /** The tsconfig file stem this program is compiled under. */
  readonly name: string;
  readonly config: typeof TSCONFIG;
  readonly files: readonly string[];
}

function typecheck(program: SnippetProgram): string {
  const project = `${program.name}.tsconfig.json`;
  writeFileSync(
    join(packed.dir, project),
    JSON.stringify({ ...program.config, include: program.files }),
    'utf8',
  );
  try {
    execFileSync(
      process.execPath,
      [join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '--project', project],
      { cwd: packed.dir, stdio: 'pipe', timeout: HANG_GUARD_MS },
    );
    return '';
  } catch (error) {
    return diagnosticsOf(error);
  }
}

/**
 * The module specifiers whose import graph reaches React Native: the renderer itself and its
 * subpaths, a `react-native-*` sibling (`react-native-safe-area-context`), and the native
 * renderer, whose declarations import the renderer's types.
 */
const REACT_NATIVE_SPECIFIER = /^(?:@azx-pbc\/axiom-native|react-native)(?:[-/]|$)/u;

/**
 * Whether a snippet's imports reach React Native, which is what pairs `lib.dom` with redeclared
 * globals. A specifier no module resolves matches nothing.
 */
function importsReactNative(source: string): boolean {
  for (const match of source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/gu)) {
    if (REACT_NATIVE_SPECIFIER.test(match[1] ?? '')) return true;
  }
  return false;
}

/**
 * Writes every snippet to the consumer and pairs it with the program whose settings can check it.
 * Index-based names survive the split, so a diagnostic still names `snippet-NN.tsx` whatever
 * program reported it.
 */
function snippetPrograms(
  snippets: readonly { readonly source: string }[],
): readonly SnippetProgram[] {
  const plain: string[] = [];
  const native: string[] = [];
  snippets.forEach((snippet, index) => {
    const file = `snippet-${String(index).padStart(2, '0')}.tsx`;
    writeFileSync(join(packed.dir, file), snippet.source, 'utf8');
    (importsReactNative(snippet.source) ? native : plain).push(file);
  });
  return [
    { name: 'tsconfig', config: TSCONFIG, files: plain },
    { name: 'tsconfig.react-native', config: REACT_NATIVE_TSCONFIG, files: native },
    // A batch no snippet landed in has no program to run, and `tsc` refuses an empty `include`.
  ].filter((program) => program.files.length > 0);
}

/** `execFileSync` attaches the piped stdout and stderr of the failed compiler to the error. */
function diagnosticsOf(error: unknown): string {
  if (!(error instanceof Error)) return '';
  const output = error as Error & { stdout?: Uint8Array; stderr?: Uint8Array };
  const decoder = new TextDecoder();
  return `${output.stdout === undefined ? '' : decoder.decode(output.stdout)}${
    output.stderr === undefined ? '' : decoder.decode(output.stderr)
  }${error.message}`;
}

/**
 * The names the reference preview page exports.
 *
 * A guide may cite the preview example as a surface a host reads (`previewPage()` is the page
 * that example renders), and that name is not one of the eight packages'. Reading the example's
 * own exports keeps the gate's claim true: every name it admits is a declaration the repository
 * ships, and a rename in either place is a failure rather than a stale allow-list entry.
 */
function previewPageExports(): readonly string[] {
  const source = readFileSync(join(ROOT, 'examples', 'preview', 'src', 'page.ts'), 'utf8');
  return [...source.matchAll(/^export (?:async )?(?:function|const|class) ([A-Za-z_$][\w$]*)/gmu)]
    .map((match) => match[1] ?? '')
    .filter((name) => name !== '');
}

/** Every identifier declared anywhere in the eight installed declaration trees. */
function declaredIdentifiers(): string {
  const trees: string[] = [];
  // All eight, because a guide may name the web renderer, the native renderer, or the composition
  // package and the declaration tree it is checked against has to be the tree a host installs.
  for (const name of [
    'axiom-runtime',
    'axiom-compiler',
    'axiom-react',
    'axiom-web',
    'axiom-native',
    'axiom-builder',
    'axiom-form-builder',
    'axiom',
  ]) {
    const dist = join(packed.dir, 'node_modules', '@azx-pbc', name, 'dist');
    trees.push(readDtsTree(dist));
  }
  trees.push(...previewPageExports());
  return trees.join('\n');
}

function readDtsTree(directory: string): string {
  const parts: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) parts.push(readDtsTree(full));
    else if (entry.name.endsWith('.d.ts')) parts.push(readFileSync(full, 'utf8'));
  }
  return parts.join('\n');
}

/**
 * Whether the declaration trees hold `identifier` as one whole word. A prefix of a shipped name
 * (`useFiel` against `useField`) is a name the packages do not ship, and a guide that spells one
 * sends a host to an import that fails.
 */
function declares(declarations: string, identifier: string): boolean {
  return new RegExp(`\\b${identifier}\\b`).test(declarations);
}

/**
 * The inline-code identifiers a guide names that must be declarations the packages ship.
 *
 * A name written as a call — `` `evaluate()` ``, `` `getInputHints(control)` `` — is an API name
 * whatever its case, so `evaluate` and `compile` are checked like the hooks are. A bare backticked
 * word counts only when it is the shape this API uses for a value: a component or type
 * (`FormProvider`) or a hook (`useField`). Lower-camel prose is not a declaration reference —
 * `moduleResolution` is a compiler option and `appliesTo` names a rule member the language does
 * not have — so it must not be reported as an unshipped one. A `fieldId` the schema owns is
 * skipped.
 */
/**
 * Foreign names a guide legitimately mentions that are not this project's.
 *
 * Naming a foreign API is not a defect: a guide that says "the same mechanism a Mantine
 * `DateInput` uses" is explaining the seam, and one that stores through Node's `DatabaseSync` is
 * showing a host's own code. Listing them keeps the gate strict about everything else instead of
 * weakening it to prose-by-prose heuristics.
 */
const FOREIGN_IDENTIFIERS: ReadonlySet<string> = new Set([
  'DateInput', // Mantine's date control
  'DatabaseSync', // node:sqlite
  'KeyboardAvoidingView', // react-native layout primitive
  'SafeAreaProvider', // react-native-safe-area-context's root provider
  'SafeAreaView', // react-native layout primitive
  'ScrollView', // react-native layout primitive
  'View', // react-native layout primitive
  'commitSubmission', // the mobile example's own store module (`src/offline/submit.ts`)
  'migrate', // the same example's schema migration (`src/offline/store.ts`)
  'openDeviceStore', // the host function an offline guide invents
  'useWindowDimensions', // react-native hook
]);

function apiIdentifiersIn(markdown: string): readonly string[] {
  const prose = markdown.replace(/```[\s\S]*?```/g, '');
  const identifiers = new Set<string>();
  for (const span of prose.matchAll(/`([^`\n]+)`/g)) {
    const text = span[1];
    if (text === undefined) continue;
    const call = /^([A-Za-z][A-Za-z0-9_]*)\([^`]*\)$/.exec(text);
    const token = call?.[1] ?? text;
    if (!/^[A-Za-z][A-Za-z0-9_]{2,}$/.test(token)) continue;
    if (token.startsWith('f_')) continue;
    // An all-caps token is a keyword or a constant — SQL's `RETURNING`, npm's `E404` — never one
    // of this API's names, which are camelCase, PascalCase or a `use` hook.
    if (/^[A-Z0-9_]+$/u.test(token)) continue;
    if (FOREIGN_IDENTIFIERS.has(token)) continue;
    if (call === null && !/^(?:[A-Z]|use[A-Z])/.test(token)) continue;
    identifiers.add(token);
  }
  return [...identifiers].sort();
}

describe('the guide snippets', () => {
  it(
    'typechecks every extracted snippet against the packed tarballs',
    () => {
      const corpus = JSON.parse(readFileSync(CORPUS, 'utf8')) as {
        snippets: readonly {
          readonly file: string;
          readonly line: number;
          readonly source: string;
        }[];
      };
      expect(corpus.snippets.length).toBeGreaterThan(0);
      const programs = snippetPrograms(corpus.snippets);
      // Every snippet belongs to exactly one program: a partition that dropped one would check
      // nothing about it and still be green.
      expect(programs.flatMap((program) => program.files)).toHaveLength(corpus.snippets.length);
      for (const program of programs) expect(typecheck(program), program.name).toBe('');
    },
    HANG_GUARD_MS,
  );

  it(
    'fails a snippet that names an export the packages do not ship',
    () => {
      writeFileSync(
        join(packed.dir, 'planted.tsx'),
        "import { useNoSuchHook } from '@azx-pbc/axiom-react';\nuseNoSuchHook('f_note');\n",
        'utf8',
      );
      // A missing export is the snippet's own error, which `skipLibCheck` does not reach, even
      // when React Native's globals are in the same program.
      writeFileSync(
        join(packed.dir, 'planted.react-native.tsx'),
        "import { View } from 'react-native';\nimport { useNoSuchHook } from '@azx-pbc/axiom-react';\n\nexport const probe = <View />;\nuseNoSuchHook('f_note');\n",
        'utf8',
      );
      expect(typecheck({ name: 'planted', config: TSCONFIG, files: ['planted.tsx'] })).toContain(
        'TS2305',
      );
      expect(
        typecheck({
          name: 'planted.react-native',
          config: REACT_NATIVE_TSCONFIG,
          files: ['planted.react-native.tsx'],
        }),
      ).toMatch(/planted\.react-native\.tsx\(\d+,\d+\): error TS2305/u);
    },
    HANG_GUARD_MS,
  );

  it(
    'checks declaration files in the plain program and relaxes only the one React Native forces',
    () => {
      // A declaration file the repository owns stands in for the packed tarballs' own: the plain
      // program reports an error inside it and the relaxed one cannot, which is the difference the
      // split exists for. Losing it would make this lane quietly stop checking what a consumer
      // installs.
      writeFileSync(
        join(packed.dir, 'declarations.d.ts'),
        'export interface Base {\n  readonly value: string;\n}\nexport interface Derived extends Base {\n  readonly value: number;\n}\n',
        'utf8',
      );
      const files = ['declarations.d.ts'];
      expect(typecheck({ name: 'declarations', config: TSCONFIG, files })).toContain(
        'declarations.d.ts',
      );
      expect(
        typecheck({
          name: 'declarations.react-native',
          config: REACT_NATIVE_TSCONFIG,
          files,
        }),
      ).toBe('');
    },
    HANG_GUARD_MS,
  );

  it('reads the imports that pull React Native into a program', () => {
    // The two programs above differ only in whether they check third-party declarations, so a
    // snippet's import graph decides which one can check it.
    expect(importsReactNative("import { View } from 'react-native';\n")).toBe(true);
    expect(importsReactNative("import { FormProvider } from '@azx-pbc/axiom-native';\n")).toBe(
      true,
    );
    expect(importsReactNative("const m = await import('react-native-safe-area-context');\n")).toBe(
      true,
    );
    expect(importsReactNative("import { FormProvider } from '@azx-pbc/axiom-react';\n")).toBe(
      false,
    );
  });

  it('reads the API shape of a backticked name, and prose as neither', () => {
    // The gate below can only bite if the extractor sees something; this states what it sees,
    // and that a lower-camel compiler option is not an API name.
    expect(
      apiIdentifiersIn(
        'Call `evaluate(value)` with `FormProvider`; `useField` is a hook and `moduleResolution` prose.',
      ),
    ).toEqual(['FormProvider', 'evaluate', 'useField']);
  });

  it('names only shipped declarations in every guide', async () => {
    const declarations = declaredIdentifiers();
    const guides = await guideFiles(ROOT);
    // An empty or renamed guide directory would make the walk below a green no-op, and so would a
    // page that states the promise while the extractor stopped naming it.
    expect(guides).toContain('docs/integration/host-a-form.md');
    expect(guides).toContain('docs/authoring/configurators.md');
    const unknown: string[] = [];
    for (const file of guides) {
      const markdown = readFileSync(join(ROOT, file), 'utf8');
      for (const identifier of apiIdentifiersIn(markdown)) {
        if (!declares(declarations, identifier)) unknown.push(`${file}: ${identifier}`);
      }
    }
    expect(unknown).toEqual([]);
    // The gate bites: a hook the packages do not declare is refused.
    expect(declares(declarations, 'useNoSuchHook')).toBe(false);
    // A near-miss that is a prefix of a shipped name is not a declaration either.
    expect(declares(declarations, 'useFiel')).toBe(false);
    expect(declares(declarations, 'useField')).toBe(true);
    // The entry points measure 3 names are checked too, though both are all lowercase.
    expect(declares(declarations, 'evaluate')).toBe(true);
    expect(declares(declarations, 'compile')).toBe(true);
  });
});
