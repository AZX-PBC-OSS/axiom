// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildDocument, createAuthoringStore, readDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { App } from '../App.js';
import { studioCopy } from '../copy.js';
import { STUDIO_FIXTURES } from '../fixtures/index.js';
import { commandsForInspectorChange } from '../studio/inspector-commands.js';
import { STUDIO_TEMPLATES } from '../templates.js';
import { replaceSourceEditorText, sourceEditorText } from './support/source-editor.js';

/**
 * Adding a check, in both places a host writes one.
 *
 * The package's inspector reports a `validation` change and lets the host build the rule; the
 * Studio's own Checks tab builds the same rule through the package's `ValidationEditor`. Both are
 * asserted against a real store, and both end in the list the author actually reads: a control
 * that accepts a comparison, a value and a message and writes nothing is worse than no control.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
});

/** The draft as the source editor holds it. */
function draft(): AuthoringDocument {
  const read = readDocument(JSON.parse(sourceEditorText()));
  if (!read.ok) throw new Error(`the draft is not readable: ${read.refusal.code}`);
  return read.document;
}

/** The template the case edits, read through the gallery's own source. */
function template(): AuthoringDocument {
  const found = STUDIO_TEMPLATES.find((entry) => entry.id === 'intake_request');
  if (found === undefined) throw new Error('the gallery no longer offers the intake request');
  return found.document;
}

describe('the inspector’s validation change', () => {
  it('writes the comparison, value and message into the draft as a rule', () => {
    const store = createAuthoringStore(template());
    const outcome = commandsForInspectorChange(
      store.getState().document,
      {
        kind: 'validation',
        draft: {
          fieldId: 'f_requester_name',
          operator: 'equals',
          value: 'Ada',
          secondValue: '',
          values: '',
          pattern: '',
          severity: 'block',
          messageByLocale: { en: 'The name must be Ada.' },
        },
      },
      'en',
    );
    expect(outcome.note).toBeUndefined();
    for (const command of outcome.commands) {
      expect(store.dispatch(command)).toMatchObject({ ok: true });
    }

    const document = store.getState().document;
    const rule = (document.rules ?? []).at(-1);
    expect(rule?.kind).toBe('validate');
    expect(rule?.scope).toBe('field');
    expect(rule?.fieldId).toBe('f_requester_name');
    expect(rule?.expr).toBe('f_requester_name == "Ada"');
    expect(document.messages[String(rule?.messageKey)]?.['en']).toBe('The name must be Ada.');
    expect(buildDocument(document).ok).toBe(true);
  });

  it('files each declared language under the key the rule itself names', () => {
    const store = createAuthoringStore(template());
    const document = store.getState().document;
    const [locale] = document.locales ?? [];
    const outcome = commandsForInspectorChange(
      document,
      {
        kind: 'validation',
        draft: {
          fieldId: 'f_requester_name',
          operator: 'is_not_empty',
          value: '',
          secondValue: '',
          values: '',
          pattern: '',
          severity: 'warn',
          messageByLocale: { [String(locale)]: 'Your name is required.' },
        },
      },
      String(locale),
    );
    for (const command of outcome.commands) {
      expect(store.dispatch(command)).toMatchObject({ ok: true });
    }
    const rule = store.getState().document.rules?.at(-1);
    // The store mints the key from the id; the host writes another language under the same key,
    // so a host that spelled it differently would be refused.
    expect(rule?.messageKey).toBe(`rule.${String(rule?.ruleId)}`);
    expect(store.getState().document.messages[String(rule?.messageKey)]?.[String(locale)]).toBe(
      'Your name is required.',
    );
  });

  it('states the one reason a value the question cannot carry writes nothing', () => {
    const found = STUDIO_FIXTURES.find((entry) => entry.id === 'time_window_booking');
    if (found === undefined) throw new Error('the fixtures no longer include the booking form');
    const store = createAuthoringStore(found.document);
    const outcome = commandsForInspectorChange(
      store.getState().document,
      {
        kind: 'validation',
        draft: {
          fieldId: 'f_attendees',
          operator: 'greater_than',
          value: 'not a number',
          secondValue: '',
          values: '',
          pattern: '',
          severity: 'block',
          messageByLocale: { en: 'Too few people.' },
        },
      },
      'en',
    );
    expect(outcome.commands).toHaveLength(0);
    expect(outcome.note).toBeDefined();
  });
});

