import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';

/**
 * A refusal or warning keeps its locus when the value pass inlines a definition.
 *
 * `Checker.offsetOf` reads a WeakMap keyed by node identity, and the map is the parser's.
 * `inlineExpression` rebuilds every ancestor of a substituted path, so unless the substitution
 * carries the replaced node's offset, the node the checker refuses (or the lint reports) is
 * absent from the map and its offset falls back to 0. The emitted tree is typed for exactly this
 * reason; the analysis tree's offsets are recorded by `inlineExpression` for the lint pass.
 */

const MESSAGES = { m: { en: 'A message.' } } as const;

function document(rules: readonly unknown[]): string {
  return JSON.stringify({
    schemaId: 'inline_offset_schema',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      { fieldId: 'f_s', primitive: 'string', control: 'text' },
      { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
    ],
    messages: MESSAGES,
    rules,
  });
}

const EXPORT = 'if(f_flag, f_note > 5, false)';

const check = {
  ruleId: 'r_check',
  kind: 'validate',
  scope: 'field',
  fieldId: 'f_flag',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'm',
  expr: EXPORT,
} as const;

const pureWriter = {
  ruleId: 'r_note',
  kind: 'compute',
  scope: 'field',
  fieldId: 'f_note',
  evaluateOn: 'client',
  expr: '"abc"',
} as const;

function refusalOffset(rules: readonly unknown[]): number | undefined {
  const result = compile(document(rules));
  if (result.ok) throw new Error('expected a refusal');
  const diagnostic = result.diagnostics.find((entry) => entry.code === 'TYPE_MISMATCH');
  return diagnostic?.offset;
}

describe('a refusal keeps its locus under substitution', () => {
  it('points inside the comparison when nothing is inlined', () => {
    const offset = refusalOffset([check]);
    expect(offset).toBeGreaterThan(EXPORT.indexOf('f_note'));
    expect(offset).toBeLessThanOrEqual(EXPORT.indexOf('5'));
  });

  it('points inside the comparison when a pure definition is available to inline', () => {
    const offset = refusalOffset([pureWriter, check]);
    expect(offset).toBeGreaterThan(EXPORT.indexOf('f_note'));
    expect(offset).toBeLessThanOrEqual(EXPORT.indexOf('5'));
  });
});

/**
 * The same collapse reaches `precedenceRepair`, which uses the offset as an identity proxy: it
 * appends the parenthesise-the-fallback sentence only when the failing operand is the `or`'s
 * first, and decides that by comparing two offsets. With both readings at 0 the guard passes
 * for any operand, so the refusal names a repair that does not fix it.
 */
const PRECEDENCE = 'f_s ?? f_flag or f_count';

const precedenceCheck = {
  ruleId: 'r_precedence',
  kind: 'validate',
  scope: 'field',
  fieldId: 'f_s',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'm',
  expr: PRECEDENCE,
} as const;

const flagWriter = {
  ruleId: 'r_flag',
  kind: 'compute',
  scope: 'field',
  fieldId: 'f_flag',
  evaluateOn: 'client',
  expr: 'true',
} as const;

const countWriter = {
  ruleId: 'r_count',
  kind: 'compute',
  scope: 'field',
  fieldId: 'f_count',
  evaluateOn: 'client',
  expr: '1',
} as const;

function refusalDetail(rules: readonly unknown[]): string | undefined {
  const result = compile(document(rules));
  if (result.ok) throw new Error('expected a refusal');
  return result.diagnostics.find((entry) => entry.code === 'TYPE_MISMATCH')?.detail;
}

describe('the precedence repair stays where the failure is', () => {
  it('offers no parenthesise-the-fallback repair when nothing is inlined', () => {
    expect(refusalDetail([precedenceCheck])).not.toContain('parenthesise the fallback');
  });

  it('offers no parenthesise-the-fallback repair when the operands are inlined', () => {
    const detail = refusalDetail([flagWriter, countWriter, precedenceCheck]);
    expect(detail).toContain('requires boolean operands');
    expect(detail).not.toContain('parenthesise the fallback');
  });
});

/**
 * The lint pass reads the substituted tree, so its findings need the same locus as a refusal's.
 * A warning whose offset is `0` underlines the start of the slot for every computed field read.
 */
const LINT_EXPORT = 'f_flag and f_note == "xyz"';

const lintCheck = {
  ruleId: 'r_lint',
  kind: 'validate',
  scope: 'field',
  fieldId: 'f_flag',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'm',
  expr: LINT_EXPORT,
} as const;

describe('a lint finding keeps its locus under substitution', () => {
  it('points at the comparison when a pure definition is available to inline', () => {
    const result = compile(document([pureWriter, lintCheck]));
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    const warning = result.warnings.find((entry) => entry.code === 'CONSTANT_COMPARISON');
    expect(warning).toBeDefined();
    expect(warning?.offsetSource).toBe('expression');
    expect(warning?.offset).toBeGreaterThanOrEqual(LINT_EXPORT.indexOf('f_note'));
    expect(warning?.offset).toBeLessThanOrEqual(LINT_EXPORT.indexOf('"xyz"'));
  });
});
