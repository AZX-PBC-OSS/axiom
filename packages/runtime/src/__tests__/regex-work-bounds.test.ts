import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { matchRegex, REGEX_SUBJECT_LIMIT, unsafePattern } from '@azx-pbc/axiom-runtime';
import type { ExpressionDeclarations } from '@azx-pbc/axiom-runtime';

/**
 * Start-position, flag, astral-class, and parser accounting in `matchRegex` and `unsafePattern`.
 *
 * An unanchored search retries the pattern at every code-point offset (`subjectLength + 1`),
 * whereas a start-anchored pattern without `m` tries only offset 0. Multiplying by `pattern.length`
 * instead of start positions previously let unanchored cubic patterns slip under the ceiling on
 * long subjects while blowing up on anchored multi-segment patterns like email validation.
 */
describe('regex work estimation accounts for start positions and disjoint barriers', () => {
  const EMAIL_PATTERN = '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}$';
  const TEXT_DECLARATIONS: ExpressionDeclarations = {
    fields: [{ fieldId: 'f_text', primitive: 'string', control: 'text' }],
  };

  it('refuses unanchored a*b*c on a 2000-code-point subject as unsafe-pattern', () => {
    const subject = `${'a'.repeat(1000)}${'b'.repeat(1000)}`;
    expect(matchRegex(subject, 'a*b*c', '')).toMatchObject({ kind: 'unsafe-pattern' });
  });

  it('refuses ^a*b*c under the multiline flag because ^ matches every line start', () => {
    const subject = `${'a'.repeat(1000)}${'b'.repeat(1000)}`;
    expect(matchRegex(subject, '^a*b*c', 'm')).toMatchObject({ kind: 'unsafe-pattern' });
  });

  it('refuses top-level alternation when any branch is not anchored at start', () => {
    const subject = `${'a'.repeat(1000)}${'b'.repeat(1000)}`;
    expect(matchRegex(subject, '^a*b*c|d', '')).toMatchObject({ kind: 'unsafe-pattern' });
  });

  it('admits an anchored alternation when every top-level branch starts with ^', () => {
    const subject = `${'a'.repeat(1000)}${'b'.repeat(1000)}`;
    expect(matchRegex(subject, '^a*b*c|^d', '')).toEqual({ kind: 'tested', matched: false });
  });

  it('admits a realistic anchored email pattern at the full 4,096-code-point subject cap', () => {
    const validEmail = `${'a'.repeat(2000)}@${'b'.repeat(2091)}.com`;
    expect(validEmail.length).toBe(REGEX_SUBJECT_LIMIT);
    expect(matchRegex(validEmail, EMAIL_PATTERN, '')).toEqual({ kind: 'tested', matched: true });
    expect(matchRegex(validEmail, EMAIL_PATTERN, 'i')).toEqual({ kind: 'tested', matched: true });

    const invalidEmail = `${'a'.repeat(2000)}@${'b'.repeat(2094)}!`;
    expect(invalidEmail.length).toBe(REGEX_SUBJECT_LIMIT);
    expect(matchRegex(invalidEmail, EMAIL_PATTERN, '')).toEqual({
      kind: 'tested',
      matched: false,
    });
  });

  it.each([
    {
      label: 'case-insensitive repeated alternation',
      pattern: '^(?:a|A)+!$',
      flags: 'i',
      subject: 'a'.repeat(30),
    },
    {
      label: 'case-insensitive fixed-quantifier alternation',
      pattern: '^(?:a|A){22}!$',
      flags: 'i',
      subject: 'a'.repeat(22),
    },
    {
      label: 'case-insensitive adjacent quantifiers',
      pattern: '^a+A+!$',
      flags: 'i',
      subject: 'a'.repeat(40),
    },
    {
      label: 'case-insensitive multi-char prefix folding after invariant lead',
      pattern: '^(?:1a|1A)+!$',
      flags: 'i',
      subject: '1a'.repeat(24),
    },
    {
      label: 'Unicode /iu long-s folding alternation',
      pattern: '^(?:s|\\u017f)+!$',
      flags: 'i',
      subject: 's'.repeat(30),
    },
    {
      label: 'Unicode /iu Kelvin sign folding alternation',
      pattern: '^(?:k|\\u212a)+!$',
      flags: 'i',
      subject: 'k'.repeat(30),
    },
    {
      label: 'astral character class followed by repeated astral literal in group',
      pattern: '^([😀]+😀+){6}!$',
      flags: '',
      subject: '😀'.repeat(30),
    },
    {
      label: 'astral character class adjacent to matching astral quantifier',
      pattern: '^[😀]+😀+!$',
      flags: '',
      subject: '😀'.repeat(30),
    },
    {
      label: 'astral character range adjacent to member quantifier',
      pattern: '^[😀-🙏]+😀+!$',
      flags: '',
      subject: '😀'.repeat(30),
    },
    {
      label: 'empty character class prefix hiding nested repetition',
      pattern: '[]|(a+)+!',
      flags: '',
      subject: 'a'.repeat(30),
    },
    {
      label: 'universal character class prefix hiding nested repetition',
      pattern: '[^]|(a+)+!',
      flags: '',
      subject: 'a'.repeat(30),
    },
    {
      label: 'escaped question mark quantified as optional inside fixed repetition',
      pattern: '^(\\??){24}\\?{12}!$',
      flags: '',
      subject: '?'.repeat(24),
    },
    {
      label: 'escaped asterisk quantified as optional inside fixed repetition',
      pattern: '^(\\*?){24}\\*{12}!$',
      flags: '',
      subject: '*'.repeat(24),
    },
    {
      label: 'escaped plus quantified as optional inside fixed repetition',
      pattern: '^(\\+?){24}\\+{12}!$',
      flags: '',
      subject: '+'.repeat(24),
    },
    {
      label: 'escaped closing brace quantified as optional inside fixed repetition',
      pattern: '^(\\}?){24}\\}{12}!$',
      flags: '',
      subject: '}'.repeat(24),
    },
    {
      label: 'Unicode property escape quantified as optional inside fixed repetition',
      pattern: '^(\\p{L}?){24}\\p{L}{12}!$',
      flags: '',
      subject: 'a'.repeat(24),
    },
    {
      label: 'shorthand digit escape overlapping literal prefix in repeated alternation',
      pattern: '^(?:1a|\\da)+$',
      flags: '',
      subject: `${'1a'.repeat(24)}!`,
    },
    {
      label: 'fixed quantifier {2} overlapping literal prefix in repeated alternation',
      pattern: '^(?:a{2}b|aab)+$',
      flags: '',
      subject: `${'aab'.repeat(24)}!`,
    },
    {
      label: 'zero fixed quantifier {0} overlapping literal prefix in repeated alternation',
      pattern: '^(?:a{0}b|b)+$',
      flags: '',
      subject: `${'b'.repeat(24)}!`,
    },
    {
      label: 'nested multi-branch group overlapping outer literal branch in repeated alternation',
      pattern: '^(?:(?:aa|ab)c|aac)+$',
      flags: '',
      subject: `${'aac'.repeat(24)}!`,
    },
    {
      label: 'ES2025 inline modifier group enabling case-insensitive overlap',
      pattern: '^(?i:a|A)+$',
      flags: '',
      subject: `${'a'.repeat(24)}!`,
    },
    {
      label: 'ES2025 inline modifier group inside one branch of repeated alternation',
      pattern: '^(?:a|(?i:A))+$',
      flags: '',
      subject: `${'a'.repeat(24)}!`,
    },
    {
      label: 'shorthand whitespace escape overlapping literal space in repeated alternation',
      pattern: '^(?:\\sa| a)+$',
      flags: '',
      subject: `${' a'.repeat(24)}!`,
    },
    {
      label: 'shorthand non-word escape overlapping literal punctuation in repeated alternation',
      pattern: '^(?:\\Wa|!a)+$',
      flags: '',
      subject: `${'!a'.repeat(24)}!`,
    },
    {
      label: 'backreference overlapping literal branch in repeated alternation',
      pattern: '^(a)(?:\\1b|ab)+$',
      flags: '',
      subject: `a${'ab'.repeat(24)}!`,
    },
  ])('refuses adversarial ReDoS pattern: $label', ({ pattern, flags, subject }) => {
    expect(unsafePattern(pattern, flags)).toBeDefined();
    expect(matchRegex(subject, pattern, flags)).toMatchObject({ kind: 'unsafe-pattern' });
  });

  it('refuses flag-dependent unsafe literal patterns at compile time', () => {
    const compiled = compileExpr('matches(f_text, "^(?:a|A)+!$", "i")', TEXT_DECLARATIONS);
    expect(compiled.ok).toBe(false);
    if (!compiled.ok) {
      expect(compiled.diagnostics[0]?.detail).toMatch(/refuses this pattern/);
    }
    const adjacent = compileExpr('matches(f_text, "^a+A+!$", "i")', TEXT_DECLARATIONS);
    expect(adjacent.ok).toBe(false);
  });

  it('admits valid disjoint repeated alternations, lazy quantifiers, and astral barriers', () => {
    const longDisjoint = 'abcd'.repeat(1024);
    expect(longDisjoint.length).toBe(REGEX_SUBJECT_LIMIT);
    expect(unsafePattern('^(?:ab|cd)+$', '')).toBeUndefined();
    expect(matchRegex(longDisjoint, '^(?:ab|cd)+$', '')).toEqual({
      kind: 'tested',
      matched: true,
    });
    expect(matchRegex(`${'abcd'.repeat(1023)}abce`, '^(?:ab|cd)+$', '')).toEqual({
      kind: 'tested',
      matched: false,
    });

    // Disjoint under case-sensitive matching remains admitted.
    expect(unsafePattern('^(?:a|A){22}!$', '')).toBeUndefined();
    expect(matchRegex(`${'aA'.repeat(11)}!`, '^(?:a|A){22}!$', '')).toEqual({
      kind: 'tested',
      matched: true,
    });

    // Actual lazy quantifiers after a real quantifier token remain admitted.
    expect(unsafePattern('^(?:ab|cd)+?$', '')).toBeUndefined();
    expect(matchRegex('abcd', '^(?:ab|cd)+?$', '')).toEqual({ kind: 'tested', matched: true });

    // Astral character ranges followed by a disjoint barrier remain admitted.
    expect(unsafePattern('^[😀-🙏]+!$', '')).toBeUndefined();
    expect(matchRegex(`${'😀🙏'.repeat(50)}!`, '^[😀-🙏]+!$', '')).toEqual({
      kind: 'tested',
      matched: true,
    });
  });

  it.each([
    {
      label: 'decimal with shorthand digits and optional fractional group',
      pattern: '^-?\\d+(?:\\.[0-9]{1,2})?$',
      valid: '-1234.56',
      invalid: '-1234.567',
    },
    {
      label: 'decimal with digit class and optional fractional group',
      pattern: '^-?[0-9]+(?:\\.[0-9]{1,2})?$',
      valid: '99.5',
      invalid: '99.555',
    },
    {
      label: 'HTTP(S) URL with optional slash-delimited path group',
      pattern: '^https?://[A-Za-z0-9.-]+(?:/[^\\s]*)?$',
      valid: 'https://example.com/a/b/c',
      invalid: 'https://example.com/a b',
    },
    {
      label: 'lowercase slug with optional hyphen-delimited suffix group',
      pattern: '^[a-z]+(?:-[a-z0-9]+)?$',
      valid: 'alpha-beta2',
      invalid: 'alpha--beta2',
    },
    {
      label: 'uppercase code with optional underscore-delimited digits group',
      pattern: '^[A-Z]+(?:_[0-9]+)?$',
      valid: 'CODE_42',
      invalid: 'CODE_AB',
    },
  ])('admits delimited optional-group pattern: $label', ({ pattern, valid, invalid }) => {
    expect(unsafePattern(pattern, '')).toBeUndefined();
    expect(matchRegex(valid, pattern, '')).toEqual({ kind: 'tested', matched: true });
    expect(matchRegex(invalid, pattern, '')).toEqual({ kind: 'tested', matched: false });
    const compiled = compileExpr(`matches(f_text, ${JSON.stringify(pattern)})`, TEXT_DECLARATIONS);
    expect(compiled.ok).toBe(true);
  });

  it.each([
    {
      label: 'empty non-capturing group between adjacent optionals',
      pattern: `^${'a?(?:)'.repeat(30)}a{30}!$`,
      subject: 'a'.repeat(30),
    },
    {
      label: 'single empty non-capturing group between two optionals',
      pattern: '^a?(?:)a?$',
      subject: 'aa',
    },
    {
      label: 'zero-repeat atom {0} between adjacent optionals',
      pattern: '^a?b{0}a?$',
      subject: 'aa',
    },
    {
      label: 'multiple zero-repeat atoms {0} between adjacent optionals',
      pattern: '^a?b{0}c{0}a?$',
      subject: 'aa',
    },
    {
      label: 'zero-repeat group {0} between adjacent optionals',
      pattern: '^a?(?:b){0}a?$',
      subject: 'aa',
    },
    {
      label: 'group wrapping zero-repeat atom between adjacent optionals',
      pattern: '^a?(?:b{0})a?$',
      subject: 'aa',
    },
    {
      label: 'non-word boundary \\B between adjacent optionals',
      pattern: '^a?\\Ba?$',
      subject: 'aa',
    },
    {
      label: 'word boundary \\b between adjacent optionals',
      pattern: '^a?\\ba?$',
      subject: 'aa',
    },
    {
      label: 'multi-digit backreference \\10+ adjacent to overlapping quantifier',
      pattern: '^(a)(a)(a)(a)(a)(a)(a)(a)(a)(a)\\10+a+!$',
      subject: 'a'.repeat(20),
    },
    {
      label: 'multi-digit backreference \\10+ repeated inside group',
      pattern: '^(a)(a)(a)(a)(a)(a)(a)(a)(a)(a)(?:\\10+)+!$',
      subject: 'a'.repeat(20),
    },
    {
      label: 'adjacent multi-digit backreferences \\10+\\10+',
      pattern: '^(a)(a)(a)(a)(a)(a)(a)(a)(a)(a)\\10+\\10+!$',
      subject: 'a'.repeat(20),
    },
  ])(
    'refuses zero-width separator or multi-digit backreference bypass at compile time: $label',
    ({ pattern, subject }) => {
      expect(unsafePattern(pattern, '')).toBeDefined();
      expect(matchRegex(subject, pattern, '')).toMatchObject({ kind: 'unsafe-pattern' });
      const compiled = compileExpr(
        `matches(f_text, ${JSON.stringify(pattern)})`,
        TEXT_DECLARATIONS,
      );
      expect(compiled.ok).toBe(false);
    },
  );

  it('still separates variable quantifiers across real atoms, disjoint classes, and start/end anchors', () => {
    expect(unsafePattern('^a?cb{0}a?$', '')).toBeUndefined();
    expect(unsafePattern('^a?b{0}[0-9]+$', '')).toBeUndefined();
    expect(unsafePattern('^a?$|^a?$', '')).toBeUndefined();
  });

  it('admits delimited optional-group barriers at the full 4,096-code-point cap while refusing mid-branch optional groups', () => {
    const urlPattern = '^https?://[A-Za-z0-9.-]+(?:/[^\\s]*)?$';
    const validUrl = `https://${'a'.repeat(2000)}/${'b'.repeat(2087)}`;
    const validUrlNoPath = `https://${'a'.repeat(4088)}`;
    const invalidUrl = `https://${'a'.repeat(2000)}/${'b'.repeat(2086)} `;
    expect(validUrl.length).toBe(REGEX_SUBJECT_LIMIT);
    expect(validUrlNoPath.length).toBe(REGEX_SUBJECT_LIMIT);
    expect(invalidUrl.length).toBe(REGEX_SUBJECT_LIMIT);
    expect(matchRegex(validUrl, urlPattern, '')).toEqual({ kind: 'tested', matched: true });
    expect(matchRegex(validUrl, urlPattern, 'i')).toEqual({ kind: 'tested', matched: true });
    expect(matchRegex(validUrlNoPath, urlPattern, '')).toEqual({ kind: 'tested', matched: true });
    expect(matchRegex(invalidUrl, urlPattern, '')).toEqual({ kind: 'tested', matched: false });

    const slugPattern = '^[a-z]+(?:-[a-z0-9]+)?$';
    const validSlug = `${'a'.repeat(2047)}-${'b'.repeat(2048)}`;
    const invalidSlug = `${'a'.repeat(2047)}--${'b'.repeat(2047)}`;
    expect(validSlug.length).toBe(REGEX_SUBJECT_LIMIT);
    expect(invalidSlug.length).toBe(REGEX_SUBJECT_LIMIT);
    expect(matchRegex(validSlug, slugPattern, '')).toEqual({ kind: 'tested', matched: true });
    expect(matchRegex(invalidSlug, slugPattern, '')).toEqual({ kind: 'tested', matched: false });

    const codePattern = '^[A-Z]+(?:_[0-9]+)?$';
    const validCode = `${'A'.repeat(2047)}_${'9'.repeat(2048)}`;
    const invalidCode = `${'A'.repeat(2047)}_${'9'.repeat(2047)}!`;
    expect(validCode.length).toBe(REGEX_SUBJECT_LIMIT);
    expect(invalidCode.length).toBe(REGEX_SUBJECT_LIMIT);
    expect(matchRegex(validCode, codePattern, '')).toEqual({ kind: 'tested', matched: true });
    expect(matchRegex(invalidCode, codePattern, '')).toEqual({ kind: 'tested', matched: false });

    // An optional group followed by another consuming quantifier is NOT a disjoint barrier.
    const longLower = 'a'.repeat(REGEX_SUBJECT_LIMIT);
    expect(matchRegex(longLower, '[a-z]+(?:-x)?[a-z]+', '')).toMatchObject({
      kind: 'unsafe-pattern',
    });
    expect(matchRegex(longLower, '^[a-z]+(?:-x)?[a-z]+$', '')).toMatchObject({
      kind: 'unsafe-pattern',
    });
    // An optional group at the end of a nested group (not the end of the whole pattern) is not a barrier.
    expect(
      matchRegex(
        `${'a'.repeat(REGEX_SUBJECT_LIMIT - 1)}!`,
        '^(?:a+(?:-x)?)(?:a+(?:-x)?)(?:a+(?:-x)?)!$',
        '',
      ),
    ).toMatchObject({ kind: 'unsafe-pattern' });
  });
});
