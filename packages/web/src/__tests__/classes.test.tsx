// @vitest-environment jsdom
import { FormProvider, seededIdFactory, useForm } from '@azx-pbc/axiom-react';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { ErrorSummary, HostActionsContext, RenderedForm } from '@azx-pbc/axiom-web';

/**
 * The adapter's stable hooks, on a representative document.
 *
 * One render every node kind the layout grammar paints: a titled section with a description, a
 * group, a callout, a SOP block, a heading, a divider, a summary card, a wizard step, a required
 * text field that fails, a read-only select, a masked value, a repeating record and a signature.
 * The test asserts one element per documented class and the state attributes that let a host
 * style a field without knowing the document.
 */

afterEach(cleanup);

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

const MESSAGES = {
  'l.section': { en: message('Details') },
  'l.section_hint': { en: message('Tell us about the visit') },
  'l.name': { en: message('Full name') },
  'l.name_hint': { en: message('As it appears on the record') },
  'l.stage': { en: message('Stage') },
  'l.open': { en: message('Open') },
  'l.secret': { en: message('Account number') },
  'l.measures': { en: message('Measures') },
  'l.measure_id': { en: message('Measure id') },
  'l.measure': { en: message('Measure') },
  'l.signature': { en: message('Signature') },
  'l.group': { en: message('Notes') },
  'l.note': { en: message('Reviewer note') },
  'l.note_hint': { en: message('Optional') },
  'l.total': { en: message('Total') },
  'l.rank': { en: message('Order them') },
  'l.one': { en: message('First') },
  'l.two': { en: message('Second') },
  'l.callout_title': { en: message('Careful') },
  'l.callout': { en: message('Check the measure before signing') },
  'l.sop_title': { en: message('Procedure') },
  'l.sop': { en: message('Measure twice') },
  'l.heading': { en: message('Supporting information') },
  'l.heading_body': { en: message('Only what applies') },
  'l.summary': { en: message('Summary') },
  'l.step': { en: message('Review') },
};

const DOCUMENT: CompiledSchema = {
  schemaId: 'theme_reference_surface',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_name',
      primitive: 'string',
      control: 'text',
      labelKey: 'l.name',
      descriptionKey: 'l.name_hint',
    },
    {
      fieldId: 'f_stage',
      primitive: 'string',
      control: 'select',
      labelKey: 'l.stage',
      options: [{ code: 'open', labelKey: 'l.open' }],
    },
    { fieldId: 'f_secret', primitive: 'string', control: 'text', labelKey: 'l.secret' },
    {
      fieldId: 'f_measures',
      primitive: 'array',
      labelKey: 'l.measures',
      rowKey: { mode: 'natural', fieldId: 'f_measure_id' },
      minItems: 1,
      fields: [
        {
          fieldId: 'f_measure_id',
          primitive: 'string',
          control: 'text',
          labelKey: 'l.measure_id',
        },
        { fieldId: 'f_measure', primitive: 'decimal', control: 'decimal', labelKey: 'l.measure' },
      ],
    },
    {
      fieldId: 'f_signature',
      primitive: 'signature_ref',
      control: 'signature_capture',
      labelKey: 'l.signature',
    },
    {
      fieldId: 'f_note',
      primitive: 'string',
      control: 'textarea',
      labelKey: 'l.note',
      descriptionKey: 'l.note_hint',
    },
    { fieldId: 'f_total', primitive: 'decimal', control: 'decimal', labelKey: 'l.total' },
    {
      fieldId: 'f_rank',
      primitive: 'array',
      control: 'rank',
      labelKey: 'l.rank',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'string' },
      options: [
        { code: 'one', labelKey: 'l.one' },
        { code: 'two', labelKey: 'l.two' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_name',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_name',
      evaluateOn: 'client',
      severity: 'block',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      descriptionKey: 'l.section_hint',
      columns: 2,
      children: [
        { kind: 'field', fieldId: 'f_name', colSpan: 1 },
        { kind: 'field', fieldId: 'f_stage', colSpan: 1 },
        { kind: 'field', fieldId: 'f_secret', colSpan: 2 },
        { kind: 'field', fieldId: 'f_measures', colSpan: 2 },
        { kind: 'field', fieldId: 'f_signature', colSpan: 2 },
        { kind: 'field', fieldId: 'f_rank', colSpan: 2 },
        {
          kind: 'group',
          titleKey: 'l.group',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_note', colSpan: 1 }],
        },
        { kind: 'callout', tone: 'warning', titleKey: 'l.callout_title', textKey: 'l.callout' },
        { kind: 'sop_block', titleKey: 'l.sop_title', textKey: 'l.sop' },
        { kind: 'heading', titleKey: 'l.heading', textKey: 'l.heading_body' },
        { kind: 'divider' },
        {
          kind: 'summary_card',
          titleKey: 'l.summary',
          readouts: [
            { labelKey: 'l.total', value: { kind: 'literal', domain: 'decimal', value: '42' } },
          ],
          fields: ['f_total'],
        },
      ],
    },
    {
      kind: 'wizard',
      children: [
        {
          kind: 'step',
          stepId: 'step_review',
          titleKey: 'l.step',
          columns: 1,
          children: [{ kind: 'heading', titleKey: 'l.heading', textKey: 'l.heading_body' }],
        },
      ],
    },
  ],
  messages: MESSAGES,
};

