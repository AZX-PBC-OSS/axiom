// @vitest-environment jsdom
import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FormCopyContext, HostActionsContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import { messagesOf } from './compiled-message.js';
import { mountControl, storedValue } from './control-harness.js';
import type { ControlFixture } from './control-harness.js';

/**
 * Percentage suffixes and display safety, integer quantity empty stepping, and composite group
 * blur guards that keep focus transitions inside a fieldset from revealing premature errors.
 */

afterEach(cleanup);

describe('percentage control display and suffixes', () => {
  it('never renders undefined% for an empty decimal or integer percentage', () => {
    const { container: dec } = mountControl(
      'percentage',
      { primitive: 'decimal' },
      { initialValues: { f_value: null } },
    );
    expect(dec.textContent).not.toContain('undefined');
    expect(dec.querySelector('[data-value-display]')).toBeNull();
    cleanup();

    const { container: int } = mountControl(
      'percentage',
      { primitive: 'integer' },
      { initialValues: { f_value: null } },
    );
    expect(int.textContent).not.toContain('undefined');
    expect(int.querySelector('[data-value-display]')).toBeNull();
  });

  it('renders the % suffix and resolves aria-describedby for an integer-backed percentage', () => {
    const { container } = mountControl(
      'percentage',
      { primitive: 'integer' },
      { initialValues: { f_value: 45 } },
    );
    const input = container.querySelector<HTMLInputElement>('[data-binding="f_value"] input');
    const suffix = container.querySelector<HTMLElement>(
      '[data-binding="f_value"] .ax-control-suffix',
    );
    expect(input).not.toBeNull();
    expect(suffix).not.toBeNull();
    expect(suffix?.textContent).toBe('%');
    expect(suffix?.id).toBe(`${input?.id ?? ''}-unit`);
    expect((input?.getAttribute('aria-describedby') ?? '').split(/\s+/u)).toContain(suffix?.id);
  });

  it('appends % in read-only output only for real values, never for empty or masked placeholders', () => {
    const computedEmpty = {
      schemaId: 'pct_computed_empty',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_value',
          primitive: 'decimal' as const,
          control: 'percentage' as const,
          labelKey: 'l.value',
        },
      ],
      rules: [
        {
          ruleId: 'r_compute',
          kind: 'compute' as const,
          scope: 'field' as const,
          fieldId: 'f_value',
          evaluateOn: 'client' as const,
          expr: { kind: 'literal' as const, domain: 'null' as const, value: null },
        },
      ],
      layout: [
        {
          kind: 'section' as const,
          titleKey: 'l.value',
          columns: 1,
          children: [{ kind: 'field' as const, fieldId: 'f_value', colSpan: 1 }],
        },
      ],
      messages: messagesOf({ 'l.value': 'Share' }),
    } satisfies CompiledSchema;
    const { container: empty } = mountControl(
      'percentage',
      { primitive: 'decimal' },
      { schema: computedEmpty, initialValues: { f_value: null } },
    );
    expect(empty.querySelector('[data-readonly="f_value"] bdi')?.textContent).toBe('—');
    cleanup();

    const { container: masked } = mountControl(
      'percentage',
      { primitive: 'decimal' },
      {
        initialValues: { f_value: null },
        access: [{ fieldId: 'f_value', access: 'masked' }],
        maskedDisplay: { f_value: '••••' },
      },
    );
    expect(masked.querySelector('[data-readonly="f_value"] bdi')?.textContent).toBe('••••');
    cleanup();

    const computedReal: CompiledSchema = {
      ...computedEmpty,
      schemaId: 'pct_computed_real',
      rules: [
        {
          ruleId: 'r_compute',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_value',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'decimal', value: '25' },
        },
      ],
    };
    const { container: real } = mountControl(
      'percentage',
      { primitive: 'decimal' },
      { schema: computedReal, initialValues: { f_value: null } },
    );
    expect(real.querySelector('[data-readonly="f_value"] bdi')?.textContent).toBe('25%');
  });
});

