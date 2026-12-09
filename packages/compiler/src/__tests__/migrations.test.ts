import { describe, expect, it } from 'vitest';
import {
  compile,
  compileDataset,
  mergeRevisionMigrations,
  revisionRequirements,
} from '@azx-pbc/axiom-compiler';
import { isWireValue } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, LookupTableDocument, Upcaster } from '@azx-pbc/axiom-runtime';

/**
 * What one revision asks of the values recorded under the one it replaces.
 *
 * The contract is `spec/semantics/evolution-v1.md`: a change that can reach a recorded value names
 * the requirement that carries it, and a change that cannot is silent. Each case states one kind of
 * change and the requirement it earns, so a classification cannot drift into a neighbour's.
 */

/** Two fields and a message catalogue, the baseline every case edits. */
function baseDocument(): Record<string, unknown> {
  return {
    schemaId: 'migration_form',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    ],
    messages: {},
  };
}

function schemaOf(document: Record<string, unknown>): CompiledSchema {
  const compiled = compile(JSON.stringify(document));
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  return compiled.schema;
}

/** A copy of the baseline with one edit applied, so a case states only its own change. */
function edited(edit: (document: Record<string, unknown>) => void): CompiledSchema {
  const document = structuredClone(baseDocument());
  edit(document);
  return schemaOf(document);
}

/** The one field a case reaches for, refusing loudly when the fixture lost it. */
function fieldOf(document: Record<string, unknown>, index: number): Record<string, unknown> {
  const fields = document['fields'];
  if (!Array.isArray(fields) || fields[index] === null || typeof fields[index] !== 'object') {
    throw new Error('the fixture lost its field');
  }
  return fields[index] as Record<string, unknown>;
}

describe('a revision that reaches no recorded value', () => {
  it('states no requirement for the same revision', () => {
    expect(revisionRequirements(schemaOf(baseDocument()), schemaOf(baseDocument()))).toEqual({
      removedFields: [],
      rowsUnpaired: [],
      migrations: [],
    });
  });

  it('states no requirement for an option code added to a closed list', () => {
    const before = edited((document) => {
      fieldOf(document, 0)['control'] = 'radio';
      fieldOf(document, 0)['options'] = [{ code: 'a', labelKey: 'option.a' }];
      document['messages'] = { 'option.a': { en: 'A' } };
    });
    const after = edited((document) => {
      fieldOf(document, 0)['control'] = 'radio';
      fieldOf(document, 0)['options'] = [
        { code: 'a', labelKey: 'option.a' },
        { code: 'b', labelKey: 'option.b' },
      ];
      document['messages'] = { 'option.a': { en: 'A' }, 'option.b': { en: 'B' } };
    });
    expect(revisionRequirements(before, after).migrations).toEqual([]);
  });

  it.each([
    [
      'a label',
      (document: Record<string, unknown>) => {
        fieldOf(document, 0)['labelKey'] = 'field.note';
        document['messages'] = { 'field.note': { en: 'Note' } };
      },
    ],
    [
      'a context root the revision adds',
      (document: Record<string, unknown>) => {
        document['context'] = { roots: [{ path: 'region', primitive: 'string' }] };
      },
    ],
  ] as const)('states no requirement for %s', (_name, edit) => {
    const before = schemaOf(baseDocument());
    const document = structuredClone(baseDocument());
    edit(document);
    expect(revisionRequirements(before, schemaOf(document)).migrations).toEqual([]);
  });
});

