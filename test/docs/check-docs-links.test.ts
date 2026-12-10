import { describe, expect, it } from 'vitest';
import {
  auditPages,
  documentedDoorProblems,
  packageReadmeProblems,
} from '../../tools/check-docs-links.js';
import type { DocPage, DocTree } from '../../tools/check-docs-links.js';

/**
 * The documentation link gate, over Markdown a case states.
 *
 * The repository's own pages are audited by `pnpm docs:check`; these fixtures are what prove the
 * refusals, because the committed tree is by definition the set that passes. Each case is a page
 * an author could plausibly write — a dead relative path, a fragment naming no heading, a link
 * stated reference-style, a URL inside a fence — and the assertion is the operator-facing line the
 * gate prints, so a rewrite of the parser stays green while a rewrite of the contract does not.
 */

/** A checkout in which the stated pages are all a gate can see. */
function treeOf(pages: readonly DocPage[]): DocTree {
  const byPath = new Map(pages.map((page) => [page.path, page.text]));
  return {
    exists: (repositoryPath) => byPath.has(repositoryPath),
    read: (repositoryPath) => byPath.get(repositoryPath),
  };
}

function audit(...pages: readonly DocPage[]): ReturnType<typeof auditPages> {
  return auditPages(pages, treeOf(pages));
}

/** One page and the problem its content earns, in the exact words the gate prints. */
function refusalOf(page: DocPage): readonly string[] {
  return audit(page).problems;
}

