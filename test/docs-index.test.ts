import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The README is the door an adopting team walks through, so the paths it names are resolved
 * here. A guide that is renamed or deleted without the index following fails the gate, and
 * the adoption path this repository ships — every package README, the integration guides, the
 * publishing guide and the generated `docs/llms.txt` authoring contract — must be reachable from
 * the root README at all. A documentation set nobody links to is not delivered.
 */

const ROOT = join(import.meta.dirname, '..');
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');

const REQUIRED_INDEX = [
  './docs/integration/README.md',
  './docs/integration/host-a-form.md',
  './docs/integration/backend-and-guards.md',
  './docs/integration/rbac-and-access.md',
  './docs/integration/offline-artifacts.md',
  './docs/integration/admin-studio.md',
  './docs/authoring/publishing.md',
  './docs/llms.txt',
] as const;

/** Every repository-relative link the README states, with any anchor dropped. */
function relativeLinks(): readonly string[] {
  return [...README.matchAll(/\]\((\.\/[^)\s#]+)(?:#[^)\s]*)?\)/g)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );
}

describe('the README documentation index', () => {
  it('lists the integration guides, the publishing guide and the authoring contract', () => {
    const missing = REQUIRED_INDEX.filter((path) => !README.includes(`](${path})`));
    expect(missing).toEqual([]);
  });

  it('indexes every workspace package README', () => {
    const packages = readdirSync(join(ROOT, 'packages'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    // A directory without a manifest is not a workspace package the README can index, so the
    // enumeration reads the tree and states the missing manifest rather than silently skipping
    // the directory the claim is about.
    const withoutManifest = packages.filter(
      (name) => !existsSync(join(ROOT, 'packages', name, 'package.json')),
    );
    expect(withoutManifest).toEqual([]);
    const missing = packages
      .map((name) => `packages/${name}/README.md`)
      .filter((path) => !existsSync(join(ROOT, path)) || !README.includes(`](./${path})`));
    expect(missing).toEqual([]);
  });

  it('links the configurator recipe from the indexes and capability sheet', () => {
    expect(readFileSync(join(ROOT, 'docs/README.md'), 'utf8')).toContain(
      '](./authoring/configurators.md)',
    );
    expect(readFileSync(join(ROOT, 'docs/authoring/README.md'), 'utf8')).toContain(
      '](./configurators.md)',
    );
    expect(readFileSync(join(ROOT, 'docs/capabilities.md'), 'utf8')).toContain(
      '](./authoring/configurators.md)',
    );
  });

  it('resolves every repository-relative link it states', () => {
    const links = relativeLinks();
    const unresolved = links.filter((link) => !existsSync(join(ROOT, link)));
    expect(unresolved).toEqual([]);
  });

  it('prints the smallest document byte for byte, as getting-started claims', () => {
    // `docs/authoring/getting-started.md` says the smallest example "is compared byte for byte
    // with the code block below". `examples/schemas/examples.test.ts` compares the parsed
    // documents; this is the byte comparison the page promises, so a formatting-only edit to
    // either cannot leave the claim false while the suite stays green.
    const page = readFileSync(join(ROOT, 'docs', 'authoring', 'getting-started.md'), 'utf8');
    const fence = /```json\n([\s\S]*?)```/.exec(page)?.[1];
    expect(fence).toBeDefined();
    const document = readFileSync(join(ROOT, 'examples', 'schemas', 'smallest.json'), 'utf8');
    expect(fence).toBe(document);
  });
});
