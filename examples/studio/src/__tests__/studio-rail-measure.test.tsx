// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.js';

/**
 * The rail's touch targets, measured from the sheet the browser reads.
 *
 * The studio's own contract is that every interactive control is at least 44px tall, because the
 * page is opened on a tablet. Two disclosures in the rail open the availability and alternatives
 * editors; they were 32px and 24px, so the smallest target in the editor was the control that
 * opened it. jsdom lays nothing out, but it does cascade the author sheet, so the computed
 * `min-height` here is the one Chromium resolves for the logical property.
 */

// The documented command runs from the workspace root and the package's own script runs from
// `examples/studio`, so both spellings are accepted. A CSS import is not read here because Vitest
// stubs it when CSS processing is off, and an empty sheet would make every measurement vanish.
const RAIL_CSS = ['examples/studio/src/studio.css', 'src/studio.css'].find((candidate) =>
  existsSync(candidate),
);
if (RAIL_CSS === undefined) throw new Error('the rail test cannot locate the studio stylesheet');
const CSS = readFileSync(RAIL_CSS, 'utf8');

let injected: HTMLStyleElement | undefined;

beforeEach(() => {
  globalThis.localStorage.clear();
  injected = globalThis.document.createElement('style');
  injected.textContent = CSS;
  globalThis.document.head.append(injected);
});

afterEach(() => {
  cleanup();
  injected?.remove();
  injected = undefined;
});

/** One element that the query found, or the test's own sentence when it did not. */
function elementOrThrow(element: Element | null, message: string): HTMLElement {
  if (!(element instanceof HTMLElement)) throw new Error(message);
  return element;
}

/** Opens the four-language survey with the score question selected. */
function openScoreRail(): HTMLElement {
  const view = render(<App />);
  fireEvent.click(screen.getByRole('button', { name: 'Feedback survey (4 languages)' }));
  const row = elementOrThrow(
    view.container.querySelector('[data-question-row="f_score"] .studio-row__label'),
    'the score row is not in the canvas',
  );
  fireEvent.click(row);
  return elementOrThrow(
    view.container.querySelector('[data-region="rail"]'),
    'selecting the score row opened no rail',
  );
}

/** The `<summary>` of the availability editor for one choice. */
function availabilitySummary(rail: HTMLElement, code: string): HTMLElement {
  const disclosure = elementOrThrow(
    rail.querySelector(`[data-availability="${code}"]`),
    `choice ${code} has no availability editor`,
  );
  return elementOrThrow(disclosure.querySelector('summary'), `choice ${code} has no summary`);
}

/** The comparison disclosure nested inside one choice's availability editor. */
function comparisonSummary(rail: HTMLElement, code: string): HTMLElement {
  const disclosure = elementOrThrow(
    rail.querySelector(`[data-availability="${code}"]`),
    `choice ${code} has no availability editor`,
  );
  return elementOrThrow(
    disclosure.querySelector('.ax-advanced > summary'),
    `choice ${code} has no comparison disclosure`,
  );
}

describe('the rail’s disclosures', () => {
  it('gives the availability summary a forty-four pixel target', () => {
    const rail = openScoreRail();
    expect(getComputedStyle(availabilitySummary(rail, '5')).minHeight).toBe('44px');
  });

  it('gives the comparison disclosure inside a choice a forty-four pixel target', () => {
    const rail = openScoreRail();
    expect(getComputedStyle(comparisonSummary(rail, '5')).minHeight).toBe('44px');
  });

  it('gives a check’s alternatives summary a forty-four pixel target', () => {
    const rail = openScoreRail();
    fireEvent.mouseDown(within(rail).getByRole('tab', { name: 'Checks' }));
    const check = elementOrThrow(
      rail.querySelector('[data-rail-check="r_score_in_range"]'),
      'the score check is not in the rail',
    );
    const summary = within(check).getByText('Alternatives');
    expect(getComputedStyle(summary).minHeight).toBe('44px');
  });
});
