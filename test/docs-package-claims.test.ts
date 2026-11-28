import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The root README names every package this repository publishes.
 *
 * The package graph grew a fourth leaf (`@azx-pbc/axiom-builder`) while the README still said
 * "three packages" and linked three doors, so a reader starting at the repository root never
 * learned the authoring store existed. A manifest is the authority for what ships, and the README
 * is the first door an adopter reads, so the two are compared rather than trusted to stay in step.
 */

const ROOT = new URL('..', import.meta.url).pathname;

/** Every published workspace package name, read from the manifest that declares it. */
function packageNames(): readonly string[] {
  return readdirSync(join(ROOT, 'packages'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const manifest = JSON.parse(
        readFileSync(join(ROOT, 'packages', entry.name, 'package.json'), 'utf8'),
      ) as { readonly name?: string; readonly private?: boolean };
      // A private workspace package is not published, so the README is not expected to name it.
      return manifest.name === undefined || manifest.private === true ? [] : [manifest.name];
    });
}

describe('the root README', () => {
  it('names every package this repository publishes', () => {
    const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
    const names = packageNames().toSorted();
    expect(names).toEqual([
      '@azx-pbc/axiom',
      '@azx-pbc/axiom-builder',
      '@azx-pbc/axiom-compiler',
      '@azx-pbc/axiom-form-builder',
      '@azx-pbc/axiom-native',
      '@azx-pbc/axiom-react',
      '@azx-pbc/axiom-runtime',
      '@azx-pbc/axiom-web',
    ]);
    for (const name of names) expect(readme).toContain(name);
  });

  it('links each package’s own README', () => {
    const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
    for (const directory of [
      'runtime',
      'compiler',
      'react',
      'web',
      'native',
      'builder',
      'form-builder',
      'axiom',
    ]) {
      expect(readme).toContain(`packages/${directory}/README.md`);
    }
  });
});
