import type {
  CompiledField,
  CompiledMessage,
  CompiledRule,
  CompiledSchema,
  Control,
  ExprNode,
  OptionPage,
  Primitive,
} from '@azx-pbc/axiom-runtime';

/**
 * The control declaration table, restated for the review surface.
 *
 * The source of truth for this matrix is the DOM-contract gate's own table in
 * `packages/web/src/__tests__/control-harness.tsx`. That module is test-internal and is not
 * reachable through any `@azx-pbc/axiom-web` export, so a story cannot import it without
 * reaching into a package's source. The table below is therefore a faithful copy, and
 * `./control-fixtures.test.ts` holds it to the runtime's closed `CONTROLS` tuple so a control
 * the runtime gains cannot disappear from the review surface silently. Revising a declaration
 * here still means revising the gate's table; the public-surface gap is reported in the
 * storybook README rather than papered over with a private import.
 */

/** The declaration a fixture control paints, beyond the primitive and control itself. */
export interface ControlFixture {
  readonly primitive: Primitive;
  readonly field?: Omit<Partial<CompiledField>, 'fieldId' | 'primitive' | 'control'>;
  /** The control's domain arrives from a host loader, so the story waits for it. */
  readonly needsLoader?: boolean;
}

const SLOT_PAGE: OptionPage = {
  items: [
    {
      labelKey: 'story.value',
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
  { code: 'a', labelKey: 'story.value' },
  { code: 'b', labelKey: 'story.value' },
];
const INTEGER_OPTIONS = [
  { code: 1, labelKey: 'story.value' },
  { code: 2, labelKey: 'story.value' },
];

/** One declaration per control, exactly as the DOM-contract gate states it. */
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
  // A capability answer, not a declaration mistake: the reference host provides no media
  // picker or signature service, so both controls paint their read-only state. They remain in
  // `CONTROLS` and their stories state the host seam rather than inventing a capture.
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
  timeslot: {
    primitive: 'timeslot',
    field: { optionSource: { kind: 'host', sourceId: 'story_slot' } },
    needsLoader: true,
  },
};

/**
 * The two capture controls the writable matrix answers with `undefined`.
 *
 * They are not un-storybookable: both are declarations the adapter paints, and with no
 * `HostActions` provider they paint the capability answer (a read-only value plus a stated
 * refusal to capture). The story mounts exactly that state and says so, rather than inventing
 * a media picker or a signature service to make the screenshot look complete.
 */
export const READ_ONLY_CAPTURE_FIXTURES: Readonly<Partial<Record<Control, ControlFixture>>> = {
  media_capture: { primitive: 'media_ref' },
  signature_capture: { primitive: 'signature_ref' },
};

/** The option page a story's two host loaders answer, keyed by the source ids they declare. */
export const STORY_OPTION_SOURCES = {
  story_slot: async (): Promise<OptionPage> => SLOT_PAGE,
} as const;

/** The decode of the wire value a contract artifact stores for one control. */
const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const FALSE: ExprNode = { kind: 'literal', domain: 'boolean', value: false };

const MESSAGES: Readonly<Record<string, Readonly<Record<string, CompiledMessage>>>> = {
  'story.control': {
    en: { source: 'Control', nodes: [{ kind: 'content', value: 'Control' }], locale: 'en' },
    ar: { source: 'عنصر', nodes: [{ kind: 'content', value: 'عنصر' }], locale: 'ar' },
  },
  'story.value': {
    en: { source: 'Value', nodes: [{ kind: 'content', value: 'Value' }], locale: 'en' },
    ar: { source: 'القيمة', nodes: [{ kind: 'content', value: 'القيمة' }], locale: 'ar' },
  },
  'story.help': {
    en: { source: 'Help text', nodes: [{ kind: 'content', value: 'Help text' }], locale: 'en' },
    ar: { source: 'نص المساعدة', nodes: [{ kind: 'content', value: 'نص المساعدة' }], locale: 'ar' },
  },
  'story.invalid': {
    en: {
      source: 'Enter a value this form accepts.',
      nodes: [{ kind: 'content', value: 'Enter a value this form accepts.' }],
      locale: 'en',
    },
    ar: {
      source: 'أدخل قيمة يقبلها هذا النموذج.',
      nodes: [{ kind: 'content', value: 'أدخل قيمة يقبلها هذا النموذج.' }],
      locale: 'ar',
    },
  },
  'story.required': {
    en: {
      source: 'This answer is required.',
      nodes: [{ kind: 'content', value: 'This answer is required.' }],
      locale: 'en',
    },
    ar: {
      source: 'هذه الإجابة مطلوبة.',
      nodes: [{ kind: 'content', value: 'هذه الإجابة مطلوبة.' }],
      locale: 'ar',
    },
  },
};

const REQUIRED: CompiledRule = {
  ruleId: 'story_required',
  kind: 'required',
  scope: 'field',
  fieldId: 'f_value',
  evaluateOn: 'client',
  expr: TRUE,
  severity: 'block',
  messageKey: 'story.required',
};

const INVALID: CompiledRule = {
  ruleId: 'story_invalid',
  kind: 'validate',
  scope: 'field',
  fieldId: 'f_value',
  evaluateOn: 'client',
  expr: FALSE,
  severity: 'block',
  messageKey: 'story.invalid',
};

const DISABLED: CompiledRule = {
  ruleId: 'story_disabled',
  kind: 'enabled',
  scope: 'field',
  fieldId: 'f_value',
  evaluateOn: 'client',
  expr: FALSE,
};

/** The schema one fixture control paints. */
export function schemaFor(
  control: Control,
  fixture: ControlFixture,
  options: {
    readonly field?: Partial<CompiledField>;
    readonly rules?: readonly CompiledRule[];
  } = {},
): CompiledSchema {
  const field: CompiledField = {
    fieldId: 'f_value',
    primitive: fixture.primitive,
    control,
    labelKey: 'story.value',
    ...fixture.field,
    ...options.field,
  };
  return {
    schemaId: `story_${control}`,
    schemaVersion: 1,
    exprVersion: 1,
    fields: [field],
    rules: options.rules ?? [REQUIRED],
    layout: [
      {
        kind: 'section',
        titleKey: 'story.control',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_value', colSpan: 1 }],
      },
    ],
    messages: MESSAGES,
    locales: ['en', 'ar'],
    defaultLocale: 'en',
  };
}

/** The rule set a state names, before the story adds the access answer. */
export function rulesFor(state: ControlState): readonly CompiledRule[] {
  switch (state) {
    case 'rest':
      return [];
    case 'invalid':
      return [INVALID];
    case 'required':
      return [REQUIRED];
    case 'read-only':
    case 'masked':
    case 'write_only':
      return [];
    case 'disabled':
      return [DISABLED];
  }
}

/** Every state the control matrix asks a reviewer to see. */
export const CONTROL_STATES = [
  'rest',
  'invalid',
  'required',
  'read-only',
  'disabled',
  'masked',
  'write_only',
] as const;

export type ControlState = (typeof CONTROL_STATES)[number];

/** Every control with a writable fixture, in the closed union's order. */
export function admittedControls(): readonly (readonly [Control, ControlFixture])[] {
  return Object.entries(CONTROL_FIXTURES).flatMap(([control, fixture]) =>
    fixture === undefined ? [] : [[control as Control, fixture] as const],
  );
}
