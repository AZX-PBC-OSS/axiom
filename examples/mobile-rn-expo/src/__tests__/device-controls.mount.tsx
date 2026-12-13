import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps, ReactElement } from 'react';
import { FormProvider, seededIdFactory, useField, useForm } from '@azx-pbc/axiom-react';
import type {
  OptionLoader,
  RenderTranslate,
  ShowErrorsPolicy,
  ValueDisplay,
} from '@azx-pbc/axiom-react';
import { MEDIA_EXTENSION_TYPES, isRecord } from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  OptionItem,
  WireRecord,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { HostActionsContext, HostCopyContext, RenderedForm, hostCopy } from '@azx-pbc/axiom-native';
import type { HostActions, HostCopy, HostPositionResult } from '@azx-pbc/axiom-native';
import { availabilityItems, availabilitySource } from '../options.js';
import { pressEnabled } from '../../native/press-responder';

/**
 * The native controls, mounted and driven over hand-built declarations.
 *
 * `react-native` resolves to `react-native-web` for this lane, so `fields.tsx` executes against
 * the platform's own `TextInput`, `Pressable` and `Switch`. The declarations below are the pairs
 * the defect list names: a hint on a foreign primitive, a list domain that is another field's
 * value, and the scalar domains the adapter used to print as static text.
 */

afterEach(() => {
  cleanup();
});

/** The one failure the option-group cases make visible, in the words their translator states. */
const CHECK_FAILURE = 'This answer needs attention.';

const LABELS: Readonly<Record<string, string>> = {
  'l.pick': 'Pick one',
  'l.on': 'On',
  'l.off': 'Off',
  'l.tags': 'Tags',
  'l.when': 'Starts at',
  'l.wait': 'Wait time',
  'l.site': 'Site address',
  'l.phone': 'Phone',
  'l.source': 'Source values',
  'l.rank': 'Priority order',
  'l.first': 'First',
  'l.second': 'Second',
  'l.unavailable': 'Not available with this record',
  'l.note': 'Note',
  'l.price': 'Price',
  'l.rate': 'Rate',
  'l.pct': 'Share',
  'l.qty': 'Quantity',
  'l.photo': 'Site photo',
  'l.location': 'Site location',
  'l.code': 'Asset barcode',
  'l.slot': 'Visit window',
  'l.start': 'Earliest date',
  'l.end': 'Latest date',
  'l.check': CHECK_FAILURE,
};

const translate: RenderTranslate = (key) => LABELS[key] ?? key;

function schemaOf(fields: readonly CompiledField[]): CompiledSchema {
  return {
    schemaId: 's_device_controls',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: fields.map((field) => ({
          kind: 'field' as const,
          fieldId: field.fieldId,
          colSpan: 1,
        })),
      },
    ],
  };
}

/**
 * The compiled document plus one block-severity check that fails, so the control has an active
 * error beside it. A `validate` rule speaks for a scalar field and for a whole array alike, which
 * a requirement does not: an array's presence is reported by the summary rather than under the
 * control.
 */
function failingDocument(fields: readonly CompiledField[], fieldId: string): CompiledSchema {
  const schema = schemaOf(fields);
  const rule: CompiledRule = {
    ruleId: `r_${fieldId}_check`,
    kind: 'validate',
    scope: 'field',
    fieldId,
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'l.check',
    expr: { kind: 'literal', domain: 'boolean', value: false },
  };
  return { ...schema, rules: [rule] };
}

/** One binding's committed value as canonical text, so a write can be asserted. */
function FieldValueReader({ fieldId }: { readonly fieldId: string }): ReactElement {
  const field = useField(fieldId);
  return <span data-testid={`value:${fieldId}`}>{JSON.stringify(field.value ?? null)}</span>;
}

function mount(
  fields: readonly CompiledField[],
  initialValues: Readonly<Record<string, WireValue>>,
  observedFieldId: string,
  optionSources?: Readonly<Record<string, OptionLoader>>,
  actions: HostActions = {},
): void {
  mountCompiled({
    compiled: schemaOf(fields),
    initialValues,
    observedFieldId,
    actions,
    ...(optionSources === undefined ? {} : { optionSources }),
  });
}

/** One session to mount: the document, the record it opens with, and the host's ports. */
interface SessionToMount {
  readonly compiled: CompiledSchema;
  readonly initialValues: Readonly<Record<string, WireValue>>;
  readonly observedFieldId: string;
  readonly access?: readonly AccessEntry[];
  readonly optionSources?: Readonly<Record<string, OptionLoader>>;
  readonly actions?: HostActions;
  /** The session's reveal policy; `'touched'` is the provider's own default. */
  readonly showErrors?: ShowErrorsPolicy;
  /**
   * The language the form speaks and reads numbers in.
   *
   * It reaches the tree twice from one choice: the copy catalogue states the sentences, and
   * `RenderedForm` publishes it as the locale its buffered entries read their marks under. Omit
   * it to follow the session's resolved locale and its catalogue.
   */
  readonly locale?: string;
  /** A host control beside the form, for driving a real session operation. */
  readonly accessory?: ReactElement;
  /**
   * The tree to mount in place of the plain form, for a case that wraps it.
   *
   * A case that has to change the session's language while the controls stay mounted composes its
   * own `RenderedForm` so the provider wiring and the value reader still come from here.
   */
  readonly form?: ReactElement;
}

/**
 * Mounts one already-compiled document, which is what a case needs when it states rules, messages
 * or identities a field list alone cannot carry.
 *
 * `showErrors: 'always'` paints every decided failure at once, which is how a case shows the error
 * beside a control without a submit whose only job is to reveal it.
 */
function mountCompiled({
  compiled,
  initialValues,
  observedFieldId,
  access: requestedAccess,
  optionSources,
  actions = {},
  showErrors = 'touched',
  locale,
  accessory,
  form: requestedForm,
}: SessionToMount): void {
  const access: readonly AccessEntry[] =
    requestedAccess ??
    compiled.fields.map((field) => ({
      fieldId: field.fieldId,
      access: 'read_write',
    }));
  const plainForm = (
    <RenderedForm
      fields={compiled.fields}
      translate={translate}
      {...(locale === undefined ? {} : { locale })}
    />
  );
  const form = requestedForm ?? plainForm;
  render(
    <HostActionsContext.Provider value={actions}>
      <FormProvider
        compiled={compiled}
        initialValues={initialValues}
        access={access}
        idFactory={seededIdFactory(compiled.schemaId)}
        showErrors={showErrors}
        {...(optionSources === undefined ? {} : { optionSources })}
      >
        {locale === undefined ? (
          form
        ) : (
          <HostCopyContext.Provider value={hostCopy(locale)}>{form}</HostCopyContext.Provider>
        )}
        <FieldValueReader fieldId={observedFieldId} />
        {accessory}
      </FormProvider>
    </HostActionsContext.Provider>,
  );
}

function controlOf(fieldId: string): HTMLElement {
  return screen.getByTestId(`control:${fieldId}:`);
}

function inputOf(fieldId: string): HTMLInputElement {
  const input = controlOf(fieldId).querySelector('input, textarea');
  if (!(input instanceof HTMLInputElement)) throw new Error(`no text entry for ${fieldId}`);
  return input;
}

function valueOf(fieldId: string): string {
  return screen.getByTestId(`value:${fieldId}`).textContent ?? '';
}

describe('a control hint on a foreign primitive', () => {
  it('writes the JSON boolean a select on a boolean field holds', () => {
    mount(
      [
        {
          fieldId: 'f_pick',
          primitive: 'boolean',
          control: 'select',
          labelKey: 'l.pick',
          options: [
            { code: 'true', labelKey: 'l.on' },
            { code: 'false', labelKey: 'l.off' },
          ],
        },
      ],
      {},
      'f_pick',
    );

    // A code is not the value: the entry must convert the chosen `"true"` code back to `true`
    // rather than writing the string the wire refuses out of the press handler.
    expect(() => fireEvent.click(screen.getByText('On'))).not.toThrow();
    expect(valueOf('f_pick')).toBe('true');
  });
});

describe('a freeform string list', () => {
  it('keeps the typed line across commas and commits both entries on blur', () => {
    mount(
      [
        {
          fieldId: 'f_tags',
          primitive: 'array',
          control: 'tags',
          items: { primitive: 'string' },
          labelKey: 'l.tags',
        },
      ],
      { f_tags: [] },
      'f_tags',
    );

    const input = inputOf('f_tags');
    fireEvent.change(input, { target: { value: 'A,' } });
    // A value derived from the committed array would have dropped the comma on this keystroke,
    // making a second entry impossible to type.
    expect(input.value).toBe('A,');
    fireEvent.change(input, { target: { value: 'A, B' } });
    expect(input.value).toBe('A, B');

    fireEvent.blur(input);
    expect(valueOf('f_tags')).toBe('["A","B"]');
    expect(input.value).toBe('A, B');
  });
});

describe('the scalar domains the adapter used to print', () => {
  it('paints an input for a datetime field and writes the instant', () => {
    mount(
      [
        {
          fieldId: 'f_when',
          primitive: 'instant',
          control: 'datetime',
          labelKey: 'l.when',
        },
      ],
      {},
      'f_when',
    );

    const input = inputOf('f_when');
    fireEvent.change(input, { target: { value: '2026-09-01T09:30:00.000Z' } });
    expect(valueOf('f_when')).toBe('"2026-09-01T09:30:00.000Z"');
  });

  it('writes a duration as the declared amount and unit', () => {
    mount(
      [
        {
          fieldId: 'f_wait',
          primitive: 'duration',
          control: 'duration',
          unit: 'minutes',
          labelKey: 'l.wait',
        },
      ],
      {},
      'f_wait',
    );

    const input = inputOf('f_wait');
    fireEvent.change(input, { target: { value: '90' } });
    expect(valueOf('f_wait')).toBe('{"amount":90,"unit":"minutes"}');
  });

  it('writes a complete address as its closed record', () => {
    mount(
      [
        {
          fieldId: 'f_site',
          primitive: 'address',
          control: 'address',
          labelKey: 'l.site',
        },
      ],
      {},
      'f_site',
    );

    const line1 = screen.getByTestId('address:f_site:line1');
    const city = screen.getByTestId('address:f_site:city');
    const postalCode = screen.getByTestId('address:f_site:postalCode');
    const country = screen.getByTestId('address:f_site:country');
    fireEvent.change(line1, { target: { value: '1 Main St' } });
    // A half-typed address is a draft: the record is written only when every required member is
    // present and the country is a well-formed code.
    expect(valueOf('f_site')).toBe('null');
    fireEvent.change(city, { target: { value: 'Springfield' } });
    fireEvent.change(postalCode, { target: { value: '12345' } });
    fireEvent.change(country, { target: { value: 'US' } });
    fireEvent.blur(country);
    expect(JSON.parse(valueOf('f_site'))).toEqual({
      line1: '1 Main St',
      city: 'Springfield',
      postalCode: '12345',
      country: 'US',
    });
  });

  it.each([
    { kind: 'blank', postalCode: '' },
    { kind: 'whitespace-only', postalCode: '   ' },
  ])('commits a complete address with a $kind postal code', ({ postalCode }) => {
    mount(
      [
        {
          fieldId: 'f_site',
          primitive: 'address',
          control: 'address',
          labelKey: 'l.site',
        },
      ],
      {},
      'f_site',
    );

    fireEvent.change(screen.getByTestId('address:f_site:line1'), {
      target: { value: '1 Main St' },
    });
    fireEvent.change(screen.getByTestId('address:f_site:city'), {
      target: { value: 'Springfield' },
    });
    fireEvent.change(screen.getByTestId('address:f_site:postalCode'), {
      target: { value: postalCode },
    });
    fireEvent.change(screen.getByTestId('address:f_site:country'), { target: { value: 'US' } });
    fireEvent.blur(screen.getByTestId('address:f_site:country'));
    const parsed = JSON.parse(valueOf('f_site')) as Record<string, unknown>;
    // Blank optional text states no member, never an empty string the wire would refuse.
    expect(parsed).toEqual({ line1: '1 Main St', city: 'Springfield', country: 'US' });
    expect('postalCode' in parsed).toBe(false);
  });

  it('commits the postal code trimmed of surrounding whitespace', () => {
    mount(
      [
        {
          fieldId: 'f_site',
          primitive: 'address',
          control: 'address',
          labelKey: 'l.site',
        },
      ],
      {},
      'f_site',
    );

    fireEvent.change(screen.getByTestId('address:f_site:line1'), {
      target: { value: '1 Main St' },
    });
    fireEvent.change(screen.getByTestId('address:f_site:city'), {
      target: { value: 'Springfield' },
    });
    fireEvent.change(screen.getByTestId('address:f_site:postalCode'), {
      target: { value: '  12345  ' },
    });
    fireEvent.change(screen.getByTestId('address:f_site:country'), { target: { value: 'US' } });
    fireEvent.blur(screen.getByTestId('address:f_site:country'));
    expect(JSON.parse(valueOf('f_site'))).toEqual({
      line1: '1 Main St',
      city: 'Springfield',
      postalCode: '12345',
      country: 'US',
    });
  });

  it('keeps the address when the stored postal code is cleared', () => {
    mount(
      [
        {
          fieldId: 'f_site',
          primitive: 'address',
          control: 'address',
          labelKey: 'l.site',
        },
      ],
      {
        f_site: {
          line1: '1 Main St',
          city: 'Springfield',
          postalCode: '12345',
          country: 'US',
        },
      },
      'f_site',
    );

    fireEvent.change(screen.getByTestId('address:f_site:postalCode'), { target: { value: '' } });
    fireEvent.blur(screen.getByTestId('address:f_site:postalCode'));
    const parsed = JSON.parse(valueOf('f_site')) as Record<string, unknown>;
    expect(parsed).toEqual({ line1: '1 Main St', city: 'Springfield', country: 'US' });
    expect('postalCode' in parsed).toBe(false);
  });

  it('announces the required marker on line1 and never on the optional postal code', () => {
    const compiled: CompiledSchema = {
      ...schemaOf([
        { fieldId: 'f_site', primitive: 'address', control: 'address', labelKey: 'l.site' },
      ]),
      rules: [
        {
          ruleId: 'r_req',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_site',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: true },
        },
      ],
    };
    render(
      <HostCopyContext.Provider value={hostCopy('en')}>
        <FormProvider
          compiled={compiled}
          initialValues={{}}
          access={[{ fieldId: 'f_site', access: 'read_write' }]}
          idFactory={seededIdFactory('addr-req')}
        >
          <RenderedForm fields={compiled.fields} translate={translate} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );
    const line1 = screen.getByTestId('address:f_site:line1');
    const postalCode = screen.getByTestId('address:f_site:postalCode');
    // A required address needs line1, city and country; a postal code a country never issued is
    // not a failure, so its own stop states no marker even though the field is required.
    expect(line1.getAttribute('aria-label')).toBe('Site address: Line 1 (required)');
    expect(postalCode.getAttribute('aria-label')).toBe('Site address: Postal code');
  });

  it('preserves line2 and region on focus+blur without writing and persists edits to all six members', () => {
    const initial = {
      line1: '1 Main St',
      line2: 'Apt 4B',
      city: 'Springfield',
      region: 'IL',
      postalCode: '12345',
      country: 'US',
    };
    const field: CompiledField = {
      fieldId: 'f_site',
      primitive: 'address',
      control: 'address',
      labelKey: 'l.site',
    };
    const compiled = schemaOf([field]);
    function DirtyStateReader(): ReactElement {
      const bound = useField('f_site');
      return (
        <>
          <span data-testid="value:f_site">{JSON.stringify(bound.value ?? null)}</span>
          <span data-testid="dirty:f_site">{String(bound.dirty)}</span>
        </>
      );
    }
    render(
      <FormProvider
        compiled={compiled}
        initialValues={{ f_site: initial }}
        access={[{ fieldId: 'f_site', access: 'read_write' }]}
        idFactory={seededIdFactory('addr-six')}
      >
        <RenderedForm fields={compiled.fields} translate={translate} />
        <DirtyStateReader />
      </FormProvider>,
    );

    const line1 = screen.getByTestId('address:f_site:line1');
    const line2 = screen.getByTestId('address:f_site:line2');
    const region = screen.getByTestId('address:f_site:region');
    fireEvent.focus(line1);
    fireEvent.blur(line1);
    expect(JSON.parse(valueOf('f_site'))).toEqual(initial);
    expect(screen.getByTestId('dirty:f_site').textContent).toBe('false');

    fireEvent.change(line2, { target: { value: 'Suite 9' } });
    fireEvent.change(region, { target: { value: 'TX' } });
    fireEvent.blur(region);
    expect(JSON.parse(valueOf('f_site'))).toEqual({
      ...initial,
      line2: 'Suite 9',
      region: 'TX',
    });
    expect(screen.getByTestId('dirty:f_site').textContent).toBe('true');
  });
});

describe('a duration entry', () => {
  function ResetDuration(): ReactElement {
    const form = useForm();
    return (
      <button type="button" onClick={() => form.reset({})}>
        Reset duration
      </button>
    );
  }

  /** Mounts one duration field under the reference catalogue for `locale`. */
  function mountDuration(locale?: string, actions?: ReactElement): void {
    const compiled = schemaOf([
      {
        fieldId: 'f_wait',
        primitive: 'duration',
        control: 'duration',
        unit: 'minutes',
        labelKey: 'l.wait',
      },
    ]);
    render(
      <HostCopyContext.Provider value={hostCopy(locale ?? 'en')}>
        <FormProvider
          compiled={compiled}
          initialValues={{}}
          access={[{ fieldId: 'f_wait', access: 'read_write' }]}
          idFactory={seededIdFactory(`duration-${String(locale)}`)}
        >
          <RenderedForm fields={compiled.fields} translate={translate} />
          {actions}
          <FieldValueReader fieldId="f_wait" />
        </FormProvider>
      </HostCopyContext.Provider>,
    );
  }

  it('keeps a decimal point on screen and refuses it instead of committing ten times the amount', () => {
    mountDuration();
    const input = inputOf('f_wait');

    fireEvent.change(input, { target: { value: '1' } });
    expect(valueOf('f_wait')).toBe('{"amount":1,"unit":"minutes"}');

    // The point is an edit the wire cannot hold, so it stays in the entry with the reason under
    // it rather than reverting under the cursor and letting the next digit read as fifteen.
    fireEvent.change(input, { target: { value: '1.' } });
    expect(input.value).toBe('1.');
    expect(screen.getByText('A whole number has no decimal point.')).toBeDefined();

    fireEvent.change(input, { target: { value: '1.5' } });
    expect(input.value).toBe('1.5');
    expect(valueOf('f_wait')).toBe('{"amount":1,"unit":"minutes"}');

    // Leaving the field neither commits the refused entry nor discards what was typed.
    fireEvent.blur(input);
    expect(input.value).toBe('1.5');
    expect(valueOf('f_wait')).toBe('{"amount":1,"unit":"minutes"}');
  });

  it('refuses a pasted fractional amount in the field language without erasing it', () => {
    mountDuration('es');
    const input = inputOf('f_wait');

    fireEvent.change(input, { target: { value: '1,5' } });

    expect(input.value).toBe('1,5');
    expect(screen.getByText('Un número entero no lleva punto decimal.')).toBeDefined();
    expect(valueOf('f_wait')).toBe('null');
  });

  it('states the declared unit in the host language rather than its wire code', () => {
    mountDuration('es');

    expect(screen.getByText('minutos')).toBeDefined();
    expect(screen.queryByText('minutes')).toBeNull();
  });

  it('discards a refused draft when the form resets its session', () => {
    mountDuration(undefined, <ResetDuration />);
    const input = inputOf('f_wait');
    fireEvent.change(input, { target: { value: '1.5' } });
    expect(input.value).toBe('1.5');

    fireEvent.click(screen.getByRole('button', { name: 'Reset duration' }));

    expect(valueOf('f_wait')).toBe('null');
    expect(input.value).toBe('');
    expect(screen.queryByText('A whole number has no decimal point.')).toBeNull();
  });

  it('releases a valid noncanonical draft on blur so a later reset stays visible', () => {
    mountDuration(undefined, <ResetDuration />);
    const input = inputOf('f_wait');

    fireEvent.change(input, { target: { value: '090' } });
    expect(valueOf('f_wait')).toBe('{"amount":90,"unit":"minutes"}');
    fireEvent.blur(input);
    expect(input.value).toBe('90');

    fireEvent.click(screen.getByRole('button', { name: 'Reset duration' }));
    expect(valueOf('f_wait')).toBe('null');
    expect(input.value).toBe('');
  });
});

