import { describe, expect, it } from 'vitest';
import { compile, CONTROLS_BY_PRIMITIVE } from '@azx-pbc/axiom-compiler';
import type { CompiledField, CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The field shapes the business-process workflows are expressed in: the control matrix, the
 * widened option domain, `optionSource`, the field hint keys, and the identity rule that
 * follows from an array's domain. A control is a semantic hint, so nothing here implies
 * validation — only which renderer affordance a primitive admits.
 */

const BASE = { schemaId: 's_shapes', schemaVersion: 1, exprVersion: 1 } as const;

function document(fields: readonly Record<string, unknown>[]): Record<string, unknown> {
  return { ...BASE, fields, messages: { 'field.title': { en: 'Title' } }, rules: [] };
}

function diagnosticsOf(fields: readonly Record<string, unknown>[]): readonly string[] {
  const result = compile(JSON.stringify(document(fields)));
  return result.ok ? [] : result.diagnostics.map((entry) => `${entry.code} ${entry.path}`);
}

function compiledSchema(fields: readonly Record<string, unknown>[]): CompiledSchema {
  const result = compile(JSON.stringify(document(fields)));
  if (!result.ok) {
    throw new Error(
      `the fixture document did not compile: ${result.diagnostics.map((entry) => `${entry.code} ${entry.detail}`).join('; ')}`,
    );
  }
  return result.schema;
}

function fieldOf(schema: CompiledSchema, fieldId: string): CompiledField {
  const field = schema.fields.find((candidate) => candidate.fieldId === fieldId);
  if (field === undefined) throw new Error(`the artifact lost ${fieldId}`);
  return field;
}

const OPTIONS = [
  { code: 'A', labelKey: 'field.title' },
  { code: 'B', labelKey: 'field.title' },
];

describe('the control matrix', () => {
  it.each([
    ['string', 'text', true],
    ['string', 'email', true],
    ['string', 'phone', true],
    ['string', 'url', true],
    ['string', 'combobox', true],
    ['string', 'barcode', true],
    ['string', 'switch', false],
    ['string', 'multiselect', false],
    ['boolean', 'switch', true],
    ['boolean', 'select', true],
    ['boolean', 'text', false],
    ['boolean', 'barcode', false],
    ['integer', 'combobox', true],
    ['integer', 'percentage', true],
    ['integer', 'decimal', false],
    ['integer', 'barcode', false],
    ['decimal', 'percentage', true],
    ['decimal', 'integer', false],
    ['money', 'money', true],
    ['money', 'decimal', false],
    ['date', 'date', true],
    ['date', 'datetime', false],
    ['instant', 'datetime', true],
    ['media_ref', 'media_capture', true],
    ['media_ref', 'barcode', false],
    ['signature_ref', 'signature_capture', true],
    ['timeslot', 'timeslot', true],
    ['timeslot', 'date', false],
  ])('a %s field %s a `%s` control', (primitive, control, accepted) => {
    const field: Record<string, unknown> = { fieldId: 'f_one', primitive, control };
    // A money field declares its domain with the primitive, so a case about the control
    // matrix still states a declaration the metaschema admits.
    if (primitive === 'money') {
      Object.assign(field, { currency: 'AUD', scale: 2 });
    }
    // A chooser presents a declared set, so the case states the domain the control needs:
    // which hints a primitive admits is what is under test, not the option domain.
    if (control === 'select' || control === 'radio' || control === 'combobox') {
      field['options'] =
        primitive === 'boolean'
          ? [
              { code: 'true', labelKey: 'field.title' },
              { code: 'false', labelKey: 'field.title' },
            ]
          : primitive === 'integer'
            ? [
                { code: 1, labelKey: 'field.title' },
                { code: 2, labelKey: 'field.title' },
              ]
            : OPTIONS;
    }
    // A signature capture must declare the coverage it binds, so the case declares a target
    // beside it: the control matrix is what is under test, not the coverage list.
    if (primitive === 'signature_ref') {
      field['covers'] = ['f_target'];
    }
    const fields =
      primitive === 'signature_ref'
        ? [field, { fieldId: 'f_target', primitive: 'string', control: 'text' }]
        : [field];
    const diagnostics = diagnosticsOf(fields);
    expect(diagnostics.length === 0).toBe(accepted);
    if (!accepted) expect(diagnostics[0]).toContain('INVALID_CONTROL $.fields[0].control');
  });

  it('gives a scalar array only the list controls and a record array none', () => {
    const scalar = (control: string): Record<string, unknown>[] => [
      {
        fieldId: 'f_list',
        primitive: 'array',
        control,
        items: { primitive: 'string' },
        options: OPTIONS,
      },
    ];
    for (const control of ['multiselect', 'rank', 'tags']) {
      expect(diagnosticsOf(scalar(control))).toEqual([]);
    }
    for (const control of ['text', 'select', 'media_capture']) {
      expect(diagnosticsOf(scalar(control))).toContainEqual(
        expect.stringContaining('INVALID_CONTROL $.fields[0].control'),
      );
    }
    const recordArray = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        control: 'tags',
        rowKey: { mode: 'assigned' },
        fields: [{ fieldId: 'f_row', primitive: 'string', control: 'text' }],
      },
    ];
    expect(diagnosticsOf(recordArray)).toContainEqual(
      expect.stringContaining('INVALID_CONTROL $.fields[0].control'),
    );
  });

  it('requires a control on every scalar', () => {
    expect(diagnosticsOf([{ fieldId: 'f_one', primitive: 'string' }])).toContainEqual(
      expect.stringContaining('INVALID_CONTROL $.fields[0].control'),
    );
    expect(diagnosticsOf([{ fieldId: 'f_one', primitive: 'timeslot' }])).toContainEqual(
      expect.stringContaining('INVALID_CONTROL $.fields[0].control'),
    );
  });

  it('refuses a control on a record, where no hint has a meaning', () => {
    // A record renders its own declaration, so a hint on the container names nothing. The
    // published contract refuses it at the field's own location.
    expect(
      diagnosticsOf([
        {
          fieldId: 'f_rec',
          primitive: 'record',
          control: 'text',
          fields: [{ fieldId: 'f_one', primitive: 'string', control: 'text' }],
        },
      ]),
    ).toContainEqual(expect.stringContaining('SCHEMA_INVALID $.fields[0]'));
  });

  it('names the hints a primitive accepts, so an author can fix the spelling', () => {
    const result = compile(
      JSON.stringify(document([{ fieldId: 'f_one', primitive: 'integer', control: 'switch' }])),
    );
    if (result.ok) throw new Error('an integer accepted a boolean control');
    const diagnostic = result.diagnostics.find((entry) => entry.code === 'INVALID_CONTROL');
    expect(diagnostic?.expected).toBe(CONTROLS_BY_PRIMITIVE.integer.join(' | '));
    expect(diagnostic?.detail).toContain('integer accepts integer, slider, select, radio');
  });

  it.each(['rating', 'likert'])('requires an explicit scale for a %s', (control) => {
    expect(diagnosticsOf([{ fieldId: 'f_one', primitive: 'integer', control }])).toContainEqual(
      expect.stringContaining('INVALID_CONTROL $.fields[0].control'),
    );
    expect(
      diagnosticsOf([
        {
          fieldId: 'f_one',
          primitive: 'integer',
          control,
          options: [
            { code: 1, labelKey: 'field.title' },
            { code: 2, labelKey: 'field.title' },
          ],
        },
      ]),
    ).toEqual([]);
  });
});

