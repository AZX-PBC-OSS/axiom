// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.js';
import type { AuthoringDocument, PreviewSuccess } from '@azx-pbc/axiom-builder';
import { compilePreview, createEmptySchema } from '@azx-pbc/axiom-builder';
import { StudioPreview } from '../preview-pane.js';
import { multiColumnRequest } from '../fixtures/multi-column-request.js';
import { multiLocaleFeedback } from '../fixtures/multi-locale-feedback.js';
import { buildDraft, publishDraft, reviewedDocument } from '../studio/publish.js';
import { capture, importJsonSuite, replay } from '../studio/scenarios.js';
import { PublishPanel } from '../publish-panel.js';
import { StudioCopyContext, studioCopy } from '../copy.js';
import { replaceSourceEditorText, sourceEditorText } from './support/source-editor.js';

/**
 * Mounted assertions over the studio's real form and page wiring.
 *
 * The headless fixture loop lives in `studio.e2e.test.ts`. This file mounts the React bindings and
 * page because a preview nobody renders is not a preview: labels come from the handle's own
 * catalogue, writes reach capture and publish, and locale, rule and fixture changes open the right
 * session.
 */

afterEach(cleanup);

// The studio autosaves to the real localStorage; a case's edits must not reopen in the next.
beforeEach(() => {
  globalThis.localStorage.clear();
});

/** One draft's live preview, refusing a fixture the builder cannot preview at all. */
function previewOf(document: AuthoringDocument, locale?: string): PreviewSuccess {
  const preview = compilePreview(document, locale === undefined ? {} : { locale });
  if (!preview.ok) {
    throw new Error(`the fixture produced no preview: ${JSON.stringify(preview.diagnostics)}`);
  }
  return preview;
}

/** The English fixture the page tests drive; its one declared locale is complete. */
const document = multiColumnRequest;

