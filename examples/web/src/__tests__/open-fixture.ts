import { fireEvent } from '@testing-library/react';

/**
 * Opens one fixture from the landing page.
 *
 * The landing page is the only place a fixture is chosen, so a test that switches documents
 * returns to it first. The card's primary action carries the fixture's directory name in
 * `data-fixture-open`, which is stable across copy changes and readable in a failure.
 */
export function openFixture(name: string): void {
  const back = document.querySelector('[data-back-to-fixtures]');
  if (back instanceof HTMLElement) fireEvent.click(back);
  const button = document.querySelector(`[data-fixture-open="${name}"]`);
  if (!(button instanceof HTMLElement)) throw new Error(`no fixture card for ${name}`);
  fireEvent.click(button);
}

/** Opens the app bar's settings disclosure, where the demo controls now live. */
export function openSettings(): void {
  const details = document.querySelector<HTMLDetailsElement>('.app-bar__settings');
  if (details === null || details.open) return;
  const summary = details.querySelector('summary');
  if (summary instanceof HTMLElement) fireEvent.click(summary);
}
