import { describe, expect, it } from 'vitest';
import {
  canonicalizeRestricted,
  createAccessWindow,
  createEngine,
  describeFormState,
  evaluate,
  fieldKey,
  SessionRefusedError,
  signatureBinding,
  tryExportSubmission,
  tryProjectSubmission,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  ExportedRowIdentity,
  FieldRef,
  NaturalRowIdentity,
} from '@azx-pbc/axiom-runtime';

/**
 * Row identity is a record value, `[ACCESS-7.1.6]`.
 *
 * A natural row key is the item's key member and a value-mode row key is the item itself, so
 * an access answer that withholds either declaration supplies no identity: the array is not
 * addressable at all rather than spelling a withheld value as `addressableRows`/`rowKey`. These
 * cases pin every surface the identity reaches — the stateless derivation, the engine's form
 * state and one binding — so a future pass cannot restore the identity from the raw submission
 * without failing here.
 */

const MASKED_KEY = 'MARKER-masked-row-key-4f2a';
const REDACTED_KEY = 'MARKER-redacted-row-key-8c1d';
const MASKED_ITEM = 'MARKER-masked-item-91b7';

/** A record array whose natural key is its own `f_key` member. */
const NATURAL_FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_cell', primitive: 'string', control: 'text' },
    ],
  },
];

/** A freeform scalar array whose rows are addressed by their own value. */
const VALUE_FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_tags', primitive: 'array', items: { primitive: 'string' }, control: 'text' },
];

function schema(
  fields: readonly CompiledField[],
  rules: readonly CompiledRule[] = [],
): CompiledSchema {
  return { schemaId: 'row_identity', schemaVersion: 1, exprVersion: 1, fields, rules };
}

/** The overlay that answers one field masked, everything else readable. */
function mask(fieldId: string): NonNullable<EvaluationInput['overlay']> {
  return {
    accessVersion: 1,
    defaultAccess: 'read_write',
    rules: [{ kind: 'exact', match: fieldId, access: 'masked' }],
  };
}

function naturalInput(key: string, overlay: EvaluationInput['overlay']): EvaluationInput {
  return {
    values: {
      f_rows: [
        { f_key: key, f_cell: 'one' },
        { f_key: 'second-key', f_cell: 'two' },
      ],
    },
    ...(overlay === undefined ? {} : { overlay }),
  };
}

/** Every row key the form state states, on the container and on each member. */
function spellingRows(state: ReturnType<typeof describeFormState>): readonly unknown[] {
  const keys: unknown[] = [];
  for (const field of state.fields) {
    if (field.addressableRows !== undefined) keys.push(...field.addressableRows);
    for (const row of field.rows ?? []) keys.push(row.rowKey);
  }
  return keys;
}

/** One exported natural-key row's identity, addressed by the key the export carries. */
function keyedRow(rowKey: string | number): NaturalRowIdentity {
  return { kind: 'key', rowKey };
}

/** The export-aligned identity of one natural-key array's exported rows, in exported order. */
function naturalRows(...rows: readonly NaturalRowIdentity[]): ExportedRowIdentity {
  return { mode: 'natural', rows };
}

describe('a withheld natural row key supplies no identity', () => {
  it('states no addressable row for a masked key member', () => {
    const state = describeFormState(
      schema(NATURAL_FIELDS),
      naturalInput(MASKED_KEY, mask('f_key')),
      {},
    );
    expect(canonicalizeRestricted(state)).not.toContain(MASKED_KEY);
    const container = state.fields.find((field) => field.fieldId === 'f_rows');
    expect(container?.rowAddressing).toBe('unsupported');
    expect(container?.addressableRows).toEqual([]);
    expect(container?.rows).toEqual([]);
    // The member's own row entries are the other spelling of the same identity.
    const member = state.fields.find((field) => field.fieldId === 'f_key');
    expect(member?.rows).toEqual([]);
    expect(spellingRows(state)).not.toContain(MASKED_KEY);
  });

  it('states no addressable row for a redacted key member', () => {
    const state = describeFormState(
      schema(NATURAL_FIELDS),
      { values: naturalInput(REDACTED_KEY, undefined).values, redacted: [{ fieldId: 'f_key' }] },
      {},
    );
    expect(canonicalizeRestricted(state)).not.toContain(REDACTED_KEY);
    expect(state.fields.find((field) => field.fieldId === 'f_rows')?.addressableRows).toEqual([]);
    expect(spellingRows(state)).not.toContain(REDACTED_KEY);
  });

  it('states no addressable row when an ancestor record is masked', () => {
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_record', primitive: 'record', fields: NATURAL_FIELDS },
    ];
    const state = describeFormState(
      schema(fields),
      {
        values: { f_record: naturalInput(MASKED_KEY, undefined).values },
        overlay: mask('f_record'),
      },
      {},
    );
    expect(canonicalizeRestricted(state)).not.toContain(MASKED_KEY);
    expect(state.fields.find((field) => field.fieldId === 'f_rows')?.addressableRows).toEqual([]);
    expect(spellingRows(state)).not.toContain(MASKED_KEY);
  });

  it('keeps addressing when only a sibling member is withheld', () => {
    // A withheld cell is not an identity: the key member is readable, so a control can still
    // address the rows and read their keys without learning the cell.
    const input: EvaluationInput = {
      values: {
        f_rows: [
          { f_key: 'visible-key', f_cell: MASKED_ITEM },
          { f_key: 'second-key', f_cell: 'two' },
        ],
      },
      overlay: mask('f_cell'),
    };
    const state = describeFormState(schema(NATURAL_FIELDS), input, {});
    const container = state.fields.find((field) => field.fieldId === 'f_rows');
    expect(container?.addressableRows).toEqual(['visible-key', 'second-key']);
    expect(canonicalizeRestricted(state)).not.toContain(MASKED_ITEM);
  });
});

/** The overlay that answers one whole container with `access`, everything else readable. */
function restrictContainer(
  access: 'masked' | 'hidden' | 'write_only',
): NonNullable<EvaluationInput['overlay']> {
  return {
    accessVersion: 1,
    defaultAccess: 'read_write',
    rules: [{ kind: 'exact', match: 'f_rows', access }],
  };
}

const CONTAINER_KEY = 'MARKER-container-row-key-3d9e';
const SECOND_KEY = 'MARKER-container-row-key-2nd-77a1';
const CONTAINER_CELL = 'MARKER-container-cell-6b2f';

/** Two rows whose key member is field-readable while the container itself is not. */
function containerInput(overlay: EvaluationInput['overlay']): EvaluationInput {
  return {
    values: {
      f_rows: [
        { f_key: CONTAINER_KEY, f_cell: CONTAINER_CELL },
        { f_key: SECOND_KEY, f_cell: 'second-cell' },
      ],
    },
    ...(overlay === undefined ? {} : { overlay }),
  };
}

