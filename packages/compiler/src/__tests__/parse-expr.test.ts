import { describe, expect, it } from 'vitest';
import { parseExpr } from '@azx-pbc/axiom-compiler';

/**
 * `parseExpr` is the non-throwing parse of one expression: a visual authoring surface reads
 * drafts the author is still typing and needs the closed AST, or the language's own
 * diagnostic, as a value it can render. It runs the compiler's parser and deliberately
 * skips static typing, so it never rejects a string `compileExpr` would accept; a type
 * error the compiler reports may still parse here.
 */

describe('parseExpr', () => {
  it.each([
    '1',
    'f_total + 1',
    'not (f_flag and f_other)',
    'if(f_flag, decimal "1.5", decimal "2.5")',
    'sum(x in f_items: x.f_line_total)',
    'is_unique(f_items)',
    'is_unique(f_items, f_code)',
    'money { "minor": "1050", "currency": "AUD", "scale": 2 }',
    'f_note ?? "none"',
  ])('parses %s', (source) => {
    const parsed = parseExpr(source);
    expect(parsed.ok, parsed.ok ? '' : JSON.stringify(parsed.diagnostics)).toBe(true);
  });

  it('returns the closed AST node, so the caller can walk it', () => {
    const parsed = parseExpr('f_total + 1');
    if (!parsed.ok) throw new Error('the expression was refused');
    expect(parsed.node).toEqual(expect.objectContaining({ kind: 'call', op: '+' }));
  });

  it('parses a draft whose names are not declared, so impact analysis can read it', () => {
    // Parsing is not typing: an identifier that resolves to nothing yet is the authoring
    // surface's business, not the parser's.
    const parsed = parseExpr('f_misspelt > some_field + 1');
    expect(parsed.ok).toBe(true);
  });

  it.each([
    ['f_total +', 'EXPR_PARSE_ERROR'],
    ['1 + * 2', 'EXPR_PARSE_ERROR'],
    ['x in ys in zs', 'EXPR_PARSE_ERROR'],
    ['len(', 'EXPR_PARSE_ERROR'],
    ['f_items[0]', 'EXPR_PARSE_ERROR'],
    ['decimal "1.50"', 'EXPR_PARSE_ERROR'],
    ['', 'EXPR_PARSE_ERROR'],
  ])('returns a structured refusal for %j rather than raising', (source, code) => {
    const parsed = parseExpr(source);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.diagnostics).toHaveLength(1);
    expect(parsed.diagnostics[0]?.code).toBe(code);
  });

  it('reports where the refusal happened, so an editor can place a caret', () => {
    const parsed = parseExpr('1 + * 2');
    if (parsed.ok) throw new Error('the expression was accepted');
    expect(parsed.diagnostics[0]?.offset).toBe(4);
  });

  it('points an unsupported escape at its backslash, not the opening quote', () => {
    const parsed = parseExpr('"ab\\q"');
    if (parsed.ok) throw new Error('the expression was accepted');
    expect(parsed.diagnostics[0]?.offset).toBe(3);
  });

  it.each([
    ['# a note', 0],
    ['1 # a note', 2],
    ['1 /* a note */ + 2', 2],
    ['/* a note */ 1', 0],
    ['1 /* unterminated', 2],
  ])('refuses the comment in %j at offset %i', (source, offset) => {
    const parsed = parseExpr(source);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    const [diagnostic] = parsed.diagnostics;
    expect(diagnostic?.code).toBe('EXPR_PARSE_ERROR');
    expect(diagnostic?.offset).toBe(offset);
    expect(diagnostic?.detail).toContain('not part of an expression');
    expect(diagnostic?.detail).toContain('descriptionKey');
    expect(diagnostic?.detail).toContain('message in the catalogue');
    expect(diagnostic?.detail).toContain('YAML authoring file');
  });

  it('keeps `//` as floor division, never a comment', () => {
    const parsed = parseExpr('7 // 2');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.node).toMatchObject({ kind: 'call', op: '//' });
  });

  it('parses a ternary conditional inside an aggregate argument without misreading `:` as a comprehension', () => {
    const parsed = parseExpr('all(x in f_items ? true : false)');
    expect(parsed.ok, parsed.ok ? '' : parsed.diagnostics[0]?.detail).toBe(true);
    if (parsed.ok) {
      expect(parsed.node).toMatchObject({ kind: 'call', op: 'all', args: [{ kind: 'if' }] });
    }
  });

  it('refuses a member read on a numeric literal with an accurate diagnostic', () => {
    const parsed = parseExpr('1.length');
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.diagnostics[0]?.code).toBe('EXPR_PARSE_ERROR');
    expect(parsed.diagnostics[0]?.offset).toBe(1);
    expect(parsed.diagnostics[0]?.detail).toContain('numeric literal has no member or method');
  });
});
