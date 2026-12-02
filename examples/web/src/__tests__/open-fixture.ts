import { fireEvent } from '@testing-library/react';
import { FIXTURES } from '@azx-pbc/example-shared/fixtures';
import { forgetOfflineSubmission } from '../offline/receipt';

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

/**
 * Clears the browser state a mounted `<App />` leaves behind in a shared worker.
 *
 * The hermetic lane runs many files in one jsdom realm (`isolate: false`), so a case that
 * autosaves a draft, navigates, or submits offline hands its storage, URL, and remembered
 * submission to whichever file the shuffle draws next. A draft in particular is restored by
 * `reopenedDraft`, which outranks both the served record and the fixture seed, so a left-over
 * one changes what an unrelated file boots into.
 *
 * Unmount before calling this: `ReadyWorkspace` cancels its pending autosave timer on unmount,
 * and a timer that fires afterwards writes the draft back to storage.
 *
 * `fixtureNames` is for the suites that replace the corpus with a doctored copy: their mocked
 * `FIXTURES` no longer carries the real names, but the submissions they must forget do.
 */
export function clearHostState(
  fixtureNames: readonly string[] = FIXTURES.map(({ name }) => name),
): void {
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState({}, '', '/');
  for (const name of fixtureNames) forgetOfflineSubmission(name);
}

/** Opens the app bar's settings disclosure, where the demo controls now live. */
export function openSettings(): void {
  const details = document.querySelector<HTMLDetailsElement>('.app-bar__settings');
  if (details === null || details.open) return;
  const summary = details.querySelector('summary');
  if (summary instanceof HTMLElement) fireEvent.click(summary);
}