describe('a withheld container supplies no row identity', () => {
  it.each(['masked', 'hidden', 'write_only'] as const)(
    'states no addressable row for a %s container whose key member is readable',
    (access) => {
      const input = containerInput(restrictContainer(access));
      const state = describeFormState(schema(NATURAL_FIELDS), input, {});
      // A container the access answer withholds is not delivered, its length is not stated and
      // neither is any derived property, `[ACCESS-1.3.4]`, `[ACCESS-7.1.6]`.
      expect(canonicalizeRestricted(state)).not.toContain(CONTAINER_KEY);
      expect(canonicalizeRestricted(state)).not.toContain(CONTAINER_CELL);
      const container = state.fields.find((field) => field.fieldId === 'f_rows');
      expect(container?.rowAddressing).toBe('unsupported');
      expect(container?.addressableRows).toEqual([]);
      expect(container?.rows).toEqual([]);
      // The key member and a readable sibling are field-readable, but neither has a row to state.
      expect(state.fields.find((field) => field.fieldId === 'f_key')?.rows).toEqual([]);
      expect(state.fields.find((field) => field.fieldId === 'f_cell')?.rows).toEqual([]);
      expect(spellingRows(state)).toEqual([]);

      const engine = createEngine(schema(NATURAL_FIELDS), { input, ports: {} });
      const bound = engine.getField('f_rows');
      expect(bound.rowAddressing).toBe('unsupported');
      expect(bound.addressableRows).toEqual([]);
      expect(bound.rows).toEqual([]);
      expect(engine.getField('f_key').rows).toEqual([]);
      expect(engine.getField('f_cell').rows).toEqual([]);
      // A key the client guessed names no row, so a per-row read cannot resolve one value.
      expect(() => engine.getField('f_rows', CONTAINER_KEY)).toThrow(/no row/);
      for (const bytes of [
        canonicalizeRestricted(engine.getFormState()),
        canonicalizeRestricted(engine.lastPass()),
        canonicalizeRestricted(engine.explainField('f_rows')),
        canonicalizeRestricted(engine.exportSubmission()),
      ]) {
        expect(bytes).not.toContain(CONTAINER_KEY);
        expect(bytes).not.toContain(CONTAINER_CELL);
      }
    },
  );

  it('refuses user writes that would resolve a withheld row through private identity', () => {
    const engine = createEngine(schema(NATURAL_FIELDS), {
      input: containerInput(restrictContainer('write_only')),
      ports: {},
    });
    const before = engine.values();

    expect(engine.move('f_rows', 0, 1, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ROW_INDEX_OUT_OF_RANGE',
      fieldId: 'f_rows',
      index: 0,
    });
    expect(engine.moveRow('f_rows', CONTAINER_KEY, 1, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ROW_KEY_NOT_FOUND',
      fieldId: 'f_rows',
      rowKey: CONTAINER_KEY,
    });
    expect(engine.remove('f_rows', CONTAINER_KEY, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ROW_KEY_NOT_FOUND',
      fieldId: 'f_rows',
      rowKey: CONTAINER_KEY,
    });
    expect(engine.values()).toEqual(before);
  });

  it.each(['masked', 'hidden'] as const)(
    'keeps the access refusal for a positional move on a %s container',
    (access) => {
      const engine = createEngine(schema(NATURAL_FIELDS), {
        input: containerInput(restrictContainer(access)),
        ports: {},
      });
      const before = engine.values();

      expect(engine.move('f_rows', 0, 1, 'user')).toMatchObject({
        outcome: 'refused',
        code: 'ACCESS_DENIED',
        fieldId: 'f_rows',
      });
      expect(engine.values()).toEqual(before);
    },
  );

  it('keeps private identity available to system-origin host writes', () => {
    const engine = createEngine(schema(NATURAL_FIELDS), {
      input: containerInput(restrictContainer('write_only')),
      ports: {},
    });

    expect(engine.move('f_rows', 0, 1, 'system').outcome).toBe('committed');
    expect(engine.values()['f_rows']).toEqual([
      { f_key: SECOND_KEY, f_cell: 'second-cell' },
      { f_key: CONTAINER_KEY, f_cell: CONTAINER_CELL },
    ]);
  });

  it('addresses a write_only container this session wrote, so the unlock still delivers', () => {
    const engine = createEngine(schema(NATURAL_FIELDS), {
      input: containerInput(restrictContainer('write_only')),
      ports: {},
    });
    // The stored rows name nothing; the value the session writes is one it may read `[ACCESS-1.3.2]`.
    expect(engine.getField('f_rows').addressableRows).toEqual([]);
    expect(
      engine.setValue(
        { fieldId: 'f_rows' },
        [
          { f_key: 'written-key', f_cell: 'written-cell' },
          { f_key: 'written-key-2', f_cell: 'written-cell-2' },
        ],
        'user',
      ).outcome,
    ).toBe('committed');
    expect(engine.getField('f_rows').addressableRows).toEqual(['written-key', 'written-key-2']);
    expect(engine.getField('f_rows').rows?.map((row) => row.rowKey)).toEqual([
      'written-key',
      'written-key-2',
    ]);
  });

  it.each<{ readonly spelling: string; readonly values: Record<string, unknown> }>([
    { spelling: 'absent', values: {} },
    { spelling: 'authored null', values: { f_rows: null } },
    { spelling: 'an empty list', values: { f_rows: [] } },
  ])('delivers a write_only container this session filled from $spelling', ({ values }) => {
    // A blind list the record held nothing in is the control's to fill, exactly as `classifyValue`
    // says of the empty scalar. The append names one row, so without the container write the
    // reader's first attachment would be withheld from the control that made it.
    const engine = createEngine(schema(NATURAL_FIELDS), {
      input: { values, overlay: restrictContainer('write_only') },
      ports: {},
    });
    expect(
      engine.append('f_rows', { f_key: 'filled-key', f_cell: 'filled-cell' }, 'user').outcome,
    ).toBe('committed');
    expect(engine.getField('f_rows').value).toEqual({
      kind: 'value',
      value: [{ f_key: 'filled-key', f_cell: 'filled-cell' }],
    });
    expect(engine.getField('f_rows').addressableRows).toEqual(['filled-key']);
  });

  it('keeps a write_only container the record held rows in withheld when this session appends', () => {
    // The unlock is the session's own write, not a read grant: a list that already held rows keeps
    // its withholding, because those rows are not this append's to show.
    const engine = createEngine(schema(NATURAL_FIELDS), {
      input: containerInput(restrictContainer('write_only')),
      ports: {},
    });
    expect(
      engine.append('f_rows', { f_key: 'filled-key', f_cell: 'filled-cell' }, 'user').outcome,
    ).toBe('committed');
    expect(engine.getField('f_rows').value).toEqual({ kind: 'withheld', reason: 'write_only' });
    expect(engine.getField('f_rows').addressableRows).toEqual([]);
    expect(canonicalizeRestricted(engine.getFormState())).not.toContain(CONTAINER_CELL);
  });

  it('keeps a record-nested write_only container with stored rows withheld when this session appends', () => {
    const engine = createEngine(
      schema([{ fieldId: 'f_record', primitive: 'record', fields: NATURAL_FIELDS }]),
      {
        input: {
          values: { f_record: containerInput(undefined).values },
          overlay: restrictContainer('write_only'),
        },
        ports: {},
      },
    );

    expect(
      engine.append('f_rows', { f_key: 'filled-key', f_cell: 'filled-cell' }, 'user').outcome,
    ).toBe('committed');
    expect(engine.getField('f_rows').value).toEqual({ kind: 'withheld', reason: 'write_only' });
    expect(engine.getField('f_rows').addressableRows).toEqual([]);
    expect(canonicalizeRestricted(engine.getFormState())).not.toContain(CONTAINER_CELL);
  });

  it('keeps a redacted write_only container withheld when this session appends', () => {
    // Redaction states that the server holds a value even when the local record omits it. An absent
    // raw value is therefore not proof that this append filled an empty list.
    const engine = createEngine(schema(NATURAL_FIELDS), {
      input: {
        values: {},
        overlay: restrictContainer('write_only'),
        redacted: [{ fieldId: 'f_rows' }],
      },
      ports: {},
    });
    expect(
      engine.append('f_rows', { f_key: 'filled-key', f_cell: 'filled-cell' }, 'user').outcome,
    ).toBe('committed');
    // The overlay names the withholding reason here; the safety contract is that the container
    // stays withheld rather than becoming a readable one-row list.
    expect(engine.getField('f_rows').value).toEqual({ kind: 'withheld', reason: 'write_only' });
    expect(engine.getField('f_rows').addressableRows).toEqual([]);
  });

  it('sets no row identity when a field-wide mask also carries a row rule', () => {
    // The row rule narrows one row's answer; the container's own answer is still `masked`, so no
    // row is named. Reading the presence of a row rule as delivery would leak the container.
    const state = describeFormState(
      schema(NATURAL_FIELDS),
      {
        values: containerInput(undefined).values,
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [
            { kind: 'exact', match: 'f_rows', access: 'masked' },
            { kind: 'exact', match: `f_rows@string:${CONTAINER_KEY}`, access: 'read_write' },
          ],
        },
      },
      {},
    );
    expect(state.fields.find((field) => field.fieldId === 'f_rows')?.rowAddressing).toBe(
      'unsupported',
    );
    expect(spellingRows(state)).toEqual([]);
    expect(canonicalizeRestricted(state)).not.toContain(CONTAINER_KEY);
  });

  it('states no addressable row when a template withholds every row', () => {
    // A template is a per-row level: with no readable row, the container names no row, exactly
    // as the equivalent flat projection of per-row entries does.
    const state = describeFormState(
      schema(NATURAL_FIELDS),
      {
        values: containerInput(undefined).values,
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'template', match: 'f_rows@*', access: 'masked' }],
        },
      },
      {},
    );
    expect(state.fields.find((field) => field.fieldId === 'f_rows')?.rowAddressing).toBe(
      'unsupported',
    );
    expect(spellingRows(state)).toEqual([]);
    expect(canonicalizeRestricted(state)).not.toContain(CONTAINER_KEY);
  });

  it('states every row of a container whose own answer delivers but one row does not', () => {
    // The deliberate other side: the container itself is delivered and one row is restricted, so
    // the rows are stated and each value says it is withheld — the container is not undelivered.
    const state = describeFormState(
      schema(NATURAL_FIELDS),
      {
        values: containerInput(undefined).values,
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [
            { kind: 'exact', match: 'f_rows', access: 'read_write' },
            { kind: 'exact', match: `f_rows@string:${CONTAINER_KEY}`, access: 'hidden' },
          ],
        },
      },
      {},
    );
    const container = state.fields.find((field) => field.fieldId === 'f_rows');
    expect(container?.rows?.map((row) => [row.rowKey, row.value.kind])).toEqual([
      [CONTAINER_KEY, 'withheld'],
      [SECOND_KEY, 'withheld'],
    ]);
    expect(canonicalizeRestricted(state)).not.toContain(CONTAINER_CELL);
  });

  it('states no addressable row for a redacted container', () => {
    const state = describeFormState(
      schema(NATURAL_FIELDS),
      { values: containerInput(undefined).values, redacted: [{ fieldId: 'f_rows' }] },
      {},
    );
    expect(state.fields.find((field) => field.fieldId === 'f_rows')?.rowAddressing).toBe(
      'unsupported',
    );
    expect(state.fields.find((field) => field.fieldId === 'f_key')?.rows).toEqual([]);
    expect(spellingRows(state)).toEqual([]);
    expect(canonicalizeRestricted(state)).not.toContain(CONTAINER_KEY);
  });

  it('states no addressable row for a withheld assigned container, manifest included', () => {
    // An assigned container names its rows by the host's manifest, so a withheld container must
    // not spell those ids either: the identity is not the record's to disclose.
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rank',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [{ fieldId: 'f_rank_item', primitive: 'string', control: 'text' }],
      },
    ];
    const state = describeFormState(
      schema(fields),
      {
        values: { f_rank: [{ f_rank_item: 'a' }, { f_rank_item: 'b' }] },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_rank', access: 'masked' }],
        },
      },
      {},
      { identity: new Map([['f_rank', ['MARKER-assigned-id-a1', 'MARKER-assigned-id-b2']]]) },
    );
    expect(state.fields.find((field) => field.fieldId === 'f_rank')?.rowAddressing).toBe(
      'unsupported',
    );
    expect(state.fields.find((field) => field.fieldId === 'f_rank_item')?.rows).toEqual([]);
    expect(canonicalizeRestricted(state)).not.toContain('MARKER-assigned-id');
  });

  it('states no addressable row beneath a withheld record two levels up', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rec',
        primitive: 'record',
        fields: [
          {
            fieldId: 'f_box',
            primitive: 'record',
            fields: NATURAL_FIELDS,
          },
        ],
      },
    ];
    const state = describeFormState(
      schema(fields),
      {
        values: { f_rec: { f_box: containerInput(undefined).values } },
        overlay: mask('f_box'),
      },
      {},
    );
    expect(state.fields.find((field) => field.fieldId === 'f_rows')?.rowAddressing).toBe(
      'unsupported',
    );
    expect(spellingRows(state)).toEqual([]);
    expect(canonicalizeRestricted(state)).not.toContain(CONTAINER_KEY);
  });

  it('states no row identity for a record member beneath a withheld ancestor', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_record',
        primitive: 'record',
        fields: [
          {
            fieldId: 'f_rows',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_key' },
            fields: [
              { fieldId: 'f_key', primitive: 'string', control: 'text' },
              {
                fieldId: 'f_box',
                primitive: 'record',
                fields: [{ fieldId: 'f_inner', primitive: 'string', control: 'text' }],
              },
            ],
          },
        ],
      },
    ];
    const state = describeFormState(
      schema(fields),
      {
        values: {
          f_record: {
            f_rows: [{ f_key: CONTAINER_KEY, f_box: { f_inner: CONTAINER_CELL } }],
          },
        },
        overlay: mask('f_record'),
      },
      {},
    );

    expect(state.fields.find((field) => field.fieldId === 'f_rows')?.rows).toEqual([]);
    expect(state.fields.find((field) => field.fieldId === 'f_inner')?.rows).toEqual([]);
    expect(spellingRows(state)).toEqual([]);
    expect(canonicalizeRestricted(state)).not.toContain(CONTAINER_KEY);
    expect(canonicalizeRestricted(state)).not.toContain(CONTAINER_CELL);
  });

  it('states no row key in the report, diagnostics or patches of a withheld container', () => {
    // A row-scoped rule over the container would key a result per row if the rows were named:
    // the refusal must be row-less everywhere the engine states it.
    const compiled = schema(NATURAL_FIELDS, [
      {
        ruleId: 'r_cell',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_cell',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.cell',
        expr: {
          kind: 'call',
          op: 'present',
          args: [{ kind: 'path', path: '$it.f_cell' }],
        },
      },
    ]);
    const input = containerInput(restrictContainer('masked'));
    const state = describeFormState(compiled, input, {});
    expect(spellingRows(state)).toEqual([]);
    // The rule did report — once, against the container — so "no row key" is an answer about
    // the result rather than an empty list of results.
    expect(state.report.rules).toHaveLength(1);
    expect(state.report.rules.every((result) => result.rowKey === undefined)).toBe(true);
    expect(canonicalizeRestricted(state)).not.toContain(CONTAINER_KEY);

    const engine = createEngine(compiled, { input, ports: {} });
    for (const bytes of [
      canonicalizeRestricted(engine.getFormState()),
      canonicalizeRestricted(engine.report()),
      canonicalizeRestricted(engine.lastPass()),
      canonicalizeRestricted(engine.explainField('f_rows')),
      canonicalizeRestricted(engine.explainField('f_cell')),
    ]) {
      expect(bytes).not.toContain(CONTAINER_KEY);
    }
  });

  it('does not evaluate item rules through a masked ancestor', () => {
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_record', primitive: 'record', fields: NATURAL_FIELDS },
    ];
    const compiled = schema(fields, [
      {
        ruleId: 'r_cell',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_cell',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.cell',
        expr: {
          kind: 'compare',
          op: '==',
          args: [
            { kind: 'path', path: '$it.f_cell' },
            { kind: 'literal', domain: 'string', value: 'open' },
          ],
        },
      },
    ]);
    const state = describeFormState(
      compiled,
      {
        values: { f_record: naturalInput(MASKED_KEY, undefined).values },
        overlay: mask('f_record'),
      },
      {},
    );
    expect(state.report.rules).toEqual([
      expect.objectContaining({ ruleId: 'r_cell', status: 'UNKNOWN' }),
    ]);
    expect(state.report.rules.every((rule) => rule.rowKey === undefined)).toBe(true);
    expect(canonicalizeRestricted(state)).not.toContain(MASKED_KEY);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('states no nested array cell whose own member is masked', () => {
    const inner: CompiledField = {
      fieldId: 'f_inner',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_ikey' },
      fields: [
        { fieldId: 'f_ikey', primitive: 'string', control: 'text' },
        { fieldId: 'f_secret', primitive: 'string', control: 'text' },
      ],
    };
    const outer: CompiledField = {
      fieldId: 'f_outer',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }, inner],
    };
    const state = describeFormState(
      schema([outer]),
      {
        values: {
          f_outer: [
            {
              f_key: 'outer',
              f_inner: [{ f_ikey: 'inner', f_secret: MASKED_ITEM }],
            },
          ],
        },
        overlay: mask('f_secret'),
      },
      {},
    );
    expect(canonicalizeRestricted(state)).not.toContain(MASKED_ITEM);
    expect(state.fields.find((field) => field.fieldId === 'f_inner')?.rows?.[0]?.value.kind).toBe(
      'withheld',
    );
  });

  it('states no enclosing row cell for an inner array whose container withholds its rows', () => {
    // `[IDENT-3.1.4]`: a nested array states the enclosing row's own cell and nothing else. When
    // that row is withheld, the cell is withheld too, so neither array spells a key.
    const inner: CompiledField = {
      fieldId: 'f_inner',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_ikey' },
      fields: [
        { fieldId: 'f_ikey', primitive: 'string', control: 'text' },
        { fieldId: 'f_iamount', primitive: 'integer', control: 'integer' },
      ],
    };
    const outer: CompiledField = {
      fieldId: 'f_outer',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }, inner],
    };
    const state = describeFormState(
      schema([outer]),
      {
        values: {
          f_outer: [
            { f_key: CONTAINER_KEY, f_inner: [{ f_ikey: 'MARKER-inner-key-1c4b', f_iamount: 1 }] },
          ],
        },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_outer', access: 'masked' }],
        },
      },
      {},
    );
    expect(spellingRows(state)).toEqual([]);
    for (const field of state.fields) expect(field.rows ?? []).toEqual([]);
    expect(canonicalizeRestricted(state)).not.toContain(CONTAINER_KEY);
    expect(canonicalizeRestricted(state)).not.toContain('MARKER-inner-key-1c4b');
  });
});

