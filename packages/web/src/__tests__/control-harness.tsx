import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import type {
  CompiledField,
  CompiledMessage,
  CompiledRule,
  CompiledSchema,
  Control,
  ExprNode,
  OptionPage,
  Primitive,
  WireRecord,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory, useField } from '@azx-pbc/axiom-react';
import type { OptionLoader, ShowErrorsPolicy, WriteProposal } from '@azx-pbc/axiom-react';
import type { QueryDefer } from '@azx-pbc/axiom-react';
import { HostActionsContext, RenderedForm } from '@azx-pbc/axiom-web';
import type { HostActions } from '@azx-pbc/axiom-web';

/**
 * One declaration per control, and the schema that paints it.
 *
 * The fixtures are shared by the DOM-contract gate and the semantics gate so neither can drift
 * into a different idea of what an integer or a ranking is. The map is `Record<Control, …>`: a
 * control the runtime gains without a fixture here is a typecheck failure.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

const MESSAGES: Readonly<Record<string, Readonly<Record<string, CompiledMessage>>>> = {
  'l.value': {
    en: { source: 'Value', nodes: [{ kind: 'content', value: 'Value' }], locale: 'en' },
  },
  'l.help': {
    en: { source: 'Help', nodes: [{ kind: 'content', value: 'Help' }], locale: 'en' },
  },
};

/** The declaration a fixture control paints, beyond the primitive and control itself. */
export interface ControlFixture {
  readonly primitive: Primitive;
  readonly field?: Omit<Partial<CompiledField>, 'fieldId' | 'primitive' | 'control'>;
  /** The control's domain arrives from a host loader, so an assertion waits for it. */
  readonly needsLoader?: boolean;
}

const SLOT_PAGE: OptionPage = {
  items: [
    {
      labelKey: 'l.value',
      value: {
        slotId: 'slot-1',
        localDate: '2026-09-01',
        start: '2026-09-01T09:00:00.000Z',
        end: '2026-09-01T10:00:00.000Z',
      },
    },
  ],
  nextCursor: null,
};

const STRING_OPTIONS = [
  { code: 'a', labelKey: 'l.value' },
  { code: 'b', labelKey: 'l.value' },
];
const INTEGER_OPTIONS = [
  { code: 1, labelKey: 'l.value' },
  { code: 2, labelKey: 'l.value' },
];

/** The host-loaded scheduler a `timeslot` field paints; a case that mounts it directly uses this. */
export const TIMESLOT_FIXTURE: ControlFixture = {
  primitive: 'timeslot',
  field: { optionSource: { kind: 'host', sourceId: 's_slot' } },
  needsLoader: true,
};

/**
 * One declaration per control this adapter can paint as a writable affordance.
 *
 * `undefined` is a capability answer: `media_capture`/`signature_capture` are host-domain
 * captures with no provider in the reference host. The control matrix still lists them, so they
 * remain in `CONTROLS`; the map states why they are not in this table.
 */
export const CONTROL_FIXTURES: Readonly<Record<Control, ControlFixture | undefined>> = {
  text: { primitive: 'string' },
  textarea: { primitive: 'string' },
  email: { primitive: 'string' },
  phone: { primitive: 'string' },
  url: { primitive: 'string' },
  password: { primitive: 'string' },
  barcode: { primitive: 'string' },
  select: { primitive: 'string', field: { options: STRING_OPTIONS } },
  radio: { primitive: 'string', field: { options: STRING_OPTIONS } },
  checkbox: { primitive: 'boolean' },
  combobox: { primitive: 'string', field: { options: STRING_OPTIONS } },
  switch: { primitive: 'boolean' },
  integer: { primitive: 'integer' },
  slider: { primitive: 'integer', field: { minimum: 0, maximum: 10, step: 1 } },
  decimal: { primitive: 'decimal' },
  duration: { primitive: 'duration', field: { unit: 'minutes' } },
  time: { primitive: 'time' },
  address: { primitive: 'address' },
  map: { primitive: 'coordinate' },
  money: { primitive: 'money', field: { currency: 'AUD', scale: 2 } },
  quantity: { primitive: 'quantity', field: { units: ['sqm'], scale: 2 } },
  date: { primitive: 'date' },
  datetime: { primitive: 'instant' },
  media_capture: undefined,
  signature_capture: undefined,
  multiselect: {
    primitive: 'array',
    field: {
      items: { primitive: 'string' },
      rowKey: { mode: 'assigned' },
      options: STRING_OPTIONS,
    },
  },
  rank: {
    primitive: 'array',
    field: {
      items: { primitive: 'string' },
      rowKey: { mode: 'assigned' },
      options: STRING_OPTIONS,
    },
  },
  tags: {
    primitive: 'array',
    field: {
      items: { primitive: 'string' },
      rowKey: { mode: 'assigned' },
      options: STRING_OPTIONS,
    },
  },
  rating: { primitive: 'integer', field: { options: INTEGER_OPTIONS } },
  likert: { primitive: 'integer', field: { options: INTEGER_OPTIONS } },
  percentage: { primitive: 'decimal' },
  timeslot: TIMESLOT_FIXTURE,
};

