// @vitest-environment jsdom
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, render, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  THEME_ATTRIBUTES,
  THEME_TOKEN_NAMES,
  ThemeScope,
  applyBrandAccent,
  applyTheme,
} from '@azx-pbc/axiom-web';
import type { ThemeTokens, TokenOverrideRefusal } from '@azx-pbc/axiom-web';

/**
 * The controlled override surface, exercised through the two calls a host has.
 *
 * `tokens.css` is the contract and this validator is its gate, so the first case reads the sheet
 * and hands the validator the sheet's own values: a token added to `tokens.css` fails here until
 * the allow-list learns it, which is what stops a hand-written list from drifting into silent
 * refusals. The rest pin the two properties a controlled surface must have — a refused map writes
 * nothing, and a key a host stops restating returns to what stood there before.
 */

const TOKENS_CSS = readFileSync(path.resolve(import.meta.dirname, '../theme/tokens.css'), 'utf8');

interface DeclarationBlock {
  readonly selectors: readonly string[];
  readonly declarations: ReadonlyMap<string, string>;
}

/** The `--ax-*` declarations of each innermost rule, split by selector. */
function blocks(css: string): readonly DeclarationBlock[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const found: DeclarationBlock[] = [];
  for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectorText = (match[1] ?? '').trim();
    if (selectorText === '' || selectorText.startsWith('@')) continue;
    const declarations = new Map<string, string>();
    for (const declaration of (match[2] ?? '').split(';')) {
      const at = declaration.indexOf(':');
      if (at === -1) continue;
      const name = declaration.slice(0, at).trim();
      if (!name.startsWith('--ax-')) continue;
      declarations.set(name, declaration.slice(at + 1).trim());
    }
    for (const selector of selectorText.split(',')) {
      const trimmed = selector.trim().replaceAll("'", '"');
      if (trimmed === '') continue;
      found.push({ selectors: [trimmed], declarations });
    }
  }
  return found;
}

const SHEET = blocks(TOKENS_CSS);

/** One selector's declarations, later rules winning as CSS would. */
function declaredFor(selectors: readonly string[]): ReadonlyMap<string, string> {
  const merged = new Map<string, string>();
  for (const selector of selectors) {
    for (const block of SHEET) {
      if (!block.selectors.includes(selector)) continue;
      for (const [name, value] of block.declarations) merged.set(name, value);
    }
  }
  return merged;
}

const LIGHT = declaredFor([':root']);
const DARK = declaredFor([':root', '[data-ax-scheme="dark"]']);

/**
 * A host's map as it arrives.
 *
 * The props are typed for the host's benefit; the validator is what an untyped caller actually
 * meets, so the refusal cases below pass keys and values the type does not admit.
 */
function hostTokens(raw: Readonly<Record<string, unknown>>): ThemeTokens {
  return raw as ThemeTokens;
}

function root(): HTMLElement {
  const element = document.createElement('div');
  document.body.append(element);
  return element;
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  document.documentElement.style.cssText = '';
});

