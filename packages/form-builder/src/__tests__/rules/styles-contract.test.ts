import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Invariants keeping `@azx-pbc/axiom-form-builder`'s stylesheet coupled to the shared `--ax-*`
 * token contract so an adopter's theme restates form-builder surfaces without forking CSS.
 */

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../..');
const RULES_PATH = 'packages/form-builder/src/styles/rules.css';
const TOKENS_PATH = 'packages/web/src/theme/tokens.css';

const RULES = readFileSync(path.join(REPO_ROOT, RULES_PATH), 'utf8').replace(
  /\/\*[\s\S]*?\*\//gu,
  '',
);
const TOKENS = readFileSync(path.join(REPO_ROOT, TOKENS_PATH), 'utf8').replace(
  /\/\*[\s\S]*?\*\//gu,
  '',
);

const DECLARED_TOKENS = new Set(
  [...TOKENS.matchAll(/(--ax-[a-z0-9-]+)\s*:/gu)].map((match) => match[1] ?? ''),
);
const USED_TOKENS = new Set(
  [...RULES.matchAll(/var\(\s*(--ax-[a-z0-9-]+)/gu)].map((match) => match[1] ?? ''),
);

describe('the form-builder stylesheet token contract', () => {
  it('uses tokens rather than hardcoded colour literals', () => {
    expect([...RULES.matchAll(/#[0-9a-f]{3,8}\b/giu)].map((match) => match[0])).toEqual([]);
    expect([...RULES.matchAll(/\b(?:rgba?|hsla?)\(/gu)].map((match) => match[0])).toEqual([]);
    expect(USED_TOKENS.size).toBeGreaterThan(0);
  });

  it('references only --ax-* tokens declared in tokens.css', () => {
    const undeclared = [...USED_TOKENS].filter((name) => !DECLARED_TOKENS.has(name)).sort();
    expect(undeclared, `undeclared in ${TOKENS_PATH}`).toEqual([]);
  });

  it('uses radius tokens or zero for every border-radius declaration', () => {
    const declarations = [
      ...RULES.matchAll(/(?:^|[;{])\s*border(?:-[a-z]+)*-radius\s*:\s*([^;}]+)/gu),
    ].map((match) => (match[1] ?? '').trim());
    expect(declarations.length).toBeGreaterThan(0);
    for (const value of declarations) {
      for (const part of value.split(/\s+/u)) {
        if (part === '') continue;
        const valid =
          /^0(?:px|rem|em)?$/u.test(part) || /^var\(\s*--ax-radius-[a-z0-9-]+\s*\)$/u.test(part);
        expect(valid, `hand-written radius in ${RULES_PATH}: ${value}`).toBe(true);
      }
    }
  });

  it('uses focus-ring geometry tokens for focus outlines', () => {
    const outlines = [...RULES.matchAll(/(?:^|[;{])\s*outline\s*:\s*([^;}]+)/gu)].map((match) =>
      (match[1] ?? '').trim(),
    );
    expect(outlines.length).toBeGreaterThan(0);
    for (const value of outlines) {
      expect(value).toBe('var(--ax-focus-ring-width) solid var(--ax-focus-ring)');
    }
    const offsets = [...RULES.matchAll(/(?:^|[;{])\s*outline-offset\s*:\s*([^;}]+)/gu)].map(
      (match) => (match[1] ?? '').trim(),
    );
    expect(offsets.length).toBeGreaterThan(0);
    for (const value of offsets) {
      expect(value).toBe('var(--ax-focus-ring-offset)');
    }
  });

  it('keeps a plain-string fallback beside the required marker alternative text', () => {
    // `content: " *" / ""` keeps the generated marker out of the label's accessible name, but a
    // browser that cannot parse alternative text discards the whole declaration, and with it the
    // only visual cue that a field is required. The plain string ahead of it is what those
    // browsers paint, so the pair is one compatibility invariant rather than a stray duplicate.
    const marker = /\.axb-field--required \.axb-field__label::after\s*\{([^}]*)\}/u.exec(RULES);
    expect(marker, 'the required marker rule is missing').not.toBeNull();
    const content = (marker?.[1] ?? '')
      .split(';')
      .map((declaration) => declaration.replace(/\s+/gu, ' ').trim())
      .filter((declaration) => declaration.startsWith('content:'));
    expect(content).toEqual(['content: " *"', 'content: " *" / ""']);
  });
});
