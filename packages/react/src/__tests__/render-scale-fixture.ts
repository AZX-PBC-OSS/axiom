import type {
  AccessEntry,
  CompiledRule,
  CompiledSchema,
  WireValue,
  WireRecord,
} from '@azx-pbc/axiom-runtime';

/**
 * The artifact the render-budget suite evaluates: five hundred scalar controls, two arrays of
 * twenty rows, a computed scalar, a scalar a rule reads, a gate and a piece of hideable chrome.
 *
 * It exists to be large enough that a whole-tree re-render is unmistakable in a count, and
 * shaped so each interaction has a stated minimum: a scalar nothing reads, a scalar a compute
 * rule and a validate rule read, a row member that one item rule reads, a gate item, and a
 * `sop_block` whose `visibleWhen` hides it. The shape is the measurement, so it is generated
 * here rather than copied from another fixture.
 */

/** How many scalar controls the form holds. */
export const SCALAR_COUNT = 500;

/** How many rows each array starts with. */
export const ROWS_PER_ARRAY = 20;

const DECLARED: readonly CompiledRule[] = [
  {
    // The scalar a keystroke must move: nothing but `f_499` reads `f_000`.
    ruleId: 'r_computed',
    kind: 'compute',
    scope: 'field',
    fieldId: 'f_499',
    evaluateOn: 'client',
    expr: { kind: 'path', path: 'f_000' },
  },
  {
    // A rule *about* `f_010` that reads `f_000`: the control re-renders when the two agree.
    ruleId: 'r_f010_differs',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_010',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.f010_differs',
    expr: {
      kind: 'compare',
      op: '!=',
      args: [
        { kind: 'path', path: 'f_010' },
        { kind: 'path', path: 'f_000' },
      ],
    },
  },
  {
    // A rule that reads `f_001` but whose outcome it cannot move, so it must re-render nothing.
    ruleId: 'r_f012_visible',
    kind: 'visible',
    scope: 'field',
    fieldId: 'f_012',
    evaluateOn: 'client',
    expr: {
      kind: 'compare',
      op: '>=',
      args: [
        { kind: 'path', path: 'f_001' },
        { kind: 'literal', domain: 'string', value: '' },
      ],
    },
  },
  {
    ruleId: 'r_ra_value',
    kind: 'validate',
    scope: 'item',
    fieldId: 'rows_a',
    targetFieldId: 'f_ra_value',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.ra_value',
    expr: {
      kind: 'compare',
      op: '!=',
      args: [
        { kind: 'path', path: '$it.f_ra_value' },
        { kind: 'literal', domain: 'string', value: 'bad' },
      ],
    },
  },
  {
    ruleId: 'r_rb_value',
    kind: 'validate',
    scope: 'item',
    fieldId: 'rows_b',
    targetFieldId: 'f_rb_value',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.rb_value',
    expr: {
      kind: 'compare',
      op: '!=',
      args: [
        { kind: 'path', path: '$it.f_rb_value' },
        { kind: 'literal', domain: 'string', value: 'bad' },
      ],
    },
  },
  {
    // A second gate no scalar in this fixture moves, so opening the first must leave it alone.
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
          expr: {
            kind: 'compare',
            op: '==',
            args: [
              { kind: 'path', path: 'f_098' },
              { kind: 'literal', domain: 'string', value: 'never-in-this-fixture' },
            ],
          },
          messageKey: 'gate.other',
        },
      ],
    },
  },
  {
    // The gate opens when `f_049` is exactly `open`; moving any other scalar leaves it alone.
    ruleId: 'g_open',
    kind: 'gate',
    scope: 'record',
    evaluateOn: 'client',
    expr: { kind: 'literal', domain: 'boolean', value: true },
    gate: {
      hard: true,
      items: [
        {
          itemId: 'i_open',
          expr: {
            kind: 'compare',
            op: '==',
            args: [
              { kind: 'path', path: 'f_049' },
              { kind: 'literal', domain: 'string', value: 'open' },
            ],
          },
          messageKey: 'gate.open',
        },
      ],
    },
  },
];

function scalarId(index: number): string {
  return `f_${String(index).padStart(3, '0')}`;
}

const SCALARS = Array.from(
  { length: SCALAR_COUNT },
  (_, index) =>
    ({
      fieldId: scalarId(index),
      primitive: 'string',
      control: 'text',
    }) as const,
);