describe('the token override allow-list', () => {
  it('accepts every active token’s own light and dark declared value', () => {
    for (const [scheme, declared] of [
      ['light', LIGHT],
      ['dark', DARK],
    ] as const) {
      const active = [...declared.keys()];
      expect(active.length, `${scheme} declares active tokens`).toBeGreaterThan(0);
      const element = root();
      const tokens = new Map<string, string>();
      for (const name of active) {
        const value = declared.get(name);
        if (value !== undefined) tokens.set(name, value);
      }
      const result = applyTheme(element, {
        scheme,
        tokens: hostTokens(Object.fromEntries(tokens)),
      });
      expect(result, `${scheme} overrides are accepted`).toEqual({ kind: 'applied' });
      for (const name of active) {
        const written = element.style.getPropertyValue(name).replaceAll(/\s+/gu, ' ').trim();
        expect(written, `${scheme} ${name}`).toBe(
          (declared.get(name) ?? '').replaceAll(/\s+/gu, ' ').trim(),
        );
      }
    }
  });

  it('names exactly the active tokens in the sheet, with no unknown one', () => {
    const named = new Set<string>(THEME_TOKEN_NAMES);
    const active = [...new Set([...LIGHT.keys(), ...DARK.keys()])];
    expect([...named].sort()).toEqual(active.sort());
  });

  it.each([
    ['--ax-radius-md', '8', 'a length'],
    ['--ax-radius-full', 'pill', 'a length'],
    ['--ax-focus-ring-width', 'thick', 'a non-percentage length'],
    ['--ax-focus-ring-width', '50%', 'a non-percentage length'],
    ['--ax-focus-ring-offset', '2', 'a non-percentage length'],
    ['--ax-focus-ring-offset', '50%', 'a non-percentage length'],
    ['--ax-shadow-1', '0 1px 2px #000000', 'not a token this sheet declares'],
    ['--ax-surface', '#ffffff; color: red', 'not a #rgb or #rrggbb colour'],
    ['--ax-surface', 'white', 'not a #rgb or #rrggbb colour'],
    ['--ax-overlay-scrim', '#ff', 'a hex, rgb() or rgba() colour'],
    ['--ax-overlay-scrim', 'rgb(0 0 0 / .)', 'a hex, rgb() or rgba() colour'],
    ['--ax-space-3', '12', 'a length'],
    ['--ax-leading-body', '1px', 'a positive unitless number'],
    ['--ax-duration-fast', '120', 'a duration'],
    ['--ax-ease', 'bouncy', 'a timing keyword'],
    ['--ax-ease', 'cubic-bezier(2, 0, 0, 1)', 'a timing keyword'],
    ['--ax-font-sans', 'url(https://example.test/x.woff2)', 'a comma-separated font stack'],
    ['--ax-font-sans', 'Arial, "Helvetica', 'a comma-separated font stack'],
    ['--ax-font-sans', 'var(--ax-font-sans)', 'a comma-separated font stack'],
    ['--ax-font-sans', 'var(--ax-font-mono)', 'a comma-separated font stack'],
    ['--ax-font-mono', 'var(--ax-font-mono)', 'a comma-separated font stack'],
  ])('refuses %s = %s as %s', (token, value, expectation) => {
    const element = root();
    const result = applyTheme(element, { tokens: hostTokens({ [token]: value }) });
    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') throw new Error('the override was expected to be refused');
    expect(result.token).toBe(token);
    expect(result.reason).toContain(expectation);
  });

  it('writes nothing at all when one entry in the map is refused', () => {
    const element = root();
    const result = applyTheme(element, {
      scheme: 'dark',
      tokens: hostTokens({
        '--ax-surface': '#161618',
        '--ax-bg': 'not-a-colour',
      }),
    });
    expect(result.kind).toBe('refused');
    // Atomic: not the valid half of the map, and not the axis attributes either.
    expect(element.style.getPropertyValue('--ax-surface')).toBe('');
    expect(element.getAttribute(THEME_ATTRIBUTES.scheme)).toBeNull();
  });
});

