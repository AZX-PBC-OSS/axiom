// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FormCopyContext, formCopy } from '@azx-pbc/axiom-web';
import { CapabilitiesPanel } from '../capabilities';

/**
 * The capability gallery's money example.
 *
 * It is the demo's one arithmetic surface: amounts are added and totalled as canonical decimal
 * text, so the panel must not route a value through a host formatter or through a lossy number
 * parse. Both are proved by execution rather than by reading the module: the formatter is
 * poisoned for the duration, and an amount past 2^53 is added and read back.
 */

afterEach(cleanup);

function mount(locale: 'de' | 'en'): void {
  render(
    <FormCopyContext.Provider value={formCopy(locale)}>
      <CapabilitiesPanel />
    </FormCopyContext.Provider>,
  );
}

describe('the capability gallery', () => {
  it('formats money through the copy layer without a host formatter', () => {
    const original = Intl.NumberFormat;
    const poisoned = vi.fn(() => {
      throw new Error('the gallery must not consult Intl.NumberFormat');
    });
    Object.defineProperty(Intl, 'NumberFormat', {
      configurable: true,
      writable: true,
      value: poisoned,
    });
    try {
      mount('de');
      expect(document.querySelector('[data-demo-result="money-list"]')?.textContent).toContain(
        '165,50\u00A0$',
      );
      expect(document.querySelector('[data-demo-total]')?.textContent).toBe('465,00\u00A0$');

      cleanup();
      mount('en');
      expect(document.querySelector('[data-demo-result="money-list"]')?.textContent).toContain(
        '$165.50',
      );
      expect(document.querySelector('[data-demo-total]')?.textContent).toBe('$465.00');
      expect(poisoned).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(Intl, 'NumberFormat', {
        configurable: true,
        writable: true,
        value: original,
      });
    }
  });

  it('keeps exact precision past 2^53 without a lossy parse', () => {
    mount('en');
    fireEvent.change(screen.getByLabelText('Add an amount'), {
      target: { value: '9007199254740993.12' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    const items = [...document.querySelectorAll('.demo__money li span')].map(
      (node) => node.textContent,
    );
    expect(items).toContain('$9,007,199,254,740,993.12');
    // 120.00 + 45.50 + 9007199254740993.12, added as canonical text rather than as doubles.
    expect(document.querySelector('[data-demo-result="money-list"]')?.textContent).toContain(
      '$9,007,199,254,741,158.62',
    );
  });
});