export const SCALE_SCHEMA: CompiledSchema = {
  schemaId: 'react_render_scale_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  primaryGateId: 'g_open',
  fields: [
    ...SCALARS,
    {
      fieldId: 'rows_a',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_ra_key' },
      fields: [
        { fieldId: 'f_ra_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_ra_value', primitive: 'string', control: 'text' },
      ],
    },
    {
      fieldId: 'rows_b',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_rb_key' },
      fields: [
        { fieldId: 'f_rb_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_rb_value', primitive: 'string', control: 'text' },
      ],
    },
  ],
  rules: DECLARED,
  messages: {
    'layout.fields': {
      en: { source: 'Fields', nodes: [{ kind: 'content', value: 'Fields' }], locale: 'en' },
    },
    'layout.summary': {
      en: { source: 'Summary', nodes: [{ kind: 'content', value: 'Summary' }], locale: 'en' },
    },
    'layout.optional': {
      en: { source: 'Optional', nodes: [{ kind: 'content', value: 'Optional' }], locale: 'en' },
    },
    'layout.fixed': {
      en: { source: 'Fixed', nodes: [{ kind: 'content', value: 'Fixed' }], locale: 'en' },
    },
    'layout.fixed.text': {
      en: {
        source: 'Fixed chrome',
        nodes: [{ kind: 'content', value: 'Fixed chrome' }],
        locale: 'en',
      },
    },
    'layout.optional.text': {
      en: {
        source: 'Optional chrome',
        nodes: [{ kind: 'content', value: 'Optional chrome' }],
        locale: 'en',
      },
    },
  },
  layout: [
    {
      kind: 'section',
      sectionId: 'sec_summary',
      titleKey: 'layout.summary',
      columns: 1,
      children: [
        { kind: 'field', fieldId: 'f_001', colSpan: 1 },
        { kind: 'field', fieldId: 'f_002', colSpan: 1 },
        { kind: 'field', fieldId: 'f_003', colSpan: 1 },
      ],
    },
    {
      // Chrome that never moves: a layout publish must not replace its slice.
      kind: 'sop_block',
      sectionId: 'sec_fixed',
      titleKey: 'layout.fixed',
      textKey: 'layout.fixed.text',
    },
    {
      // Hideable chrome keeps its own predicate, independent of the sections around it.
      kind: 'sop_block',
      sectionId: 'sec_optional',
      titleKey: 'layout.optional',
      textKey: 'layout.optional.text',
      visibleWhen: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'f_003' },
          { kind: 'literal', domain: 'string', value: 'show' },
        ],
      },
    },
    {
      // Every other scalar, the shape a host that renders the form from its layout walks. A
      // value write must not replace this array, or the whole tree below `useLayout` renders.
      kind: 'section',
      sectionId: 'sec_fields',
      titleKey: 'layout.fields',
      columns: 4,
      children: SCALARS.filter((field) => !['f_001', 'f_002', 'f_003'].includes(field.fieldId)).map(
        (field) => ({ kind: 'field' as const, fieldId: field.fieldId, colSpan: 1 as const }),
      ),
    },
  ],
};

/** Every scalar, both containers and both members: the fail-closed default is not wanted here. */
export const SCALE_ACCESS: readonly AccessEntry[] = [
  ...SCALARS.map((field) => ({ fieldId: field.fieldId, access: 'read_write' as const })),
  { fieldId: 'rows_a', access: 'read_write' },
  { fieldId: 'f_ra_key', access: 'read_write' },
  { fieldId: 'f_ra_value', access: 'read_write' },
  { fieldId: 'rows_b', access: 'read_write' },
  { fieldId: 'f_rb_key', access: 'read_write' },
  { fieldId: 'f_rb_value', access: 'read_write' },
];

/** One array's rows, each key prefixed so the two arrays cannot share a row key. */
export function rowsOf(prefix: string): readonly WireRecord[] {
  const keyField = `f_${prefix}_key`;
  const valueField = `f_${prefix}_value`;
  return Array.from({ length: ROWS_PER_ARRAY }, (_, index) => ({
    [keyField]: `${prefix}${String(index)}`,
    [valueField]: `value-${String(index)}`,
  }));
}

export const SCALE_VALUES: Readonly<Record<string, WireValue>> = {
  ...Object.fromEntries(SCALARS.map((field) => [field.fieldId, ''])),
  f_010: 'x',
  f_012: 'visible-always',
  rows_a: [...rowsOf('ra')],
  rows_b: [...rowsOf('rb')],
};