describe('a barcode control', () => {
  it('keeps the manual text entry a host without a scanner relies on', () => {
    mount(
      [{ fieldId: 'f_code', primitive: 'string', control: 'barcode', labelKey: 'l.code' }],
      { f_code: null },
      'f_code',
    );

    const entry = inputOf('f_code');
    // A symbology is case-sensitive, so the platform must not capitalise the entry.
    expect(entry.getAttribute('autocapitalize')).toBe('none');

    fireEvent.change(entry, { target: { value: 'TR-4471' } });
    expect(JSON.parse(valueOf('f_code'))).toBe('TR-4471');
  });

  it('retires an in-flight scanBarcode promise on form.reset() without writing or painting stale errors', async () => {
    const BARCODE_FIELD: CompiledField = {
      fieldId: 'f_code',
      primitive: 'string',
      control: 'barcode',
      labelKey: 'l.code',
    };
    const settlements: Array<{
      readonly resolve: (value: string | undefined) => void;
      readonly reject: (error: Error) => void;
    }> = [];
    const scanBarcode = vi.fn<NonNullable<HostActions['scanBarcode']>>().mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          settlements.push({ resolve, reject });
        }),
    );
    const compiled = schemaOf([BARCODE_FIELD]);
    function ResettableBarcode(): ReactElement {
      const form = useForm();
      return (
        <>
          <button type="button" onClick={() => form.reset({})}>
            Reset barcode
          </button>
          <RenderedForm fields={compiled.fields} translate={translate} />
          <FieldValueReader fieldId="f_code" />
        </>
      );
    }
    render(
      <HostActionsContext.Provider value={{ scanBarcode }}>
        <FormProvider
          compiled={compiled}
          initialValues={{}}
          access={[{ fieldId: 'f_code', access: 'read_write' }]}
          idFactory={seededIdFactory('barcode-reset')}
        >
          <ResettableBarcode />
        </FormProvider>
      </HostActionsContext.Provider>,
    );

    const scanButton = screen.getByLabelText(hostCopy('en').scanBarcode('Asset barcode'));
    fireEvent.click(scanButton);
    expect(scanButton.getAttribute('aria-busy')).toBe('true');

    // Reset retires the in-flight scan immediately so a late decode cannot populate the new session.
    fireEvent.click(screen.getByRole('button', { name: 'Reset barcode' }));
    expect(scanButton.getAttribute('aria-busy')).toBe('false');

    await act(async () => {
      settlements[0]?.resolve('STALE-999');
    });
    expect(valueOf('f_code')).toBe('null');

    // A second in-flight scan retired by reset must also drop a late rejection cleanly.
    fireEvent.click(scanButton);
    fireEvent.click(screen.getByRole('button', { name: 'Reset barcode' }));
    await act(async () => {
      settlements[1]?.reject(new Error('Camera hardware lost'));
    });
    expect(screen.queryByText(/Camera hardware lost/u)).toBeNull();
    expect(valueOf('f_code')).toBe('null');

    // A fresh scan after reset completes normally.
    fireEvent.click(scanButton);
    await act(async () => {
      settlements[2]?.resolve('FRESH-123');
    });
    expect(JSON.parse(valueOf('f_code'))).toBe('FRESH-123');
  });
});

describe('a phone control', () => {
  it('keeps a national spelling rather than refusing it as non-E.164', () => {
    mount(
      [
        {
          fieldId: 'f_phone',
          primitive: 'string',
          control: 'phone',
          labelKey: 'l.phone',
        },
      ],
      {},
      'f_phone',
    );

    const input = inputOf('f_phone');
    fireEvent.change(input, { target: { value: '(415) 555-0123' } });
    expect(valueOf('f_phone')).toBe('"(415) 555-0123"');
    expect(controlOf('f_phone').textContent ?? '').not.toContain('international');
  });
});

describe('a list whose domain is another field', () => {
  it('paints one pressable per source value and no freeform text entry for a rank', () => {
    mount(
      [
        {
          fieldId: 'f_source',
          primitive: 'array',
          control: 'tags',
          items: { primitive: 'string' },
          labelKey: 'l.source',
        },
        {
          fieldId: 'f_rank',
          primitive: 'array',
          control: 'rank',
          items: { primitive: 'string' },
          optionSource: { kind: 'field', fieldId: 'f_source' },
          labelKey: 'l.rank',
        },
      ],
      { f_source: ['Alpha', 'Beta'] },
      'f_rank',
    );

    const rank = controlOf('f_rank');
    const options = [...rank.querySelectorAll('[role="checkbox"]')];
    expect(options.map((option) => option.textContent)).toEqual(['Alpha', 'Beta']);
    expect(rank.querySelector('input, textarea')).toBeNull();

    const beta = options[1];
    const alpha = options[0];
    if (beta === undefined || alpha === undefined) throw new Error('the rank lost its options');
    fireEvent.click(beta);
    expect(valueOf('f_rank')).toBe('["Beta"]');
    fireEvent.click(alpha);
    // Respondent press order is preserved (MODEL-3.1.6), rather than rewriting to source order.
    expect(valueOf('f_rank')).toBe('["Beta","Alpha"]');

    // Reordering up/down and removing items update the ranked sequence.
    fireEvent.click(screen.getByLabelText('Move Alpha up'));
    expect(valueOf('f_rank')).toBe('["Alpha","Beta"]');
    fireEvent.click(screen.getByLabelText('Move Alpha down'));
    expect(valueOf('f_rank')).toBe('["Beta","Alpha"]');
    fireEvent.click(screen.getByLabelText('Remove Beta'));
    expect(valueOf('f_rank')).toBe('["Alpha"]');
  });

  it('offers the source values as a selection and writes them in the field’s own order', () => {
    mount(
      [
        {
          fieldId: 'f_source',
          primitive: 'array',
          control: 'tags',
          items: { primitive: 'string' },
          labelKey: 'l.source',
        },
        {
          fieldId: 'f_pick',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'string' },
          optionSource: { kind: 'field', fieldId: 'f_source' },
          labelKey: 'l.pick',
        },
      ],
      { f_source: ['Alpha', 'Beta', 'Gamma'], f_pick: [] },
      'f_pick',
    );

    const options = [...controlOf('f_pick').querySelectorAll('[role="checkbox"]')];
    expect(options.map((option) => option.textContent)).toEqual(['Alpha', 'Beta', 'Gamma']);

    // The source's order is the order the answer reads in, whatever order the reader pressed.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pick one: Gamma' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pick one: Alpha' }));
    expect(valueOf('f_pick')).toBe('["Alpha","Gamma"]');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Pick one: Gamma' }));
    expect(valueOf('f_pick')).toBe('["Alpha"]');
  });
});

describe('a declared multiple selection', () => {
  it('paints the availability reason beside an unavailable option', () => {
    mount(
      [
        {
          fieldId: 'f_pick',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'string' },
          labelKey: 'l.pick',
          options: [
            {
              code: 'Alpha',
              labelKey: 'l.first',
              availableWhen: { kind: 'literal', domain: 'boolean', value: false },
              unavailableMessageKey: 'l.unavailable',
            },
          ],
        },
      ],
      { f_pick: [] },
      'f_pick',
    );

    expect(screen.getByText('First').parentElement?.textContent).toContain(
      'Not available with this record',
    );
  });
});

/**
 * One option group, with the option words and the question a reader should hear on each option.
 *
 * Every family is listed, so a chip that stops naming its question or stops carrying the field's
 * error fails on the family it regressed rather than only on the first one painted.
 */
interface OptionGroupCase {
  readonly group: string;
  readonly fields: readonly CompiledField[];
  readonly initialValues: Readonly<Record<string, WireValue>>;
  readonly fieldId: string;
  readonly question: string;
  readonly role: 'radio' | 'checkbox';
  readonly options: readonly string[];
}

/** A host page of two options, spelled with the keys the cases translate. */
const optionPage: OptionLoader = async () => ({
  items: [
    { value: 'a', labelKey: 'l.first' },
    { value: 'b', labelKey: 'l.second' },
  ] satisfies readonly OptionItem[],
  nextCursor: null,
});

const OPTION_GROUPS: readonly OptionGroupCase[] = [
  {
    group: 'a declared single choice',
    fields: [
      {
        fieldId: 'f_declared',
        primitive: 'string',
        control: 'radio',
        labelKey: 'l.pick',
        options: [
          { code: 'a', labelKey: 'l.first' },
          { code: 'b', labelKey: 'l.second' },
        ],
      },
    ],
    initialValues: {},
    fieldId: 'f_declared',
    question: 'Pick one',
    role: 'radio',
    options: ['First', 'Second'],
  },
  {
    group: 'a boolean painted as its codes',
    fields: [
      {
        fieldId: 'f_boolean',
        primitive: 'boolean',
        control: 'select',
        labelKey: 'l.pick',
        options: [
          { code: 'true', labelKey: 'l.on' },
          { code: 'false', labelKey: 'l.off' },
        ],
      },
    ],
    initialValues: {},
    fieldId: 'f_boolean',
    question: 'Pick one',
    role: 'radio',
    options: ['On', 'Off'],
  },
  {
    group: 'a host-offered single choice',
    fields: [
      {
        fieldId: 'f_host_choice',
        primitive: 'string',
        control: 'select',
        labelKey: 'l.pick',
        optionSource: { kind: 'host', sourceId: 's_choices' },
      },
    ],
    initialValues: {},
    fieldId: 'f_host_choice',
    question: 'Pick one',
    role: 'radio',
    options: ['First', 'Second'],
  },
  {
    group: 'a declared multiple selection',
    fields: [
      {
        fieldId: 'f_multi',
        primitive: 'array',
        control: 'multiselect',
        items: { primitive: 'string' },
        labelKey: 'l.pick',
        options: [
          { code: 'a', labelKey: 'l.first' },
          { code: 'b', labelKey: 'l.second' },
        ],
      },
    ],
    initialValues: { f_multi: [] },
    fieldId: 'f_multi',
    question: 'Pick one',
    role: 'checkbox',
    options: ['First', 'Second'],
  },
  {
    group: 'a host-offered multiple selection',
    fields: [
      {
        fieldId: 'f_host_multi',
        primitive: 'array',
        control: 'multiselect',
        items: { primitive: 'string' },
        labelKey: 'l.pick',
        optionSource: { kind: 'host', sourceId: 's_choices' },
      },
    ],
    initialValues: { f_host_multi: [] },
    fieldId: 'f_host_multi',
    question: 'Pick one',
    role: 'checkbox',
    options: ['First', 'Second'],
  },
  {
    group: 'a selection whose domain is another field',
    fields: [
      {
        fieldId: 'f_source_values',
        primitive: 'array',
        control: 'tags',
        items: { primitive: 'string' },
        labelKey: 'l.source',
      },
      {
        fieldId: 'f_from_field',
        primitive: 'array',
        control: 'multiselect',
        items: { primitive: 'string' },
        labelKey: 'l.pick',
        optionSource: { kind: 'field', fieldId: 'f_source_values' },
      },
    ],
    initialValues: { f_source_values: ['Alpha', 'Beta'], f_from_field: [] },
    fieldId: 'f_from_field',
    question: 'Pick one',
    role: 'checkbox',
    options: ['Alpha', 'Beta'],
  },
  {
    group: 'a declared ranking',
    fields: [
      {
        fieldId: 'f_ranked',
        primitive: 'array',
        control: 'rank',
        items: { primitive: 'string' },
        labelKey: 'l.pick',
        options: [
          { code: 'a', labelKey: 'l.first' },
          { code: 'b', labelKey: 'l.second' },
        ],
      },
    ],
    initialValues: { f_ranked: [] },
    fieldId: 'f_ranked',
    question: 'Pick one',
    role: 'checkbox',
    options: ['First', 'Second'],
  },
];

/**
 * The question and the error, stated at the option boundary.
 *
 * React Native gives a plain `View` no group relation it could use to name its children, so an
 * option that announces only its own words leaves a reader without the question it answers or the
 * reason it is invalid. Each case carries a decided failure, so every option has to carry both.
 */
describe('an option group names its question and its error', () => {
  it.each(OPTION_GROUPS)(
    '$group states the question and the active error on every option',
    async ({ fields, initialValues, fieldId, question, role, options }) => {
      // Only the cases whose declaration asks a host for its domain mount that port.
      const asksHost = fields.some((field) => field.optionSource?.kind === 'host');
      mountCompiled({
        compiled: failingDocument(fields, fieldId),
        initialValues,
        observedFieldId: fieldId,
        ...(asksHost ? { optionSources: { s_choices: optionPage } } : {}),
        showErrors: 'always',
      });

      const painted = await waitFor(() => {
        const found = [...controlOf(fieldId).querySelectorAll(`[role="${role}"]`)];
        expect(found).toHaveLength(options.length);
        return found;
      });

      expect(painted.map((option) => option.getAttribute('aria-label'))).toEqual(
        options.map((option) => `${question}: ${option}`),
      );
      for (const option of painted) {
        const label = option.getAttribute('aria-label') ?? fieldId;
        expect(option.getAttribute('aria-invalid'), label).toBe('true');
        const described = option.getAttribute('aria-describedby');
        expect(described, label).not.toBeNull();
        // The relation has to reach the painted sentence, not merely carry an id.
        expect(document.getElementById(described ?? '')?.textContent, label).toBe(CHECK_FAILURE);
      }
    },
  );
});

describe('a required option group', () => {
  it('states the requirement in every option’s own accessible name', () => {
    const field: CompiledField = {
      fieldId: 'f_required_choice',
      primitive: 'string',
      control: 'radio',
      labelKey: 'l.pick',
      options: [
        { code: 'a', labelKey: 'l.first' },
        { code: 'b', labelKey: 'l.second' },
      ],
    };
    const compiled: CompiledSchema = {
      ...schemaOf([field]),
      rules: [
        {
          ruleId: 'r_required_choice',
          kind: 'required',
          scope: 'field',
          fieldId: field.fieldId,
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: true },
        },
      ],
    };
    mountCompiled({
      compiled,
      initialValues: { f_required_choice: 'a' },
      observedFieldId: field.fieldId,
    });

    const options = screen.getAllByRole('radio');
    expect(options.map((option) => option.getAttribute('aria-label'))).toEqual([
      'Pick one (required): First',
      'Pick one (required): Second',
    ]);
  });
});

describe('a list whose domain a host pages', () => {
  it('states when the host resolves an empty domain', async () => {
    mount(
      [
        {
          fieldId: 'f_pick',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'string' },
          optionSource: { kind: 'host', sourceId: 's_choices' },
          labelKey: 'l.pick',
        },
      ],
      { f_pick: [] },
      'f_pick',
      { s_choices: async () => ({ items: [], nextCursor: null }) },
    );

    expect(await screen.findByText('This field has no options.')).toBeDefined();
  });

  it('loads further options and preserves held values outside the painted page', async () => {
    const loader: OptionLoader = async (request) =>
      request.cursor === null
        ? {
            items: [{ value: 'Alpha', labelKey: 'Alpha' }],
            nextCursor: 'page-2',
          }
        : {
            items: [{ value: 'Beta', labelKey: 'Beta' }],
            nextCursor: null,
          };
    mount(
      [
        {
          fieldId: 'f_pick',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'string' },
          optionSource: { kind: 'host', sourceId: 's_choices' },
          labelKey: 'l.pick',
        },
      ],
      { f_pick: ['Held elsewhere'] },
      'f_pick',
      { s_choices: loader },
    );

    expect(await screen.findByText('Alpha')).toBeDefined();
    fireEvent.click(screen.getByLabelText('Load more options'));
    fireEvent.click(await screen.findByText('Beta'));

    expect(valueOf('f_pick')).toBe('["Held elsewhere","Beta"]');
    expect(controlOf('f_pick').querySelector('input, textarea')).toBeNull();
  });

  it('deduplicates overlapping host list pages without duplicate keys and selects page-2 entries cleanly', async () => {
    const loader: OptionLoader = async (request) =>
      request.cursor === null
        ? {
            items: [{ value: 'a', labelKey: 'Alpha' }],
            nextCursor: 'page-2',
          }
        : {
            items: [
              { value: 'a', labelKey: 'Alpha' },
              { value: 'b', labelKey: 'Beta' },
            ],
            nextCursor: null,
          };

    function ErrorsProbe(): ReactElement {
      const field = useField('f_pick');
      return (
        <span data-testid="errors:f_pick">
          {JSON.stringify(field.errors.map((error) => error.kind))}
        </span>
      );
    }

    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      mountCompiled({
        compiled: schemaOf([
          {
            fieldId: 'f_pick',
            primitive: 'array',
            control: 'multiselect',
            items: { primitive: 'string' },
            optionSource: { kind: 'host', sourceId: 's_choices' },
            labelKey: 'l.pick',
          },
        ]),
        initialValues: { f_pick: ['a'] },
        observedFieldId: 'f_pick',
        optionSources: { s_choices: loader },
        showErrors: 'always',
        accessory: <ErrorsProbe />,
      });

      expect(await screen.findByText('Alpha')).toBeDefined();
      fireEvent.click(screen.getByLabelText('Load more options'));
      expect(await screen.findByText('Beta')).toBeDefined();

      expect(controlOf('f_pick').querySelectorAll('[role="checkbox"]')).toHaveLength(2);
      fireEvent.click(screen.getByRole('checkbox', { name: 'Pick one: Beta' }));

      expect(valueOf('f_pick')).toBe('["a","b"]');
      expect(screen.getByTestId('errors:f_pick').textContent).toBe('[]');
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });
});

/**
 * A ranking whose domain a host pages.
 *
 * The domain arrives through the same paged option machine the host lists use, and the ranked
 * sequence is the order the reader pressed (rather than declaration or page order), which is what
 * the move controls then edit.
 */
