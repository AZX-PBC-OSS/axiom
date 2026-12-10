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
 * Each published door's invariant is stated in `SHEETS` beside the files it builds, and is
 * enforced in both modes: a sheet that lost a canonical token, or a token-free door that grew a
 * `:root` block, fails `pnpm packages:styles` as well as `--check`. The token contract has one
 * owner, so a second copy under the builder package is refused here rather than held in step by
 * a test.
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
import { parse as parseCss } from 'postcss';
import { isEntryPoint, repoRootFrom } from './cli.js';

/** The one file that owns the `--ax-*` token contract. */
const CANONICAL_TOKENS = 'packages/web/src/theme/tokens.css';

/** A second copy of the token contract, which the builder must never own again. */
const FORBIDDEN_TOKEN_COPY = 'packages/form-builder/src/styles/tokens.css';

/** One property a published stylesheet promises about its own bytes. */
export type SheetInvariant =
  /** Every `--ax-*` custom property the named file declares must appear in the sheet. */
  | { readonly kind: 'carries-tokens'; readonly source: string }
  /** The sheet must match this selector or declaration-property pattern. */
  | {
      readonly kind: 'states';
      readonly subject: 'selector' | 'declaration';
      readonly pattern: RegExp;
    }
  /** The sheet must not match this pattern, and `because` says why the door refuses it. */
  | {
      readonly kind: 'refuses';
      readonly subject: 'selector' | 'declaration';
      readonly pattern: RegExp;
      readonly because: string;
    };

/** One published stylesheet: the file that owns it and the file the manifest names. */
export interface SheetBuild {
  /** The workspace package directory, relative to the repository root. */
  readonly package: string;
  /** The stylesheet entry point, relative to the package directory. */
  readonly entry: string;
  /** The shipped stylesheet, relative to the package directory. */
  readonly output: string;
  /** The promises this door's bytes keep, checked in both build modes. */
  readonly invariants: readonly SheetInvariant[];
}

/** Every stylesheet a package door publishes. */
export const SHEETS: readonly SheetBuild[] = [
  {
    package: 'packages/form-builder',
    entry: 'src/styles/index.css',
    output: 'dist/styles.css',
    // The builder publishes the renderer's token contract, so its stylesheet entry imports the
    // one file that owns it and this sheet carries every property that file declares.
    invariants: [{ kind: 'carries-tokens', source: CANONICAL_TOKENS }],
  },
  {
    package: 'packages/form-builder',
    entry: 'src/styles/rules.css',
    output: 'dist/rules.css',
    // The token-free door: it ships component rules only, so a host that owns its own `:root`
    // cannot receive a second cascade root or a duplicate token declaration from it.
    invariants: [
      { kind: 'states', subject: 'selector', pattern: /\.axb-rule-builder(?![\w-])/u },
      {
        kind: 'refuses',
        subject: 'selector',
        pattern: /:root\b/u,
        because: 'this door is token-free: the host owns the cascade root',
      },
      {
        kind: 'refuses',
        subject: 'declaration',
        pattern: /^--ax-[a-z0-9-]+$/u,
        because: 'this door is token-free: the host owns every token declaration',
      },
    ],
  },
  {
    package: 'packages/web',
    entry: 'src/theme/tokens.css',
    output: 'dist/tokens.css',
    // The contract's spine: a host styles a dark scheme and a keyboard focus ring, so a token
    // file that lost either block would still be one file and still be the wrong one.
    invariants: [
      { kind: 'states', subject: 'selector', pattern: /\[data-ax-scheme="dark"\]/u },
      { kind: 'states', subject: 'declaration', pattern: /^--ax-focus-ring$/u },
      { kind: 'states', subject: 'declaration', pattern: /^--ax-fg-on-accent$/u },
    ],
  },
  {
    package: 'packages/web',
    entry: 'src/theme/base.css',
    output: 'dist/styles.css',
    invariants: [],
  },
];

/** Every `--ax-*` custom property one stylesheet declares, in file order. */
function tokenDeclarationsOf(text: string): readonly string[] {
  const tokens: string[] = [];
  parseCss(text).walkDecls(/^--ax-[a-z0-9-]+$/u, (declaration) => {
    tokens.push(declaration.prop);
  });
  return tokens;
}

function assertNever(value: never): never {
  throw new Error(`unhandled stylesheet invariant: ${JSON.stringify(value)}`);
}

/** The promises one built sheet breaks, empty when its door's contract holds. */
export function sheetProblems(root: string, sheet: SheetBuild, text: string): readonly string[] {
  const where = `${sheet.package}/${sheet.output}`;
  const problems: string[] = [];
  // PostCSS supplies real selector and declaration nodes. A comment or a string value cannot
  // impersonate either one and satisfy a door's contract.
  const syntax = parseCss(text);
  const selectors: string[] = [];
  syntax.walkRules((rule) => {
    selectors.push(rule.selector);
  });
  const declarations = new Set<string>();
  syntax.walkDecls((declaration) => {
    declarations.add(declaration.prop);
  });
  for (const invariant of sheet.invariants) {
    switch (invariant.kind) {
      case 'carries-tokens': {
        const tokens = readFileSync(path.join(root, invariant.source), 'utf8');
        for (const token of tokenDeclarationsOf(tokens)) {
          if (declarations.has(token)) continue;
          problems.push(
            `${where} does not carry ${token}, which ${invariant.source} declares; the published stylesheet has lost part of the canonical token contract`,
          );
        }
        break;
      }
      case 'states':
      case 'refuses': {
        const candidates = invariant.subject === 'selector' ? selectors : [...declarations];
        const present = candidates.some((candidate) => invariant.pattern.test(candidate));
        if (invariant.kind === 'states' && !present) {
          problems.push(`${where} does not state ${String(invariant.pattern)}`);
        }
        if (invariant.kind === 'refuses' && present) {
          problems.push(`${where} matches ${String(invariant.pattern)}: ${invariant.because}`);
        }
        break;
      }
      default:
        assertNever(invariant);
    }
  }
  return problems;
}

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
  if (existsSync(path.join(root, FORBIDDEN_TOKEN_COPY))) {
    problems.push(
      `${FORBIDDEN_TOKEN_COPY} is a second copy of the token contract; the builder imports ${CANONICAL_TOKENS} instead`,
    );
  }
  for (const sheet of SHEETS) {
    const output = stylesOutputPath(root, sheet);
    const text = bundleStyles(root, sheet);
    // A sheet that breaks its door's contract is never written, so a failing build cannot leave
    // a violating stylesheet in `dist` for a later consumer to pick up.
    const violations = sheetProblems(root, sheet, text);
    if (violations.length > 0) {
      problems.push(...violations);
      continue;
    }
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
