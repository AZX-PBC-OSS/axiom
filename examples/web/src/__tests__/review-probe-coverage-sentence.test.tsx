// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../App';
import { clearHostState, openFixture } from './open-fixture';

/**
 * Review probe: how many surfaces state the signature-coverage sentence.
 *
 * The sentence is one failure. A reader is told it once, in one place, and the chip beside the
 * form title counts it once; a second copy under the chip is the same fact announced twice.
 */

afterEach(() => {
  cleanup();
  clearHostState();
});

describe('the signature-coverage sentence', () => {
  it('is painted once', () => {
    render(<App />);
    openFixture('request-info');
    fireEvent.click(screen.getByLabelText(/There is a pet/));

    const text = document.body.textContent ?? '';
    const occurrences = text.split('signature covers').length - 1;
    expect(occurrences).toBe(1);
  });
});
