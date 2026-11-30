import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Contract checks for `docs/integration/README.md`.
 *
 * The integration index uses abbreviated call-shape illustrations (`ts no-extract` / `tsx no-extract`)
 * so readers get syntax highlighting without duplicating the full standalone snippets that live in
 * the task guides. This test verifies that every illustrative TypeScript fence opts out of snippet
 * extraction explicitly, no untagged code fences remain, every relative link resolves, and all six
 * onboarding steps and core public entry points stay documented.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPOSITORY_ROOT = resolve(HERE, '..', '..');
const GUIDE = join(REPOSITORY_ROOT, 'docs', 'integration', 'README.md');

const PAGE = readFileSync(GUIDE, 'utf8');

/** Opening code fences outside nested content, in document order. */
function openingFences(markdown: string): readonly string[] {
  const fences: string[] = [];
  let inFence = false;
  for (const line of markdown.split('\n')) {
    const trimmed = line.trim();
    if (!inFence) {
      if (trimmed.startsWith('```')) {
        fences.push(trimmed.slice(3).trim());
        inFence = true;
      }
      continue;
    }
    if (trimmed === '```') {
      inFence = false;
    }
  }
  return fences;
}

describe('docs/integration/README.md', () => {
  it('tags illustrative TypeScript fences with no-extract and leaves no bare code fences', () => {
    const fences = openingFences(PAGE);
    expect(fences.length).toBeGreaterThan(0);

    // Every code fence must name a language for syntax highlighting.
    expect(fences.filter((info) => info === '')).toEqual([]);

    // Abbreviated TypeScript illustrations must carry `no-extract` so the snippet extractor does
    // not compile incomplete call shapes as standalone modules.
    const tsFences = fences.filter((info) => /^(?:typescript|tsx|ts)(?:\s|$)/.test(info));
    expect(tsFences.length).toBeGreaterThanOrEqual(5);
    expect(tsFences.filter((info) => !/\bno-extract\b/.test(info))).toEqual([]);
  });

  it('resolves every relative link it states', () => {
    const links = [...PAGE.matchAll(/\]\((\.{1,2}\/[^)\s#]+)/g)].flatMap((match) =>
      match[1] === undefined ? [] : [match[1]],
    );
    expect(links.length).toBeGreaterThan(15);
    const unresolved = links.filter((link) => !existsSync(resolve(dirname(GUIDE), link)));
    expect(unresolved).toEqual([]);
  });

  it('states the six steps and the public entry each one calls', () => {
    for (const step of [
      '## 1. Install',
      '## 2. Write the first document',
      '## 3. Compile',
      '## 4. Evaluate',
      '## 5. Render',
      '## 6. Publish gate',
    ]) {
      expect(PAGE).toContain(step);
    }
    for (const entry of [
      'compile(',
      'evaluate(',
      'evaluateSubmission(',
      'evaluatePresentation(',
      'renderLayout(',
      'renderErrorSummary(',
      'verifyPublishReadiness(',
      'FormProvider',
      'useField',
    ]) {
      expect(PAGE).toContain(entry);
    }
  });
});
