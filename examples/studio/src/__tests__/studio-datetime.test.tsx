// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.js';
import { importJsonSuite } from '../studio/scenarios.js';

afterEach(cleanup);

// The studio autosaves to the real localStorage; a case's edits must not reopen in the next.
beforeEach(() => {
  globalThis.localStorage.clear();
});

describe('the studio datetime control', () => {
  it('captures the canonical UTC instant a datetime-local input emits', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Time-window booking' }));
    fireEvent.click(screen.getByRole('button', { name: /^Date and time/ }));
    const rail = screen.getByRole('complementary', { name: 'Selected question' });
    const label = within(rail).getByRole('textbox', { name: /^Question/ });
    fireEvent.change(label, { target: { value: 'Review at' } });
    fireEvent.blur(label);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preview' }));

    fireEvent.change(screen.getByLabelText('Review at (UTC)'), {
      target: { value: '2026-02-03T09:30' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save these answers as a test' }));

    const suiteText = container.querySelector<HTMLTextAreaElement>('#suite-text')?.value ?? '';
    const parsed = importJsonSuite(suiteText);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
    expect(parsed.suite.scenarios[0]?.input.values).toEqual({
      f_date_and_time: '2026-02-03T09:30:00.000Z',
    });
  });
});