const REQUIRED: CompiledRule = {
  ruleId: 'r_required',
  kind: 'required',
  scope: 'field',
  fieldId: 'f_value',
  evaluateOn: 'client',
  expr: TRUE,
};

/** The schema one fixture paints, before a test adds a value or a bound. */
export function schemaFor(
  control: Control,
  fixture: ControlFixture,
  options: {
    readonly field?: Partial<CompiledField>;
    readonly required?: boolean;
    /** Rules this fixture needs beyond the shared `required` check. */
    readonly rules?: readonly CompiledRule[];
  } = {},
): CompiledSchema {
  const field: CompiledField = {
    fieldId: 'f_value',
    primitive: fixture.primitive,
    control,
    labelKey: 'l.value',
    ...fixture.field,
    ...options.field,
  };
  return {
    schemaId: `contract_${control}`,
    schemaVersion: 1,
    exprVersion: 1,
    fields: [field],
    rules: options.rules ?? (options.required === false ? [] : [REQUIRED]),
    layout: [
      {
        kind: 'section',
        titleKey: 'l.value',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_value', colSpan: 1 }],
      },
    ],
    messages: MESSAGES,
    locales: ['en'],
    defaultLocale: 'en',
  };
}

/** The policy a spec's spelling names. */
function revealOf(
  spelling: ShowErrorsPolicy | 'never' | 'onTouched' | 'onSubmit' | undefined,
): ShowErrorsPolicy {
  switch (spelling) {
    case undefined:
    case 'always':
      return 'always';
    case 'never':
    case 'onSubmit':
      return 'submit';
    case 'onTouched':
    case 'touched':
      return 'touched';
    case 'submit':
      return 'submit';
  }
}

/** One fixture mounted inside a session, with the access the reference host grants. */
export function mountControl(
  control: Control,
  fixture: ControlFixture,
  options: {
    readonly schema?: CompiledSchema;
    readonly initialValues?: WireRecord;
    /**
     * The reveal rule, in the spellings the tests use across the engine's history. `never` and
     * `onTouched` are the pre-policy names; both are mapped here rather than in every spec, so a
     * control test states what it wants to see and not how the provider spells it today.
     */
    readonly showErrors?: ShowErrorsPolicy | 'never' | 'onTouched' | 'onSubmit';
    readonly translate?: (key: string) => string;
    readonly access?: readonly {
      readonly fieldId: string;
      readonly access: 'read_write' | 'read_only' | 'write_only' | 'masked' | 'hidden';
    }[];
    readonly optionSources?: Readonly<Record<string, OptionLoader>>;
    readonly defer?: QueryDefer;
    readonly locale?: string;
    /** The host capabilities the page supplies; absent means it supplies none. */
    readonly actions?: HostActions;
    /** The fields the server redacted, which the delivery reports rather than sends. */
    readonly redacted?: readonly string[];
    /** The host's visible stand-ins for fields whose stored values are masked. */
    readonly maskedDisplay?: Readonly<Record<string, string>>;
  } = {},
): { readonly container: HTMLElement; readonly schema: CompiledSchema } {
  const schema = options.schema ?? schemaFor(control, fixture);
  const form = (
    <FormProvider
      compiled={schema}
      initialValues={options.initialValues ?? { f_value: null }}
      access={options.access ?? [{ fieldId: 'f_value', access: 'read_write' }]}
      optionSources={options.optionSources ?? { s_slot: async () => SLOT_PAGE }}
      {...(options.defer === undefined ? {} : { defer: options.defer })}
      showErrors={revealOf(options.showErrors)}
      {...(options.redacted === undefined
        ? {}
        : { redacted: options.redacted.map((fieldId) => ({ fieldId })) })}
      {...(options.maskedDisplay === undefined ? {} : { maskedDisplay: options.maskedDisplay })}
      idPrefix="contract"
      idFactory={seededIdFactory('contract')}
    >
      <RenderedForm
        fields={schema.fields}
        translate={options.translate ?? ((key) => key)}
        {...(options.locale === undefined ? { locale: 'en' } : { locale: options.locale })}
      />
      <FieldValueReader />
    </FormProvider>
  );
  const { container } = render(
    options.actions === undefined ? (
      form
    ) : (
      <HostActionsContext.Provider value={options.actions}>{form}</HostActionsContext.Provider>
    ),
  );
  return { container, schema };
}