describe('the studio preview', () => {
  it('keeps a string checkbox host-owned instead of writing a boolean into it', () => {
    const stringCheckbox = {
      schemaId: 'string_checkbox',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_note',
          primitive: 'string',
          control: 'checkbox',
          labelKey: 'field.f_note',
        },
      ],
      layout: [{ kind: 'field', fieldId: 'f_note' }],
      messages: { 'field.f_note': { en: 'Note' } },
    } satisfies AuthoringDocument;
    const draft = previewOf(stringCheckbox);
    const { container } = render(
      <StudioPreview
        document={stringCheckbox}
        initialValues={{ f_note: 'yes' }}
        locale="en"
        onValueChange={() => undefined}
        preview={draft}
      />,
    );

    expect(container.querySelector('[data-preview-host-control="f_note"]')).not.toBeNull();
    expect(screen.queryByLabelText('Note')).toBeNull();
  });

  it('reads and writes boolean option codes as booleans', () => {
    const booleanDocument = {
      schemaId: 'boolean_choice',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_agree',
          primitive: 'boolean',
          control: 'select',
          labelKey: 'field.f_agree',
          options: [
            { code: 'true', labelKey: 'option.yes' },
            { code: 'false', labelKey: 'option.no' },
          ],
        },
      ],
      layout: [{ kind: 'field', fieldId: 'f_agree' }],
      messages: {
        'field.f_agree': { en: 'Agree' },
        'option.yes': { en: 'Yes' },
        'option.no': { en: 'No' },
      },
    } satisfies AuthoringDocument;
    const draft = previewOf(booleanDocument);
    let observed: unknown;
    render(
      <StudioPreview
        document={booleanDocument}
        initialValues={{ f_agree: true }}
        locale="en"
        onValueChange={(_fieldId, value) => {
          observed = value;
        }}
        preview={draft}
      />,
    );

    const choice = screen.getByLabelText('Agree');
    expect(choice).toHaveProperty('value', 'true');
    fireEvent.change(choice, { target: { value: 'false' } });
    expect(observed).toBe(false);
  });

  it('previews masked, read-only and withheld principals without exposing the entered value', () => {
    const draft = previewOf(document);
    const { container } = render(
      <StudioPreview
        document={document}
        initialValues={{ f_request_title: 'A private request', f_quantity: 2 }}
        locale="en"
        onValueChange={() => undefined}
        preview={draft}
      />,
    );

    const principal = screen.getByRole('combobox', { name: 'Preview as' });
    fireEvent.change(principal, { target: { value: 'read_only' } });
    const readOnly = screen.getByLabelText('What is being requested?') as HTMLInputElement;
    expect(readOnly.value).toBe('A private request');
    expect(readOnly.readOnly).toBe(true);

    fireEvent.change(principal, { target: { value: 'masked' } });
    const masked = screen.getByLabelText('What is being requested?') as HTMLInputElement;
    expect(masked.value).toBe('••••');
    expect(masked.value).not.toContain('A private request');

    fireEvent.change(principal, { target: { value: 'withheld' } });
    expect(container.querySelector('[data-preview-binding="f_request_title"]')).toBeNull();
    expect(container.textContent).not.toContain('A private request');
  });

  it('renders the live preview through the React bindings and shows a rule failure as it is typed', () => {
    const draft = previewOf(document);

    const { container, rerender } = render(
      <StudioPreview
        document={document}
        initialValues={{}}
        locale="en"
        onValueChange={() => undefined}
        preview={draft}
      />,
    );

    expect(container.querySelector('[data-studio-preview="live"]')).not.toBeNull();
    expect(screen.getByLabelText('What is being requested?')).toBeDefined();
    expect(screen.getByLabelText('Quantity')).toBeDefined();
    expect(screen.getByLabelText('Category')).toBeDefined();
    const describedBy = screen
      .getByLabelText('Category')
      .getAttribute('aria-describedby')
      ?.split(/\s+/)
      .filter((id) => id !== '');
    for (const id of describedBy ?? []) {
      expect(container.querySelector(`[id="${id}"]`)).not.toBeNull();
    }
    // The option labels are the draft's own catalogue entries, not the codes.
    expect(screen.getByRole('option', { name: 'Standard' })).toBeDefined();
    expect(screen.getByRole('option', { name: 'Urgent' })).toBeDefined();

    // A blocking `validate` rule reports as the value is typed, in the message the document
    // declares for it: once beside the control it belongs to, and once in the announced summary
    // at the top of the preview.
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '0' } });
    expect(screen.getAllByText('The quantity must be at least one.')).toHaveLength(2);
    const alert = screen.getByRole('alert');
    expect(within(alert).getByText('Quantity')).toBeDefined();
    expect(within(alert).getByText('The quantity must be at least one.')).toBeDefined();

    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '2' } });
    expect(screen.queryByText('The quantity must be at least one.')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();

    // An edit in the editor produces a new preview. The pane must mount a new session for it,
    // because a provider refuses a different draft, and the new label must be the one the author
    // wrote.
    const quantity = document.messages['field.f_quantity'] ?? {};
    const edited = {
      ...document,
      fields: document.fields.map((field) =>
        field.fieldId === 'f_quantity'
          ? { ...field, descriptionKey: 'field.f_quantity.description' }
          : field,
      ),
      messages: {
        ...document.messages,
        'field.f_quantity': {
          ...quantity,
          en: 'How many are needed?',
          es: '¿Cuántos se necesitan?',
        },
        'field.f_quantity.description': {
          en: 'Count each item once.',
          es: 'Cuente cada artículo una vez.',
        },
      },
    };
    rerender(
      <StudioPreview
        document={edited}
        initialValues={{ f_quantity: 2 }}
        locale="en"
        onValueChange={() => undefined}
        preview={previewOf(edited)}
      />,
    );
    const editedControl = screen.getByLabelText('How many are needed?');
    expect(editedControl).toBeDefined();
    const descriptionId = editedControl.getAttribute('aria-describedby');
    expect(descriptionId).not.toBeNull();
    expect(container.querySelector(`[id="${descriptionId ?? ''}"]`)?.textContent).toBe(
      'Count each item once.',
    );
  });

  it('announces a required field’s failure in words, not an empty description', () => {
    const requiredDocument = {
      schemaId: 'required_empty',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_quantity',
          primitive: 'integer',
          control: 'integer',
          labelKey: 'field.f_quantity',
        },
      ],
      layout: [{ kind: 'field', fieldId: 'f_quantity' }],
      rules: [
        {
          ruleId: 'r_quantity_required',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_quantity',
          evaluateOn: 'client',
          expr: 'true',
        },
      ],
      messages: { 'field.f_quantity': { en: 'Quantity' } },
    } satisfies AuthoringDocument;
    const draft = previewOf(requiredDocument);
    const { container } = render(
      <StudioPreview
        document={requiredDocument}
        initialValues={{}}
        locale="en"
        onValueChange={() => undefined}
        preview={draft}
      />,
    );

    // A required binding nobody has visited is not announced yet; leaving it is the visit that
    // reveals the failure the record already holds.
    fireEvent.blur(screen.getByLabelText('Quantity'));

    const control = screen.getByLabelText('Quantity');
    expect(control.getAttribute('aria-invalid')).toBe('true');
    // The description the control points at is the only text a screen reader has for the failure;
    // an empty one announces an invalid field and no reason for it.
    const described = describedText(container, control);
    expect(described).not.toBe('');
    expect(described).toContain('Quantity');
  });

  it('changes locale without remounting the preview session', () => {
    const { rerender } = render(
      <StudioPreview
        document={multiLocaleFeedback}
        initialValues={{}}
        locale="en"
        onValueChange={() => undefined}
        preview={previewOf(multiLocaleFeedback)}
      />,
    );
    const control = screen.getByLabelText('How was your experience?');
    control.focus();
    expect(globalThis.document.activeElement).toBe(control);

    rerender(
      <StudioPreview
        document={multiLocaleFeedback}
        initialValues={{}}
        locale="es"
        onValueChange={() => undefined}
        preview={previewOf(multiLocaleFeedback, 'es')}
      />,
    );

    // The same control, reading the survey's own Spanish catalogue: the preview carries the one
    // language it was asked for, so the switch is the renderer choosing a locale, not a
    // translation step. Keeping focus proves the locale did not remount the session.
    expect(screen.getByLabelText('¿Cómo fue su experiencia?')).toBe(control);
    expect(globalThis.document.activeElement).toBe(control);
  });

  it('repaints repeating-record status in the new locale without stealing focus', () => {
    const repeatingDocument = {
      schemaId: 'row_status_locale',
      schemaVersion: 1,
      exprVersion: 1,
      defaultLocale: 'en',
      locales: ['en', 'es'],
      fields: [
        {
          fieldId: 'f_lines',
          primitive: 'array',
          labelKey: 'field.f_lines',
          rowKey: { mode: 'assigned' as const },
          fields: [
            {
              fieldId: 'f_label',
              primitive: 'string',
              control: 'text',
              labelKey: 'field.f_label',
            },
          ],
        },
      ],
      layout: [{ kind: 'field', fieldId: 'f_lines' }],
      messages: {
        'field.f_lines': { en: 'Lines', es: 'Líneas' },
        'field.f_label': { en: 'Label', es: 'Etiqueta' },
      },
    } satisfies AuthoringDocument;
    const surface = (locale: string) => (
      <div>
        <nav aria-label="Language">
          <button type="button" data-test-language={locale}>
            {locale}
          </button>
        </nav>
        <StudioPreview
          document={repeatingDocument}
          initialValues={{}}
          locale={locale}
          onValueChange={() => undefined}
          preview={previewOf(repeatingDocument, locale)}
        />
      </div>
    );
    const rowStatus = (): string | undefined =>
      globalThis.document.querySelector('[data-rows-status]')?.textContent ?? undefined;

    const view = render(surface('en'));
    fireEvent.click(screen.getByRole('button', { name: studioCopy('en').form.addRow() }));
    expect(rowStatus()).toBe(studioCopy('en').preview.rowAdded(1, 1));

    // Focus sits on the language bar before the repaint, where a real click lands.
    const languageButton = view.container.querySelector<HTMLButtonElement>('[data-test-language]');
    languageButton?.focus();
    expect(globalThis.document.activeElement).toBe(languageButton);

    view.rerender(surface('es'));
    expect(rowStatus()).toBe(studioCopy('es').preview.rowAdded(1, 1));
    expect(globalThis.document.activeElement).toBe(languageButton);

    // Removing the row in English and repainting to Spanish also updates the live status sentence.
    view.rerender(surface('en'));
    fireEvent.click(screen.getByRole('button', { name: /^Remove row/u }));
    expect(rowStatus()).toBe(studioCopy('en').form.rowRemoved(0));

    view.rerender(surface('es'));
    expect(rowStatus()).toBe(studioCopy('es').form.rowRemoved(0));
  });

  it('repaints a control write refusal in the new locale without remounting', () => {
    const signatureDocument = {
      schemaId: 'signature_refusal_locale',
      schemaVersion: 1,
      exprVersion: 1,
      defaultLocale: 'en',
      locales: ['en', 'es'],
      fields: [
        { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.f_note' },
        {
          fieldId: 'f_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_note'],
          labelKey: 'field.f_sig',
        },
      ],
      layout: [
        { kind: 'field', fieldId: 'f_note' },
        { kind: 'field', fieldId: 'f_sig' },
      ],
      messages: {
        'field.f_note': { en: 'Note', es: 'Nota' },
        'field.f_sig': { en: 'Signature', es: 'Firma' },
      },
    } satisfies AuthoringDocument;
    const { rerender } = render(
      <StudioPreview
        document={signatureDocument}
        initialValues={{}}
        locale="en"
        onValueChange={() => undefined}
        preview={previewOf(signatureDocument, 'en')}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', { name: studioCopy('en').form.captureSignature('Signature') }),
    );
    expect(screen.getByText(studioCopy('en').form.writeRefused())).toBeDefined();

    rerender(
      <StudioPreview
        document={signatureDocument}
        initialValues={{}}
        locale="es"
        onValueChange={() => undefined}
        preview={previewOf(signatureDocument, 'es')}
      />,
    );
    expect(screen.getByText(studioCopy('es').form.writeRefused())).toBeDefined();
  });

  it('names a stale preview as the last one that compiled, not the current draft', () => {
    // Removing every field leaves rules that name the removed questions, so no preview compiles
    // while the previous one survives beside it: the pane must show that older form and say so,
    // not pass the edits off as current.
    const built = previewOf(document);
    const emptied: AuthoringDocument = { ...document, fields: [], layout: [] };
    const draft = compilePreview(emptied);
    if (draft.ok) throw new Error('the emptied fixture still compiled a preview');
    expect(draft.diagnostics.length).toBeGreaterThan(0);
    const { container } = render(
      <StudioPreview
        document={emptied}
        fallback={built}
        initialValues={{}}
        locale="en"
        onValueChange={() => undefined}
        preview={draft}
      />,
    );
    expect(container.querySelector('[data-studio-preview="stale"]')).not.toBeNull();
    expect(
      screen.getByText(
        'Showing the last version that built. Your latest edits are not in this preview.',
      ),
    ).toBeDefined();
    // The compiler's own reasons sit beside the form they kept off the screen.
    const diagnostics = container.querySelector('[data-draft-diagnostics]');
    expect(diagnostics?.querySelectorAll('[data-diagnostic]').length).toBe(
      draft.diagnostics.length,
    );
  });

  it('reads and prints a buffered number in the preview locale', () => {
    const moneyDocument = {
      schemaId: 'localized_money',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en', 'de'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_price',
          primitive: 'money',
          control: 'money',
          currency: 'EUR',
          scale: 2,
          labelKey: 'field.f_price',
        },
      ],
      layout: [{ kind: 'field', fieldId: 'f_price' }],
      messages: { 'field.f_price': { en: 'Price', de: 'Preis' } },
    } satisfies AuthoringDocument;
    const draft = previewOf(moneyDocument, 'de');
    let observed: unknown;
    render(
      <StudioPreview
        document={moneyDocument}
        initialValues={{ f_price: { minor: '1234567', currency: 'EUR', scale: 2 } }}
        locale="de"
        onValueChange={(_fieldId, value) => {
          observed = value;
        }}
        preview={draft}
      />,
    );

    const amount = screen.getByLabelText('Preis');
    // The entry prints the committed amount in the preview's marks, not the canonical wire text.
    expect(amount).toHaveProperty('value', '12.345,67');

    fireEvent.change(amount, { target: { value: '23.456,78' } });
    expect(observed).toEqual({ minor: '2345678', currency: 'EUR', scale: 2 });
  });

  it('restates a German whole-number percentage refusal with percentage wording rather than integer wording', () => {
    const percentageDocument = {
      schemaId: 'studio_de_percentage',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en', 'de'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_share',
          primitive: 'integer',
          control: 'percentage',
          labelKey: 'field.f_share',
        },
      ],
      layout: [{ kind: 'field', fieldId: 'f_share' }],
      messages: { 'field.f_share': { en: 'Share', de: 'Anteil' } },
    } satisfies AuthoringDocument;
    const draft = previewOf(percentageDocument, 'de');
    const { container } = render(
      <StudioCopyContext.Provider value={studioCopy('de')}>
        <StudioPreview
          document={percentageDocument}
          initialValues={{}}
          locale="de"
          onValueChange={() => undefined}
          preview={draft}
        />
      </StudioCopyContext.Provider>,
    );

    const input = screen.getByRole('textbox', { name: 'Anteil %' });
    fireEvent.change(input, { target: { value: '1,5' } });

    const expectedPercentage = studioCopy('de').form.buffer(
      'buffer.percentage.no_point',
      undefined,
    );
    const integerSentence = studioCopy('de').form.buffer('buffer.integer.no_point', undefined);
    expect(expectedPercentage).not.toBe(integerSentence);
    expect(describedText(container, input)).toContain(expectedPercentage);
    expect(describedText(container, input)).not.toContain(integerSentence);
  });

  it('states why a draft no preview has ever shown cannot be painted', () => {
    // The studio's own starting point: an empty document compiles to nothing at all, and a
    // session that has never previewed has no older form to fall back to. The pane names the
    // work outstanding and the compiler's own finding rather than showing a blank form.
    const empty = createEmptySchema({
      schemaId: 'studio_empty',
      defaultLocale: 'en',
      locales: ['en', 'es'],
    });
    const draft = compilePreview(empty);
    expect(draft.ok).toBe(false);
    const { container } = render(
      <StudioPreview
        document={empty}
        initialValues={{}}
        locale="en"
        onValueChange={() => undefined}
        preview={draft}
      />,
    );
    expect(container.querySelector('[data-studio-preview="opaque"]')).not.toBeNull();
    expect(screen.getByText('This form is not finished. 1 problem needs fixing.')).toBeDefined();
    expect(container.querySelector('[data-diagnostic]')?.textContent ?? '').toContain(
      'at least 1 entry',
    );
  });
});

