import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The type scale is tokens, and the roles are visibly distinct.
 *
 * jsdom does not evaluate the stylesheet, so this reads the two files the adapter ships. A label
 * that is the same size and weight as the value it names reads as another value; the token pair
 * is what keeps them apart, and an adopter changes one table rather than every rule.
 */

const ROOT = process.cwd();
const TOKENS = readFileSync(path.resolve(ROOT, 'packages/web/src/theme/tokens.css'), 'utf8');
const BASE = readFileSync(path.resolve(ROOT, 'packages/web/src/theme/base.css'), 'utf8');

function token(name: string): string {
  const match = new RegExp(`--${name}\\s*:\\s*([^;]+);`).exec(TOKENS);
  if (match === null) throw new Error(`tokens.css does not declare --${name}`);
  return (match[1] ?? '').trim();
}

function rule(selector: string): string {
  const match = new RegExp(`${selector.replaceAll('.', '\\.')}\\s*\\{([^}]*)\\}`).exec(BASE);
  if (match === null) throw new Error(`base.css does not declare ${selector}`);
  return match[1] ?? '';
}

describe('the form type scale', () => {
  it('states every role as a token', () => {
    expect(token('ax-text-label')).toBe('11px');
    expect(token('ax-text-hint')).toBe('12px');
    expect(token('ax-text-error')).toBe('12px');
    expect(token('ax-text-body')).toBe('13px');
    expect(token('ax-text-control')).toBe('16px');
    expect(token('ax-text-question')).toBe('16px');
    expect(token('ax-text-group')).toBe('13px');
    expect(token('ax-text-section')).toBe('15px');
    expect(token('ax-text-page')).toBe('24px');
    expect(token('ax-leading-body')).toBe('1.45');
    expect(token('ax-letter-label')).toBe('0.06em');
    expect(token('ax-weight-regular')).toBe('400');
    expect(token('ax-weight-medium')).toBe('600');
    expect(token('ax-weight-semibold')).toBe('600');
  });

  it('keeps a label visually distinct from the value it names', () => {
    expect(rule('.ax-label')).toContain('font-size: var(--ax-text-label)');
    expect(rule('.ax-label')).toContain('font-weight: var(--ax-weight-semibold)');
    expect(rule('.ax-label')).toContain('letter-spacing: var(--ax-letter-label)');
    expect(rule('.ax-label')).toContain('text-transform: uppercase');
    expect(rule('.ax-control')).toContain('font-size: var(--ax-text-control)');
    expect(rule('.ax-control')).toContain('font-weight: var(--ax-weight-regular)');
    // Both the size and the weight differ, so neither alone carries the distinction.
    expect(token('ax-text-label')).not.toBe(token('ax-text-control'));
    expect(token('ax-weight-medium')).not.toBe(token('ax-weight-regular'));
  });

  it('sets the hint and the inline failure at their own sizes and weights', () => {
    expect(rule('.ax-hint')).toContain('font-size: var(--ax-text-hint)');
    expect(rule('.ax-hint')).toContain('font-weight: var(--ax-weight-regular)');
    expect(rule('.ax-hint')).toContain('margin: var(--ax-space-1) 0 0');
    expect(rule('.ax-error')).toContain('font-size: var(--ax-text-error)');
    expect(rule('.ax-error')).toContain('font-weight: var(--ax-weight-medium)');
    expect(rule('.ax-error')).toContain('margin: var(--ax-space-1) 0 0');
  });

  it('uses the body size and leading on the form', () => {
    expect(rule('.ax-form')).toContain('font-size: var(--ax-text-body)');
    expect(rule('.ax-form')).toContain('line-height: var(--ax-leading-body)');
  });

  it('sets numbers, money and dates in tabular figures', () => {
    const figures = /font-variant-numeric:\s*tabular-nums/;
    expect(BASE).toMatch(figures);
    const tabular = /\.ax-control--money,\s*\n\s*\.ax-control--percentage,/u.exec(BASE);
    expect(tabular).not.toBeNull();
  });
});