describe('a ranking whose domain a host pages', () => {
  const loader: OptionLoader = async () => ({
    items: [
      { value: 'Alpha', labelKey: 'Alpha' },
      { value: 'Beta', labelKey: 'Beta' },
    ],
    nextCursor: null,
  });

  function mountRank(source: OptionLoader): void {
    mount(
      [
        {
          fieldId: 'f_host_rank',
          primitive: 'array',
          control: 'rank',
          items: { primitive: 'string' },
          labelKey: 'l.rank',
          optionSource: { kind: 'host', sourceId: 's_rank' },
        },
      ],
      { f_host_rank: [] },
      'f_host_rank',
      { s_rank: source },
    );
  }

  it('appends presses in the reader’s order and reorders through the row controls', async () => {
    mountRank(loader);
    expect(await screen.findByText('Beta')).toBeDefined();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Priority order: Beta' }));
    expect(valueOf('f_host_rank')).toBe('["Beta"]');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Priority order: Alpha' }));
    expect(valueOf('f_host_rank')).toBe('["Beta","Alpha"]');

    fireEvent.click(screen.getByLabelText('Move Alpha up'));
    expect(valueOf('f_host_rank')).toBe('["Alpha","Beta"]');
    fireEvent.click(screen.getByLabelText('Remove Beta'));
    expect(valueOf('f_host_rank')).toBe('["Alpha"]');
  });

  it('states the failed page in the host words rather than painting an empty domain', async () => {
    mountRank(async () => {
      throw new Error('SQLITE_BUSY: database is locked');
    });

    expect(await screen.findByText('The options did not load.')).toBeDefined();
    expect(controlOf('f_host_rank').querySelectorAll('[role="checkbox"]')).toHaveLength(0);
    expect(controlOf('f_host_rank').textContent).not.toContain('SQLITE_BUSY');
  });

  it('deduplicates overlapping host rank pages without duplicate keys and selects page-2 entries cleanly', async () => {
    const overlappingLoader: OptionLoader = async (request) =>
      request.cursor === null
        ? {
            items: [{ value: 'a', labelKey: 'Alpha' }],
            nextCursor: 'page-2',
          }
        : {
            items: [
              { value: 'a', labelKey: 'Alpha' },
              { value: 'b', labelKey: 'Beta' },
            ],
            nextCursor: null,
          };

    function ErrorsProbe(): ReactElement {
      const field = useField('f_host_rank');
      return (
        <span data-testid="errors:f_host_rank">
          {JSON.stringify(field.errors.map((error) => error.kind))}
        </span>
      );
    }

    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      mountCompiled({
        compiled: schemaOf([
          {
            fieldId: 'f_host_rank',
            primitive: 'array',
            control: 'rank',
            items: { primitive: 'string' },
            labelKey: 'l.rank',
            optionSource: { kind: 'host', sourceId: 's_rank' },
          },
        ]),
        initialValues: { f_host_rank: ['a'] },
        observedFieldId: 'f_host_rank',
        optionSources: { s_rank: overlappingLoader },
        showErrors: 'always',
        accessory: <ErrorsProbe />,
      });

      expect(await screen.findByText('Alpha')).toBeDefined();
      fireEvent.click(screen.getByLabelText('Load more options'));
      expect(await screen.findByText('Beta')).toBeDefined();

      expect(controlOf('f_host_rank').querySelectorAll('[role="checkbox"]')).toHaveLength(2);
      fireEvent.click(screen.getByRole('checkbox', { name: 'Priority order: Beta' }));

      expect(valueOf('f_host_rank')).toBe('["a","b"]');
      expect(screen.getByTestId('errors:f_host_rank').textContent).toBe('[]');
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });
});

describe('a host domain the device paints', () => {
  /** Mounts one host-paged list under `locale`, with the loader the case is about. */
  function mountDomain(locale: string, loader: OptionLoader): void {
    const compiled = schemaOf([
      {
        fieldId: 'f_pick',
        primitive: 'array',
        control: 'multiselect',
        items: { primitive: 'string' },
        optionSource: { kind: 'host', sourceId: 's_choices' },
        labelKey: 'l.pick',
      },
    ]);
    render(
      <HostCopyContext.Provider value={hostCopy(locale)}>
        <FormProvider
          compiled={compiled}
          initialValues={{ f_pick: [] }}
          access={[{ fieldId: 'f_pick', access: 'read_write' }]}
          idFactory={seededIdFactory(`domain-${locale}`)}
          optionSources={{ s_choices: loader }}
        >
          <RenderedForm fields={compiled.fields} translate={translate} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );
  }

  it('states the loading line in the locale the picker renders', () => {
    const neverSettles = (): ReturnType<OptionLoader> => new Promise(() => {});
    mountDomain('es', neverSettles);

    expect(screen.getByText(hostCopy('es').loadingOptions())).toBeDefined();
    expect(controlOf('f_pick').textContent).not.toContain('Loading options');
  });

  it("states the failure in the locale and never repeats the loader's own detail", async () => {
    // A loader's message is a diagnostic: it names the failing mechanism, and a submitter reading
    // it learns nothing they can act on.
    const detail = 'SQLITE_BUSY: database is locked';
    mountDomain('es', async () => {
      throw new Error(detail);
    });

    expect(await screen.findByText(hostCopy('es').optionsFailed())).toBeDefined();
    expect(controlOf('f_pick').textContent).not.toContain('SQLITE_BUSY');
  });
});

/**
 * A timeslot domain a host offers.
 *
 * An unlabelled slot gets the fallback: the wire states the service's civil day and the window as
 * UTC instants, so the fallback is those two facts, never the raw ISO pair and never a service
 * clock the device would have to invent. A label the host states wins over it.
 */
describe('a host-offered slot', () => {
  const SLOT = {
    slotId: 'slot_1_2026-09-09',
    localDate: '2026-09-09',
    start: '2026-09-09T09:00:00.000Z',
    end: '2026-09-09T11:00:00.000Z',
  } as const;

  function mountSlots(
    copy: HostCopy,
    items: readonly OptionItem[],
    valueDisplay?: ValueDisplay,
  ): void {
    const compiled = schemaOf([
      {
        fieldId: 'f_slot',
        primitive: 'timeslot',
        control: 'timeslot',
        optionSource: { kind: 'host', sourceId: 's_slots' },
        labelKey: 'l.slot',
      },
    ]);
    render(
      <HostCopyContext.Provider value={copy}>
        <FormProvider
          compiled={compiled}
          initialValues={{}}
          access={[{ fieldId: 'f_slot', access: 'read_write' }]}
          idFactory={seededIdFactory('slots')}
          optionSources={{ s_slots: async () => ({ items, nextCursor: null }) }}
          {...(valueDisplay === undefined ? {} : { valueDisplay })}
        >
          <RenderedForm fields={compiled.fields} translate={translate} />
          <FieldValueReader fieldId="f_slot" />
        </FormProvider>
      </HostCopyContext.Provider>,
    );
  }

  it.each([
    ['en', '9 September 2026, 9:00 AM–11:00 AM UTC'],
    ['de', '9. September 2026, 09:00–11:00 UTC'],
  ] as const)(
    'paints the window as %s prose rather than as the wire spelling',
    async (locale, sentence) => {
      mountSlots(hostCopy(locale), [{ value: SLOT, labelKey: '' }]);

      expect(await screen.findByText(sentence)).toBeDefined();
      expect(controlOf('f_slot').textContent).not.toContain('2026-09-09T09:00');
      fireEvent.click(screen.getByText(sentence));
      expect(JSON.parse(valueOf('f_slot'))).toEqual(SLOT);
    },
  );

  it('prefers the label the host states for the window it sells', async () => {
    mountSlots(hostCopy('en'), [{ value: SLOT, labelKey: 'Morning callout' }]);

    expect(await screen.findByText('Morning callout')).toBeDefined();
    expect(screen.queryByText('9 September 2026, 9:00 AM–11:00 AM UTC')).toBeNull();
  });

  it('paints the port the form provider was given instead of the catalogue prose', async () => {
    mountSlots(hostCopy('en'), [{ value: SLOT, labelKey: '' }], (value, primitive) =>
      primitive === 'timeslot' && isRecord(value) && value['slotId'] === SLOT.slotId
        ? 'Morning, 07:00 AEST'
        : undefined,
    );

    // A host that states its service zone on the provider needs no cloned copy context: the
    // catalogue's UTC prose answers only for a window the port does not format.
    expect(await screen.findByText('Morning, 07:00 AEST')).toBeDefined();
    expect(screen.queryByText('9 September 2026, 9:00 AM–11:00 AM UTC')).toBeNull();
  });

  it('paints the text a host catalogue supplies instead of its own window prose', async () => {
    // The display port belongs to the host: a service that knows its own zone states the local
    // clock here, and the renderer must not overrule it with the UTC fallback.
    const serviceCopy: HostCopy = {
      ...hostCopy('en'),
      display: (value) =>
        typeof value === 'object' && value !== null && !Array.isArray(value)
          ? 'Morning, 07:00 to 09:00 AEST'
          : undefined,
    };
    mountSlots(serviceCopy, [{ value: SLOT, labelKey: '' }]);

    expect(await screen.findByText('Morning, 07:00 to 09:00 AEST')).toBeDefined();
    expect(screen.queryByText('9 September 2026, 9:00 AM–11:00 AM UTC')).toBeNull();
  });

  it('offers the demo service windows formatted through the active locale display port', async () => {
    // The field ids are the scheduling artifact's, because the demo source answers that
    // artifact's `s_availability` contract and reads its two date dependencies.
    mount(
      [
        { fieldId: 'f_start_date', primitive: 'date', control: 'date', labelKey: 'l.start' },
        { fieldId: 'f_end_date', primitive: 'date', control: 'date', labelKey: 'l.end' },
        {
          fieldId: 'f_slot',
          primitive: 'timeslot',
          control: 'timeslot',
          optionSource: {
            kind: 'host',
            sourceId: 's_availability',
            dependsOn: ['f_start_date', 'f_end_date'],
          },
          labelKey: 'l.slot',
        },
      ],
      { f_start_date: '2026-09-01', f_end_date: '2026-09-02' },
      'f_slot',
      { s_availability: availabilitySource },
    );

    expect(await screen.findByText('1 September 2026, 9:00 AM–11:00 AM UTC')).toBeDefined();
    expect(screen.getByText('1 September 2026, 11:00 AM–1:00 PM UTC')).toBeDefined();
    expect(controlOf('f_slot').textContent).not.toContain('Morning callout');
    expect(controlOf('f_slot').textContent).not.toContain('2026-09-01');
    fireEvent.click(screen.getByText('1 September 2026, 9:00 AM–11:00 AM UTC'));
    // The hours the service keeps are stamped as the UTC instants the wire carries, so the
    // window a reader picked is the one the record states.
    expect(JSON.parse(valueOf('f_slot'))).toEqual({
      slotId: 'slot_1_2026-09-01',
      localDate: '2026-09-01',
      start: '2026-09-01T09:00:00.000Z',
      end: '2026-09-01T11:00:00.000Z',
    });
  });

  it('localizes demo service availability windows in non-English locales without ISO dates or English labels', async () => {
    const compiled = schemaOf([
      { fieldId: 'f_start_date', primitive: 'date', control: 'date', labelKey: 'l.start' },
      { fieldId: 'f_end_date', primitive: 'date', control: 'date', labelKey: 'l.end' },
      {
        fieldId: 'f_slot',
        primitive: 'timeslot',
        control: 'timeslot',
        optionSource: {
          kind: 'host',
          sourceId: 's_availability',
          dependsOn: ['f_start_date', 'f_end_date'],
        },
        labelKey: 'l.slot',
      },
    ]);
    render(
      <HostCopyContext.Provider value={hostCopy('es')}>
        <FormProvider
          compiled={compiled}
          initialValues={{ f_start_date: '2026-09-01', f_end_date: '2026-09-01' }}
          access={compiled.fields.map((field) => ({
            fieldId: field.fieldId,
            access: 'read_write' as const,
          }))}
          idFactory={seededIdFactory(`${compiled.schemaId}-es`)}
          optionSources={{ s_availability: availabilitySource }}
        >
          <RenderedForm fields={compiled.fields} translate={translate} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    expect(await screen.findByText('1 de septiembre de 2026, 09:00–11:00 UTC')).toBeDefined();
    expect(screen.getByText('1 de septiembre de 2026, 14:00–16:00 UTC')).toBeDefined();
    const slotText = controlOf('f_slot').textContent ?? '';
    expect(slotText).not.toContain('Morning');
    expect(slotText).not.toContain('2026-09-01');
  });

  it('gives every offered day and window a distinct backend slot identity', () => {
    const items = availabilityItems('2026-09-01', '2026-09-02');
    const identities = items.map((item) =>
      isRecord(item.value) ? item.value['slotId'] : undefined,
    );

    // The slot id is the booking identity a consumer keys by, so two days of the same window must
    // never present one id twice.
    expect(items).toHaveLength(6);
    expect(new Set(identities).size).toBe(items.length);
    for (const item of items) {
      expect(item.labelKey).toBe('');
    }
  });

  it('keeps a previously booked slot selected when availability resolves', async () => {
    mount(
      [
        { fieldId: 'f_start_date', primitive: 'date', control: 'date', labelKey: 'l.start' },
        { fieldId: 'f_end_date', primitive: 'date', control: 'date', labelKey: 'l.end' },
        {
          fieldId: 'f_slot',
          primitive: 'timeslot',
          control: 'timeslot',
          optionSource: {
            kind: 'host',
            sourceId: 's_availability',
            dependsOn: ['f_start_date', 'f_end_date'],
          },
          labelKey: 'l.slot',
        },
      ],
      { f_start_date: SLOT.localDate, f_end_date: '2026-09-10', f_slot: SLOT },
      'f_slot',
      { s_availability: availabilitySource },
    );

    const offered = await screen.findByRole('radio', {
      name: 'Visit window: 9 September 2026, 9:00 AM–11:00 AM UTC',
    });
    expect(offered.getAttribute('aria-checked')).toBe('true');
  });

  it('retains and displays an unloaded held booking across paged availability results without duplicating it on loadMore', async () => {
    const page1Slot = {
      slotId: 'slot_p1',
      localDate: '2026-09-09',
      start: '2026-09-09T09:00:00.000Z',
      end: '2026-09-09T11:00:00.000Z',
    } as const;
    const page2Slot = {
      slotId: 'slot_p2',
      localDate: '2026-09-10',
      start: '2026-09-10T14:00:00.000Z',
      end: '2026-09-10T16:00:00.000Z',
    } as const;
    const pagedSource: OptionLoader = async (request) => {
      if (request.cursor === null) {
        return {
          items: [{ value: page1Slot, labelKey: '' }],
          nextCursor: 'page_2',
        };
      }
      return {
        items: [{ value: page2Slot, labelKey: '' }],
        nextCursor: null,
      };
    };

    mount(
      [
        {
          fieldId: 'f_slot',
          primitive: 'timeslot',
          control: 'timeslot',
          optionSource: { kind: 'host', sourceId: 's_paged_slots' },
          labelKey: 'l.slot',
        },
      ],
      { f_slot: page2Slot },
      'f_slot',
      { s_paged_slots: pagedSource },
    );

    // Page 1 has loaded with `hasMore: true`; the held booking on page 2 remains visible and checked.
    expect(await screen.findByText('9 September 2026, 9:00 AM–11:00 AM UTC')).toBeDefined();
    const heldBeforeLoadMore = screen.getByRole('radio', {
      name: 'Visit window: 10 September 2026, 2:00 PM–4:00 PM UTC',
    });
    expect(heldBeforeLoadMore.getAttribute('aria-checked')).toBe('true');

    // Loading page 2 folds the held booking into the loaded page without rendering a duplicate.
    fireEvent.click(screen.getByRole('button', { name: hostCopy('en').loadMoreOptions() }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: hostCopy('en').loadMoreOptions() })).toBeNull();
    });
    const heldAfterLoadMore = screen.getAllByRole('radio', {
      name: 'Visit window: 10 September 2026, 2:00 PM–4:00 PM UTC',
    });
    expect(heldAfterLoadMore).toHaveLength(1);
    expect(heldAfterLoadMore[0]?.getAttribute('aria-checked')).toBe('true');
  });

  it('deduplicates repeated items from later pages while keeping first position and latest state', async () => {
    const slotA = {
      slotId: 'slot_a',
      localDate: '2026-09-09',
      start: '2026-09-09T09:00:00.000Z',
      end: '2026-09-09T11:00:00.000Z',
    } as const;
    const slotB = {
      slotId: 'slot_b',
      localDate: '2026-09-09',
      start: '2026-09-09T12:00:00.000Z',
      end: '2026-09-09T14:00:00.000Z',
    } as const;
    const pagedSource: OptionLoader = async (request) => {
      if (request.cursor === null) {
        return {
          items: [
            { value: slotA, labelKey: 'l.first', available: true },
            { value: slotB, labelKey: 'l.second', available: true },
          ],
          nextCursor: 'page_2',
        };
      }
      return {
        items: [
          {
            value: slotA,
            labelKey: 'l.first',
            available: false,
            unavailableMessageKey: 'l.unavailable',
          },
        ],
        nextCursor: null,
      };
    };

    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      mount(
        [
          {
            fieldId: 'f_slot',
            primitive: 'timeslot',
            control: 'timeslot',
            optionSource: { kind: 'host', sourceId: 's_dedup_slots' },
            labelKey: 'l.slot',
          },
        ],
        {},
        'f_slot',
        { s_dedup_slots: pagedSource },
      );

      expect(await screen.findByText('First')).toBeDefined();
      fireEvent.click(screen.getByRole('button', { name: hostCopy('en').loadMoreOptions() }));
      await waitFor(() => {
        expect(screen.queryByRole('button', { name: hostCopy('en').loadMoreOptions() })).toBeNull();
      });

      const radios = screen.getAllByRole('radio');
      expect(radios).toHaveLength(2);
      // Slot A stays in its original first position with the latest unavailable reason and cannot be chosen.
      expect(radios[0]?.getAttribute('aria-label')).toContain('First');
      expect(radios[0]?.getAttribute('aria-disabled')).toBe('true');
      expect(radios[1]?.getAttribute('aria-label')).toContain('Second');
      expect(radios[1]?.getAttribute('aria-disabled')).toBeNull();
      expect(screen.getByText('Not available with this record')).toBeDefined();
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });
});

describe('the application frame', () => {
  it('keeps taps through the keyboard and puts the scroll view inside the safe area', async () => {
    const recorded: { readonly keyboardShouldPersistTaps?: unknown }[] = [];
    vi.resetModules();
    vi.doMock('react-native', async (importOriginal) => {
      const react = await import('react');
      const actual = await importOriginal<typeof import('react-native')>();
      const ScrollView = actual.ScrollView;
      function RecordingScrollView(props: ComponentProps<typeof ScrollView>): ReactElement {
        recorded.push(props);
        return react.createElement(ScrollView, props);
      }
      return { ...actual, ScrollView: RecordingScrollView };
    });
    try {
      const { default: App } = await import('../../App');
      render(<App />);

      expect(recorded.at(-1)?.keyboardShouldPersistTaps).toBe('handled');
      const safeArea = screen.getByTestId('screen-safe-area');
      const keyboard = screen.getByTestId('screen-keyboard');
      const scroll = screen.getByTestId('detail-scroll');
      expect(safeArea.contains(keyboard)).toBe(true);
      expect(keyboard.contains(scroll)).toBe(true);
    } finally {
      vi.doUnmock('react-native');
      vi.resetModules();
    }
  });
});

describe('touch targets', () => {
  it('paints option chips at least 44pt tall and wide', () => {
    mount(
      [
        {
          fieldId: 'f_pick',
          primitive: 'boolean',
          control: 'select',
          labelKey: 'l.pick',
          options: [
            { code: 'true', labelKey: 'l.on' },
            { code: 'false', labelKey: 'l.off' },
          ],
        },
      ],
      {},
      'f_pick',
    );

    const option = screen.getByText('On').closest('[role="radio"]');
    if (!(option instanceof HTMLElement)) throw new Error('no option chip');
    // The floor lives once in the shared option styles, so one chip proves every toggle that
    // rides them: choice, boolean choice, multiselect, source list and quantity units.
    expect(getComputedStyle(option).minHeight).toBe('44px');
    expect(getComputedStyle(option).minWidth).toBe('44px');
  });

  it('paints quantity unit chips at the same floor', () => {
    mount(
      [
        {
          fieldId: 'f_qty',
          primitive: 'quantity',
          control: 'quantity',
          units: ['kg', 'g'],
          scale: 0,
          labelKey: 'l.qty',
        },
      ],
      {},
      'f_qty',
    );

    const unit = screen.getByText('kg').closest('[role="radio"]');
    if (!(unit instanceof HTMLElement)) throw new Error('no unit chip');
    expect(getComputedStyle(unit).minHeight).toBe('44px');
    expect(getComputedStyle(unit).minWidth).toBe('44px');
  });
});