describe('the studio page', () => {
  it('offers a choice domain for a chooser, and none for a text field', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Multi-column request' }));

    fireEvent.click(screen.getByRole('button', { name: /^Single choice/ }));
    // The tray adds the declaration and opens the rail on it; the choice domain is a rail row.
    expect(screen.getByLabelText('Choices, one per line')).toBeDefined();

    // A text field has no domain to state, so its rail carries no such row.
    fireEvent.click(screen.getByRole('button', { name: /^Short text/ }));
    expect(screen.queryByLabelText('Choices, one per line')).toBeNull();
  });

  it('opens on the template gallery, then a fixture, without a stale session', () => {
    const { container } = render(<App />);

    expect(screen.getByRole('heading', { name: 'Admin Studio' })).toBeDefined();
    // The first open is the gallery; the fixture is one choice from it.
    expect(screen.getByRole('heading', { name: 'Start from a template' })).toBeDefined();
    expect(container.querySelector('article')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Time-window booking' }));
    expect(screen.getByRole('heading', { name: 'Time-window booking' })).toBeDefined();
    // The fixture carries all the text it declares, so the pane opens on its own live form.
    expect(container.querySelector('[data-studio-preview="live"]')).not.toBeNull();
    expect(globalThis.document.querySelector('[data-outstanding]')?.textContent).toBe(
      'Every sentence has a translator’s text.',
    );

    // Back to the gallery is the settings menu's last action, not a header pill.
    fireEvent.keyDown(screen.getByRole('button', { name: 'Settings' }), { key: 'Enter' });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Back to templates' }));
    fireEvent.click(screen.getByRole('button', { name: 'Multi-column request' }));
    expect(screen.getByRole('heading', { name: 'Multi-column request' })).toBeDefined();
    expect(screen.queryByRole('heading', { name: 'Time-window booking' })).toBeNull();
  });
});