describe('quantity stepper bounds and empty stepping', () => {
  const fixture: ControlFixture = {
    primitive: 'quantity',
    field: { units: ['kg', 'g'], scale: 0, minimum: 0, maximum: 2 },
  };

  it('steps up from an empty quantity honoring minimum and disables at bounds', () => {
    const { container } = mountControl('quantity', fixture, {
      initialValues: { f_value: null },
    });
    const decrease = container.querySelector<HTMLButtonElement>(
      'button.ax-quantity-step[aria-label*="Decrease"]',
    );
    const increase = container.querySelector<HTMLButtonElement>(
      'button.ax-quantity-step[aria-label*="Increase"]',
    );
    expect(decrease).not.toBeNull();
    expect(increase).not.toBeNull();
    // From empty with minimum 0: decrease is below minimum (disabled), increase steps to 1.
    expect(decrease?.disabled).toBe(true);
    expect(increase?.disabled).toBe(false);

    if (increase === null || decrease === null) throw new Error('missing quantity steppers');
    fireEvent.click(increase);
    expect(storedValue(container)).toEqual({ value: '1', unit: 'kg' });
    expect(decrease.disabled).toBe(false);
    expect(increase.disabled).toBe(false);

    fireEvent.click(increase);
    expect(storedValue(container)).toEqual({ value: '2', unit: 'kg' });
    expect(increase.disabled).toBe(true);
    expect(decrease.disabled).toBe(false);

    fireEvent.click(decrease);
    expect(storedValue(container)).toEqual({ value: '1', unit: 'kg' });
  });
});

