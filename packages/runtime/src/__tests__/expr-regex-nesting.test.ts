import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { matchRegex, unsafePattern } from '@azx-pbc/axiom-runtime';
import type { ExpressionDeclarations } from '@azx-pbc/axiom-runtime';

/**
 * `unsafePattern` refuses nested alternation that a repetition can reach two ways.
 *
 * The scan propagates a nested variable quantifier to the enclosing group but used to drop a
 * nested overlapping alternation, so `^(?:(?:a|aa))*$` looked like a repeated group whose body
 * was one opaque marker. It compiled, and `RegExp.test` over forty characters took seconds
 * (the subject cap is 4,096). `EXPR-14.1.5` and `EXPR-14.1.13` promise the opposite.
 */

const DECLARATIONS: ExpressionDeclarations = {
  fields: [{ fieldId: 'f_text', primitive: 'string', control: 'text' }],
};

describe('nested alternation under a repetition', () => {
  it.each([
    '^(?:(?:a|aa))*$',
    '(?:((a|aa)))*$',
    '^(?:a|aa)*$',
    // An open construct can match the first character another branch names.
    '^(?:a|.)*$',
    '^(?:[a-z]|b)+$',
    '^(?:a|\\d)+$',
  ])('refuses %s', (pattern) => {
    expect(unsafePattern(pattern)).toBeDefined();
  });

  it.each(['^(?:ab|cd)+$', '^(a|b)+$', '^[A-Za-z]+$', '^(?:ab|cd)*e$'])(
    'admits the disjoint or unquantified %s',
    (pattern) => {
      expect(unsafePattern(pattern)).toBeUndefined();
    },
  );

  it('refuses the pattern at the compiler door and at the runtime door', () => {
    const compiled = compileExpr('matches(f_text, "^(?:(?:a|aa))*$")', DECLARATIONS);
    expect(compiled.ok).toBe(false);
    if (!compiled.ok) {
      expect(compiled.diagnostics[0]?.detail).toMatch(/refuses this pattern/);
    }
    // The runtime door analyses a computed pattern with the same scan, so it answers the
    // refusal instead of running the engine over the subject.
    expect(matchRegex('a'.repeat(40), '^(?:(?:a|aa))*$', '')).toMatchObject({
      kind: 'unsafe-pattern',
    });
  });
});