describe('a value domain change', () => {
  it('requires an upcaster for a primitive change', () => {
    const after = edited((document) => {
      fieldOf(document, 1)['primitive'] = 'integer';
      fieldOf(document, 1)['control'] = 'integer';
    });
    expect(revisionRequirements(schemaOf(baseDocument()), after).migrations).toEqual([
      { kind: 'requires-upcaster', subjects: ['f_amount'] },
    ]);
  });

  it('requires an upcaster for a money currency and for a money scale', () => {
    const money = (currency: string, scale: number): CompiledSchema =>
      schemaOf({
        ...baseDocument(),
        fields: [{ fieldId: 'f_fee', primitive: 'money', control: 'money', currency, scale }],
      });
    for (const after of [money('NZD', 2), money('AUD', 0)]) {
      expect(revisionRequirements(money('AUD', 2), after).migrations).toEqual([
        { kind: 'requires-upcaster', subjects: ['f_fee'] },
      ]);
    }
  });

  it('requires an upcaster for the money domain of an array item', () => {
    const array = (currency: string): CompiledSchema =>
      schemaOf({
        ...baseDocument(),
        fields: [
          {
            fieldId: 'f_fees',
            primitive: 'array',
            control: 'tags',
            rowKey: { mode: 'assigned' },
            items: { primitive: 'money', currency, scale: 2 },
          },
        ],
      });
    expect(revisionRequirements(array('AUD'), array('NZD')).migrations).toEqual([
      { kind: 'requires-upcaster', subjects: ['f_fees'] },
    ]);
  });

  it('names a nested member by its fieldId', () => {
    const nested = (primitive: 'string' | 'integer'): CompiledSchema =>
      schemaOf({
        ...baseDocument(),
        fields: [
          {
            fieldId: 'f_party',
            primitive: 'record',
            fields: [
              {
                fieldId: 'f_code',
                primitive,
                control: primitive === 'string' ? 'text' : 'integer',
              },
            ],
          },
        ],
      });
    expect(revisionRequirements(nested('string'), nested('integer'))).toEqual({
      removedFields: [],
      rowsUnpaired: [],
      migrations: [{ kind: 'requires-upcaster', subjects: ['f_code'] }],
    });
  });
});

describe('an option domain change', () => {
  const status = (codes: readonly string[]): CompiledSchema =>
    schemaOf({
      ...baseDocument(),
      fields: [
        {
          fieldId: 'f_status',
          primitive: 'string',
          control: 'radio',
          options: codes.map((code) => ({ code, labelKey: `option.status.${code}` })),
        },
      ],
      messages: {
        'option.status.draft': { en: 'Draft' },
        'option.status.final': { en: 'Final' },
      },
    });

  it('requires a mapping when a published code is gone', () => {
    expect(revisionRequirements(status(['draft', 'final']), status(['final'])).migrations).toEqual([
      { kind: 'requires-mapping', subjects: ['f_status'] },
    ]);
  });

  it('requires a mapping when an open text domain becomes a closed list', () => {
    // The old declaration admits arbitrary text, so a recorded value need not occur in the new
    // list. This is distinct from adding a code to a list that was already closed.
    const before = schemaOf(baseDocument());
    const after = edited((document) => {
      fieldOf(document, 0)['control'] = 'radio';
      fieldOf(document, 0)['options'] = [{ code: 'final', labelKey: 'option.status.final' }];
      document['messages'] = { 'option.status.final': { en: 'Final' } };
    });
    expect(revisionRequirements(before, after).migrations).toEqual([
      { kind: 'requires-mapping', subjects: ['f_note'] },
    ]);
  });

  it('requires a mapping when an open host domain becomes a closed list', () => {
    // The old artifact does not enumerate the host's values, so none of them can be assumed to
    // occur in the new closed domain. This is the reverse of moving from a list to a host source.
    const sourced = schemaOf({
      ...baseDocument(),
      fields: [
        {
          fieldId: 'f_status',
          primitive: 'string',
          control: 'radio',
          optionSource: { kind: 'host', sourceId: 'statuses' },
        },
      ],
    });
    expect(revisionRequirements(sourced, status(['draft', 'final'])).migrations).toEqual([
      { kind: 'requires-mapping', subjects: ['f_status'] },
    ]);
  });

  it('states no requirement when boolean options merely become implicit', () => {
    // A boolean admits true/false whether its control spells the two options or is a switch.
    const flag = (withOptions: boolean): CompiledSchema =>
      schemaOf({
        ...baseDocument(),
        fields: [
          {
            fieldId: 'f_flag',
            primitive: 'boolean',
            control: withOptions ? 'radio' : 'switch',
            ...(withOptions
              ? {
                  options: [
                    { code: 'true', labelKey: 'option.flag.true' },
                    { code: 'false', labelKey: 'option.flag.false' },
                  ],
                }
              : {}),
          },
        ],
        messages: {
          'option.flag.true': { en: 'True' },
          'option.flag.false': { en: 'False' },
        },
      });
    expect(revisionRequirements(flag(true), flag(false)).migrations).toEqual([]);
    expect(revisionRequirements(flag(false), flag(true)).migrations).toEqual([]);
  });

  it('requires a mapping when the declaration states no code domain at all', () => {
    // A field that moves to a host-supplied domain no longer states which codes are legal, so every
    // recorded code is one the revision has to account for.
    const sourced = schemaOf({
      ...baseDocument(),
      fields: [
        {
          fieldId: 'f_status',
          primitive: 'string',
          control: 'radio',
          optionSource: { kind: 'host', sourceId: 'statuses' },
        },
      ],
      messages: { 'option.status.draft': { en: 'Draft' }, 'option.status.final': { en: 'Final' } },
    });
    expect(revisionRequirements(status(['draft', 'final']), sourced).migrations).toEqual([
      { kind: 'requires-mapping', subjects: ['f_status'] },
    ]);
  });
});