describe('a withheld scalar item supplies no identity', () => {
  it('does not evaluate a row-exact masked scalar element', () => {
    const compiled = schema(VALUE_FIELDS, [
      {
        ruleId: 'r_item',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_tags',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.item',
        expr: {
          kind: 'compare',
          op: '==',
          args: [
            { kind: 'path', path: '$it' },
            { kind: 'literal', domain: 'string', value: 'a' },
          ],
        },
      },
    ]);
    const state = describeFormState(compiled, {
      values: { f_tags: ['a', 'b'] },
      access: [
        { fieldId: 'f_tags', access: 'read_write' },
        { fieldId: 'f_tags', rowKey: 'a', access: 'masked' },
      ],
    });
    expect(state.report.rules.map((rule) => [rule.rowKey, rule.status])).toEqual([
      ['a', 'UNKNOWN'],
      ['b', 'FAIL'],
    ]);
    expect(state.blockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_item',
        fieldId: 'f_tags',
        rowKey: 'b',
        messageKey: 'validate.item',
      },
    ]);
    expect(state.hasDeferredChecks).toBe(false);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('states every value-identified row when one row is restricted', () => {
    // One row's restriction withholds that row's value; the container still names its rows,
    // exactly as a natural array does (`[ACCESS-1.3.1]`).
    const state = describeFormState(
      schema(VALUE_FIELDS),
      {
        values: { f_tags: ['a', 'b'] },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [
            { kind: 'exact', match: 'f_tags', access: 'read_write' },
            { kind: 'exact', match: 'f_tags@string:a', access: 'masked' },
          ],
        },
      },
      {},
    );
    const container = state.fields.find((field) => field.fieldId === 'f_tags');
    expect(container?.rowAddressing).toBe('value');
    expect(container?.addressableRows).toEqual(['a', 'b']);
    expect(container?.rows?.map((row) => [row.rowKey, row.value.kind])).toEqual([
      ['a', 'withheld'],
      ['b', 'withheld'],
    ]);
  });

  it('states no addressable row for a masked value-mode array', () => {
    const input: EvaluationInput = {
      values: { f_tags: [MASKED_ITEM, 'harmless'] },
      overlay: mask('f_tags'),
    };
    const state = describeFormState(schema(VALUE_FIELDS), input, {});
    expect(canonicalizeRestricted(state)).not.toContain(MASKED_ITEM);
    const field = state.fields.find((entry) => entry.fieldId === 'f_tags');
    expect(field?.rowAddressing).toBe('unsupported');
    expect(field?.addressableRows).toEqual([]);
    expect(field?.rows).toEqual([]);
  });
});

describe('an unaddressable withheld identity is not spelled by a session refusal', () => {
  const duplicateInput = (): EvaluationInput => ({
    values: {
      f_rows: [
        { f_key: MASKED_KEY, f_cell: 'one' },
        { f_key: MASKED_KEY, f_cell: 'two' },
      ],
    },
    overlay: mask('f_key'),
  });

  it.each(['masked', 'redacted'] as const)(
    'does not spell a duplicate %s key when the session opens',
    (restriction) => {
      const input = duplicateInput();
      const restricted: EvaluationInput =
        restriction === 'masked'
          ? input
          : { values: input.values, redacted: [{ fieldId: 'f_key' }] };
      // A natural-key duplicate is data the record carries, so the session opens; the identity
      // stays unaddressable and no surface may spell the withheld key (`IDENT-2.1.9`).
      const engine = createEngine(schema(NATURAL_FIELDS), { input: restricted, ports: {} });
      expect(JSON.stringify(engine.report())).not.toContain(MASKED_KEY);
      expect(JSON.stringify(engine.getFormState())).not.toContain(MASKED_KEY);
      expect(
        engine.getFormState().fields.find((field) => field.fieldId === 'f_rows')?.rowAddressing,
      ).toBe('unsupported');
    },
  );

  it('does not spell a duplicate key when an ancestor record is redacted', () => {
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_record', primitive: 'record', fields: NATURAL_FIELDS },
    ];
    const input: EvaluationInput = {
      values: { f_record: duplicateInput().values },
      redacted: [{ fieldId: 'f_record' }],
    };
    const engine = createEngine(schema(fields), { input, ports: {} });
    expect(JSON.stringify(engine.report())).not.toContain(MASKED_KEY);
    expect(JSON.stringify(engine.getFormState())).not.toContain(MASKED_KEY);
    expect(
      engine.getFormState().fields.find((field) => field.fieldId === 'f_rows')?.rowAddressing,
    ).toBe('unsupported');
  });

  it('does not spell a duplicate key when an ancestor record is masked', () => {
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_record', primitive: 'record', fields: NATURAL_FIELDS },
    ];
    const input: EvaluationInput = {
      values: { f_record: duplicateInput().values },
      overlay: mask('f_record'),
    };
    const engine = createEngine(schema(fields), { input, ports: {} });
    expect(JSON.stringify(engine.report())).not.toContain(MASKED_KEY);
    expect(JSON.stringify(engine.getFormState())).not.toContain(MASKED_KEY);
    expect(
      engine.getFormState().fields.find((field) => field.fieldId === 'f_rows')?.rowAddressing,
    ).toBe('unsupported');
  });

  it('does not spell a duplicate masked scalar item when the session opens', () => {
    const input: EvaluationInput = {
      values: { f_tags: [MASKED_ITEM, MASKED_ITEM] },
      overlay: mask('f_tags'),
    };
    try {
      createEngine(schema(VALUE_FIELDS), { input, ports: {} });
      throw new Error('the duplicate session opened');
    } catch (error) {
      expect(error).toBeInstanceOf(SessionRefusedError);
      if (!(error instanceof SessionRefusedError)) throw error;
      expect(error.message).not.toContain(MASKED_ITEM);
      expect(JSON.stringify(error.refusal)).not.toContain(MASKED_ITEM);
      expect(error.refusal).toMatchObject({
        code: 'IDENTITY_UNSUPPORTED',
        fieldId: 'f_tags',
      });
    }
  });

  it('does not spell a duplicate scalar item when an ancestor record is masked', () => {
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_record', primitive: 'record', fields: VALUE_FIELDS },
    ];
    try {
      createEngine(schema(fields), {
        input: {
          values: { f_record: { f_tags: [MASKED_ITEM, MASKED_ITEM] } },
          overlay: mask('f_record'),
        },
        ports: {},
      });
      throw new Error('the duplicate session opened');
    } catch (error) {
      expect(error).toBeInstanceOf(SessionRefusedError);
      if (!(error instanceof SessionRefusedError)) throw error;
      expect(error.message).not.toContain(MASKED_ITEM);
      expect(JSON.stringify(error.refusal)).not.toContain(MASKED_ITEM);
      expect(error.refusal).toMatchObject({
        code: 'IDENTITY_UNSUPPORTED',
        fieldId: 'f_tags',
      });
    }
  });

  it('does not spell a duplicate key appended beneath a masked ancestor', () => {
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_record', primitive: 'record', fields: NATURAL_FIELDS },
    ];
    const engine = createEngine(schema(fields), {
      input: {
        values: { f_record: { f_rows: [{ f_key: MASKED_KEY, f_cell: 'one' }] } },
        overlay: mask('f_record'),
      },
      ports: {},
    });
    const outcome = engine.append('f_rows', { f_key: MASKED_KEY, f_cell: 'duplicate' }, 'system');
    expect(JSON.stringify(outcome)).not.toContain(MASKED_KEY);
    expect(outcome).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_rows',
    });
  });

  it('does not spell a duplicate masked key when a payload hydrates', () => {
    const engine = createEngine(schema(NATURAL_FIELDS), {
      input: naturalInput('visible-key', mask('f_key')),
      ports: {},
    });
    // The hydrated record commits — a natural-key duplicate is data — but every surface it
    // reaches stays silent about the key the overlay withholds.
    const outcome = engine.hydrate(duplicateInput().values);
    expect(JSON.stringify(outcome)).not.toContain(MASKED_KEY);
    expect(outcome.outcome).toBe('committed');
    expect(JSON.stringify(engine.report())).not.toContain(MASKED_KEY);
    expect(JSON.stringify(engine.getFormState())).not.toContain(MASKED_KEY);
    expect(
      engine.getFormState().fields.find((field) => field.fieldId === 'f_rows')?.rowAddressing,
    ).toBe('unsupported');
  });

  it('does not spell a duplicate masked key when an append is refused', () => {
    const engine = createEngine(schema(NATURAL_FIELDS), {
      input: naturalInput(MASKED_KEY, mask('f_key')),
      ports: {},
    });
    // A `user` append carrying a masked member is stopped at the access guard before duplicate
    // identity checking, avoiding both a write bypass and a duplicate-key oracle.
    const userOutcome = engine.append('f_rows', { f_key: MASKED_KEY, f_cell: 'duplicate' }, 'user');
    expect(JSON.stringify(userOutcome)).not.toContain(MASKED_KEY);
    expect(userOutcome).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_rows',
    });
    // A `system` append reaches identity checking and must still refuse without spelling the key.
    const systemOutcome = engine.append(
      'f_rows',
      { f_key: MASKED_KEY, f_cell: 'duplicate' },
      'system',
    );
    expect(JSON.stringify(systemOutcome)).not.toContain(MASKED_KEY);
    expect(systemOutcome).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_rows',
    });
  });
});

