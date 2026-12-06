// @vitest-environment jsdom
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { compilePreview } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, PreviewSuccess } from '@azx-pbc/axiom-builder';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { StudioCopyContext, studioCopy } from '../copy.js';
import { StudioPreview } from '../preview-pane.js';

/** The studio preview paints a single record as one group of its members' controls. */

afterEach(cleanup);

const DOCUMENT = {
  schemaId: 'studio_single_record',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    { fieldId: 'f_has_vehicle', primitive: 'boolean', control: 'switch', labelKey: 'field.has' },
    {
      fieldId: 'f_vehicle',
      primitive: 'record',
      labelKey: 'field.vehicle',
      onHide: 'exclude',
      fields: [
        { fieldId: 'f_vin', primitive: 'string', control: 'text', labelKey: 'field.vin' },
        { fieldId: 'f_plate', primitive: 'string', control: 'text', labelKey: 'field.plate' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_vehicle_visible',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_vehicle',
      evaluateOn: 'client',
      expr: 'f_has_vehicle',
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'layout.vehicle',
      children: [{ kind: 'field', fieldId: 'f_vehicle' }],
    },
  ],
  messages: {
    'field.has': { en: 'Has vehicle' },
    'field.vehicle': { en: 'Vehicle' },
    'field.vin': { en: 'VIN' },
    'field.plate': { en: 'Plate' },
    'layout.vehicle': { en: 'Vehicle details' },
  },
} satisfies AuthoringDocument;

/** A document whose draft really carries Arabic, so the live form is the one asserted. */
const ARABIC: AuthoringDocument = {
  schemaId: 'studio_arabic_record',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['ar'],
  defaultLocale: 'ar',
  fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text', labelKey: 'field.name' }],
  rules: [],
  layout: [
    {
      kind: 'section',
      titleKey: 'layout.name',
      children: [{ kind: 'field', fieldId: 'f_name' }],
    },
  ],
  messages: { 'field.name': { ar: 'الاسم' }, 'layout.name': { ar: 'القسم' } },
} satisfies AuthoringDocument;

/** The same single question declared in Arabic and untranslated, so only a preview compiles it. */
const ARABIC_GAP: AuthoringDocument = {
  ...ARABIC,
  schemaId: 'studio_arabic_gap',
  locales: ['en', 'ar'],
  defaultLocale: 'en',
  messages: { 'field.name': { en: 'Name' }, 'layout.name': { en: 'Section' } },
} satisfies AuthoringDocument;

/** An English draft with a host-supplied requirement, and the same draft with Spanish added. */
const ENGLISH_REQUIRED: AuthoringDocument = {
  schemaId: 'studio_stale_locale',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text', labelKey: 'field.name' }],
  rules: [
    {
      ruleId: 'r_name_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_name',
      evaluateOn: 'client',
      expr: 'true',
    },
  ],
  layout: [{ kind: 'field', fieldId: 'f_name' }],
  messages: { 'field.name': { en: 'Name' } },
};

/** The English draft plus Spanish, with an expression no compile at all admits. */
const BROKEN_SPANISH: AuthoringDocument = {
  ...ENGLISH_REQUIRED,
  schemaId: 'studio_broken_locale',
  locales: ['en', 'es'],
  rules: [
    {
      ruleId: 'r_name_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_name',
      evaluateOn: 'client',
      expr: 'f_name ==',
    },
  ],
};

/** One draft's live preview, refusing a fixture the builder cannot preview at all. */
function previewOf(document: AuthoringDocument, locale: string): PreviewSuccess {
  const preview = compilePreview(document, { locale });
  if (!preview.ok) {
    throw new Error(`the fixture produced no preview: ${JSON.stringify(preview.diagnostics)}`);
  }
  return preview;
}

function mount(
  initialValues: Readonly<Record<string, WireValue>>,
  onValueChange: (fieldId: string, value: WireValue | undefined) => void = () => undefined,
): HTMLElement {
  return render(
    <StudioPreview
      document={DOCUMENT}
      initialValues={initialValues}
      locale="en"
      onValueChange={onValueChange}
      preview={previewOf(DOCUMENT, 'en')}
    />,
  ).container;
}

describe('the studio preview of a single record', () => {
  it('paints the group and its members when the record rule passes', () => {
    const container = mount({
      f_has_vehicle: true,
      f_vehicle: { f_vin: 'VIN-1', f_plate: 'PLATE-1' },
    });
    const group = container.querySelector('[data-record="f_vehicle"]');
    expect(group?.querySelector('legend')?.textContent).toBe('Vehicle');
    expect(container.querySelector('[data-preview-binding="f_vin"]')).not.toBeNull();
    expect(container.querySelector('[data-preview-binding="f_plate"]')).not.toBeNull();
  });

  it('paints no member when the record rule fails', () => {
    const container = mount({
      f_has_vehicle: false,
      f_vehicle: { f_vin: 'VIN-1', f_plate: 'PLATE-1' },
    });
    expect(container.querySelector('[data-record="f_vehicle"]')).toBeNull();
    expect(container.querySelector('[data-preview-binding="f_vin"]')).toBeNull();
    expect(container.querySelector('[data-preview-binding="f_plate"]')).toBeNull();
  });

  it('keeps the author’s record while inspecting a masked principal', () => {
    const container = mount({
      f_has_vehicle: true,
      f_vehicle: { f_vin: 'VIN-1', f_plate: 'PLATE-1' },
    });

    fireEvent.change(within(container).getByLabelText('Preview as'), {
      target: { value: 'masked' },
    });
    fireEvent.change(within(container).getByLabelText('Preview as'), {
      target: { value: 'author' },
    });

    expect(within(container).getByLabelText('VIN')).toHaveProperty('value', 'VIN-1');
    expect(within(container).getByLabelText('Plate')).toHaveProperty('value', 'PLATE-1');
  });

  it('reports a member edit as the record value the host restores after a recompile', () => {
    const written: [string, WireValue | undefined][] = [];
    const container = mount(
      {
        f_has_vehicle: true,
        f_vehicle: { f_vin: 'VIN-1', f_plate: 'PLATE-1' },
      },
      (fieldId, value) => written.push([fieldId, value]),
    );

    fireEvent.change(within(container).getByLabelText('VIN'), { target: { value: 'VIN-2' } });

    expect(written.at(-1)).toEqual(['f_vehicle', { f_vin: 'VIN-2', f_plate: 'PLATE-1' }]);
    expect(written.map(([fieldId]) => fieldId)).not.toContain('f_vin');
  });

  it('omits a hidden nested record and repeating group while keeping visible siblings interactive', () => {
    const nestedDocument: AuthoringDocument = {
      schemaId: 'studio_nested_record_visibility',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_show_nested',
          primitive: 'boolean',
          control: 'checkbox',
          labelKey: 'field.show_nested',
        },
        {
          fieldId: 'f_outer',
          primitive: 'record',
          labelKey: 'field.outer',
          fields: [
            {
              fieldId: 'f_visible_note',
              primitive: 'string',
              control: 'text',
              labelKey: 'field.visible_note',
            },
            {
              fieldId: 'f_nested_details',
              primitive: 'record',
              labelKey: 'field.nested_details',
              fields: [
                {
                  fieldId: 'f_nested_code',
                  primitive: 'string',
                  control: 'text',
                  labelKey: 'field.nested_code',
                },
              ],
            },
            {
              fieldId: 'f_nested_items',
              primitive: 'array',
              labelKey: 'field.nested_items',
              rowKey: { mode: 'natural', fieldId: 'f_item_key' },
              fields: [
                {
                  fieldId: 'f_item_key',
                  primitive: 'string',
                  control: 'text',
                  labelKey: 'field.item_key',
                },
              ],
            },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_nested_details_visible',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_nested_details',
          evaluateOn: 'client',
          expr: 'f_show_nested',
        },
        {
          ruleId: 'r_nested_items_visible',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_nested_items',
          evaluateOn: 'client',
          expr: 'f_show_nested',
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'layout.main',
          children: [
            { kind: 'field', fieldId: 'f_show_nested' },
            { kind: 'field', fieldId: 'f_outer' },
          ],
        },
      ],
      messages: {
        'field.show_nested': { en: 'Show nested details' },
        'field.outer': { en: 'Outer group' },
        'field.visible_note': { en: 'Visible note' },
        'field.nested_details': { en: 'Hidden nested details' },
        'field.nested_code': { en: 'Nested code' },
        'field.nested_items': { en: 'Hidden nested list' },
        'field.item_key': { en: 'Item key' },
        'layout.main': { en: 'Main section' },
      },
    };

    const container = render(
      <StudioPreview
        document={nestedDocument}
        initialValues={{
          f_show_nested: false,
          f_outer: {
            f_visible_note: 'open',
            f_nested_details: { f_nested_code: 'code-1' },
            f_nested_items: [{ f_item_key: 'row_1' }],
          },
        }}
        locale="en"
        onValueChange={() => undefined}
        preview={previewOf(nestedDocument, 'en')}
      />,
    ).container;

    // Hidden nested containers are absent from the live preview DOM.
    expect(container.querySelector('[data-record="f_nested_details"]')).toBeNull();
    expect(within(container).queryByText('Hidden nested details')).toBeNull();
    expect(within(container).queryByLabelText('Nested code')).toBeNull();
    expect(container.querySelector('[data-records="f_nested_items"]')).toBeNull();
    expect(within(container).queryByText('Hidden nested list')).toBeNull();

    // The visible sibling remains mounted and interactive.
    const visibleNote = within(container).getByLabelText('Visible note');
    fireEvent.change(visibleNote, { target: { value: 'updated' } });
    expect(visibleNote).toHaveProperty('value', 'updated');

    // Flipping the visibility rule mounts both nested containers in the live preview.
    fireEvent.click(within(container).getByLabelText('Show nested details'));
    expect(container.querySelector('[data-record="f_nested_details"]')).not.toBeNull();
    expect(within(container).getByLabelText('Nested code')).toHaveProperty('value', 'code-1');
    expect(container.querySelector('[data-records="f_nested_items"]')).not.toBeNull();
  });
});