describe('a row identity change', () => {
  const lines = (rowKey: Record<string, unknown>): CompiledSchema =>
    schemaOf({
      ...baseDocument(),
      fields: [
        {
          fieldId: 'f_lines',
          primitive: 'array',
          rowKey,
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_other', primitive: 'string', control: 'text' },
          ],
        },
      ],
    });

  it.each([
    ['the mode', { mode: 'natural', fieldId: 'f_key' }, { mode: 'assigned' }],
    [
      'the member a natural key names',
      { mode: 'natural', fieldId: 'f_key' },
      { mode: 'natural', fieldId: 'f_other' },
    ],
  ] as const)('requires identity review when the row key changes %s', (_name, before, after) => {
    expect(revisionRequirements(lines(before), lines(after)).migrations).toEqual([
      { kind: 'requires-identity-review', subjects: ['f_lines'] },
    ]);
  });
});

describe('a context root change', () => {
  const context = (roots: readonly Record<string, unknown>[]): CompiledSchema =>
    schemaOf({ ...baseDocument(), context: { roots } });

  it('requires host mapping when a published root is re-typed', () => {
    expect(
      revisionRequirements(
        context([{ path: 'region', primitive: 'string' }]),
        context([{ path: 'region', primitive: 'integer' }]),
      ).migrations,
    ).toEqual([{ kind: 'requires-host-mapping', subjects: ['region'] }]);
  });

  it('requires host mapping when a published root is renamed', () => {
    // A rename leaves the old path with no declaration, and the archived values under it have
    // nowhere to be read from.
    expect(
      revisionRequirements(
        context([{ path: 'region', primitive: 'string' }]),
        context([{ path: 'territory', primitive: 'string' }]),
      ).migrations,
    ).toEqual([{ kind: 'requires-host-mapping', subjects: ['region'] }]);
  });
});

describe('a measurement basis change', () => {
  /** A table document at `tableVersion`, so the artifact pins a table a rule really reads. */
  function tableOf(tableId: string, tableVersion: number): LookupTableDocument {
    return { tableId, tableVersion, binding: 'behavior', kind: 'set', values: ['AU'] };
  }

  /**
   * A revision whose `f_region` rule reads `t_regions`, plus `t_rates` when `withRates` is set.
   *
   * The pin lives in the compiled artifact because a rule names the table, so the fixture compiles
   * the document rather than writing the artifact's `datasets` member by hand.
   */
  function artifactOf(
    schemaVersion: number,
    tableVersion: number,
    withRates: boolean,
  ): CompiledSchema {
    const tables = [tableOf('t_regions', tableVersion)];
    if (withRates) tables.push(tableOf('t_rates', 1));
    const declarations = tables.map((table) => {
      const compiled = compileDataset({ format: 'json', text: JSON.stringify(table) });
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
      return compiled.dataset.declaration;
    });
    const rule = (tableId: string): Record<string, unknown> => ({
      ruleId: `r_${tableId}`,
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_region',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.region',
      expr: `in_set(${tableId}, f_region)`,
    });
    const compiled = compile(
      JSON.stringify({
        ...baseDocument(),
        schemaVersion,
        fields: [{ fieldId: 'f_region', primitive: 'string', control: 'text' }],
        datasets: tables.map((table) => ({
          tableId: table.tableId,
          tableVersion: table.tableVersion,
        })),
        messages: { 'validate.region': { en: 'Choose a served region.' } },
        rules: tables.map((table) => rule(table.tableId)),
      }),
      { datasets: declarations },
    );
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    return compiled.schema;
  }

  it('requires measure review when a pinned table moves version', () => {
    expect(
      revisionRequirements(artifactOf(1, 1, false), artifactOf(2, 2, false)).migrations,
    ).toEqual([{ kind: 'requires-measure-review', subjects: ['t_regions'] }]);
  });

  it('requires measure review when the pinned set gains or loses a table', () => {
    // A new table is a new measurement basis even though nothing about an existing value moved.
    expect(
      revisionRequirements(artifactOf(1, 1, false), artifactOf(2, 1, true)).migrations,
    ).toEqual([{ kind: 'requires-measure-review', subjects: ['t_rates'] }]);
    expect(
      revisionRequirements(artifactOf(1, 1, true), artifactOf(2, 1, false)).migrations,
    ).toEqual([{ kind: 'requires-measure-review', subjects: ['t_rates'] }]);
  });
});

