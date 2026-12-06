// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { compilePreview } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, PreviewCompileResult } from '@azx-pbc/axiom-builder';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { App } from '../App.js';
import { StudioPreview } from '../preview-pane.js';
import { buildDraft, publishDraft } from '../studio/publish.js';

/**
 * The live preview of a draft declared in a language nobody has written yet.
 *
 * A second language is publishing debt, not a form defect: the draft has no strict artifact until
 * a translator fills every slot, and an author who could not try the form until then would be
 * editing blind. The pane therefore mounts the builder's own preview handle, which borrows the
 * text the author has written and states the gaps beside it, and the publish gate keeps reading
 * the strict build.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
});

/** One question set declared in English and Spanish, with nothing written in Spanish yet. */
const UNWRITTEN_SPANISH: AuthoringDocument = {
  schemaId: 'studio_unwritten_spanish',
  schemaVersion: 7,
  exprVersion: 1,
  locales: ['en', 'es'],
  defaultLocale: 'en',
  fields: [
    { fieldId: 'f_name', primitive: 'string', control: 'text', labelKey: 'field.name' },
    { fieldId: 'f_quantity', primitive: 'integer', control: 'integer', labelKey: 'field.quantity' },
    {
      fieldId: 'f_signature',
      primitive: 'signature_ref',
      control: 'signature_capture',
      covers: ['f_name'],
      labelKey: 'field.signature',
    },
  ],
  layout: [
    { kind: 'field', fieldId: 'f_name' },
    { kind: 'field', fieldId: 'f_quantity' },
    { kind: 'field', fieldId: 'f_signature' },
  ],
  rules: [
    {
      ruleId: 'r_quantity',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_quantity',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'rule.quantity',
      expr: 'f_quantity >= 1',
    },
    {
      ruleId: 'r_signature',
      kind: 'validate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'rule.signature',
      expr: 'digest([f_name], context.schema_version) == f_signature.dataHash',
    },
  ],
  messages: {
    'field.name': { en: 'Name' },
    'field.quantity': { en: 'Quantity' },
    'field.signature': { en: 'Signature' },
    'rule.quantity': { en: 'The quantity must be at least one.' },
    'rule.signature': { en: 'The signature does not bind this record.' },
  },
};

/** One draft's preview, as the pane receives it, in one requested language. */
function previewIn(locale: string): PreviewCompileResult {
  return compilePreview(UNWRITTEN_SPANISH, { locale });
}

/** The pane over the document as the author holds it, in one requested language. */
function mount(
  locale: string,
  initialValues: Readonly<Record<string, WireValue>> = {},
  onValueChange: (fieldId: string, value: WireValue | undefined) => void = () => undefined,
): HTMLElement {
  return render(
    <StudioPreview
      document={UNWRITTEN_SPANISH}
      initialValues={initialValues}
      locale={locale}
      onValueChange={onValueChange}
      preview={previewIn(locale)}
    />,
  ).container;
}

describe('the live preview of an untranslated language', () => {
  it('mounts an interactive form and states the gap the strict build refuses', () => {
    const preview = previewIn('es');
    if (!preview.ok) throw new Error('the draft produced no preview');
    expect(preview.translationGaps.length).toBeGreaterThan(0);

    const written = new Map<string, WireValue | undefined>();
    const container = mount('es', {}, (fieldId, value) => written.set(fieldId, value));

    expect(container.querySelector('[data-studio-preview="live"]')).not.toBeNull();
    expect(container.querySelector('[data-studio-preview="stale"]')).toBeNull();
    // The one language the author has written supplies the words, and the form states that
    // language rather than the one nobody has written for it yet.
    const surface = container.querySelector('[data-studio-preview="live"]');
    expect(surface?.getAttribute('lang')).toBe('en');
    expect(surface?.getAttribute('dir')).toBe('ltr');
    const name = screen.getByLabelText('Name');
    fireEvent.change(name, { target: { value: 'Ada Lovelace' } });
    expect(name).toHaveProperty('value', 'Ada Lovelace');
    expect(written.get('f_name')).toBe('Ada Lovelace');
  });

  it('evaluates a check and refuses a test submission against the draft itself', () => {
    // The author works in the language they have written; the second one is still outstanding.
    const container = mount('en');

    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '0' } });
    expect(screen.getAllByText('The quantity must be at least one.')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Test submit' }));
    // The refusal moves the reader to the control that blocks, in the form the author is editing.
    expect(document.activeElement).toBe(screen.getByLabelText('Quantity'));
    expect(container.querySelector('[data-preview-ready="true"]')).toBeNull();

    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '2' } });
    expect(screen.queryByText('The quantity must be at least one.')).toBeNull();
  });

  it('applies the principal overlays to the draft’s own declarations', () => {
    const container = mount('en', { f_name: 'Ada Lovelace', f_quantity: 2 });

    const principal = screen.getByRole('combobox', { name: 'Preview as' });
    fireEvent.change(principal, { target: { value: 'masked' } });
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('••••');

    fireEvent.change(principal, { target: { value: 'read_only' } });
    const readOnly = screen.getByLabelText('Name') as HTMLInputElement;
    expect(readOnly.value).toBe('Ada Lovelace');
    expect(readOnly.readOnly).toBe(true);

    fireEvent.change(principal, { target: { value: 'withheld' } });
    expect(container.querySelector('[data-preview-binding="f_name"]')).toBeNull();
    expect(container.textContent).not.toContain('Ada Lovelace');
  });

  it('signs the record the draft holds, with the edition the session reports', () => {
    const written = new Map<string, WireValue | undefined>();
    const container = mount('en', { f_name: 'Ada Lovelace', f_quantity: 2 }, (fieldId, value) =>
      written.set(fieldId, value),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Sign Signature' }));

    // The signature binds the coverage the declaration states and the edition the draft is at, so
    // the record's own check accepts it without the session ever holding a compiled artifact.
    const signature = written.get('f_signature');
    expect(signature).toMatchObject({ status: 'SIGNED', schemaVersion: 7 });
    expect(container.querySelector('[data-preview-ready="true"]')).not.toBeNull();
    expect(screen.queryByText('The signature does not bind this record.')).toBeNull();
  });
});

describe('the publish gate over an untranslated language', () => {
  it('still refuses the draft the live preview is showing', () => {
    const attempt = publishDraft(UNWRITTEN_SPANISH);
    expect(attempt.kind).toBe('needs_translation');
    expect(buildDraft(UNWRITTEN_SPANISH).ok).toBe(false);
  });

  it('keeps a language added in Studio live while the panel blocks the publish', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Multi-column request' }));
    expect(container.querySelector('[data-studio-preview="live"]')).not.toBeNull();

    // Declare a third language nobody has written, from the page that owns translator work.
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Translations' }), { button: 0 });
    fireEvent.change(screen.getByLabelText('Add a language'), { target: { value: 'pt' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preview' }), { button: 0 });
    const preview = container.querySelector('[data-studio-preview="live"]');
    expect(preview).not.toBeNull();
    fireEvent.change(within(preview as HTMLElement).getByLabelText('Quantity'), {
      target: { value: '2' },
    });
    expect(within(preview as HTMLElement).getByLabelText('Quantity')).toHaveProperty('value', '2');

    // The work is real and still outstanding: the gate reads the strict build, not the preview.
    expect(container.querySelector('[data-outstanding]')?.textContent ?? '').toMatch(
      /sentences? need a translator/u,
    );
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Publish' }), { button: 0 });
    expect(container.querySelector('[data-publish="needs-translation"]')).not.toBeNull();
    expect(container.querySelector('[data-publish="ready"]')).toBeNull();
  });
});
