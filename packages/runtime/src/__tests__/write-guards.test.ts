import { describe, expect, it } from 'vitest';
import { checkWrite, permitsUserWrite, WriteRefusedError } from '@azx-pbc/axiom-runtime';
import type {
  FieldAccess,
  WriteOrigin,
  WriteRefusalCode,
  WriteRequest,
} from '@azx-pbc/axiom-runtime';

/**
 * The origin/access matrix of `spec/semantics/access-v1.md` section 1.2 and the four
 * refusal codes. The predicate is the only writer decision, so every cell is pinned here
 * rather than inferred by a caller.
 */

const ACCESS_STATES: readonly FieldAccess[] = [
  'read_write',
  'read_only',
  'write_only',
  'masked',
  'hidden',
];

const ORIGINS: readonly WriteOrigin[] = ['user', 'system', 'hydrate', 'sync'];

function request(overrides: Partial<WriteRequest> = {}): WriteRequest {
  return {
    ref: { fieldId: 'f_value' },
    origin: 'user',
    access: 'read_write',
    enabled: true,
    primitive: 'string',
    item: false,
    changed: false,
    ...overrides,
  };
}

function codeOf(overrides: Partial<WriteRequest>): WriteRefusalCode | undefined {
  return checkWrite(request(overrides))?.code;
}

describe('the origin write matrix', () => {
  // `system` writes are allowed on read_only and never make a mask readable; `hydrate` and
  // `sync` confirm an unchanged value on any access. Only a `user` write is access-guarded.
  it.each([
    {
      origin: 'user',
      read_write: undefined,
      read_only: 'ACCESS_DENIED',
      write_only: undefined,
      masked: 'ACCESS_DENIED',
      hidden: 'ACCESS_DENIED',
    },
    {
      origin: 'system',
      read_write: undefined,
      read_only: undefined,
      write_only: undefined,
      masked: undefined,
      hidden: undefined,
    },
    {
      origin: 'hydrate',
      read_write: undefined,
      read_only: undefined,
      write_only: undefined,
      masked: undefined,
      hidden: undefined,
    },
    {
      origin: 'sync',
      read_write: undefined,
      read_only: undefined,
      write_only: undefined,
      masked: undefined,
      hidden: undefined,
    },
  ] as const)('answers a $origin write against every access state', (row) => {
    for (const access of ACCESS_STATES) {
      expect(codeOf({ origin: row.origin, access })).toBe(row[access]);
    }
  });

  it('denies a user write to signature_ref regardless of overlay', () => {
    for (const access of ACCESS_STATES) {
      expect(codeOf({ primitive: 'signature_ref', access })).toBe('ACCESS_DENIED');
    }
  });

  it('allows a system write to signature_ref', () => {
    expect(codeOf({ primitive: 'signature_ref', origin: 'system' })).toBeUndefined();
  });
});

describe('the refusal codes', () => {
  it('names DISABLED, ROW_UNADDRESSABLE and INVALID_VALUE', () => {
    // A control the host shut off still resolves writable access, so only the `enabled`
    // answer can refuse it.
    expect(codeOf({ enabled: false })).toBe('DISABLED');
    // An item value exists once per row; a reference that names no row has no address.
    expect(codeOf({ item: true })).toBe('ROW_UNADDRESSABLE');
    expect(codeOf({ item: true, ref: { fieldId: 'f_rows', rowKey: 1 } })).toBeUndefined();
    // Ingestion may confirm a value but never change one.
    expect(codeOf({ origin: 'hydrate', changed: true })).toBe('INVALID_VALUE');
    expect(codeOf({ origin: 'sync', changed: true })).toBe('INVALID_VALUE');
    expect(codeOf({ origin: 'hydrate', changed: false })).toBeUndefined();
  });

  it('refuses an unaddressed item before judging the origin', () => {
    for (const origin of ORIGINS) {
      expect(codeOf({ origin, item: true, enabled: false })).toBe('ROW_UNADDRESSABLE');
    }
  });

  it('keeps an access refusal ACCESS_DENIED even when the control is disabled', () => {
    // A hidden control is not writable at all, which is a stronger answer than DISABLED.
    expect(codeOf({ access: 'hidden', enabled: false })).toBe('ACCESS_DENIED');
  });

  it('names the row a disabled row member refuses', () => {
    // A row control and its write guard read one `enabled` answer, so a disabled row must
    // refuse with the exact `(fieldId, rowKey)` the control reported.
    expect(
      checkWrite(request({ ref: { fieldId: 'f_rows', rowKey: 2 }, item: true, enabled: false })),
    ).toEqual({
      outcome: 'refused',
      code: 'DISABLED',
      origin: 'user',
      fieldId: 'f_rows',
      rowKey: 2,
    });
  });
});

describe('the refusal a caller catches', () => {
  it('carries the structured refusal without spelling a value', () => {
    const refusal = checkWrite(
      request({ ref: { fieldId: 'f_rows', rowKey: 1 }, item: true, enabled: false }),
    );
    expect(refusal).toEqual({
      outcome: 'refused',
      code: 'DISABLED',
      origin: 'user',
      fieldId: 'f_rows',
      rowKey: 1,
    });
    if (refusal === undefined) throw new Error('the predicate accepted a disabled write');
    const error = new WriteRefusedError(refusal);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('WriteRefusedError');
    expect(error.code).toBe('DISABLED');
    expect(error.fieldId).toBe('f_rows');
    expect(error.refusal).toBe(refusal);
    expect(error.message).toContain('DISABLED');
  });
});

describe('the write-permission answer', () => {
  it.each([
    { access: 'read_write', permits: true },
    { access: 'read_only', permits: false },
    { access: 'write_only', permits: true },
    { access: 'masked', permits: false },
    { access: 'hidden', permits: false },
  ] as const)('permits a user write on $access as $permits', ({ access, permits }) => {
    expect(permitsUserWrite(access)).toBe(permits);
  });
});
