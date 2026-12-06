// @vitest-environment jsdom
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.js';
import { machineTextEvidence, machineTextKey } from '../studio/machine-text.js';
import { translatedRows } from '../studio/translation-work.js';

/**
 * The translation panel states one completeness count over one source, and lets a person write
 * the missing sentence where it is listed.
 *
 * Adding a language does not make an existing question invalid: the question's default text is
 * still there, and the gap is a row of work. The count is derived from the same catalogue walk the
 * publish gate reads, so writing one row moves both.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
});

/** Activates one page tab. Radix listens for the press, not the click alone. */
function openTab(name: string): void {
  const tab = [...document.querySelectorAll('.studio-tabs .ui-tab')].find(
    (entry) => entry.textContent?.trim() === name,
  );
  expect(tab, `the page has no ${name} tab`).toBeDefined();
  fireEvent.mouseDown(tab as Element);
}

function openTranslations(): HTMLElement {
  const view = render(<App />);
  fireEvent.click(screen.getByRole('button', { name: 'Regional rate lookup' }));
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Translations' }));
  return view.container;
}

/** The completeness sentence, e.g. "Translated: 16 of 16". */
function completeness(container: HTMLElement): string {
  return container.querySelector('[data-translation-completeness]')?.textContent?.trim() ?? '';
}

/** The preview pane's own element, whichever version it is showing. */
function previewPane(): Element | null {
  return document.querySelector('[data-studio-preview]');
}

