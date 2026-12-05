/**
 * Emits the stylesheets the packages publish from the CSS files that own them.
 *
 * Two packages ship CSS, and `tsc` emits modules rather than stylesheets, so this tool is the
 * build step between the two:
 *
 * - the authoring surfaces' `src/styles/index.css` inlines its token and rules sheets into the
 *   single `dist/styles.css` its `./styles.css` door publishes, and `src/styles/rules.css` emits
 *   the token-free `dist/rules.css` its `./rules.css` door publishes for hosts that own their own
 *   `:root` tokens;
 * - the web renderer publishes its token contract as `dist/tokens.css` and its component sheet as
 *   `dist/styles.css`, each copied from the file that owns it.
 *
 * Every output is one request for a host page and one member for `pnpm pack` to carry.
 *
 * A host that overrides a token edits `dist/styles.css` or ships its own sheet after this one; the
 * `.ax-*` class hooks and state attributes the panels render are the contract, and they do not
 * change with the theme.
 *
 * Usage:
 *   tsx tools/build-package-styles.ts           # write dist/styles.css
 *   tsx tools/build-package-styles.ts --check   # fail when the shipped file is stale
 *
 * The import grammar this tool reads is the narrow one this repository writes: a whole line of
 * `@import './name.css';`. A media query, a cascade layer, a URL import or a nested rule is
 * refused rather than concatenated into a cascade nobody chose, because the emitted file is what a
 * host's page cascades against.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isEntryPoint, repoRootFrom } from './cli.js';

/** One published stylesheet: the file that owns it and the file the manifest names. */
export interface SheetBuild {
  /** The workspace package directory, relative to the repository root. */
  readonly package: string;
  /** The stylesheet entry point, relative to the package directory. */
  readonly entry: string;
  /** The shipped stylesheet, relative to the package directory. */
  readonly output: string;
}

/** Every stylesheet a package door publishes. */
export const SHEETS: readonly SheetBuild[] = [
  {
    package: 'packages/form-builder',
    entry: 'src/styles/index.css',
    output: 'dist/styles.css',
  },
  {
    package: 'packages/form-builder',
    entry: 'src/styles/rules.css',
    output: 'dist/rules.css',
  },
  { package: 'packages/web', entry: 'src/theme/tokens.css', output: 'dist/tokens.css' },
  { package: 'packages/web', entry: 'src/theme/base.css', output: 'dist/styles.css' },
];

/**
 * A whole-line `@import './name.css';`, which is the only import form this build reads.
 *
 * The path may climb (`../../`), because one package's sheet may name the file another package
 * owns: the token contract is written once and inlined into both published stylesheets. A bare
 * specifier stays refused, so the build never has to resolve `node_modules`.
 */
const RELATIVE_IMPORT = /^\s*@import\s+(['"])(\.[^'"]*)\1\s*;\s*$/u;

/** Any other line that starts an import, so it can be refused by name instead of shipped. */
const ANY_IMPORT = /^\s*@import\b/u;

/**
 * One stylesheet's text with every relative `@import` replaced by the imported file.
 *
 * `stack` is the chain of files being expanded; a file that imports itself, directly or through
 * another, is a defect in the cascade rather than a document to concatenate twice.
 */
function inlineImports(file: string, stack: readonly string[]): string {
  if (stack.includes(file)) {
    throw new Error(
      `the stylesheet import chain is a cycle: ${[...stack, file].map((entry) => path.relative(process.cwd(), entry)).join(' -> ')}`,
    );
  }
  const text = readFileSync(file, 'utf8');
  const lines = text.split('\n');
  const output: string[] = [];

  for (const line of lines) {
    if (!ANY_IMPORT.test(line)) {
      output.push(line);
      continue;
    }
    const match = RELATIVE_IMPORT.exec(line);
    const imported = match?.[2];
    if (imported === undefined) {
      throw new Error(
        `${file}: this build reads only a whole-line \`@import './name.css';\`; got ${JSON.stringify(line.trim())}`,
      );
    }
    const target = path.resolve(path.dirname(file), imported);
    if (!existsSync(target)) {
      throw new Error(`${file} imports ${imported}, which does not exist at ${target}`);
    }
    output.push(inlineImports(target, [...stack, file]).replace(/\n*$/u, ''));
  }

  return output.join('\n');
}

/**
 * One stylesheet, built from its entry point.
 *
 * The text is a pure function of the files on disk, so two runs at one commit emit the same bytes
 * and `--check` can compare them without a timestamp.
 */
export function bundleStyles(root: string, sheet: SheetBuild): string {
  const entry = path.join(root, sheet.package, sheet.entry);
  if (!existsSync(entry)) {
    throw new Error(`${entry} is missing; it is the stylesheet's entry point`);
  }
  return inlineImports(entry, []).replace(/\n*$/u, '\n');
}

/** The path one stylesheet is written to, whether or not it exists yet. */
export function stylesOutputPath(root: string, sheet: SheetBuild): string {
  return path.join(root, sheet.package, sheet.output);
}

interface Arguments {
  readonly check: boolean;
}

function parseArguments(argv: readonly string[]): Arguments {
  let check = false;
  for (const argument of argv) {
    if (argument === '--check') {
      check = true;
      continue;
    }
    throw new Error(`unknown argument "${argument}"; usage: build-package-styles.ts [--check]`);
  }
  return { check };
}

/** Writes every stylesheet, or refuses when `--check` finds a shipped copy out of date. */
export function buildStyles(root: string, check: boolean): readonly string[] {
  const problems: string[] = [];
  for (const sheet of SHEETS) {
    const output = stylesOutputPath(root, sheet);
    const text = bundleStyles(root, sheet);
    const current = existsSync(output) ? readFileSync(output, 'utf8') : undefined;
    if (check) {
      if (current !== text) {
        problems.push(
          `${path.relative(root, output)} is not the stylesheet ${sheet.entry} describes; run \`pnpm packages:styles\``,
        );
      }
      continue;
    }
    mkdirSync(path.dirname(output), { recursive: true });
    writeFileSync(output, text);
  }
  return problems;
}

if (isEntryPoint(import.meta.url)) {
  const root = repoRootFrom(import.meta.url);
  try {
    const problems = buildStyles(root, parseArguments(process.argv.slice(2)).check);
    if (problems.length > 0) {
      for (const problem of problems) console.error(problem);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
