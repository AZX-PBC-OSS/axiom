import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The authoring stylesheet's contract with the token system.
 *
 * `rules.css` paints the rule builder, the reference picker, both editors, the list and the
 * message editor. Its component colours and radii are `var(--ax-*)` references the token contract
 * declares, so a host that restates a token restates the authoring panels with it; forced-colours
 * rules use the platform's system colours instead. The checks read the sheet as text, because what
 * it declares is what it ships, and a browser computing one selector's style would only answer for
 * that selector.
 */

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../..');
const RULES_PATH = 'packages/form-builder/src/styles/rules.css';
const TOKENS_PATH = 'packages/web/src/theme/tokens.css';

const RULES = readFileSync(path.join(REPO_ROOT, RULES_PATH), 'utf8');
const TOKENS = readFileSync(path.join(REPO_ROOT, TOKENS_PATH), 'utf8');

/** A whole stylesheet with its comments removed, then its rules in source order. */
interface CssRule {
  readonly selector: string;
  readonly body: string;
}

function rulesOf(css: string): readonly CssRule[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//gu, '');
  const found: CssRule[] = [];
  let cursor = 0;
  while (cursor < source.length) {
    const open = source.indexOf('{', cursor);
    if (open === -1) break;
    const selector = source.slice(cursor, open).trim();
    let depth = 1;
    let index = open + 1;
    while (index < source.length && depth > 0) {
      if (source[index] === '{') depth += 1;
      else if (source[index] === '}') depth -= 1;
      index += 1;
    }
    found.push({ selector, body: source.slice(open + 1, index - 1) });
    cursor = index;
  }
  return found;
}

/** The body of one top-level media block, without its outer braces. */
function mediaBodyOf(css: string, query: string): string | undefined {
  const start = css.indexOf(query);
  if (start === -1) return undefined;
  const open = css.indexOf('{', start);
  if (open === -1) throw new Error(`${query} has no opening brace`);
  let depth = 1;
  for (let index = open + 1; index < css.length; index += 1) {
    if (css[index] === '{') depth += 1;
    if (css[index] === '}') depth -= 1;
    if (depth === 0) return css.slice(open + 1, index);
  }
  throw new Error(`${query} never closes`);
}

/** Every declaration of one property, with the selector that states it. */
function declarationsOf(
  css: string,
  property: string,
): readonly { readonly selector: string; readonly value: string }[] {
  const found: { selector: string; value: string }[] = [];
  for (const rule of rulesOf(css)) {
    for (const declaration of rule.body.split(';')) {
      const colon = declaration.indexOf(':');
      if (colon === -1) continue;
      if (declaration.slice(0, colon).trim() !== property) continue;
      found.push({ selector: rule.selector, value: declaration.slice(colon + 1).trim() });
    }
  }
  return found;
}

/** A rule's one value for a property, exactly as written. */
function valueOf(rule: CssRule, property: string): string | undefined {
  const [first] = declarationsOf(`.probe { ${rule.body} }`, property);
  return first?.value;
}

const RULE_LIST = rulesOf(RULES);
const FORCED_COLOURS = mediaBodyOf(RULES, '@media (forced-colors: active)');

/** The custom properties the token contract declares. */
const DECLARED_TOKENS: ReadonlySet<string> = new Set(
  [...rulesOf(TOKENS).flatMap((rule) => [...rule.body.matchAll(/(--ax-[a-z0-9-]+)\s*:/gu)])].map(
    (match) => match[1] ?? '',
  ),
);

