import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createEngine, SessionRefusedError } from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';

/**
 * `SessionIdentity`: an assigned array's manifest is the sole authority for order, and a
 * structural operation moves the values and the manifest in one commit so `values[i]` and
 * `manifest.rowIds[i]` can never disagree.
 */

const RANK: CompiledField = {
  fieldId: 'f_rank',
  primitive: 'array',
  control: 'rank',
  items: { primitive: 'string' },
  rowKey: { mode: 'assigned' },
};

const COMPILED: CompiledSchema = {
  schemaId: 'test_engine_identity',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [RANK],
  rules: [],
};

const OPEN = { accessVersion: 1, defaultAccess: 'read_write' as const, rules: [] };

/** A deterministic factory, so the ids a session mints are the ones this test can model. */
function factory(): () => string {
  let next = 0;
  return () => {
    next += 1;
    return `id${String(next)}`;
  };
}

function open(items: readonly string[]) {
  return createEngine(COMPILED, {
    input: { values: { f_rank: items }, overlay: OPEN },
    ports: { idFactory: factory() },
  });
}

/** The committed values of the array, which the manifest must stay aligned with. */
function valuesOf(session: ReturnType<typeof open>): readonly WireValue[] {
  const value = session.values()['f_rank'];
  return Array.isArray(value) ? value : [];
}

/** The row ids the derivation addresses, in committed order. */
function rowIdsOf(session: ReturnType<typeof open>): readonly (string | number)[] {
  const field = session.getFormState().fields.find((entry) => entry.fieldId === 'f_rank');
  return field?.addressableRows ?? [];
}

/** One row's delivered value, when it has one. */
function rowValueOf(
  session: ReturnType<typeof open>,
  rowId: string | number,
): WireValue | undefined {
  const field = session.getField('f_rank', rowId);
  return field.value.kind === 'value' ? field.value.value : undefined;
}