describe('fixture previews', () => {
  it('keeps the mounted control, its focus and the record when the preview locale changes', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Feedback survey (4 languages)' }));
    fireEvent.change(screen.getByLabelText('How was your experience?'), {
      target: { value: '2' },
    });
    const comment = screen.getByLabelText('What went wrong?');
    fireEvent.change(comment, { target: { value: 'The follow-up was slow.' } });
    comment.focus();

    const languages = screen.getByRole('navigation', { name: 'Language' });
    fireEvent.click(within(languages).getByRole('button', { name: 'es' }));

    // The survey's own Spanish catalogue supplies the label, and the control is the same DOM
    // node still holding focus and the record: a language change repaints the mounted form in
    // place instead of tearing the session down and building a second one.
    const repainted = screen.getByLabelText('¿Qué salió mal?');
    expect(repainted).toBe(comment);
    expect(globalThis.document.activeElement).toBe(comment);
    expect(repainted).toHaveProperty('value', 'The follow-up was slow.');
  });

  it('clears a submitted note when the preview changes language', () => {
    const es = studioCopy('es');
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Feedback survey (4 languages)' }));
    fireEvent.change(screen.getByLabelText('How was your experience?'), {
      target: { value: '2' },
    });
    const note = (): Element | null =>
      globalThis.document.querySelector('[data-preview-submit-note]');
    fireEvent.click(screen.getByRole('button', { name: 'Test submit' }));
    expect(note()?.textContent).toBe('The form can be submitted as it stands.');

    const languages = screen.getByRole('navigation', { name: 'Language' });
    fireEvent.click(within(languages).getByRole('button', { name: 'es' }));

    // The note was written in the language the reader then left, so the repainted preview states
    // none rather than keeping an English sentence under the Spanish form.
    expect(note()?.textContent).toBe('');
    expect(screen.getByText(es.preview.ready)).toBeDefined();
  });

  it('keeps the inspected principal across a locale change and resets it on a draft edit', () => {
    const es = studioCopy('es');
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Feedback survey (4 languages)' }));
    fireEvent.change(screen.getByLabelText('How was your experience?'), {
      target: { value: '2' },
    });
    fireEvent.change(screen.getByLabelText('What went wrong?'), {
      target: { value: 'The follow-up was slow.' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Preview as' }), {
      target: { value: 'masked' },
    });
    expect(screen.getByLabelText('What went wrong?')).toHaveProperty('value', '••••');

    const languages = screen.getByRole('navigation', { name: 'Language' });
    fireEvent.click(within(languages).getByRole('button', { name: 'es' }));

    // The language is a repaint of the same session, so the principal the author is inspecting
    // survives it: the Spanish form is still the masked reading of the record.
    expect(screen.getByRole('combobox', { name: es.preview.principal })).toHaveProperty(
      'value',
      'masked',
    );
    expect(screen.getByLabelText('¿Qué salió mal?')).toHaveProperty('value', '••••');

    // A draft edit is a different set of declarations, so the pane starts over at the author.
    fireEvent.mouseDown(screen.getByRole('tab', { name: es.section.fields }), { button: 0 });
    const row = globalThis.document.querySelector(
      '[data-question-row="f_score"] .studio-row__label',
    );
    if (row === null) throw new Error('the survey lists no score question');
    fireEvent.click(row);
    const rail = screen.getByRole('complementary', { name: es.rail.selectedQuestion });
    const question = within(rail).getByRole('textbox', { name: es.rail.question });
    fireEvent.change(question, { target: { value: 'How was it?' } });
    fireEvent.blur(question);

    fireEvent.mouseDown(screen.getByRole('tab', { name: es.section.preview }), { button: 0 });
    expect(screen.getByRole('combobox', { name: es.preview.principal })).toHaveProperty(
      'value',
      'author',
    );
    expect(screen.getByLabelText('¿Qué salió mal?')).toHaveProperty(
      'value',
      'The follow-up was slow.',
    );
  });

  it('opens the offline fixture with its assigned attachment array', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Offline assessment' }));

    expect(container.querySelector('[data-studio-preview="live"]')).not.toBeNull();
    expect(screen.getByLabelText('Reading')).toBeDefined();
    expect(screen.getAllByText('Photographs').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Signature').length).toBeGreaterThan(0);
  });

  it('fills the Likert scale and drives the feedback branch', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Feedback survey (4 languages)' }));

    const score = screen.getByLabelText('How was your experience?');
    expect(screen.getByLabelText('How likely are you to recommend us?')).toBeDefined();
    fireEvent.change(score, { target: { value: '1' } });
    expect(screen.getByLabelText('What went wrong?')).toBeDefined();
    fireEvent.change(score, { target: { value: '4' } });
    expect(screen.queryByLabelText('What went wrong?')).toBeNull();
    // Clearing a required answer leaves the form undecided, and readiness now says so: the
    // preview states it is not ready rather than claiming it is. Filling it again restores.
    fireEvent.change(score, { target: { value: '' } });
    expect(container.querySelector('[data-preview-ready="false"]')).not.toBeNull();
    fireEvent.change(score, { target: { value: '4' } });
    expect(container.querySelector('[data-preview-ready="true"]')).not.toBeNull();
  });
});