describe('the engine states the same answer', () => {
  it('withholds a masked natural key from the form state and one binding', () => {
    const engine = createEngine(schema(NATURAL_FIELDS), {
      input: naturalInput(MASKED_KEY, mask('f_key')),
      ports: {},
    });
    const form = engine.getFormState();
    expect(canonicalizeRestricted(form)).not.toContain(MASKED_KEY);
    expect(engine.getField('f_rows').addressableRows).toEqual([]);
    expect(engine.getField('f_rows').rows).toEqual([]);
    expect(engine.getField('f_key').rows).toEqual([]);
  });

  it('drops the identity a later overlay withholds, rather than reusing the entry', () => {
    const engine = createEngine(schema(NATURAL_FIELDS), {
      input: naturalInput('visible-key', {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [],
      }),
      ports: {},
    });
    expect(engine.getField('f_rows').addressableRows).toEqual(['visible-key', 'second-key']);
    const downgraded = engine.setAccess({
      accessVersion: 2,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_key', access: 'masked' }],
    });
    expect(downgraded.outcome).toBe('committed');
    expect(engine.getField('f_rows').addressableRows).toEqual([]);
    expect(engine.getField('f_rows').rows).toEqual([]);
    expect(canonicalizeRestricted(engine.getFormState())).not.toContain('visible-key');
  });
});

