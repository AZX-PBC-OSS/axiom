import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { describeDiagnostics } from '../../tools/check-doc-snippets.js';
import { CORPUS_PATH, readCorpus } from '../../tools/extract-doc-snippets.js';

/**
 * The packed snippet gate's own boundary and its operator-facing text.
 *
 * `pnpm docs:snippets:check` proves the corpus compiles; what a case can state without packing
 * eight tarballs is that a corpus it cannot trust is refused by name, and that a compiler
 * diagnostic is reported against the page a reader would open rather than the scratch file the
 * snippet was written to.
 */
describe('the packed snippet gate', () => {
  const scratch: string[] = [];

  function rootWith(corpus: unknown): string {
    const root = mkdtempSync(path.join(tmpdir(), 'axiom-snippets-fixture-'));
    scratch.push(root);
    mkdirSync(path.dirname(path.join(root, CORPUS_PATH)), { recursive: true });
    writeFileSync(path.join(root, CORPUS_PATH), JSON.stringify(corpus), 'utf8');
    return root;
  }

  afterEach(() => {
    for (const root of scratch.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  it('reads the snippets the corpus states', () => {
    const root = rootWith({
      generator: 'tools/extract-doc-snippets.ts',
      snippets: [
        {
          id: 'quickstart',
          file: 'README.md',
          line: 36,
          language: 'ts',
          reactNative: false,
          source: "console.log('PASS');",
        },
      ],
    });
    expect(readCorpus(root).snippets).toEqual([
      {
        id: 'quickstart',
        file: 'README.md',
        line: 36,
        language: 'ts',
        reactNative: false,
        source: "console.log('PASS');",
      },
    ]);
  });

  it('refuses a corpus that names no snippet', () => {
    expect(() =>
      readCorpus(rootWith({ generator: 'tools/extract-doc-snippets.ts', snippets: [] })),
    ).toThrow(`${CORPUS_PATH}: names no snippets; run \`pnpm docs:gen\``);
  });

  it('refuses a snippet that states no language, naming its position', () => {
    const root = rootWith({
      generator: 'tools/extract-doc-snippets.ts',
      snippets: [{ id: 'a', file: 'docs/a.md', line: 1, reactNative: false, source: '' }],
    });
    expect(() => readCorpus(root)).toThrow(
      `${CORPUS_PATH}: snippet 0 states no language; run \`pnpm docs:gen\``,
    );
  });

  it('refuses a null snippet entry by position instead of dereferencing it', () => {
    const root = rootWith({ generator: 'tools/extract-doc-snippets.ts', snippets: [null] });
    expect(() => readCorpus(root)).toThrow(`${CORPUS_PATH}: snippet 0 is not an object`);
  });

  it('refuses duplicate snippet ids instead of letting a consumer choose one silently', () => {
    const snippet = {
      id: 'ladder-l0',
      file: 'docs/architecture/adoption-ladder.md',
      line: 1,
      language: 'ts',
      reactNative: false,
      source: 'export const value = 1;',
    };
    const root = rootWith({
      generator: 'tools/extract-doc-snippets.ts',
      snippets: [snippet, { ...snippet, line: 2, source: 'export const value = 2;' }],
    });

    expect(() => readCorpus(root)).toThrow('duplicate snippet id `ladder-l0`');
  });

  it('reports a compiler diagnostic against the snippet id, not the scratch file', () => {
    const ids = new Map([['snippet-03.tsx', 'docs/integration/react-native.md#1']]);
    expect(
      describeDiagnostics(
        [
          "snippet-03.tsx(12,7): error TS2305: Module has no exported member 'useNothing'.",
          '',
          "snippet-04.ts(1,1): error TS1005: ';' expected.",
        ].join('\n'),
        ids,
      ),
    ).toEqual([
      "docs/integration/react-native.md#1(12,7): error TS2305: Module has no exported member 'useNothing'.",
      "snippet-04.ts(1,1): error TS1005: ';' expected.",
    ]);
  });
});
