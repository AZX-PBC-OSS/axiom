import { describe, expect, it } from 'vitest';
import { toEngineOperations } from '@azx-pbc/axiom-runtime';
import type { SuggestedOperation } from '@azx-pbc/axiom-runtime';

/**
 * The one projection from a reported alternative's operations to the engine operations a host
 * applies, `RULES-6.1.2` and `RULES-6.1.3`.
 *
 * A rule's alternatives ride on its result and an option's on its blocker, and both state the
 * same five operation shapes. The projection is pure and total: every kind is mapped, the
 * caller's origin travels to every operation, and the input is left exactly as it was read.
 */

const operations: readonly SuggestedOperation[] = [
  { kind: 'value', ref: { fieldId: 'f_code', rowKey: 'A1' }, value: 'B2' },
  { kind: 'null', ref: { fieldId: 'f_qty' } },
  { kind: 'remove', ref: { fieldId: 'f_note' } },
  { kind: 'append', fieldId: 'f_lines', row: { f_code: 'C3', f_qty: 4 } },
  { kind: 'removeRow', fieldId: 'f_lines', rowKey: 7 },
];

describe('toEngineOperations', () => {
  it.each([
    [
      'value',
      { kind: 'value', ref: { fieldId: 'f_code', rowKey: 'A1' }, value: 'B2' },
      { kind: 'value', ref: { fieldId: 'f_code', rowKey: 'A1' }, value: 'B2', origin: 'sync' },
    ],
    [
      'null',
      { kind: 'null', ref: { fieldId: 'f_qty' } },
      { kind: 'null', ref: { fieldId: 'f_qty' }, origin: 'sync' },
    ],
    [
      'remove',
      { kind: 'remove', ref: { fieldId: 'f_note' } },
      { kind: 'remove', ref: { fieldId: 'f_note' }, origin: 'sync' },
    ],
    [
      'append',
      { kind: 'append', fieldId: 'f_lines', row: { f_code: 'C3', f_qty: 4 } },
      {
        kind: 'append',
        fieldId: 'f_lines',
        value: { f_code: 'C3', f_qty: 4 },
        origin: 'sync',
      },
    ],
    [
      'removeRow',
      { kind: 'removeRow', fieldId: 'f_lines', rowKey: 7 },
      { kind: 'removeRow', fieldId: 'f_lines', rowKey: 7, origin: 'sync' },
    ],
  ] as const)('maps a %s operation to its engine shape', (_kind, operation, expected) => {
    // `sync` rather than the ordinary `user` write: the origin is the caller's fact, so the
    // projection must carry the one it was handed rather than defaulting.
    expect(toEngineOperations([operation], 'sync')).toEqual([expected]);
  });

  it('maps every operation in order and never mutates the input', () => {
    const before = structuredClone(operations);
    const mapped = toEngineOperations(operations, 'user');
    expect(mapped.map((operation) => operation.kind)).toEqual([
      'value',
      'null',
      'remove',
      'append',
      'removeRow',
    ]);
    expect(operations).toEqual(before);
    // A new list of new operations: the input's own array is not the answer a host stages.
    expect(mapped).not.toBe(operations);
  });

  it('states no operations for an empty alternative', () => {
    expect(toEngineOperations([], 'user')).toEqual([]);
  });
});
