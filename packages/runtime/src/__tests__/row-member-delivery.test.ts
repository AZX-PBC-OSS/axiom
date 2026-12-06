import { describe, expect, it } from 'vitest';
import {
  canonicalizeRestricted,
  createEngine,
  describeFormState,
  exportSubmission,
} from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledSchema, EvaluationInput } from '@azx-pbc/axiom-runtime';

/**
 * Row-member delivery, per-row visibility, notifications, and readiness exclusion (`[ACCESS-1.3.3]`).
 *
 * Access is answered per reference, so a row that holds one restricted member is not a
 * restricted row: the export projection drops the member and keeps its siblings, and the reader
 * carries the members it may read and removes the one it may not. The derived state is the same
 * delivery surface, so its per-member row entry must agree: the readable member states its
 * value, only the withheld member states `withheld`. Per-row `hidden` access likewise marks that
 * row binding invisible on snapshots and explanations and excludes it from readiness so hidden
 * row checks never block or leak as undetermined or deferred.
 *
 * Two boundaries stay closed, and each is pinned here or beside this file. The container's own
 * row entry is the whole record, so it stays withheld while any member of that row is withheld: a
 * record value cannot be delivered in part (`[ACCESS-7.1.6]`), and the container's field-level
 * answer withholds every row when a row-scoped container rule hides one
 * (`form-state-boundaries.test.ts`, "reports every row of a container a row-scoped rule withholds
 * as withheld"). A *record* member is not an array row: its value is delivered inside the
 * container's payload, which a read refuses when a member is unreadable, so it stays withheld with
 * its container (`react/src/__tests__/form-store.test.ts`, "withholds a readable record member
 * when a sibling member is unreadable").
 */

const SECRET = 'MARKER-masked-member-7a3f';
const NOTE = 'note-one';

/** A record array with one identity member and two cells, one of them restricted. */
const FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      { fieldId: 'f_masked', primitive: 'string', control: 'text' },
    ],
  },
];

function schema(): CompiledSchema {
  return { schemaId: 'row_member_delivery', schemaVersion: 1, exprVersion: 1, fields: FIELDS };
}

/** One row whose `f_note` is readable and whose `f_masked` cell is withheld. */
function input(): EvaluationInput {
  return {
    values: { f_rows: [{ f_key: 'r1', f_note: NOTE, f_masked: SECRET }] },
    overlay: {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_masked', access: 'masked' }],
    },
  };
}

function rowOf(state: ReturnType<typeof describeFormState>, fieldId: string) {
  return state.fields.find((field) => field.fieldId === fieldId)?.rows?.[0];
}

describe('a readable row member is delivered beside a withheld sibling', () => {
  it('states the readable member, withholds only its restricted sibling', () => {
    const state = describeFormState(schema(), input(), {});

    expect(rowOf(state, 'f_note')?.value).toEqual({ kind: 'value', value: NOTE });
    expect(rowOf(state, 'f_key')?.value).toEqual({ kind: 'value', value: 'r1' });
    expect(rowOf(state, 'f_masked')?.value).toEqual({ kind: 'withheld', reason: 'masked' });
    // The container's row entry is the whole record, which would spell the withheld member.
    expect(rowOf(state, 'f_rows')?.value.kind).toBe('withheld');
    expect(canonicalizeRestricted(state)).not.toContain(SECRET);
  });

  it('agrees with the export projection about the same row', () => {
    const exported = exportSubmission(schema(), input(), {});
    const state = describeFormState(schema(), input(), {});
    const row = rowOf(state, 'f_rows');
    const exportedRow = (exported['f_rows'] as readonly Record<string, unknown>[])[0];

    expect(exportedRow).toEqual({ f_key: 'r1', f_note: NOTE });
    // What the projection carries is what the per-member entries deliver, member for member.
    for (const member of ['f_key', 'f_note']) {
      expect(rowOf(state, member)?.value).toEqual({ kind: 'value', value: exportedRow?.[member] });
    }
    expect(exportedRow).not.toHaveProperty('f_masked');
    // The container value is the only entry that states neither the row nor a partial record.
    expect(row?.value.kind).toBe('withheld');
  });

  it('states the same answer through the engine and one row binding', () => {
    const engine = createEngine(schema(), { input: input(), ports: {} });

    expect(engine.getField('f_note', 'r1').value).toEqual({ kind: 'value', value: NOTE });
    expect(engine.getField('f_masked', 'r1').value).toEqual({
      kind: 'withheld',
      reason: 'masked',
    });
    expect(engine.getField('f_rows', 'r1').value.kind).toBe('withheld');
    expect(canonicalizeRestricted(engine.getFormState())).not.toContain(SECRET);
    expect(engine.exportSubmission()['f_rows']).toEqual([{ f_key: 'r1', f_note: NOTE }]);
  });

  it('still withholds a member whose own row is restricted, and spells no value', () => {
    // A projection that answers one member only per row has no field-wide answer, so the
    // declaration reads fail-closed as hidden. The export keeps the readable row-1 cell; the
    // derived state states no restricted value either way.
    const scoped: EvaluationInput = {
      values: {
        f_rows: [
          { f_key: 'r1', f_note: 'first', f_masked: 'open' },
          { f_key: 'r2', f_note: SECRET, f_masked: 'open' },
        ],
      },
      access: [{ fieldId: 'f_note', rowKey: 'r2', access: 'hidden' }],
    };
    const state = describeFormState(schema(), scoped, {});
    expect(canonicalizeRestricted(state)).not.toContain(SECRET);
    expect(exportSubmission(schema(), scoped, {})['f_rows']).toEqual([
      { f_key: 'r1', f_note: 'first', f_masked: 'open' },
      { f_key: 'r2', f_masked: 'open' },
    ]);
  });
});

