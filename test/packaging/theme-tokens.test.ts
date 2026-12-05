import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The design tokens exist once, and both published stylesheets carry that one file.
 *
 * The reference renderer (`@azx-pbc/axiom-web`) owns the token contract; the builder package
 * (`@azx-pbc/axiom-form-builder`) publishes the same contract, so its stylesheet entry imports
 * the renderer's file and `tools/build-package-styles.ts` inlines it into `dist/styles.css`.
 * There is no second copy to keep in step — the earlier byte-equality gate only made the
 * duplication honest, and a duplicate held together by a test is still a duplicate.
 *
 * The gate below therefore checks the *derivation*: the builder owns no token file, its entry
 * names the renderer's, and the shipped bytes contain the contract. A hand-reintroduced copy
 * fails here; a token file that lost its dark block fails the spine assertions.
 */
const repoRoot = path.resolve(import.meta.dirname, '../..');

const CANONICAL = 'packages/web/src/theme/tokens.css';
const BUILDER_ENTRY = 'packages/form-builder/src/styles/index.css';
const BUILDER_STYLESHEET = 'packages/form-builder/dist/styles.css';
const BUILDER_RULES_STYLESHEET = 'packages/form-builder/dist/rules.css';

describe('the design-token contract', () => {
  it('is owned by the reference renderer and imported by the builder', () => {
    const entry = readFileSync(path.join(repoRoot, BUILDER_ENTRY), 'utf8');
    expect(entry, `${BUILDER_ENTRY} does not import ${CANONICAL}`).toContain(
      '@import "../../../web/src/theme/tokens.css";',
    );
  });

  it('has no second copy under the builder package', () => {
    const copy = path.join(repoRoot, 'packages/form-builder/src/styles/tokens.css');
    expect(existsSync(copy), 'the builder states a token file of its own').toBe(false);
  });

  it('states the focus ring and every body pairing on both schemes', () => {
    const tokens = readFileSync(path.join(repoRoot, CANONICAL), 'utf8');
    // A token file that lost its dark block would still be one file, so the derivation alone
    // cannot catch it. These two are the contract's spine.
    expect(tokens).toContain('[data-ax-scheme="dark"]');
    expect(tokens).toContain('--ax-focus-ring');
    expect(tokens).toContain('--ax-fg-on-accent');
  });

  it('ships the one token contract in the builder stylesheet the build emitted', () => {
    const shipped = path.join(repoRoot, BUILDER_STYLESHEET);
    // The unit lane runs after `pnpm packages:styles`; a tree that was never built is named
    // rather than silently passing.
    expect(existsSync(shipped), `${BUILDER_STYLESHEET} is not built`).toBe(true);
    const tokens = readFileSync(path.join(repoRoot, CANONICAL), 'utf8');
    const stylesheet = readFileSync(shipped, 'utf8');
    const spine = '--ax-focus-ring';
    expect(stylesheet).toContain(spine);
    // Every custom property the canonical file declares reaches the shipped sheet verbatim.
    for (const match of tokens.matchAll(/^\s*(--ax-[a-z0-9-]+)\s*:/gmu)) {
      const name = match[1];
      if (name === undefined) continue;
      expect(stylesheet, `${name} did not reach the builder stylesheet`).toContain(`${name}:`);
    }
  });

  it('ships component rules without token declarations in the token-free builder door', () => {
    const shipped = path.join(repoRoot, BUILDER_RULES_STYLESHEET);
    expect(existsSync(shipped), `${BUILDER_RULES_STYLESHEET} is not built`).toBe(true);
    const rulesCss = readFileSync(shipped, 'utf8');
    expect(rulesCss).toContain('.axb-rule-builder');
    expect(rulesCss).not.toMatch(/:root\b/u);
    expect(rulesCss).not.toMatch(/--ax-[a-z0-9-]+\s*:/u);
  });
});