describe('the documentation link gate', () => {
  it('resolves relative paths, images, fragments and the page they reach', () => {
    const result = audit(
      {
        path: 'README.md',
        text: [
          '# Readme',
          '',
          '[guide](./docs/guide.md#present)',
          '[anchor](#readme)',
          '![diagram](./docs/diagram.svg)',
          '![guide image](./docs/guide.md)',
          '',
        ].join('\n'),
      },
      { path: 'docs/guide.md', text: '# Guide\n\n## Present\n' },
      { path: 'docs/diagram.svg', text: '<svg/>\n' },
    );
    // A walk that counted nothing would pass the refusal cases vacuously.
    expect(result.links).toBe(3);
    expect(result.anchors).toBe(2);
    expect(result.problems).toEqual([]);
  });

  it('refuses a relative path no file answers', () => {
    expect(
      refusalOf({ path: 'docs/guide.md', text: '# Guide\n\nSee [the other](./missing.md).\n' }),
    ).toEqual(['docs/guide.md links ./missing.md, but docs/missing.md does not exist']);
  });

  it('refuses an image no file answers', () => {
    expect(
      refusalOf({ path: 'docs/guide.md', text: '# Guide\n\n![diagram](./gone.svg)\n' }),
    ).toEqual(['docs/guide.md links ./gone.svg, but docs/gone.svg does not exist']);
  });

  it.each([
    {
      label: 'on the page that states it',
      pages: [{ path: 'docs/guide.md', text: '# Guide\n\n[dead](#absent)\n' }],
      expected: 'docs/guide.md links #absent, which names no heading on this page',
    },
    {
      label: 'on the page it reaches',
      pages: [
        { path: 'docs/guide.md', text: '# Guide\n\n[dead](./other.md#absent)\n' },
        { path: 'docs/other.md', text: '# Other\n\n## Present\n' },
      ],
      expected: 'docs/guide.md links ./other.md#absent, which names no heading in docs/other.md',
    },
  ])('refuses a fragment naming no heading $label', ({ pages, expected }) => {
    expect(audit(...pages).problems).toEqual([expected]);
  });

  it("reads an anchor from a heading's words, not its markup", () => {
    // The renderer publishes these anchors: inline HTML is markup, a code span is its text, and a
    // literal `<` is a word the slug drops. A gate that slugged the raw Markdown would fail the
    // links that reach them.
    const result = audit(
      {
        path: 'docs/guide.md',
        text: [
          '# Guide',
          '',
          '[bold](./guide-2.md#bold-lead)',
          '[code](./guide-2.md#foo-bar)',
          '[comparison](./guide-2.md#values-below-10--epsilon)',
          '',
        ].join('\n'),
      },
      {
        path: 'docs/guide-2.md',
        text: '# Other\n\n## <b>Bold</b> lead\n\n## <code>foo</code> bar\n\n## Values below 10 < epsilon\n',
      },
    );
    expect(result.problems).toEqual([]);
  });

  it('decodes character references in heading text and destinations, but not code spans', () => {
    const result = audit(
      {
        path: 'docs/guide.md',
        text: [
          '# Guide',
          '',
          '[heading](./other.md#a--b)',
          '[code](./other.md#amp)',
          '[path](./other&amp;name.md#a--b)',
          '',
        ].join('\n'),
      },
      { path: 'docs/other.md', text: '# Other\n\n## A &amp; B\n\n## `&amp;`\n' },
      { path: 'docs/other&name.md', text: '# Other\n\n## A &amp; B\n' },
    );
    expect(result.problems).toEqual([]);
  });

  it('numbers a repeated heading the way the renderer does', () => {
    const result = audit({
      path: 'docs/guide.md',
      text: ['# Guide', '', '## Dup', '', '## Dup', '', '[one](#dup)', '[two](#dup-1)', ''].join(
        '\n',
      ),
    });
    expect(result.problems).toEqual([]);
    expect(
      audit({ path: 'docs/guide.md', text: '# Guide\n\n## Dup\n\n## Dup\n\n[x](#dup-2)\n' }),
    ).toMatchObject({
      problems: ['docs/guide.md links #dup-2, which names no heading on this page'],
    });
  });

  it('follows a reference-style link to the destination it resolves to', () => {
    const resolved = audit(
      {
        path: 'docs/guide.md',
        text: '# Guide\n\n[present][r] and [dead][m]\n\n[r]: ./other.md#present\n[m]: ./gone.md\n',
      },
      { path: 'docs/other.md', text: '# Other\n\n## Present\n' },
    );
    expect(resolved.problems).toEqual([
      'docs/guide.md links ./gone.md, but docs/gone.md does not exist',
    ]);
  });

  it('reads neither a link inside a fence nor inline code as a destination', () => {
    // A fenced block is code a reader may copy, and the reference pages demonstrate example.com
    // inside one; refusing either would make the gate fight the documentation it protects.
    const result = audit({
      path: 'docs/guide.md',
      text: [
        '# Guide',
        '',
        '```md',
        '[not a link](./missing.md)',
        '```',
        '',
        'Inline `[also not a link](./missing-2.md)` is an illustration.',
        '',
      ].join('\n'),
    });
    expect(result.links).toBe(0);
    expect(result.problems).toEqual([]);
  });

  it('refuses a generated reference page cited by path that does not exist', () => {
    // The reference pages are generated per built-in, so a renamed operator renames its page; a
    // page that quotes the old path sends a reader to nothing and no relative link catches it.
    const result = audit(
      {
        path: 'docs/guide.md',
        text: [
          '# Guide',
          '',
          'It composes with `docs/expr/reference/len.md` and',
          '',
          '```sh',
          'cat docs/expr/reference/gone.md',
          '```',
          '',
        ].join('\n'),
      },
      { path: 'docs/expr/reference/len.md', text: '# len\n' },
    );
    expect(result.references).toBe(2);
    expect(result.problems).toEqual([
      'docs/guide.md names docs/expr/reference/gone.md, which does not exist',
    ]);
  });

  it.each([
    {
      label: 'a linked localhost URL',
      text: '# Guide\n\n[dev](http://localhost:3000/)\n',
      expected: 'docs/guide.md tells a reader to visit http://localhost:3000/',
    },
    {
      label: 'a bare loopback address in prose',
      text: '# Guide\n\nOpen http://127.0.0.1:4173 now.\n',
      expected: 'docs/guide.md tells a reader to visit http://127.0.0.1:4173',
    },
    {
      label: 'an image served from a placeholder host',
      text: '# Guide\n\n![shot](https://example.com/shot.png)\n',
      expected: 'docs/guide.md tells a reader to visit https://example.com/shot.png',
    },
  ])('refuses $label', ({ text, expected }) => {
    expect(refusalOf({ path: 'docs/guide.md', text })).toEqual([expected]);
  });

  it('resolves a percent-encoded fragment to the heading a reader reaches', () => {
    const result = audit(
      { path: 'docs/guide.md', text: '# Guide\n\n[conventions](./other.md#caf%C3%A9)\n' },
      { path: 'docs/other.md', text: '# Other\n\n## Café\n' },
    );
    expect(result.problems).toEqual([]);
  });

  it('accepts a real external link, a fragment on a non-Markdown target, and an unescaped path', () => {
    // A remote page is not this repository's to verify, a `#L10` on a source file is an editor
    // line rather than a heading, and a path with a stray `%` is not a valid escape but is still a
    // path a reader follows.
    const result = audit(
      {
        path: 'docs/guide.md',
        text: '# Guide\n\n[npm](https://www.npmjs.com/package/marked) [source](./guide.ts#L10) [odd](./100%.md)\n',
      },
      { path: 'docs/guide.ts', text: 'export const guide = 1;\n' },
      { path: 'docs/100%.md', text: '# Percent\n' },
    );
    expect(result.problems).toEqual([]);
  });
});