describe('the capture questions', () => {
  it('adds a barcode and a recording from the tray and exercises both in the preview', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Time-window booking' }));
    fireEvent.click(screen.getByRole('button', { name: 'Barcode' }));
    fireEvent.click(screen.getByRole('button', { name: 'Audio recording' }));

    fireEvent.click(screen.getByRole('tab', { name: 'Preview' }));
    const barcode = container.querySelector<HTMLInputElement>(
      '[data-preview-binding="f_barcode"] input',
    );
    if (barcode === null) throw new Error('the barcode field painted no input');
    // The tile's own preview action: the studio has no scanner, so the demonstration writes the
    // code a site author would read off a label through the same binding the keyboard writes.
    fireEvent.click(screen.getByRole('button', { name: 'Scan barcode for Barcode' }));
    expect(barcode.value).toBe('TRF-2026-0142');

    // The recording tile narrowed the capture to audio, so the stand-in the preview commits is
    // the media type the declaration admits rather than a photo it would refuse.
    fireEvent.click(screen.getByRole('button', { name: 'Attach file' }));
    const captured = container.querySelector('[data-preview-binding="f_audio_recording"] output');
    expect(captured?.textContent).toContain('M4A');

    // A masked capture still has a value the reader may not inspect; the preview must not paint
    // that state as an absent answer.
    fireEvent.change(screen.getByRole('combobox', { name: 'Preview as' }), {
      target: { value: 'masked' },
    });
    expect(
      container.querySelector('[data-preview-binding="f_audio_recording"] output')?.textContent,
    ).toBe('••••');
  });
});

describe('scenario import and publishing', () => {
  it('keeps a completed run note in the selected locale', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Feedback survey (4 languages)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save these answers as a test' }));
    expect(container.querySelector('[data-run-note]')?.textContent).toBe('Test saved.');

    fireEvent.click(screen.getByRole('button', { name: 'es' }));
    expect(container.querySelector('[data-run-note]')?.textContent).toBe('Prueba guardada.');
  });

  it('captures the record the author filled in the live preview', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Multi-column request' }));
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save these answers as a test' }));

    const suiteText = container.querySelector<HTMLTextAreaElement>('#suite-text')?.value ?? '';
    const parsed = importJsonSuite(suiteText);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
    expect(parsed.suite.scenarios[0]?.input.values).toEqual({ f_quantity: 2 });
  });

  it('keeps a partial number out of the record until the entry completes', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Multi-column request' }));
    const quantity = screen.getByLabelText('Quantity');
    fireEvent.change(quantity, { target: { value: '-' } });
    expect(quantity).toHaveProperty('value', '-');
    fireEvent.click(screen.getByRole('button', { name: 'Save these answers as a test' }));

    let suiteText = container.querySelector<HTMLTextAreaElement>('#suite-text')?.value ?? '';
    let parsed = importJsonSuite(suiteText);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
    expect(parsed.suite.scenarios[0]?.input.values).toEqual({});

    fireEvent.change(quantity, { target: { value: '-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save these answers as a test' }));
    suiteText = container.querySelector<HTMLTextAreaElement>('#suite-text')?.value ?? '';
    parsed = importJsonSuite(suiteText);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
    expect(parsed.suite.scenarios[0]?.input.values).toEqual({ f_quantity: -1 });
  });

  it('explains why a numeric entry was refused', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Multi-column request' }));

    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '1.5' } });

    const quantity = screen.getByLabelText('Quantity');
    expect(quantity).toHaveProperty('value', '1.5');
    expect(screen.getByText(/whole number has no decimal point/i)).toBeDefined();
    // The reason is associated with the control it refused, not only painted beside it.
    const describedBy = quantity.getAttribute('aria-describedby') ?? '';
    const refusal = describedBy
      .split(/\s+/)
      .map((id) => (id === '' ? null : container.querySelector(`[id="${id}"]`)))
      .find((element) => /whole number has no decimal point/i.test(element?.textContent ?? ''));
    expect((refusal?.textContent ?? '').length).toBeGreaterThan(0);
  });

  it('removes a cleared optional number from the captured record', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Multi-column request' }));
    const quantity = screen.getByLabelText('Quantity');
    fireEvent.change(quantity, { target: { value: '2' } });
    fireEvent.change(quantity, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save these answers as a test' }));

    const suiteText = container.querySelector<HTMLTextAreaElement>('#suite-text')?.value ?? '';
    const parsed = importJsonSuite(suiteText);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
    expect(parsed.suite.scenarios[0]?.input.values).toEqual({});
  });

  it('accumulates captures so both rule branches reach the publish gate', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Multi-column request' }));
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText('Requested budget'), { target: { value: '2000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save these answers as a test' }));
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Requested budget'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save these answers as a test' }));

    // Both rules are `>= 1` and `<= 1000`: the second record alone passes both, so a gate that
    // was ready here while the first capture was lost could only be reading one suite. The
    // FAIL branches exist only in the first capture, which is what makes this the accumulation
    // check rather than a claim about the sentence.
    expect(screen.getByText('Checked. Publishing will make this version live.')).toBeDefined();
  });

  it('asks for the evidence repairs only while the Publish tab is open, and writes them all at once', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Multi-column request' }));

    // The Publish panel stays mounted so a half-read checklist survives a tab switch, but the
    // repair walk is not asked for until the panel can show it: the hidden tab paints none.
    expect(container.querySelector('[data-publish]')).not.toBeNull();
    expect(container.querySelector('[data-evidence-repairs]')).toBeNull();
    expect(container.querySelector('[data-readiness]')?.getAttribute('data-readiness')).toBe(
      'not_ready',
    );
    expect(container.querySelector<HTMLButtonElement>('[data-publish-action]')?.disabled).toBe(
      true,
    );

    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Publish' }), { button: 0 });

    expect(container.querySelector('[data-evidence-repairs]')).not.toBeNull();
    expect(
      [...container.querySelectorAll('[data-evidence-repair] code')].map(
        (code) => code.textContent,
      ),
    ).toEqual(['r_quantity_positive', 'r_approval']);

    fireEvent.click(screen.getByRole('button', { name: 'Add all suggested cases' }));

    // Every branch now has an embedded case, so the walk has nothing to repair and the gate's
    // verdict, which the header badge and the publish action read, turns ready in the same edit.
    expect(container.querySelector('[data-evidence-repairs]')).toBeNull();
    expect(container.querySelector('[data-readiness]')?.getAttribute('data-readiness')).toBe(
      'ready',
    );
    expect(container.querySelector<HTMLButtonElement>('[data-publish-action]')?.disabled).toBe(
      false,
    );
  });

  it('publishes the edition a behaviour change must advance to', async () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Multi-column request' }));

    // Move one rule's behaviour without advancing the edition: the same change an author makes
    // by editing the sentence, stated through the source door the workspace already owns.
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Source' }), { button: 0 });
    await replaceSourceEditorText(sourceEditorText().replace('f_quantity >= 1', 'f_quantity >= 2'));
    fireEvent.click(screen.getByRole('button', { name: 'Apply changes' }));
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Questions' }), { button: 0 });

    // Both branches of the moved rule and of the gate beside it, captured from the live form.
    for (const [quantity, budget] of [
      ['0', '2000'],
      ['2', '100'],
    ] as const) {
      fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: quantity } });
      fireEvent.change(screen.getByLabelText('Requested budget'), { target: { value: budget } });
      fireEvent.click(screen.getByRole('button', { name: 'Save these answers as a test' }));
    }

    // The behaviour moved under a fixed edition, so the revision refuses and the header offers
    // the repair the refusal names: advance the edition, then publish the same draft.
    const bump = container.querySelector<HTMLButtonElement>('[data-bump-publish="2"]');
    expect(bump).not.toBeNull();
    if (bump === null) return;
    fireEvent.click(bump);

    expect(container.querySelector('[data-published-edition="2"]')).not.toBeNull();
    expect(container.querySelector<HTMLButtonElement>('[data-publish-action]')?.disabled).toBe(
      true,
    );
  });

  it('does not call a behaviour change ready when its revision is refused', async () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Multi-column request' }));

    // Move one rule's behaviour without advancing the edition: the same change an author makes
    // by editing the sentence, stated through the source door the workspace already owns.
    fireEvent.click(screen.getByRole('tab', { name: 'Source' }));
    const source = sourceEditorText();
    expect(source).toContain('f_quantity >= 1');
    await replaceSourceEditorText(source.replace('f_quantity >= 1', 'f_quantity >= 2'));
    fireEvent.click(screen.getByRole('button', { name: 'Apply changes' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Questions' }));

    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText('Requested budget'), { target: { value: '2000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save these answers as a test' }));
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Requested budget'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save these answers as a test' }));

    expect(
      screen.getByText('The change could not be checked. Fix the problem shown below.'),
    ).toBeDefined();
    expect(screen.queryByText('Checked. Publishing will make this version live.')).toBeNull();
    expect(container.querySelector('[data-publish="not-ready"]')).not.toBeNull();
  });

  it('does not call a revision ready while a recorded value still needs migration', () => {
    const published = buildDraft(document);
    if (!published.ok) throw new Error('the published fixture did not build');
    const changed = {
      ...document,
      schemaVersion: 2,
      fields: document.fields.map((field) =>
        field.fieldId === 'f_quantity'
          ? { ...field, primitive: 'decimal' as const, control: 'decimal' as const }
          : field,
      ),
    };
    const built = buildDraft(changed);
    if (!built.ok) throw new Error('the migrated fixture did not build');
    const targets = (built.schema.rules ?? []).map((rule) => ({
      kind: 'rule' as const,
      ruleId: rule.ruleId,
    }));
    const suites = [
      { f_quantity: '0', f_budget: 2000 },
      { f_quantity: '2', f_budget: 100 },
    ].map((values, index) => {
      const result = capture(
        built.schema,
        { values },
        { tier: 'server' },
        { scenarioId: `s_migration_${String(index)}`, targets },
      );
      if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
      return result.suite;
    });
    const attempt = publishDraft(changed, { suites });
    if (attempt.kind !== 'ready') throw new Error('the changed draft lacks executed evidence');
    const diff = reviewedDocument(changed, { published: published.schema }).diff;
    if (diff === undefined || diff.kind !== 'diff' || diff.diff.verdict !== 'requires-migration') {
      throw new Error('the changed primitive did not require migration');
    }

    const { container } = render(<PublishPanel attempt={attempt} diff={diff} />);
    expect(container.querySelector('[data-publish="not-ready"]')).not.toBeNull();
    expect(screen.queryByText('Checked. Publishing will make this version live.')).toBeNull();
  });

  it('publishes with the imported suite that just replayed successfully', () => {
    const built = buildDraft(document);
    if (!built.ok) throw new Error('the completed fixture did not build');
    const source = JSON.stringify({
      suiteVersion: 1,
      scenarios: [
        {
          scenarioId: 's_first',
          given: { values: { f_quantity: 0, f_budget: 2000 }, tier: 'server' },
          expect: {
            rules: [
              { ruleId: 'r_quantity_positive', outcome: 'FAIL' },
              { ruleId: 'r_approval', outcome: 'FAIL' },
            ],
          },
        },
        {
          scenarioId: 's_second',
          given: { values: { f_quantity: 2, f_budget: 100 }, tier: 'server' },
          expect: {
            rules: [
              { ruleId: 'r_quantity_positive', outcome: 'PASS' },
              { ruleId: 'r_approval', outcome: 'PASS' },
            ],
          },
        },
      ],
    });
    const parsed = importJsonSuite(source);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
    expect(replay(built.schema, parsed.suite).status).toBe('passed');

    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Multi-column request' }));
    expect(container.querySelector('[data-publish="not-ready"]')).not.toBeNull();
    fireEvent.change(screen.getByLabelText('Format'), { target: { value: 'json' } });
    fireEvent.change(screen.getByLabelText('Test file'), {
      target: { value: source },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Run the tests' }));

    expect(container.querySelector('[data-run-note]')?.textContent).toBe(
      'All tests passed: 2 test cases.',
    );
    expect(screen.getByText('Checked. Publishing will make this version live.')).toBeDefined();
  });
});

