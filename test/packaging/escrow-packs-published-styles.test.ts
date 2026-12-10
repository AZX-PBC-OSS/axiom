import { describe, expect, it } from 'vitest';
import { SHEETS, bundleStyles, sheetProblems } from '../../tools/build-package-styles.js';
import type { SheetBuild } from '../../tools/build-package-styles.js';
import { PACKAGE_DIRECTORIES, ROOT, escrowScript, manifestOf, readText } from './support.js';

/**
 * The escrow packs the stylesheets the packages publish.
 *
 * Two packages ship a `.css` door, and `tsc` emits modules rather than stylesheets: the sheet
 * exists in `dist` only after `tools/build-package-styles.ts` has run. The escrow's
 * `build_and_digest` installs and typechecks an extraction and then packs it, so a stylesheet
 * that nothing built is absent from the tarball it digests, compares and calls the release
 * bytes — and because both extractions are missing it in the same way, the comparison agrees.
 *
 * The two assertions below are the two independent ways that stays invisible: the pack step has
 * to materialise the published sheets, and the tarball surface assertion has to read every
 * package the release publishes rather than the four that carry modules only.
 */
const script = escrowScript();

/** The text of one shell function in the escrow script, from its definition to a marker after it. */
function functionBody(name: string, until: string): string {
  const start = script.indexOf(`${name}() {`);
  const end = script.indexOf(until, start + 1);
  if (start < 0 || end < 0) throw new Error(`tools/escrow-check.sh has no ${name} body`);
  return script.slice(start, end);
}

describe('the escrow proof packs what the release publishes', () => {
  it('builds the published stylesheets before the extraction is packed', () => {
    const body = functionBody('build_and_digest', 'digest_into() {');
    const pack = body.search(/\bpnpm pack\b/u);
    // Either spelling is the same build step: the root script, or the tool it runs.
    const styles = Math.max(
      body.indexOf('pnpm packages:styles'),
      body.indexOf('tools/build-package-styles.ts'),
    );

    expect(pack, 'the extraction is packed').toBeGreaterThanOrEqual(0);
    // A `tsc -b` typecheck does not emit a stylesheet, so a pack that runs after the typecheck
    // alone ships a web and form-builder tarball without the two doors their exports promise.
    expect(styles, 'the stylesheets are built before the pack').toBeGreaterThanOrEqual(0);
    expect(styles).toBeLessThan(pack);
  });

  it('asserts the tarball surface of every package the release publishes', () => {
    const body = functionBody('assert_tarball_surface', '\nassert_tarball_surface "$A_OUT"');
    const loop = /for name in ([^;]+); do/u.exec(body)?.[1];

    expect(loop, 'the surface loop names its packages').toBeDefined();
    const named = (loop ?? '')
      .trim()
      .split(/\s+/u)
      .filter((name) => name !== '');

    // Every published package, including the stylesheet packages (`web`, `form-builder`),
    // `native` and the umbrella `axiom` package, is checked for residue and promised exports.
    expect(named).toEqual([...PACKAGE_DIRECTORIES]);
    // The umbrella package archives as `azx-pbc-axiom-<version>.tgz`, so it uses a digit-anchored
    // glob instead of `azx-pbc-axiom-*.tgz` (which would also match every sibling archive).
    expect(body).toContain('azx-pbc-axiom-[0-9]*.tgz');
  });

  it('builds published stylesheets on prepack for every stylesheet-emitting package', () => {
    const stylesheetPackages = [...new Set(SHEETS.map((sheet) => sheet.package))];
    expect(stylesheetPackages).toEqual(['packages/form-builder', 'packages/web']);
    for (const directory of ['web', 'form-builder'] as const) {
      const prepack = manifestOf(directory).scripts?.['prepack'];
      expect(prepack, `packages/${directory} prepack`).toContain('tools/build-package-styles.ts');
    }
  });

  it('names the stylesheets the build tool writes, so the two lists cannot drift', () => {
    const outputs = SHEETS.map((sheet) => `${sheet.package}/${sheet.output}`);

    expect(outputs).toEqual([
      'packages/form-builder/dist/styles.css',
      'packages/form-builder/dist/rules.css',
      'packages/web/dist/tokens.css',
      'packages/web/dist/styles.css',
    ]);
    // The doors the manifests promise are these files; the escrow is what proves the archive
    // carries them.
    expect(readText('packages/web/package.json')).toContain('"./styles.css": "./dist/styles.css"');
    expect(readText('packages/web/package.json')).toContain('"./tokens.css": "./dist/tokens.css"');
    expect(readText('packages/form-builder/package.json')).toContain(
      '"./styles.css": "./dist/styles.css"',
    );
    expect(readText('packages/form-builder/package.json')).toContain(
      '"./rules.css": "./dist/rules.css"',
    );
  });
});