describe('the return key', () => {
  it('moves focus to the next control and blurs the last one', () => {
    mount(
      [
        { fieldId: 'f_first', primitive: 'string', control: 'text', labelKey: 'l.first' },
        { fieldId: 'f_second', primitive: 'string', control: 'text', labelKey: 'l.second' },
      ],
      {},
      'f_first',
    );

    const first = inputOf('f_first');
    const second = inputOf('f_second');
    expect(first.getAttribute('enterkeyhint')).toBe('next');
    expect(second.getAttribute('enterkeyhint')).toBe('next');

    first.focus();
    fireEvent.keyDown(first, { key: 'Enter' });
    expect(document.activeElement).toBe(second);

    fireEvent.keyDown(second, { key: 'Enter' });
    expect(document.activeElement).toBe(document.body);
  });

  it('commits the tags draft on submit without waiting for blur', () => {
    mount(
      [
        {
          fieldId: 'f_tags',
          primitive: 'array',
          control: 'tags',
          items: { primitive: 'string' },
          labelKey: 'l.tags',
        },
      ],
      { f_tags: [] },
      'f_tags',
    );

    const input = inputOf('f_tags');
    fireEvent.change(input, { target: { value: 'A, B' } });
    // The draft is local state: nothing reaches the record until the entry is committed.
    expect(valueOf('f_tags')).toBe('[]');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(valueOf('f_tags')).toBe('["A","B"]');
  });
});