describe('the studio rule editor', () => {
  it('lists each declared rule as a sentence and shows the expression it stores', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Multi-column request' }));

    const list = container.querySelector('[data-rule-list]');
    expect(list).not.toBeNull();
    const quantity = list?.querySelector('[data-rule="r_quantity_positive"]');
    expect(quantity?.textContent ?? '').toContain('f_quantity >= 1');
    const approval = list?.querySelector('[data-rule="r_approval"]');
    expect(approval?.textContent ?? '').toContain('f_budget <= 1000');
  });

  it('builds a new rule from a template and commits it to the draft', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Multi-column request' }));

    const builder = container.querySelector('[data-rule-builder]');
    expect(builder).not.toBeNull();
    fireEvent.change(container.querySelector('#new-rule-template') as Element, {
      target: { value: 'require' },
    });
    fireEvent.change(container.querySelector('#new-rule-message') as Element, {
      target: { value: 'A quantity is required.' },
    });
    fireEvent.change(within(builder as HTMLElement).getByLabelText('Question'), {
      target: { value: 'f_quantity' },
    });
    fireEvent.change(within(builder as HTMLElement).getByLabelText('Check name (optional)'), {
      target: { value: 'r_quantity_required' },
    });
    fireEvent.click(within(builder as HTMLElement).getByRole('button', { name: 'Add check' }));

    expect(container.querySelector('[data-rule="r_quantity_required"]')).not.toBeNull();
    expect(container.querySelector('[data-refusal]')).toBeNull();
  });
});

