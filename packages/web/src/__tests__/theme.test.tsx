// @vitest-environment jsdom
import { THEME_ATTRIBUTES, applyTheme } from '@azx-pbc/axiom-web';
import { describe, expect, it } from 'vitest';

/**
 * The typed theme call, on a fake root.
 *
 * `applyTheme` is the only JavaScript in the design system: it must write the two axis
 * attributes, mirror the density for host CSS, and drop retired inline radii without touching
 * an accent the host owns. It is the reference host's `useEffect` body, so a mistake here is a form
 * that paints in the wrong scheme on one route.
 */

function root(): HTMLElement {
  const element = document.createElement('div');
  document.body.append(element);
  return element;
}

describe('applyTheme', () => {
  it('defaults to auto and comfortable, with no inline accent or radius', () => {
    const element = root();
    applyTheme(element);
    expect(element.getAttribute(THEME_ATTRIBUTES.scheme)).toBe('auto');
    expect(element.getAttribute(THEME_ATTRIBUTES.density)).toBe('comfortable');
    expect(element.getAttribute(THEME_ATTRIBUTES.densityMirror)).toBe('comfortable');
    expect(element.style.getPropertyValue('--ax-radius-md')).toBe('');
    expect(element.style.getPropertyValue('--ax-accent')).toBe('');
  });

  it('writes the chosen axes and strips an older build’s inline radius', () => {
    const element = root();
    element.style.setProperty('--ax-accent', '#3557c8');
    element.style.setProperty('--ax-radius-md', '8px');
    applyTheme(element, { scheme: 'dark', density: 'compact' });
    expect(element.getAttribute('data-ax-scheme')).toBe('dark');
    expect(element.getAttribute('data-ax-density')).toBe('compact');
    expect(element.getAttribute('data-density')).toBe('compact');
    // A brand the host stated through applyBrandAccent survives applyTheme; the retired
    // radius an older build left behind does not.
    expect(element.style.getPropertyValue('--ax-accent')).toBe('#3557c8');
    expect(element.style.getPropertyValue('--ax-radius-md')).toBe('');
  });

  it('scopes the attributes to a panel rather than the document', () => {
    const element = root();
    applyTheme(element, { density: 'compact' });
    expect(element.getAttribute('data-ax-density')).toBe('compact');
    expect(document.documentElement.getAttribute('data-ax-density')).toBeNull();
  });
});
