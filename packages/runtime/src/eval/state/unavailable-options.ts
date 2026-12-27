import { isSafeInteger } from '../../model/integer.js';
import type { DurationValue, WireValue } from '../../model/types.js';
import { isDurationUnit } from '../../model/types.js';
import { isWireArray, sameWireValue, wireMembers } from '../../model/values.js';
import { optionDomainItems } from '../options.js';
import type { OptionDomainEntry, OptionItem } from '../options.js';
import type { OptionAvailabilityAnswer } from './answers.js';
import type { ValueState } from './value-state.js';

/**
 * One declared or host-loaded option code the domain states it may not offer now, `ENGINE-7.1.7`.
 *
 * A state entry is not a refusal of the record: it says the domain offers the code and this
 * record may not choose it. A code the domain does not offer at all is `invalidOption` instead,
 * so a host can tell "your code is no longer in the list" from "this code is in the list and this
 * record may not hold it".
 */
export interface UnavailableOption {
  readonly code: string | number;
  readonly state: 'unavailable' | 'undetermined';
  /** The sentence the declaration or the host page states, when it states one. */
  readonly messageKey?: string;
  readonly params?: Readonly<Record<string, WireValue>>;
  /**
   * Present as `true` when `params` was omitted because an expression read a `write_only` or
   * otherwise withheld binding (`RULES-1.1.8`, `ACCESS-1.3.4`).
   */
  readonly paramsWithheld?: true;
  /** Why an undetermined code is undetermined: a server handoff, or an unanswered read. */
  readonly cause?: 'deferred' | 'unknown';
}

/** The declared availability answers as the derived state states them, in declaration order. */
export function declaredUnavailableOptions(
  answers: readonly OptionAvailabilityAnswer[] | undefined,
): readonly UnavailableOption[] {
  return (answers ?? []).map((answer) =>
    answer.kind === 'unavailable'
      ? {
          code: answer.code,
          state: 'unavailable',
          ...(answer.messageKey === undefined ? {} : { messageKey: answer.messageKey }),
          ...(answer.params === undefined ? {} : { params: answer.params }),
          ...(answer.paramsWithheld === true ? { paramsWithheld: answer.paramsWithheld } : {}),
        }
      : { code: answer.code, state: 'undetermined', cause: answer.cause },
  );
}

/**
 * The host page items that state their code may not be chosen, in page order.
 *
 * A page answers availability for the codes it holds, so an item that states nothing is
 * available: the host's silence is never read as a refusal. Partial evidence still answers for
 * the items it holds, so an incomplete domain publishes its unavailable items exactly as a
 * complete one does.
 */
export function hostUnavailableItems(entry: OptionDomainEntry | undefined): readonly OptionItem[] {
  return (optionDomainItems(entry) ?? []).filter((item) => item.available === false);
}

/**
 * The code a host page item's value is stated as, or `undefined` when no code names it.
 *
 * A readiness code is a string or a safe integer, which is what a `string`, `integer` or scalar
 * array domain holds. A value shape the declaration does not admit is still mapped when a code
 * spelling exists: a boolean's codes are the spellings `true` and `false` the declaration uses
 * (`MODEL-3.1.5`), and a duration's code is its amount in the field's unit, so both map back
 * through the same inverse of `optionCodeValue` rather than disappearing from readiness. A
 * malformed page therefore cannot silently grant availability.
 *
 * A record-valued item (`money`, `media_ref`, `timeslot`) has no spelling in
 * `UnavailableOption.code`, which is `string | number`, so the host's `available: false` on such
 * an item is not stated. The limitation is deliberate rather than an oversight: widening the code
 * contract is a separate decision, and inventing a code here would name something the host never
 * offered.
 */
export function hostOptionCode(item: OptionItem): string | number | undefined {
  const value = item.value;
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return isSafeInteger(value) ? value : undefined;
  if (isDurationAmount(value)) return value.amount;
  return undefined;
}

/** Whether a wire value is the duration shape an option amount names, `MODEL-2.1.24`. */
function isDurationAmount(value: WireValue): value is DurationValue {
  const members = wireMembers(value);
  if (members === undefined) return false;
  const amount = members['amount'];
  return typeof amount === 'number' && isSafeInteger(amount) && isDurationUnit(members['unit']);
}

/** One host page item as the derived state states it, or `undefined` when no code names it. */
export function hostUnavailableOption(item: OptionItem): UnavailableOption | undefined {
  const code = hostOptionCode(item);
  if (code === undefined) return undefined;
  return {
    code,
    state: 'unavailable',
    ...(item.unavailableMessageKey === undefined ? {} : { messageKey: item.unavailableMessageKey }),
    ...(item.unavailableParams === undefined ? {} : { params: item.unavailableParams }),
  };
}

/** The values one derived binding holds, as the wire values an option code is matched against. */
export function heldValuesOf(value: ValueState): readonly WireValue[] {
  if (value.kind !== 'value' || value.value === null) return [];
  return isWireArray(value.value) ? value.value : [value.value];
}

/** Whether the record holds one host page item's value at this binding. */
export function holdsItem(item: OptionItem, held: readonly WireValue[]): boolean {
  return held.some((value) => sameWireValue(value, item.value));
}