/**
 * The language and direction each preview subtree states.
 *
 * A screen reader voices a subtree in the language it declares and a right-to-left form is laid
 * out mirrored, so every branch of the pane has to state them, and they resolve differently: a
 * live form asks the preview handle's catalogue, which states the languages the form paints,
 * while the pane that keeps a preview after the draft stops compiling states the language of the
 * preview it kept rather than the one requested.
 */
describe('the language of the preview subtrees', () => {
  it('states the language and direction the draft’s catalogue resolved', () => {
    const container = render(
      <StudioPreview
        document={ARABIC}
        initialValues={{}}
        locale="ar"
        onValueChange={() => undefined}
        preview={previewOf(ARABIC, 'ar')}
      />,
    ).container;

    const preview = container.querySelector('[data-studio-preview="live"]');
    expect(preview?.getAttribute('lang')).toBe('ar');
    expect(preview?.getAttribute('dir')).toBe('rtl');
  });

  it('states the language it paints while a sentence is still the default language’s', () => {
    // Arabic is declared and nobody has written it yet, so the strict build refuses the draft.
    // The preview still shows a form, borrowing the words that do exist, and the language it
    // states is the language it paints: every word on screen is English, so a reader is never
    // told the form is Arabic. The gap is publishing work, not a reason to withhold the form.
    const preview = previewOf(ARABIC_GAP, 'ar');
    expect(preview.translationGaps.length).toBeGreaterThan(0);
    const container = render(
      <StudioPreview
        document={ARABIC_GAP}
        initialValues={{}}
        locale="ar"
        onValueChange={() => undefined}
        preview={preview}
      />,
    ).container;

    const live = container.querySelector('[data-studio-preview="live"]');
    expect(live?.getAttribute('lang')).toBe('en');
    expect(live?.getAttribute('dir')).toBe('ltr');
    expect(within(live as HTMLElement).getByLabelText('Name')).toBeDefined();
  });

  it('states the kept preview’s language for the stale form and its host copy', () => {
    const kept = previewOf(ENGLISH_REQUIRED, 'en');
    const broken = compilePreview(BROKEN_SPANISH, { locale: 'es' });
    expect(broken.ok).toBe(false);

    const container = render(
      <StudioPreview
        document={BROKEN_SPANISH}
        fallback={kept}
        initialValues={{}}
        locale="es"
        onValueChange={() => undefined}
        preview={broken}
      />,
    ).container;

    const preview = container.querySelector('[data-studio-preview="stale"]');
    expect(preview?.getAttribute('lang')).toBe('en');
    expect(preview?.textContent).toContain('Name is required');
    expect(preview?.textContent).not.toContain('Name es obligatorio');
    const diagnostics = container.querySelector('[data-draft-diagnostics]');
    expect(diagnostics?.getAttribute('lang')).toBe('en');
    expect(diagnostics?.getAttribute('dir')).toBe('ltr');
  });

  it('labels opaque preview and stale diagnostics from the active chrome copy when the preview locale differs', () => {
    const brokenEnglish: AuthoringDocument = {
      ...ENGLISH_REQUIRED,
      rules: [
        {
          ruleId: 'r_name_required',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_name',
          evaluateOn: 'client',
          expr: 'f_name ==',
        },
      ],
    };
    const broken = compilePreview(brokenEnglish, { locale: 'en' });
    expect(broken.ok).toBe(false);
    const spanishCopy = studioCopy('es');
    const expectedSummary = spanishCopy.preview.draftIncomplete(0, 1);

    const opaqueRender = render(
      <StudioCopyContext.Provider value={spanishCopy}>
        <StudioPreview
          document={brokenEnglish}
          initialValues={{}}
          locale="en"
          onValueChange={() => undefined}
          preview={broken}
        />
      </StudioCopyContext.Provider>,
    );
    const opaque = opaqueRender.container.querySelector('[data-studio-preview="opaque"]');
    expect(opaque?.getAttribute('lang')).toBe('es');
    expect(opaque?.getAttribute('dir')).toBe('ltr');
    expect(opaque?.textContent).toContain(expectedSummary);
    opaqueRender.unmount();

    const keptEnglish = previewOf(ENGLISH_REQUIRED, 'en');
    const staleRender = render(
      <StudioCopyContext.Provider value={spanishCopy}>
        <StudioPreview
          document={brokenEnglish}
          fallback={keptEnglish}
          initialValues={{}}
          locale="en"
          onValueChange={() => undefined}
          preview={broken}
        />
      </StudioCopyContext.Provider>,
    );
    const stale = staleRender.container.querySelector('[data-studio-preview="stale"]');
    expect(stale?.getAttribute('lang')).toBe('en');
    expect(stale?.getAttribute('dir')).toBe('ltr');
    const diagnostics = staleRender.container.querySelector('[data-draft-diagnostics]');
    expect(diagnostics?.getAttribute('lang')).toBe('es');
    expect(diagnostics?.getAttribute('dir')).toBe('ltr');
    expect(diagnostics?.textContent).toContain(expectedSummary);
  });

  it('labels opaque preview and stale diagnostics with chrome lang and dir when previewing Arabic', () => {
    const brokenArabic: AuthoringDocument = {
      ...ARABIC,
      fields: [],
      layout: [],
    };
    const broken = compilePreview(brokenArabic, { locale: 'ar' });
    expect(broken.ok).toBe(false);

    const opaqueRender = render(
      <StudioPreview
        document={brokenArabic}
        initialValues={{}}
        locale="ar"
        onValueChange={() => undefined}
        preview={broken}
      />,
    );
    const opaque = opaqueRender.container.querySelector('[data-studio-preview="opaque"]');
    expect(opaque?.getAttribute('lang')).toBe('en');
    expect(opaque?.getAttribute('dir')).toBe('ltr');
    opaqueRender.unmount();

    const keptArabic = previewOf(ARABIC, 'ar');
    const staleRender = render(
      <StudioPreview
        document={brokenArabic}
        fallback={keptArabic}
        initialValues={{}}
        locale="ar"
        onValueChange={() => undefined}
        preview={broken}
      />,
    );
    const stale = staleRender.container.querySelector('[data-studio-preview="stale"]');
    expect(stale?.getAttribute('lang')).toBe('ar');
    expect(stale?.getAttribute('dir')).toBe('rtl');
    const diagnostics = staleRender.container.querySelector('[data-draft-diagnostics]');
    expect(diagnostics?.getAttribute('lang')).toBe('en');
    expect(diagnostics?.getAttribute('dir')).toBe('ltr');
  });
});
