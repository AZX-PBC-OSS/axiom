import type { FieldProps } from '@azx-pbc/axiom-react';

/**
 * Whether the shared access/computation gate paints text instead of calling an entry.
 *
 * The entry and the custom-slot gate read one answer for computed, masked, and refused
 * `write_only` states so they cannot disagree. Plan-specific read-only handling stays in `Entry`.
 *
 * A computed value belongs to a writer, and a masked value is one the device may not read, so the
 * host stand-in is all either may show. A stored `write_only` value is static only while the
 * access answer refuses the write; when `mayWrite` permits one, the reader may submit a blind
 * value, and the empty control plus the deferral notice keep the stored value unread until the
 * session writes.
 */
export function paintsStaticValue(
  field: Pick<FieldProps, 'computation' | 'access' | 'mayWrite' | 'withheldReason'>,
): boolean {
  if (field.computation.kind !== 'none') return true;
  if (field.access === 'masked' || field.withheldReason === 'masked') return true;
  return field.withheldReason === 'write_only' && !field.mayWrite;
}