describe('the ranking and scale shapes the workflows use', () => {
  const LABELS = (count: number): Record<string, unknown>[] =>
    Array.from({ length: count }, (_unused, index) => ({
      code: index + 1,
      labelKey: 'field.title',
    }));

  it('compiles a freeform ranking whose identity the host assigns', () => {
    const schema = compiledSchema([
      {
        fieldId: 'f_preference',
        primitive: 'array',
        control: 'rank',
        items: { primitive: 'string' },
        rowKey: { mode: 'assigned' },
      },
    ]);
    expect(fieldOf(schema, 'f_preference')).toMatchObject({
      control: 'rank',
      items: { primitive: 'string' },
      rowKey: { mode: 'assigned' },
    });
  });

  it('compiles an option-bounded ranking whose identity is the item value', () => {
    const schema = compiledSchema([
      {
        fieldId: 'f_toppings',
        primitive: 'array',
        control: 'rank',
        items: { primitive: 'string' },
        options: OPTIONS,
      },
    ]);
    expect(fieldOf(schema, 'f_toppings').options).toHaveLength(2);
    expect(fieldOf(schema, 'f_toppings').rowKey).toBeUndefined();
  });

  it.each([
    ['rating', 5],
    ['likert', 4],
    ['likert', 5],
  ])('compiles a %i-point %s scale from its declared domain', (control, count) => {
    const schema = compiledSchema([
      { fieldId: 'f_scale', primitive: 'integer', control, options: LABELS(count) },
    ]);
    expect(fieldOf(schema, 'f_scale').options).toHaveLength(count);
    expect(fieldOf(schema, 'f_scale').control).toBe(control);
  });

  it('leaves a percentage value in the author 0.100 convention', () => {
    // The control neither scales a stored fraction nor range-checks: the value is already the
    // number the author wrote, and validation belongs to a rule.
    const schema = compiledSchema([
      { fieldId: 'f_share', primitive: 'decimal', control: 'percentage' },
    ]);
    expect(fieldOf(schema, 'f_share')).toMatchObject({
      primitive: 'decimal',
      control: 'percentage',
    });
    expect(
      diagnosticsOf([{ fieldId: 'f_share', primitive: 'decimal', control: 'percentage' }]),
    ).toEqual([]);
  });
});