describe('the translation panel', () => {
  it('counts completeness from the catalogue the gate reads, and follows one written row', () => {
    const container = openTranslations();
    expect(completeness(container)).toMatch(/^Translated: \d+ of \d+$/u);
    const complete = completeness(container);
    const panel = container.querySelector('[data-missing-translations]');
    expect(panel?.getAttribute('data-missing-count')).toBe('0');

    // A new language is declared, not invented text: every slot is a row of work.
    const language = screen.getByLabelText('Add a language');
    fireEvent.change(language, { target: { value: 'fr' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    expect(completeness(container)).not.toBe(complete);
    expect(panel?.getAttribute('data-missing-count')).not.toBe('0');
    expect(container.querySelectorAll('[data-translation-row]').length).toBeGreaterThan(0);

    // Adding the language did not invalidate a question: every row still has its label.
    for (const row of container.querySelectorAll('[data-question-row]')) {
      expect(row.getAttribute('aria-invalid')).not.toBe('true');
    }

    const first = container.querySelector<HTMLElement>('[data-translation-row]');
    const input = first?.querySelector<HTMLInputElement>('input');
    expect(input).not.toBeNull();
    const before = Number(panel?.getAttribute('data-translated-count'));
    fireEvent.change(input as Element, { target: { value: 'Première phrase' } });
    fireEvent.blur(input as Element);

    expect(Number(panel?.getAttribute('data-translated-count'))).toBe(before + 1);
    expect(completeness(container)).toContain(String(before + 1));
  });
});

/**
 * What the preview shows while a new language is untranslated.
 *
 * A draft stops building the moment a language exists without text, and the pane's promise is a
 * form the author can try anyway: the language is publishing work rather than a defect, and the
 * form the author's latest edit describes must be the one on screen, not the fixture the session
 * opened.
 */
describe('the preview after a language is added', () => {
  it('keeps the question the author added, live and interactive', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Time-window booking' }));

    fireEvent.click(document.querySelector('[data-tray-item="short_text"]') as Element);
    const rail = document.querySelector('.studio-rail');
    expect(rail).not.toBeNull();
    const question = within(rail as HTMLElement)
      .getAllByLabelText(/^Question/u)
      .find((element) => element.tagName === 'INPUT');
    if (question === undefined) throw new Error('the question rail has no label field');
    fireEvent.change(question, { target: { value: 'Additional note' } });
    fireEvent.blur(question);

    // The draft compiles with the question in it, and the preview is the live form.
    openTab('Preview');
    expect(previewPane()?.getAttribute('data-studio-preview')).toBe('live');
    expect(previewPane()?.textContent).toContain('Additional note');

    // One untranslated language stops the strict build without stopping the preview, so the
    // question the author just added is still the one they can type into.
    openTab('Translations');
    fireEvent.change(screen.getByLabelText('Add a language'), { target: { value: 'es' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    openTab('Preview');
    const live = previewPane();
    expect(live?.getAttribute('data-studio-preview')).toBe('live');
    expect(live?.textContent).toContain('Additional note');
    fireEvent.change(screen.getByLabelText('Additional note'), {
      target: { value: 'Wrote this first' },
    });
    expect(screen.getByLabelText('Additional note')).toHaveProperty('value', 'Wrote this first');
  });
});

describe('default-locale promotion, dynamic source labels, and translatedRows partitions', () => {
  it('blocks promoting an incomplete locale to default and lets Copy fill its gaps from the default locale', () => {
    const container = openTranslations();
    const panel = container.querySelector('[data-missing-translations]');

    fireEvent.change(screen.getByLabelText('Add a language'), { target: { value: 'fr' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    const promoteFr = container.querySelector<HTMLButtonElement>(
      '[data-set-default-language="fr"]',
    );
    expect(promoteFr).not.toBeNull();
    expect(promoteFr?.disabled).toBe(true);
    const reasonId = promoteFr?.getAttribute('aria-describedby');
    expect(reasonId).toBeTruthy();
    expect(container.querySelector(`#${reasonId ?? ''}`)?.textContent).toContain('FR');

    const missing = Number(panel?.getAttribute('data-missing-count'));
    expect(missing).toBeGreaterThan(0);
    const copyButton = container.querySelector<HTMLButtonElement>('[data-copy-default]');
    expect(copyButton?.textContent).toContain('EN');
    fireEvent.click(copyButton as Element);

    expect(panel?.getAttribute('data-copied-count')).toBe(String(missing));
    expect(panel?.getAttribute('data-missing-count')).toBe('0');
  });

  it('promotes a complete locale to default, names that locale on Copy, copies its text, and supports Undo', () => {
    const container = openTranslations();

    const makeEsDefault = container.querySelector<HTMLButtonElement>(
      '[data-set-default-language="es"]',
    );
    expect(makeEsDefault).not.toBeNull();
    expect(makeEsDefault?.disabled).toBe(false);
    fireEvent.click(makeEsDefault as Element);

    expect(
      container.querySelector('[data-language-item="es"]')?.getAttribute('data-default-language'),
    ).toBe('true');

    // Undo restores EN as default, then Redo makes ES default again.
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(
      container.querySelector('[data-language-item="en"]')?.getAttribute('data-default-language'),
    ).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    expect(
      container.querySelector('[data-language-item="es"]')?.getAttribute('data-default-language'),
    ).toBe('true');

    fireEvent.change(screen.getByLabelText('Add a language'), { target: { value: 'fr' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    const copyButton = container.querySelector<HTMLButtonElement>('[data-copy-default]');
    expect(copyButton?.textContent).toContain('ES');
    expect(copyButton?.textContent).not.toContain('English');
    fireEvent.click(copyButton as Element);

    const copied = container.querySelector<HTMLInputElement>(
      '[data-translation-row][data-translation-state="copied"][data-message-key="field.f_region"] input',
    );
    expect(copied?.value).toBe('Región');
  });

  it('partitions translatedRows away from missing, unwaived copied, and waived copied rows', () => {
    const doc: AuthoringDocument = {
      schemaId: 'partition_test',
      schemaVersion: 1,
      exprVersion: 1,
      defaultLocale: 'en',
      locales: ['en', 'es'],
      fields: [
        { fieldId: 'f_a', primitive: 'string', control: 'text', labelKey: 'field.f_a' },
        { fieldId: 'f_b', primitive: 'string', control: 'text', labelKey: 'field.f_b' },
        { fieldId: 'f_c', primitive: 'string', control: 'text', labelKey: 'field.f_c' },
        { fieldId: 'f_d', primitive: 'string', control: 'text', labelKey: 'field.f_d' },
      ],
      layout: [
        { kind: 'field', fieldId: 'f_a' },
        { kind: 'field', fieldId: 'f_b' },
        { kind: 'field', fieldId: 'f_c' },
        { kind: 'field', fieldId: 'f_d' },
      ],
      messages: {
        // Human translated
        'field.f_a': { en: 'Alpha', es: 'Alfa' },
        // Unwaived copied
        'field.f_b': { en: 'Beta', es: 'Beta' },
        // Waived copied
        'field.f_c': { en: 'Gamma', es: 'Gamma' },
        // Missing in es
        'field.f_d': { en: 'Delta' },
      },
    };
    const machine = machineTextEvidence(
      doc,
      [
        {
          messageKey: 'field.f_b',
          locale: 'es',
          text: 'Beta',
          recordedBy: 'studio@demo',
          recordedAt: '2026-12-05T00:00:00Z',
          source: 'copied-from-default',
        },
        {
          messageKey: 'field.f_c',
          locale: 'es',
          text: 'Gamma',
          recordedBy: 'studio@demo',
          recordedAt: '2026-12-05T00:00:00Z',
          source: 'copied-from-default',
        },
      ],
      new Set([machineTextKey('field.f_c', 'es')]),
    );

    expect(machine.unwaived.map((r) => r.messageKey)).toEqual(['field.f_b']);
    expect(machine.waived.map((r) => r.messageKey)).toEqual(['field.f_c']);
    const rows = translatedRows(doc, machine);
    expect(rows.map((r) => r.messageKey)).toEqual(['field.f_a']);
    expect(rows[0]?.text).toBe('Alfa');
    expect(rows[0]?.sourceText).toBe('Alpha');
  });
});
