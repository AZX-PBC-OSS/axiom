// @vitest-environment jsdom
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { StudioPreview } from '../preview-pane.js';
import { previewDraft } from '../studio/preview.js';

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

/** A document the artifact really carries in Arabic, so the strict form is the one asserted. */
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

/** The same single question with Arabic declared and untranslated, so no strict build exists. */
const ARABIC_GAP: AuthoringDocument = {
  ...ARABIC,
  schemaId: 'studio_arabic_gap',
  locales: ['en', 'ar'],
  defaultLocale: 'en',
  messages: { 'field.name': { en: 'Name' }, 'layout.name': { en: 'Section' } },
} satisfies AuthoringDocument;

/** An English artifact with a host-supplied requirement, and the draft that adds Spanish. */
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

const SPANISH_GAP: AuthoringDocument = {
  ...ENGLISH_REQUIRED,
  locales: ['en', 'es'],
};

function mount(
  initialValues: Readonly<Record<string, WireValue>>,
  onValueChange: (fieldId: string, value: WireValue | undefined) => void = () => undefined,
): HTMLElement {
  const draft = previewDraft(DOCUMENT, { locale: 'en' });
  if (!draft.artifact.ok) throw new Error('the single-record fixture did not build');
  return render(
    <StudioPreview
      draft={draft}
      document={DOCUMENT}
      initialValues={initialValues}
      locale="en"
      onValueChange={onValueChange}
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
});

/**
 * The language and direction each preview subtree states.
 *
 * A screen reader voices a subtree in the language it declares and a right-to-left form is laid
 * out mirrored, so both branches of the pane have to state them, and they resolve the request
 * differently: the strict form asks its own artifact, while the opaque pane has none to ask and
 * states the language it was handed.
 */
describe('the language of the preview subtrees', () => {
  it('states the language and direction the strict artifact resolved', () => {
    const draft = previewDraft(ARABIC, { locale: 'ar' });
    if (!draft.artifact.ok) throw new Error('the Arabic fixture did not build');
    const container = render(
      <StudioPreview
        draft={draft}
        document={ARABIC}
        initialValues={{}}
        locale="ar"
        onValueChange={() => undefined}
      />,
    ).container;

    const preview = container.querySelector('[data-studio-preview="strict"]');
    expect(preview?.getAttribute('lang')).toBe('ar');
    expect(preview?.getAttribute('dir')).toBe('rtl');
  });

  it('states the selected language on the opaque pane, which has no artifact to ask', () => {
    const draft = previewDraft(ARABIC_GAP, { locale: 'ar' });
    expect(draft.artifact.ok).toBe(false);
    const container = render(
      <StudioPreview
        draft={draft}
        document={ARABIC_GAP}
        initialValues={{}}
        locale="ar"
        onValueChange={() => undefined}
      />,
    ).container;

    const preview = container.querySelector('[data-studio-preview="opaque"]');
    expect(preview).not.toBeNull();
    expect(preview?.getAttribute('lang')).toBe('ar');
    expect(preview?.getAttribute('dir')).toBe('rtl');
  });

  it('uses the stale artifact’s locale for its host copy as well as its language', () => {
    const built = previewDraft(ENGLISH_REQUIRED, { locale: 'en' });
    if (!built.artifact.ok) throw new Error('the English fixture did not build');
    const draft = previewDraft(SPANISH_GAP, { locale: 'es' });
    expect(draft.artifact.ok).toBe(false);

    const container = render(
      <StudioPreview
        draft={draft}
        document={SPANISH_GAP}
        fallback={built.artifact.schema}
        initialValues={{}}
        locale="es"
        onValueChange={() => undefined}
      />,
    ).container;

    const preview = container.querySelector('[data-studio-preview="stale"]');
    expect(preview?.getAttribute('lang')).toBe('en');
    expect(preview?.textContent).toContain('Name is required');
    expect(preview?.textContent).not.toContain('es obligatorio');
  });
});