/** The tokens this sheet reads. */
const USED_TOKENS: ReadonlySet<string> = new Set(
  [...RULES.matchAll(/var\(\s*(--ax-[a-z0-9-]+)/gu)].map((match) => match[1] ?? ''),
);

/** The radius scale and every corner property that can name a length. */
const RADIUS_TOKENS: ReadonlySet<string> = new Set(
  [...DECLARED_TOKENS].filter((name) => name.startsWith('--ax-radius-')),
);
const CORNER_PROPERTIES = [
  'border-radius',
  'border-top-left-radius',
  'border-top-right-radius',
  'border-bottom-left-radius',
  'border-bottom-right-radius',
  'border-start-start-radius',
  'border-start-end-radius',
  'border-end-start-radius',
  'border-end-end-radius',
] as const;

/** The template every multi-control row uses so it collapses on its container, not its window. */
const CONTAINER_GRID = 'repeat(auto-fit, minmax(min(100%, 15rem), 1fr))';

describe('the form-builder stylesheet token contract', () => {
  it('reads tokens rather than naming colours of its own', () => {
    const hexes = [...RULES.matchAll(/#[0-9a-f]{3,8}\b/giu)].map((match) => match[0]);
    expect(hexes, `${RULES_PATH} hardcodes a colour`).toEqual([]);
    const functions = [...RULES.matchAll(/\b(?:rgba?|hsla?)\(/gu)].map((match) => match[0]);
    expect(functions, `${RULES_PATH} hardcodes a colour function`).toEqual([]);
    expect(USED_TOKENS.size, `${RULES_PATH} reads no token at all`).toBeGreaterThan(0);
  });

  it('resolves every token it reads against the token contract', () => {
    const undeclared = [...USED_TOKENS].filter((name) => !DECLARED_TOKENS.has(name)).sort();
    expect(undeclared, `undeclared in ${TOKENS_PATH}`).toEqual([]);
  });

  it('rounds every corner through the radius scale', () => {
    const corners = CORNER_PROPERTIES.flatMap((property) =>
      declarationsOf(RULES, property).map(({ selector, value }) => ({ selector, property, value })),
    );
    expect(corners.length, `${RULES_PATH} rounds nothing`).toBeGreaterThan(0);
    for (const { selector, property, value } of corners) {
      for (const part of value.split(/\s+/u)) {
        if (part === '') continue;
        const reference = /^var\(\s*(--ax-radius-[a-z0-9-]+)\s*\)$/u.exec(part);
        if (reference !== null) {
          const name = reference[1] ?? '';
          expect(RADIUS_TOKENS.has(name), `${selector} ${property} names undeclared ${name}`).toBe(
            true,
          );
          continue;
        }
        expect(
          /^0(?:px|rem|em)?$/u.test(part),
          `${selector} ${property}: ${value} is a hand-written corner`,
        ).toBe(true);
      }
    }
  });

  it('paints the required marker from the label with the danger token', () => {
    const marker = RULE_LIST.find(
      (rule) =>
        /\.axb-field--required\b/u.test(rule.selector) &&
        /\.axb-field__label::after\b/u.test(rule.selector),
    );
    expect(marker, 'no ::after rule paints the required marker').toBeDefined();
    if (marker === undefined) return;
    expect(valueOf(marker, 'content')).toBe('" *"');
    expect(valueOf(marker, 'color')).toBe('var(--ax-danger)');
  });

  it('aligns labels, hints, and errors with the shared type and state tokens', () => {
    const label = RULE_LIST.find((rule) =>
      rule.selector
        .split(',')
        .map((selector) => selector.trim())
        .includes('.axb-field__label'),
    );
    expect(label, 'no field label grammar').toBeDefined();
    if (label !== undefined) {
      expect(valueOf(label, 'color')).toBe('var(--ax-fg)');
      expect(valueOf(label, 'font-size')).toBe('var(--ax-text-label)');
      expect(valueOf(label, 'font-weight')).toBe('var(--ax-weight-semibold)');
      expect(valueOf(label, 'letter-spacing')).toBe('var(--ax-letter-label)');
      expect(valueOf(label, 'line-height')).toBe('var(--ax-leading-tight)');
      expect(valueOf(label, 'text-transform')).toBe('uppercase');
    }

    const hint = RULE_LIST.find((rule) => rule.selector === '.axb-hint');
    expect(hint, 'no hint grammar').toBeDefined();
    if (hint !== undefined) {
      expect(valueOf(hint, 'margin')).toBe('0');
      expect(valueOf(hint, 'color')).toBe('var(--ax-fg-muted)');
      expect(valueOf(hint, 'font-size')).toBe('var(--ax-text-hint)');
      expect(valueOf(hint, 'line-height')).toBe('var(--ax-leading-body)');
    }

    const error = RULE_LIST.find((rule) => rule.selector === '.axb-field__error');
    expect(error, 'no inline error grammar').toBeDefined();
    if (error !== undefined) {
      expect(valueOf(error, 'margin')).toBe('0');
      expect(valueOf(error, 'color')).toBe('var(--ax-danger)');
      expect(valueOf(error, 'font-size')).toBe('var(--ax-text-error)');
      expect(valueOf(error, 'font-weight')).toBe('var(--ax-weight-medium)');
      expect(valueOf(error, 'line-height')).toBe('var(--ax-leading-body)');
    }
  });

  it('draws every focus ring from the geometry tokens on every interactive control', () => {
    const outlines = declarationsOf(RULES, 'outline');
    expect(outlines.length, `${RULES_PATH} draws no focus ring`).toBeGreaterThan(0);
    for (const { selector, value } of outlines) {
      expect(value, `${selector} outline`).toBe(
        'var(--ax-focus-ring-width) solid var(--ax-focus-ring)',
      );
    }
    for (const { selector, value } of declarationsOf(RULES, 'outline-offset')) {
      expect(value, `${selector} outline-offset`).toBe('var(--ax-focus-ring-offset)');
    }
    const ringed = RULE_LIST.filter((rule) =>
      /outline:\s*var\(--ax-focus-ring-width\)/u.test(rule.body),
    )
      .flatMap((rule) => rule.selector.split(','))
      .map((selector) => selector.trim());
    const offsetted = declarationsOf(RULES, 'outline-offset').flatMap((rule) =>
      rule.selector.split(',').map((selector) => selector.trim()),
    );
    for (const control of [
      '.axb-reference__input',
      '.axb-input',
      '.axb-select',
      '.axb-textarea',
      '.axb-button',
      '.axb-reference__option',
      '.axb-check input',
      '.axb-advanced > summary',
    ]) {
      const focused = `${control}:focus-visible`;
      expect(ringed, `${control} keeps a visible focus ring`).toContain(focused);
      expect(offsetted, `${control} keeps the token focus offset`).toContain(focused);
    }
    // The combobox keeps DOM focus on its input and points at the active option with
    // aria-activedescendant, so a :focus-visible-only option rule can never paint for Arrow keys.
    expect(ringed, 'the active descendant shows where Arrow keys will choose').toContain(
      '.axb-reference__option--active',
    );
    expect(offsetted, 'the active descendant keeps the token focus offset').toContain(
      '.axb-reference__option--active',
    );
  });

  it('keeps interactive rows and disclosure triggers at the token touch height', () => {
    for (const selector of ['.axb-check', '.axb-reference__option', '.axb-advanced > summary']) {
      const rule = RULE_LIST.find((candidate) =>
        candidate.selector
          .split(',')
          .map((part) => part.trim())
          .includes(selector),
      );
      expect(rule, `${selector} has no interactive sizing rule`).toBeDefined();
      if (rule === undefined) continue;
      expect(valueOf(rule, 'min-block-size'), `${selector} touch height`).toBe(
        'var(--ax-touch-height)',
      );
    }
  });

  it('draws the custom checkbox from the shared mark geometry and accent state', () => {
    const mark = RULE_LIST.find((rule) => rule.selector === '.axb-check input[type="checkbox"]');
    expect(mark, 'no custom checkbox mark').toBeDefined();
    if (mark !== undefined) {
      expect(valueOf(mark, 'appearance')).toBe('none');
      expect(valueOf(mark, 'inline-size')).toBe('var(--ax-control-mark)');
      expect(valueOf(mark, 'block-size')).toBe('var(--ax-control-mark)');
      expect(valueOf(mark, 'border')).toBe('1px solid var(--ax-border-strong)');
      expect(valueOf(mark, 'border-radius')).toBe('var(--ax-radius-xs)');
    }

    const checked = RULE_LIST.find(
      (rule) => rule.selector === '.axb-check input[type="checkbox"]:checked',
    );
    expect(checked, 'no checked accent state').toBeDefined();
    if (checked !== undefined) {
      expect(valueOf(checked, 'border-color')).toBe('var(--ax-accent)');
      expect(valueOf(checked, 'background')).toBe('var(--ax-accent)');
    }
    const tick = RULE_LIST.find(
      (rule) => rule.selector === '.axb-check input[type="checkbox"]:checked::after',
    );
    expect(tick, 'no visible checked tick').toBeDefined();
    if (tick !== undefined) expect(valueOf(tick, 'opacity')).toBe('1');
  });

  it('keeps a checked disabled checkbox visibly checked', () => {
    const checkedDisabled = RULE_LIST.find((rule) =>
      rule.selector
        .split(',')
        .map((selector) => selector.trim())
        .includes('.axb-check input[type="checkbox"]:checked:disabled'),
    );
    expect(checkedDisabled, 'no checked-disabled state preserves the tick contrast').toBeDefined();
    if (checkedDisabled === undefined) return;
    expect(valueOf(checkedDisabled, 'border-color')).toBe('var(--ax-fg-subtle)');
    expect(valueOf(checkedDisabled, 'background')).toBe('var(--ax-fg-subtle)');
  });

  it('keeps the custom checked mark visible in forced colours', () => {
    expect(FORCED_COLOURS, 'no forced-colours block protects the custom checkbox').toBeDefined();
    if (FORCED_COLOURS === undefined) return;
    const checked = rulesOf(FORCED_COLOURS).find(
      (rule) => rule.selector === '.axb-check input[type="checkbox"]:checked',
    );
    expect(checked, 'forced colours do not paint the checked mark').toBeDefined();
    if (checked === undefined) return;
    expect(valueOf(checked, 'border-color')).toBe('Highlight');
    expect(valueOf(checked, 'background')).toBe('Highlight');
    expect(valueOf(checked, 'color')).toBe('HighlightText');
  });

  it('keeps invalid controls distinct in forced colours', () => {
    expect(FORCED_COLOURS, 'no forced-colours block protects invalid controls').toBeDefined();
    if (FORCED_COLOURS === undefined) return;
    const forcedRules = rulesOf(FORCED_COLOURS);
    for (const control of ['.axb-input', '.axb-select', '.axb-textarea', '.axb-reference__input']) {
      const marked = `${control}[aria-invalid="true"]`;
      const invalid = forcedRules.find((rule) =>
        rule.selector
          .split(',')
          .map((selector) => selector.trim())
          .includes(marked),
      );
      expect(invalid, `forced colours do not distinguish ${marked}`).toBeDefined();
      if (invalid === undefined) continue;
      expect(valueOf(invalid, 'border-color')).toBe('Mark');
      expect(valueOf(invalid, 'border-width')).toBe('2px');
    }
  });

  it('marks every invalid control with the danger border', () => {
    const selectorsOf = (rule: CssRule): readonly string[] =>
      rule.selector.split(',').map((selector) => selector.trim());
    for (const control of ['.axb-input', '.axb-select', '.axb-textarea', '.axb-reference__input']) {
      const marked = `${control}[aria-invalid="true"]`;
      const rule = RULE_LIST.find((candidate) => selectorsOf(candidate).includes(marked));
      expect(rule, `${marked} has no invalid state`).toBeDefined();
      if (rule === undefined) continue;
      expect(valueOf(rule, 'border-color'), `${marked} border`).toBe('var(--ax-danger)');
    }
  });

  it('collapses multi-control rows on container width rather than the viewport', () => {
    expect(RULES, 'a viewport breakpoint decides a layout').not.toMatch(
      /@media\s*[^{]*\b(?:min-|max-)?width\b[^{]*\{/u,
    );
    const collapsing = RULE_LIST.filter(
      (rule) => valueOf(rule, 'grid-template-columns') === CONTAINER_GRID,
    )
      .flatMap((rule) => rule.selector.split(','))
      .map((selector) => selector.trim());
    for (const row of [
      '.axb-validation__row',
      '.axb-operand__row',
      '.axb-between',
      '.axb-condition__children',
    ]) {
      expect(collapsing, `${row} collapses on its container`).toContain(row);
    }
  });

  it('lets every inline mode select shrink inside a narrow panel', () => {
    // A collapsed grid track can be narrower than 10rem. The select's inline label and gap also
    // need room, so every inline mode control must yield before its row scrolls sideways.
    const mode = RULE_LIST.find((rule) =>
      rule.selector
        .split(',')
        .map((selector) => selector.trim())
        .includes('.axb-field--inline .axb-select'),
    );
    expect(mode, 'no shared rule sizes inline mode selects').toBeDefined();
    if (mode === undefined) return;
    expect(valueOf(mode, 'min-width')).toBe('0');
  });

  it('stamps the pass badge with the semantic success pair', () => {
    const pass = RULE_LIST.find((rule) =>
      rule.selector
        .split(',')
        .map((s) => s.trim())
        .includes('.axb-badge--pass'),
    );
    expect(pass, 'no pass badge rule').toBeDefined();
    if (pass === undefined) return;
    expect(valueOf(pass, 'color')).toBe('var(--ax-ok)');
    expect(valueOf(pass, 'background')).toBe('var(--ax-ok-soft)');
    expect(valueOf(pass, 'border-color')).toBe('var(--ax-ok)');
  });
});