/** The record the session holds, read through the binding rather than through the markup. */
export function FieldValueReader(): ReactElement {
  const field = useField('f_value');
  return <output data-testid="value">{canonicalizeRestricted(field.value ?? null)}</output>;
}

/** The committed wire value, as the engine sees it. */
export function storedValue(container: HTMLElement): unknown {
  const output = container.querySelector('[data-testid="value"]');
  if (output === null) throw new Error('no value output');
  return JSON.parse(output.textContent ?? 'null');
}

/** Every control with a writable fixture, in the closed union's order. */
export function admittedControls(): readonly (readonly [Control, ControlFixture])[] {
  return Object.entries(CONTROL_FIXTURES).flatMap(([control, fixture]) =>
    fixture === undefined ? [] : [[control as Control, fixture] as const],
  );
}

/**
 * The document a choice field's availability is painted from, `ENGINE-7.1.7`.
 *
 * One document rather than a fixture per case, because availability is usually a fact about
 * another answer: the CPU decides whether the larger memory is offered, an unanswered flag leaves
 * the carrier's availability undecided, and the codes by which the three answers arrive are the
 * declared domain, an always-refused option and a host page. The driver is a plain select, so one
 * write moves a choice list back to the affordance the declaration names.
 */
const CHOICE_MESSAGES: Readonly<Record<string, Readonly<Record<string, CompiledMessage>>>> = {
  'l.section': {
    en: { source: 'Options', nodes: [{ kind: 'content', value: 'Options' }], locale: 'en' },
  },
  'l.cpu': { en: { source: 'CPU', nodes: [{ kind: 'content', value: 'CPU' }], locale: 'en' } },
  'l.ram': {
    en: { source: 'Memory', nodes: [{ kind: 'content', value: 'Memory' }], locale: 'en' },
  },
  'l.slot': { en: { source: 'Slot', nodes: [{ kind: 'content', value: 'Slot' }], locale: 'en' } },
  'l.box': {
    en: { source: 'Extras', nodes: [{ kind: 'content', value: 'Extras' }], locale: 'en' },
  },
  'l.flag': {
    en: { source: 'Airport', nodes: [{ kind: 'content', value: 'Airport' }], locale: 'en' },
  },
  'l.shipping': {
    en: { source: 'Shipping', nodes: [{ kind: 'content', value: 'Shipping' }], locale: 'en' },
  },
  'l.ram_hint': {
    en: {
      source: 'What ships with the record',
      nodes: [{ kind: 'content', value: 'What ships with the record' }],
      locale: 'en',
    },
  },
  'l.cpu24': {
    en: { source: '24-core', nodes: [{ kind: 'content', value: '24-core' }], locale: 'en' },
  },
  'l.cpu40': {
    en: { source: '40-core', nodes: [{ kind: 'content', value: '40-core' }], locale: 'en' },
  },
  'l.ram64': {
    en: { source: '64 GB', nodes: [{ kind: 'content', value: '64 GB' }], locale: 'en' },
  },
  'l.ram128': {
    en: { source: '128 GB', nodes: [{ kind: 'content', value: '128 GB' }], locale: 'en' },
  },
  'l.box_a': { en: { source: 'Bag', nodes: [{ kind: 'content', value: 'Bag' }], locale: 'en' } },
  'l.box_b': { en: { source: 'Seat', nodes: [{ kind: 'content', value: 'Seat' }], locale: 'en' } },
  'l.box_c': {
    en: { source: 'Cargo', nodes: [{ kind: 'content', value: 'Cargo' }], locale: 'en' },
  },
  'l.slot_a': {
    en: { source: 'Morning', nodes: [{ kind: 'content', value: 'Morning' }], locale: 'en' },
  },
  'l.slot_b': {
    en: { source: 'Midday', nodes: [{ kind: 'content', value: 'Midday' }], locale: 'en' },
  },
  'l.slot_c': {
    en: { source: 'Evening', nodes: [{ kind: 'content', value: 'Evening' }], locale: 'en' },
  },
  'l.carrier': {
    en: { source: 'Carrier', nodes: [{ kind: 'content', value: 'Carrier' }], locale: 'en' },
  },
  'l.pickup': {
    en: { source: 'Pick up', nodes: [{ kind: 'content', value: 'Pick up' }], locale: 'en' },
  },
  'm.ram_reason': {
    en: {
      source: 'Needs the larger CPU',
      nodes: [{ kind: 'content', value: 'Needs the larger CPU' }],
      locale: 'en',
    },
  },
  'm.carrier_reason': {
    en: {
      source: 'No carrier reaches the airport',
      nodes: [{ kind: 'content', value: 'No carrier reaches the airport' }],
      locale: 'en',
    },
  },
  'm.slot_reason': {
    en: {
      source: 'Midday is fully booked',
      nodes: [{ kind: 'content', value: 'Midday is fully booked' }],
      locale: 'en',
    },
  },
  'm.memory_fails': {
    en: {
      source: 'Use the standard memory',
      nodes: [{ kind: 'content', value: 'Use the standard memory' }],
      locale: 'en',
    },
  },
};

