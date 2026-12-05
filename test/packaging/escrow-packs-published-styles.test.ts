import { describe, expect, it } from 'vitest';
import { SHEETS } from '../../tools/build-package-styles.js';
import { PACKAGE_DIRECTORIES, escrowScript, manifestOf, readText } from './support.js';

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
