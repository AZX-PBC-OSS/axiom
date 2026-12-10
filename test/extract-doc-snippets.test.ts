import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCorpus, extractSnippets, fenceInfoOf } from '../tools/extract-doc-snippets.js';

/**
 * The fence reader the snippet corpus and its packed-tarball gate share.
 *
 * `pnpm docs:check` only ever exercises the closed-fence path over the committed pages, so the
 * refusals — an unclosed fence, an id a page states twice, an info-string token this corpus does
 * not define — are pinned here instead. A reader that silently truncated would extract half an
 * example, and the byte-comparison gate cannot catch it because both modes would truncate
 * identically; a reader that silently ignored a misspelt id would leave a consumer addressing a
 * snippet nobody produces.
 */
describe('the documentation snippet extractor', () => {
  it('extracts each closed TypeScript block with its line, language and derived id', () => {
    const text = [
      '# guide',
      '',
      'prose',
      '',
      '```typescript',
      'export const one = 1;',
      '```',
      '',
      '```tsx',
      'export const element = <p />;',
      '```',
      '',
    ].join('\n');
    expect(extractSnippets('docs/integration/guide.md', text)).toEqual([
      {
        id: 'docs/integration/guide.md#1',
        file: 'docs/integration/guide.md',
        line: 5,
        language: 'ts',
        reactNative: false,
        source: 'export const one = 1;',
      },
      {
        id: 'docs/integration/guide.md#2',
        file: 'docs/integration/guide.md',
        line: 9,
        language: 'tsx',
        reactNative: false,
        source: 'export const element = <p />;',
      },
    ]);
  });

  it('takes the id and the device flag from the fence info string', () => {
    // Both facts belong to the page that writes the block: the runner addresses the quickstart by
    // id, and only the author knows a block imports React Native. Deriving either from the source
    // would make the corpus a guess about prose.
    const text = [
      '```tsx react-native',
      "import { View } from 'react-native';",
      '```',
      '',
      '```ts ladder-l0',
      'export const decide = () => undefined;',
      '```',
      '',
    ].join('\n');
    expect(extractSnippets('docs/integration/guide.md', text)).toEqual([
      expect.objectContaining({
        id: 'docs/integration/guide.md#1',
        language: 'tsx',
        reactNative: true,
        source: "import { View } from 'react-native';",
      }),
      expect.objectContaining({
        id: 'ladder-l0',
        language: 'ts',
        reactNative: false,
        source: 'export const decide = () => undefined;',
      }),
    ]);
  });

  it('skips a non-TypeScript fence, and does not number a block that opts out', () => {
    const text = [
      '```sh',
      'pnpm test',
      '```',
      '',
      '```ts no-extract',
      'const illustration = 1;',
      '```',
      '',
      '```ts',
      'export const first = 1;',
      '```',
      '',
    ].join('\n');
    // An opted-out block keeps its highlighting without promising to compile, and it is not a
    // snippet's position: adding an illustration above a block must not rename the block.
    expect(extractSnippets('docs/integration/guide.md', text)).toEqual([
      expect.objectContaining({
        id: 'docs/integration/guide.md#1',
        source: 'export const first = 1;',
      }),
    ]);
  });

  it('refuses an unclosed fence rather than extracting a truncated snippet', () => {
    const text = ['```typescript', 'export const one = 1;', ''].join('\n');
    expect(() => extractSnippets('docs/integration/guide.md', text)).toThrow(
      'docs/integration/guide.md:1: fence is never closed',
    );
  });

  it('refuses an unclosed illustrative TypeScript fence', () => {
    const text = ['```ts no-extract', 'const illustration = 1;', ''].join('\n');
    expect(() => extractSnippets('docs/integration/guide.md', text)).toThrow(
      'docs/integration/guide.md:1: fence is never closed',
    );
  });

  it('refuses an explicit id claimed by snippets on different pages', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'axiom-snippet-corpus-'));
    try {
      const pages: Readonly<Record<string, string>> = {
        'docs/integration/first.md': '```ts shared-id\nconst first = 1;\n```\n',
        'docs/integration/second.md': '```ts shared-id\nconst second = 2;\n```\n',
        'docs/authoring/configurators.md': '',
        'README.md': '',
        'docs/architecture/layers.md': '',
        'docs/architecture/adoption-ladder.md': '',
      };
      for (const [file, text] of Object.entries(pages)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), text, 'utf8');
      }
      await expect(buildCorpus(root)).rejects.toThrow(
        'docs/integration/second.md:1: id `shared-id` is already the id of docs/integration/first.md:1',
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('refuses an info-string token it does not define, naming where it stands', () => {
    // A misspelt id (`ladder-10` for `ladder-l0`) would otherwise become a silently anonymous
    // block, and the consumer that addresses the real id would find nothing.
    expect(() => fenceInfoOf('```ts LadderL0')).toThrow('`LadderL0` is not a fence modifier');
    expect(() => extractSnippets('docs/integration/guide.md', '```ts LadderL0\nx\n```\n')).toThrow(
      'docs/integration/guide.md:1: `LadderL0` is not a fence modifier',
    );
  });

  it('refuses a fence that states two ids', () => {
    expect(() => fenceInfoOf('```ts quickstart ladder-l0')).toThrow(
      'the fence states two ids, `quickstart` and `ladder-l0`',
    );
  });

  it('reads no dialect from a fence that only marks a block', () => {
    expect(fenceInfoOf('```')).toBeUndefined();
    expect(fenceInfoOf('```sh')).toBeUndefined();
    expect(fenceInfoOf('```axiom')).toBeUndefined();
  });
});