describe('per-row visibility and subscriber notifications', () => {
  it('marks only the per-row hidden binding invisible while keeping sibling rows visible', () => {
    const engine = createEngine(schema(), {
      input: {
        values: {
          f_rows: [
            { f_key: 'r1', f_note: 'first', f_masked: 'open' },
            { f_key: 'r2', f_note: SECRET, f_masked: 'open' },
          ],
        },
        access: [
          { fieldId: 'f_rows', access: 'read_write' },
          { fieldId: 'f_key', access: 'read_write' },
          { fieldId: 'f_note', access: 'read_write' },
          { fieldId: 'f_masked', access: 'read_write' },
          { fieldId: 'f_note', rowKey: 'r2', access: 'hidden' },
        ],
      },
      ports: {},
    });

    const visibleRow = engine.getField('f_note', 'r1');
    const hiddenRow = engine.getField('f_note', 'r2');

    expect(visibleRow.visible).toBe(true);
    expect(visibleRow.access).toBe('read_write');
    expect(visibleRow.value).toEqual({ kind: 'value', value: 'first' });

    expect(hiddenRow.visible).toBe(false);
    expect(hiddenRow.access).toBe('hidden');
    expect(hiddenRow.value).toEqual({ kind: 'withheld', reason: 'hidden' });
    expect(engine.explainField('f_note', 'r2').witness.visible).toBe(false);
  });

  it('hides only the restricted row for a nested record member inside a repeating row', () => {
    const nestedRecordSchema: CompiledSchema = {
      schemaId: 'row_nested_record_visibility',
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
              fieldId: 'f_inner',
              primitive: 'record',
              fields: [{ fieldId: 'f_leaf', primitive: 'string', control: 'text' }],
            },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_leaf_required',
          kind: 'required',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_leaf',
          severity: 'block',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: true },
        },
      ],
    };

    const engine = createEngine(nestedRecordSchema, {
      input: {
        values: {
          f_rows: [
            { f_key: 'r1', f_inner: { f_leaf: SECRET } },
            { f_key: 'r2', f_inner: { f_leaf: 'visible-leaf' } },
          ],
        },
        access: [
          { fieldId: 'f_rows', access: 'read_write' },
          { fieldId: 'f_key', access: 'read_write' },
          { fieldId: 'f_inner', access: 'read_write' },
          { fieldId: 'f_leaf', access: 'read_write' },
          { fieldId: 'f_inner', rowKey: 'r1', access: 'hidden' },
        ],
      },
      ports: {},
    });

    expect(engine.getField('f_inner', 'r1')).toMatchObject({
      visible: false,
      access: 'hidden',
      value: { kind: 'withheld', reason: 'hidden' },
      fillable: false,
    });
    expect(engine.getField('f_leaf', 'r1')).toMatchObject({
      visible: false,
      access: 'hidden',
      value: { kind: 'withheld', reason: 'hidden' },
      fillable: false,
    });
    expect(engine.getField('f_inner', 'r2')).toMatchObject({
      visible: true,
      access: 'read_write',
      value: { kind: 'value', value: { f_leaf: 'visible-leaf' } },
      fillable: true,
    });
    expect(engine.getField('f_leaf', 'r2')).toMatchObject({
      visible: true,
      access: 'read_write',
      value: { kind: 'value', value: 'visible-leaf' },
      fillable: true,
    });
    expect(engine.explainField('f_inner', 'r1').witness.visible).toBe(false);
    expect(engine.explainField('f_inner', 'r2').witness.visible).toBe(true);
    expect(engine.explainField('f_leaf', 'r1').witness.visible).toBe(false);
    expect(engine.explainField('f_leaf', 'r2').witness.visible).toBe(true);
    expect(canonicalizeRestricted(engine.getFormState())).not.toContain(SECRET);

    // Per-row hidden record denies writes to its hidden row leaf while allowing sibling row edits.
    expect(engine.setValue({ fieldId: 'f_leaf', rowKey: 'r1' }, 'blocked', 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
    });
    expect(engine.setValue({ fieldId: 'f_leaf', rowKey: 'r2' }, 'updated', 'user').outcome).toBe(
      'committed',
    );
    expect(engine.exportSubmission()['f_rows']).toEqual([
      { f_key: 'r1' },
      { f_key: 'r2', f_inner: { f_leaf: 'updated' } },
    ]);

    // Missing required leaf in hidden row r1 does not block readiness, while r2 remains enforced.
    const missingInHiddenRow = describeFormState(
      nestedRecordSchema,
      {
        values: {
          f_rows: [{ f_key: 'r1' }, { f_key: 'r2', f_inner: { f_leaf: 'present' } }],
        },
        access: [
          { fieldId: 'f_rows', access: 'read_write' },
          { fieldId: 'f_key', access: 'read_write' },
          { fieldId: 'f_inner', access: 'read_write' },
          { fieldId: 'f_leaf', access: 'read_write' },
          { fieldId: 'f_inner', rowKey: 'r1', access: 'hidden' },
        ],
      },
      {},
    );
    expect(missingInHiddenRow.verdict).toBe('SUBMIT');
    expect(missingInHiddenRow.blockers).toEqual([]);
    expect(missingInHiddenRow.hasDeferredChecks).toBe(false);
  });

  it('notifies read-only row subscribers when a field-level visibility rule toggles', () => {
    const conditionalSchema: CompiledSchema = {
      schemaId: 'row_member_conditional_visibility',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_show', primitive: 'boolean', control: 'checkbox' }, ...FIELDS],
      rules: [
        {
          ruleId: 'r_note_visible',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_note',
          evaluateOn: 'client',
          expr: { kind: 'path', path: 'f_show' },
        },
      ],
    };
    const engine = createEngine(conditionalSchema, {
      input: {
        values: {
          f_show: false,
          f_rows: [{ f_key: 'r1', f_note: 'first', f_masked: 'open' }],
        },
        access: [
          { fieldId: 'f_show', access: 'read_write' },
          { fieldId: 'f_rows', access: 'read_write' },
          { fieldId: 'f_key', access: 'read_write' },
          { fieldId: 'f_note', access: 'read_only' },
          { fieldId: 'f_masked', access: 'read_write' },
        ],
      },
      ports: {},
    });

    let notifications = 0;
    const unsubscribe = engine.subscribe('f_note', 'r1', () => {
      notifications += 1;
    });
    expect(engine.getField('f_note', 'r1').visible).toBe(false);

    engine.setValue({ fieldId: 'f_show' }, true, 'user');
    expect(notifications).toBe(1);
    expect(engine.getField('f_note', 'r1').visible).toBe(true);

    engine.setValue({ fieldId: 'f_show' }, false, 'user');
    expect(notifications).toBe(2);
    expect(engine.getField('f_note', 'r1').visible).toBe(false);
    unsubscribe();
  });
});