describe('the studio catalogue', () => {
  it.each([
    ['en', 0, 0, 'Every sentence has a translator’s text.'],
    ['en', 1, 0, '1 sentence needs a translator.'],
    ['en', 0, 1, '1 copied sentence still needs a translator.'],
    ['es', 0, 0, 'Cada frase tiene el texto de un traductor.'],
    ['es', 1, 0, '1 frase necesita un traductor.'],
    ['es', 0, 1, '1 frase copiada todavía necesita un traductor.'],
    ['pt', 0, 0, 'Cada frase tem o texto de um tradutor.'],
    ['pt', 1, 0, '1 frase precisa de um tradutor.'],
    ['pt', 0, 1, '1 frase copiada ainda precisa de um tradutor.'],
    ['fr', 0, 0, 'Chaque phrase a le texte d’un traducteur.'],
    ['fr', 1, 0, '1 phrase a besoin d’un traducteur.'],
    ['fr', 0, 1, '1 phrase copiée a encore besoin d’un traducteur.'],
  ])(
    'selects the %s plural form for %i missing and %i copied',
    (locale, missing, copied, expected) => {
      expect(studioCopy(locale).translations.summary(missing, copied)).toBe(expected);
    },
  );

  it.each([
    ['en', 'passed', 'All tests passed: 1 test case.'],
    ['en', 'failed', 'Some tests failed: 1 test case.'],
    ['es', 'passed', 'Todas las pruebas pasaron: 1 caso de prueba.'],
    ['es', 'failed', 'Algunas pruebas fallaron: 1 caso de prueba.'],
    ['pt', 'passed', 'Todos os testes passaram: 1 caso de teste.'],
    ['pt', 'failed', 'Alguns testes falharam: 1 caso de teste.'],
    ['fr', 'passed', 'Tous les tests ont réussi : 1 cas de test.'],
    ['fr', 'failed', 'Certains tests ont échoué : 1 cas de test.'],
  ] as const)('localises a %s suite %s result', (locale, status, expected) => {
    expect(studioCopy(locale).scenarios.suiteStatus(status, 1)).toBe(expected);
  });

  it.each([
    [
      'en',
      'This form is not finished. 1 text needs a translation and 1 problem needs fixing.',
      'This form is not finished. 2 texts need a translation and 2 problems need fixing.',
    ],
    [
      'es',
      'Este formulario no está terminado: falta 1 texto por traducir y hay 1 problema que corregir.',
      'Este formulario no está terminado: faltan 2 textos por traducir y hay 2 problemas que corregir.',
    ],
    [
      'pt',
      'Este formulário não está terminado: falta 1 texto por traduzir e há 1 problema a corrigir.',
      'Este formulário não está terminado: faltam 2 textos por traduzir e há 2 problemas a corrigir.',
    ],
    [
      'fr',
      'Ce formulaire n’est pas terminé : 1 texte reste à traduire et 1 problème reste à corriger.',
      'Ce formulaire n’est pas terminé : 2 textes restent à traduire et 2 problèmes restent à corriger.',
    ],
  ])('pluralises the incomplete-draft sentence for %s', (locale, singular, plural) => {
    expect(studioCopy(locale).preview.draftIncomplete(1, 1)).toBe(singular);
    expect(studioCopy(locale).preview.draftIncomplete(2, 2)).toBe(plural);
  });

  it.each([
    ['en', 'The form has 1 problem that stops it.'],
    ['es', 'El formulario tiene 1 problema que lo impide.'],
    ['pt', 'O formulário tem 1 problema que o impede.'],
    ['fr', 'Le formulaire a 1 problème qui l’empêche.'],
  ])('uses the singular problem count for %s', (locale, expected) => {
    expect(studioCopy(locale).publish.doesNotBuild(1)).toBe(expected);
  });

  it.each([
    ['en', 'Quantity is required'],
    ['es', 'Quantity es obligatorio'],
    ['pt', 'Quantity é obrigatório'],
    ['fr', 'Quantity est obligatoire'],
  ])('states a required field in the %s catalogue', (locale, expected) => {
    expect(studioCopy(locale).form.required('Quantity')).toBe(expected);
  });

  it.each([
    ['masked', 'Quantity is hidden here.'],
    ['hidden', 'Quantity is not shown.'],
    ['write_only', 'You can add Quantity, but you cannot read it back.'],
    ['read_only', 'Quantity is not editable'],
    ['read_write', 'Quantity is not editable'],
  ] as const)('names the %s withholding as what it is', (access, expected) => {
    expect(studioCopy('en').form.notEditable('Quantity', access)).toBe(expected);
  });
});