/** One published sheet, named by the package and output it owns. */
function sheetAt(packageDirectory: string, output: string): SheetBuild {
  const sheet = SHEETS.find(
    (entry) => entry.package === packageDirectory && entry.output === output,
  );
  if (sheet === undefined)
    throw new Error(`${packageDirectory}/${output} is not a published sheet`);
  return sheet;
}

describe('the published stylesheet invariants', () => {
  const builderStyles = sheetAt('packages/form-builder', 'dist/styles.css');
  const builderRules = sheetAt('packages/form-builder', 'dist/rules.css');
  const webTokens = sheetAt('packages/web', 'dist/tokens.css');

  it('accepts every sheet the tree builds', () => {
    for (const sheet of SHEETS) {
      const where = `${sheet.package}/${sheet.output}`;
      expect(sheetProblems(ROOT, sheet, bundleStyles(ROOT, sheet)), where).toEqual([]);
    }
  });

  it('refuses a builder stylesheet that dropped a canonical token', () => {
    const problems = sheetProblems(ROOT, builderStyles, ':root { --ax-color-fg: black; }');

    // The synthetic text carries none of the contract, so the refusal names the properties the
    // shipped sheet lost rather than only counting them.
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join('\n')).toContain('--ax-focus-ring');
    expect(problems.join('\n')).toContain('does not carry');
  });

  it('refuses a token-free door that opens a cascade root or declares a token', () => {
    const problems = sheetProblems(
      ROOT,
      builderRules,
      '.axb-rule-builder { color: var(--ax-fg); }\n:root { --ax-fg: black; }',
    );

    expect(problems).toHaveLength(2);
    expect(problems.join('\n')).toContain('the host owns the cascade root');
    expect(problems.join('\n')).toContain('the host owns every token declaration');
  });

  it('requires the rule-builder class itself, not only a modifier of it', () => {
    const problems = sheetProblems(ROOT, builderRules, '.axb-rule-builder__footer { }');

    expect(problems.join('\n')).toContain('does not state');
  });

  it('refuses the token sheet when the dark scheme or the focus ring is gone', () => {
    const withoutDark = sheetProblems(
      ROOT,
      webTokens,
      '--ax-focus-ring: 0 0 0 2px; --ax-fg-on-accent: white;',
    );
    expect(withoutDark.join('\n')).toContain('data-ax-scheme');

    const withoutFocus = sheetProblems(
      ROOT,
      webTokens,
      '[data-ax-scheme="dark"] { } --ax-fg-on-accent: white; --ax-focus-ring-width: 2px; --ax-focus-ring-offset: 2px;',
    );
    expect(withoutFocus.join('\n')).toContain('--ax-focus-ring');

    const complete = sheetProblems(
      ROOT,
      webTokens,
      '[data-ax-scheme="dark"] { --ax-focus-ring : 0 0 0 2px; --ax-fg-on-accent\t: white; }',
    );
    expect(complete).toEqual([]);
  });
});