describe('applyTheme with controlled tokens', () => {
  it('applies, updates and clears overrides on the target', () => {
    const element = root();
    applyTheme(element, { scheme: 'dark', tokens: hostTokens({ '--ax-surface': '#101014' }) });
    expect(element.style.getPropertyValue('--ax-surface')).toBe('#101014');

    applyTheme(element, { scheme: 'dark', tokens: hostTokens({ '--ax-surface': '#14141a' }) });
    expect(element.style.getPropertyValue('--ax-surface')).toBe('#14141a');

    // `{}` is the explicit statement that the host restates nothing any more.
    applyTheme(element, { scheme: 'dark', tokens: {} });
    expect(element.style.getPropertyValue('--ax-surface')).toBe('');
  });

  it('leaves inline token overrides alone when the call says nothing about tokens', () => {
    const element = root();
    element.style.setProperty('--ax-accent', '#1f46cc');
    applyTheme(element, { scheme: 'light' });
    expect(element.style.getPropertyValue('--ax-accent')).toBe('#1f46cc');
  });

  it('refuses a member that is not a string, rather than coercing it', () => {
    const element = root();
    const result = applyTheme(element, {
      tokens: hostTokens({ '--ax-space-3': 12 }),
    });
    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') throw new Error('the override was expected to be refused');
    expect(result.reason).toContain('is not a string');
    expect(element.style.getPropertyValue('--ax-space-3')).toBe('');
  });

  it('measures a brand against the light surface when the platform cannot answer for auto', () => {
    vi.stubGlobal('matchMedia', undefined);
    const element = root();
    element.setAttribute('data-ax-scheme', 'auto');
    // #1f46cc clears AA on the light surface and would be refused if `auto` were read as dark.
    expect(
      applyBrandAccent(element, {
        accent: '#1f46cc',
        accentHover: '#1a3aa8',
        accentSoft: '#eef2ff',
        accentContrast: '#1b2f6e',
        onAccent: '#ffffff',
      }),
    ).toEqual({ kind: 'applied' });
  });

  it('applies and restores radius and focus-ring length overrides', () => {
    const element = root();
    element.style.setProperty('--ax-radius-sm', '6px');
    expect(
      applyTheme(element, {
        tokens: {
          '--ax-radius-sm': '10px',
          '--ax-radius-md': '14px',
          '--ax-focus-ring-width': '3px',
          '--ax-focus-ring-offset': '1px',
        },
      }),
    ).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-radius-sm')).toBe('10px');
    expect(element.style.getPropertyValue('--ax-radius-md')).toBe('14px');
    expect(element.style.getPropertyValue('--ax-focus-ring-width')).toBe('3px');
    expect(element.style.getPropertyValue('--ax-focus-ring-offset')).toBe('1px');

    applyTheme(element, { tokens: {} });
    expect(element.style.getPropertyValue('--ax-radius-sm')).toBe('6px');
    expect(element.style.getPropertyValue('--ax-radius-md')).toBe('');
    expect(element.style.getPropertyValue('--ax-focus-ring-width')).toBe('');
    expect(element.style.getPropertyValue('--ax-focus-ring-offset')).toBe('');
  });

  it('leaves existing axes and inline tokens untouched when an update is refused', () => {
    const element = root();
    element.setAttribute('data-ax-scheme', 'dark');
    element.style.setProperty('--ax-radius-sm', '6px');
    element.style.setProperty('--ax-focus-ring-width', '3px');

    const result = applyTheme(element, {
      scheme: 'light',
      tokens: hostTokens({ '--ax-radius-sm': '12px', '--ax-focus-ring-offset': 'wide' }),
    });

    expect(result.kind).toBe('refused');
    expect(element.getAttribute('data-ax-scheme')).toBe('dark');
    expect(element.style.getPropertyValue('--ax-radius-sm')).toBe('6px');
    expect(element.style.getPropertyValue('--ax-focus-ring-width')).toBe('3px');
    expect(element.style.getPropertyValue('--ax-focus-ring-offset')).toBe('');
  });

  it('restores a host’s own inline value when its override is withdrawn', () => {
    const element = root();
    element.style.setProperty('--ax-surface', '#fafafa');
    applyTheme(element, { tokens: hostTokens({ '--ax-surface': '#101014' }) });
    expect(element.style.getPropertyValue('--ax-surface')).toBe('#101014');
    applyTheme(element, { tokens: {} });
    expect(element.style.getPropertyValue('--ax-surface')).toBe('#fafafa');
  });

  it('does not restore an older override over a brand applied afterwards', () => {
    const element = root();
    applyTheme(element, { scheme: 'light', tokens: hostTokens({ '--ax-accent': '#3557c8' }) });
    expect(
      applyBrandAccent(element, {
        accent: '#1f46cc',
        accentHover: '#1a3aa8',
        accentSoft: '#eef2ff',
        accentContrast: '#1b2f6e',
        onAccent: '#ffffff',
      }),
    ).toEqual({ kind: 'applied' });
    // The brand is the newer statement of these roles; withdrawing the token map must not put the
    // superseded override back over the brand.
    applyTheme(element, { scheme: 'light', tokens: {} });
    expect(element.style.getPropertyValue('--ax-accent')).toBe('#1f46cc');
  });

  it('can withdraw a controlled information token after a brand hands the role back', () => {
    const element = root();
    applyTheme(element, {
      tokens: { '--ax-info': '#6a1b9a', '--ax-info-soft': '#f3e8fb' },
    });
    expect(
      applyBrandAccent(element, {
        accent: '#1f46cc',
        accentHover: '#1a3aa8',
        accentSoft: '#eef2ff',
        accentContrast: '#1b2f6e',
        onAccent: '#ffffff',
      }),
    ).toEqual({ kind: 'applied' });
    expect(
      applyBrandAccent(element, {
        accent: '#157347',
        accentHover: '#0f5132',
        accentSoft: '#eaf7f0',
        accentContrast: '#0f5132',
        onAccent: '#ffffff',
      }),
    ).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-info')).toBe('#6a1b9a');

    applyTheme(element, { tokens: {} });
    expect(element.style.getPropertyValue('--ax-info')).toBe('');
    expect(element.style.getPropertyValue('--ax-info-soft')).toBe('');
  });

  it('does not resurrect a controlled information token withdrawn under a brand', () => {
    const element = root();
    applyTheme(element, { tokens: { '--ax-info': '#6a1b9a' } });
    expect(
      applyBrandAccent(element, {
        accent: '#1f46cc',
        accentHover: '#1a3aa8',
        accentSoft: '#eef2ff',
        accentContrast: '#1b2f6e',
        onAccent: '#ffffff',
      }),
    ).toEqual({ kind: 'applied' });

    // The brand stays visible, but the host has withdrawn the controlled value it superseded.
    applyTheme(element, { tokens: {} });
    expect(element.style.getPropertyValue('--ax-info')).toBe('#1f46cc');
    expect(
      applyBrandAccent(element, {
        accent: '#157347',
        accentHover: '#0f5132',
        accentSoft: '#eaf7f0',
        accentContrast: '#0f5132',
        onAccent: '#ffffff',
      }),
    ).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-info')).toBe('');
  });

  it('withdraws only the latest controlled information token after a brand hands it back', () => {
    const element = root();
    applyTheme(element, { tokens: { '--ax-info': '#6a1b9a' } });
    expect(
      applyBrandAccent(element, {
        accent: '#1f46cc',
        accentHover: '#1a3aa8',
        accentSoft: '#eef2ff',
        accentContrast: '#1b2f6e',
        onAccent: '#ffffff',
      }),
    ).toEqual({ kind: 'applied' });
    applyTheme(element, { tokens: { '--ax-info': '#00838f' } });
    expect(
      applyBrandAccent(element, {
        accent: '#157347',
        accentHover: '#0f5132',
        accentSoft: '#eaf7f0',
        accentContrast: '#0f5132',
        onAccent: '#ffffff',
      }),
    ).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-info')).toBe('#00838f');

    applyTheme(element, { tokens: {} });
    expect(element.style.getPropertyValue('--ax-info')).toBe('');
  });

  it('does not resurrect an earlier controlled value when the latest is withdrawn under a brand', () => {
    const element = root();
    applyTheme(element, { tokens: { '--ax-info': '#6a1b9a' } });
    expect(
      applyBrandAccent(element, {
        accent: '#1f46cc',
        accentHover: '#1a3aa8',
        accentSoft: '#eef2ff',
        accentContrast: '#1b2f6e',
        onAccent: '#ffffff',
      }),
    ).toEqual({ kind: 'applied' });
    applyTheme(element, { tokens: { '--ax-info': '#00838f' } });
    applyTheme(element, { tokens: {} });
    expect(element.style.getPropertyValue('--ax-info')).toBe('#1f46cc');

    expect(
      applyBrandAccent(element, {
        accent: '#157347',
        accentHover: '#0f5132',
        accentSoft: '#eaf7f0',
        accentContrast: '#0f5132',
        onAccent: '#ffffff',
      }),
    ).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-info')).toBe('');
  });

  it('restores a host value that preceded a controlled token under a retired brand', () => {
    const element = root();
    expect(
      applyBrandAccent(element, {
        accent: '#1f46cc',
        accentHover: '#1a3aa8',
        accentSoft: '#eef2ff',
        accentContrast: '#1b2f6e',
        onAccent: '#ffffff',
      }),
    ).toEqual({ kind: 'applied' });
    element.style.setProperty('--ax-info', '#6a1b9a');
    applyTheme(element, { tokens: { '--ax-info': '#00838f' } });
    expect(
      applyBrandAccent(element, {
        accent: '#157347',
        accentHover: '#0f5132',
        accentSoft: '#eaf7f0',
        accentContrast: '#0f5132',
        onAccent: '#ffffff',
      }),
    ).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-info')).toBe('#00838f');

    applyTheme(element, { tokens: {} });
    expect(element.style.getPropertyValue('--ax-info')).toBe('#6a1b9a');
  });

  it('does not restore a retired brand over a newer controlled information token', () => {
    const element = root();
    expect(
      applyBrandAccent(element, {
        accent: '#1f46cc',
        accentHover: '#1a3aa8',
        accentSoft: '#eef2ff',
        accentContrast: '#1b2f6e',
        onAccent: '#ffffff',
      }),
    ).toEqual({ kind: 'applied' });
    applyTheme(element, {
      tokens: { '--ax-info': '#6a1b9a', '--ax-info-soft': '#f3e8fb' },
    });
    expect(
      applyBrandAccent(element, {
        accent: '#157347',
        accentHover: '#0f5132',
        accentSoft: '#eaf7f0',
        accentContrast: '#0f5132',
        onAccent: '#ffffff',
      }),
    ).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-info')).toBe('#6a1b9a');

    applyTheme(element, { tokens: {} });
    expect(element.style.getPropertyValue('--ax-info')).toBe('');
    expect(element.style.getPropertyValue('--ax-info-soft')).toBe('');
  });
});