describe('per-row hidden bindings are excluded from readiness', () => {
  const BASE_ACCESS = [
    { fieldId: 'f_rows', access: 'read_write' },
    { fieldId: 'f_key', access: 'read_write' },
    { fieldId: 'f_note', access: 'read_write' },
    { fieldId: 'f_masked', access: 'read_write' },
  ] as const;

  it('drops a decided blocking item validate when only the failing row is hidden', () => {
    const validatedSchema: CompiledSchema = {
      ...schema(),
      schemaId: 'row_member_hidden_validate',
      rules: [
        {
          ruleId: 'r_first_row_only',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_note',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.first_row_only',
          expr: {
            kind: 'compare',
            op: '==',
            args: [
              { kind: 'path', path: '$it.f_key' },
              { kind: 'literal', domain: 'string', value: 'r1' },
            ],
          },
        },
      ],
    };
    const values = {
      f_rows: [
        { f_key: 'r1', f_note: 'ok', f_masked: 'open' },
        { f_key: 'r2', f_note: 'bad', f_masked: 'open' },
      ],
    };

    const readable = describeFormState(validatedSchema, { values, access: [...BASE_ACCESS] }, {});
    expect(readable.verdict).toBe('BLOCKED');
    expect(readable.blockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_first_row_only',
        fieldId: 'f_note',
        rowKey: 'r2',
        messageKey: 'validate.first_row_only',
      },
    ]);

    const hidden = describeFormState(
      validatedSchema,
      {
        values,
        access: [...BASE_ACCESS, { fieldId: 'f_note', rowKey: 'r2', access: 'hidden' }],
      },
      {},
    );
    expect(hidden.verdict).toBe('SUBMIT');
    expect(hidden.ready).toBe(true);
    expect(hidden.blockers).toEqual([]);
  });

  it('does not leak missing, undetermined, or deferred requirement status from a hidden row', () => {
    const requiredSchema: CompiledSchema = {
      ...schema(),
      schemaId: 'row_member_hidden_required',
      rules: [
        {
          ruleId: 'r_note_required',
          kind: 'required',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_note',
          severity: 'block',
          evaluateOn: 'client',
          // Depends on a nullable sibling (`f_masked`) so an absent sibling leaves the
          // requirement condition `UNKNOWN` on that row.
          expr: {
            kind: 'compare',
            op: '==',
            args: [
              { kind: 'path', path: '$it.f_masked' },
              { kind: 'literal', domain: 'string', value: 'require' },
            ],
          },
        },
      ],
    };

    // Case 1: required holds on row 2 and its value is absent (missing while readable, deferred
    // while hidden because hidden rows are unfillable). Neither may leak when row 2 is hidden.
    const absentValues = {
      f_rows: [
        { f_key: 'r1', f_note: 'present', f_masked: 'require' },
        { f_key: 'r2', f_masked: 'require' },
      ],
    };
    const readableAbsent = describeFormState(
      requiredSchema,
      { values: absentValues, access: [...BASE_ACCESS] },
      {},
    );
    expect(readableAbsent.verdict).toBe('BLOCKED');
    expect(readableAbsent.blockers.map((blocker) => blocker.kind)).toEqual(['required']);

    const hiddenAbsent = describeFormState(
      requiredSchema,
      {
        values: absentValues,
        access: [...BASE_ACCESS, { fieldId: 'f_note', rowKey: 'r2', access: 'hidden' }],
      },
      {},
    );
    const hiddenNoteField = hiddenAbsent.fields.find((field) => field.fieldId === 'f_note');
    expect(hiddenNoteField?.missingRequired).toBe('satisfied');
    expect(hiddenAbsent.verdict).toBe('SUBMIT');
    expect(hiddenAbsent.blockers).toEqual([]);
    expect(hiddenAbsent.undeterminedChecks).toEqual([]);
    expect(hiddenAbsent.hasDeferredChecks).toBe(false);

    // Case 2: required condition is UNKNOWN on row 2 (absent `f_masked`). While readable,
    // readiness is UNDETERMINED; while row 2 is hidden, readiness stays SUBMIT with no check.
    const unknownConditionValues = {
      f_rows: [
        { f_key: 'r1', f_note: 'present', f_masked: 'require' },
        { f_key: 'r2', f_note: 'present' },
      ],
    };
    const readableUnknown = describeFormState(
      requiredSchema,
      { values: unknownConditionValues, access: [...BASE_ACCESS] },
      {},
    );
    expect(readableUnknown.verdict).toBe('UNDETERMINED');
    expect(readableUnknown.undeterminedChecks).toContainEqual({
      kind: 'required',
      fieldId: 'f_note',
      rowKey: 'r2',
    });

    const hiddenUnknown = describeFormState(
      requiredSchema,
      {
        values: unknownConditionValues,
        access: [...BASE_ACCESS, { fieldId: 'f_note', rowKey: 'r2', access: 'hidden' }],
      },
      {},
    );
    expect(hiddenUnknown.verdict).toBe('SUBMIT');
    expect(hiddenUnknown.undeterminedChecks).toEqual([]);
    expect(hiddenUnknown.fields.find((field) => field.fieldId === 'f_note')?.missingRequired).toBe(
      'satisfied',
    );
  });

  it('excludes per-row hidden undetermined checks and computations while preserving visible rows', () => {
    const undecidedSchema: CompiledSchema = {
      ...schema(),
      schemaId: 'row_member_hidden_undetermined',
      rules: [
        {
          ruleId: 'r_note_matches_masked',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_note',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.matches',
          expr: {
            kind: 'compare',
            op: '==',
            args: [
              { kind: 'path', path: '$it.f_masked' },
              { kind: 'literal', domain: 'string', value: 'ok' },
            ],
          },
        },
        {
          ruleId: 'r_compute_note',
          kind: 'compute',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_note',
          evaluateOn: 'client',
          expr: { kind: 'path', path: '$it.f_masked' },
        },
      ],
    };
    const values = {
      f_rows: [{ f_key: 'r1', f_masked: 'ok' }, { f_key: 'r2' }],
    };

    const readable = describeFormState(undecidedSchema, { values, access: [...BASE_ACCESS] }, {});
    expect(readable.verdict).toBe('UNDETERMINED');
    expect(readable.undeterminedChecks).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_note_matches_masked',
        fieldId: 'f_note',
        rowKey: 'r2',
        messageKey: 'validate.matches',
      },
    ]);
    expect(readable.undeterminedComputations).toEqual([{ fieldId: 'f_note', rowKey: 'r2' }]);

    const hidden = describeFormState(
      undecidedSchema,
      {
        values,
        access: [...BASE_ACCESS, { fieldId: 'f_note', rowKey: 'r2', access: 'hidden' }],
      },
      {},
    );
    expect(hidden.verdict).toBe('SUBMIT');
    expect(hidden.undeterminedChecks).toEqual([]);
    expect(hidden.undeterminedComputations).toEqual([]);
  });

  it('excludes held unavailable option blockers on a per-row hidden member', () => {
    const optionSchema: CompiledSchema = {
      schemaId: 'row_member_hidden_unavailable_option',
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
              fieldId: 'f_tier',
              primitive: 'string',
              control: 'select',
              options: [
                {
                  code: 'pro',
                  labelKey: 'tier.pro',
                  availableWhen: {
                    kind: 'compare',
                    op: '==',
                    args: [
                      { kind: 'path', path: '$it.f_key' },
                      { kind: 'literal', domain: 'string', value: 'r1' },
                    ],
                  },
                  unavailableMessageKey: 'tier.pro_unavailable',
                },
                { code: 'basic', labelKey: 'tier.basic' },
              ],
            },
          ],
        },
      ],
    };
    const values = {
      f_rows: [
        { f_key: 'r1', f_tier: 'pro' },
        { f_key: 'r2', f_tier: 'pro' },
      ],
    };
    const access = [
      { fieldId: 'f_rows', access: 'read_write' as const },
      { fieldId: 'f_key', access: 'read_write' as const },
      { fieldId: 'f_tier', access: 'read_write' as const },
    ];

    const readable = describeFormState(optionSchema, { values, access }, {});
    expect(readable.verdict).toBe('BLOCKED');
    expect(readable.blockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_tier',
        rowKey: 'r2',
        code: 'pro',
        messageKey: 'tier.pro_unavailable',
      },
    ]);

    const hidden = describeFormState(
      optionSchema,
      {
        values,
        access: [...access, { fieldId: 'f_tier', rowKey: 'r2', access: 'hidden' }],
      },
      {},
    );
    expect(hidden.verdict).toBe('SUBMIT');
    expect(hidden.blockers).toEqual([]);
    expect(hidden.undeterminedChecks).toEqual([]);
  });

  it('excludes declared value refusal blockers on a per-row hidden member', () => {
    const refusalSchema: CompiledSchema = {
      schemaId: 'row_member_hidden_value_refusal',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_weight', primitive: 'quantity', control: 'quantity', units: ['kg'] },
          ],
        },
      ],
    };
    const values = {
      f_rows: [
        { f_key: 'r1', f_weight: { value: '5', unit: 'kg' } },
        { f_key: 'r2', f_weight: { value: '5', unit: 'lb' } },
      ],
    };
    const access = [
      { fieldId: 'f_rows', access: 'read_write' as const },
      { fieldId: 'f_key', access: 'read_write' as const },
      { fieldId: 'f_weight', access: 'read_write' as const },
    ];

    const readable = describeFormState(refusalSchema, { values, access }, {});
    expect(readable.verdict).toBe('BLOCKED');
    expect(readable.blockers).toContainEqual({
      kind: 'invalidOption',
      fieldId: 'f_weight',
      rowKey: 'r2',
      path: '$.values.f_weight.unit',
    });

    const hidden = describeFormState(
      refusalSchema,
      {
        values,
        access: [...access, { fieldId: 'f_weight', rowKey: 'r2', access: 'hidden' }],
      },
      {},
    );
    expect(hidden.verdict).toBe('SUBMIT');
    expect(hidden.blockers).toEqual([]);
  });

  it('excludes item-scoped block rules raising ENGINE_ERROR on a per-row hidden member', () => {
    const engineErrorSchema: CompiledSchema = {
      schemaId: 'row_member_hidden_engine_error',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_num', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_qty_bad_call',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_qty',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.qty_bad_call',
          // Reads readable sibling `f_num` so `ENGINE_ERROR` still fires when `f_qty@r2` is hidden.
          expr: {
            kind: 'if',
            args: [
              {
                kind: 'compare',
                op: '==',
                args: [
                  { kind: 'path', path: '$it.f_key' },
                  { kind: 'literal', domain: 'string', value: 'r1' },
                ],
              },
              { kind: 'literal', domain: 'boolean', value: true },
              {
                kind: 'compare',
                op: '>',
                args: [
                  { kind: 'call', op: 'len', args: [{ kind: 'path', path: '$it.f_num' }] },
                  { kind: 'literal', domain: 'integer', value: 0 },
                ],
              },
            ],
          },
        },
      ],
    };
    const values = {
      f_rows: [
        { f_key: 'r1', f_qty: 1, f_num: 1 },
        { f_key: 'r2', f_qty: 2, f_num: 2 },
      ],
    };
    const access = [
      { fieldId: 'f_rows', access: 'read_write' as const },
      { fieldId: 'f_key', access: 'read_write' as const },
      { fieldId: 'f_qty', access: 'read_write' as const },
      { fieldId: 'f_num', access: 'read_write' as const },
    ];

    const readable = describeFormState(engineErrorSchema, { values, access }, {});
    expect(readable.report.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'ENGINE_ERROR', ruleId: 'r_qty_bad_call', rowKey: 'r2' }),
    );
    expect(readable.verdict).toBe('BLOCKED');
    expect(readable.blockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_qty_bad_call',
        fieldId: 'f_qty',
        rowKey: 'r2',
        messageKey: 'validate.qty_bad_call',
      },
    ]);

    const hidden = describeFormState(
      engineErrorSchema,
      {
        values,
        access: [...access, { fieldId: 'f_qty', rowKey: 'r2', access: 'hidden' }],
      },
      {},
    );
    expect(hidden.report.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'ENGINE_ERROR', ruleId: 'r_qty_bad_call', rowKey: 'r2' }),
    );
    expect(hidden.verdict).toBe('SUBMIT');
    expect(hidden.blockers).toEqual([]);
    expect(hidden.undeterminedChecks).toEqual([]);
  });

  it('excludes uncarried item-scoped failures on a hidden addressed row', () => {
    // With only the hidden addressed row failing, no visible row carries the failure message, so
    // `unaddressedItemFailures` walks `report.rules` and must still suppress the hidden row.
    const singleRowSchema: CompiledSchema = {
      ...schema(),
      schemaId: 'row_member_hidden_uncarried_item_failure',
      rules: [
        {
          ruleId: 'r_uncarried_fail',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_note',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.uncarried_fail',
          expr: {
            kind: 'compare',
            op: '==',
            args: [
              { kind: 'path', path: '$it.f_key' },
              { kind: 'literal', domain: 'string', value: 'other' },
            ],
          },
        },
      ],
    };
    const values = {
      f_rows: [{ f_key: 'r1', f_note: 'bad', f_masked: 'open' }],
    };

    const readable = describeFormState(singleRowSchema, { values, access: [...BASE_ACCESS] }, {});
    expect(readable.verdict).toBe('BLOCKED');
    expect(readable.blockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_uncarried_fail',
        fieldId: 'f_note',
        rowKey: 'r1',
        messageKey: 'validate.uncarried_fail',
      },
    ]);

    const hidden = describeFormState(
      singleRowSchema,
      {
        values,
        access: [...BASE_ACCESS, { fieldId: 'f_note', rowKey: 'r1', access: 'hidden' }],
      },
      {},
    );
    expect(hidden.report.rules).toContainEqual(
      expect.objectContaining({ ruleId: 'r_uncarried_fail', rowKey: 'r1', status: 'FAIL' }),
    );
    expect(hidden.verdict).toBe('SUBMIT');
    expect(hidden.blockers).toEqual([]);
  });
});
