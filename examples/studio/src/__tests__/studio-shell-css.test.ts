import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The shell's stylesheet as a contract.
 *
 * The browser spec measures pixels; this case reads the sheet those pixels come from and pins the
 * three rules that are easy to regress and hard to see in a screenshot: one type scale, no
 * absolutely positioned editor column, and a visible focus ring on every control the canvas and
 * the palette own.
 */
const CSS = readFileSync(new URL('../studio.css', import.meta.url), 'utf8');
/** The shared colour contract the shell reads its colours from. */
const CONTRACT_CSS = readFileSync(
  new URL('../../../../packages/web/src/theme/tokens.css', import.meta.url),
  'utf8',
);

/** The declaration block that follows the first rule whose selector list contains `selector`. */
function blockFor(selector: string): string | undefined {
  const index = CSS.indexOf(selector);
  if (index < 0) return undefined;
  const open = CSS.indexOf('{', index);
  if (open < 0) return undefined;
  let depth = 0;
  for (let at = open; at < CSS.length; at += 1) {
    const char = CSS[at];
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return CSS.slice(open + 1, at);
    }
  }
  return undefined;
}

describe('the shell stylesheet', () => {
  it('states type through the scale, never as a literal size', () => {
    const literals = [...CSS.matchAll(/font-size:\s*([^;]+);/gu)]
      .map((match) => match[1]?.trim() ?? '')
      .filter((value) => !value.startsWith('var(') && value !== 'inherit');
    expect(literals).toEqual([]);
  });

  it('does not position a column of the editor absolutely', () => {
    for (const selector of [
      '.studio-questions',
      '.studio-tray',
      '.studio-canvas',
      '.studio-rail',
    ]) {
      const block = blockFor(selector);
      expect(block, `${selector} has a rule`).toBeDefined();
      expect(block).not.toMatch(/position:\s*absolute/u);
    }
  });

  it('gives the canvas and palette controls a visible focus ring', () => {
    // A generic ring covers the kit's buttons (the palette tiles are kit buttons); the row
    // controls state their own because their height is the row's full 40px.
    expect(CSS).toMatch(/:focus-visible\s*\{/u);
    for (const selector of [
      '.studio-row__label',
      '.studio-row__caret',
      '.ax-switch__input[type="checkbox"]',
      '.ax-settings__summary',
    ]) {
      expect(CSS, `${selector} has a focus-visible rule`).toMatch(
        new RegExp(`${selector.replace(/[[\].]/gu, '\\$&')}[^{]*:focus-visible`, 'u'),
      );
    }
  });

  it('wraps the rail identity line instead of clipping it', () => {
    // At 200 percent the identity line has less room than its name needs. It takes every line
    // the name requires rather than hiding the row the author just selected behind an ellipsis
    // or a vertical clamp.
    const title = blockFor('.studio-rail__title');
    expect(title).toBeDefined();
    expect(title).not.toMatch(/white-space:\s*nowrap/u);
    expect(title).not.toMatch(/text-overflow:\s*ellipsis/u);
    expect(title).not.toMatch(/overflow:\s*hidden/u);
    expect(title).not.toMatch(/max-block-size/u);
    expect(title).not.toMatch(/-webkit-line-clamp/u);
    expect(title).toMatch(/overflow-wrap:\s*anywhere/u);
  });

  it('falls back to one column for a write row in a narrow rail', () => {
    // The three-column row is the wide rail's shape; a narrow one gives each control a row of
    // its own so the kind, the answer and the remove control keep their words.
    const container = CSS.slice(CSS.indexOf('@container (max-width: 640px)'));
    expect(container).not.toBe('');
    expect(container).toMatch(
      /\.studio-suggestion__row\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/su,
    );
  });

  it('draws every canvas row at forty pixels', () => {
    const row = blockFor('.studio-row ');
    expect(row).toBeDefined();
    expect(row).toMatch(/height:\s*40px/u);
    expect(row).toMatch(/min-height:\s*40px/u);
    expect(row).toMatch(/max-height:\s*40px/u);
  });

  it('keeps token-driven focus rings on form controls, never outline none alone', () => {
    // The focus rule for native controls states the ring again at its own specificity: a border
    // shift alone is not a focus indicator on a projector. The width and the offset come from the
    // theme contract, so a host that widens its ring widens this sheet's ring too.
    const control = blockFor('input:focus-visible');
    expect(control, 'input:focus-visible has a rule').toBeDefined();
    expect(control).not.toMatch(/outline:\s*none/u);
    expect(control).toMatch(
      /outline:\s*var\(--ax-focus-ring-width\)\s+solid\s+var\(--ax-focus-ring\)/u,
    );
    expect(control).toMatch(/outline-offset:\s*var\(--ax-focus-ring-offset\)/u);
    const code = blockFor('.ax-code-input:focus-visible');
    expect(code, '.ax-code-input:focus-visible has a rule').toBeDefined();
    expect(code).toMatch(
      /outline:\s*var\(--ax-focus-ring-width\)\s+solid\s+var\(--ax-focus-ring\)/u,
    );
    for (const selector of [
      '.studio-row__label:focus-visible',
      '.studio-row__caret:focus-visible',
    ]) {
      const rowControl = blockFor(selector);
      expect(rowControl, `${selector} has a rule`).toBeDefined();
      expect(rowControl).toMatch(/outline:\s*var\(--ui-focus\)/u);
      expect(rowControl).toMatch(/outline-offset:\s*calc\(var\(--ui-focus-offset\) \* -1\)/u);
    }
  });

  it('gives the scheme select the same rest border as the other selects', () => {
    const scheme = blockFor('.ax-settings__scheme');
    expect(scheme).toMatch(/border:\s*1px solid var\(--ax-border\);/u);
  });

  it('marks a failing checklist row by shape as well as hue', () => {
    // Pass and fail rows share the same text shape, so the row itself carries a positional cue
    // a washed-out projector still shows.
    const fail = blockFor('.ax-checklist__row[data-state="fail"]');
    expect(fail, 'failing rows have a rule').toBeDefined();
    expect(fail).toMatch(/border-left:\s*3px solid/u);
    const pass = blockFor('.ax-checklist__row[data-state="pass"]');
    expect(pass, 'passing rows have a rule').toBeDefined();
    expect(pass).toMatch(/border-left:/u);
  });

  it('resolves every --ax-* token reference to a declared token', () => {
    // The shell states its own scale and reads the shared colour contract, so a reference either
    // names a token this sheet declares or one the contract `@azx-pbc/axiom-web` ships (which the
    // Studio imports through the builder's stylesheet). Reading both is what keeps the check
    // meaningful now that the shell no longer shadows the colours.
    const declared = new Set<string>([
      // Provided by `@azx-pbc/axiom-form-builder/styles.css` (inlined from `@azx-pbc/axiom-web`).
      '--ax-text-label',
      '--ax-leading-body',
    ]);
    for (const match of CSS.matchAll(/(--ax-[a-z0-9-]+)\s*:/gu)) {
      if (match[1] !== undefined) declared.add(match[1]);
    }
    for (const match of CONTRACT_CSS.matchAll(/(--ax-[a-z0-9-]+)\s*:/gu)) {
      if (match[1] !== undefined) declared.add(match[1]);
    }
    const referenced = new Set<string>();
    for (const match of CSS.matchAll(/var\(\s*(--ax-[a-z0-9-]+)/gu)) {
      if (match[1] !== undefined) referenced.add(match[1]);
    }
    const undefinedTokens = [...referenced].filter((token) => !declared.has(token));
    expect(undefinedTokens).toEqual([]);

    const hover = blockFor('.studio-records__actions button:hover');
    expect(hover, '.studio-records__actions button:hover has a rule').toBeDefined();
    expect(hover).not.toContain('--ax-sunken');
    expect(hover).toMatch(/background:\s*var\(--ax-surface-2\)/u);
  });
});