describe('composite onBlur guard', () => {
  it('does not trigger touched validation while tabbing inside composite groups', () => {
    const schema: CompiledSchema = {
      schemaId: 'composite_blur',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_addr', primitive: 'address', control: 'address', labelKey: 'l.addr' },
        { fieldId: 'f_loc', primitive: 'coordinate', control: 'map', labelKey: 'l.loc' },
        {
          fieldId: 'f_radio',
          primitive: 'string',
          control: 'radio',
          labelKey: 'l.radio',
          options: [
            { code: 'a', labelKey: 'l.a' },
            { code: 'b', labelKey: 'l.b' },
          ],
        },
        {
          fieldId: 'f_check',
          primitive: 'array',
          control: 'multiselect',
          labelKey: 'l.check',
          items: { primitive: 'string' },
          options: [
            { code: 'a', labelKey: 'l.a' },
            { code: 'b', labelKey: 'l.b' },
          ],
        },
        {
          fieldId: 'f_rank',
          primitive: 'array',
          control: 'rank',
          labelKey: 'l.rank',
          items: { primitive: 'string' },
          options: [
            { code: 'a', labelKey: 'l.a' },
            { code: 'b', labelKey: 'l.b' },
          ],
        },
        { fieldId: 'f_bool', primitive: 'boolean', control: 'radio', labelKey: 'l.bool' },
        {
          fieldId: 'f_photos',
          primitive: 'array',
          control: 'tags',
          labelKey: 'l.photos',
          items: { primitive: 'media_ref' },
          minItems: 1,
        },
      ],
      rules: ['f_addr', 'f_loc', 'f_radio', 'f_check', 'f_rank', 'f_bool'].map((fieldId) => ({
        ruleId: `req_${fieldId}`,
        kind: 'required' as const,
        scope: 'field' as const,
        fieldId,
        evaluateOn: 'client' as const,
        expr: { kind: 'literal' as const, domain: 'boolean' as const, value: true },
      })),
      layout: [
        {
          kind: 'section',
          titleKey: 'l.addr',
          columns: 1,
          children: ['f_addr', 'f_loc', 'f_radio', 'f_check', 'f_rank', 'f_bool', 'f_photos'].map(
            (fieldId) => ({
              kind: 'field' as const,
              fieldId,
              colSpan: 1,
            }),
          ),
        },
      ],
      messages: messagesOf({
        'l.addr': 'Address',
        'l.loc': 'Location',
        'l.radio': 'Choice',
        'l.check': 'Checks',
        'l.rank': 'Ranking',
        'l.bool': 'Confirm',
        'l.photos': 'Photos',
        'l.a': 'Alpha',
        'l.b': 'Beta',
      }),
    };
    const { container } = render(
      <HostActionsContext.Provider value={{ captureMedia: async () => undefined }}>
        <FormCopyContext.Provider value={formCopy('en')}>
          <FormProvider
            compiled={schema}
            initialValues={{
              f_addr: null,
              f_loc: null,
              f_radio: null,
              f_check: null,
              f_rank: null,
              f_bool: null,
              f_photos: [],
            }}
            access={schema.fields.map((field) => ({
              fieldId: field.fieldId,
              access: 'read_write',
            }))}
            showErrors="touched"
            idPrefix="blur"
            idFactory={seededIdFactory('blur')}
          >
            <RenderedForm fields={schema.fields} translate={(key) => key} />
          </FormProvider>
        </FormCopyContext.Provider>
      </HostActionsContext.Provider>,
    );

    const checkComposite = (fieldId: string): void => {
      const wrapper = container.querySelector<HTMLElement>(`[data-binding="${fieldId}"]`);
      if (wrapper === null) throw new Error(`missing ${fieldId}`);
      const focusables = [...wrapper.querySelectorAll<HTMLElement>('input, select, button')];
      expect(focusables.length, fieldId).toBeGreaterThanOrEqual(2);
      const first = focusables[0];
      const second = focusables[1];
      if (first === undefined || second === undefined) throw new Error('missing focusables');

      // Tabbing within the same fieldset must not reveal touched errors prematurely.
      fireEvent.focusOut(first, { relatedTarget: second });
      expect(wrapper.querySelector('.ax-error'), `${fieldId} internal blur`).toBeNull();

      // Leaving the fieldset reveals the touched error.
      fireEvent.focusOut(second, { relatedTarget: document.body });
      expect(wrapper.querySelector('.ax-error'), `${fieldId} external blur`).not.toBeNull();
    };

    for (const fieldId of ['f_addr', 'f_loc', 'f_radio', 'f_check', 'f_bool']) {
      checkComposite(fieldId);
    }
    // Rank starts with 1 select when empty; verify blurring between fieldset and select stays clean.
    const rankWrapper = container.querySelector<HTMLElement>('[data-binding="f_rank"]');
    const rankFieldset = rankWrapper?.querySelector('fieldset');
    const rankSelect = rankWrapper?.querySelector('select');
    if (rankFieldset == null || rankSelect == null) throw new Error('missing rank elements');
    fireEvent.focusOut(rankFieldset, { relatedTarget: rankSelect });
    expect(rankWrapper?.querySelector('.ax-error')).toBeNull();
    fireEvent.focusOut(rankSelect, { relatedTarget: document.body });
    expect(rankWrapper?.querySelector('.ax-error')).not.toBeNull();

    // MediaListEntry: moving focus between fieldset and Attach button must not trigger premature blur.
    const photosWrapper = container.querySelector<HTMLElement>('[data-binding="f_photos"]');
    const photosFieldset = photosWrapper?.querySelector('fieldset');
    const photosButton = photosWrapper?.querySelector('button');
    if (photosFieldset == null || photosButton == null) throw new Error('missing photos elements');
    fireEvent.focusOut(photosFieldset, { relatedTarget: photosButton });
    expect(photosWrapper?.querySelector('.ax-error')).toBeNull();
    fireEvent.focusOut(photosButton, { relatedTarget: document.body });
    expect(photosWrapper?.querySelector('.ax-error')).not.toBeNull();
  });
});