describe('the option domain', () => {
  it('lets a boolean declare its localized true and false codes', () => {
    const schema = compiledSchema([
      {
        fieldId: 'f_agree',
        primitive: 'boolean',
        control: 'switch',
        options: [
          { code: 'true', labelKey: 'field.title' },
          { code: 'false', labelKey: 'field.title' },
        ],
      },
    ]);
    expect(fieldOf(schema, 'f_agree').options?.map((option) => option.code)).toEqual([
      'true',
      'false',
    ]);
  });

  it('refuses a boolean option code that is not `true` or `false`', () => {
    //: a boolean's codes are `true` and `false` with localised labels. A boolean
    // holds `true` or `false`, so a code like `yes` or `1` names a value the field can never
    // hold: a control bound to it writes a value the wire boundary refuses, and a host
    // matching the stored value against the served options finds no match.
    for (const code of ['yes', 'no', 'TRUE', 1, 0] as const) {
      expect(
        diagnosticsOf([
          {
            fieldId: 'f_agree',
            primitive: 'boolean',
            control: 'radio',
            options: [
              { code, labelKey: 'field.title' },
              { code: code === 1 ? 0 : 'false', labelKey: 'field.title' },
            ],
          },
        ]),
      ).toContainEqual(expect.stringContaining('INVALID_CONTROL $.fields[0].options[0].code'));
    }
    expect(
      diagnosticsOf([
        {
          fieldId: 'f_agree',
          primitive: 'boolean',
          control: 'radio',
          options: [
            { code: 'true', labelKey: 'field.title' },
            { code: 'false', labelKey: 'field.title' },
          ],
        },
      ]),
    ).toEqual([]);
  });

  it('refuses options on a primitive whose values are not codes', () => {
    for (const primitive of ['money', 'date', 'media_ref', 'timeslot']) {
      const field: Record<string, unknown> = {
        fieldId: 'f_one',
        primitive,
        control: primitive,
        options: OPTIONS,
      };
      // `money` states its domain with the primitive; the case is about options, not the
      // domain, so the declaration is otherwise admitted.
      if (primitive === 'money') Object.assign(field, { currency: 'AUD', scale: 2 });
      expect(diagnosticsOf([field])).toContainEqual(
        expect.stringContaining('SCHEMA_INVALID $.fields[0]'),
      );
    }
  });

  it.each([
    [{ fieldId: 'f_one', primitive: 'string', control: 'select' }, 1],
    [{ fieldId: 'f_one', primitive: 'integer', control: 'select' }, '1'],
    [
      {
        fieldId: 'f_one',
        primitive: 'array',
        control: 'multiselect',
        items: { primitive: 'string' },
      },
      1,
    ],
    [
      {
        fieldId: 'f_one',
        primitive: 'array',
        control: 'multiselect',
        items: { primitive: 'integer' },
      },
      '1',
    ],
  ])('refuses an option code outside the field value domain', (field, code) => {
    expect(
      diagnosticsOf([{ ...field, options: [{ code, labelKey: 'field.title' }] }]),
    ).toContainEqual(expect.stringContaining('INVALID_CONTROL $.fields[0].options[0].code'));
  });

  it('refuses two authorities for one value domain', () => {
    expect(
      diagnosticsOf([
        {
          fieldId: 'f_one',
          primitive: 'string',
          control: 'select',
          options: OPTIONS,
          optionSource: { kind: 'host', sourceId: 's_cheeses' },
        },
      ]),
    ).toContainEqual(expect.stringContaining('SCHEMA_INVALID $.fields[0]'));
  });
});