describe('SessionIdentity', () => {
  it('refuses an assigned array without an id factory', () => {
    expect(() =>
      createEngine(COMPILED, { input: { values: { f_rank: [] }, overlay: OPEN }, ports: {} }),
    ).toThrow(SessionRefusedError);
    try {
      createEngine(COMPILED, { input: { values: { f_rank: [] }, overlay: OPEN }, ports: {} });
    } catch (error) {
      expect(error).toBeInstanceOf(SessionRefusedError);
      expect((error as SessionRefusedError).refusal).toMatchObject({
        outcome: 'refused',
        code: 'ID_FACTORY_REQUIRED',
        fieldId: 'f_rank',
      });
    }
  });

  it('moves the values and the manifest together across every structural operation', () => {
    const session = open(['a', 'b']);
    const [first, second] = rowIdsOf(session);
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(session.append('f_rank', 'c', 'user').outcome).toBe('committed');
    expect(session.insert('f_rank', 0, 'z', 'user').outcome).toBe('committed');
    expect(valuesOf(session)).toEqual(['z', 'a', 'b', 'c']);
    expect(rowIdsOf(session)).toHaveLength(4);
    expect(session.remove('f_rank', first ?? '', 'user').outcome).toBe('committed');
    expect(valuesOf(session)).toEqual(['z', 'b', 'c']);
    expect(rowIdsOf(session)).toEqual([rowIdsOf(session)[0], second, rowIdsOf(session)[2]]);
    const ids = rowIdsOf(session);
    expect(session.moveRow('f_rank', ids[2] ?? '', 0, 'user').outcome).toBe('committed');
    expect(valuesOf(session)).toEqual(['c', 'z', 'b']);
    expect(rowIdsOf(session)).toEqual([ids[2], ids[0], ids[1]]);
    // The position-addressed move is the same primitive: it resolves the row first.
    expect(session.move('f_rank', 0, 2, 'user').outcome).toBe('committed');
    expect(valuesOf(session)).toEqual(['z', 'b', 'c']);
    expect(rowIdsOf(session)).toEqual([ids[0], ids[1], ids[2]]);
    expect(session.move('f_rank', 9, 0, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ROW_INDEX_OUT_OF_RANGE',
      fieldId: 'f_rank',
      operationIndex: 0,
    });
  });

  it('states the new ordered identity in one structural patch', () => {
    const session = open(['a', 'b']);
    const outcome = session.append('f_rank', 'c', 'user');
    expect(outcome.outcome).toBe('committed');
    if (outcome.outcome !== 'committed') return;
    const ids = rowIdsOf(session);
    expect(outcome.patches).toContainEqual({
      kind: 'structure',
      fieldId: 'f_rank',
      rowIds: ids,
      values: ['a', 'b', 'c'],
    });
    // A row is removed by the operation that moves the manifest with it, never by clearing
    // one element of the list.
    expect(session.removeValue({ fieldId: 'f_rank', rowKey: ids[0] ?? '' }, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ROW_UNADDRESSABLE',
      fieldId: 'f_rank',
    });
  });

  it('reports duplicate value identities as session refusals at open and hydrate', () => {
    const choices: CompiledField = {
      fieldId: 'f_choices',
      primitive: 'array',
      control: 'multiselect',
      items: { primitive: 'string' },
      options: [{ code: 'a', labelKey: 'a' }],
    };
    const compiled: CompiledSchema = { ...COMPILED, fields: [choices] };
    const duplicate = { f_choices: ['a', 'a'] };
    try {
      createEngine(compiled, { input: { values: duplicate, overlay: OPEN }, ports: {} });
      throw new Error('the duplicate session opened');
    } catch (error) {
      expect(error).toBeInstanceOf(SessionRefusedError);
      expect((error as SessionRefusedError).refusal).toMatchObject({
        code: 'ROW_KEY_DUPLICATE',
        fieldId: 'f_choices',
        rowKey: 'a',
      });
    }
    const session = createEngine(compiled, {
      input: { values: { f_choices: ['a'] }, overlay: OPEN },
      ports: {},
    });
    expect(session.hydrate(duplicate)).toMatchObject({
      outcome: 'refused',
      code: 'ROW_KEY_DUPLICATE',
      fieldId: 'f_choices',
      rowKey: 'a',
    });
  });

  it('refuses a value write that would break a row-identified array', () => {
    const natural: CompiledField = {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_id' },
      fields: [
        { fieldId: 'f_id', primitive: 'string', control: 'text' },
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      ],
    };
    const valueIdentified: CompiledField = {
      fieldId: 'f_tags',
      primitive: 'array',
      items: { primitive: 'string' },
      control: 'multiselect',
      options: [
        { code: 'a', labelKey: 'a' },
        { code: 'b', labelKey: 'b' },
      ],
    };
    const compiled: CompiledSchema = {
      ...COMPILED,
      fields: [natural, valueIdentified],
    };
    const session = createEngine(compiled, {
      input: {
        values: {
          f_rows: [
            { f_id: 'r0', f_qty: 1 },
            { f_id: 'r1', f_qty: 2 },
          ],
          f_tags: ['a', 'b'],
        },
        overlay: OPEN,
      },
      ports: {},
    });
    const before = JSON.stringify(session.values());
    // Clearing the key member leaves the row with no identity.
    expect(session.setValue({ fieldId: 'f_id', rowKey: 'r1' }, null, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_rows',
    });
    // Giving two rows one key identifies neither.
    expect(session.setValue({ fieldId: 'f_id', rowKey: 'r1' }, 'r0', 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ROW_KEY_DUPLICATE',
      fieldId: 'f_rows',
      rowKey: 'r0',
    });
    // The item value *is* the identity of a value-identified array.
    expect(session.setValue({ fieldId: 'f_tags', rowKey: 'b' }, 'a', 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ROW_KEY_DUPLICATE',
      fieldId: 'f_tags',
      rowKey: 'a',
    });
    // A row key no row holds is not matched to a neighbour.
    expect(session.setValue({ fieldId: 'f_id', rowKey: 'nope' }, 'r9', 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ROW_KEY_NOT_FOUND',
      fieldId: 'f_rows',
      rowKey: 'nope',
    });
    expect(session.setNull({ fieldId: 'f_tags', rowKey: 'b' }, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_tags',
    });
    expect(JSON.stringify(session.values())).toBe(before);
  });

  it('keeps a value edit from re-identifying any row', () => {
    const session = open(['a', 'b', 'c']);
    const before = [...rowIdsOf(session)];
    const field = session.getFormState().fields.find((entry) => entry.fieldId === 'f_rank');
    expect(field?.rows?.map((row) => row.value)).toEqual([
      { kind: 'value', value: 'a' },
      { kind: 'value', value: 'b' },
      { kind: 'value', value: 'c' },
    ]);
    expect(
      session.setValue({ fieldId: 'f_rank', rowKey: before[1] ?? '' }, 'b', 'user').outcome,
    ).toBe('committed');
    expect(rowIdsOf(session)).toEqual(before);
  });

  it('leaves a hydrated payload without a manifest unsupported rather than guessing', () => {
    const session = open([]);
    expect(session.hydrate({ f_rank: ['a', 'b'] }).outcome).toBe('committed');
    const field = session.getFormState().fields.find((entry) => entry.fieldId === 'f_rank');
    expect(field?.rowAddressing).toBe('unsupported');
    expect(field?.rows ?? []).toEqual([]);
    expect(session.setValue({ fieldId: 'f_rank', rowKey: 'id1' }, 'x', 'user')).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_rank',
    });
    expect(session.hydrate({ f_rank: ['a', 'b'] }, { f_rank: ['id9', 'id8'] }).outcome).toBe(
      'committed',
    );
    expect(rowIdsOf(session)).toEqual(['id9', 'id8']);
    expect(session.hydrate({ f_rank: ['a'] }, { f_rank: ['id1', 'id1'] })).toMatchObject({
      outcome: 'refused',
      code: 'ROW_KEY_DUPLICATE',
      fieldId: 'f_rank',
      rowKey: 'id1',
    });
  });

  it('refuses a structural operation the container access does not permit', () => {
    const session = createEngine(COMPILED, {
      input: {
        values: { f_rank: ['a'] },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_rank', access: 'read_only' }],
        },
      },
      ports: { idFactory: factory() },
    });
    expect(session.append('f_rank', 'b', 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_rank',
    });
    expect(valuesOf(session)).toEqual(['a']);
    expect(session.insert('f_rank', 5, 'b', 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
    });
  });

  it('refuses duplicate ids a host factory mints at open', () => {
    expect(() =>
      createEngine(COMPILED, {
        input: { values: { f_rank: ['a', 'b'] }, overlay: OPEN },
        ports: { idFactory: () => 'same' },
      }),
    ).toThrow(SessionRefusedError);
    try {
      createEngine(COMPILED, {
        input: { values: { f_rank: ['a', 'b'] }, overlay: OPEN },
        ports: { idFactory: () => 'same' },
      });
    } catch (error) {
      expect(error).toBeInstanceOf(SessionRefusedError);
      expect((error as SessionRefusedError).refusal).toMatchObject({
        code: 'ROW_KEY_DUPLICATE',
        fieldId: 'f_rank',
        rowKey: 'same',
      });
    }
  });

  it('refuses a duplicate id a host factory mints on append without changing the row', () => {
    const session = createEngine(COMPILED, {
      input: { values: { f_rank: [] }, overlay: OPEN },
      ports: { idFactory: () => 'same' },
    });
    expect(session.append('f_rank', 'a', 'user').outcome).toBe('committed');
    const before = session.values();
    expect(session.append('f_rank', 'b', 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ROW_KEY_DUPLICATE',
      fieldId: 'f_rank',
      rowKey: 'same',
    });
    expect(session.values()).toEqual(before);
    expect(rowIdsOf(session)).toEqual(['same']);
  });

  it('treats moving a row to its own position as no change', () => {
    const session = open(['a', 'b']);
    const [first] = rowIdsOf(session);
    const outcome = session.moveRow('f_rank', first ?? '', 0, 'user');
    expect(outcome).toEqual({ outcome: 'committed', patches: [] });
    expect(session.lastPass().notified).toEqual([]);
  });

  it('refuses a fractional or NaN array position', () => {
    const inserted = open(['a', 'b']);
    expect(inserted.insert('f_rank', Number.NaN, 'x', 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ROW_INDEX_OUT_OF_RANGE',
      index: Number.NaN,
    });
    expect(valuesOf(inserted)).toEqual(['a', 'b']);
    const moved = open(['a', 'b']);
    const [first] = rowIdsOf(moved);
    expect(moved.moveRow('f_rank', first ?? '', 0.5, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ROW_INDEX_OUT_OF_RANGE',
      index: 0.5,
    });
    expect(valuesOf(moved)).toEqual(['a', 'b']);
  });

  it('evaluates item rules against host-assigned row identities', () => {
    const rows: CompiledField = {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_line', primitive: 'integer', control: 'integer' },
      ],
    };
    const compiled: CompiledSchema = {
      ...COMPILED,
      fields: [rows],
      rules: [
        {
          ruleId: 'r_line',
          kind: 'compute',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_line',
          evaluateOn: 'client',
          expr: {
            kind: 'call',
            op: '*',
            args: [
              { kind: 'path', path: '$it.f_qty' },
              { kind: 'literal', domain: 'integer', value: 2 },
            ],
          },
        },
      ],
    };
    const session = createEngine(compiled, {
      input: { values: { f_rows: [{ f_qty: 1 }, { f_qty: 2 }] }, overlay: OPEN },
      ports: { idFactory: factory() },
    });
    const container = session.getField('f_rows');
    const ids = container.addressableRows ?? [];
    expect(Object.isFrozen(container.rows)).toBe(true);
    expect(Object.isFrozen(container.rows?.[0])).toBe(true);
    expect(session.getField('f_line', ids[0] ?? '').computation).toEqual({
      kind: 'value',
      value: 2,
    });
    expect(session.getField('f_line', ids[1] ?? '').computation).toEqual({
      kind: 'value',
      value: 4,
    });
    expect(session.report().rules.map((rule) => rule.rowKey)).toEqual(ids);
    expect(session.exportSubmission()).toEqual({
      f_rows: [
        { f_qty: 1, f_line: 2 },
        { f_qty: 2, f_line: 4 },
      ],
    });
  });

  it('keeps an array inside a record at its declared value path', () => {
    const rows: CompiledField = {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_id' },
      fields: [
        { fieldId: 'f_id', primitive: 'string', control: 'text' },
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_line', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_secret', primitive: 'string', control: 'text' },
      ],
    };
    const compiled: CompiledSchema = {
      ...COMPILED,
      fields: [
        {
          fieldId: 'f_group',
          primitive: 'record',
          fields: [
            rows,
            {
              fieldId: 'f_tags',
              primitive: 'array',
              control: 'multiselect',
              items: { primitive: 'string' },
            },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_line',
          kind: 'compute',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_line',
          evaluateOn: 'client',
          expr: {
            kind: 'call',
            op: '*',
            args: [
              { kind: 'path', path: '$it.f_qty' },
              { kind: 'literal', domain: 'integer', value: 2 },
            ],
          },
        },
      ],
    };
    const session = createEngine(compiled, {
      input: {
        values: {
          f_group: { f_rows: [{ f_id: 'r0', f_qty: 1 }], f_tags: ['a'] },
        },
        overlay: OPEN,
      },
      ports: {},
    });
    expect(session.append('f_rows', { f_id: 'r1', f_qty: 2 }, 'user').outcome).toBe('committed');
    expect(session.values()).toEqual({
      f_group: {
        f_rows: [
          { f_id: 'r0', f_qty: 1 },
          { f_id: 'r1', f_qty: 2 },
        ],
        f_tags: ['a'],
      },
    });
    expect(session.getField('f_line', 'r1').computation).toEqual({ kind: 'value', value: 4 });
    expect(session.setValue({ fieldId: 'f_qty', rowKey: 'r1' }, 3, 'user').outcome).toBe(
      'committed',
    );
    expect(session.getField('f_line', 'r1').computation).toEqual({ kind: 'value', value: 6 });
    expect(session.setValue({ fieldId: 'f_tags', rowKey: 'a' }, 'b', 'user').outcome).toBe(
      'committed',
    );
    expect(session.values()).toEqual({
      f_group: {
        f_rows: [
          { f_id: 'r0', f_qty: 1 },
          { f_id: 'r1', f_qty: 3 },
        ],
        f_tags: ['b'],
      },
    });
    expect(
      session.hydrate({
        f_group: { f_rows: [{ f_id: 'r0', f_qty: 1 }], f_tags: ['x', 'x'] },
      }),
    ).toMatchObject({
      outcome: 'refused',
      code: 'ROW_KEY_DUPLICATE',
      fieldId: 'f_tags',
      rowKey: 'x',
    });
    expect(
      session.setValue(
        { fieldId: 'f_group' },
        {
          f_rows: [
            { f_id: 'same', f_qty: 1 },
            { f_id: 'same', f_qty: 2 },
          ],
          f_tags: ['b'],
        },
        'user',
      ),
    ).toMatchObject({
      outcome: 'refused',
      code: 'ROW_KEY_DUPLICATE',
      fieldId: 'f_rows',
      rowKey: 'same',
    });

    expect(
      session.setValue(
        { fieldId: 'f_group' },
        { f_rows: [{ f_id: 'r0', f_qty: 1 }], f_tags: ['x', 'x'] },
        'user',
      ),
    ).toMatchObject({
      outcome: 'refused',
      code: 'ROW_KEY_DUPLICATE',
      fieldId: 'f_tags',
      rowKey: 'x',
    });

    const locked = createEngine(compiled, {
      input: {
        values: {
          f_group: {
            f_rows: [
              { f_id: 'r0', f_qty: 1, f_secret: 'zero' },
              { f_id: 'r1', f_qty: 2, f_secret: 'one' },
            ],
            f_tags: ['a'],
          },
        },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_secret', access: 'write_only' }],
        },
      },
      ports: {},
    });
    locked.setValue({ fieldId: 'f_secret', rowKey: 'r0' }, 'typed', 'user');
    expect(
      locked.setValue(
        { fieldId: 'f_group' },
        { f_rows: [{ f_id: 'r0', f_qty: 2, f_secret: 'stored' }], f_tags: ['a'] },
        'user',
      ).outcome,
    ).toBe('committed');
    expect(locked.getField('f_secret', 'r0').value).toEqual({
      kind: 'withheld',
      reason: 'write_only',
    });
    expect(JSON.stringify(locked.exportSubmission())).not.toContain('stored');
  });

  it('refuses a container write that detaches an assigned manifest', () => {
    const compiled: CompiledSchema = {
      ...COMPILED,
      fields: [
        {
          fieldId: 'f_group',
          primitive: 'record',
          fields: [
            {
              fieldId: 'f_assigned_rows',
              primitive: 'array',
              rowKey: { mode: 'assigned' },
              fields: [{ fieldId: 'f_value', primitive: 'integer', control: 'integer' }],
            },
          ],
        },
      ],
    };
    const session = createEngine(compiled, {
      input: { values: { f_group: { f_assigned_rows: [{ f_value: 1 }] } }, overlay: OPEN },
      ports: { idFactory: factory() },
    });
    const before = session.values();
    expect(
      session.setValue(
        { fieldId: 'f_group' },
        { f_assigned_rows: [{ f_value: 1 }, { f_value: 2 }] },
        'user',
      ),
    ).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_assigned_rows',
    });
    expect(session.values()).toEqual(before);
  });

  it('applies a container enabled rule to writes against its scalar rows', () => {
    const compiled: CompiledSchema = {
      ...COMPILED,
      fields: [
        {
          fieldId: 'f_tags',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'string' },
        },
      ],
      rules: [
        {
          ruleId: 'r_tags_enabled',
          kind: 'enabled',
          scope: 'field',
          fieldId: 'f_tags',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: false },
        },
      ],
    };
    const session = createEngine(compiled, {
      input: { values: { f_tags: ['a'] }, overlay: OPEN },
      ports: {},
    });
    expect(session.getField('f_tags', 'a').enabled).toBe(false);
    expect(session.setValue({ fieldId: 'f_tags', rowKey: 'a' }, 'b', 'user')).toMatchObject({
      outcome: 'refused',
      code: 'DISABLED',
    });
    expect(session.values()).toEqual({ f_tags: ['a'] });
  });

  it('refuses a nested array operation rather than writing a top-level namesake', () => {
    const nested: CompiledField = {
      fieldId: 'f_outer',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_outer_id' },
      fields: [
        { fieldId: 'f_outer_id', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_inner',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_inner_id' },
          fields: [{ fieldId: 'f_inner_id', primitive: 'string', control: 'text' }],
        },
      ],
    };
    const compiled: CompiledSchema = { ...COMPILED, fields: [nested] };
    const values = {
      f_outer: [{ f_outer_id: 'outer', f_inner: [{ f_inner_id: 'inner' }] }],
    };
    const session = createEngine(compiled, {
      input: { values, overlay: OPEN },
      ports: {},
    });
    expect(session.append('f_inner', { f_inner_id: 'next' }, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_inner',
    });
    expect(session.values()).toEqual(values);
  });

  it('keeps rows aligned through any sequence of moves over duplicate values', () => {
    const values = Array.from({ length: 20 }, (_, index) => `v${String(index % 3)}`);
    const moveArb = fc.record({
      rowKey: fc.nat({ max: 19 }),
      toIndex: fc.nat({ max: 19 }),
    });
    fc.assert(
      fc.property(fc.array(moveArb, { minLength: 1, maxLength: 40 }), (moves) => {
        const session = open(values);
        const ids = [...rowIdsOf(session)];
        const expectedValues = [...values];
        for (const move of moves) {
          const rowKey = ids[move.rowKey];
          if (rowKey === undefined) continue;
          const from = ids.indexOf(rowKey);
          if (from < 0) continue;
          const outcome = session.moveRow('f_rank', rowKey, move.toIndex, 'user');
          if (outcome.outcome === 'refused') continue;
          const [id] = ids.splice(from, 1);
          if (id !== undefined) ids.splice(move.toIndex, 0, id);
          const [value] = expectedValues.splice(from, 1);
          if (value !== undefined) expectedValues.splice(move.toIndex, 0, value);
          expect(rowIdsOf(session)).toEqual(ids);
          expect(valuesOf(session)).toEqual(expectedValues);
          // Every row is still addressed by the value it carried, not by its position.
          for (const [index, id] of ids.entries()) {
            expect(rowValueOf(session, id)).toBe(expectedValues[index]);
          }
        }
      }),
      { numRuns: 60 },
    );
  });
});

