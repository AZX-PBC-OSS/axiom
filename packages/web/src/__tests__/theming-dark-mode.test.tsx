// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SignatureCapture, applyBrandAccent } from '@azx-pbc/axiom-web';

/**
 * The scheme and the palette a scoped subtree paints with.
 *
 * `applyBrandAccent` measures against the surface the brand will actually paint on, which means
 * it has to resolve the scheme from the nearest ancestor that states one, and the signature
 * canvas has to take its paper from the token rather than a literal white. The sheet's own
 * declarations are measured against a real cascade in `examples/web/e2e/theme-contract.spec.ts`.
 */

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('a brand measured on a nested scope', () => {
  it('measures against a nearest dark ancestor when the target restates no scheme', () => {
    const parent = document.createElement('div');
    parent.setAttribute('data-ax-scheme', 'dark');
    const element = document.createElement('div');
    parent.append(element);
    document.body.append(parent);

    const result = applyBrandAccent(element, {
      accent: '#8ca4ff',
      accentHover: '#a6b9ff',
      accentSoft: '#1a2240',
      accentContrast: '#cfe0ff',
      onAccent: '#0b1020',
    });
    expect(result).toEqual({ kind: 'applied' });
  });

  it('measures against the dark surface when the scope says auto and the system prefers dark', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-color-scheme: dark)',
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }));

    const element = document.createElement('div');
    element.setAttribute('data-ax-scheme', 'auto');
    document.body.append(element);

    // #8ca4ff measures 7.63:1 on the dark surface and 2.37:1 on white, so a guard that read the
    // light fallback would refuse the pair the dark scheme accepts.
    const result = applyBrandAccent(element, {
      accent: '#8ca4ff',
      accentHover: '#a6b9ff',
      accentSoft: '#1a2240',
      accentContrast: '#cfe0ff',
      onAccent: '#0b1020',
    });

    expect(result).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-accent')).toBe('#8ca4ff');
  });
});

describe('the signature canvas', () => {
  const originalGetContext = HTMLCanvasElement.prototype.getContext;

  afterEach(() => {
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: originalGetContext,
    });
  });

  it('paints its paper from the surface token instead of a literal white', () => {
    const filledBackgrounds: string[] = [];
    const recordingContext = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      fillRect: () => {
        filledBackgrounds.push(recordingContext.fillStyle);
      },
      fillText: vi.fn(),
      drawImage: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      closePath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      fillStyle: '',
      strokeStyle: '',
      font: '',
      textAlign: 'start',
      textBaseline: 'alphabetic',
    };

    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: () => recordingContext,
    });

    const host = document.createElement('div');
    host.setAttribute('data-ax-scheme', 'dark');
    host.style.setProperty('--ax-surface', '#161618');
    host.style.setProperty('--ax-accent', '#6d8bff');
    document.body.append(host);

    render(<SignatureCapture name="Signature" store={async () => undefined} />, {
      container: host,
    });

    expect(filledBackgrounds.length).toBeGreaterThan(0);
    expect(filledBackgrounds).not.toContain('#ffffff');
    expect(filledBackgrounds).toContain('#161618');
  });
});