describe('optionSource', () => {
  it('compiles a host source with its dependent fields', () => {
    const schema = compiledSchema([
      { fieldId: 'f_start_date', primitive: 'date', control: 'date' },
      { fieldId: 'f_end_date', primitive: 'date', control: 'date' },
      {
        fieldId: 'f_slot',
        primitive: 'timeslot',
        control: 'timeslot',
        optionSource: {
          kind: 'host',
          sourceId: 's_availability',
          dependsOn: ['f_start_date', 'f_end_date'],
        },
      },
    ]);
    expect(fieldOf(schema, 'f_slot').optionSource).toEqual({
      kind: 'host',
      sourceId: 's_availability',
      dependsOn: ['f_start_date', 'f_end_date'],
    });
  });

  it('refuses a host source on a primitive that carries no option identity', () => {
    for (const [primitive, control] of [
      ['media_ref', 'media_capture'],
      ['decimal', 'decimal'],
    ] as const) {
      expect(
        diagnosticsOf([
          { fieldId: 'f_one', primitive, control, optionSource: { kind: 'host', sourceId: 's_x' } },
        ]),
      ).toContainEqual(expect.stringContaining('SCHEMA_INVALID $.fields[0]'));
    }
  });

  it('refuses a dependent field the document does not declare', () => {
    expect(
      diagnosticsOf([
        {
          fieldId: 'f_one',
          primitive: 'string',
          control: 'combobox',
          optionSource: { kind: 'host', sourceId: 's_x', dependsOn: ['f_missing'] },
        },
      ]),
    ).toContainEqual(
      expect.stringContaining('UNKNOWN_IDENTIFIER $.fields[0].optionSource.dependsOn[0]'),
    );
  });

  it('refuses a field source that is not a scalar array of option values', () => {
    expect(
      diagnosticsOf([
        { fieldId: 'f_name', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_rank',
          primitive: 'array',
          control: 'rank',
          items: { primitive: 'string' },
          optionSource: { kind: 'field', fieldId: 'f_name' },
        },
      ]),
    ).toContainEqual(expect.stringContaining('TYPE_MISMATCH $.fields[1].optionSource.fieldId'));
  });

  it('refuses a field source whose items are not option values', () => {
    expect(
      diagnosticsOf([
        {
          fieldId: 'f_dates',
          primitive: 'array',
          control: 'tags',
          items: { primitive: 'date' },
          rowKey: { mode: 'assigned' },
        },
        {
          fieldId: 'f_rank',
          primitive: 'array',
          control: 'rank',
          items: { primitive: 'string' },
          optionSource: { kind: 'field', fieldId: 'f_dates' },
        },
      ]),
    ).toContainEqual(expect.stringContaining('TYPE_MISMATCH $.fields[1].optionSource.fieldId'));
  });

  it('refuses a field source whose item domain differs from the destination', () => {
    expect(
      diagnosticsOf([
        {
          fieldId: 'f_values',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'integer' },
          options: [{ code: 1, labelKey: 'field.title' }],
        },
        {
          fieldId: 'f_rank',
          primitive: 'array',
          control: 'rank',
          items: { primitive: 'string' },
          optionSource: { kind: 'field', fieldId: 'f_values' },
        },
      ]),
    ).toContainEqual(expect.stringContaining('TYPE_MISMATCH $.fields[1].optionSource.fieldId'));
  });

  it('refuses a field source that names itself or a field the document lacks', () => {
    expect(
      diagnosticsOf([
        {
          fieldId: 'f_rank',
          primitive: 'array',
          control: 'rank',
          items: { primitive: 'string' },
          optionSource: { kind: 'field', fieldId: 'f_rank' },
        },
      ]),
    ).toContainEqual(
      expect.stringContaining('UNKNOWN_IDENTIFIER $.fields[0].optionSource.fieldId'),
    );
    expect(
      diagnosticsOf([
        {
          fieldId: 'f_rank',
          primitive: 'array',
          control: 'rank',
          items: { primitive: 'string' },
          optionSource: { kind: 'field', fieldId: 'f_absent' },
        },
      ]),
    ).toContainEqual(
      expect.stringContaining('UNKNOWN_IDENTIFIER $.fields[0].optionSource.fieldId'),
    );
  });
});

