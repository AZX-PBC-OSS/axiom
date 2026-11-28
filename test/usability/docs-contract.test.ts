import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The five-minute page behaves like documentation and not like a second copy of the API.
 *
 * `pnpm docs:check` owns the TypeScript fences in `docs/integration/*.md`: every one is extracted
 * into a corpus and typechecked against the packed tarballs. This page's examples are therefore
 * plain fences whose executable copies live in the usability suite, and this test pins that —
 * a `ts` fence added here would change the generated corpus and fail `docs:check` for a reason
 * the author would not see from the page. The links are resolved for the same reason the root
 * README's are: a path that moved is a page a newcomer cannot follow.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPOSITORY_ROOT = resolve(HERE, '..', '..');
const GUIDE = join(REPOSITORY_ROOT, 'docs', 'integration', 'README.md');

const PAGE = readFileSync(GUIDE, 'utf8');

describe('docs/integration/README.md', () => {
  it('keeps its examples prose-only so the integration corpus does not change', () => {
    const owned = /^```(?:typescript|tsx|ts|axiom|axiom-schema)(\s|$)/m;
    expect(PAGE).not.toMatch(owned);
    // It does use plain fences: the guide is not a wall of runnable-looking text with no code.
    expect(PAGE).toMatch(/^```(?:json|sh)?$/m);
  });

  it('resolves every relative link it states', () => {
    const links = [...PAGE.matchAll(/\]\((\.{1,2}\/[^)\s#]+)/g)].flatMap((match) =>
      match[1] === undefined ? [] : [match[1]],
    );
    expect(links.length).toBeGreaterThan(0);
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

  it('names the test that executes each example, and those files exist', () => {
    for (const file of [
      'first-integration.test.ts',
      'extension-points.test.ts',
      'diagnostics-usability.test.ts',
      'naming-and-typing.test.ts',
      'docs-contract.test.ts',
    ]) {
      expect(PAGE).toContain(file);
      expect(existsSync(join(HERE, file))).toBe(true);
    }
  });
});