describe('submission withheld output collapses unquotable natural row keys', () => {
  const NATURAL_EXPORT_SCHEMA: CompiledSchema = {
    schemaId: 'row_identity_export_withheld',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_z_masked', primitive: 'string', control: 'text' },
      { fieldId: 'f_a_masked', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_note', primitive: 'string', control: 'text' },
        ],
      },
      {
        fieldId: 'f_int_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        fields: [
          { fieldId: 'f_code', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_label', primitive: 'string', control: 'text' },
        ],
      },
    ],
  };

  it('collapses natural keys in withheld under [ACCESS-1.3.4], deduplicating and code-point sorting', () => {
    const secretA = 'SSN-ALPHA';
    const secretB = 'SSN-BETA';
    const input: EvaluationInput = {
      values: {
        f_z_masked: 'z',
        f_a_masked: 'a',
        f_rows: [
          { f_key: secretA, f_note: 'n1' },
          { f_key: secretB, f_note: 'n2' },
        ],
        f_int_rows: [{ f_code: 9001, f_label: 'secret-int' }],
      },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [
          { kind: 'exact', match: 'f_z_masked', access: 'masked' },
          { kind: 'exact', match: 'f_a_masked', access: 'hidden' },
          {
            kind: 'exact',
            match: fieldKey({ fieldId: 'f_rows', rowKey: secretA }),
            access: 'hidden',
          },
          {
            kind: 'exact',
            match: fieldKey({ fieldId: 'f_rows', rowKey: secretB }),
            access: 'masked',
          },
          { kind: 'exact', match: 'f_code', access: 'masked' },
          { kind: 'exact', match: 'f_label', access: 'masked' },
        ],
      },
    };

    const result = tryExportSubmission(NATURAL_EXPORT_SCHEMA, input);
    expect(result).toEqual({
      ok: true,
      values: { f_int_rows: [{}] },
      rowManifest: {},
      rowIdentity: { f_int_rows: naturalRows({ kind: 'withheld' }) },
      withheld: ['f_a_masked', 'f_code', 'f_label', 'f_rows', 'f_z_masked'],
    });
    const serialized = canonicalizeRestricted(result);
    expect(serialized).not.toContain(secretA);
    expect(serialized).not.toContain(secretB);
    expect(serialized).not.toContain('9001');
  });

  it('collapses a dropped natural-key row inside the array row loop to the container fieldId', () => {
    // A write_only natural array with a matching write_only row template and a container-level
    // session write passes the container gate and enters the row loop, where each row without
    // its own row-level session write is dropped and must collapse to `f_rows` rather than
    // spelling the row's natural key.
    const secretRowA = 'MARKER-dropped-natural-row-a';
    const secretRowB = 'MARKER-dropped-natural-row-b';
    const input: EvaluationInput = {
      values: {
        f_rows: [
          { f_key: secretRowA, f_cell: 'c1' },
          { f_key: secretRowB, f_cell: 'c2' },
        ],
      },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [
          { kind: 'exact', match: 'f_rows', access: 'write_only' },
          { kind: 'template', match: 'f_rows@*', access: 'write_only' },
        ],
      },
      sessionWrites: [{ fieldId: 'f_rows' }],
    };

    const result = tryExportSubmission(schema(NATURAL_FIELDS), input);
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows() },
      withheld: ['f_rows'],
    });
    const serialized = canonicalizeRestricted(result);
    expect(serialized).not.toContain(secretRowA);
    expect(serialized).not.toContain(secretRowB);
  });

  it('collapses session-written write_only natural keys in withheld because write_only is unquotable', () => {
    const secretKey = 'SECRET-KEY-42';
    const input: EvaluationInput = {
      values: {
        f_rows: [{ f_key: secretKey, f_note: 'hidden-note' }],
      },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [
          { kind: 'exact', match: 'f_key', access: 'write_only' },
          { kind: 'exact', match: 'f_note', access: 'masked' },
        ],
      },
      sessionWrites: [{ fieldId: 'f_key' }, { fieldId: 'f_key', rowKey: secretKey }],
    };

    const result = tryExportSubmission(NATURAL_EXPORT_SCHEMA, input);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.values).toEqual({ f_rows: [{ f_key: secretKey }] });
      // This session wrote the key, so the export carries it and the identity still does not state
      // it: `write_only` is never quotable, exactly as `withheld` collapses here.
      expect(result.rowIdentity).toEqual({
        f_rows: naturalRows({ kind: 'withheld' }),
      });
      expect(result.withheld).toEqual(['f_note']);
      expect(result.withheld.join(',')).not.toContain(secretKey);
    }
  });

  it('keeps row-qualified withheld keys for quotable natural keys when the row itself is exported', () => {
    const input: EvaluationInput = {
      values: {
        f_rows: [
          { f_key: 'public-b', f_note: 'n1' },
          { f_key: 'public-a', f_note: 'n2' },
        ],
      },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_note', access: 'masked' }],
      },
    };

    const result = tryExportSubmission(NATURAL_EXPORT_SCHEMA, input);
    expect(result).toEqual({
      ok: true,
      values: {
        f_rows: [{ f_key: 'public-b' }, { f_key: 'public-a' }],
      },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('public-b'), keyedRow('public-a')) },
      withheld: [
        fieldKey({ fieldId: 'f_note', rowKey: 'public-a' }),
        fieldKey({ fieldId: 'f_note', rowKey: 'public-b' }),
      ],
    });
  });

  it.each([
    {
      label: 'read_write natural key',
      keyAccess: 'read_write' as const,
      sessionWrites: [] as readonly { readonly fieldId: string; readonly rowKey?: string }[],
      redacted: [] as readonly { readonly fieldId: string }[],
    },
    {
      label: 'session-written write_only natural key',
      keyAccess: 'write_only' as const,
      sessionWrites: [{ fieldId: 'f_key' }, { fieldId: 'f_key', rowKey: 'k-check' }],
      redacted: [] as readonly { readonly fieldId: string }[],
    },
    {
      label: 'masked natural key',
      keyAccess: 'masked' as const,
      sessionWrites: [] as readonly { readonly fieldId: string }[],
      redacted: [] as readonly { readonly fieldId: string }[],
    },
    {
      label: 'redacted natural key',
      keyAccess: 'read_write' as const,
      sessionWrites: [] as readonly { readonly fieldId: string }[],
      redacted: [{ fieldId: 'f_key' }],
    },
  ])(
    'agrees with AccessWindow.mayQuote for $label whether snapshot.window is supplied or omitted',
    ({ keyAccess, sessionWrites, redacted }) => {
      const compiled = schema(NATURAL_FIELDS);
      const input: EvaluationInput = {
        values: { f_rows: [{ f_key: 'k-check', f_cell: 'secret' }] },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [
            { kind: 'exact', match: 'f_key', access: keyAccess },
            { kind: 'exact', match: 'f_cell', access: 'masked' },
          ],
        },
        ...(sessionWrites.length > 0 ? { sessionWrites } : {}),
        ...(redacted.length > 0 ? { redacted } : {}),
      };
      const report = evaluate(compiled, input, {});
      const window = createAccessWindow(compiled.fields, input, {});
      const withWindow = tryProjectSubmission(compiled, input, {
        report,
        access: window.snapshotAccess(),
        window,
      });
      const withoutWindow = tryProjectSubmission(compiled, input, {
        report,
        access: window.snapshotAccess(),
      });
      expect(withWindow).toEqual(withoutWindow);
      const quotable =
        window.mayQuote({ fieldId: 'f_key' }) &&
        window.mayQuote({ fieldId: 'f_key', rowKey: 'k-check' });
      expect(withWindow.ok).toBe(true);
      if (withWindow.ok) {
        expect(
          withWindow.withheld.includes(fieldKey({ fieldId: 'f_cell', rowKey: 'k-check' })),
        ).toBe(quotable);
        expect(withWindow.withheld.includes('f_cell')).toBe(!quotable);
      }
    },
  );

  it('matches AccessWindow redaction for ancestor-record and row-scoped ancestor redactions with or without snapshot.window', () => {
    // 1. Field-wide ancestor record redaction over a nested record and natural-key array, plus signature covering a descendant.
    const secretNestedKey = 'MARKER-ancestor-redacted-key';
    const ancestorSchema: CompiledSchema = {
      schemaId: 'ancestor_redaction_parity',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_box',
          primitive: 'record',
          fields: [
            { fieldId: 'f_leaf', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_nested_rows',
              primitive: 'array',
              rowKey: { mode: 'natural', fieldId: 'f_nkey' },
              fields: [
                { fieldId: 'f_nkey', primitive: 'string', control: 'text' },
                { fieldId: 'f_ncell', primitive: 'string', control: 'text' },
              ],
            },
          ],
        },
        {
          fieldId: 'f_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_leaf'],
        },
      ],
    };
    const sigBlob = {
      id: 'sig_1',
      mediaRefId: 'm_1',
      signerRole: 'SIGNER',
      signedAt: '2026-01-01T00:00:00.000Z',
      schemaVersion: 1,
      coveredTargets: [{ fieldId: 'f_leaf' }],
      dataHash: signatureBinding([{ target: { fieldId: 'f_leaf' }, value: 'secret-leaf' }], 1),
      status: 'SIGNED',
    };
    const ancestorInput: EvaluationInput = {
      values: {
        f_box: {
          f_leaf: 'secret-leaf',
          f_nested_rows: [{ f_nkey: secretNestedKey, f_ncell: 'secret-cell' }],
        },
      },
      redacted: [{ fieldId: 'f_box' }],
      overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
    };
    const ancestorReport = evaluate(ancestorSchema, ancestorInput, {});
    const ancestorWindow = createAccessWindow(ancestorSchema.fields, ancestorInput, {});
    const ancestorWithWindow = tryProjectSubmission(ancestorSchema, ancestorInput, {
      report: ancestorReport,
      access: ancestorWindow.snapshotAccess(),
      window: ancestorWindow,
    });
    const ancestorWithoutWindow = tryProjectSubmission(ancestorSchema, ancestorInput, {
      report: ancestorReport,
      access: ancestorWindow.snapshotAccess(),
    });
    expect(ancestorWithoutWindow).toEqual(ancestorWithWindow);
    expect(ancestorWithWindow).toEqual({
      ok: true,
      values: {},
      rowManifest: {},
      rowIdentity: {},
      withheld: ['f_box'],
    });
    expect(canonicalizeRestricted(ancestorWithoutWindow)).not.toContain(secretNestedKey);

    // Adding a signature covering `f_leaf` under redacted ancestor `f_box` refuses identically with or without window.
    const signedAncestorInput: EvaluationInput = {
      ...ancestorInput,
      values: { ...ancestorInput.values, f_sig: sigBlob },
    };
    const signedReport = evaluate(ancestorSchema, signedAncestorInput, {});
    const signedWindow = createAccessWindow(ancestorSchema.fields, signedAncestorInput, {});
    const signedWithWindow = tryProjectSubmission(ancestorSchema, signedAncestorInput, {
      report: signedReport,
      access: signedWindow.snapshotAccess(),
      window: signedWindow,
    });
    const signedWithoutWindow = tryProjectSubmission(ancestorSchema, signedAncestorInput, {
      report: signedReport,
      access: signedWindow.snapshotAccess(),
    });
    expect(signedWithoutWindow).toEqual(signedWithWindow);
    expect(signedWithWindow.ok).toBe(false);
    if (!signedWithWindow.ok) {
      expect(signedWithWindow.refusal.code).toBe('SIGNATURE_COVER_EXCLUDED');
    }

    // 2. Row-scoped ancestor record redaction inside an array row:
    // `f_inner_box` is redacted on row 'k1', so its descendant `f_secret` on row 'k1' must be
    // withheld and any signature covering `f_secret@k1` must be refused whether or not window is passed.
    const rowAncestorSchema: CompiledSchema = {
      schemaId: 'row_ancestor_redaction_parity',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_inner_box',
              primitive: 'record',
              fields: [{ fieldId: 'f_secret', primitive: 'string', control: 'text' }],
            },
          ],
        },
        {
          fieldId: 'f_row_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_secret'],
        },
      ],
    };
    const rowAncestorInput: EvaluationInput = {
      values: {
        f_rows: [
          { f_key: 'k1', f_inner_box: { f_secret: 'MARKER-row-secret-k1' } },
          { f_key: 'k2', f_inner_box: { f_secret: 'public-k2' } },
        ],
      },
      redacted: [{ fieldId: 'f_inner_box', rowKey: 'k1' }],
      overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
    };
    const rowReport = evaluate(rowAncestorSchema, rowAncestorInput, {});
    const rowWindow = createAccessWindow(rowAncestorSchema.fields, rowAncestorInput, {});
    const rowWithWindow = tryProjectSubmission(rowAncestorSchema, rowAncestorInput, {
      report: rowReport,
      access: rowWindow.snapshotAccess(),
      window: rowWindow,
    });
    const rowWithoutWindow = tryProjectSubmission(rowAncestorSchema, rowAncestorInput, {
      report: rowReport,
      access: rowWindow.snapshotAccess(),
    });
    expect(rowWithoutWindow).toEqual(rowWithWindow);
    expect(rowWithWindow).toEqual({
      ok: true,
      values: {
        f_rows: [{ f_key: 'k1' }, { f_key: 'k2', f_inner_box: { f_secret: 'public-k2' } }],
      },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('k1'), keyedRow('k2')) },
      withheld: [fieldKey({ fieldId: 'f_inner_box', rowKey: 'k1' })],
    });
    expect(canonicalizeRestricted(rowWithoutWindow)).not.toContain('MARKER-row-secret-k1');

    // Also test direct natural-key collapse when a row's key member sits inside a redacted record
    // ancestor or when a row-scoped record ancestor redaction interacts with signature coverage.
    const rowSigBlob = {
      ...sigBlob,
      coveredTargets: [{ fieldId: 'f_secret', rowKey: 'k1' }],
      dataHash: signatureBinding(
        [{ target: { fieldId: 'f_secret', rowKey: 'k1' }, value: 'MARKER-row-secret-k1' }],
        1,
      ),
    };
    const signedRowInput: EvaluationInput = {
      ...rowAncestorInput,
      values: { ...rowAncestorInput.values, f_row_sig: rowSigBlob },
    };
    const signedRowReport = evaluate(rowAncestorSchema, signedRowInput, {});
    const signedRowWindow = createAccessWindow(rowAncestorSchema.fields, signedRowInput, {});
    const signedRowWithWindow = tryProjectSubmission(rowAncestorSchema, signedRowInput, {
      report: signedRowReport,
      access: signedRowWindow.snapshotAccess(),
      window: signedRowWindow,
    });
    const signedRowWithoutWindow = tryProjectSubmission(rowAncestorSchema, signedRowInput, {
      report: signedRowReport,
      access: signedRowWindow.snapshotAccess(),
    });
    expect(signedRowWithoutWindow).toEqual(signedRowWithWindow);
    expect(signedRowWithWindow.ok).toBe(false);
    if (!signedRowWithWindow.ok) {
      expect(signedRowWithWindow.refusal.code).toBe('SIGNATURE_COVER_EXCLUDED');
    }

    // 3. Ancestor record redaction where the redacted ancestor holds a natural-key array whose
    // key member is checked by `mayQuote`: without snapshot.window, `f_key` must still not be
    // treated as quotable (natural key must not leak in `withheld`).
    const nestedKeySchema: CompiledSchema = {
      schemaId: 'ancestor_redacted_natural_key_quote',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_cell', primitive: 'string', control: 'text' },
          ],
        },
      ],
    };
    const secretRowKey = 'MARKER-row-redacted-key-99';
    const rowRedactedKeyInput: EvaluationInput = {
      values: { f_rows: [{ f_key: secretRowKey, f_cell: 'c1' }] },
      redacted: [{ fieldId: 'f_key', rowKey: secretRowKey }],
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_cell', access: 'masked' }],
      },
    };
    const keyReport = evaluate(nestedKeySchema, rowRedactedKeyInput, {});
    const keyWindow = createAccessWindow(nestedKeySchema.fields, rowRedactedKeyInput, {});
    const keyWithWindow = tryProjectSubmission(nestedKeySchema, rowRedactedKeyInput, {
      report: keyReport,
      access: keyWindow.snapshotAccess(),
      window: keyWindow,
    });
    const keyWithoutWindow = tryProjectSubmission(nestedKeySchema, rowRedactedKeyInput, {
      report: keyReport,
      access: keyWindow.snapshotAccess(),
    });
    expect(keyWithoutWindow).toEqual(keyWithWindow);
    expect(canonicalizeRestricted(keyWithoutWindow)).not.toContain(secretRowKey);
  });
});