describe('opening a payload that carries its identity manifest', () => {
  it('addresses the rows by the ids the payload already holds, without minting', () => {
    let sourceId = 9;
    const source = createEngine(COMPILED, {
      input: { values: { f_rank: ['a', 'b'] }, overlay: OPEN },
      ports: { idFactory: () => `id${String(sourceId--)}` },
    });
    const session = createEngine(COMPILED, {
      input: { values: { f_rank: ['a', 'b'] }, overlay: OPEN },
      identity: source.rowManifest(),
      ports: { idFactory: factory() },
    });

    expect(rowIdsOf(session)).toEqual(['id9', 'id8']);
    expect(valuesOf(session)).toEqual(['a', 'b']);
    expect(rowValueOf(session, 'id9')).toBe('a');
    expect(session.report().reportHash).toBe(source.report().reportHash);
    // Opening against a manifest spends no factory id, so the next append mints the first one.
    expect(session.append('f_rank', 'c', 'user').outcome).toBe('committed');
    expect(rowIdsOf(session)).toEqual(['id9', 'id8', 'id1']);
  });

  it('returns a private copy of the manifest even when access withholds the rows', () => {
    const session = createEngine(COMPILED, {
      input: {
        values: { f_rank: ['a'] },
        overlay: {
          ...OPEN,
          rules: [{ kind: 'exact', match: 'f_rank', access: 'hidden' }],
        },
      },
      ports: { idFactory: factory() },
    });
    expect(rowIdsOf(session)).toEqual([]);

    const manifest = session.rowManifest();
    expect(manifest).toEqual({ f_rank: ['id1'] });
    Reflect.set(manifest['f_rank'] ?? [], 0, 'changed');
    Reflect.set(manifest, 'f_rank', ['other']);

    expect(session.rowManifest()).toEqual({ f_rank: ['id1'] });
  });

  it('refuses a manifest that does not reconcile with the record', () => {
    const openWith = (manifest: readonly string[]) =>
      createEngine(COMPILED, {
        input: { values: { f_rank: ['a', 'b'] }, overlay: OPEN },
        identity: { f_rank: manifest },
        ports: { idFactory: factory() },
      });

    expect(() => openWith(['id9'])).toThrow(SessionRefusedError);
    try {
      openWith(['id9']);
    } catch (error) {
      expect((error as SessionRefusedError).refusal).toMatchObject({
        code: 'IDENTITY_UNSUPPORTED',
        fieldId: 'f_rank',
      });
    }
    expect(() => openWith(['id9', 'id9'])).toThrow(SessionRefusedError);
    try {
      openWith(['id9', 'id9']);
    } catch (error) {
      expect((error as SessionRefusedError).refusal).toMatchObject({
        code: 'ROW_KEY_DUPLICATE',
        fieldId: 'f_rank',
        rowKey: 'id9',
      });
    }
  });

  it('still refuses to open an assigned artifact without a factory', () => {
    let refusal: unknown;
    try {
      createEngine(COMPILED, {
        input: { values: { f_rank: ['a'] }, overlay: OPEN },
        identity: { f_rank: ['id9'] },
        ports: {},
      });
    } catch (error) {
      refusal = error;
    }

    expect(refusal).toMatchObject({
      name: 'SessionRefusedError',
      refusal: { code: 'ID_FACTORY_REQUIRED', fieldId: 'f_rank' },
    });
  });

  it('does not demand a factory for a nested assigned array on a manifest open', () => {
    const compiled: CompiledSchema = {
      ...COMPILED,
      fields: [
        {
          fieldId: 'f_outer',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_outer_id' },
          fields: [
            { fieldId: 'f_outer_id', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_inner',
              primitive: 'array',
              rowKey: { mode: 'assigned' },
              fields: [{ fieldId: 'f_value', primitive: 'integer', control: 'integer' }],
            },
          ],
        },
      ],
    };

    const session = createEngine(compiled, {
      input: {
        values: {
          f_outer: [{ f_outer_id: 'outer', f_inner: [{ f_value: 1 }] }],
        },
        overlay: OPEN,
      },
      identity: {},
      ports: {},
    });

    expect(session.getField('f_outer').addressableRows).toEqual(['outer']);
    expect(session.getField('f_inner').rowAddressing).toBe('unsupported');
  });

  it('derives a natural array from its values even when a manifest names ids', () => {
    const compiled: CompiledSchema = {
      ...COMPILED,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_id' },
          fields: [
            { fieldId: 'f_id', primitive: 'string', control: 'text' },
            { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
    };
    const session = createEngine(compiled, {
      input: {
        values: {
          f_rows: [
            { f_id: 'r0', f_qty: 1 },
            { f_id: 'r1', f_qty: 2 },
          ],
        },
        overlay: OPEN,
      },
      identity: { f_rows: ['ignored-1', 'ignored-2'] },
      ports: {},
    });

    const field = session.getFormState().fields.find((entry) => entry.fieldId === 'f_rows');
    expect(field?.rowAddressing).toBe('natural');
    expect(field?.addressableRows).toEqual(['r0', 'r1']);
  });

  it('leaves an assigned array the manifest omits unaddressable rather than minting', () => {
    const session = createEngine(COMPILED, {
      input: { values: { f_rank: ['a', 'b'] }, overlay: OPEN },
      identity: {},
      ports: { idFactory: factory() },
    });

    const field = session.getFormState().fields.find((entry) => entry.fieldId === 'f_rank');
    expect(field?.rowAddressing).toBe('unsupported');
    expect(field?.addressableRows ?? []).toEqual([]);
    expect(session.setValue({ fieldId: 'f_rank', rowKey: 'id1' }, 'x', 'user')).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_rank',
    });
    expect(valuesOf(session)).toEqual(['a', 'b']);
  });

  it('does not mistake an inherited object member for a supplied manifest', () => {
    const compiled: CompiledSchema = {
      ...COMPILED,
      fields: [{ ...RANK, fieldId: 'constructor' }],
    };
    const input = { values: { constructor: ['a'] }, overlay: OPEN };

    const opened = createEngine(compiled, {
      input,
      identity: {},
      ports: { idFactory: factory() },
    });
    expect(opened.getField('constructor').rowAddressing).toBe('unsupported');
    expect(opened.rowManifest()).toEqual({});

    const hydrated = createEngine(compiled, { input, ports: { idFactory: factory() } });
    expect(hydrated.hydrate({ constructor: ['a'] }, {}).outcome).toBe('committed');
    expect(hydrated.getField('constructor').rowAddressing).toBe('unsupported');
  });

  it('refuses a manifest that is not an id list', () => {
    const malformed = { f_rank: 'ab' } as unknown as Readonly<Record<string, readonly string[]>>;
    let refusal: unknown;
    try {
      createEngine(COMPILED, {
        input: { values: { f_rank: ['a', 'b'] }, overlay: OPEN },
        identity: malformed,
        ports: { idFactory: factory() },
      });
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toMatchObject({
      name: 'SessionRefusedError',
      refusal: { code: 'IDENTITY_UNSUPPORTED', fieldId: 'f_rank' },
    });

    const session = open(['a']);
    expect(session.hydrate({ f_rank: ['a', 'b'] }, malformed)).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_rank',
    });
  });
});