const CHOICE_DOCUMENT: CompiledSchema = {
  schemaId: 'web_choice_availability',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_cpu',
      primitive: 'string',
      control: 'select',
      labelKey: 'l.cpu',
      options: [
        { code: 'r24', labelKey: 'l.cpu24' },
        { code: 'r40', labelKey: 'l.cpu40' },
      ],
    },
    {
      fieldId: 'f_ram',
      primitive: 'string',
      control: 'select',
      labelKey: 'l.ram',
      descriptionKey: 'l.ram_hint',
      options: [
        { code: 'r64', labelKey: 'l.ram64' },
        {
          code: 'r128',
          labelKey: 'l.ram128',
          availableWhen: {
            kind: 'compare',
            op: '==',
            args: [
              { kind: 'path', path: 'f_cpu' },
              { kind: 'literal', domain: 'string', value: 'r40' },
            ],
          },
          unavailableMessageKey: 'm.ram_reason',
          unavailableParams: { cpu: { kind: 'literal', domain: 'string', value: '40-core' } },
          // The alternative the refused code offers: what a host stages a confirmation from.
          suggests: [
            {
              labelKey: 'l.ram64',
              operations: [
                {
                  kind: 'value',
                  ref: { fieldId: 'f_ram' },
                  value: { kind: 'literal', domain: 'string', value: 'r64' },
                },
              ],
            },
          ],
        },
      ],
    },
    {
      fieldId: 'f_slot',
      primitive: 'string',
      control: 'select',
      labelKey: 'l.slot',
      optionSource: { kind: 'host', sourceId: 's_slot' },
    },
    {
      fieldId: 'f_box',
      primitive: 'array',
      control: 'multiselect',
      labelKey: 'l.box',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'string' },
      options: [
        { code: 'a', labelKey: 'l.box_a' },
        { code: 'b', labelKey: 'l.box_b' },
        {
          code: 'c',
          labelKey: 'l.box_c',
          availableWhen: { kind: 'literal', domain: 'boolean', value: false },
        },
      ],
    },
    { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox', labelKey: 'l.flag' },
    {
      fieldId: 'f_carrier',
      primitive: 'string',
      control: 'select',
      labelKey: 'l.shipping',
      options: [
        {
          code: 'carrier',
          labelKey: 'l.carrier',
          availableWhen: { kind: 'path', path: 'f_flag' },
          unavailableMessageKey: 'm.carrier_reason',
        },
        { code: 'pickup', labelKey: 'l.pickup' },
      ],
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [
        { kind: 'field', fieldId: 'f_cpu', colSpan: 1 },
        { kind: 'field', fieldId: 'f_ram', colSpan: 1 },
        { kind: 'field', fieldId: 'f_slot', colSpan: 1 },
        { kind: 'field', fieldId: 'f_box', colSpan: 1 },
        { kind: 'field', fieldId: 'f_flag', colSpan: 1 },
        { kind: 'field', fieldId: 'f_carrier', colSpan: 1 },
      ],
    },
  ],
  messages: CHOICE_MESSAGES,
  locales: ['en'],
  defaultLocale: 'en',
};

