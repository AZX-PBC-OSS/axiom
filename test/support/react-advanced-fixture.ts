import type {
  AccessEntry,
  CompiledField,
  CompiledMessage,
  CompiledSchema,
  ExprNode,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * Shared fixture for root React render-contract tests (`test/detect/react.test.tsx`).
 *
 * Covers the wide surface the React bindings evaluate: a money field with declared currency,
 * phone and date buffers, host-loaded selects, a twenty-row natural-key array, two gates, a
 * collapsed section with required fields, and a three-step wizard whose middle step is hidden.
 * Lives under `test/support/` so root tests never reach into `packages/react/src/`.
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const text = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });
const decimal = (value: string): ExprNode => ({ kind: 'literal', domain: 'decimal', value });
const compare = (op: '>=' | '!=' | '==', left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op,
  args: [left, right],
});

/** One message with no arguments. */
function plain(source: string): CompiledMessage {
  return { source, nodes: [{ kind: 'content', value: source }], locale: 'en' };
}

/** One message that interpolates a single argument. */
function argument(name: string): CompiledMessage {
  return {
    source: `{${name}}`,
    nodes: [{ kind: 'argument', name }],
    locale: 'en',
  };
}

/** A count message whose two branches are `# line` and `# lines`. */
const LINES: CompiledMessage = {
  source: '{count, plural, one{# line} other{# lines}}',
  locale: 'en',
  nodes: [
    {
      kind: 'plural',
      name: 'count',
      offset: 0,
      cases: {
        one: [{ kind: 'pound' }, { kind: 'content', value: ' line' }],
        other: [{ kind: 'pound' }, { kind: 'content', value: ' lines' }],
      },
    },
  ],
};

const ROW_COUNT = 20;

/** Twenty addressable rows, each keyed `r0`..`r19` and carrying an editable value. */
export function advancedRows(count: number = ROW_COUNT): readonly WireValue[] {
  return Array.from({ length: count }, (_, index) => ({
    f_row_id: `r${String(index)}`,
    f_row_kind: 'a',
    f_row_choice: 'a',
    f_row_value: `value-${String(index)}`,
  }));
}

const MONEY: WireValue = { minor: '120000', currency: 'USD', scale: 2 };

/** One bookable slot, the value a `timeslot` option offers. */
const SLOT: WireValue = {
  slotId: 'slot-1',
  localDate: '2026-03-01',
  start: '2026-03-01T09:00:00.000Z',
  end: '2026-03-01T09:30:00.000Z',
};

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_line', primitive: 'decimal', control: 'decimal' },
  { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
  {
    fieldId: 'f_price',
    primitive: 'money',
    control: 'money',
    currency: 'USD',
    scale: 2,
  },
  { fieldId: 'f_phone', primitive: 'string', control: 'phone' },
  { fieldId: 'f_date', primitive: 'string', control: 'date' },
  {
    fieldId: 'f_kind',
    primitive: 'string',
    control: 'select',
    options: [
      { code: 'a', labelKey: 'option.a' },
      { code: 'b', labelKey: 'option.b' },
    ],
  },
  {
    fieldId: 'f_choice',
    primitive: 'string',
    control: 'select',
    optionSource: { kind: 'host', sourceId: 's_choice', dependsOn: ['f_kind'] },
  },
  { fieldId: 'f_other', primitive: 'string', control: 'text' },
  { fieldId: 'f_tags', primitive: 'array', items: { primitive: 'string' } },
  { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
  {
    fieldId: 'f_slot',
    primitive: 'timeslot',
    control: 'timeslot',
    optionSource: { kind: 'host', sourceId: 's_slots' },
  },
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row_id' },
    fields: [
      { fieldId: 'f_row_id', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_row_kind',
        primitive: 'string',
        control: 'select',
        options: [
          { code: 'a', labelKey: 'option.a' },
          { code: 'b', labelKey: 'option.b' },
        ],
      },
      {
        fieldId: 'f_row_choice',
        primitive: 'string',
        control: 'select',
        optionSource: { kind: 'host', sourceId: 's_row_choice', dependsOn: ['f_row_kind'] },
      },
      { fieldId: 'f_row_value', primitive: 'string', control: 'text' },
    ],
  },
];