describe('a money entry', () => {
  it('shows the currency beside the input without renaming it, and writes the same wire value', () => {
    mount(
      [
        {
          fieldId: 'f_price',
          primitive: 'money',
          control: 'money',
          currency: 'EUR',
          scale: 2,
          labelKey: 'l.price',
        },
      ],
      {},
      'f_price',
    );

    const control = controlOf('f_price');
    const adornment = control.querySelector('[aria-hidden="true"]');
    expect(adornment?.textContent).toBe('EUR');
    // The adornment sits outside the accessible name: the input is still just its label.
    const input = screen.getByRole('textbox', { name: 'Price' });
    if (!(input instanceof HTMLInputElement)) throw new Error('no money input');

    fireEvent.change(input, { target: { value: '12.50' } });
    fireEvent.blur(input);
    expect(JSON.parse(valueOf('f_price'))).toEqual({
      minor: '1250',
      currency: 'EUR',
      scale: 2,
    });
  });

  it('commits on submit and advances focus without waiting for blur', () => {
    mount(
      [
        {
          fieldId: 'f_price',
          primitive: 'money',
          control: 'money',
          currency: 'EUR',
          scale: 2,
          labelKey: 'l.price',
        },
        { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' },
      ],
      {},
      'f_price',
    );

    const amount = inputOf('f_price');
    fireEvent.change(amount, { target: { value: '12.50' } });
    fireEvent.keyDown(amount, { key: 'Enter' });
    expect(JSON.parse(valueOf('f_price'))).toEqual({
      minor: '1250',
      currency: 'EUR',
      scale: 2,
    });
    expect(document.activeElement).toBe(inputOf('f_note'));
  });
});

/**
 * A quantity is one value with two members, so the entry owns the number and the field the unit.
 *
 * The buffer keeps text the wire cannot hold yet and states why, so a refused amount never reaches
 * the session and never vanishes under the cursor.
 */
describe('a quantity entry', () => {
  function ResetQuantity(): ReactElement {
    const form = useForm();
    return (
      <button type="button" onClick={() => form.reset({})}>
        Reset quantity
      </button>
    );
  }

  /** Withdraws the answer that enables the amount, from inside the mounted session. */
  function CloseGate(): ReactElement {
    const gate = useField('f_gate');
    return (
      <button type="button" onClick={() => gate.setValue(false)}>
        Close the gate
      </button>
    );
  }

  function mountQuantity(
    initialValues: Readonly<Record<string, WireValue>> = {},
    accessory?: ReactElement,
    locale?: string,
  ): void {
    const compiled = schemaOf([
      {
        fieldId: 'f_qty',
        primitive: 'quantity',
        control: 'quantity',
        units: ['kg', 'g'],
        scale: 2,
        labelKey: 'l.qty',
      },
    ]);
    mountCompiled({
      compiled,
      initialValues,
      observedFieldId: 'f_qty',
      ...(accessory === undefined ? {} : { accessory }),
      ...(locale === undefined ? {} : { locale }),
    });
  }

  it('writes the canonical amount under the declared unit', () => {
    mountQuantity();
    const input = inputOf('f_qty');
    fireEvent.change(input, { target: { value: '01.50' } });
    // One stored value, not two spellings of one amount.
    expect(valueOf('f_qty')).toBe('{"value":"1.5","unit":"kg"}');
    fireEvent.blur(input);
    expect(input.value).toBe('1.5');
  });

  it('clears a committed amount when the reader empties the entry', () => {
    mountQuantity({ f_qty: { value: '1.5', unit: 'kg' } });
    const input = inputOf('f_qty');

    fireEvent.change(input, { target: { value: '' } });
    expect(input.value).toBe('');
    fireEvent.blur(input);

    expect(valueOf('f_qty')).toBe('null');
    expect(input.value).toBe('');
  });

  it('discards a refused draft and unit choice when the form resets', () => {
    mountQuantity({ f_qty: { value: '1.5', unit: 'kg' } }, <ResetQuantity />);
    const input = inputOf('f_qty');
    fireEvent.click(screen.getByRole('radio', { name: 'Quantity: g' }));
    fireEvent.change(input, { target: { value: '9.999' } });
    expect(screen.getByText('Use at most 2 decimal places.')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Reset quantity' }));

    expect(valueOf('f_qty')).toBe('null');
    expect(input.value).toBe('');
    expect(screen.queryByText('Use at most 2 decimal places.')).toBeNull();
    expect(screen.getByRole('radio', { name: 'Quantity: kg' }).getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it('refuses more decimal places than the declaration admits, then accepts a shorter one', () => {
    mountQuantity();
    const input = inputOf('f_qty');
    fireEvent.change(input, { target: { value: '1.005' } });
    expect(screen.getByText('Use at most 2 decimal places.')).toBeDefined();
    expect(valueOf('f_qty')).toBe('null');

    fireEvent.change(input, { target: { value: '1.05' } });
    expect(screen.queryByText('Use at most 2 decimal places.')).toBeNull();
    expect(valueOf('f_qty')).toBe('{"value":"1.05","unit":"kg"}');
  });

  it('refuses an entry that is not a number and keeps what was typed', () => {
    mountQuantity();
    const input = inputOf('f_qty');
    fireEvent.change(input, { target: { value: '1e3' } });
    expect(input.value).toBe('1e3');
    expect(screen.getByText('Use digits only, with an optional leading minus.')).toBeDefined();
    expect(valueOf('f_qty')).toBe('null');
  });

  it('holds the prefixes of a number without accusing the reader', () => {
    mountQuantity();
    const input = inputOf('f_qty');
    for (const prefix of ['-', '.', '-.']) {
      fireEvent.change(input, { target: { value: prefix } });
      expect(input.value).toBe(prefix);
      expect(controlOf('f_qty').querySelector('[role="alert"]')).toBeNull();
    }
    fireEvent.change(input, { target: { value: '-12.5' } });
    expect(valueOf('f_qty')).toBe('{"value":"-12.5","unit":"kg"}');
  });

  it('links a refused amount to the unit options as well as the amount input', () => {
    mountQuantity();
    fireEvent.change(inputOf('f_qty'), { target: { value: '9.999' } });

    for (const unit of screen.getAllByRole('radio')) {
      expect(unit.getAttribute('aria-invalid')).toBe('true');
      const describedBy = unit.getAttribute('aria-describedby') ?? '';
      const descriptions = describedBy
        .split(/\s+/u)
        .filter((id) => id !== '')
        .map((id) => document.getElementById(id)?.textContent);
      expect(descriptions).toContain('Use at most 2 decimal places.');
    }
  });

  it('rewrites the committed amount in the unit the reader chooses', () => {
    mountQuantity();
    fireEvent.change(inputOf('f_qty'), { target: { value: '1.5' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Quantity: g' }));
    expect(valueOf('f_qty')).toBe('{"value":"1.5","unit":"g"}');
  });

  it('uses a pending unit for the first amount and retires it on reset', () => {
    mountQuantity({}, <ResetQuantity />, 'de');
    fireEvent.click(screen.getByRole('radio', { name: 'Quantity: g' }));
    fireEvent.change(inputOf('f_qty'), { target: { value: '1,5' } });
    expect(valueOf('f_qty')).toBe('{"value":"1.5","unit":"g"}');

    fireEvent.change(inputOf('f_qty'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset quantity' }));
    fireEvent.change(inputOf('f_qty'), { target: { value: '2,5' } });
    expect(valueOf('f_qty')).toBe('{"value":"2.5","unit":"kg"}');
  });

  it('keeps a refused localized draft when the unit changes, then writes the correction', () => {
    mountQuantity({ f_qty: { value: '1.5', unit: 'kg' } }, undefined, 'de');
    const input = inputOf('f_qty');
    fireEvent.change(input, { target: { value: '9,999' } });

    fireEvent.click(screen.getByRole('radio', { name: 'Quantity: g' }));
    expect(input.value).toBe('9,999');
    expect(valueOf('f_qty')).toBe('{"value":"1.5","unit":"g"}');
    expect(controlOf('f_qty').textContent).toContain(
      hostCopy('de').buffer('buffer.quantity.scale_exceeded', { scale: 2 }),
    );

    fireEvent.change(input, { target: { value: '1,05' } });
    expect(valueOf('f_qty')).toBe('{"value":"1.05","unit":"g"}');
    expect(controlOf('f_qty').querySelector('[role="alert"]')).toBeNull();
  });

  it('keeps a refused amount and its reason when the reader leaves the field', () => {
    mountQuantity();
    const input = inputOf('f_qty');
    fireEvent.change(input, { target: { value: '9.999' } });
    fireEvent.blur(input);
    expect(input.value).toBe('9.999');
    expect(screen.getByText('Use at most 2 decimal places.')).toBeDefined();
    expect(valueOf('f_qty')).toBe('null');
  });

  it('prints and reads a comma-decimal amount in the session locale', () => {
    mountQuantity({ f_qty: { value: '1234.5', unit: 'kg' } }, undefined, 'de');
    const input = inputOf('f_qty');
    expect(input.value).toBe('1.234,5');

    fireEvent.change(input, { target: { value: '2.500,25' } });
    // One stored amount in canonical wire text, whatever marks the reader typed it with.
    expect(valueOf('f_qty')).toBe('{"value":"2500.25","unit":"kg"}');
  });

  it('restates an over-scale refusal as a quantity rather than a money amount', () => {
    mountQuantity({}, undefined, 'es');
    fireEvent.change(inputOf('f_qty'), { target: { value: '1,005' } });

    const alert = controlOf('f_qty').querySelector('[role="alert"]');
    // Spanish states the quantity's own sentence, which the money sentence is a prefix of.
    expect(alert?.textContent).toBe(
      hostCopy('es').buffer('buffer.quantity.scale_exceeded', { scale: 2 }),
    );
    expect(valueOf('f_qty')).toBe('null');
  });

  it('canonicalizes a localized entry on submit and reprints it in the locale', () => {
    mountQuantity({}, undefined, 'de');
    const input = inputOf('f_qty');
    fireEvent.change(input, { target: { value: '01,50' } });
    expect(valueOf('f_qty')).toBe('{"value":"1.5","unit":"kg"}');
    expect(input.value).toBe('01,50');

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input.value).toBe('1,5');
  });

  it('restores the committed unit when the form resets after a unit switch', () => {
    mountQuantity({ f_qty: { value: '1.5', unit: 'kg' } }, <ResetQuantity />, 'fr');
    const input = inputOf('f_qty');
    expect(input.value).toBe('1,5');

    fireEvent.click(screen.getByRole('radio', { name: 'Quantity: g' }));
    expect(valueOf('f_qty')).toBe('{"value":"1.5","unit":"g"}');

    fireEvent.click(screen.getByRole('button', { name: 'Reset quantity' }));
    expect(screen.getByRole('radio', { name: 'Quantity: kg' }).getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it('records the visit after a refused draft is left, so the requirement is revealed', () => {
    mountCompiled({
      compiled: failingDocument(
        [
          {
            fieldId: 'f_qty',
            primitive: 'quantity',
            control: 'quantity',
            units: ['kg', 'g'],
            scale: 2,
            labelKey: 'l.qty',
          },
        ],
        'f_qty',
      ),
      initialValues: {},
      observedFieldId: 'f_qty',
      locale: 'de',
    });

    const input = inputOf('f_qty');
    fireEvent.change(input, { target: { value: '9,999' } });
    expect(valueOf('f_qty')).toBe('null');
    // The reveal policy has not seen the reader leave yet.
    expect(screen.queryByText(CHECK_FAILURE)).toBeNull();

    fireEvent.blur(input);
    expect(screen.getByText(CHECK_FAILURE)).toBeDefined();
    // The refused draft is still the reader's, with its own reason beside it.
    expect(input.value).toBe('9,999');
    expect(controlOf('f_qty').querySelector('[role="alert"]')).not.toBeNull();
  });

  it('paints a write the session refuses while the reader is still in the field', () => {
    const gate: CompiledField = {
      fieldId: 'f_gate',
      primitive: 'boolean',
      control: 'switch',
      labelKey: 'l.on',
    };
    const amount: CompiledField = {
      fieldId: 'f_qty',
      primitive: 'quantity',
      control: 'quantity',
      units: ['kg', 'g'],
      scale: 2,
      labelKey: 'l.qty',
    };
    const compiled: CompiledSchema = {
      ...schemaOf([gate, amount]),
      rules: [
        {
          ruleId: 'r_qty_enabled',
          kind: 'enabled',
          scope: 'field',
          fieldId: 'f_qty',
          evaluateOn: 'client',
          expr: { kind: 'path', path: 'f_gate' },
        },
      ],
    };

    mountCompiled({
      compiled,
      initialValues: { f_gate: true },
      observedFieldId: 'f_qty',
      locale: 'de',
      accessory: <CloseGate />,
    });

    const input = inputOf('f_qty');
    fireEvent.change(input, { target: { value: '1' } });
    expect(valueOf('f_qty')).toBe('{"value":"1","unit":"kg"}');

    fireEvent.click(screen.getByRole('button', { name: 'Close the gate' }));

    // The next keystroke arrives at a binding the session no longer lets write. The guard paints
    // the refusal beside the field rather than throwing it out of the keystroke handler, and the
    // committed amount stays the one the reader was allowed to write. The entry itself is refused
    // before it becomes a draft, so the field goes on showing that committed amount rather than
    // claiming a measurement the record does not hold.
    fireEvent.change(input, { target: { value: '2' } });
    expect(valueOf('f_qty')).toBe('{"value":"1","unit":"kg"}');
    expect(input.value).toBe('1');
    expect(controlOf('f_qty').querySelector('[role="alert"]')).not.toBeNull();

    // Leaving the field is total as well: the refused commit reports through the same guard instead
    // of escaping the blur handler, so the visit that follows is never skipped by a throw.
    expect(() => fireEvent.blur(input)).not.toThrow();
    expect(valueOf('f_qty')).toBe('{"value":"1","unit":"kg"}');
  });
});

/**
 * The buffered numeric controls a reader types into, in the session's language.
 *
 * A locale decides which marks a keystroke is read under and which marks a committed value prints
 * with; it never decides the value. These cases mount the real renderer with a `locale` and drive
 * the real entries, so the printing, the parsing and the refusal wording are the ones a device
 * shows with no second translation step.
 */
describe('a buffered numeric entry in the session locale', () => {
  /**
   * The printed spelling of `12345.67` and the entry naming `23456.78`, per locale.
   *
   * Spanish and Italian leave a four-digit integer ungrouped, so every case here uses five whole
   * digits: the grouping mark is part of what a locale prints, not only the decimal mark.
   */
  const MARKS_CASES = [
    { locale: 'en', printed: '12,345.67', typed: '23,456.78' },
    { locale: 'de', printed: '12.345,67', typed: '23.456,78' },
    { locale: 'es', printed: '12.345,67', typed: '23.456,78' },
    { locale: 'fr', printed: '12 345,67', typed: '23 456,78' },
  ] as const;

  const DECIMAL_FIELD: CompiledField = {
    fieldId: 'f_rate',
    primitive: 'decimal',
    control: 'decimal',
    labelKey: 'l.rate',
  };

  /** A whole-number percentage, whose refusals name the percent rather than a bare integer. */
  const WHOLE_PERCENTAGE_FIELD: CompiledField = {
    fieldId: 'f_pct',
    primitive: 'integer',
    control: 'percentage',
    labelKey: 'l.pct',
  };

  /** One form whose language the case changes without unmounting the controls. */
  function LocaleSwitch({
    fields,
    locales,
  }: {
    readonly fields: readonly CompiledField[];
    readonly locales: readonly string[];
  }): ReactElement {
    const [locale, setLocale] = useState(locales[0] ?? 'en');
    return (
      <>
        {locales.map((option) => (
          <button key={option} type="button" onClick={() => setLocale(option)}>
            {`locale:${option}`}
          </button>
        ))}
        {/* The language switch a host performs: the copy and the tree's marks change together. */}
        <HostCopyContext.Provider value={hostCopy(locale)}>
          <RenderedForm fields={fields} translate={translate} locale={locale} />
        </HostCopyContext.Provider>
      </>
    );
  }

  it.each(MARKS_CASES)(
    'prints a clean decimal and reads its marks in $locale',
    ({ locale, printed, typed }) => {
      mountCompiled({
        compiled: schemaOf([DECIMAL_FIELD]),
        initialValues: { f_rate: '12345.67' },
        observedFieldId: 'f_rate',
        locale,
      });

      const input = inputOf('f_rate');
      expect(input.value).toBe(printed);

      fireEvent.change(input, { target: { value: typed } });
      // The committed value is canonical text whatever marks the reader typed it with.
      expect(JSON.parse(valueOf('f_rate'))).toBe('23456.78');
    },
  );

  it('follows the session locale when the rendered form omits its locale prop', () => {
    const compiled: CompiledSchema = {
      ...schemaOf([DECIMAL_FIELD]),
      locales: ['de'],
      defaultLocale: 'de',
    };
    render(
      <FormProvider
        compiled={compiled}
        initialValues={{ f_rate: '1234.5' }}
        access={[{ fieldId: 'f_rate', access: 'read_write' }]}
        idFactory={seededIdFactory('session-locale-buffer')}
      >
        <RenderedForm fields={compiled.fields} translate={translate} />
      </FormProvider>,
    );

    expect(inputOf('f_rate').value).toBe('1.234,5');
  });

  it.each([
    { kind: 'a no-break space', pasted: '12\u00A0345,67' },
    { kind: 'a narrow no-break space', pasted: '12\u202F345,67' },
  ])('reads $kind pasted from a spreadsheet as the French group mark', ({ pasted }) => {
    mountCompiled({
      compiled: schemaOf([DECIMAL_FIELD]),
      initialValues: {},
      observedFieldId: 'f_rate',
      locale: 'fr',
    });

    fireEvent.change(inputOf('f_rate'), { target: { value: pasted } });
    expect(JSON.parse(valueOf('f_rate'))).toBe('12345.67');
  });

  it('refuses an ambiguous grouped entry without writing a value', () => {
    mountCompiled({
      compiled: schemaOf([DECIMAL_FIELD]),
      initialValues: { f_rate: '1.5' },
      observedFieldId: 'f_rate',
      locale: 'de',
    });

    const input = inputOf('f_rate');
    fireEvent.change(input, { target: { value: '1,2,3' } });
    // The entry stays as typed and the committed value is untouched.
    expect(input.value).toBe('1,2,3');
    expect(JSON.parse(valueOf('f_rate'))).toBe('1.5');
    const refusal = hostCopy('de').buffer('buffer.decimal.one_point', undefined);
    expect(controlOf('f_rate').textContent).toContain(refusal);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const descriptions = (input.getAttribute('aria-describedby') ?? '')
      .split(/\s+/u)
      .filter((id) => id !== '')
      .map((id) => document.getElementById(id)?.textContent);
    expect(descriptions).toContain(refusal);
  });

  it.each(MARKS_CASES)(
    'writes a localized money entry as one canonical amount in $locale',
    ({ locale, printed, typed }) => {
      mountCompiled({
        compiled: schemaOf([
          {
            fieldId: 'f_price',
            primitive: 'money',
            control: 'money',
            currency: 'EUR',
            scale: 2,
            labelKey: 'l.price',
          },
        ]),
        initialValues: { f_price: { minor: '1234567', currency: 'EUR', scale: 2 } },
        observedFieldId: 'f_price',
        locale,
      });

      const input = inputOf('f_price');
      expect(input.value).toBe(printed);

      fireEvent.change(input, { target: { value: typed } });
      expect(JSON.parse(valueOf('f_price'))).toEqual({
        minor: '2345678',
        currency: 'EUR',
        scale: 2,
      });
    },
  );

  it.each([
    { locale: 'en', entry: '1.5', reason: 'buffer.percentage.no_point' },
    { locale: 'es', entry: '1,5', reason: 'buffer.percentage.no_point' },
    { locale: 'de', entry: 'viele', reason: 'buffer.percentage.digits' },
    { locale: 'fr', entry: '99999999999999999999', reason: 'buffer.percentage.not_safe' },
  ] as const)(
    'restates a whole-number refusal as $reason on a percentage in $locale',
    ({ locale, entry, reason }) => {
      mountCompiled({
        compiled: schemaOf([WHOLE_PERCENTAGE_FIELD]),
        initialValues: {},
        observedFieldId: 'f_pct',
        locale,
      });

      fireEvent.change(inputOf('f_pct'), { target: { value: entry } });
      expect(controlOf('f_pct').textContent).toContain(hostCopy(locale).buffer(reason, undefined));
      expect(JSON.parse(valueOf('f_pct'))).toBeNull();
    },
  );

  it('keeps a decimal percentage on the decimal wording', () => {
    mountCompiled({
      compiled: schemaOf([
        { fieldId: 'f_pct', primitive: 'decimal', control: 'percentage', labelKey: 'l.pct' },
      ]),
      initialValues: {},
      observedFieldId: 'f_pct',
      locale: 'es',
    });

    fireEvent.change(inputOf('f_pct'), { target: { value: '1,2,3' } });
    expect(controlOf('f_pct').textContent).toContain(
      hostCopy('es').buffer('buffer.decimal.one_point', undefined),
    );
    expect(JSON.parse(valueOf('f_pct'))).toBeNull();
  });

  it('steps a decimal slider onto canonical wire values in a comma-decimal locale', () => {
    mountCompiled({
      compiled: schemaOf([
        {
          fieldId: 'f_step',
          primitive: 'decimal',
          control: 'slider',
          labelKey: 'l.price',
          minimum: '0',
          maximum: '10',
          step: '0.5',
        },
      ]),
      initialValues: { f_step: '0' },
      observedFieldId: 'f_step',
      locale: 'de',
    });

    const input = inputOf('f_step');
    expect(input.value).toBe('0');

    fireEvent.change(input, { target: { value: '0,5' } });
    expect(JSON.parse(valueOf('f_step'))).toBe('0.5');
    expect(input.value).toBe('0,5');

    fireEvent.click(
      screen.getByRole('button', { name: hostCopy('de').integerStep('Price', 'increase') }),
    );
    expect(JSON.parse(valueOf('f_step'))).toBe('1');
    // The stepper writes the value itself, so the canonical text never returns to a localised
    // entry that a comma-decimal locale would refuse.
    expect(controlOf('f_step').querySelector('[role="alert"]')).toBeNull();

    fireEvent.click(
      screen.getByRole('button', { name: hostCopy('de').integerStep('Price', 'decrease') }),
    );
    expect(JSON.parse(valueOf('f_step'))).toBe('0.5');
    expect(input.value).toBe('0,5');
  });

  it('writes a whole-number slider step as the number the wire holds', () => {
    mountCompiled({
      compiled: schemaOf([
        {
          fieldId: 'f_whole',
          primitive: 'integer',
          control: 'slider',
          labelKey: 'l.price',
          minimum: 0,
          maximum: 10,
          step: 1,
        },
      ]),
      initialValues: { f_whole: 2 },
      observedFieldId: 'f_whole',
      locale: 'es',
    });

    fireEvent.click(
      screen.getByRole('button', { name: hostCopy('es').integerStep('Price', 'increase') }),
    );
    // The wire holds a number for an integer control, not the text the stepper displays.
    const written: unknown = JSON.parse(valueOf('f_whole'));
    expect(written).toBe(3);
    expect(inputOf('f_whole').value).toBe('3');
  });

  it('commits and canonicalizes a quantity draft that becomes valid in a new locale', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_qty',
        primitive: 'quantity',
        control: 'quantity',
        units: ['kg', 'g'],
        scale: 2,
        labelKey: 'l.qty',
      },
    ];
    mountCompiled({
      compiled: schemaOf(fields),
      initialValues: {},
      observedFieldId: 'f_qty',
      form: <LocaleSwitch fields={fields} locales={['en', 'de']} />,
    });

    const input = inputOf('f_qty');
    fireEvent.change(input, { target: { value: '01,50' } });
    expect(valueOf('f_qty')).toBe('null');
    fireEvent.click(screen.getByRole('button', { name: 'locale:de' }));
    expect(input.value).toBe('01,50');

    fireEvent.blur(input);
    expect(valueOf('f_qty')).toBe('{"value":"1.5","unit":"kg"}');
    expect(input.value).toBe('1,5');
  });

  it('reprints a clean entry in a new locale and keeps a half-typed one as typed', () => {
    const fields: readonly CompiledField[] = [DECIMAL_FIELD];
    mountCompiled({
      compiled: schemaOf(fields),
      initialValues: { f_rate: '1234.56' },
      observedFieldId: 'f_rate',
      form: <LocaleSwitch fields={fields} locales={['en', 'de']} />,
    });

    expect(inputOf('f_rate').value).toBe('1,234.56');

    fireEvent.click(screen.getByRole('button', { name: 'locale:de' }));
    // The committed amount is the buffer's baseline, so the switch reprints it in the new marks.
    expect(inputOf('f_rate').value).toBe('1.234,56');

    fireEvent.change(inputOf('f_rate'), { target: { value: '-' } });
    fireEvent.click(screen.getByRole('button', { name: 'locale:en' }));
    // A half-typed entry is the reader's, not the committed value, so no switch rewrites it.
    expect(inputOf('f_rate').value).toBe('-');
    expect(JSON.parse(valueOf('f_rate'))).toBe('1234.56');
  });
});

describe('typed host capture action ports', () => {
  function audio(mime: string, byteSize = 2048, id = 'm_voice_1'): WireRecord {
    return {
      id,
      mime,
      byteSize,
      sha256: 'e'.repeat(64),
      tags: [],
      status: 'CAPTURED',
    };
  }

  it('captures and clears a media_ref through HostActions.captureMedia', async () => {
    const captured = {
      id: 'm_photo_1',
      mime: 'image/jpeg',
      byteSize: 2048,
      sha256: 'a'.repeat(64),
      tags: [],
      status: 'CAPTURED',
    };
    const captureMedia = vi.fn(async () => captured);
    mount(
      [
        {
          fieldId: 'f_photo',
          primitive: 'media_ref',
          control: 'media_capture',
          accept: ['image/jpeg'],
          maxBytes: 5_000_000,
          labelKey: 'l.photo',
        },
      ],
      {},
      'f_photo',
      undefined,
      { captureMedia },
    );

    fireEvent.click(screen.getByLabelText('Site photo: Attach file'));
    await waitFor(() => {
      expect(captureMedia).toHaveBeenCalledWith('f_photo', {
        label: 'Site photo',
        accept: ['image/jpeg'],
        maxBytes: 5_000_000,
        signal: expect.any(AbortSignal),
      });
      expect(JSON.parse(valueOf('f_photo'))).toEqual(captured);
    });

    fireEvent.click(screen.getByLabelText('Remove Site photo'));
    expect(valueOf('f_photo')).toBe('null');
  });

  it('captures a canonical coordinate through HostActions.capturePosition and reports denial', async () => {
    const capturePosition = vi
      .fn<NonNullable<HostActions['capturePosition']>>()
      .mockResolvedValueOnce({
        outcome: 'granted',
        latitude: 42.3601,
        longitude: -71.0589,
        accuracy: 12.5,
        capturedAt: '2026-09-01T09:30:00.000Z',
      })
      .mockResolvedValueOnce({ outcome: 'denied' });

    mount(
      [
        {
          fieldId: 'f_location',
          primitive: 'coordinate',
          control: 'map',
          labelKey: 'l.location',
        },
      ],
      {},
      'f_location',
      undefined,
      { capturePosition },
    );

    fireEvent.click(screen.getByLabelText('Use my location for Site location'));
    await waitFor(() => {
      expect(JSON.parse(valueOf('f_location'))).toEqual({
        latitude: '42.3601',
        longitude: '-71.0589',
        accuracy: '12.5',
      });
    });

    await pressEnabled(screen.getByLabelText('Use my location for Site location'));
    expect(await screen.findByText(/Location permission was denied/u)).toBeDefined();
  });

  it.each(['select', 'radio', 'combobox'] as const)(
    'routes duration %s option matching and writes through optionCodeValue',
    (control) => {
      mount(
        [
          {
            fieldId: 'f_wait',
            primitive: 'duration',
            control,
            unit: 'minutes',
            labelKey: 'l.wait',
            options: [
              { code: 15, labelKey: 'l.first' },
              { code: 30, labelKey: 'l.second' },
            ],
          },
        ],
        { f_wait: { amount: 15, unit: 'minutes' } },
        'f_wait',
      );

      const radios = [...controlOf('f_wait').querySelectorAll('[role="radio"]')];
      expect(radios[0]?.getAttribute('aria-checked')).toBe('true');
      expect(radios[1]?.getAttribute('aria-checked')).toBe('false');

      fireEvent.click(screen.getByText('Second'));
      expect(JSON.parse(valueOf('f_wait'))).toEqual({ amount: 30, unit: 'minutes' });
    },
  );

  it('routes duration[] multiselect options through optionCodeValue', () => {
    mount(
      [
        {
          fieldId: 'f_waits',
          primitive: 'array',
          control: 'multiselect',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'duration', unit: 'minutes' },
          labelKey: 'l.wait',
          options: [
            { code: 15, labelKey: 'l.first' },
            { code: 30, labelKey: 'l.second' },
          ],
        },
      ],
      { f_waits: [{ amount: 15, unit: 'minutes' }] },
      'f_waits',
    );

    const boxes = [...controlOf('f_waits').querySelectorAll('[role="checkbox"]')];
    expect(boxes[0]?.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByText('Second'));
    expect(JSON.parse(valueOf('f_waits'))).toEqual([
      { amount: 15, unit: 'minutes' },
      { amount: 30, unit: 'minutes' },
    ]);
  });

  it('routes media_ref[] tags fields to MediaEntry so items can be appended and removed', async () => {
    const first = {
      id: 'm_doc_1',
      mime: 'application/pdf',
      byteSize: 1024,
      sha256: 'a'.repeat(64),
      tags: [],
      status: 'CAPTURED',
    };
    const second = {
      id: 'm_doc_2',
      mime: 'application/pdf',
      byteSize: 2048,
      sha256: 'b'.repeat(64),
      tags: [],
      status: 'CAPTURED',
    };
    const captureMedia = vi
      .fn<NonNullable<HostActions['captureMedia']>>()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);

    mount(
      [
        {
          fieldId: 'f_pet_document',
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'media_ref' },
          accept: ['application/pdf'],
          maxBytes: 5_000_000,
          labelKey: 'l.photo',
        },
      ],
      { f_pet_document: [] },
      'f_pet_document',
      undefined,
      { captureMedia },
    );

    fireEvent.click(screen.getByLabelText('Site photo: Attach file'));
    await waitFor(() => expect(JSON.parse(valueOf('f_pet_document'))).toEqual([first]));

    await pressEnabled(screen.getByLabelText('Site photo: Attach file'));
    await waitFor(() => expect(JSON.parse(valueOf('f_pet_document'))).toEqual([first, second]));

    fireEvent.click(screen.getByLabelText('Remove PDF · 1 KB'));
    expect(JSON.parse(valueOf('f_pet_document'))).toEqual([second]);
  });

  it('refuses captured media_ref outside declared accept/minBytes/maxBytes before writing', async () => {
    const oversized = {
      id: 'm_big',
      mime: 'image/jpeg',
      byteSize: 2_500_000,
      sha256: 'c'.repeat(64),
      tags: [],
      status: 'CAPTURED',
    };
    const wrongType = {
      id: 'm_gif',
      mime: 'image/gif',
      byteSize: 1024,
      sha256: 'd'.repeat(64),
      tags: [],
      status: 'CAPTURED',
    };
    const captureMedia = vi
      .fn<NonNullable<HostActions['captureMedia']>>()
      .mockResolvedValueOnce(oversized)
      .mockResolvedValueOnce(wrongType);

    mount(
      [
        {
          fieldId: 'f_photo',
          primitive: 'media_ref',
          control: 'media_capture',
          accept: ['image/jpeg'],
          minBytes: 500,
          maxBytes: 1_500_000,
          labelKey: 'l.photo',
        },
      ],
      {},
      'f_photo',
      undefined,
      { captureMedia },
    );

    fireEvent.click(screen.getByLabelText('Site photo: Attach file'));
    expect(await screen.findByText(/2\.5 MB/u)).toBeDefined();
    expect(valueOf('f_photo')).toBe('null');

    await pressEnabled(screen.getByLabelText('Site photo: Attach file'));
    expect(await screen.findByText(/Site photo takes/u)).toBeDefined();
    expect(valueOf('f_photo')).toBe('null');
  });

  it.each(['.aac', '.flac', '.m4a', '.ogg', '.opus', 'audio/*'] as const)(
    'accepts a capture admitted by %s',
    async (extension) => {
      const mime = extension === 'audio/*' ? 'audio/x-caf' : MEDIA_EXTENSION_TYPES.get(extension);
      if (mime === undefined) throw new Error(`the model table lost ${extension}`);
      const voice = audio(mime);
      const captureMedia = vi
        .fn<NonNullable<HostActions['captureMedia']>>()
        .mockResolvedValue(voice);
      mount(
        [
          {
            fieldId: 'f_voice',
            primitive: 'media_ref',
            control: 'media_capture',
            accept: [extension],
            labelKey: 'l.photo',
          },
        ],
        {},
        'f_voice',
        undefined,
        { captureMedia },
      );

      fireEvent.click(screen.getByLabelText('Site photo: Attach file'));
      await waitFor(() => expect(JSON.parse(valueOf('f_voice'))).toEqual(voice));
    },
  );

  it('states audio type and independent byte refusals in the host language', async () => {
    const voice = audio('audio/mp4');
    const video = audio('video/mp4', 2048, 'm_video_1');
    const undersized = audio('audio/mp4', 100, 'm_voice_small');
    const oversized = audio('audio/mp4', 6_000_000, 'm_voice_large');
    const captureMedia = vi
      .fn<NonNullable<HostActions['captureMedia']>>()
      .mockResolvedValueOnce(video)
      .mockResolvedValueOnce(undersized)
      .mockResolvedValueOnce(oversized);
    const compiled = schemaOf([
      {
        fieldId: 'f_voice',
        primitive: 'media_ref',
        control: 'media_capture',
        accept: ['.aac', '.flac', '.m4a', '.ogg', '.opus'],
        minBytes: 1024,
        maxBytes: 5_000_000,
        labelKey: 'l.photo',
      },
    ]);
    render(
      <HostActionsContext.Provider value={{ captureMedia }}>
        <HostCopyContext.Provider value={hostCopy('fr')}>
          <FormProvider
            compiled={compiled}
            initialValues={{ f_voice: voice }}
            access={[{ fieldId: 'f_voice', access: 'read_write' }]}
            idFactory={seededIdFactory(compiled.schemaId)}
          >
            <RenderedForm fields={compiled.fields} translate={translate} />
            <FieldValueReader fieldId="f_voice" />
          </FormProvider>
        </HostCopyContext.Provider>
      </HostActionsContext.Provider>,
    );

    fireEvent.click(screen.getByLabelText('Site photo: Joindre un fichier'));
    // The extension list names its types as words and the refusal names the captured one, so no
    // wire spelling reaches the reader.
    expect(await screen.findByText(/Le fichier est une vidéo MP4/u)).toBeDefined();
    expect(valueOf('f_voice')).toBe(JSON.stringify(voice));

    await pressEnabled(screen.getByLabelText('Site photo: Joindre un fichier'));
    expect(await screen.findByText(/le minimum est 1 ko/u)).toBeDefined();
    expect(valueOf('f_voice')).toBe(JSON.stringify(voice));

    await pressEnabled(screen.getByLabelText('Site photo: Joindre un fichier'));
    expect(await screen.findByText(/la limite est 5 Mo/u)).toBeDefined();
    expect(valueOf('f_voice')).toBe(JSON.stringify(voice));
  });

  it('uses field.visibleErrors verbatim so deferred rules are never painted as control failures', () => {
    const rules: readonly CompiledRule[] = [
      {
        ruleId: 'r_req',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_note',
        evaluateOn: 'client',
        expr: { kind: 'literal', domain: 'boolean', value: true },
      },
      {
        ruleId: 'r_server',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_note',
        evaluateOn: 'server',
        severity: 'block',
        expr: { kind: 'literal', domain: 'boolean', value: false },
        messageKey: 'l.server_only',
      },
    ];
    const compiled: CompiledSchema = {
      ...schemaOf([
        { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' },
      ]),
      rules,
    };
    render(
      <FormProvider
        compiled={compiled}
        initialValues={{}}
        access={[{ fieldId: 'f_note', access: 'read_write' }]}
        showErrors="always"
        idFactory={seededIdFactory('deferred-err')}
      >
        <RenderedForm
          fields={compiled.fields}
          translate={(key) =>
            key === 'l.server_only' ? 'SERVER_DEFERRED_SENTINEL' : translate(key)
          }
        />
      </FormProvider>,
    );

    const control = controlOf('f_note');
    expect(control.textContent).toContain('Note is required');
    expect(control.textContent).not.toContain('SERVER_DEFERRED_SENTINEL');
  });

  it('gates SignatureEntry to read-only display when disabled or not read_write', () => {
    const captureSignature = vi.fn(async () => undefined);
    const sigField: CompiledField = {
      fieldId: 'f_sig',
      primitive: 'signature_ref',
      control: 'signature_capture',
      labelKey: 'l.note',
    };
    const compiled: CompiledSchema = {
      ...schemaOf([sigField]),
      rules: [
        {
          ruleId: 'r_disabled',
          kind: 'enabled',
          scope: 'field',
          fieldId: 'f_sig',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: false },
        },
      ],
    };
    render(
      <HostActionsContext.Provider value={{ captureSignature }}>
        <FormProvider
          compiled={compiled}
          initialValues={{}}
          access={[{ fieldId: 'f_sig', access: 'read_write' }]}
          idFactory={seededIdFactory('sig-disabled')}
        >
          <RenderedForm fields={compiled.fields} translate={translate} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(controlOf('f_sig').textContent).not.toContain('cannot be signed');
  });

  it('isolates the return-key focus chain per rendered form tree when two forms share fieldIds', () => {
    const compiled = schemaOf([
      { fieldId: 'f_first', primitive: 'string', control: 'text', labelKey: 'l.first' },
      { fieldId: 'f_second', primitive: 'string', control: 'text', labelKey: 'l.second' },
    ]);
    const access: AccessEntry[] = [
      { fieldId: 'f_first', access: 'read_write' },
      { fieldId: 'f_second', access: 'read_write' },
    ];
    const { container } = render(
      <>
        <div data-testid="form-a">
          <FormProvider compiled={compiled} initialValues={{}} access={access} idPrefix="a">
            <RenderedForm fields={compiled.fields} translate={translate} />
          </FormProvider>
        </div>
        <div data-testid="form-b">
          <FormProvider compiled={compiled} initialValues={{}} access={access} idPrefix="b">
            <RenderedForm fields={compiled.fields} translate={translate} />
          </FormProvider>
        </div>
      </>,
    );
    const formAInputs = [
      ...container.querySelectorAll<HTMLInputElement>('[data-testid="form-a"] input'),
    ];
    const formBInputs = [
      ...container.querySelectorAll<HTMLInputElement>('[data-testid="form-b"] input'),
    ];
    expect(formAInputs).toHaveLength(2);
    expect(formBInputs).toHaveLength(2);
    const [aFirst, aSecond] = formAInputs;
    const [bFirst] = formBInputs;
    if (aFirst === undefined || aSecond === undefined || bFirst === undefined) {
      throw new Error('missing form inputs');
    }
    aFirst.focus();
    fireEvent.keyDown(aFirst, { key: 'Enter' });
    expect(document.activeElement).toBe(aSecond);

    fireEvent.keyDown(aSecond, { key: 'Enter' });
    // Last field of form A must blur rather than jumping focus into form B.
    expect(document.activeElement).not.toBe(bFirst);
  });

  it('announces localized requiredMarker in accessibilityLabel rather than English (required)', () => {
    const compiled: CompiledSchema = {
      ...schemaOf([
        { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' },
      ]),
      rules: [
        {
          ruleId: 'r_req',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_note',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: true },
        },
      ],
    };
    render(
      <HostCopyContext.Provider value={hostCopy('es')}>
        <FormProvider
          compiled={compiled}
          initialValues={{}}
          access={[{ fieldId: 'f_note', access: 'read_write' }]}
          idFactory={seededIdFactory('es-req')}
        >
          <RenderedForm fields={compiled.fields} translate={translate} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );
    const input = inputOf('f_note');
    expect(input.getAttribute('aria-label')).toBe('Note (obligatorio)');
  });

  it('paints read_only controls as static text while keeping enabled=false controls disabled', () => {
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_bool', primitive: 'boolean', control: 'switch', labelKey: 'l.on' },
      {
        fieldId: 'f_choice',
        primitive: 'string',
        control: 'radio',
        labelKey: 'l.pick',
        options: [{ code: 'a', labelKey: 'l.first' }],
      },
      { fieldId: 'f_slider', primitive: 'integer', control: 'slider', labelKey: 'l.price' },
      {
        fieldId: 'f_dur',
        primitive: 'duration',
        control: 'duration',
        unit: 'minutes',
        labelKey: 'l.wait',
      },
      {
        fieldId: 'f_list',
        primitive: 'array',
        control: 'multiselect',
        items: { primitive: 'string' },
        labelKey: 'l.tags',
        options: [{ code: 'a', labelKey: 'l.first' }],
      },
    ];
    const readOnlySchema = schemaOf(fields);
    render(
      <HostCopyContext.Provider value={hostCopy('en')}>
        <FormProvider
          compiled={readOnlySchema}
          initialValues={{
            f_bool: true,
            f_choice: 'a',
            f_slider: 7,
            f_dur: { amount: 15, unit: 'minutes' },
            f_list: ['a'],
          }}
          access={fields.map((field) => ({ fieldId: field.fieldId, access: 'read_only' as const }))}
          valueDisplay={hostCopy('en').display}
          idFactory={seededIdFactory('ro-l5')}
        >
          <RenderedForm fields={readOnlySchema.fields} translate={translate} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );
    expect(controlOf('f_bool').querySelector('input')).toBeNull();
    expect(controlOf('f_bool').textContent).toContain('Yes');
    expect(controlOf('f_choice').querySelectorAll('[role="radio"]')).toHaveLength(0);
    expect(controlOf('f_slider').querySelector('input')).toBeNull();
    expect(controlOf('f_slider').textContent).toContain('7');
    expect(controlOf('f_dur').querySelector('input')).toBeNull();
    expect(controlOf('f_dur').textContent).toContain('15 minutes');
    expect(controlOf('f_list').querySelectorAll('[role="checkbox"]')).toHaveLength(0);

    cleanup();

    // When read_write but enabled=false, interactive disabled controls remain rendered.
    const disabledSchema: CompiledSchema = {
      ...readOnlySchema,
      rules: fields.map((field) => ({
        ruleId: `r_off_${field.fieldId}`,
        kind: 'enabled' as const,
        scope: 'field' as const,
        fieldId: field.fieldId,
        evaluateOn: 'client' as const,
        expr: { kind: 'literal' as const, domain: 'boolean' as const, value: false },
      })),
    };
    render(
      <HostCopyContext.Provider value={hostCopy('en')}>
        <FormProvider
          compiled={disabledSchema}
          initialValues={{ f_bool: false, f_choice: 'a' }}
          access={fields.map((field) => ({
            fieldId: field.fieldId,
            access: 'read_write' as const,
          }))}
          idFactory={seededIdFactory('dis-l5')}
        >
          <RenderedForm fields={disabledSchema.fields} translate={translate} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );
    const sw = controlOf('f_bool').querySelector('input');
    expect(sw instanceof HTMLInputElement && sw.disabled).toBe(true);
    const radios = [...controlOf('f_choice').querySelectorAll('[role="radio"]')];
    expect(radios).toHaveLength(1);
    expect(radios[0]?.getAttribute('aria-disabled')).toBe('true');
  });

  it('renders read_only address, coordinate, and computed money with hostCopy display rather than undecided dash', () => {
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_site', primitive: 'address', control: 'address', labelKey: 'l.site' },
      {
        fieldId: 'f_location',
        primitive: 'coordinate',
        control: 'map',
        labelKey: 'l.location',
      },
      {
        fieldId: 'f_price',
        primitive: 'money',
        control: 'money',
        currency: 'USD',
        scale: 2,
        labelKey: 'l.price',
      },
    ];
    const compiled: CompiledSchema = {
      ...schemaOf(fields),
      rules: [
        {
          ruleId: 'r_price',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_price',
          evaluateOn: 'client',
          expr: {
            kind: 'literal',
            domain: 'money',
            value: { minor: '125000', currency: 'USD', scale: 2 },
          },
        },
      ],
    };
    render(
      <HostCopyContext.Provider value={hostCopy('en')}>
        <FormProvider
          compiled={compiled}
          initialValues={{
            f_site: {
              line1: '12 Main St',
              city: 'Austin',
              region: 'TX',
              postalCode: '78701',
              country: 'US',
            },
            f_location: { latitude: '42.3601', longitude: '-71.0589', accuracy: '12.5' },
          }}
          access={fields.map((field) => ({
            fieldId: field.fieldId,
            access: 'read_only' as const,
          }))}
          valueDisplay={hostCopy('en').display}
          idFactory={seededIdFactory('ro-composite')}
        >
          <RenderedForm fields={compiled.fields} translate={translate} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    expect(controlOf('f_site').textContent).toContain('12 Main St, Austin, TX, 78701, US');
    expect(controlOf('f_site').textContent).not.toContain('—');
    expect(controlOf('f_location').textContent).toContain('42.3601, -71.0589 ±12.5 m');
    expect(controlOf('f_location').textContent).not.toContain('—');
    expect(controlOf('f_price').textContent).toContain('$1,250.00');
  });

  it('prevents overlapping captureMedia races and reads latest committed media_ref[] before appending', async () => {
    let resolveFirst: ((value: Record<string, WireValue> | undefined) => void) | undefined;
    const first = {
      id: 'm_first',
      mime: 'application/pdf',
      byteSize: 1024,
      sha256: 'a'.repeat(64),
      tags: [],
      status: 'CAPTURED',
    };
    const concurrent = {
      id: 'm_concurrent',
      mime: 'application/pdf',
      byteSize: 1536,
      sha256: 'b'.repeat(64),
      tags: [],
      status: 'CAPTURED',
    };
    const second = {
      id: 'm_second',
      mime: 'application/pdf',
      byteSize: 2048,
      sha256: 'c'.repeat(64),
      tags: [],
      status: 'CAPTURED',
    };
    const captureMedia = vi
      .fn<NonNullable<HostActions['captureMedia']>>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce(second);

    const compiled = schemaOf([
      {
        fieldId: 'f_docs',
        primitive: 'array',
        control: 'tags',
        rowKey: { mode: 'assigned' },
        items: { primitive: 'media_ref' },
        accept: ['application/pdf'],
        maxBytes: 5_000_000,
        labelKey: 'l.photo',
      },
    ]);

    function ExternalWriter(): ReactElement {
      const docs = useField('f_docs');
      return (
        <button
          type="button"
          data-testid="inject-media"
          onClick={() => docs.setValue([concurrent])}
        >
          Inject
        </button>
      );
    }

    render(
      <HostActionsContext.Provider value={{ captureMedia }}>
        <FormProvider
          compiled={compiled}
          initialValues={{ f_docs: [] }}
          access={[{ fieldId: 'f_docs', access: 'read_write' }]}
          idFactory={seededIdFactory('media-concurrent')}
        >
          <RenderedForm fields={compiled.fields} translate={translate} />
          <ExternalWriter />
          <FieldValueReader fieldId="f_docs" />
        </FormProvider>
      </HostActionsContext.Provider>,
    );

    const attachButton = screen.getByLabelText('Site photo: Attach file');
    // Double-tap while first capture is in-flight: button is disabled and second tap is ignored.
    fireEvent.click(attachButton);
    expect(attachButton.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(attachButton);
    expect(captureMedia).toHaveBeenCalledTimes(1);

    // While first capture is still in-flight, another attachment commits to the array.
    fireEvent.click(screen.getByTestId('inject-media'));
    expect(JSON.parse(valueOf('f_docs'))).toEqual([concurrent]);

    // Resolving the first capture appends onto the latest committed array without dropping `concurrent`.
    resolveFirst?.(first);
    await waitFor(() => {
      expect(JSON.parse(valueOf('f_docs'))).toEqual([concurrent, first]);
    });

    // Once settled, a subsequent capture appends cleanly as well.
    await pressEnabled(screen.getByLabelText('Site photo: Attach file'));
    await waitFor(() => {
      expect(JSON.parse(valueOf('f_docs'))).toEqual([concurrent, first, second]);
    });
  });

  it('chains Return navigation across repeating rows (qty -> dur -> next row qty -> dur) and survives removing row 0', () => {
    const compiled: CompiledSchema = {
      schemaId: 's_repeating_chain',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_code' },
          labelKey: 'l.items',
          fields: [
            { fieldId: 'f_code', primitive: 'string', control: 'text', labelKey: 'l.first' },
            {
              fieldId: 'f_qty',
              primitive: 'quantity',
              control: 'quantity',
              units: ['kg', 'g'],
              scale: 0,
              labelKey: 'l.qty',
            },
            {
              fieldId: 'f_dur',
              primitive: 'duration',
              control: 'duration',
              unit: 'minutes',
              labelKey: 'l.wait',
            },
            {
              fieldId: 'f_addr',
              primitive: 'address',
              control: 'address',
              labelKey: 'l.site',
            },
          ],
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_rows', colSpan: 1 }],
        },
      ],
    };
    const access: AccessEntry[] = [
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_code', access: 'read_write' },
      { fieldId: 'f_qty', access: 'read_write' },
      { fieldId: 'f_dur', access: 'read_write' },
      { fieldId: 'f_addr', access: 'read_write' },
    ];

    render(
      <FormProvider
        compiled={compiled}
        initialValues={{
          f_rows: [
            {
              f_code: 'r0',
              f_qty: { value: '1', unit: 'kg' },
              f_dur: { amount: 10, unit: 'minutes' },
            },
            {
              f_code: 'r1',
              f_qty: { value: '2', unit: 'kg' },
              f_dur: { amount: 20, unit: 'minutes' },
            },
          ],
        }}
        access={access}
        idFactory={seededIdFactory('row-chain')}
      >
        <RenderedForm fields={compiled.fields} translate={translate} />
      </FormProvider>,
    );

    // Repeating-row AddressMemberInput testIDs include rowKey so rows never collide.
    expect(screen.getByTestId('address:f_addr:r0:line1')).toBeDefined();
    expect(screen.getByTestId('address:f_addr:r1:line1')).toBeDefined();

    const rowInput = (fieldId: string, rowKey: string): HTMLInputElement => {
      const input = screen.getByTestId(`control:${fieldId}:${rowKey}`).querySelector('input');
      if (!(input instanceof HTMLInputElement)) {
        throw new Error(`missing input for ${fieldId}:${rowKey}`);
      }
      return input;
    };

    const r0Qty = rowInput('f_qty', 'r0');
    const r0Dur = rowInput('f_dur', 'r0');
    const r1Code = rowInput('f_code', 'r1');
    const r1Qty = rowInput('f_qty', 'r1');
    const r1Dur = rowInput('f_dur', 'r1');

    // Enter advances through row0.qty -> row0.dur.
    r0Qty.focus();
    fireEvent.keyDown(r0Qty, { key: 'Enter' });
    expect(document.activeElement).toBe(r0Dur);

    // Continuing through row0's address members reaches row1.code -> row1.qty -> row1.dur.
    const r0Country = screen.getByTestId('address:f_addr:r0:country');
    r0Country.focus();
    fireEvent.keyDown(r0Country, { key: 'Enter' });
    expect(document.activeElement).toBe(r1Code);
    fireEvent.keyDown(r1Code, { key: 'Enter' });
    expect(document.activeElement).toBe(r1Qty);
    fireEvent.keyDown(r1Qty, { key: 'Enter' });
    expect(document.activeElement).toBe(r1Dur);

    // Removing row 0 must leave row 1's Return chain intact (no shared key unregistered).
    fireEvent.click(screen.getByLabelText('Remove row r0'));
    const survivingQty = rowInput('f_qty', 'r1');
    const survivingDur = rowInput('f_dur', 'r1');
    survivingQty.focus();
    fireEvent.keyDown(survivingQty, { key: 'Enter' });
    expect(document.activeElement).toBe(survivingDur);
  });

  it('normalizes lowercase address country codes and clears stale incomplete drafts on external setValue/reset', () => {
    const compiled = schemaOf([
      { fieldId: 'f_site', primitive: 'address', control: 'address', labelKey: 'l.site' },
    ]);

    function ExternalAddressControls(): ReactElement {
      const form = useForm();
      return (
        <>
          <button
            type="button"
            data-testid="external-set-addr"
            onClick={() =>
              form.setValue('f_site', {
                line1: '99 Oak Ave',
                city: 'Boston',
                postalCode: '02101',
                country: 'US',
              })
            }
          >
            Set address
          </button>
          <button type="button" data-testid="external-reset-addr" onClick={() => form.reset({})}>
            Reset
          </button>
        </>
      );
    }

    render(
      <FormProvider
        compiled={compiled}
        initialValues={{}}
        access={[{ fieldId: 'f_site', access: 'read_write' }]}
        idFactory={seededIdFactory('addr-norm-reset')}
      >
        <RenderedForm fields={compiled.fields} translate={translate} />
        <ExternalAddressControls />
        <FieldValueReader fieldId="f_site" />
      </FormProvider>,
    );

    const inputByTestId = (testId: string): HTMLInputElement => {
      const element = screen.getByTestId(testId);
      if (!(element instanceof HTMLInputElement)) {
        throw new Error(`expected HTMLInputElement for ${testId}`);
      }
      return element;
    };
    const line1 = inputByTestId('address:f_site:line1');
    const city = inputByTestId('address:f_site:city');
    const postalCode = inputByTestId('address:f_site:postalCode');
    const country = inputByTestId('address:f_site:country');

    // Typing lowercase "us" normalizes and commits "US".
    fireEvent.change(line1, { target: { value: '1 Main St' } });
    fireEvent.change(city, { target: { value: 'Austin' } });
    fireEvent.change(postalCode, { target: { value: '78701' } });
    fireEvent.change(country, { target: { value: 'us' } });
    expect(JSON.parse(valueOf('f_site'))).toEqual({
      line1: '1 Main St',
      city: 'Austin',
      postalCode: '78701',
      country: 'US',
    });

    // Start an incomplete draft (clears city -> writes null, leaves line1 typed locally).
    fireEvent.change(line1, { target: { value: 'Stale Draft St' } });
    fireEvent.change(city, { target: { value: '' } });
    expect(line1.value).toBe('Stale Draft St');

    // External setValue replaces the stale incomplete draft immediately.
    fireEvent.click(screen.getByTestId('external-set-addr'));
    expect(line1.value).toBe('99 Oak Ave');
    expect(city.value).toBe('Boston');

    // Another incomplete edit followed by external reset also clears immediately.
    fireEvent.change(line1, { target: { value: 'Unsaved' } });
    fireEvent.change(city, { target: { value: '' } });
    fireEvent.click(screen.getByTestId('external-reset-addr'));
    expect(line1.value).toBe('');
    expect(city.value).toBe('');
  });

  it('preserves localized (obligatorio) requiredMarker across every required control family in Spanish', () => {
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_text', primitive: 'string', control: 'text', labelKey: 'l.note' },
      {
        fieldId: 'f_radio',
        primitive: 'string',
        control: 'radio',
        labelKey: 'l.pick',
        options: [
          { code: 'a', labelKey: 'l.first' },
          { code: 'b', labelKey: 'l.second' },
        ],
      },
      {
        fieldId: 'f_select',
        primitive: 'boolean',
        control: 'select',
        labelKey: 'l.on',
        options: [
          { code: 'true', labelKey: 'l.first' },
          { code: 'false', labelKey: 'l.second' },
        ],
      },
      { fieldId: 'f_bool', primitive: 'boolean', control: 'switch', labelKey: 'l.off' },
      {
        fieldId: 'f_multi',
        primitive: 'array',
        control: 'multiselect',
        items: { primitive: 'string' },
        labelKey: 'l.tags',
        options: [{ code: 'a', labelKey: 'l.first' }],
      },
      {
        fieldId: 'f_tags',
        primitive: 'array',
        control: 'tags',
        items: { primitive: 'string' },
        labelKey: 'l.source',
      },
      {
        fieldId: 'f_rank',
        primitive: 'array',
        control: 'rank',
        items: { primitive: 'string' },
        labelKey: 'l.rank',
        options: [
          { code: 'a', labelKey: 'l.first' },
          { code: 'b', labelKey: 'l.second' },
        ],
      },
      { fieldId: 'f_addr', primitive: 'address', control: 'address', labelKey: 'l.site' },
      {
        fieldId: 'f_qty',
        primitive: 'quantity',
        control: 'quantity',
        units: ['kg', 'g'],
        scale: 0,
        labelKey: 'l.qty',
      },
      {
        fieldId: 'f_dur',
        primitive: 'duration',
        control: 'duration',
        unit: 'minutes',
        labelKey: 'l.wait',
      },
    ];
    const compiled: CompiledSchema = {
      ...schemaOf(fields),
      rules: fields.map((field) => ({
        ruleId: `r_req_${field.fieldId}`,
        kind: 'required' as const,
        scope: 'field' as const,
        fieldId: field.fieldId,
        evaluateOn: 'client' as const,
        expr: { kind: 'literal' as const, domain: 'boolean' as const, value: true },
      })),
    };

    render(
      <HostCopyContext.Provider value={hostCopy('es')}>
        <FormProvider
          compiled={compiled}
          initialValues={{}}
          access={fields.map((field) => ({
            fieldId: field.fieldId,
            access: 'read_write' as const,
          }))}
          idFactory={seededIdFactory('es-req-matrix')}
        >
          <RenderedForm fields={compiled.fields} translate={translate} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    const checkControlHasRequiredLabel = (fieldId: string): void => {
      const container = controlOf(fieldId);
      const labelled = [...container.querySelectorAll('[aria-label]')].map(
        (el) => el.getAttribute('aria-label') ?? '',
      );
      expect(
        labelled.some((label) => label.includes('(obligatorio)')),
        `${fieldId} labels: ${JSON.stringify(labelled)}`,
      ).toBe(true);
    };

    for (const field of fields) {
      checkControlHasRequiredLabel(field.fieldId);
    }

    // Address members scope under the field label and mark required members, not optional ones.
    expect(screen.getByTestId('address:f_addr:line1').getAttribute('aria-label')).toBe(
      'Site address: Línea 1 (obligatorio)',
    );
    expect(screen.getByTestId('address:f_addr:line2').getAttribute('aria-label')).toBe(
      'Site address: Línea 2',
    );
  });

  it('preserves existing items when appending media_ref[] nested inside a record container', async () => {
    const existing = {
      id: 'existing_1',
      mime: 'image/jpeg',
      byteSize: 1024,
      sha256: 'a'.repeat(64),
      tags: [],
      status: 'CAPTURED',
    };
    const captured = {
      id: 'photo_new',
      mime: 'image/jpeg',
      byteSize: 2048,
      sha256: 'b'.repeat(64),
      tags: [],
      status: 'CAPTURED',
    };
    const captureMedia = vi
      .fn<NonNullable<HostActions['captureMedia']>>()
      .mockResolvedValueOnce(captured);

    const compiled: CompiledSchema = {
      schemaId: 's_nested_record_media',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_section',
          primitive: 'record',
          labelKey: 'l.section',
          fields: [
            {
              fieldId: 'f_photos',
              primitive: 'array',
              control: 'tags',
              rowKey: { mode: 'assigned' },
              items: { primitive: 'media_ref' },
              accept: ['image/jpeg'],
              maxBytes: 5_000_000,
              labelKey: 'l.photo',
            },
          ],
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_section', colSpan: 1 }],
        },
      ],
    };

    render(
      <HostActionsContext.Provider value={{ captureMedia }}>
        <FormProvider
          compiled={compiled}
          initialValues={{ f_section: { f_photos: [existing] } }}
          access={[
            { fieldId: 'f_section', access: 'read_write' },
            { fieldId: 'f_photos', access: 'read_write' },
          ]}
          idFactory={seededIdFactory('nested-media')}
        >
          <RenderedForm fields={compiled.fields} translate={translate} />
          <FieldValueReader fieldId="f_photos" />
        </FormProvider>
      </HostActionsContext.Provider>,
    );

    expect(JSON.parse(valueOf('f_photos'))).toEqual([existing]);
    fireEvent.click(screen.getByLabelText('Site photo: Attach file'));
    await waitFor(() => {
      expect(JSON.parse(valueOf('f_photos'))).toEqual([existing, captured]);
    });
  });

  it('ignores a same-tick synchronous double-press on MediaEntry attach before React commits pending', async () => {
    let resolveCapture: ((value: Record<string, WireValue> | undefined) => void) | undefined;
    const captured = {
      id: 'm_once',
      mime: 'image/jpeg',
      byteSize: 1024,
      sha256: 'e'.repeat(64),
      tags: [],
      status: 'CAPTURED',
    };
    const captureMedia = vi.fn<NonNullable<HostActions['captureMedia']>>(
      () =>
        new Promise((resolve) => {
          resolveCapture = resolve;
        }),
    );

    mount(
      [
        {
          fieldId: 'f_photo',
          primitive: 'media_ref',
          control: 'media_capture',
          accept: ['image/jpeg'],
          maxBytes: 5_000_000,
          labelKey: 'l.photo',
        },
      ],
      {},
      'f_photo',
      undefined,
      { captureMedia },
    );

    const attachButton = screen.getByLabelText('Site photo: Attach file');
    // Dispatch two synchronous clicks inside one act batch so React has not re-rendered pending=true
    // between the first and second press.
    act(() => {
      attachButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      attachButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(captureMedia).toHaveBeenCalledTimes(1);

    resolveCapture?.(captured);
    await waitFor(() => {
      expect(JSON.parse(valueOf('f_photo'))).toEqual(captured);
    });
  });

  it('walks Return focus in visual order through dynamically appended repeating rows before a trailing field', () => {
    const compiled: CompiledSchema = {
      schemaId: 's_appended_row_chain',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          labelKey: 'l.items',
          fields: [
            { fieldId: 'f_a', primitive: 'string', control: 'text', labelKey: 'l.first' },
            { fieldId: 'f_b', primitive: 'string', control: 'text', labelKey: 'l.second' },
          ],
        },
        { fieldId: 'f_after', primitive: 'string', control: 'text', labelKey: 'l.note' },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_rows', colSpan: 1 },
            { kind: 'field', fieldId: 'f_after', colSpan: 1 },
          ],
        },
      ],
    };
    const access: AccessEntry[] = [
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_a', access: 'read_write' },
      { fieldId: 'f_b', access: 'read_write' },
      { fieldId: 'f_after', access: 'read_write' },
    ];

    render(
      <FormProvider
        compiled={compiled}
        initialValues={{ f_rows: [{ f_a: 'r1a', f_b: 'r1b' }] }}
        access={access}
        idFactory={seededIdFactory('appended-chain')}
      >
        <RenderedForm fields={compiled.fields} translate={translate} />
      </FormProvider>,
    );

    // Append Row 2 after the trailing field f_after is already mounted.
    fireEvent.click(screen.getByLabelText('Add row'));

    const allRowA = screen.getAllByTestId(/^control:f_a:/u);
    const allRowB = screen.getAllByTestId(/^control:f_b:/u);
    expect(allRowA).toHaveLength(2);
    expect(allRowB).toHaveLength(2);

    const extractInput = (container: HTMLElement | undefined): HTMLInputElement => {
      const input = container?.querySelector('input');
      if (!(input instanceof HTMLInputElement)) throw new Error('missing text input');
      return input;
    };

    const row1A = extractInput(allRowA[0]);
    const row1B = extractInput(allRowB[0]);
    const row2A = extractInput(allRowA[1]);
    const row2B = extractInput(allRowB[1]);
    const after = inputOf('f_after');

    row1A.focus();
    fireEvent.keyDown(row1A, { key: 'Enter' });
    expect(document.activeElement).toBe(row1B);

    fireEvent.keyDown(row1B, { key: 'Enter' });
    expect(document.activeElement).toBe(row2A);

    fireEvent.keyDown(row2A, { key: 'Enter' });
    expect(document.activeElement).toBe(row2B);

    fireEvent.keyDown(row2B, { key: 'Enter' });
    expect(document.activeElement).toBe(after);

    fireEvent.keyDown(after, { key: 'Enter' });
    expect(document.activeElement).toBe(document.body);
  });

  it('clears an incomplete draft on an initially empty AddressEntry after form.reset({})', () => {
    const compiled = schemaOf([
      { fieldId: 'f_site', primitive: 'address', control: 'address', labelKey: 'l.site' },
    ]);

    function ResetButton(): ReactElement {
      const form = useForm();
      return (
        <button type="button" data-testid="reset-empty-addr" onClick={() => form.reset({})}>
          Reset empty
        </button>
      );
    }

    render(
      <FormProvider
        compiled={compiled}
        initialValues={{}}
        access={[{ fieldId: 'f_site', access: 'read_write' }]}
        idFactory={seededIdFactory('addr-empty-reset')}
      >
        <RenderedForm fields={compiled.fields} translate={translate} />
        <ResetButton />
        <FieldValueReader fieldId="f_site" />
      </FormProvider>,
    );

    const line1El = screen.getByTestId('address:f_site:line1');
    const cityEl = screen.getByTestId('address:f_site:city');
    if (!(line1El instanceof HTMLInputElement) || !(cityEl instanceof HTMLInputElement)) {
      throw new Error('missing address inputs');
    }

    // Type an incomplete draft while field.value remains undefined, and verify blur keeps it.
    fireEvent.change(line1El, { target: { value: '42 Draft Ln' } });
    fireEvent.blur(line1El);
    expect(line1El.value).toBe('42 Draft Ln');
    expect(valueOf('f_site')).toBe('null');

    fireEvent.change(cityEl, { target: { value: 'Denver' } });
    expect(cityEl.value).toBe('Denver');

    // Resetting the form to {} keeps field.value === undefined, yet clears the local draft.
    fireEvent.click(screen.getByTestId('reset-empty-addr'));
    expect(line1El.value).toBe('');
    expect(cityEl.value).toBe('');
    expect(valueOf('f_site')).toBe('null');
  });

  it('retires stale incomplete AddressEntry drafts across external setValue(valid) -> setValue(null) and removeValue', () => {
    const compiled = schemaOf([
      { fieldId: 'f_site', primitive: 'address', control: 'address', labelKey: 'l.site' },
    ]);
    const validAddr = {
      line1: '99 Oak Ave',
      city: 'Boston',
      postalCode: '02101',
      country: 'US',
    };

    function AddressDriver(): ReactElement {
      const form = useForm();
      return (
        <>
          <button
            type="button"
            data-testid="addr-set-valid"
            onClick={() => form.setValue('f_site', validAddr)}
          >
            Set valid
          </button>
          <button
            type="button"
            data-testid="addr-set-null"
            onClick={() => form.setValue('f_site', null)}
          >
            Set null
          </button>
          <button
            type="button"
            data-testid="addr-remove"
            onClick={() => form.removeValue('f_site')}
          >
            Remove
          </button>
          <button type="button" data-testid="addr-reset" onClick={() => form.reset({})}>
            Reset
          </button>
        </>
      );
    }

    // Case 1: Incomplete draft on null -> setValue(validAddr) -> setValue(null) must not resurrect ghost draft.
    render(
      <FormProvider
        compiled={compiled}
        initialValues={{ f_site: null }}
        access={[{ fieldId: 'f_site', access: 'read_write' }]}
        idFactory={seededIdFactory('addr-ghost-null')}
      >
        <RenderedForm fields={compiled.fields} translate={translate} />
        <AddressDriver />
        <FieldValueReader fieldId="f_site" />
      </FormProvider>,
    );

    const getLine1 = (): HTMLInputElement => {
      const el = screen.getByTestId('address:f_site:line1');
      if (!(el instanceof HTMLInputElement)) throw new Error('missing line1 input');
      return el;
    };

    fireEvent.change(getLine1(), { target: { value: 'Ghost Null St' } });
    fireEvent.blur(getLine1());
    // Normal typing + blur still preserves an incomplete draft.
    expect(getLine1().value).toBe('Ghost Null St');

    fireEvent.click(screen.getByTestId('addr-set-valid'));
    expect(getLine1().value).toBe('99 Oak Ave');

    fireEvent.click(screen.getByTestId('addr-set-null'));
    expect(getLine1().value).toBe('');
    expect(valueOf('f_site')).toBe('null');

    cleanup();

    // Case 2: Incomplete draft on undefined -> setValue(validAddr) -> removeValue('f_site') must not resurrect ghost draft.
    render(
      <FormProvider
        compiled={compiled}
        initialValues={{}}
        access={[{ fieldId: 'f_site', access: 'read_write' }]}
        idFactory={seededIdFactory('addr-ghost-undef')}
      >
        <RenderedForm fields={compiled.fields} translate={translate} />
        <AddressDriver />
        <FieldValueReader fieldId="f_site" />
      </FormProvider>,
    );

    fireEvent.change(getLine1(), { target: { value: 'Ghost Undef Rd' } });
    fireEvent.blur(getLine1());
    expect(getLine1().value).toBe('Ghost Undef Rd');

    fireEvent.click(screen.getByTestId('addr-set-valid'));
    expect(getLine1().value).toBe('99 Oak Ave');

    fireEvent.click(screen.getByTestId('addr-remove'));
    expect(getLine1().value).toBe('');
    expect(valueOf('f_site')).toBe('null');

    // Typing a fresh incomplete draft and resetting still clears cleanly.
    fireEvent.change(getLine1(), { target: { value: 'Fresh Draft' } });
    fireEvent.blur(getLine1());
    expect(getLine1().value).toBe('Fresh Draft');
    fireEvent.click(screen.getByTestId('addr-reset'));
    expect(getLine1().value).toBe('');
  });

  it('removes both items cleanly on same-tick double-remove in MediaEntry without resurrecting the first', () => {
    const m1 = {
      id: 'm_1',
      mime: 'application/pdf',
      byteSize: 1024,
      sha256: '1'.repeat(64),
      tags: [],
      status: 'CAPTURED',
    };
    const m2 = {
      id: 'm_2',
      mime: 'application/pdf',
      byteSize: 2048,
      sha256: '2'.repeat(64),
      tags: [],
      status: 'CAPTURED',
    };
    const m3 = {
      id: 'm_3',
      mime: 'application/pdf',
      byteSize: 3072,
      sha256: '3'.repeat(64),
      tags: [],
      status: 'CAPTURED',
    };
    const captureMedia = vi.fn<NonNullable<HostActions['captureMedia']>>(async () => undefined);

    mount(
      [
        {
          fieldId: 'f_docs',
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'media_ref' },
          accept: ['application/pdf'],
          maxBytes: 5_000_000,
          labelKey: 'l.photo',
        },
      ],
      { f_docs: [m1, m2, m3] },
      'f_docs',
      undefined,
      { captureMedia },
    );

    const remove1 = screen.getByLabelText('Remove PDF · 1 KB');
    const remove2 = screen.getByLabelText('Remove PDF · 2 KB');

    // Dispatch both remove clicks synchronously inside one act batch before React re-renders.
    act(() => {
      remove1.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      remove2.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(JSON.parse(valueOf('f_docs'))).toEqual([m3]);

    cleanup();

    // Duplicate identical items remove one copy per same-tick press.
    mount(
      [
        {
          fieldId: 'f_docs',
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'media_ref' },
          accept: ['application/pdf'],
          maxBytes: 5_000_000,
          labelKey: 'l.photo',
        },
      ],
      { f_docs: [m1, m1, m3] },
      'f_docs',
      undefined,
      { captureMedia },
    );

    const dupRemoves = screen.getAllByLabelText('Remove PDF · 1 KB');
    expect(dupRemoves).toHaveLength(2);
    const firstDup = dupRemoves[0];
    const secondDup = dupRemoves[1];
    if (firstDup === undefined || secondDup === undefined) {
      throw new Error('missing duplicate remove buttons');
    }

    act(() => {
      firstDup.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      secondDup.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(JSON.parse(valueOf('f_docs'))).toEqual([m3]);
  });

  it('removes the clicked duplicate row index and guards same-tick double-tap on one Remove button in MediaEntry', () => {
    const m1 = {
      id: 'm_1',
      mime: 'application/pdf',
      byteSize: 1024,
      sha256: '1'.repeat(64),
      tags: [],
      status: 'CAPTURED',
    };
    const m2 = {
      id: 'm_2',
      mime: 'application/pdf',
      byteSize: 2048,
      sha256: '2'.repeat(64),
      tags: [],
      status: 'CAPTURED',
    };
    const captureMedia = vi.fn<NonNullable<HostActions['captureMedia']>>(async () => undefined);
    const docsField: CompiledField = {
      fieldId: 'f_docs',
      primitive: 'array',
      control: 'tags',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'media_ref' },
      accept: ['application/pdf'],
      maxBytes: 5_000_000,
      labelKey: 'l.photo',
    };

    // On [m1, m2, m1], clicking Remove on the second m1 (index 2) leaves [m1, m2].
    mount([docsField], { f_docs: [m1, m2, m1] }, 'f_docs', undefined, { captureMedia });
    const removeM1Buttons = screen.getAllByLabelText('Remove PDF · 1 KB');
    expect(removeM1Buttons).toHaveLength(2);
    const secondM1Button = removeM1Buttons[1];
    if (secondM1Button === undefined) throw new Error('missing second m1 remove button');
    fireEvent.click(secondM1Button);
    expect(JSON.parse(valueOf('f_docs'))).toEqual([m1, m2]);

    cleanup();

    // On [m1, m1, m2], double-tapping the first Remove button synchronously in one tick removes only ONE copy.
    mount([docsField], { f_docs: [m1, m1, m2] }, 'f_docs', undefined, { captureMedia });
    const dupM1Buttons = screen.getAllByLabelText('Remove PDF · 1 KB');
    expect(dupM1Buttons).toHaveLength(2);
    const firstM1Button = dupM1Buttons[0];
    if (firstM1Button === undefined) throw new Error('missing first m1 remove button');
    act(() => {
      firstM1Button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      firstM1Button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(JSON.parse(valueOf('f_docs'))).toEqual([m1, m2]);
  });
});

const SIGNATURE_FIELD: CompiledField = {
  fieldId: 'f_sig',
  primitive: 'signature_ref',
  control: 'signature_capture',
  labelKey: 'l.note',
};

const POSITION_FIELD: CompiledField = {
  fieldId: 'f_location',
  primitive: 'coordinate',
  control: 'map',
  labelKey: 'l.location',
};

function captureSwitchSchema(first: CompiledField, successor: CompiledField): CompiledSchema {
  const toggle: CompiledField = {
    fieldId: 'f_show_successor',
    primitive: 'boolean',
    control: 'switch',
    labelKey: 'l.on',
  };
  const compiled = schemaOf([toggle, first, successor]);
  const visibleWhen = (fieldId: string, value: boolean): CompiledRule => ({
    ruleId: `r_visible_${fieldId}`,
    kind: 'visible',
    scope: 'field',
    fieldId,
    evaluateOn: 'client',
    expr: {
      kind: 'compare',
      op: '==',
      args: [
        { kind: 'path', path: toggle.fieldId },
        { kind: 'literal', domain: 'boolean', value },
      ],
    },
  });
  return {
    ...compiled,
    rules: [visibleWhen(first.fieldId, false), visibleWhen(successor.fieldId, true)],
  };
}

function CaptureSwitch({
  compiled,
  nextLabel,
}: {
  readonly compiled: CompiledSchema;
  readonly nextLabel: string;
}): ReactElement {
  const form = useForm();
  return (
    <>
      <button type="button" onClick={() => form.setValue('f_show_successor', true)}>
        {nextLabel}
      </button>
      <RenderedForm fields={compiled.fields} translate={translate} />
    </>
  );
}

function mediaReference(id: string, mime: string): WireRecord {
  return {
    id,
    mime,
    byteSize: 2048,
    sha256: Array.from(id)
      .map((character) => character.charCodeAt(0).toString(16))
      .join('')
      .padEnd(64, '0'),
    tags: [],
    status: 'CAPTURED',
  };
}

describe('a signature capture', () => {
  it('names the field it signs for and refuses a second ceremony while one is open', async () => {
    let settle: ((detail: string | undefined) => void) | undefined;
    const captureSignature = vi
      .fn<NonNullable<HostActions['captureSignature']>>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            settle = resolve;
          }),
      );
    mount([SIGNATURE_FIELD], {}, 'f_sig', undefined, { captureSignature });

    const sign = screen.getByLabelText('Sign Note');
    fireEvent.click(sign);

    expect(captureSignature).toHaveBeenCalledWith('f_sig', {
      label: 'Note',
      signal: expect.any(AbortSignal),
    });
    // The signer's sheet is open: a second press must not start a ceremony that would race the
    // first one over the same attestation.
    expect(sign.getAttribute('aria-disabled')).toBe('true');
    expect(sign.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(sign);

    expect(captureSignature).toHaveBeenCalledTimes(1);

    await act(async () => {
      settle?.('The signer timed out.');
    });

    expect(await screen.findByText('The signer timed out.')).toBeDefined();
    expect(sign.getAttribute('aria-disabled')).toBeNull();
    expect(sign.getAttribute('aria-busy')).toBe('false');
  });

  it('keeps a replaced binding’s late signer failure away from its successor', async () => {
    const successor: CompiledField = {
      ...SIGNATURE_FIELD,
      fieldId: 'f_other_sig',
      labelKey: 'l.second',
    };
    const settlements = new Map<string, (detail: string | undefined) => void>();
    const captureSignature = vi
      .fn<NonNullable<HostActions['captureSignature']>>()
      .mockImplementation(
        (fieldId) =>
          new Promise((resolve) => {
            settlements.set(fieldId, resolve);
          }),
      );
    const compiled = captureSwitchSchema(SIGNATURE_FIELD, successor);
    render(
      <HostActionsContext.Provider value={{ captureSignature }}>
        <FormProvider
          compiled={compiled}
          initialValues={{ f_show_successor: false }}
          access={compiled.fields.map((field) => ({
            fieldId: field.fieldId,
            access: 'read_write',
          }))}
          idFactory={seededIdFactory('signature-rebind')}
        >
          <CaptureSwitch compiled={compiled} nextLabel="Next signature" />
        </FormProvider>
      </HostActionsContext.Provider>,
    );

    fireEvent.click(screen.getByLabelText('Sign Note'));
    fireEvent.click(screen.getByRole('button', { name: 'Next signature' }));
    fireEvent.click(screen.getByLabelText('Sign Second'));
    expect(captureSignature).toHaveBeenCalledTimes(2);

    await act(async () => {
      settlements.get('f_sig')?.('The replaced signer failed.');
    });
    expect(screen.queryByText('The replaced signer failed.')).toBeNull();
    expect(screen.getByLabelText('Sign Second').getAttribute('aria-busy')).toBe('true');

    await act(async () => {
      settlements.get('f_other_sig')?.(undefined);
    });
    expect(screen.getByLabelText('Sign Second').getAttribute('aria-busy')).toBe('false');
  });

  it('retires an in-flight captureSignature promise on form.reset() and falls back to signerFailed on empty Error', async () => {
    const settlements: Array<{
      readonly resolve: (detail: string | undefined) => void;
      readonly reject: (error: Error) => void;
    }> = [];
    const captureSignature = vi
      .fn<NonNullable<HostActions['captureSignature']>>()
      .mockImplementation(
        () =>
          new Promise((resolve, reject) => {
            settlements.push({ resolve, reject });
          }),
      );
    const compiled = schemaOf([SIGNATURE_FIELD]);
    function ResettableSignature(): ReactElement {
      const form = useForm();
      return (
        <>
          <button type="button" onClick={() => form.reset({})}>
            Reset signature
          </button>
          <RenderedForm fields={compiled.fields} translate={translate} />
        </>
      );
    }
    render(
      <HostActionsContext.Provider value={{ captureSignature }}>
        <FormProvider
          compiled={compiled}
          initialValues={{}}
          access={[{ fieldId: 'f_sig', access: 'read_write' }]}
          idFactory={seededIdFactory('signature-reset')}
        >
          <ResettableSignature />
        </FormProvider>
      </HostActionsContext.Provider>,
    );

    const sign = screen.getByLabelText('Sign Note');
    fireEvent.click(sign);
    expect(sign.getAttribute('aria-busy')).toBe('true');

    // Reset retires the in-flight ceremony so a late failure detail never paints in the new session.
    fireEvent.click(screen.getByRole('button', { name: 'Reset signature' }));
    expect(sign.getAttribute('aria-busy')).toBe('false');
    await act(async () => {
      settlements[0]?.resolve('Stale signer refusal');
    });
    expect(screen.queryByText('Stale signer refusal')).toBeNull();

    // A second in-flight ceremony retired by reset also drops a late rejection.
    fireEvent.click(sign);
    fireEvent.click(screen.getByRole('button', { name: 'Reset signature' }));
    await act(async () => {
      settlements[1]?.reject(new Error('Stale signer crash'));
    });
    expect(screen.queryByText('Stale signer crash')).toBeNull();

    // Rejecting with an empty-message Error renders the catalogue fallback sentence.
    fireEvent.click(sign);
    await act(async () => {
      settlements[2]?.reject(new Error(''));
    });
    expect(await screen.findByText(hostCopy('en').signerFailed())).toBeDefined();
  });
});

describe('a position capture', () => {
  it('accepts a reading that carries no capture time', async () => {
    const capturePosition = vi
      .fn<NonNullable<HostActions['capturePosition']>>()
      .mockResolvedValue({ outcome: 'granted', latitude: 42.3601, longitude: -71.0589 });
    mount([POSITION_FIELD], {}, 'f_location', undefined, { capturePosition });

    fireEvent.click(screen.getByLabelText('Use my location for Site location'));

    await waitFor(() => {
      expect(JSON.parse(valueOf('f_location'))).toEqual({
        latitude: '42.3601',
        longitude: '-71.0589',
      });
    });
  });

  it('offers a stored write_only position a blind capture without reading the stored coordinates', async () => {
    const capturePosition = vi
      .fn<NonNullable<HostActions['capturePosition']>>()
      .mockResolvedValue({ outcome: 'granted', latitude: 40.7128, longitude: -74.006 });
    mountCompiled({
      compiled: schemaOf([POSITION_FIELD]),
      initialValues: { f_location: { latitude: '51.5072', longitude: '-0.1276' } },
      observedFieldId: 'f_location',
      access: [{ fieldId: 'f_location', access: 'write_only' }],
      actions: { capturePosition },
    });

    const control = controlOf('f_location');
    const capture = screen.getByLabelText('Use my location for Site location');
    const note = within(control).getByText(/The server did not send this value/u);
    expect(control.textContent).not.toContain('51.5072');
    expect(control.textContent).not.toContain('-0.1276');
    expect((capture.getAttribute('aria-describedby') ?? '').split(/\s+/u)).toContain(note.id);

    fireEvent.click(capture);

    await waitFor(() => {
      expect(JSON.parse(valueOf('f_location'))).toEqual({
        latitude: '40.7128',
        longitude: '-74.006',
      });
    });
    expect(control.textContent).not.toContain('The server did not send this value.');
    expect((capture.getAttribute('aria-describedby') ?? '').split(/\s+/u)).not.toContain(note.id);
  });

  it('refuses a second reading when the trigger fires twice in one tick', async () => {
    let settle: ((result: HostPositionResult) => void) | undefined;
    const capturePosition = vi.fn<NonNullable<HostActions['capturePosition']>>().mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    mount([POSITION_FIELD], {}, 'f_location', undefined, { capturePosition });

    const read = screen.getByLabelText('Use my location for Site location');
    act(() => {
      read.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      read.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(capturePosition).toHaveBeenCalledTimes(1);

    await act(async () => {
      settle?.({ outcome: 'denied' });
    });

    expect(await screen.findByText(/Location permission was denied/u)).toBeDefined();
  });

  it('ignores a reading that settles after the control is unmounted', async () => {
    let settle: ((result: HostPositionResult) => void) | undefined;
    const capturePosition = vi.fn<NonNullable<HostActions['capturePosition']>>().mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    const compiled = schemaOf([POSITION_FIELD]);
    function Screen(): ReactElement {
      const [shown, setShown] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setShown(false)}>
            Go elsewhere
          </button>
          {shown ? <RenderedForm fields={compiled.fields} translate={translate} /> : null}
        </>
      );
    }
    render(
      <HostActionsContext.Provider value={{ capturePosition }}>
        <FormProvider
          compiled={compiled}
          initialValues={{}}
          access={[{ fieldId: 'f_location', access: 'read_write' }]}
          idFactory={seededIdFactory('position-unmount')}
        >
          <Screen />
          <FieldValueReader fieldId="f_location" />
        </FormProvider>
      </HostActionsContext.Provider>,
    );

    fireEvent.click(screen.getByLabelText('Use my location for Site location'));
    fireEvent.click(screen.getByRole('button', { name: 'Go elsewhere' }));
    expect(screen.queryByLabelText('Use my location for Site location')).toBeNull();

    // The device answered a control that is no longer on the screen, so the reading belongs to
    // nothing and must not reach the record.
    await act(async () => {
      settle?.({ outcome: 'granted', latitude: 1.5, longitude: 2.5 });
    });

    expect(valueOf('f_location')).toBe('null');
  });

  it('ignores a replaced binding’s reading and lets its successor capture independently', async () => {
    const successor: CompiledField = {
      ...POSITION_FIELD,
      fieldId: 'f_other_location',
      labelKey: 'l.second',
    };
    const settlements = new Map<string, (result: HostPositionResult) => void>();
    const capturePosition = vi.fn<NonNullable<HostActions['capturePosition']>>().mockImplementation(
      (fieldId) =>
        new Promise((resolve) => {
          settlements.set(fieldId, resolve);
        }),
    );
    const compiled = captureSwitchSchema(POSITION_FIELD, successor);
    render(
      <HostActionsContext.Provider value={{ capturePosition }}>
        <FormProvider
          compiled={compiled}
          initialValues={{ f_show_successor: false }}
          access={compiled.fields.map((field) => ({
            fieldId: field.fieldId,
            access: 'read_write',
          }))}
          idFactory={seededIdFactory('position-rebind')}
        >
          <CaptureSwitch compiled={compiled} nextLabel="Next location" />
          <FieldValueReader fieldId="f_location" />
          <FieldValueReader fieldId="f_other_location" />
        </FormProvider>
      </HostActionsContext.Provider>,
    );

    fireEvent.click(screen.getByLabelText('Use my location for Site location'));
    fireEvent.click(screen.getByRole('button', { name: 'Next location' }));
    fireEvent.click(screen.getByLabelText('Use my location for Second'));
    expect(capturePosition).toHaveBeenCalledTimes(2);

    await act(async () => {
      settlements.get('f_location')?.({ outcome: 'granted', latitude: 1.5, longitude: 2.5 });
    });
    expect(valueOf('f_location')).toBe('null');
    expect(valueOf('f_other_location')).toBe('null');
    expect(screen.getByLabelText('Use my location for Second').getAttribute('aria-busy')).toBe(
      'true',
    );

    await act(async () => {
      settlements.get('f_other_location')?.({
        outcome: 'granted',
        latitude: 3.5,
        longitude: 4.5,
      });
    });
    expect(JSON.parse(valueOf('f_other_location'))).toEqual({
      latitude: '3.5',
      longitude: '4.5',
    });
  });

  it('retires an in-flight capturePosition promise on form.reset() without writing or painting stale errors', async () => {
    const settlements: Array<{
      readonly resolve: (result: HostPositionResult) => void;
      readonly reject: (error: Error) => void;
    }> = [];
    const capturePosition = vi.fn<NonNullable<HostActions['capturePosition']>>().mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          settlements.push({ resolve, reject });
        }),
    );
    const compiled = schemaOf([POSITION_FIELD]);
    function ResettablePosition(): ReactElement {
      const form = useForm();
      return (
        <>
          <button type="button" onClick={() => form.reset({})}>
            Reset position
          </button>
          <RenderedForm fields={compiled.fields} translate={translate} />
          <FieldValueReader fieldId="f_location" />
        </>
      );
    }
    render(
      <HostActionsContext.Provider value={{ capturePosition }}>
        <FormProvider
          compiled={compiled}
          initialValues={{}}
          access={[{ fieldId: 'f_location', access: 'read_write' }]}
          idFactory={seededIdFactory('position-reset')}
        >
          <ResettablePosition />
        </FormProvider>
      </HostActionsContext.Provider>,
    );

    const button = screen.getByLabelText('Use my location for Site location');
    fireEvent.click(button);
    expect(button.getAttribute('aria-busy')).toBe('true');

    // Reset retires the in-flight position reading so a late granted fix cannot write to the reset form.
    fireEvent.click(screen.getByRole('button', { name: 'Reset position' }));
    expect(button.getAttribute('aria-busy')).toBe('false');
    await act(async () => {
      settlements[0]?.resolve({ outcome: 'granted', latitude: 51.5, longitude: -0.12 });
    });
    expect(valueOf('f_location')).toBe('null');

    // A second in-flight reading retired by reset also drops a late denial or rejection cleanly.
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('button', { name: 'Reset position' }));
    await act(async () => {
      settlements[1]?.reject(new Error('GPS offline'));
    });
    expect(screen.queryByText(hostCopy('en').positionFailed())).toBeNull();
    expect(valueOf('f_location')).toBe('null');

    // A fresh position capture after reset writes normally.
    fireEvent.click(button);
    await act(async () => {
      settlements[2]?.resolve({ outcome: 'granted', latitude: 35.68, longitude: 139.76 });
    });
    expect(JSON.parse(valueOf('f_location'))).toEqual({
      latitude: '35.68',
      longitude: '139.76',
    });
  });
});