/** Every field the choice document declares, so a session can open with all of them readable. */
export const CHOICE_FIELDS = ['f_cpu', 'f_ram', 'f_slot', 'f_box', 'f_flag', 'f_carrier'] as const;

/** One page of a host domain, as the choice document's loader answers it. */
const SLOT_CHOICE_PAGE: OptionPage = {
  items: [
    { value: 'slot-a', labelKey: 'l.slot_a' },
    {
      value: 'slot-b',
      labelKey: 'l.slot_b',
      available: false,
      unavailableMessageKey: 'm.slot_reason',
    },
    // A page item that states no reason: the host's own sentence is the one painted.
    { value: 'slot-c', labelKey: 'l.slot_c', available: false },
  ],
  nextCursor: null,
};

/** The `optionSources` map one page answers for the choice document. */
export function slotSources(
  page: OptionPage = SLOT_CHOICE_PAGE,
): Readonly<Record<string, OptionLoader>> {
  return { s_slot: async () => page };
}

/** Everything the choice document's session is opened with beyond its own defaults. */
export interface MountChoiceOptions {
  readonly initialValues?: Readonly<Record<string, WireValue>>;
  readonly access?: readonly { readonly fieldId: string; readonly access: AccessSpelling }[];
  readonly rules?: readonly CompiledRule[];
  readonly showErrors?: ShowErrorsPolicy | 'never' | 'onTouched' | 'onSubmit';
  readonly translate?: (key: string, params?: Readonly<Record<string, WireValue>>) => string;
  readonly optionSources?: Readonly<Record<string, OptionLoader>>;
  readonly onWriteProposed?: (proposal: WriteProposal) => void;
}

/** The access spellings a case may grant one field. */
export type AccessSpelling = 'read_write' | 'read_only' | 'write_only' | 'masked' | 'hidden';

/** The choice document, with the rules one case needs stated beside its own. */
function choiceSchema(rules: readonly CompiledRule[] = []): CompiledSchema {
  return { ...CHOICE_DOCUMENT, rules };
}

/** One binding's committed wire value, read through the session rather than through the markup. */
function ChoiceValueReader({ fieldId }: { readonly fieldId: string }): ReactElement {
  const field = useField(fieldId);
  return (
    <output data-testid={`value:${fieldId}`}>{canonicalizeRestricted(field.value ?? null)}</output>
  );
}

/**
 * The choice document mounted in a session, with one value reader per field.
 *
 * A host page is always wired, because a declared `optionSource` with no loader states a failed
 * domain: every case starts from a session whose loaders answered.
 */
export function mountChoice(options: MountChoiceOptions = {}): {
  readonly container: HTMLElement;
  readonly schema: CompiledSchema;
} {
  const schema = choiceSchema(options.rules ?? []);
  const { container } = render(
    <FormProvider
      compiled={schema}
      initialValues={options.initialValues ?? {}}
      access={
        options.access ??
        CHOICE_FIELDS.map((fieldId) => ({ fieldId, access: 'read_write' as const }))
      }
      optionSources={options.optionSources ?? slotSources()}
      showErrors={revealOf(options.showErrors)}
      idPrefix="choice"
      idFactory={seededIdFactory('choice')}
      {...(options.onWriteProposed === undefined
        ? {}
        : { onWriteProposed: options.onWriteProposed })}
    >
      <RenderedForm
        fields={schema.fields}
        translate={options.translate ?? ((key) => key)}
        locale="en"
      />
      {CHOICE_FIELDS.map((fieldId) => (
        <ChoiceValueReader key={fieldId} fieldId={fieldId} />
      ))}
    </FormProvider>,
  );
  return { container, schema };
}

/** The committed wire value of one choice-document field. */
export function storedChoice(container: HTMLElement, fieldId: string): unknown {
  const output = container.querySelector(`[data-testid="value:${fieldId}"]`);
  if (output === null) throw new Error(`no value output for ${fieldId}`);
  return JSON.parse(output.textContent ?? 'null');
}
