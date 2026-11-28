import { describe, expect, it } from 'vitest';
import { extractFromGuide } from '../tools/extract-doc-snippets.js';

/**
 * The fence reader the snippet corpus and its drift gate share. `pnpm docs:check` only ever
 * exercises the closed-fence path over the committed guides, so the refusal branch — an
 * unclosed fence is a refusal, never a truncated snippet — is pinned here instead. A reader
 * that silently truncated would extract half an example, and the byte-comparison gate cannot
 * catch it because both modes would truncate identically.
 */
describe('the integration-guide fence reader', () => {
  it('extracts each closed TypeScript block with its opening-fence line', () => {
    const text = [
      '# guide',
      '',
      'prose',
      '',
      '```typescript',
      'export const one = 1;',
      '```',
      '',
      '```typescript',
      'export const two = 2;',
      '```',
      '',
    ].join('\n');
    expect(extractFromGuide('docs/integration/guide.md', text)).toEqual([
      { file: 'docs/integration/guide.md', line: 5, source: 'export const one = 1;' },
      { file: 'docs/integration/guide.md', line: 9, source: 'export const two = 2;' },
    ]);
  });

  it('leaves a non-TypeScript fence alone', () => {
    const text = ['```sh', 'pnpm test', '```', ''].join('\n');
    expect(extractFromGuide('docs/integration/guide.md', text)).toEqual([]);
  });

  it('extracts the short and tsx spellings of the same language', () => {
    // A guide promises every TypeScript snippet is extracted and typechecked; a reader who
    // writes ```ts or ```tsx has written one. Skipping it silently would leave the promise
    // broken with every gate green.
    const text = [
      '```ts',
      'export const short = 1;',
      '```',
      '',
      '```tsx',
      'export const element = <p />;',
      '```',
      '',
    ].join('\n');
    expect(
      extractFromGuide('docs/integration/guide.md', text).map((snippet) => snippet.source),
    ).toEqual(['export const short = 1;', 'export const element = <p />;']);
  });

  it('refuses an unclosed fence rather than extracting a truncated snippet', () => {
    const text = ['```typescript', 'export const one = 1;', ''].join('\n');
    expect(() => extractFromGuide('docs/integration/guide.md', text)).toThrow(
      'docs/integration/guide.md: fence opened at line 1 is never closed',
    );
  });
});
