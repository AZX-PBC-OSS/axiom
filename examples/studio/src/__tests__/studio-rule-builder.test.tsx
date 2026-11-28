// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.js';

/**
 * The Studio's rule builder, in the host that actually mounts it.
 *
 * The package's own test proves the control commits into a host-shaped wrapper. This case mounts
 * the real page instead: the quote template supplies a table with a total column, the template is
 * chosen through the host's select, and the column is changed through the inspector-sized builder.
 * It is the layer where a host can pass a different context or recompute the draft and snap the
 * select back.
 */

afterEach(cleanup);

// The studio autosaves to the real localStorage; a case's edits must not reopen in the next.
beforeEach(() => {
  globalThis.localStorage.clear();
});

function openQuote(): void {
  render(<App />);
  fireEvent.click(document.querySelector('[data-template="quote_lines"]') as Element);
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Checks' }));
}

describe('the host rule builder', () => {
  it('commits the chosen column and emits the summed expression', () => {
    openQuote();

    fireEvent.change(document.querySelector('#new-rule-template') as Element, {
      target: { value: 'calculate-total' },
    });
    fireEvent.change(document.querySelector('#new-rule-message') as Element, {
      target: { value: 'The quote total is the sum of the line totals.' },
    });

    const builder = document.querySelector('[data-rule-builder]') as HTMLElement;
    fireEvent.change(within(builder).getByRole('combobox', { name: 'Question to total' }), {
      target: { value: 'f_total' },
    });
    fireEvent.change(within(builder).getByRole('combobox', { name: 'Table' }), {
      target: { value: 'f_lines' },
    });

    const column = within(builder).getByRole('combobox', { name: 'Column' });
    expect([...column.querySelectorAll('option')].map((option) => option.textContent)).toContain(
      'Line total',
    );
    fireEvent.change(column, { target: { value: 'f_line_total' } });
    expect(column).toHaveProperty('value', 'f_line_total');

    const add = within(builder).getByRole('button', { name: /^Add check$/ });
    expect(add).toHaveProperty('disabled', false);
    fireEvent.click(add);

    const list = document.querySelector('[data-rule-list]');
    expect(list?.textContent).toContain('sum');
    expect(list?.textContent).toContain('Line total');
  });
});