describe('an absent redacted reference is withheld as the unit its payload withholds', () => {
  /**
   * A record whose redacted parts a host can strip from `values` while still naming them in
   * `redacted`: a top-level scalar, a nested record, and a member of a natural-key array row.
   */
  const ABSENT_FIELDS: readonly CompiledField[] = [
    { fieldId: 'f_public', primitive: 'string', control: 'text' },
    { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_box',
      primitive: 'record',
      fields: [
        { fieldId: 'f_leaf', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_inner',
          primitive: 'record',
          fields: [{ fieldId: 'f_deep', primitive: 'string', control: 'text' }],
        },
      ],
    },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [
        { fieldId: 'f_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_hold',
          primitive: 'record',
          fields: [{ fieldId: 'f_taken', primitive: 'string', control: 'text' }],
        },
      ],
    },
  ];

  /** An outer array whose rows carry an inner array, so a row key names no single list. */
  const NESTED_ROWS_FIELDS: readonly CompiledField[] = [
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
            { fieldId: 'f_inner_cell', primitive: 'string', control: 'text' },
          ],
        },
      ],
    },
  ];

  /** An array addressed by an integer key, so `1` and `'1'` name two different rows. */
  const INTEGER_KEY_FIELDS: readonly CompiledField[] = [
    {
      fieldId: 'f_int_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      fields: [
        { fieldId: 'f_code', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_label', primitive: 'string', control: 'text' },
      ],
    },
  ];

  it('withholds a stripped scalar, record and row member exactly as the payload that carries them', () => {
    const compiled = schema(ABSENT_FIELDS);
    const redacted: readonly FieldRef[] = [
      { fieldId: 'f_secret' },
      { fieldId: 'f_box' },
      { fieldId: 'f_note', rowKey: 'k1' },
    ];
    const carried = tryExportSubmission(compiled, {
      values: {
        f_public: 'p',
        f_secret: 'MARKER-stripped-scalar',
        f_box: { f_leaf: 'MARKER-stripped-leaf', f_inner: { f_deep: 'MARKER-stripped-deep' } },
        f_rows: [
          { f_key: 'k1', f_note: 'MARKER-stripped-note' },
          { f_key: 'k2', f_note: 'kept' },
        ],
      },
      redacted,
    });
    const stripped = tryExportSubmission(compiled, {
      values: { f_public: 'p', f_rows: [{ f_key: 'k1' }, { f_key: 'k2', f_note: 'kept' }] },
      redacted,
    });

    const expected = {
      ok: true,
      values: { f_public: 'p', f_rows: [{ f_key: 'k1' }, { f_key: 'k2', f_note: 'kept' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('k1'), keyedRow('k2')) },
      withheld: ['f_box', fieldKey({ fieldId: 'f_note', rowKey: 'k1' }), 'f_secret'],
    };
    expect(stripped).toEqual(expected);
    expect(carried).toEqual(expected);
  });

  it('records only the highest withheld ancestor whichever order the redaction list states it', () => {
    const compiled = schema(ABSENT_FIELDS);
    const descendantFirst = tryExportSubmission(compiled, {
      values: {},
      redacted: [{ fieldId: 'f_leaf' }, { fieldId: 'f_deep' }, { fieldId: 'f_box' }],
    });
    const ancestorFirst = tryExportSubmission(compiled, {
      values: {},
      redacted: [{ fieldId: 'f_box' }, { fieldId: 'f_leaf' }, { fieldId: 'f_deep' }],
    });
    expect(descendantFirst).toEqual(ancestorFirst);
    expect(descendantFirst).toEqual({
      ok: true,
      values: {},
      rowManifest: {},
      rowIdentity: {},
      withheld: ['f_box'],
    });
  });

  it.each([
    ['ancestor first', [{ fieldId: 'f_hold' }, { fieldId: 'f_taken' }]],
    ['descendant first', [{ fieldId: 'f_taken' }, { fieldId: 'f_hold' }]],
  ] satisfies readonly (readonly [string, readonly FieldRef[]])[])(
    'records a field-wide row ancestor once per carried row: %s',
    (_label, redacted) => {
      const result = tryExportSubmission(schema(ABSENT_FIELDS), {
        values: {
          f_rows: [
            { f_key: 'k1', f_hold: { f_taken: 'one' } },
            { f_key: 'k2', f_hold: { f_taken: 'two' } },
          ],
        },
        redacted,
      });
      expect(result).toEqual({
        ok: true,
        values: { f_rows: [{ f_key: 'k1' }, { f_key: 'k2' }] },
        rowManifest: {},
        rowIdentity: { f_rows: naturalRows(keyedRow('k1'), keyedRow('k2')) },
        withheld: [
          fieldKey({ fieldId: 'f_hold', rowKey: 'k1' }),
          fieldKey({ fieldId: 'f_hold', rowKey: 'k2' }),
        ],
      });
    },
  );

  it('records a stripped row member as the enclosing row record that withholds it', () => {
    const compiled = schema(ABSENT_FIELDS);
    const result = tryExportSubmission(compiled, {
      values: { f_rows: [{ f_key: 'k1' }] },
      redacted: [
        { fieldId: 'f_taken', rowKey: 'k1' },
        { fieldId: 'f_hold', rowKey: 'k1' },
      ],
    });
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [{ f_key: 'k1' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('k1')) },
      withheld: [fieldKey({ fieldId: 'f_hold', rowKey: 'k1' })],
    });
  });

  it('collapses a stripped row member to its declaration when the natural key is unquotable', () => {
    // The key is readable because this session wrote it, and a `write_only` value is never
    // quotable: the row key it would be qualified by cannot be restated in `withheld`.
    const secretKey = 'MARKER-absent-unquotable-key';
    const result = tryExportSubmission(schema(NATURAL_FIELDS), {
      values: { f_rows: [{ f_key: secretKey }] },
      redacted: [{ fieldId: 'f_cell', rowKey: secretKey }],
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_key', access: 'write_only' }],
      },
      sessionWrites: [{ fieldId: 'f_key' }, { fieldId: 'f_key', rowKey: secretKey }],
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.values).toEqual({ f_rows: [{ f_key: secretKey }] });
      expect(result.withheld).toEqual(['f_cell']);
      expect(result.withheld.join(',')).not.toContain(secretKey);
    }
  });

  it('collapses a stripped row member to the container when its row is not delivered', () => {
    const hiddenKey = 'MARKER-hidden-row-key';
    const result = tryExportSubmission(schema(NATURAL_FIELDS), {
      values: { f_rows: [{ f_key: hiddenKey }, { f_key: 'k2' }] },
      redacted: [{ fieldId: 'f_cell', rowKey: hiddenKey }],
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [
          {
            kind: 'exact',
            match: fieldKey({ fieldId: 'f_rows', rowKey: hiddenKey }),
            access: 'hidden',
          },
        ],
      },
    });
    expect(result).toEqual({
      ok: true,
      values: {},
      rowManifest: {},
      rowIdentity: {},
      withheld: ['f_rows'],
    });
    expect(canonicalizeRestricted(result)).not.toContain(hiddenKey);
  });

  it.each([
    {
      label: 'the enclosing array',
      rules: [{ kind: 'exact' as const, match: 'f_rows', access: 'write_only' as const }],
      sessionWrites: [{ fieldId: 'f_rows' }, { fieldId: 'f_rows', rowKey: 'k1' }],
    },
    {
      label: 'the enclosing row',
      rules: [
        {
          kind: 'exact' as const,
          match: fieldKey({ fieldId: 'f_rows', rowKey: 'k1' }),
          access: 'write_only' as const,
        },
      ],
      sessionWrites: [{ fieldId: 'f_rows', rowKey: 'k1' }],
    },
  ])(
    'collapses a stripped row member to its declaration when $label is not quotable',
    ({ rules, sessionWrites }) => {
      // The row travels because this session wrote what carries it, and a `write_only` reference is
      // never quotable: the row key it would be qualified by cannot be restated in `withheld`.
      const result = tryExportSubmission(schema(NATURAL_FIELDS), {
        values: { f_rows: [{ f_key: 'k1' }] },
        redacted: [{ fieldId: 'f_cell', rowKey: 'k1' }],
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules },
        sessionWrites,
      });
      expect(result).toEqual({
        ok: true,
        values: { f_rows: [{ f_key: 'k1' }] },
        rowManifest: {},
        rowIdentity: { f_rows: naturalRows(keyedRow('k1')) },
        withheld: ['f_cell'],
      });
    },
  );

  it('collapses a stripped row member to its declaration when an intermediate record is unquotable', () => {
    // The row travels because this session wrote its enclosing record, and a `write_only` value is
    // never quotable: the row key it would be qualified by cannot be restated in `withheld`.
    const result = tryExportSubmission(schema(ABSENT_FIELDS), {
      values: { f_rows: [{ f_key: 'k1' }] },
      redacted: [{ fieldId: 'f_taken', rowKey: 'k1' }],
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_hold', access: 'write_only' }],
      },
      sessionWrites: [{ fieldId: 'f_hold', rowKey: 'k1' }],
    });
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [{ f_key: 'k1' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('k1')) },
      withheld: ['f_taken'],
    });
  });

  it('collapses a stripped inner-array member to its declaration because a nested row key names no single list', () => {
    const secretKey = 'MARKER-absent-nested-row-key';
    const result = tryExportSubmission(schema(NESTED_ROWS_FIELDS), {
      values: {},
      redacted: [{ fieldId: 'f_inner_cell', rowKey: secretKey }],
    });
    expect(result).toEqual({
      ok: true,
      values: {},
      rowManifest: {},
      rowIdentity: {},
      withheld: ['f_inner_cell'],
    });
    expect(canonicalizeRestricted(result)).not.toContain(secretKey);
  });

  it('collapses a stripped nested array row without reusing its key for an outer row', () => {
    const secretInnerKey = 'MARKER-absent-inner-array-row-key';
    const compiled = schema([
      {
        fieldId: 'f_outer',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_outer_key' },
        fields: [
          { fieldId: 'f_outer_key', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_hold',
            primitive: 'record',
            fields: [
              {
                fieldId: 'f_inner',
                primitive: 'array',
                rowKey: { mode: 'natural', fieldId: 'f_inner_key' },
                fields: [
                  { fieldId: 'f_inner_key', primitive: 'string', control: 'text' },
                  { fieldId: 'f_inner_cell', primitive: 'string', control: 'text' },
                ],
              },
            ],
          },
        ],
      },
    ]);
    const result = tryExportSubmission(compiled, {
      values: {},
      redacted: [{ fieldId: 'f_inner', rowKey: secretInnerKey }],
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [
          { kind: 'exact', match: 'f_hold', access: 'masked' },
          { kind: 'exact', match: 'f_inner_key', access: 'hidden' },
        ],
      },
    });

    // The inner key names no outer row. The field-wide outer record is the highest withheld
    // ancestor, but qualifying it with the inner key would attribute it to a row that does not
    // exist and spell a key the inner column forbids.
    expect(result).toEqual({
      ok: true,
      values: {},
      rowManifest: {},
      rowIdentity: {},
      withheld: ['f_hold'],
    });
    expect(canonicalizeRestricted(result)).not.toContain(secretInnerKey);
  });

  it('refuses a signature over an outer row when a nested redaction collapses to its record', () => {
    const secretInnerKey = 'MARKER-absent-inner-key-signature-coverage';
    const covered = { fieldId: 'f_hold', rowKey: 'outer-row' } satisfies FieldRef;
    const compiled = schema([
      {
        fieldId: 'f_outer',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_outer_key' },
        fields: [
          { fieldId: 'f_outer_key', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_hold',
            primitive: 'record',
            fields: [
              {
                fieldId: 'f_inner',
                primitive: 'array',
                rowKey: { mode: 'natural', fieldId: 'f_inner_key' },
                fields: [
                  { fieldId: 'f_inner_key', primitive: 'string', control: 'text' },
                  { fieldId: 'f_inner_cell', primitive: 'string', control: 'text' },
                ],
              },
            ],
          },
        ],
      },
      {
        fieldId: 'f_sig',
        primitive: 'signature_ref',
        control: 'signature_capture',
        covers: ['f_hold'],
      },
    ]);
    const result = tryExportSubmission(compiled, {
      values: {
        f_sig: {
          id: 'sig_nested_absent',
          mediaRefId: 'media_nested_absent',
          signerRole: 'SIGNER',
          signedAt: '2026-01-01T00:00:00.000Z',
          schemaVersion: 1,
          coveredTargets: [covered],
          dataHash: signatureBinding([{ target: covered, value: {} }], 1),
          status: 'SIGNED',
        },
      },
      redacted: [{ fieldId: 'f_inner', rowKey: secretInnerKey }],
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [
          { kind: 'exact', match: 'f_hold', access: 'masked' },
          { kind: 'exact', match: 'f_inner_key', access: 'hidden' },
        ],
      },
    });

    expect(result).toMatchObject({
      ok: false,
      refusal: { code: 'SIGNATURE_COVER_EXCLUDED', path: '$.values.f_sig' },
    });
    expect(JSON.stringify(result)).not.toContain(secretInnerKey);
  });

  it('collapses a stripped nested array row beneath a withheld assigned outer row', () => {
    const secretInnerKey = 'MARKER-absent-inner-key-assigned-outer';
    const compiled = schema([
      {
        fieldId: 'f_outer',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [
          {
            fieldId: 'f_inner',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_inner_key' },
            fields: [
              { fieldId: 'f_inner_key', primitive: 'string', control: 'text' },
              { fieldId: 'f_inner_cell', primitive: 'string', control: 'text' },
            ],
          },
        ],
      },
    ]);
    const result = tryExportSubmission(compiled, {
      values: {},
      redacted: [{ fieldId: 'f_inner', rowKey: secretInnerKey }],
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [
          { kind: 'exact', match: 'f_outer', access: 'write_only' },
          { kind: 'template', match: 'f_outer@*', access: 'write_only' },
        ],
      },
      sessionWrites: [{ fieldId: 'f_outer' }],
    });

    expect(result).toEqual({
      ok: true,
      values: {},
      rowManifest: {},
      rowIdentity: {},
      withheld: ['f_outer'],
    });
    expect(canonicalizeRestricted(result)).not.toContain(secretInnerKey);
  });

  it('states a field-wide redaction of an inner-array member as its declaration', () => {
    // An inner row key names no single list, so the per-row walk cannot be replayed from the
    // declaration: two outer rows may carry the same inner key. The declaration is the unit the
    // walk states, and the one a signature over any inner row is checked against.
    const result = tryExportSubmission(schema(NESTED_ROWS_FIELDS), {
      values: {
        f_outer: [
          {
            f_outer_key: 'k1',
            f_inner: [
              { f_inner_key: 'i1', f_inner_cell: 'c1' },
              { f_inner_key: 'i2', f_inner_cell: 'c2' },
            ],
          },
        ],
      },
      redacted: [{ fieldId: 'f_inner_cell' }],
    });
    expect(result).toEqual({
      ok: true,
      values: {
        f_outer: [{ f_outer_key: 'k1', f_inner: [{ f_inner_key: 'i1' }, { f_inner_key: 'i2' }] }],
      },
      rowManifest: {},
      rowIdentity: { f_outer: naturalRows(keyedRow('k1')) },
      withheld: ['f_inner_cell'],
    });
  });

  it('states a field-wide redaction of a row member once, never beside the rows it already stated', () => {
    const carried = tryExportSubmission(schema(NATURAL_FIELDS), {
      values: {
        f_rows: [
          { f_key: 'k1', f_cell: 'c1' },
          { f_key: 'k2', f_cell: 'c2' },
        ],
      },
      redacted: [{ fieldId: 'f_cell' }],
    });
    expect(carried).toEqual({
      ok: true,
      values: { f_rows: [{ f_key: 'k1' }, { f_key: 'k2' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('k1'), keyedRow('k2')) },
      withheld: [
        fieldKey({ fieldId: 'f_cell', rowKey: 'k1' }),
        fieldKey({ fieldId: 'f_cell', rowKey: 'k2' }),
      ],
    });

    const stripped = tryExportSubmission(schema(NATURAL_FIELDS), {
      values: { f_rows: [{ f_key: 'k1' }, { f_key: 'k2' }] },
      redacted: [{ fieldId: 'f_cell' }],
    });
    expect(stripped).toEqual({
      ok: true,
      values: { f_rows: [{ f_key: 'k1' }, { f_key: 'k2' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('k1'), keyedRow('k2')) },
      withheld: ['f_cell'],
    });

    // One row kept its value and the other lost it, so the declaration is the one unit that names
    // what this export leaves out: the walk stated no answer for `k2` to sit beside `k1`'s.
    const partial = tryExportSubmission(schema(NATURAL_FIELDS), {
      values: {
        f_rows: [{ f_key: 'k1', f_cell: 'c1' }, { f_key: 'k2' }],
      },
      redacted: [{ fieldId: 'f_cell' }],
    });
    expect(partial).toEqual({
      ok: true,
      values: { f_rows: [{ f_key: 'k1' }, { f_key: 'k2' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('k1'), keyedRow('k2')) },
      withheld: ['f_cell'],
    });
  });

  it('withholds an assigned row the manifest addresses, and claims nothing for a row it never addressed', () => {
    const compiled: CompiledSchema = {
      schemaId: 'absent_assigned_row_redaction',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_lines',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [
            { fieldId: 'f_item', primitive: 'string', control: 'text' },
            { fieldId: 'f_note', primitive: 'string', control: 'text' },
          ],
        },
      ],
    };
    const values = { f_lines: [{ f_item: 'a' }, { f_item: 'b' }] };

    const addressed = tryExportSubmission(
      compiled,
      { values, redacted: [{ fieldId: 'f_note', rowKey: 'srv-2' }] },
      {},
      { assignedRowKeys: () => ['srv-1', 'srv-2'] },
    );
    expect(addressed).toEqual({
      ok: true,
      values,
      rowManifest: { f_lines: ['srv-1', 'srv-2'] },
      rowIdentity: { f_lines: { mode: 'assigned', keys: ['srv-1', 'srv-2'] } },
      withheld: [fieldKey({ fieldId: 'f_note', rowKey: 'srv-2' })],
    });

    // No manifest names the rows, so the projection carries both members whole: the redaction
    // names a row it never addressed, and nothing was withheld.
    const unaddressed = tryExportSubmission(compiled, {
      values,
      redacted: [{ fieldId: 'f_note', rowKey: 'srv-2' }],
    });
    expect(unaddressed).toEqual({
      ok: true,
      values,
      rowManifest: {},
      rowIdentity: {},
      withheld: [],
    });
  });

  it.each([
    {
      label: 'a field that declares no rows',
      values: { f_secret: 'carried' },
      redacted: [{ fieldId: 'f_secret', rowKey: 'k1' }],
    },
    {
      label: 'a member of a record that declares no rows',
      values: { f_box: { f_leaf: 'carried' } },
      redacted: [{ fieldId: 'f_leaf', rowKey: 'k1' }],
    },
  ])(
    'claims nothing for a row key naming $label, because the payload carries the value',
    ({ values, redacted }) => {
      const result = tryExportSubmission(schema(ABSENT_FIELDS), { values, redacted });
      expect(result).toEqual({
        ok: true,
        values,
        rowManifest: {},
        rowIdentity: {},
        withheld: [],
      });
    },
  );

  it('claims nothing for a row key inside a nested array whose rows were never addressed', () => {
    const compiled: CompiledSchema = {
      schemaId: 'absent_nested_assigned_row',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_outer',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_outer_key' },
          fields: [
            { fieldId: 'f_outer_key', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_inner',
              primitive: 'array',
              rowKey: { mode: 'assigned' },
              fields: [{ fieldId: 'f_inner_cell', primitive: 'string', control: 'text' }],
            },
          ],
        },
      ],
    };
    const values = { f_outer: [{ f_outer_key: 'k1', f_inner: [{ f_inner_cell: 'carried' }] }] };
    const result = tryExportSubmission(compiled, {
      values,
      redacted: [{ fieldId: 'f_inner_cell', rowKey: 'srv-1' }],
    });
    expect(result).toEqual({
      ok: true,
      values,
      rowManifest: {},
      rowIdentity: { f_outer: naturalRows(keyedRow('k1')) },
      withheld: [],
    });
  });

  it('keeps an undeclared redacted reference by its field id and refuses nothing', () => {
    const result = tryExportSubmission(schema(ABSENT_FIELDS), {
      values: {},
      redacted: [{ fieldId: 'f_undeclared', rowKey: 'k1' }],
    });
    expect(result).toEqual({
      ok: true,
      values: {},
      rowManifest: {},
      rowIdentity: {},
      withheld: ['f_undeclared'],
    });
  });

  it.each<{
    readonly label: string;
    readonly written: string | number;
    readonly withheld: readonly string[];
  }>([
    { label: 'a text key leaves the integer row withheld', written: '1', withheld: ['f_code'] },
    { label: 'the exact integer key unlocks its row', written: 1, withheld: [] },
  ])('$label', ({ written, withheld }) => {
    const result = tryExportSubmission(schema(INTEGER_KEY_FIELDS), {
      values: {},
      redacted: [{ fieldId: 'f_code', rowKey: 1 }],
      sessionWrites: [{ fieldId: 'f_code', rowKey: written }],
    });
    expect(result).toEqual({ ok: true, values: {}, rowManifest: {}, rowIdentity: {}, withheld });
  });

  it('suppresses a redacted nested array beneath a record withheld from the same row', () => {
    const compiled = schema([
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_hold',
            primitive: 'record',
            fields: [
              {
                fieldId: 'f_inner',
                primitive: 'array',
                rowKey: { mode: 'natural', fieldId: 'f_inner_key' },
                fields: [
                  { fieldId: 'f_inner_key', primitive: 'string', control: 'text' },
                  { fieldId: 'f_inner_cell', primitive: 'string', control: 'text' },
                ],
              },
            ],
          },
        ],
      },
    ]);
    const result = tryExportSubmission(compiled, {
      values: {},
      redacted: [
        { fieldId: 'f_hold', rowKey: 'k1' },
        { fieldId: 'f_inner', rowKey: 'k1' },
      ],
    });
    expect(result).toEqual({
      ok: true,
      values: {},
      rowManifest: {},
      rowIdentity: {},
      withheld: [fieldKey({ fieldId: 'f_hold', rowKey: 'k1' })],
    });
  });

  it('states a field-wide row redaction once when a present row has no key', () => {
    const result = tryExportSubmission(schema(NATURAL_FIELDS), {
      values: { f_rows: [{ f_key: 'k1', f_cell: 'one' }, { f_cell: 'two' }] },
      redacted: [{ fieldId: 'f_cell' }],
    });
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [{ f_key: 'k1' }, {}] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('k1'), { kind: 'unresolved' }) },
      withheld: ['f_cell'],
    });
  });

  it('withholds a stripped row when its keyed siblings remain', () => {
    const result = tryExportSubmission(schema(NATURAL_FIELDS), {
      values: { f_rows: [{ f_key: 'k2', f_cell: 'carried' }] },
      redacted: [{ fieldId: 'f_cell', rowKey: 'k1' }],
    });
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [{ f_key: 'k2', f_cell: 'carried' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('k2')) },
      withheld: [fieldKey({ fieldId: 'f_cell', rowKey: 'k1' })],
    });
  });

  it('claims nothing for a row-scoped redaction when a present natural row has no key', () => {
    const result = tryExportSubmission(schema(NATURAL_FIELDS), {
      values: { f_rows: [{ f_cell: 'carried' }] },
      redacted: [{ fieldId: 'f_cell', rowKey: 'k1' }],
    });
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [{ f_cell: 'carried' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows({ kind: 'unresolved' }) },
      withheld: [],
    });
  });

  it('agrees with the redaction state whether snapshot.window is supplied or omitted', () => {
    const compiled = schema(ABSENT_FIELDS);
    const input: EvaluationInput = {
      values: { f_public: 'p', f_rows: [{ f_key: 'k1' }, { f_key: 'k2' }] },
      redacted: [
        { fieldId: 'f_secret' },
        { fieldId: 'f_box' },
        { fieldId: 'f_taken', rowKey: 'k1' },
      ],
      overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
    };
    const report = evaluate(compiled, input, {});
    const window = createAccessWindow(compiled.fields, input, {});
    const withWindow = tryProjectSubmission(compiled, input, {
      report,
      access: window.snapshotAccess(),
      window,
    });
    const withoutWindow = tryProjectSubmission(compiled, input, {
      report,
      access: window.snapshotAccess(),
    });
    expect(withWindow).toEqual(withoutWindow);
    expect(withWindow).toEqual({
      ok: true,
      values: { f_public: 'p', f_rows: [{ f_key: 'k1' }, { f_key: 'k2' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('k1'), keyedRow('k2')) },
      withheld: ['f_box', 'f_secret', fieldKey({ fieldId: 'f_taken', rowKey: 'k1' })],
    });
  });
});

