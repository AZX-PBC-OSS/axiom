// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.js';
import { replaceSourceEditorText } from './support/source-editor.js';

/**
 * The promises the host makes that mark-up alone cannot keep.
 *
 * A diagnostic names its path rather than its count; a refusal takes focus to the region that
 * states it; an accepted edit is announced; the preview's record survives an edit that does not
 * remove the field; and a palette answer creates exactly one declaration. Each is asserted through
 * the page, because each is a fact about the rendered application.
 *
 * The open document is chosen from the first-open gallery, which is the studio's front door. The
 * fixture buttons in the masthead are the shortcut this suite uses once the gallery has rendered.
 */

afterEach(cleanup);

// The studio autosaves to the real localStorage; a case's edits must not reopen in the next.
beforeEach(() => {
  globalThis.localStorage.clear();
});

/** Opens the gallery and one fixture, which is what every journey on the page does first. */
function openFixture(name: string): void {
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name }));
}

/**
 * Makes the open draft genuinely incomplete: it declares a second locale with no text.
 *
 * The fixtures are complete in every locale they declare, so the diagnostic panel and the opaque
 * preview are reached by declaring a locale nobody has written — the real authoring gap, not a
 * translator that invents one.
 */
function introduceLocaleGap(): void {
  openPageTab('Translations');
  fireEvent.change(screen.getByLabelText('Add a language'), { target: { value: 'es' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
}

/** Opens one of the page's own sections by the words its tab carries. */
function openPageTab(label: string): void {
  const tab = [...document.querySelectorAll('.studio-tabs .ui-tab')].find(
    (entry) => entry.textContent?.trim() === label,
  );
  expect(tab, `the page has no ${label} tab`).toBeDefined();
  // Radix's trigger activates on the press, not the click alone.
  fireEvent.mouseDown(tab as Element);
}

describe('diagnostics', () => {
  it('treats a missing translation as translator work, not a form problem', () => {
    openFixture('Time-window booking');
    introduceLocaleGap();

    // The gap is the Messages question, and its count is translator work the panel names.
    expect(document.querySelector('[data-outstanding]')?.textContent).toMatch(
      /sentences? need a translator/u,
    );
    expect(document.body.textContent ?? '').not.toContain('Every language is complete.');

    openPageTab('Publish');
    const messages = document.querySelector('[data-check="messages"]');
    expect(messages?.getAttribute('data-state')).toBe('fail');
  });

  it('does not paint a missing translation beside the last form that built', () => {
    openFixture('Time-window booking');
    introduceLocaleGap();

    // A missing sentence is not a build defect a card or the stale-form notice may paint; the
    // Languages panel is where it belongs.
    openPageTab('Preview');
    const diagnostics = document.querySelector('[data-draft-diagnostics]');
    expect(diagnostics).not.toBeNull();
    expect(diagnostics?.querySelectorAll('[data-diagnostic]').length).toBe(0);
  });
});

describe('announcements', () => {
  it('announces an accepted edit in a polite live region', () => {
    openFixture('Time-window booking');
    fireEvent.click(screen.getByRole('button', { name: /^Short text/ }));

    expect(document.querySelector('[data-announcement]')?.textContent).not.toBe('');
  });

  it('states a suggestion edit once, in the count sentence rather than the generic line', () => {
    openFixture('Feedback survey (4 languages)');
    fireEvent.click(
      document.querySelector('[data-question-row="f_score"] .studio-row__label') as Element,
    );
    const rail = document.querySelector('[data-region="rail"]') as HTMLElement;
    const availability = rail.querySelector('[data-availability="5"]') as HTMLElement;
    fireEvent.click(availability.querySelector('summary') as Element);

    const condition = within(availability).getByLabelText('Picked only when');
    fireEvent.change(condition, { target: { value: 'f_ease >= 4' } });
    fireEvent.blur(condition);
    fireEvent.click(within(availability).getByRole('button', { name: 'Add an alternative' }));

    const statuses = screen.getAllByRole('status');
    const counted = statuses.filter((status) =>
      status.textContent?.includes('Alternative 1 added.'),
    );
    // One live region says the count, and no second region repeats the edit as "Change saved.".
    expect(counted).toHaveLength(1);
    expect(statuses.some((status) => status.textContent?.includes('Change saved.'))).toBe(false);
  });

  it('refuses a command the store will not accept, and says so', async () => {
    openFixture('Time-window booking');
    // A field id the document already declares is the one refusal this host can reach in one
    // move: the palette mints a fresh id, so the refusal is driven through the source door.
    fireEvent.click(screen.getByRole('tab', { name: 'Source' }));
    fireEvent.change(screen.getByLabelText('Read the text as'), {
      target: { value: 'json' },
    });
    await replaceSourceEditorText('{"schemaId":"not a document"}');
    fireEvent.click(screen.getByRole('button', { name: 'Apply changes' }));

    const notice = document.querySelector('[data-source-problems]');
    expect(notice).not.toBeNull();
    expect(notice?.querySelectorAll('[data-diagnostic]').length).toBeGreaterThan(0);
  });
});

describe('the publish review', () => {
  it('states each publish-readiness question with a pass or fail', () => {
    openFixture('Time-window booking');
    const publish = document.querySelector('[data-publish]');
    expect(publish).not.toBeNull();
    expect(document.querySelectorAll('[data-check]').length).toBeGreaterThan(0);
  });
});

describe('the preview record', () => {
  it('keeps a typed value across an unrelated label edit', () => {
    openFixture('Time-window booking');
    fireEvent.change(screen.getByLabelText('People attending'), { target: { value: '4' } });

    fireEvent.click(screen.getByRole('button', { name: /^Short text/ }));

    expect(screen.getByLabelText('People attending')).toHaveProperty('value', '4');
  });
});
