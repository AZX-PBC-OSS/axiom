import { describe, expect, it } from 'vitest';
import { AxiomError, createAccessResolver } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, FieldAccess, FieldRef } from '@azx-pbc/axiom-runtime';

function resolve(
  access: readonly AccessEntry[] | undefined,
  ref: FieldRef,
  sessionWrites?: readonly FieldRef[],
): { readonly access: FieldAccess; readonly readable: boolean; readonly writable: boolean } {
  return createAccessResolver(access, sessionWrites).field(ref);
}

const ENTRY: Readonly<Record<FieldAccess, AccessEntry>> = {
  read_write: { fieldId: 'f_value', access: 'read_write' },
  read_only: { fieldId: 'f_value', access: 'read_only' },
  write_only: { fieldId: 'f_value', access: 'write_only' },
  masked: { fieldId: 'f_value', access: 'masked' },
  hidden: { fieldId: 'f_value', access: 'hidden' },
};

describe('resolved field access', () => {
  // `readable` is what a control may deliver, `writable` is what a user write may do
  //
  it.each([
    { access: 'read_write', readable: true, writable: true },
    { access: 'read_only', readable: true, writable: false },
    { access: 'write_only', readable: false, writable: true },
    { access: 'masked', readable: false, writable: false },
    { access: 'hidden', readable: false, writable: false },
  ] as const)('resolves $access to readable=$readable writable=$writable', (row) => {
    expect(resolve([ENTRY[row.access]], { fieldId: 'f_value' })).toEqual({
      access: row.access,
      readable: row.readable,
      writable: row.writable,
    });
  });

  it('resolves a field the projection does not mention to fail-closed read_only', () => {
    expect(resolve([], { fieldId: 'f_other' })).toEqual({
      access: 'read_only',
      readable: true,
      writable: false,
    });
    expect(resolve(undefined, { fieldId: 'f_other' })).toEqual({
      access: 'read_only',
      readable: true,
      writable: false,
    });
  });

  it('delivers a write_only value only once this session wrote it', () => {
    const stored = {
      access: 'write_only',
      readable: false,
      writable: true,
    } as const;
    expect(resolve([ENTRY.write_only], { fieldId: 'f_value' })).toEqual(stored);
    expect(resolve([ENTRY.write_only], { fieldId: 'f_value' }, [{ fieldId: 'f_value' }])).toEqual({
      ...stored,
      readable: true,
    });
  });

  it('answers a field-level question with the row-scoped entry that governs it', () => {
    // The host stated access only per row, so a field-level read cannot be answered from
    // the projection and is denied rather than guessed.
    expect(
      resolve([{ fieldId: 'f_rows', rowKey: 'r1', access: 'read_write' }], { fieldId: 'f_rows' }),
    ).toEqual({ access: 'hidden', readable: false, writable: false });
    expect(
      resolve([{ fieldId: 'f_rows', rowKey: 'r1', access: 'read_write' }], {
        fieldId: 'f_rows',
        rowKey: 'r1',
      }),
    ).toEqual({ access: 'read_write', readable: true, writable: true });
  });

  it('denies a container-level read when a field-wide entry sits beside a row-scoped one', () => {
    // an exact `fieldId@rowKey` entry restricts one item. The field-wide
    // entry cannot answer for the container, because the container carries the row the
    // exact entry restricts — delivering it would hand the caller the hidden row.
    const access: readonly AccessEntry[] = [
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_rows', rowKey: 'r1', access: 'hidden' },
    ];
    expect(resolve(access, { fieldId: 'f_rows' })).toEqual({
      access: 'hidden',
      readable: false,
      writable: false,
    });
    // The named row is still restricted, and a row no entry names keeps the field-wide answer.
    expect(resolve(access, { fieldId: 'f_rows', rowKey: 'r1' }).access).toBe('hidden');
    expect(resolve(access, { fieldId: 'f_rows', rowKey: 'r2' }).access).toBe('read_write');
  });

  it.each([
    { row: 'read_write', sessionWrites: undefined, container: 'read_write', readable: true },
    { row: 'read_only', sessionWrites: undefined, container: 'read_write', readable: true },
    { row: 'write_only', sessionWrites: undefined, container: 'hidden', readable: false },
    {
      row: 'write_only',
      sessionWrites: [{ fieldId: 'f_rows', rowKey: 'r1' }],
      container: 'read_write',
      readable: true,
    },
    { row: 'masked', sessionWrites: undefined, container: 'hidden', readable: false },
    { row: 'hidden', sessionWrites: undefined, container: 'hidden', readable: false },
  ] as const)(
    'answers a container carrying a $row row as $container',
    ({ row, sessionWrites, container, readable }) => {
      // `read_only` withholds the write and `read_write` withholds nothing,
      // so the container stays deliverable; `masked`, `hidden` and a `write_only` row this
      // session has not written withhold the value, so the whole read is refused.
      const access: readonly AccessEntry[] = [
        { fieldId: 'f_rows', access: 'read_write' },
        { fieldId: 'f_rows', rowKey: 'r1', access: row },
      ];
      const state = resolve(access, { fieldId: 'f_rows' }, sessionWrites);
      expect(state.access).toBe(container);
      expect(state.readable).toBe(readable);
    },
  );

  it('accepts an integer natural rowKey and matches it as a number', () => {
    // an integer natural key keeps its canonical integer form on the wire,
    // so an entry naming row 7 resolves only for the integer reference, never for text.
    const access: readonly AccessEntry[] = [
      { fieldId: 'f_rows', rowKey: 7, access: 'hidden' },
      { fieldId: 'f_rows', rowKey: 'row_a', access: 'read_write' },
    ];
    expect(resolve(access, { fieldId: 'f_rows', rowKey: 7 }).access).toBe('hidden');
    expect(resolve(access, { fieldId: 'f_rows', rowKey: 'row_a' }).access).toBe('read_write');
  });

  it('refuses a projection that states one reference twice', () => {
    const doubled: readonly AccessEntry[] = [
      { fieldId: 'f_value', access: 'read_write' },
      { fieldId: 'f_value', access: 'hidden' },
    ];

    expect(() => createAccessResolver(doubled, undefined)).toThrow(AxiomError);
    try {
      createAccessResolver(doubled, undefined);
    } catch (error) {
      if (!(error instanceof AxiomError)) throw error;
      expect(error.code).toBe('ENGINE_ERROR');
      expect(error.path).toBe('$.access[1]');
    }
  });

  it('validates the projection and the session writes it is given', () => {
    const malformed = [
      { fieldId: 'f_value', access: 'sometimes' },
    ] as unknown as readonly AccessEntry[];
    expect(() => createAccessResolver(malformed, undefined)).toThrow(AxiomError);
    expect(() =>
      createAccessResolver(undefined, [{ rowKey: 'r1' }] as unknown as readonly FieldRef[]),
    ).toThrow(AxiomError);
  });

  it('keeps the integer key 1 and the text key "1" distinct', () => {
    // Two rows named `1` and `"1"` are two rows. `String(rowKey)` would collapse them, so a
    // session write to one row would unlock the other's `write_only` entry — and the
    // projection would refuse the two entries as duplicates.
    const access: readonly AccessEntry[] = [
      { fieldId: 'f_value', rowKey: 1, access: 'write_only' },
      { fieldId: 'f_value', rowKey: '1', access: 'write_only' },
    ];
    const resolver = createAccessResolver(access, [{ fieldId: 'f_value', rowKey: '1' }]);
    expect(resolver.field({ fieldId: 'f_value', rowKey: '1' }).readable).toBe(true);
    expect(resolver.field({ fieldId: 'f_value', rowKey: 1 }).readable).toBe(false);
  });
});