describe('a declaration the revision drops', () => {
  it('is reported as removed rather than as a requirement', () => {
    const after = edited((document) => {
      document['fields'] = [fieldOf(document, 1)];
    });
    expect(revisionRequirements(schemaOf(baseDocument()), after)).toEqual({
      removedFields: ['f_note'],
      rowsUnpaired: [],
      migrations: [],
    });
  });
});

describe('a declaration that changes its array scope', () => {
  /** The baseline's `f_note` under an array at the record root, or nowhere. */
  const scoped = (placement: 'root' | 'array' | 'record'): CompiledSchema =>
    schemaOf({
      ...baseDocument(),
      fields:
        placement === 'root'
          ? [
              { fieldId: 'f_note', primitive: 'string', control: 'text' },
              { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
            ]
          : [
              { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
              placement === 'array'
                ? {
                    fieldId: 'f_rows',
                    primitive: 'array',
                    rowKey: { mode: 'assigned' },
                    fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
                  }
                : {
                    fieldId: 'f_record',
                    primitive: 'record',
                    fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
                  },
            ],
    });

  it('reports a row scope that cannot be paired, and no requirement', () => {
    // `EVOL-2.1.6`: a row is never an upcaster key, so no transform states where the value goes.
    expect(revisionRequirements(scoped('root'), scoped('array'))).toEqual({
      removedFields: [],
      rowsUnpaired: ['f_note'],
      migrations: [],
    });
  });

  it('pairs a move between record containers, which carries the value by `fieldId`', () => {
    expect(revisionRequirements(scoped('root'), scoped('record'))).toEqual({
      removedFields: [],
      rowsUnpaired: [],
      migrations: [],
    });
  });
});

describe('several requirements at once', () => {
  it('reports one entry per kind, in the contract order, with sorted subjects', () => {
    const after = schemaOf({
      schemaId: 'migration_form',
      schemaVersion: 2,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_note', primitive: 'integer', control: 'integer' },
        {
          fieldId: 'f_status',
          primitive: 'string',
          control: 'radio',
          options: [{ code: 'final', labelKey: 'option.status.final' }],
        },
      ],
      context: { roots: [{ path: 'region', primitive: 'integer' }] },
      messages: { 'option.status.final': { en: 'Final' } },
    });
    const before = schemaOf({
      ...baseDocument(),
      fields: [
        ...(baseDocument()['fields'] as unknown[]),
        {
          fieldId: 'f_status',
          primitive: 'string',
          control: 'radio',
          options: [
            { code: 'draft', labelKey: 'option.status.draft' },
            { code: 'final', labelKey: 'option.status.final' },
          ],
        },
      ],
      context: { roots: [{ path: 'region', primitive: 'string' }] },
      messages: {
        'option.status.draft': { en: 'Draft' },
        'option.status.final': { en: 'Final' },
      },
    });
    expect(revisionRequirements(before, after).migrations).toEqual([
      { kind: 'requires-upcaster', subjects: ['f_note'] },
      { kind: 'requires-mapping', subjects: ['f_status'] },
      { kind: 'requires-host-mapping', subjects: ['region'] },
    ]);
  });

  it('unions a kind across hops and keeps the contract order', () => {
    expect(
      mergeRevisionMigrations([
        { kind: 'requires-measure-review', subjects: ['t_rates'] },
        { kind: 'requires-upcaster', subjects: ['f_b'] },
        { kind: 'requires-upcaster', subjects: ['f_a', 'f_b'] },
        { kind: 'requires-measure-review', subjects: ['t_rates', 't_regions'] },
      ]),
    ).toEqual([
      { kind: 'requires-upcaster', subjects: ['f_a', 'f_b'] },
      { kind: 'requires-measure-review', subjects: ['t_rates', 't_regions'] },
    ]);
  });
});

describe('a requirement the hop declares a transform for', () => {
  /** A transform that states the recorded value is already the value the target admits. */
  const identity: Upcaster = (value) =>
    isWireValue(value) ? { kind: 'value', value } : { kind: 'refused', detail: 'not a wire value' };

  /** A transform for one field on the hop, the way a host publishes it (`EVOL-2.1.5`). */
  function transformsOf(fieldId: string): ReadonlyMap<string, Upcaster> {
    return new Map([[fieldId, identity]]);
  }

  it('discharges the value-domain requirement it names', () => {
    const after = edited((document) => {
      fieldOf(document, 1)['primitive'] = 'integer';
      fieldOf(document, 1)['control'] = 'integer';
    });
    const before = schemaOf(baseDocument());
    expect(revisionRequirements(before, after, transformsOf('f_amount')).migrations).toEqual([]);
    // A transform for another field is not a transform for this one.
    expect(revisionRequirements(before, after, transformsOf('f_note')).migrations).toEqual([
      { kind: 'requires-upcaster', subjects: ['f_amount'] },
    ]);
  });

  it('discharges an option-domain requirement, because a transform maps the stored code', () => {
    const status = (codes: readonly string[]): CompiledSchema =>
      schemaOf({
        ...baseDocument(),
        fields: [
          {
            fieldId: 'f_status',
            primitive: 'string',
            control: 'radio',
            options: codes.map((code) => ({ code, labelKey: `option.status.${code}` })),
          },
        ],
        messages: {
          'option.status.draft': { en: 'Draft' },
          'option.status.final': { en: 'Final' },
        },
      });
    const before = status(['draft', 'final']);
    const after = status(['final']);
    expect(revisionRequirements(before, after, transformsOf('f_status')).migrations).toEqual([]);
    expect(revisionRequirements(before, after).migrations).toEqual([
      { kind: 'requires-mapping', subjects: ['f_status'] },
    ]);
  });

  it('leaves the requirements a recorded value cannot answer standing', () => {
    // Row identity is a property of the record's structure: the upcast pairs rows and a row is
    // never an upcaster key, so stating a transform for the array does not re-establish identity.
    const rows = (rowKey: Record<string, unknown>): CompiledSchema =>
      schemaOf({
        ...baseDocument(),
        context: { roots: [{ path: 'region', primitive: 'string' }] },
        fields: [
          {
            fieldId: 'f_lines',
            primitive: 'array',
            rowKey,
            fields: [
              { fieldId: 'f_key', primitive: 'string', control: 'text' },
              { fieldId: 'f_other', primitive: 'string', control: 'text' },
            ],
          },
        ],
      });
    expect(
      revisionRequirements(
        rows({ mode: 'natural', fieldId: 'f_key' }),
        rows({ mode: 'assigned' }),
        transformsOf('f_lines'),
      ).migrations,
    ).toEqual([{ kind: 'requires-identity-review', subjects: ['f_lines'] }]);
  });
});

describe('context root prefix normalization in revisionRequirements', () => {
  it('treats bare and context.-prefixed spellings of the same context root domain as unchanged', () => {
    const bare = schemaOf({
      ...baseDocument(),
      context: { roots: [{ path: 'tenant', primitive: 'string' }] },
    });
    const prefixed = schemaOf({
      ...baseDocument(),
      context: { roots: [{ path: 'context.tenant', primitive: 'string' }] },
    });
    expect(revisionRequirements(bare, prefixed).migrations).toEqual([]);
    expect(revisionRequirements(prefixed, bare).migrations).toEqual([]);
  });

  it('reports canonical host-context root keys when a prefixed context root is re-typed or removed', () => {
    const before = schemaOf({
      ...baseDocument(),
      context: { roots: [{ path: 'context.tenant', primitive: 'string' }] },
    });
    const retyped = schemaOf({
      ...baseDocument(),
      context: { roots: [{ path: 'tenant', primitive: 'integer' }] },
    });
    const removed = schemaOf(baseDocument());
    expect(revisionRequirements(before, retyped).migrations).toEqual([
      { kind: 'requires-host-mapping', subjects: ['tenant'] },
    ]);
    expect(revisionRequirements(before, removed).migrations).toEqual([
      { kind: 'requires-host-mapping', subjects: ['tenant'] },
    ]);
  });
});