describe('ThemeScope', () => {
  it('scopes the axes and the validated tokens to its own element', () => {
    const { container } = render(
      <ThemeScope
        scheme="dark"
        density="compact"
        tokens={{ '--ax-surface': '#101014', '--ax-radius-xs': '2px' }}
      >
        <p>inside</p>
      </ThemeScope>,
    );
    const scope = container.firstElementChild;
    expect(scope).not.toBeNull();
    if (scope === null) throw new Error('the scope rendered no element');
    expect(scope.getAttribute('data-ax-scheme')).toBe('dark');
    expect(scope.getAttribute('data-ax-density')).toBe('compact');
    expect(scope.getAttribute('data-density')).toBe('compact');
    expect((scope as HTMLElement).style.getPropertyValue('--ax-surface')).toBe('#101014');
    expect(document.documentElement.getAttribute('data-ax-scheme')).toBeNull();
    expect(document.documentElement.style.getPropertyValue('--ax-surface')).toBe('');
  });

  it('removes a token the host stops restating, and keeps the host style it was merged with', () => {
    const { container, rerender } = render(
      <ThemeScope tokens={{ '--ax-surface': '#101014' }} style={{ padding: '4px' }}>
        <p>inside</p>
      </ThemeScope>,
    );
    const scope = container.firstElementChild;
    if (!(scope instanceof HTMLElement)) throw new Error('the scope rendered no element');
    expect(scope.style.getPropertyValue('--ax-surface')).toBe('#101014');

    rerender(
      <ThemeScope tokens={{}} style={{ padding: '4px' }}>
        <p>inside</p>
      </ThemeScope>,
    );
    expect(scope.style.getPropertyValue('--ax-surface')).toBe('');
    expect(scope.style.getPropertyValue('padding')).toBe('4px');
  });

  it('writes no token when one entry is refused, and reports it after paint', async () => {
    const refusals: TokenOverrideRefusal[] = [];
    let renders = 0;
    function Host(): ReactElement {
      renders += 1;
      return (
        <ThemeScope
          scheme="light"
          tokens={hostTokens({ '--ax-surface': '#101014', '--ax-bg': 'nope' })}
          onRefused={(refusal) => {
            refusals.push(refusal);
          }}
        >
          <p>inside</p>
        </ThemeScope>
      );
    }
    const { container } = render(<Host />);
    const scope = container.firstElementChild;
    if (!(scope instanceof HTMLElement)) throw new Error('the scope rendered no element');
    expect(scope.style.getPropertyValue('--ax-surface')).toBe('');
    expect(scope.getAttribute('data-ax-scheme')).toBe('light');
    // The callback runs in an effect: it cannot have fired before the first paint.
    expect(renders).toBeGreaterThan(0);
    await waitFor(() => {
      expect(refusals).toHaveLength(1);
    });
    expect(refusals[0]?.token).toBe('--ax-bg');
  });

  it('reports one refusal, not one per render', async () => {
    const onRefused = vi.fn<(refusal: TokenOverrideRefusal) => void>();
    const { rerender } = render(
      <ThemeScope tokens={hostTokens({ '--ax-bg': 'nope' })} onRefused={onRefused}>
        <p>inside</p>
      </ThemeScope>,
    );
    await waitFor(() => {
      expect(onRefused).toHaveBeenCalledTimes(1);
    });
    rerender(
      <ThemeScope tokens={hostTokens({ '--ax-bg': 'nope' })} onRefused={onRefused}>
        <p>inside</p>
      </ThemeScope>,
    );
    expect(onRefused).toHaveBeenCalledTimes(1);
  });
});