describe('the Checks tab’s new check', () => {
  it('writes a rule the Checks list shows', () => {
    const { container } = render(<App />);
    fireEvent.click(document.querySelector('[data-template="intake_request"]') as Element);
    const checksTab = [...document.querySelectorAll('[role="tab"]')].find(
      (tab) => tab.textContent === 'Checks',
    );
    if (checksTab === undefined) throw new Error('the Checks tab is missing');
    fireEvent.mouseDown(checksTab);

    // The check template is the builder's own value editor; the page has no second one.
    fireEvent.change(container.querySelector('#new-rule-template') as Element, {
      target: { value: 'check' },
    });
    const editor = container.querySelector('.axb-validation');
    expect(editor).not.toBeNull();
    fireEvent.change(editor?.querySelector('select[id$="-operator"]') as Element, {
      target: { value: 'equals' },
    });
    fireEvent.change(container.querySelector('#new-rule-message') as Element, {
      target: { value: 'The name must be Ada.' },
    });
    fireEvent.change(within(editor as HTMLElement).getByLabelText('Value'), {
      target: { value: 'Ada' },
    });

    const add = within(container.querySelector('[data-rule-builder]') as HTMLElement).getByRole(
      'button',
      { name: 'Add check' },
    );
    fireEvent.click(add);

    expect(container.querySelector('[data-refusal]')).toBeNull();
    const doc = draft();
    const rule = (doc.rules ?? []).at(-1);
    expect(rule?.fieldId).toBe('f_requester_name');
    expect(rule?.expr).toContain('f_requester_name');
    expect(doc.messages[String(rule?.messageKey)]?.['en']).toBe('The name must be Ada.');
    const listed = container.querySelector(
      `[data-rule-list] [data-rule="${String(rule?.ruleId)}"]`,
    );
    expect(listed?.textContent).toContain(String(rule?.messageKey));
    expect(buildDocument(doc).ok).toBe(true);
  });

  it('rejects an unhandled inspector change kind exhaustively instead of falling back', () => {
    const unknownChange = JSON.parse('{"kind":"unsupported_future_change"}');
    expect(() => commandsForInspectorChange(template(), unknownChange, 'en')).toThrow();
  });
});

/** Opens the fixture that declares every chrome language. */
function openFeedbackSurvey(): HTMLElement {
  const view = render(<App />);
  fireEvent.click(screen.getByRole('button', { name: 'Feedback survey (4 languages)' }));
  return view.container;
}

/** Switches the page, and so the language it writes declarations in, to `locale`. */
function speak(locale: string): void {
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preview' }), { button: 0 });
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Language' })).getByText(locale));
}

/** Selects one question in the canvas by its id. */
function selectQuestion(container: HTMLElement, fieldId: string): void {
  const label = container.querySelector(`[data-question-row="${fieldId}"] .studio-row__label`);
  if (label === null) throw new Error(`the canvas shows no row for ${fieldId}`);
  fireEvent.click(label);
}

/** The rail, which the tray is another aside beside. */
function rail(): HTMLElement {
  const found = document.querySelector<HTMLElement>('[data-region="rail"]');
  if (found === null) throw new Error('the rail is not mounted');
  return found;
}

describe('the sentences a rail edit mints', () => {
  it('writes the required sentence in the document’s default language', () => {
    const container = openFeedbackSurvey();
    selectQuestion(container, 'f_comment');
    fireEvent.click(within(rail()).getByLabelText(studioCopy('en').rail.required));

    expect(container.querySelector('[data-refusal]')).toBeNull();
    expect(draft().messages['f_comment.required']?.['en']).toBe('This field is required.');
  });

  it('writes the required sentence in the language the declaration is written in', () => {
    const container = openFeedbackSurvey();
    speak('es');
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preguntas' }), { button: 0 });
    selectQuestion(container, 'f_comment');
    fireEvent.click(within(rail()).getByLabelText(studioCopy('es').rail.required));

    expect(container.querySelector('[data-refusal]')).toBeNull();
    const written = draft();
    expect(written.messages['f_comment.required']?.['es']).toBe('Este campo es obligatorio.');
    // The default language has no sentence yet, which the translation panel states as a gap: a
    // Spanish edit states Spanish text, never English text wearing a Spanish tag.
    expect(written.messages['f_comment.required']?.['en']).toBeUndefined();
    expect(JSON.stringify(written)).not.toContain('This field is required.');
  });

  it('keeps generated content in the document language when the page still speaks a removed locale', async () => {
    const container = openFeedbackSurvey();
    speak('es');
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Código' }), { button: 0 });
    const current = draft();
    const withoutSpanish: AuthoringDocument = {
      ...current,
      ...(current.locales === undefined
        ? {}
        : { locales: current.locales.filter((locale) => locale !== 'es') }),
      messages: Object.fromEntries(
        Object.entries(current.messages).map(([key, entry]) => [
          key,
          Object.fromEntries(Object.entries(entry).filter(([locale]) => locale !== 'es')),
        ]),
      ),
    };
    await replaceSourceEditorText(JSON.stringify(withoutSpanish));
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar cambios' }));
    expect(container.querySelector('[data-source-status="applied"]')).not.toBeNull();

    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preguntas' }), { button: 0 });
    selectQuestion(container, 'f_comment');
    fireEvent.click(within(rail()).getByLabelText(studioCopy('es').rail.required));

    expect(container.querySelector('[data-refusal]')).toBeNull();
    const written = draft();
    expect(written.messages['f_comment.required']?.['en']).toBe('This field is required.');
    expect(written.messages['f_comment.required']?.['es']).toBeUndefined();
  });

  it('explains a refused choice removal in the language of the page', () => {
    const container = openFeedbackSurvey();
    speak('es');
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preguntas' }), { button: 0 });
    selectQuestion(container, 'f_priorities');

    // A choice a record may already hold cannot be retired from here; the store says so, and the
    // sentence the author reads about it is the page's own language rather than English.
    const choices = screen.getByLabelText(studioCopy('es').fields.options);
    fireEvent.change(choices, { target: { value: 'Velocidad\nClaridad' } });
    fireEvent.blur(choices);

    expect(container.querySelector('[data-refusal]')).toBeNull();
    expect(container.querySelector('[data-inspector-note]')?.textContent).toBe(
      'Una opción que un registro ya puede guardar no se puede quitar aquí. Retírala en su lugar.',
    );
  });
});
