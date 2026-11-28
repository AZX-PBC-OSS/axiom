import { assertNever } from '../model/errors.js';
import type { SuggestedOperation } from '../model/types.js';
import type { EngineOperation, WriteOrigin } from './engine/ops.js';

/**
 * One reported alternative as the engine operations a host applies, `RULES-6.1.2` and
 * `RULES-6.1.3`.
 *
 * A report states two operation spellings: a rule result's alternatives and an unavailable
 * option's alternatives on its blocker. This is the one place either is projected onto the
 * engine's operation shape, so a host that applies what a reader accepted does not hand-roll a
 * second mapping that could disagree with the runtime's own.
 *
 * The projection is pure and total: it evaluates nothing, decides no access, and copies no
 * value's identity. The engine's write guard stays authoritative at apply, and the caller states
 * whether the press is a `user` write or a `sync` one because the origin is the record's fact,
 * not a default this function could guess.
 */
export function toEngineOperations(
  operations: readonly SuggestedOperation[],
  origin: WriteOrigin,
): readonly EngineOperation[] {
  return operations.map((operation): EngineOperation => {
    switch (operation.kind) {
      case 'value':
        return { kind: 'value', ref: operation.ref, value: operation.value, origin };
      case 'null':
        return { kind: 'null', ref: operation.ref, origin };
      case 'remove':
        return { kind: 'remove', ref: operation.ref, origin };
      case 'append':
        // The reported row template is the row's record value: an append adds the row whole.
        return { kind: 'append', fieldId: operation.fieldId, value: operation.row, origin };
      case 'removeRow':
        return {
          kind: 'removeRow',
          fieldId: operation.fieldId,
          rowKey: operation.rowKey,
          origin,
        };
      default:
        return assertNever(operation);
    }
  });
}