describe('a media preview', () => {
  const MEDIA_LIST: CompiledField = {
    fieldId: 'f_docs',
    primitive: 'array',
    control: 'tags',
    rowKey: { mode: 'assigned' },
    items: { primitive: 'media_ref' },
    labelKey: 'l.photo',
  };

  it('paints an image row with its friendly type and size without exposing the storage id', () => {
    const captureMedia = vi.fn<NonNullable<HostActions['captureMedia']>>(async () => undefined);
    const mediaSrc = vi.fn<NonNullable<HostActions['mediaSrc']>>(
      (reference) => `file:///preview/${String(reference['id'])}`,
    );
    const photo = mediaReference('m_photo_1', 'image/jpeg');
    const document = mediaReference('m_doc_1', 'application/pdf');
    mount([MEDIA_LIST], { f_docs: [photo, document] }, 'f_docs', undefined, {
      captureMedia,
      mediaSrc,
    });

    expect(screen.getByLabelText('JPEG · 2 KB')).toBeDefined();
    expect(mediaSrc).toHaveBeenCalledWith(photo);
    // A document has no thumbnail; its row still states its type and size, never its storage id.
    expect(screen.queryByLabelText('PDF · 2 KB')).toBeNull();
    expect(screen.getByText('PDF · 2 KB')).toBeDefined();
    expect(controlOf('f_docs').textContent).not.toContain('m_photo_1');
    expect(controlOf('f_docs').textContent).not.toContain('m_doc_1');
  });

  it('previews list rows when capture is unavailable without offering a write', () => {
    const mediaSrc = vi.fn<NonNullable<HostActions['mediaSrc']>>(
      (reference) => `file:///preview/${String(reference['id'])}`,
    );
    const photo = mediaReference('m_photo_1', 'image/jpeg');
    mount([MEDIA_LIST], { f_docs: [photo] }, 'f_docs', undefined, { mediaSrc });

    expect(screen.getByRole('img', { name: 'JPEG · 2 KB' })).toBeDefined();
    expect(mediaSrc).toHaveBeenCalledWith(photo);
    expect(screen.queryByLabelText('Site photo: Attach file')).toBeNull();
    expect(screen.queryByLabelText('Remove JPEG · 2 KB')).toBeNull();
  });

  it('keeps the text-only row when the host answers no preview URI', () => {
    const captureMedia = vi.fn<NonNullable<HostActions['captureMedia']>>(async () => undefined);
    const mediaSrc = vi.fn<NonNullable<HostActions['mediaSrc']>>(() => undefined);
    const photo = mediaReference('m_photo_1', 'image/jpeg');
    mount([MEDIA_LIST], { f_docs: [photo] }, 'f_docs', undefined, { captureMedia, mediaSrc });

    expect(mediaSrc).toHaveBeenCalledWith(photo);
    expect(screen.queryByLabelText('JPEG · 2 KB')).toBeNull();
    expect(screen.getByText('JPEG · 2 KB')).toBeDefined();
    expect(controlOf('f_docs').textContent).not.toContain('m_photo_1');
  });

  it('previews a single reference under its friendly type and size on a device that cannot capture', () => {
    const mediaSrc = vi.fn<NonNullable<HostActions['mediaSrc']>>(() => 'file:///preview/single');
    mount(
      [
        {
          fieldId: 'f_photo',
          primitive: 'media_ref',
          control: 'media_capture',
          labelKey: 'l.photo',
        },
      ],
      { f_photo: mediaReference('m_photo_1', 'image/jpeg') },
      'f_photo',
      undefined,
      { mediaSrc },
    );

    expect(screen.queryByLabelText('Site photo: Attach file')).toBeNull();
    expect(screen.queryByLabelText('Site photo')).toBeNull();
    // Both the stored value and its preview state the friendly type and size, never the storage id.
    expect(screen.getAllByLabelText('JPEG · 2 KB')).toHaveLength(2);
    expect(controlOf('f_photo').textContent).not.toContain('m_photo_1');
  });

  it('writes nothing when the committed list stops being readable while a capture is in flight', async () => {
    let settle: ((reference: WireRecord | undefined) => void) | undefined;
    const captureMedia = vi.fn<NonNullable<HostActions['captureMedia']>>().mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    const compiled = schemaOf([MEDIA_LIST]);
    const idFactory = seededIdFactory('media-withheld');
    const existing = mediaReference('m_existing', 'image/jpeg');
    function Screen(): ReactElement {
      const [hidden, setHidden] = useState(false);
      return (
        <FormProvider
          compiled={compiled}
          initialValues={{ f_docs: [existing] }}
          access={[{ fieldId: 'f_docs', access: 'read_write' }]}
          redacted={hidden ? [{ fieldId: 'f_docs' }] : []}
          idFactory={idFactory}
        >
          <button type="button" onClick={() => setHidden((was) => !was)}>
            Toggle access
          </button>
          <RenderedForm fields={compiled.fields} translate={translate} />
          <FieldValueReader fieldId="f_docs" />
        </FormProvider>
      );
    }
    render(
      <HostActionsContext.Provider value={{ captureMedia }}>
        <Screen />
      </HostActionsContext.Provider>,
    );

    fireEvent.click(screen.getByLabelText('Site photo: Attach file'));
    fireEvent.click(screen.getByRole('button', { name: 'Toggle access' }));

    await act(async () => {
      settle?.(mediaReference('m_captured', 'image/jpeg'));
    });

    // The list this device may no longer read is not the list it was shown, so the captured
    // reference is not appended to the copy the render still held.
    fireEvent.click(screen.getByRole('button', { name: 'Toggle access' }));
    expect(JSON.parse(valueOf('f_docs'))).toEqual([existing]);
  });

  it('reports a refused append when access changes while capture is in flight', async () => {
    let settle: ((reference: WireRecord | undefined) => void) | undefined;
    const captureMedia = vi.fn<NonNullable<HostActions['captureMedia']>>().mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    const compiled = schemaOf([MEDIA_LIST]);
    const existing = mediaReference('m_existing', 'image/jpeg');
    function Screen(): ReactElement {
      const [access, setAccess] = useState<'read_write' | 'read_only'>('read_write');
      return (
        <FormProvider
          compiled={compiled}
          initialValues={{ f_docs: [existing] }}
          access={[{ fieldId: 'f_docs', access }]}
          idFactory={seededIdFactory('media-refused')}
        >
          <button type="button" onClick={() => setAccess('read_only')}>
            Make read-only
          </button>
          <RenderedForm fields={compiled.fields} translate={translate} />
          <FieldValueReader fieldId="f_docs" />
        </FormProvider>
      );
    }
    render(
      <HostActionsContext.Provider value={{ captureMedia }}>
        <Screen />
      </HostActionsContext.Provider>,
    );

    fireEvent.click(screen.getByLabelText('Site photo: Attach file'));
    fireEvent.click(screen.getByRole('button', { name: 'Make read-only' }));
    await act(async () => {
      settle?.(mediaReference('m_captured', 'image/jpeg'));
    });

    expect(await screen.findByText(hostCopy('en').rowAddFailed())).toBeDefined();
    expect(JSON.parse(valueOf('f_docs'))).toEqual([existing]);
  });
});