export const ADVANCED_SCHEMA: CompiledSchema = {
  schemaId: 'react_advanced_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
  primaryGateId: 'g_line',
  messages: {
    'title.main': { en: plain('Main') },
    'title.collapsed': { en: plain('Contact') },
    'title.summary': { en: plain('Summary') },
    'step.one': { en: plain('One') },
    'step.two': { en: plain('Two') },
    'step.three': { en: plain('Three') },
    'readout.lines': { en: plain('Lines') },
    'readout.money': { en: plain('Price') },
    'option.a': { en: plain('Option A') },
    'option.b': { en: plain('Option B') },
    'gate.line': { en: plain('The line must reach ten.') },
    'gate.other': { en: plain('The other gate.') },
    'validate.line': { en: plain('The line must be positive.') },
    'msg.money': { en: argument('amount') },
    'msg.date': { en: argument('when') },
    'msg.pct': { en: argument('pct') },
    'msg.instant': { en: argument('at') },
    'msg.timeslot': { en: argument('slot') },
    'msg.mixed': { en: plain('No arguments here.') },
    'msg.lines': { en: LINES },
  },
  rules: [
    {
      ruleId: 'r_line_minimum',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_line',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.line',
      expr: compare('>=', path('f_line'), decimal('1')),
    },
    {
      ruleId: 'r_phone_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_phone',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
    {
      ruleId: 'r_date_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_date',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
    {
      ruleId: 'g_line',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: true },
      gate: {
        hard: true,
        items: [
          {
            itemId: 'i_line',
            expr: compare('>=', path('f_line'), decimal('10')),
            messageKey: 'gate.line',
          },
        ],
      },
    },
    {
      ruleId: 'g_other',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: true },
      gate: {
        hard: false,
        items: [
          {
            itemId: 'i_other',
            expr: compare('!=', path('f_other'), text('')),
            messageKey: 'gate.other',
          },
        ],
      },
    },
  ],
  layout: [
    {
      kind: 'section',
      sectionId: 'sec_main',
      titleKey: 'title.main',
      columns: 2,
      children: [
        { kind: 'field', fieldId: 'f_line', colSpan: 1 },
        { kind: 'field', fieldId: 'f_price', colSpan: 1 },
        { kind: 'field', fieldId: 'f_other', colSpan: 2 },
      ],
    },
    {
      kind: 'section',
      sectionId: 'sec_collapsed',
      titleKey: 'title.collapsed',
      columns: 1,
      collapsible: true,
      defaultExpanded: false,
      children: [
        { kind: 'field', fieldId: 'f_phone', colSpan: 1 },
        { kind: 'field', fieldId: 'f_date', colSpan: 1 },
      ],
    },
    {
      kind: 'summary_card',
      titleKey: 'title.summary',
      readouts: [{ labelKey: 'readout.lines', value: path('f_line') }],
    },
    {
      kind: 'wizard',
      children: [
        {
          kind: 'step',
          stepId: 'w_one',
          titleKey: 'step.one',
          columns: 1,
          children: [{ kind: 'heading', titleKey: 'step.one' }],
        },
        {
          kind: 'step',
          stepId: 'w_two',
          titleKey: 'step.two',
          columns: 1,
          visibleWhen: { kind: 'literal', domain: 'boolean', value: false },
          children: [{ kind: 'heading', titleKey: 'step.two' }],
        },
        {
          kind: 'step',
          stepId: 'w_three',
          titleKey: 'step.three',
          columns: 1,
          children: [{ kind: 'heading', titleKey: 'step.three' }],
        },
      ],
    },
  ],
};

/** The starting record: a line below its two gates, and two empty required fields. */
export const ADVANCED_VALUES: Readonly<Record<string, WireValue>> = {
  f_line: '4',
  f_count: 3,
  f_price: MONEY,
  f_amount: '12.5',
  f_slot: SLOT,
  f_kind: 'a',
  f_choice: 'a',
  f_other: 'note',
  f_tags: ['one', 'two'],
  f_rows: [...advancedRows()],
};

/** The access a host grants this fixture: every scalar, array container, and row member editable. */
export const ADVANCED_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_line', access: 'read_write' },
  { fieldId: 'f_count', access: 'read_write' },
  { fieldId: 'f_price', access: 'read_write' },
  { fieldId: 'f_phone', access: 'read_write' },
  { fieldId: 'f_date', access: 'read_write' },
  { fieldId: 'f_kind', access: 'read_write' },
  { fieldId: 'f_choice', access: 'read_write' },
  { fieldId: 'f_other', access: 'read_write' },
  { fieldId: 'f_tags', access: 'read_write' },
  { fieldId: 'f_amount', access: 'read_write' },
  { fieldId: 'f_slot', access: 'read_write' },
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_id', access: 'read_write' },
  { fieldId: 'f_row_kind', access: 'read_write' },
  { fieldId: 'f_row_choice', access: 'read_write' },
  { fieldId: 'f_row_value', access: 'read_write' },
];