describe('the export-aligned row identity never states a key policy forbids', () => {
  const COLUMN_ROWS = [
    { f_key: 'MARKER-column-key-a', f_cell: 'one' },
    { f_key: 'MARKER-column-key-b', f_cell: 'two' },
  ];
  const NATURAL = schema(NATURAL_FIELDS);

  it.each<{
    readonly label: string;
    readonly compiled: CompiledSchema;
    readonly input: EvaluationInput;
    readonly values: Readonly<Record<string, unknown>>;
  }>([
    {
      label: 'a masked key member',
      compiled: NATURAL,
      input: { values: { f_rows: COLUMN_ROWS }, overlay: mask('f_key') },
      values: { f_rows: [{ f_cell: 'one' }, { f_cell: 'two' }] },
    },
    {
      label: 'an access-hidden key member',
      compiled: NATURAL,
      input: {
        values: { f_rows: COLUMN_ROWS },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_key', access: 'hidden' }],
        },
      },
      values: { f_rows: [{ f_cell: 'one' }, { f_cell: 'two' }] },
    },
    {
      label: 'a redacted key member',
      compiled: NATURAL,
      input: { values: { f_rows: COLUMN_ROWS }, redacted: [{ fieldId: 'f_key' }] },
      values: { f_rows: [{ f_cell: 'one' }, { f_cell: 'two' }] },
    },
    {
      label: 'a key member its document excludes when hidden',
      compiled: {
        ...NATURAL,
        onHide: 'exclude',
        fields: [
          ...NATURAL_FIELDS,
          { fieldId: 'f_show', primitive: 'boolean', control: 'checkbox' },
        ],
        rules: [
          {
            ruleId: 'r_show_key',
            kind: 'visible',
            scope: 'field',
            fieldId: 'f_key',
            evaluateOn: 'client',
            expr: { kind: 'path', path: 'f_show' },
          },
        ],
      },
      input: { values: { f_show: false, f_rows: COLUMN_ROWS } },
      values: { f_show: false, f_rows: [{ f_cell: 'one' }, { f_cell: 'two' }] },
    },
  ])('states every exported row withheld for $label', ({ compiled, input, values }) => {
    const result = tryExportSubmission(compiled, input);
    // The policy is the column's, so every exported row answers the same way: whether the payload
    // carried a key for that row cannot be read off the map.
    expect(result).toEqual({
      ok: true,
      values,
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows({ kind: 'withheld' }, { kind: 'withheld' }) },
      withheld: ['f_key'],
    });
    const serialized = canonicalizeRestricted(result);
    for (const row of COLUMN_ROWS) expect(serialized).not.toContain(row.f_key);
  });

  it('answers the whole column the same way whether the payload carries its keys or not', () => {
    const carried = tryExportSubmission(NATURAL, {
      values: { f_rows: COLUMN_ROWS },
      overlay: mask('f_key'),
    });
    // The same rows with the host already having stripped the key member.
    const stripped = tryExportSubmission(NATURAL, {
      values: { f_rows: [{ f_cell: 'one' }, { f_cell: 'two' }] },
      overlay: mask('f_key'),
    });
    expect(carried.ok).toBe(true);
    expect(stripped.ok).toBe(true);
    if (!carried.ok || !stripped.ok) return;
    // The map cannot tell which rows the host stripped, because every exported row states the
    // column's one answer. `withheld` still differs: the payload that carried the value is the one
    // whose value the export left out.
    expect(stripped.rowIdentity).toEqual(carried.rowIdentity);
    expect(carried.rowIdentity).toEqual({
      f_rows: naturalRows({ kind: 'withheld' }, { kind: 'withheld' }),
    });
    expect(carried.withheld).toEqual(['f_key']);
    expect(stripped.withheld).toEqual([]);
  });

  it('withholds the one row whose own key member policy withholds', () => {
    const result = tryExportSubmission(NATURAL, {
      values: {
        f_rows: [
          { f_key: 'k1', f_cell: 'one' },
          { f_key: 'k2', f_cell: 'two' },
        ],
      },
      redacted: [{ fieldId: 'f_key', rowKey: 'k1' }],
    });
    // The addressed row is withheld rather than restated, and its sibling still states its key.
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [{ f_cell: 'one' }, { f_key: 'k2', f_cell: 'two' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows({ kind: 'withheld' }, keyedRow('k2')) },
      withheld: ['f_key'],
    });
  });

  it.each<{ readonly label: string; readonly input: EvaluationInput }>([
    { label: 'absent from the payload', input: { values: {} } },
    { label: 'cleared to null', input: { values: { f_rows: null } } },
    {
      label: 'withheld by its own access',
      input: {
        values: { f_rows: [{ f_key: 'k1' }] },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_rows', access: 'masked' }],
        },
      },
    },
  ])('states no identity for an array the export does not carry: $label', ({ input }) => {
    const result = tryExportSubmission(NATURAL, input);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.rowIdentity).toEqual({});
  });
});