describe('a row-scoped option source', () => {
  /** A top-level record array whose rows carry the fields a source is declared on. */
  const rows = (members: readonly Record<string, unknown>[]): Record<string, unknown> => ({
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row_key' },
    fields: [{ fieldId: 'f_row_key', primitive: 'string', control: 'text' }, ...members],
  });

  const levels: Record<string, unknown> = {
    fieldId: 'f_levels',
    primitive: 'array',
    control: 'multiselect',
    items: { primitive: 'integer' },
    options: [
      { code: 1, labelKey: 'field.title' },
      { code: 2, labelKey: 'field.title' },
    ],
  };

  const values: Record<string, unknown> = {
    fieldId: 'f_values',
    primitive: 'array',
    control: 'tags',
    items: { primitive: 'string' },
    options: [{ code: 'a', labelKey: 'field.title' }],
  };

  it('compiles a host source keyed by the row, and a field source reading the row', () => {
    const schema = compiledSchema([
      { fieldId: 'f_top', primitive: 'string', control: 'text' },
      levels,
      rows([
        { fieldId: 'f_date', primitive: 'date', control: 'date' },
        {
          fieldId: 'f_slot',
          primitive: 'string',
          control: 'combobox',
          optionSource: { kind: 'host', sourceId: 's_availability', dependsOn: ['f_date'] },
        },
        {
          fieldId: 'f_rank',
          primitive: 'array',
          control: 'rank',
          items: { primitive: 'integer' },
          optionSource: { kind: 'field', fieldId: 'f_levels' },
        },
        values,
        {
          fieldId: 'f_pick',
          primitive: 'array',
          control: 'rank',
          items: { primitive: 'string' },
          optionSource: { kind: 'field', fieldId: 'f_values' },
        },
        {
          // A top-level field has no row, so a row source may key on it.
          fieldId: 'f_global',
          primitive: 'string',
          control: 'combobox',
          optionSource: { kind: 'host', sourceId: 's_scoped', dependsOn: ['f_top'] },
        },
      ]),
    ]);
    const row = fieldOf(schema, 'f_rows');
    expect(row.fields?.find((member) => member.fieldId === 'f_slot')?.optionSource).toEqual({
      kind: 'host',
      sourceId: 's_availability',
      dependsOn: ['f_date'],
    });
    expect(row.fields?.find((member) => member.fieldId === 'f_pick')?.optionSource).toEqual({
      kind: 'field',
      fieldId: 'f_values',
    });
  });

  it('refuses a source declared on a row inside a nested array', () => {
    const result = compile(
      JSON.stringify(
        document([
          levels,
          {
            fieldId: 'f_outer',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_outer_key' },
            fields: [
              { fieldId: 'f_outer_key', primitive: 'string', control: 'text' },
              {
                fieldId: 'f_inner',
                primitive: 'array',
                rowKey: { mode: 'natural', fieldId: 'f_inner_key' },
                fields: [
                  { fieldId: 'f_inner_key', primitive: 'string', control: 'text' },
                  {
                    fieldId: 'f_inner_slot',
                    primitive: 'string',
                    control: 'combobox',
                    optionSource: { kind: 'host', sourceId: 's_x' },
                  },
                ],
              },
            ],
          },
        ]),
      ),
    );
    if (result.ok) throw new Error('a nested-row option source compiled');
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toMatchObject({
      code: 'INVALID_RULE_SCOPE',
      path: '$.fields[1].fields[1].fields[1].optionSource',
    });
    expect(result.diagnostics[0]?.detail).toContain('not supported in v1');
  });

  it('refuses a field source that reads another array’s row', () => {
    const diagnostics = diagnosticsOf([
      levels,
      rows([
        {
          fieldId: 'f_rank',
          primitive: 'array',
          control: 'rank',
          items: { primitive: 'string' },
          optionSource: { kind: 'field', fieldId: 'f_other_values' },
        },
      ]),
      {
        fieldId: 'f_other',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_other_key' },
        fields: [
          { fieldId: 'f_other_key', primitive: 'string', control: 'text' },
          { ...values, fieldId: 'f_other_values' },
        ],
      },
    ]);
    expect(diagnostics).toEqual(['INVALID_RULE_SCOPE $.fields[1].fields[1].optionSource.fieldId']);
  });

  it('refuses a top-level field source that reads a row member', () => {
    const diagnostics = diagnosticsOf([
      rows([values]),
      {
        fieldId: 'f_rank',
        primitive: 'array',
        control: 'rank',
        items: { primitive: 'string' },
        optionSource: { kind: 'field', fieldId: 'f_values' },
      },
    ]);
    expect(diagnostics).toEqual(['INVALID_RULE_SCOPE $.fields[1].optionSource.fieldId']);
  });

  it('refuses a host source keyed by another array’s row', () => {
    const diagnostics = diagnosticsOf([
      rows([
        {
          fieldId: 'f_slot',
          primitive: 'string',
          control: 'combobox',
          optionSource: { kind: 'host', sourceId: 's_x', dependsOn: ['f_other_date'] },
        },
      ]),
      {
        fieldId: 'f_other',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_other_key' },
        fields: [
          { fieldId: 'f_other_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_other_date', primitive: 'date', control: 'date' },
        ],
      },
    ]);
    expect(diagnostics).toEqual([
      'INVALID_RULE_SCOPE $.fields[0].fields[1].optionSource.dependsOn[0]',
    ]);
  });
});