describe('the preview layout', () => {
  it('moves to the next visible wizard step when the current one hides', () => {
    const wizardDocument = {
      schemaId: 'wizard_cursor',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_show', primitive: 'boolean', control: 'switch', labelKey: 'field.f_show' },
        { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.f_note' },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'layout.controls',
          children: [{ kind: 'field', fieldId: 'f_show' }],
        },
        {
          kind: 'wizard',
          children: [
            {
              kind: 'step',
              stepId: 'one',
              titleKey: 'layout.one',
              children: [{ kind: 'heading', titleKey: 'layout.one' }],
            },
            {
              kind: 'step',
              stepId: 'two',
              titleKey: 'layout.two',
              visibleWhen: 'f_show',
              children: [{ kind: 'heading', titleKey: 'layout.two' }],
            },
            {
              kind: 'step',
              stepId: 'three',
              titleKey: 'layout.three',
              children: [{ kind: 'field', fieldId: 'f_note' }],
            },
          ],
        },
      ],
      messages: {
        'field.f_show': { en: 'Show middle' },
        'field.f_note': { en: 'Note' },
        'layout.controls': { en: 'Controls' },
        'layout.one': { en: 'One' },
        'layout.two': { en: 'Two' },
        'layout.three': { en: 'Three' },
      },
    } satisfies AuthoringDocument;
    const draft = previewOf(wizardDocument);
    render(
      <StudioPreview
        document={wizardDocument}
        initialValues={{ f_show: true }}
        locale="en"
        onValueChange={() => undefined}
        preview={draft}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Two' }));
    expect(screen.getByRole('heading', { name: 'Two', level: 2 })).toBeDefined();
    fireEvent.click(screen.getByLabelText('Show middle'));
    expect(screen.getByRole('heading', { name: 'Three', level: 2 })).toBeDefined();
    expect(screen.queryByRole('heading', { name: 'One', level: 2 })).toBeNull();
  });

  it('localises collapse and wizard chrome with the rest of the preview', () => {
    const localisedLayout = {
      schemaId: 'localised_layout',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['es'],
      defaultLocale: 'es',
      fields: [
        { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.f_note' },
        { fieldId: 'f_other', primitive: 'string', control: 'text', labelKey: 'field.f_other' },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'layout.section',
          collapsible: true,
          children: [{ kind: 'field', fieldId: 'f_note' }],
        },
        {
          kind: 'wizard',
          children: [
            {
              kind: 'step',
              stepId: 'one',
              titleKey: 'layout.step',
              children: [{ kind: 'field', fieldId: 'f_other' }],
            },
          ],
        },
      ],
      messages: {
        'field.f_note': { es: 'Nota' },
        'field.f_other': { es: 'Otro' },
        'layout.section': { es: 'Sección' },
        'layout.step': { es: 'Paso' },
      },
    } satisfies AuthoringDocument;
    const draft = previewOf(localisedLayout, 'es');
    const { container } = render(
      <StudioCopyContext.Provider value={studioCopy('es')}>
        <StudioPreview
          document={localisedLayout}
          initialValues={{}}
          locale="es"
          onValueChange={() => undefined}
          preview={draft}
        />
      </StudioCopyContext.Provider>,
    );

    const toggle = screen.getByRole('button', { name: 'Sección: ocultar' });
    expect(screen.getByRole('navigation', { name: 'Pasos' })).toBeDefined();
    fireEvent.click(toggle);
    const body = container.querySelector('[id="layout[0].children"]');
    expect(body).toHaveProperty('hidden', true);
    expect(body === null ? '' : getComputedStyle(body).display).toBe('none');
  });

  it('paints the live fields a summary card declares', () => {
    const summaryDocument = {
      schemaId: 'summary_fields',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_note',
          primitive: 'string',
          control: 'text',
          labelKey: 'field.f_note',
        },
        {
          fieldId: 'f_flag',
          primitive: 'boolean',
          control: 'switch',
          labelKey: 'field.f_flag',
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'layout.section',
          children: [
            {
              kind: 'summary_card',
              titleKey: 'layout.summary',
              fields: ['f_note', 'f_flag'],
            },
          ],
        },
      ],
      messages: {
        'field.f_note': { en: 'Note' },
        'field.f_flag': { en: 'Flag' },
        'layout.section': { en: 'Section' },
        'layout.summary': { en: 'Summary' },
      },
    } satisfies AuthoringDocument;
    const draft = previewOf(summaryDocument);
    render(
      <StudioPreview
        document={summaryDocument}
        initialValues={{ f_note: 'Recorded value', f_flag: true }}
        locale="en"
        onValueChange={() => undefined}
        preview={draft}
      />,
    );

    expect(screen.getByText('Recorded value')).toBeDefined();
    expect(screen.getByText('Yes')).toBeDefined();
  });

  it('paints the draft layout: sections, a two-column group and each field’s declared span', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Time-window booking' }));

    // The section and group are the layout's own nodes, at the columns it declares.
    expect(
      container.querySelector('[data-layout-kind="section"][data-layout-columns="2"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-layout-kind="group"][data-layout-columns="2"]'),
    ).not.toBeNull();
    expect(screen.getAllByRole('heading', { name: 'Time window' }).length).toBeGreaterThan(0);

    // A field's placement reaches its wrapper, not only the declaration list.
    expect(spanOfBinding(container, 'f_request_title')).toBe('span 2');
    expect(spanOfBinding(container, 'f_attendees')).toBe('span 1');
  });

  it('paints the group at the column count the layout declares', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Time-window booking' }));
    const group = container.querySelector('[data-layout-kind="group"][data-layout-columns="2"]');
    expect(group).not.toBeNull();
    expect(group?.querySelector('[data-layout-grid]')?.getAttribute('style')).toContain(
      'repeat(2, minmax(0px, 1fr))',
    );
  });
});

describe('the studio history', () => {
  it('undoes and redoes the steps the store accepted, and offers nothing when there is none', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Time-window booking' }));
    const undo = screen.getByRole('button', { name: 'Undo' });
    const redo = screen.getByRole('button', { name: 'Redo' });
    expect(undo).toHaveProperty('disabled', true);
    expect(redo).toHaveProperty('disabled', true);

    fireEvent.click(screen.getByRole('button', { name: /^Short text/ }));
    expect(container.querySelector('[data-question-row="f_short_text"]')).not.toBeNull();
    expect(undo).toHaveProperty('disabled', false);

    fireEvent.click(undo);
    expect(container.querySelector('[data-question-row="f_short_text"]')).toBeNull();
    expect(undo).toHaveProperty('disabled', true);
    expect(redo).toHaveProperty('disabled', false);

    fireEvent.click(redo);
    expect(container.querySelector('[data-question-row="f_short_text"]')).not.toBeNull();
    expect(redo).toHaveProperty('disabled', true);
  });
});

describe('the studio chrome', () => {
  it('follows the selected locale, with plural-aware counts', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Admin Studio' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Feedback survey (4 languages)' }));
    // The fixture carries every declared locale's text, so the work list reads zero.
    expect(globalThis.document.querySelector('[data-outstanding]')?.textContent).toBe(
      'Every sentence has a translator’s text.',
    );

    // A fixture that declares Spanish offers it in the language navigation; the studio's own
    // catalogue follows it while the document stays the same draft.
    const languages = screen.getByRole('navigation', { name: 'Language' });
    fireEvent.click(within(languages).getByRole('button', { name: 'es' }));

    // The editor's chrome follows the same catalogue: the tab strip and the settings name it.
    expect(screen.getByRole('heading', { name: 'Encuesta de opinión (4 idiomas)' })).toBeDefined();
    expect(screen.getByRole('tab', { name: 'Preguntas' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Ajustes' })).toBeDefined();
    expect(globalThis.document.querySelector('[data-outstanding]')?.textContent).toBe(
      'Cada frase tiene el texto de un traductor.',
    );
  });
});

/** The layout span of one binding's wrapper, as the adapter painted it. */
function spanOfBinding(container: HTMLElement, fieldId: string): string | null {
  return (
    container
      .querySelector(`[data-preview-binding="${fieldId}"]`)
      ?.closest('[data-layout-span]')
      ?.getAttribute('data-layout-span') ?? null
  );
}

/** The text a screen reader reaches through one control's `aria-describedby` ids. */
function describedText(container: HTMLElement, control: Element): string {
  const ids = (control.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .filter((id) => id !== '');
  return ids
    .map((id) => container.ownerDocument.getElementById(id)?.textContent ?? '')
    .join(' ')
    .trim();
}
