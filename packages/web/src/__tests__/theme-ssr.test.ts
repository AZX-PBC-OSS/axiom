import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ThemeScope, applyTheme } from '@azx-pbc/axiom-web';
import { describe, expect, it } from 'vitest';

/**
 * Server rendering has no `document`.
 *
 * The reference host calls `applyTheme` from an effect, but a server-rendered page may call it
 * in module scope or in a route loader that runs on both sides. With no root and no document the
 * call must return, not throw; with a root the same call works in a browser. This file runs in
 * the node environment, where there is no DOM at all.
 */

describe('ThemeScope without a document', () => {
  it('server-renders the accepted axes and tokens through the render-phase acceptance path', () => {
    const html = renderToStaticMarkup(
      createElement(
        ThemeScope,
        {
          scheme: 'dark',
          tokens: { '--ax-radius-sm': '8px', '--ax-focus-ring-width': '3px' },
        },
        createElement('p', null, 'inside'),
      ),
    );
    expect(html).toContain('data-ax-scheme="dark"');
    expect(html).toContain('--ax-radius-sm:8px');
    expect(html).toContain('--ax-focus-ring-width:3px');
    expect(html).toContain('<p>inside</p>');
  });
});

describe('applyTheme without a document', () => {
  it('reports that it painted nothing rather than throwing', () => {
    expect(applyTheme()).toEqual({ kind: 'skipped' });
  });

  it('reports that a refused map painted nothing', () => {
    const tokens = { '--ax-bg': 'not-a-colour' };
    expect(applyTheme(null, { tokens })).toEqual({
      kind: 'refused',
      token: '--ax-bg',
      reason: expect.stringContaining('--ax-bg'),
    });
  });
});