describe('a field hint key', () => {
  it('travels on the artifact and resolves against the catalogue', () => {
    const schema = compiledSchema([
      {
        fieldId: 'f_one',
        primitive: 'string',
        control: 'text',
        descriptionKey: 'field.title',
        placeholderKey: 'field.title',
      },
    ]);
    expect(fieldOf(schema, 'f_one')).toMatchObject({
      descriptionKey: 'field.title',
      placeholderKey: 'field.title',
    });
  });

  it('refuses a hint key the catalogue does not declare', () => {
    expect(
      diagnosticsOf([
        { fieldId: 'f_one', primitive: 'string', control: 'text', descriptionKey: 'field.absent' },
      ]),
    ).toContainEqual(expect.stringContaining('UNRESOLVED_MESSAGE_KEY $.fields[0].descriptionKey'));
  });
});

describe('the money domain', () => {
  // `MODEL-2.1.15`: the declaration is the parse, validation and upcast authority for the
  // field, so it is stated on the declaration that holds the amounts and on no other. A stray
  // pair would reach the artifact, be hashed into its behaviour and describe a domain the
  // primitive does not have.
  it('requires both members on a `money` field and on a `money` item', () => {
    expect(
      diagnosticsOf([
        { fieldId: 'f_fee', primitive: 'money', control: 'money', currency: 'AUD', scale: 2 },
      ]),
    ).toEqual([]);
    expect(
      diagnosticsOf([
        {
          fieldId: 'f_amounts',
          primitive: 'array',
          control: 'tags',
          items: { primitive: 'money', currency: 'AUD', scale: 2 },
          rowKey: { mode: 'assigned' },
        },
      ]),
    ).toEqual([]);
    expect(
      diagnosticsOf([{ fieldId: 'f_fee', primitive: 'money', control: 'money', currency: 'AUD' }]),
    ).toEqual(['SCHEMA_INVALID $.fields[0]']);
    expect(
      diagnosticsOf([
        {
          fieldId: 'f_amounts',
          primitive: 'array',
          control: 'tags',
          items: { primitive: 'money', currency: 'AUD' },
          rowKey: { mode: 'assigned' },
        },
      ]),
    ).toEqual(['SCHEMA_INVALID $.fields[0].items']);
  });

  it('refuses a money domain on a field whose primitive is not `money`', () => {
    expect(
      diagnosticsOf([
        { fieldId: 'f_name', primitive: 'string', control: 'text', currency: 'AUD', scale: 2 },
      ]),
    ).toEqual(['SCHEMA_INVALID $.fields[0].currency', 'SCHEMA_INVALID $.fields[0].scale']);
  });

  it('refuses a money domain on an item whose primitive is not `money`', () => {
    expect(
      diagnosticsOf([
        {
          fieldId: 'f_tags',
          primitive: 'array',
          control: 'tags',
          items: { primitive: 'string', currency: 'AUD', scale: 2 },
          rowKey: { mode: 'assigned' },
        },
      ]),
    ).toEqual([
      'SCHEMA_INVALID $.fields[0].items.currency',
      'SCHEMA_INVALID $.fields[0].items.scale',
    ]);
  });
});