describe('the published doors a page names', () => {
  /** A tree holding the pages plus one package manifest, so a door resolves like it would. */
  function withManifest(pages: readonly DocPage[], manifest: unknown): ReturnType<typeof treeOf> {
    return treeOf([
      ...pages,
      { path: 'packages/runtime/package.json', text: JSON.stringify(manifest) },
    ]);
  }

  const MANIFEST = {
    name: '@azx-pbc/axiom-runtime',
    exports: { '.': './dist/index.js', './evaluate': './dist/evaluate.js' },
  };

  it('accepts every door the manifest exports, and a root import', () => {
    const pages = [
      {
        path: 'docs/guide.md',
        text: 'Import `@azx-pbc/axiom-runtime/evaluate` or `@azx-pbc/axiom-runtime`.',
      },
    ];
    expect(documentedDoorProblems(pages, withManifest(pages, MANIFEST))).toEqual([]);
  });

  it('refuses a subpath the manifest does not export, and a package that does not exist', () => {
    const pages = [
      {
        path: 'docs/guide.md',
        text: 'Import `@azx-pbc/axiom-runtime/evaluateExpr`, and `@azx-pbc/axiom-nowhere/x`.',
      },
    ];
    expect(documentedDoorProblems(pages, withManifest(pages, MANIFEST))).toEqual([
      'docs/guide.md names @azx-pbc/axiom-runtime/evaluateExpr, which the manifest does not export',
      'docs/guide.md names @azx-pbc/axiom-nowhere, which is not a published package',
    ]);
  });
});

describe('the claims a published README makes', () => {
  const README_PATH = 'packages/runtime/README.md';

  const MANIFEST = {
    name: '@azx-pbc/axiom-runtime',
    repository: { type: 'git', url: 'git+https://github.com/AZX-PBC-OSS/axiom.git' },
    engines: { node: '>=24' },
    exports: { '.': './dist/index.js', './evaluate': './dist/evaluate.js' },
  };

  const COMPLETE = [
    '# Runtime',
    '',
    'Requires Node `>=24`.',
    '',
    'Every door is an `exports` entry of the manifest: `.`, `./evaluate`.',
    '',
    'See [the guide](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/guide.md) and',
    '[the licence](./LICENSE).',
    '',
  ].join('\n');

  function refusalsOf(readme: string): readonly string[] {
    return packageReadmeProblems(
      [{ path: README_PATH, text: readme }],
      treeOf([
        { path: README_PATH, text: readme },
        { path: 'packages/runtime/package.json', text: JSON.stringify(MANIFEST) },
        { path: 'packages/runtime/LICENSE', text: 'MIT\n' },
      ]),
    );
  }

  it('accepts a README whose links ship, whose account is the manifest\u2019s and whose claims are complete', () => {
    expect(refusalsOf(COMPLETE)).toEqual([]);
  });

  it('refuses a relative link the tarball does not carry', () => {
    expect(refusalsOf(`${COMPLETE}[the page](../../docs/guide.md).\n`)).toEqual([
      `${README_PATH} links ../../docs/guide.md, which the tarball does not ship`,
    ]);
    expect(refusalsOf(`${COMPLETE}[the source](./src/index.ts).\n`)).toEqual([
      `${README_PATH} links ./src/index.ts, which the tarball does not ship`,
    ]);
    expect(refusalsOf(`${COMPLETE}[missing](./dist/missing.js).\n`)).toEqual([
      `${README_PATH} links ./dist/missing.js, which the tarball does not ship`,
    ]);
  });

  it('refuses a link that names a different repository account', () => {
    expect(refusalsOf(`${COMPLETE}[a fork](https://github.com/someone-else/axiom).\n`)).toEqual([
      `${README_PATH} links https://github.com/someone-else/axiom, which is not https://github.com/AZX-PBC-OSS/axiom`,
    ]);
    expect(refusalsOf(`${COMPLETE}[a fork](https://github.com/AZX-PBC-OSS/axiom-fork).\n`)).toEqual(
      [
        `${README_PATH} links https://github.com/AZX-PBC-OSS/axiom-fork, which is not https://github.com/AZX-PBC-OSS/axiom`,
      ],
    );
  });

  it('refuses a README that states a different Node range than its manifest', () => {
    expect(refusalsOf(COMPLETE.replace('Node `>=24`', 'Node `>=22`'))).toEqual([
      `${README_PATH} does not state the Node range Node \`>=24\` its manifest declares`,
    ]);
  });

  it('refuses an inventory that claims every door and omits one', () => {
    const renamed = COMPLETE.replace('`.`, `./evaluate`', '`./lookups`');

    expect(refusalsOf(renamed)).toEqual([
      `${README_PATH} states every door but omits the published door .`,
      `${README_PATH} states every door but omits the published door ./evaluate`,
      `${README_PATH} states every door but lists ./lookups, which the manifest does not export`,
    ]);
  });

  it('refuses an inventory that names a door the manifest does not export', () => {
    const renamed = COMPLETE.replace('`.`, `./evaluate`', '`.`, `./evaluate`, `./lookups`');

    expect(refusalsOf(renamed)).toEqual([
      `${README_PATH} states every door but lists ./lookups, which the manifest does not export`,
    ]);
  });
});