describe('a natural key a writer owns is stated only as the export carries it', () => {
  // The compiler refuses an artifact whose natural key member is computed, so these cases pin the
  // projection's answer for a hand-assembled artifact instead of a document a host can author.
  const COMPUTED_KEY: CompiledRule = {
    ruleId: 'r_derive_key',
    kind: 'compute',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_key',
    evaluateOn: 'client',
    expr: { kind: 'path', path: '$it.f_cell' },
  };
  const FIELD_COMPUTED_KEY: CompiledRule = {
    ruleId: 'r_derive_key_column',
    kind: 'compute',
    scope: 'field',
    fieldId: 'f_key',
    evaluateOn: 'client',
    expr: { kind: 'literal', domain: 'string', value: 'shared' },
  };

  it('names each row by the key the projected value carries, not the one it was addressed by', () => {
    const result = tryExportSubmission(schema(NATURAL_FIELDS, [COMPUTED_KEY]), {
      values: {
        f_rows: [
          { f_key: 'in-1', f_cell: 'out-1' },
          { f_key: 'in-2', f_cell: 'out-2' },
        ],
      },
    });
    expect(result).toEqual({
      ok: true,
      values: {
        f_rows: [
          { f_key: 'out-1', f_cell: 'out-1' },
          { f_key: 'out-2', f_cell: 'out-2' },
        ],
      },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('out-1'), keyedRow('out-2')) },
      withheld: [],
    });
  });

  it('withholds a computed key its own row policy cannot state', () => {
    const result = tryExportSubmission(schema(NATURAL_FIELDS, [COMPUTED_KEY]), {
      values: { f_rows: [{ f_key: 'in-1', f_cell: 'out-1' }] },
      redacted: [{ fieldId: 'f_key', rowKey: 'out-1' }],
    });
    // The host redacted the row the writer produces, while the payload addressed its own: the
    // export carries that value, and the identity refuses to restate it as a row's name.
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [{ f_key: 'out-1', f_cell: 'out-1' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows({ kind: 'withheld' }) },
      withheld: ['f_key'],
    });
  });

  it('withholds a row whose sole key writer resolved no value', () => {
    const result = tryExportSubmission(
      schema(NATURAL_FIELDS, [
        {
          ...COMPUTED_KEY,
          ruleId: 'r_undecided_key',
          expr: { kind: 'path', path: '$ctx.missing' },
        },
      ]),
      { values: { f_rows: [{ f_key: 'k1', f_cell: 'one' }] } },
    );
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [{ f_cell: 'one' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows({ kind: 'withheld' }) },
      withheld: ['f_key'],
    });
  });

  it('collapses rows a decided field writer gives the same computed key', () => {
    const result = tryExportSubmission(schema(NATURAL_FIELDS, [FIELD_COMPUTED_KEY]), {
      values: {
        f_rows: [
          { f_key: 'in-1', f_cell: 'one' },
          { f_key: 'in-2', f_cell: 'two' },
        ],
      },
    });
    expect(result).toEqual({
      ok: true,
      values: {
        f_rows: [
          { f_key: 'shared', f_cell: 'one' },
          { f_key: 'shared', f_cell: 'two' },
        ],
      },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows({ kind: 'unresolved' }, { kind: 'unresolved' }) },
      withheld: [],
    });
  });

  it('withholds the whole column when its sole field writer is undecided', () => {
    const result = tryExportSubmission(
      schema(NATURAL_FIELDS, [{ ...FIELD_COMPUTED_KEY, evaluateOn: 'server' }]),
      { values: { f_rows: [{ f_key: 'in-1', f_cell: 'one' }, { f_cell: 'two' }] } },
    );
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [{ f_cell: 'one' }, { f_cell: 'two' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows({ kind: 'withheld' }, { kind: 'withheld' }) },
      withheld: ['f_key'],
    });
  });

  it('does not count dropped or key-withheld rows against a visible computed key', () => {
    const result = tryExportSubmission(
      schema(NATURAL_FIELDS, [FIELD_COMPUTED_KEY]),
      {
        values: {
          f_rows: [
            { f_key: 'in-drop', f_cell: 'shared' },
            { f_key: 'in-withheld', f_cell: 'shared' },
            { f_key: 'in-visible', f_cell: 'shared' },
          ],
        },
        redacted: [{ fieldId: 'f_key', rowKey: 'in-withheld' }],
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [
            {
              kind: 'exact',
              match: fieldKey({ fieldId: 'f_rows', rowKey: 'in-drop' }),
              access: 'read_only',
            },
          ],
        },
      },
      {},
      { writableOnly: true },
    );
    expect(result).toEqual({
      ok: true,
      values: {
        f_rows: [{ f_cell: 'shared' }, { f_key: 'shared', f_cell: 'shared' }],
      },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows({ kind: 'withheld' }, keyedRow('shared')) },
      withheld: ['f_key'],
    });
  });
});
