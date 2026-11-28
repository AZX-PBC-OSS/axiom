import { fieldKey } from '../access/projection.js';
import type { FieldAccess, FieldRef, WireValue } from '../../model/types.js';
import type { Presence } from '../expr/value.js';

/**
 * What one field's value is, as a caller may observe it.
 *
 * The union separates a value the device may not see from one the record does not hold:
 * `absent` means nothing was recorded, `withheld` means something was recorded and this
 * device may not read it. Collapsing them would let a caller conclude "nothing recorded"
 * from an access decision, and would let a masked value be reported as missing.
 */
export type ValueState =
  | { readonly kind: 'value'; readonly value: WireValue }
  | { readonly kind: 'absent' }
  | { readonly kind: 'withheld'; readonly reason: WithheldReason };

/** Why a value the record holds is not delivered to this device. */
export type WithheldReason = 'masked' | 'hidden' | 'write_only' | 'redacted';

/**
 * The only value-state classifier, `[ACCESS-1.3.1]`–`[ACCESS-1.3.4]`.
 *
 * Presence is read as metadata and only then is the value classified, so a masked or hidden
 * field that is present reports present while its value stays withheld. `null` is a value
 * (the authored empty value), never an absence. A stored `write_only` value is delivered
 * only once this session wrote it; the session set is keyed by `fieldKey`, so the integer
 * row `1` and the text row `"1"` cannot unlock one another.
 *
 * A `write_only` binding with no recorded value is `absent`, not `withheld`: the record holds
 * nothing there, so a host may offer the control that fills it, which is the one arm of
 * `write_only` a reader can act on. The access state names the withholding when the record
 * does hold a value, so a stored `write_only` binding beside a server redaction states the
 * access the host granted rather than a reason the device cannot act on.
 */
export function classifyValue(
  presence: Presence,
  access: FieldAccess,
  sessionWrites: ReadonlySet<string>,
  raw: WireValue | undefined,
  ref: FieldRef,
): ValueState {
  const withheld = withheldReason(presence, access, sessionWrites.has(fieldKey(ref)));
  if (withheld !== undefined) return { kind: 'withheld', reason: withheld };
  if (presence === 'absent' || presence === 'undetermined') return { kind: 'absent' };
  if (raw === undefined) return { kind: 'absent' };
  return { kind: 'value', value: raw };
}

/** The access state that withholds a value, before the session-write question is asked. */
function withheldReason(
  presence: Presence,
  access: FieldAccess,
  sessionWritten: boolean,
): WithheldReason | undefined {
  switch (access) {
    case 'masked':
      return 'masked';
    case 'write_only':
      // The session's own write reads back; a recorded value else is the record's own secret.
      // Absence and the authored `null` are genuinely empty, so they are the control's to fill;
      // an undetermined presence is not an empty one and stays withheld.
      if (sessionWritten) return undefined;
      return presence === 'absent' || presence === 'null' ? undefined : 'write_only';
    case 'hidden':
      // A reference whose own declaration is deliverable can still be reported `hidden` here
      // because a container or the server withheld the value; a redaction names its own cause.
      return presence === 'redacted' ? 'redacted' : 'hidden';
    case 'read_write':
    case 'read_only':
      if (presence === 'redacted') return 'redacted';
      // A container above this field may withhold it even though the field's own access
      // permits a read; the caller resolves that by passing `hidden` for the reference.
      return presence === 'unreadable' ? 'hidden' : undefined;
  }
}
