import { describe, expect, it } from 'vitest';
import { createEngine } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import type { StoredDraft } from '@azx-pbc/axiom-runtime/cache';
import {
  draftIdOf,
  draftRowKeysOf,
  isUsableDraft,
  resumableRowManifest,
  rowIdScope,
  sessionRowManifest,
} from '../drafts';

/**
 * The draft helpers the cached screen reads before it mounts the form.
 *
 * A draft is one principal's, so its key is scoped by principal as well as by schema. A draft
 * recorded under another schema version never seeds the record, and the row identities a resumed
 * record carries are replayed only where they still reconcile with it. The keys a submit files
 * beside its values are the reading the declaration states for each list: natural keys from the
 * key member, value keys from the items, and assigned keys from the open session, which is the
 * only statement of which row is which after a removal.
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

const NUMERIC_KEYS: CompiledSchema = {
  schemaId: 's_rows',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_measurements',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      fields: [{ fieldId: 'f_code', primitive: 'integer' }],
    },
    { fieldId: 'f_scores', primitive: 'array', items: { primitive: 'integer' } },
  ],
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

const RECORD_ASSIGNED: CompiledSchema = {
  ...ASSIGNED,
  fields: [{ fieldId: 'f_record', primitive: 'record', fields: ASSIGNED.fields }],
};

const CONSTRUCTOR_ASSIGNED: CompiledSchema = {
  ...ASSIGNED,
  fields: [
    {
      fieldId: 'constructor',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [{ fieldId: 'f_text', primitive: 'string' }],
    },
  ],
};

describe('the draft key', () => {
  it('names one stable draft per principal and schema', () => {
    expect(draftIdOf('s_scheduling', 'device:local')).toBe(
      draftIdOf('s_scheduling', 'device:local'),
    );
  });

  it('keeps two principals apart on one store', () => {
    expect(draftIdOf('s_scheduling', 'user:ana')).not.toBe(draftIdOf('s_scheduling', 'user:bo'));
  });

  it("lets no principal spell another principal's draft", () => {
    // A separator a principal could carry would make one person's key read as another's.
    expect(draftIdOf('s_x', 'a/b')).not.toBe(draftIdOf('s_x/a', 'b'));
    expect(draftIdOf('s_x', 'a/b')).not.toContain('a/b/draft');
  });
});

describe('the draft a screen may resume', () => {
  it('resumes a draft recorded under the same schema version', () => {
    expect(isUsableDraft(draft({ f_name: 'Ada' }), 's_rows', 1)).toBe(true);
  });

  it('refuses a draft from another version and an empty draft', () => {
    expect(isUsableDraft(draft({ f_name: 'Ada' }), 's_rows', 2)).toBe(false);
    expect(isUsableDraft(draft({ f_name: 'Ada' }), 's_other', 1)).toBe(false);
    expect(isUsableDraft(draft({}), 's_rows', 1)).toBe(false);
  });
});

describe('the row identities of one open session', () => {
  it('states the assigned lists the session addresses, and no natural ones', () => {
    const addressed: Readonly<Record<string, readonly string[]>> = {
      f_ingredients: ['flour', 'sugar'],
      f_notes: ['note_a', 'note_b'],
    };
    expect(
      sessionRowManifest({ ...ASSIGNED, fields: [...NATURAL.fields, ...ASSIGNED.fields] }, (id) =>
        addressed[id] === undefined ? undefined : [...addressed[id]],
      ),
    ).toEqual({ f_notes: ['note_a', 'note_b'] });
  });

  it('leaves out an assigned list the session addresses no rows for', () => {
    expect(sessionRowManifest(ASSIGNED, () => [])).toEqual({});
    expect(sessionRowManifest(ASSIGNED, () => undefined)).toEqual({});
  });

  it('states an assigned list declared inside a record container', () => {
    expect(
      sessionRowManifest(RECORD_ASSIGNED, (fieldId) =>
        fieldId === 'f_notes' ? ['row_a', 'row_b'] : undefined,
      ),
    ).toEqual({ f_notes: ['row_a', 'row_b'] });
  });

  it('mints a different row-id scope for every opened session', () => {
    const first = rowIdScope('s_rows');
    const second = rowIdScope('s_rows');
    expect(first).not.toBe(second);
    expect(first).toContain('s_rows');
  });
});

describe('the manifest a resumed draft replays', () => {
  const values = { f_notes: [{ f_text: 'one' }, { f_text: 'two' }] };

  it('replays ids that name one row each, in the record order', () => {
    expect(resumableRowManifest(ASSIGNED, values, { f_notes: ['row_a', 'row_b'] })).toEqual({
      f_notes: ['row_a', 'row_b'],
    });
  });

  it('replays nothing when the ids no longer name one row each', () => {
    expect(resumableRowManifest(ASSIGNED, values, { f_notes: ['row_a'] })).toBeUndefined();
    expect(
      resumableRowManifest(ASSIGNED, values, { f_notes: ['row_a', 'row_b', 'row_c'] }),
    ).toBeUndefined();
    expect(resumableRowManifest(ASSIGNED, values, {})).toBeUndefined();
  });

  it('replays nothing for a repeated or a numeric id', () => {
    expect(resumableRowManifest(ASSIGNED, values, { f_notes: ['row_a', 'row_a'] })).toBeUndefined();
    expect(resumableRowManifest(ASSIGNED, values, { f_notes: ['row_a', 7] })).toBeUndefined();
  });

  it.each(['', 'current'])('replays nothing for the invalid assigned id %j', (id) => {
    expect(resumableRowManifest(ASSIGNED, values, { f_notes: ['row_a', id] })).toBeUndefined();
  });

  it('replays an assigned list declared inside a record container', () => {
    expect(
      resumableRowManifest(RECORD_ASSIGNED, { f_record: values }, { f_notes: ['row_a', 'row_b'] }),
    ).toEqual({ f_notes: ['row_a', 'row_b'] });
  });

  it('treats a missing manifest as absent for a field named constructor', () => {
    expect(
      resumableRowManifest(CONSTRUCTOR_ASSIGNED, { constructor: [{ f_text: 'one' }] }, {}),
    ).toBeUndefined();
  });

  it('replays nothing for a list that holds no rows but names ids', () => {
    expect(resumableRowManifest(ASSIGNED, { f_notes: [] }, { f_notes: ['row_a'] })).toBeUndefined();
    expect(resumableRowManifest(ASSIGNED, {}, {})).toBeUndefined();
  });

  it('replays no keys at all for an artifact that mints no row identity', () => {
    expect(
      resumableRowManifest(
        NATURAL,
        { f_ingredients: [{ f_name: 'flour' }] },
        {
          f_ingredients: ['flour'],
        },
      ),
    ).toBeUndefined();
  });
});

describe('the row keys a submission files', () => {
  it('reads natural row keys from the key member', () => {
    expect(
      draftRowKeysOf(NATURAL, { f_ingredients: [{ f_name: 'flour' }, { f_name: 'sugar' }] }, {}),
    ).toEqual({ f_ingredients: ['flour', 'sugar'] });
  });

  it('leaves a natural field out when a row names no key', () => {
    expect(draftRowKeysOf(NATURAL, { f_ingredients: [{ f_name: 'flour' }, {}] }, {})).toEqual({});
  });

  it('reads value keys from the items themselves', () => {
    expect(draftRowKeysOf(VALUE_KEYED, { f_tags: ['red', 'blue'] }, {})).toEqual({
      f_tags: ['red', 'blue'],
    });
  });

  it('derives numeric natural and value keys rather than replaying assigned ids', () => {
    expect(
      draftRowKeysOf(
        NUMERIC_KEYS,
        { f_measurements: [{ f_code: 7 }], f_scores: [2, 4] },
        { f_measurements: ['stale'], f_scores: ['stale'] },
      ),
    ).toEqual({ f_measurements: [7], f_scores: [2, 4] });
  });

  it('files the identity of each submitted row from the open session', () => {
    const values = { f_notes: [{ f_text: 'one' }, { f_text: 'two' }] };
    expect(draftRowKeysOf(ASSIGNED, values, { f_notes: ['row_a', 'row_b'] })).toEqual({
      f_notes: ['row_a', 'row_b'],
    });
  });

  it('keeps a surviving row and an added row apart after a removal and an addition', () => {
    // One session, opened over the rows a draft resumed: the first row is removed and a third is
    // added, so the list holds two rows again. The ids come from the session's own answer, which
    // is the only statement of which row is which; a length check would have paired the submitted
    // rows back onto `row_a` and `row_b`.
    let minted = 0;
    const engine = createEngine(ASSIGNED, {
      input: {
        values: { f_notes: [{ f_text: 'one' }, { f_text: 'two' }] },
        access: [
          { fieldId: 'f_notes', access: 'read_write' },
          { fieldId: 'f_text', access: 'read_write' },
        ],
      },
      identity: { f_notes: ['row_a', 'row_b'] },
      ports: {
        idFactory: () => {
          minted += 1;
          return `minted_${String(minted)}`;
        },
      },
    });
    engine.remove('f_notes', 'row_a', 'user');
    engine.append('f_notes', { f_text: 'three' }, 'user');

    const live = sessionRowManifest(
      ASSIGNED,
      (fieldId) => engine.getField(fieldId).addressableRows,
    );
    expect(live).toEqual({ f_notes: ['row_b', 'minted_1'] });
    expect(draftRowKeysOf(ASSIGNED, engine.values(), live)).toEqual({
      f_notes: ['row_b', 'minted_1'],
    });
  });

  it('leaves out an assigned field whose ids no longer name one row each', () => {
    const values = { f_notes: [{ f_text: 'one' }, { f_text: 'two' }] };
    expect(draftRowKeysOf(ASSIGNED, values, { f_notes: ['row_a'] })).toEqual({});
    expect(draftRowKeysOf(ASSIGNED, values, {})).toEqual({});
  });

  it('does not read an inherited manifest for a field named constructor', () => {
    expect(draftRowKeysOf(CONSTRUCTOR_ASSIGNED, { constructor: [{ f_text: 'one' }] }, {})).toEqual(
      {},
    );
  });

  it('files no keys for an empty array', () => {
    expect(draftRowKeysOf(NATURAL, { f_ingredients: [] }, {})).toEqual({});
  });
});
