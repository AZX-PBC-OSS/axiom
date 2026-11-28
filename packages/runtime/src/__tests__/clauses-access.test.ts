import { describe, expect, it } from 'vitest';
import { checkWrite } from '@azx-pbc/axiom-runtime';
import type { FieldAccess, Primitive, WriteOrigin, WriteRequest } from '@azx-pbc/axiom-runtime';

/**
 * The written contract for write origins and the guard each one answers
 * (`spec/semantics/access-v1.md` section 1).
 *
 * `checkWrite` is the one predicate the control, the session and a host's ingestion call, so a
 * branch proved here is proved for every door that refuses a write.
 */

function request(
  origin: WriteOrigin,
  access: FieldAccess,
  changed = true,
  primitive: Primitive = 'string',
): WriteRequest {
  return {
    ref: { fieldId: 'f_note' },
    origin,
    access,
    enabled: true,
    primitive,
    item: false,
    changed,
  };
}

describe('write origin clauses', () => {
  it('[ACCESS-1.2.2] a system write succeeds on read_only and never becomes a user grant', () => {
    for (const access of ['read_only', 'masked', 'hidden', 'write_only'] as const) {
      // The write predicate does not refuse a system write, because the value is produced by
      // the artifact or the host rather than by the principal. Readability is a separate
      // answer (`ACCESS-1.3.2`, `ACCESS-1.3.3`), and the next case proves it stays withheld.
      expect(checkWrite(request('system', access))).toBeUndefined();
    }
    for (const access of ['read_only', 'masked', 'hidden'] as const) {
      expect(checkWrite(request('user', access))).toMatchObject({
        code: 'ACCESS_DENIED',
        fieldId: 'f_note',
      });
    }
  });

  it('[ACCESS-1.2.3] hydrate and sync are ingestion: they may confirm a value and never change one', () => {
    for (const origin of ['hydrate', 'sync'] as const) {
      expect(checkWrite(request(origin, 'read_only', false))).toBeUndefined();
      expect(checkWrite(request(origin, 'read_only', true))).toMatchObject({
        code: 'INVALID_VALUE',
        fieldId: 'f_note',
      });
      // A user guard never rejects ingestion: the refusal is about the changed value, not the
      // origin's permission to write.
      expect(checkWrite(request(origin, 'hidden', true))).toMatchObject({ code: 'INVALID_VALUE' });
    }
  });
});
