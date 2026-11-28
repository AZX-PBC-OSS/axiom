import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Forced colours are a real mode, not an accident of the palette.
 *
 * The platform palette replaces the tokens under `forced-colors: active`, decorative layers
 * are dropped, and an invalid field gains an underline beside its Mark ink so the state is
 * never colour alone. This reads the sheet as text because jsdom never evaluates it.
 */

const BASE = readFileSync(path.resolve(process.cwd(), 'packages/web/src/theme/base.css'), 'utf8');
const SHIPPED = readFileSync(path.resolve(process.cwd(), 'packages/web/dist/styles.css'), 'utf8');

function mediaBlock(sheet: string, query: string): string {
  const start = sheet.indexOf(query);
  if (start === -1) throw new Error(`stylesheet declares no ${query} block`);
  let depth = 0;
  for (let index = start; index < sheet.length; index += 1) {
    const char = sheet[index];
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return sheet.slice(start, index + 1);
    }
  }
  throw new Error(`the ${query} block never closes`);
}

function forcedBlock(): string {
  return mediaBlock(BASE, '@media (forced-colors: active)');
}

/** The declarations of one exact selector in the forced-colour block. */
function forcedRule(selector: string): string {
  const block = forcedBlock();
  const start = block.indexOf(`${selector} {`);
  if (start === -1) throw new Error(`forced colours do not name ${selector}`);
  const open = block.indexOf('{', start);
  const close = block.indexOf('}', open);
  return block.slice(open + 1, close);
}

describe('the forced-colors block', () => {
  it('exists and drops decoration through forced-color-adjust', () => {
    const block = forcedBlock();
    expect(block).toContain('forced-color-adjust');
  });

  it('keeps choice-option focus and selection visible in system colours', () => {
    // Arrow movement focuses an option whose roving tabindex is -1, so the generic tabbable
    // selector does not cover it. Selection likewise belongs to this list, not only schedules.
    expect(forcedRule('.ax-form .ax-option:focus-visible')).toContain(
      'outline: 3px solid Highlight',
    );
    expect(forcedRule('.ax-form .ax-option[aria-selected="true"]')).toContain(
      'border-color: Highlight',
    );
  });

  it('covers focus, invalid, disabled, selected and current-step states in system colours', () => {
    const block = forcedBlock();
    // Focus takes the Highlight outline.
    expect(block).toContain(':focus-visible');
    expect(block).toContain('Highlight');
    // Invalid pairs Mark ink with an underline, so the state is never colour alone.
    expect(block).toContain('[data-invalid]');
    expect(block).toContain('Mark');
    expect(block).toContain('text-decoration');
    // Failures and blocked counts read in Mark ink.
    expect(block).toContain('.ax-error');
    // Disabled controls fall back to GrayText.
    expect(block).toContain('GrayText');
    expect(block).toContain(':disabled');
    // Checked marks and the current step fill with Highlight.
    expect(block).toContain(':checked');
    expect(block).toContain('aria-current');
    // The chosen slot and the active descendant outline in Highlight.
    expect(block).toContain('[data-selected]');
  });
});

describe('the prefers-reduced-motion block', () => {
  it('suppresses animations, transitions and smooth scrolling across the form in the shipped stylesheet', () => {
    const block = mediaBlock(SHIPPED, '@media (prefers-reduced-motion: reduce)');
    const open = block.indexOf('{');
    const ruleOpen = block.indexOf('{', open + 1);
    const ruleClose = block.indexOf('}', ruleOpen + 1);
    expect(ruleOpen).toBeGreaterThan(open);
    expect(ruleClose).toBeGreaterThan(ruleOpen);

    const selectors = block
      .slice(open + 1, ruleOpen)
      .split(',')
      .map((entry) => entry.trim());
    expect(selectors).toEqual(['.ax-form *', '.ax-form *::before', '.ax-form *::after']);

    const declarations = block.slice(ruleOpen + 1, ruleClose);
    expect(declarations).toContain('animation-duration: 0.01ms !important');
    expect(declarations).toContain('animation-iteration-count: 1 !important');
    expect(declarations).toContain('transition-duration: 0.01ms !important');
    expect(declarations).toContain('scroll-behavior: auto !important');
  });
});