const ACCESS = [
  { fieldId: 'f_name', access: 'read_write' as const },
  { fieldId: 'f_stage', access: 'read_only' as const },
  { fieldId: 'f_secret', access: 'masked' as const },
  { fieldId: 'f_measures', access: 'read_write' as const },
  { fieldId: 'f_measure_id', access: 'read_write' as const },
  { fieldId: 'f_measure', access: 'read_write' as const },
  { fieldId: 'f_signature', access: 'read_write' as const },
  { fieldId: 'f_note', access: 'read_write' as const },
  { fieldId: 'f_total', access: 'read_write' as const },
  { fieldId: 'f_rank', access: 'read_write' as const },
];

const INITIAL = {
  f_name: null,
  f_stage: 'open',
  f_secret: 's3cret',
  f_measures: [
    { f_measure_id: 'kitchen', f_measure: '2.5' },
    { f_measure_id: 'garage', f_measure: '4' },
  ],
  f_signature: {
    id: 'sig_1',
    mediaRefId: 'media_1',
    signerRole: 'APPLICANT',
    signedAt: '2026-09-01T09:00:00.000Z',
    schemaVersion: 1,
    coveredTargets: [{ fieldId: 'f_name' }],
    dataHash: '0000000000000000000000000000000000000000000000000000000000000000',
    status: 'SIGNED',
  },
  f_note: '',
  f_total: '42',
  f_rank: ['two'],
};

function Submit(): ReactElement {
  const form = useForm();
  return (
    <button
      type="button"
      onClick={() => {
        void form.handleSubmit(() => undefined);
      }}
    >
      Submit
    </button>
  );
}

function renderSurface(): void {
  render(
    <HostActionsContext.Provider value={{ captureSignature: async () => undefined }}>
      <FormProvider
        compiled={DOCUMENT}
        initialValues={INITIAL}
        access={ACCESS}
        idPrefix="surface"
        idFactory={seededIdFactory('surface')}
        maskedDisplay={{ f_secret: '•••• 1234' }}
      >
        <ErrorSummary fields={DOCUMENT.fields} translate={(key) => key} />
        <RenderedForm fields={DOCUMENT.fields} translate={(key) => key} />
        <Submit />
      </FormProvider>
    </HostActionsContext.Provider>,
  );
}

function present(selector: string): boolean {
  return document.querySelector(selector) !== null;
}

describe('the reference adapter’s class hooks', () => {
  it('paints every documented class on the element it names', async () => {
    renderSurface();
    // The summary is painted by a refused submit; the failure is what makes the alert appear.
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await screen.findByRole('alert');

    for (const selector of [
      '.ax-form',
      '.ax-section',
      '.ax-group',
      '.ax-grid',
      '.ax-field',
      '.ax-label',
      '.ax-hint',
      '.ax-error',
      '.ax-control',
      '.ax-control--text',
      '.ax-control--select',
      '.ax-control--decimal',
      '.ax-control--textarea',
      '.ax-control--signature_capture',
      '.ax-rows',
      '.ax-row',
      '.ax-row-key',
      '.ax-actions',
      '.ax-summary',
      '.ax-summary-item',
      '.ax-wizard',
      '.ax-step',
      '.ax-readout',
      '.ax-rank',
      '.ax-rank-list',
      '.ax-rank-item',
      '.ax-rank-label',
      '.ax-callout',
      '.ax-sop',
      '.ax-visually-hidden',
    ]) {
      expect(present(selector), selector).toBe(true);
    }

    // Names the existing examples and tests query are kept, not renamed.
    expect(present('.axiom-grid-item')).toBe(true);
    expect(present('.axiom-visually-hidden')).toBe(true);
  });

  it('states required, invalid, read-only and withheld on the field that owns them', async () => {
    renderSurface();
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await screen.findByRole('alert');

    const required = document.querySelector('[data-binding="f_name"]');
    expect(required?.getAttribute('data-required')).toBe('');
    expect(required?.getAttribute('data-invalid')).toBe('');
    expect(required?.querySelector('.ax-error')).not.toBeNull();

    const readonly = document.querySelector('[data-binding="f_stage"]');
    expect(readonly?.getAttribute('data-readonly')).toBe('');
    expect(document.querySelector('[data-readonly="f_stage"]')).not.toBeNull();

    const withheld = document.querySelector('[data-binding="f_secret"] [data-withheld]');
    expect(withheld?.textContent?.trim()).toBe('The server did not send this value.');
    expect(document.querySelector('[data-binding="f_secret"]')?.getAttribute('data-readonly')).toBe(
      '',
    );
  });
});
