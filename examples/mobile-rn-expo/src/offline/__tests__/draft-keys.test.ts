import { describe, expect, it } from 'vitest';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import type { StoredDraft } from '@azx-pbc/axiom-runtime/cache';
import { draftIdOf, draftRowKeysOf, isUsableDraft } from '../drafts';

/**
 * The draft helpers the cached screen reads before it mounts the form.
 *
 * A draft recorded under another schema version never seeds the record, and the keys a submit
 * files beside its values are the declaration's own reading of the rows: natural keys from the
 * key member, value keys from the items, and assigned keys from the held manifest only while it
 * still names exactly one id per submitted row.
 */

function draft(values: Readonly<Record<string, unknown>>): StoredDraft {
  return {
    draftId: 's_rows_draft',
    schemaId: 's_rows',
    schemaVersion: 1,
    values,
    rowKeys: {},
    updatedAt: '2026-09-01T09:00:00.000Z',
  };
}

const NATURAL: CompiledSchema = {
  schemaId: 's_rows',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_ingredients',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_name' },
      fields: [
        { fieldId: 'f_name', primitive: 'string' },
        { fieldId: 'f_qty', primitive: 'integer' },
      ],
    },
  ],
};

const VALUE_KEYED: CompiledSchema = {
  schemaId: 's_rows',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_tags', primitive: 'array', items: { primitive: 'string' } }],
};

const ASSIGNED: CompiledSchema = {
  schemaId: 's_rows',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_notes',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [{ fieldId: 'f_text', primitive: 'string' }],
    },
  ],
};

describe('the cached draft helpers', () => {
  it('names one stable draft id per schema', () => {
    expect(draftIdOf('s_scheduling')).toBe('s_scheduling_draft');
  });

  it('resumes a draft recorded under the same schema version', () => {
    expect(isUsableDraft(draft({ f_name: 'Ada' }), 's_rows', 1)).toBe(true);
  });

  it('refuses a draft from another version and an empty draft', () => {
    expect(isUsableDraft(draft({ f_name: 'Ada' }), 's_rows', 2)).toBe(false);
    expect(isUsableDraft(draft({ f_name: 'Ada' }), 's_other', 1)).toBe(false);
    expect(isUsableDraft(draft({}), 's_rows', 1)).toBe(false);
  });

  it('reads natural row keys from the key member', () => {
    expect(
      draftRowKeysOf(
        NATURAL,
        { f_ingredients: [{ f_name: 'flour' }, { f_name: 'sugar' }] },
        undefined,
      ),
    ).toEqual({ f_ingredients: ['flour', 'sugar'] });
  });

  it('leaves a natural field out when a row names no key', () => {
    expect(
      draftRowKeysOf(NATURAL, { f_ingredients: [{ f_name: 'flour' }, {}] }, undefined),
    ).toEqual({});
  });

  it('reads value keys from the items themselves', () => {
    expect(draftRowKeysOf(VALUE_KEYED, { f_tags: ['red', 'blue'] }, undefined)).toEqual({
      f_tags: ['red', 'blue'],
    });
  });

  it('reuses an assigned manifest only while it names one row each', () => {
    const values = { f_notes: [{ f_text: 'one' }, { f_text: 'two' }] };
    expect(draftRowKeysOf(ASSIGNED, values, { f_notes: ['row_a', 'row_b'] })).toEqual({
      f_notes: ['row_a', 'row_b'],
    });
    expect(draftRowKeysOf(ASSIGNED, values, { f_notes: ['row_a'] })).toEqual({});
    expect(draftRowKeysOf(ASSIGNED, values, undefined)).toEqual({});
  });

  it('files no keys for an empty array', () => {
    expect(draftRowKeysOf(NATURAL, { f_ingredients: [] }, undefined)).toEqual({});
  });
});
