import type { FieldAccess, FieldRef } from '../../model/types.js';
import type { AccessProjection } from './projection.js';
import { fieldKey } from './projection.js';
import { meetAccess } from './overlay.js';

/**
 * One binding's delivery answer: whether its value may be stated, and the one reason it may not.
 *
 * Every consumer that used to classify access for itself asks this instead — a report stating a
 * writer's value, a derived field's value state, an alternative's target and the derived
 * requirements a respondent is held to. The reason is a single closed set so those consumers
 * cannot each invent a different reading of the same overlay (`[ACCESS-1.3.4]`).
 *
 * `masked` is the one state two readers disagree about, and legitimately: `allowMaskedRead` lifts
 * it for an expression and never for delivery (`[ACCESS-1.3.3]`). `written` is the `write_only`
 * value this session wrote, which reads back as a value while a stored one never does
 * (`[ACCESS-1.3.1]`).
 */
type DeliveryReason =
  | 'read_write'
  | 'read_only'
  | 'write_only'
  | 'written'
  | 'masked'
  | 'hidden'
  | 'redacted';

/** What one binding's access answer permits, and the reason it permits or withholds it. */
export interface DeliveryAnswer {
  readonly reason: DeliveryReason;
  /** Whether the value may be stated to this device: a report, a painted control, a payload. */
  readonly deliverable: boolean;
}

/** The delivery answer one resolved access state states, with the two inputs access does not own. */
export function deliveryOf(
  access: FieldAccess,
  redacted: boolean,
  sessionWritten: boolean,
): DeliveryAnswer {
  const reason = reasonOf(access, redacted, sessionWritten);
  return {
    reason,
    deliverable: reason === 'read_write' || reason === 'read_only' || reason === 'written',
  };
}

/** The one reason a binding's answer names, most specific first. */
function reasonOf(access: FieldAccess, redacted: boolean, sessionWritten: boolean): DeliveryReason {
  if (redacted) return 'redacted';
  if (access === 'write_only') return sessionWritten ? 'written' : 'write_only';
  return access;
}

/**
 * Whether the host stated an access answer for one reference, rather than the fail-closed default.
 *
 * The default is `read_only` (`[ACCESS-2.1.2]`), which answers "may this device write" and says
 * nothing about who supplies the value. A flat projection states exactly the entries it holds; an
 * overlay states a reference when a rule matched it, and a template states every row of the array
 * it names.
 */
export function statedAccess(projection: AccessProjection, ref: FieldRef): boolean {
  const stated = projection.stated;
  if (stated === undefined) {
    return (
      projection.entries.has(fieldKey(ref)) ||
      (ref.rowKey !== undefined && projection.entries.has(ref.fieldId))
    );
  }
  if (stated.has(fieldKey(ref)) || stated.has(ref.fieldId)) return true;
  return ref.rowKey !== undefined && stated.has(`${ref.fieldId}@*`);
}

/**
 * Whether an alternative may name one binding, `RULES-6.1.3`, `RULES-7.1.4`.
 *
 * The access of every declaration enclosing the target meets, so a member of a record the answer
 * hides is not writable because its own entry says `read_write`. A target the artifact does not
 * declare, or one no single declaration path answers, is withheld rather than offered against a
 * binding no host can address: the refusal is a report policy, and the write guard stays
 * authoritative at apply.
 *
 * `read_only` and `write_only` meet to `hidden`, which is why the answer is the meet and never
 * each declaration alone: a disabled stub for that pair would cross the same boundary.
 */
export type TargetAccess = 'writable' | 'read_only' | 'withheld';

/** The answer for one target, or `undefined` when the answer cannot name its declarations. */
export function targetAccessOf(
  ref: FieldRef,
  enclosing: readonly string[] | undefined,
  accessFor: (ref: FieldRef) => FieldAccess,
  redacted: (ref: FieldRef) => boolean,
): TargetAccess | undefined {
  if (enclosing === undefined || enclosing.length === 0) return undefined;
  let met: FieldAccess = 'read_write';
  for (const fieldId of enclosing) {
    const at: FieldRef = ref.rowKey === undefined ? { fieldId } : { fieldId, rowKey: ref.rowKey };
    if (redacted(at)) return 'withheld';
    met = meetAccess(met, accessFor(at));
    if (met === 'hidden' || met === 'masked') return 'withheld';
  }
  return met === 'read_only' ? 'read_only' : 'writable';
}

/**
 * The delivery answer for one binding and every declaration enclosing it, `[ACCESS-1.3.4]`.
 *
 * Delivery is per reference, and a read of a member is refused when any declaration carrying its
 * value withholds it: a member of a record is delivered inside that record's payload, so one
 * withheld ancestor withholds the member with it. The answer states the strongest reason the chain
 * gives, because a caller that must explain a withholding needs the one that outranks the rest.
 *
 * The conjunction is deliberate where the write answer above is the meet: a stored `write_only`
 * value this session wrote reads back even beneath a `read_only` record, because the session's own
 * write is what made it readable.
 */
export function enclosingDelivery(
  ref: FieldRef,
  enclosing: readonly string[] | undefined,
  answerFor: (ref: FieldRef) => DeliveryAnswer,
): DeliveryAnswer {
  if (enclosing === undefined || enclosing.length === 0) {
    return { reason: 'hidden', deliverable: false };
  }
  let strongest: DeliveryReason = 'read_write';
  for (const fieldId of enclosing) {
    const at: FieldRef = ref.rowKey === undefined ? { fieldId } : { fieldId, rowKey: ref.rowKey };
    const answer = answerFor(at);
    if (!answer.deliverable && rankOf(answer.reason) > rankOf(strongest)) {
      strongest = answer.reason;
    }
  }
  return { reason: strongest, deliverable: rankOf(strongest) === 0 };
}

/**
 * How strongly one reason withholds a value.
 *
 * A redaction is the server holding the value, a hide removes the control, a mask withholds what
 * the control shows, and a stored `write_only` value is the record's own secret. A caller that can
 * state only one of them names the strongest, so the order is stated once here rather than at each
 * consumer. The record is total over the reason, so a new reason fails the typecheck.
 */
const REASON_RANK: Readonly<Record<DeliveryReason, number>> = {
  read_write: 0,
  read_only: 0,
  written: 0,
  write_only: 1,
  masked: 2,
  hidden: 3,
  redacted: 4,
};

function rankOf(reason: DeliveryReason): number {
  return REASON_RANK[reason];
}
