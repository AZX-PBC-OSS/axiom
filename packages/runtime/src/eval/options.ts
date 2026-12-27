import type { CompiledField, DurationUnit, WireValue } from '../model/types.js';
import { isWireArray, sameWireValue } from '../model/values.js';

/**
 * One value a domain offers, and nothing else.
 *
 * Eligibility compares values, so a derivation that reads a `field` source's recorded array
 * needs only this much of an option: the array holds values, and the labels live on the field
 * that declared the items. A page's `OptionItem` is one of these with its label key.
 */
export interface OptionValue<V extends WireValue = WireValue> {
  readonly value: V;
}

/**
 * The wire value one declared option code names on its field, `[MODEL-3.1.5]`.
 *
 * A boolean field's option codes are the strings `true` and `false`, "which its control maps to the
 * boolean values": the record holds the boolean, not its spelling. A duration field's codes are
 * amounts in the field's declared unit, so the record holds the duration value. A scalar array's
 * item declaration supplies the primitive and, for durations, the unit. Every other primitive's
 * codes are its values.
 *
 * The domain a field offers and the code a record holds are the same answer asked twice, so one
 * mapping answers both: a code a control paints and a code readiness blocks can never disagree
 * about which option the record selected.
 */
export function optionCodeValue(field: CompiledField, code: string | number): WireValue {
  const item = field.primitive === 'array' ? field.items : undefined;
  const primitive = item?.primitive ?? field.primitive;
  if (primitive === 'boolean') return booleanCodeValue(code);
  if (primitive === 'duration') {
    return durationCodeValue(code, item === undefined ? field.unit : item.unit);
  }
  return code;
}

/**
 * The duration an amount code names in the field's unit, or the code where it is not an amount.
 *
 * The compiler admits only safe-integer amounts on a duration option, so an artifact that states
 * text cannot describe a value any record holds: keeping the code refuses every selection rather
 * than guessing one, exactly as the boolean fallback below does.
 */
function durationCodeValue(code: string | number, unit: DurationUnit | undefined): WireValue {
  return typeof code === 'number' ? { amount: code, unit: unit ?? 'minutes' } : code;
}

/**
 * The boolean a code spells, or the code itself where an artifact states neither spelling.
 *
 * The compiler admits only the two spellings on a boolean field, so a third is an artifact no
 * value can satisfy: keeping it refuses every selection rather than guessing one.
 */
function booleanCodeValue(code: string | number): WireValue {
  if (code === 'true') return true;
  if (code === 'false') return false;
  return code;
}

/**
 * A field's option domain when the document does not declare it, `[MODEL-3.1.8]`.
 *
 * One `OptionItem` is one selectable value and the key that names its label. The value is a
 * wire value rather than a code, so a scalar option, a money amount and a `timeslot` compare by
 * the wire contract's own equality instead of by an `===` that a record-shaped value can never
 * satisfy.
 */
export interface OptionItem<V extends WireValue = WireValue> extends OptionValue<V> {
  /** The message key naming this option's label, resolved through the artifact's catalogue. */
  readonly labelKey: string;
  /** Whether the domain still offers the option but no new selection may choose it. */
  readonly deprecated?: boolean | undefined;
  /**
   * Whether the host's own answer says this option may be chosen, `RULES-7.1.5`.
   *
   * A host-loaded page answers for the codes it holds, because their availability lives in the
   * host's data rather than in the document. Absent means available; `false` is taken as given
   * and never re-decided, so the engine states the host's answer rather than a second opinion.
   */
  readonly available?: boolean | undefined;
  /** The message key of the sentence an item the host marks unavailable states. */
  readonly unavailableMessageKey?: string | undefined;
  /** The message arguments of `unavailableMessageKey`, as the host states them. */
  readonly unavailableParams?: Readonly<Record<string, WireValue>> | undefined;
}

/**
 * Per-response metadata carried beside one page; values are canonical wire values.
 *
 * The page boundary deep-copies and freezes the record, so a host mutation after the loader
 * resolves cannot change a snapshot, and a non-wire value is refused rather than admitted.
 */
export type OptionPageMeta = Readonly<Record<string, WireValue>>;

/**
 * One bounded page of a host-provided domain, `[DATA-5.1.2]`.
 *
 * `nextCursor` is the request that asks for the following page and is `null` on the last one.
 * It is opaque to the caller: a host may use an offset, a primary key or an encoded tuple.
 * A loader clamps its upstream limit so `items` carries at most the requested `pageSize`; a
 * page with more items is refused at the boundary rather than trimmed.
 */
export interface OptionPage<V extends WireValue = WireValue> {
  readonly items: readonly OptionItem<V>[];
  readonly nextCursor: string | null;
  /**
   * Whether the pages loaded so far exhaust the binding's option domain for this basis.
   *
   * When omitted, the page machine infers completeness only from an unfiltered request
   * (`query === ''`) that reaches `nextCursor: null`. A non-null `nextCursor` or a filtered query
   * never makes an incomplete domain complete by inference.
   *
   * Set `domainComplete: false` on a `nextCursor: null` page when the host intentionally returns
   * a bounded, windowed or top-N subset and absence from loaded items must not refuse a held
   * selection as `invalidOption`. Setting `domainComplete: true` alongside a non-null
   * `nextCursor` is contradictory and refused at the page boundary. An explicit `true` with a
   * null cursor is honored as the host's assertion, including on a filtered response whose
   * loader returned the whole domain.
   */
  readonly domainComplete?: boolean | undefined;
  /**
   * Per-response metadata the host states beside this page, such as the time zone a slot
   * page was answered for.
   *
   * It is the host's answer about the response, not about the domain: a later page replaces
   * it whole, and a consumer without a page answers nothing. Absent means the host states
   * nothing, which is indistinguishable from a page that states it as no metadata. The page
   * boundary validates the record as canonical wire values, deep-copies it and freezes it.
   */
  readonly meta?: OptionPageMeta | undefined;
}

/**
 * One binding's loaded host option domain and whether it exhausts the domain for this basis.
 *
 * When `complete` is `true`, `items` is the whole domain, so a held value absent from `items` is
 * refused as `invalidOption` (`[MODEL-3.1.8]`, `[DATA-5.1.3]`). When `complete` is `false`,
 * `items` is partial evidence: loaded items still answer availability and diagnostics, while
 * absence from `items` states no refusal.
 */
export interface OptionDomain<V extends WireValue = WireValue> {
  readonly items: readonly OptionItem<V>[];
  readonly complete: boolean;
}

/** A bare `readonly OptionItem[]` is shorthand for `{ items, complete: true }`. */
export type OptionDomainEntry<V extends WireValue = WireValue> =
  readonly OptionItem<V>[] | OptionDomain<V>;

/**
 * The option value a selection, or one member of a multi-select selection, no longer matches.
 *
 * A selection is eligible when the domain offers a value the wire contract calls equal. That
 * is `sameWireValue` rather than `===`, so `1` and `"1"` stay distinct while a `timeslot` or a
 * money amount compares by its members. An authored `null` — the empty value of every domain —
 * is always eligible. A multi-select reports the first member the domain refuses, mirroring
 * `invalidValue` on a field. A domain that has not answered yet is the caller's to omit; this
 * function judges only the values it is given. It judges a supplied closed list: a caller with
 * partial evidence must keep absence from that list from refusing a held value.
 */
export function ineligibleOptionValue(
  selected: WireValue | undefined,
  items: readonly OptionValue[],
): WireValue | undefined {
  return ineligibleAmong(selected, items, (item) => item.value);
}

/**
 * The same comparison over raw values: the domain a `field` source reads from a recorded array.
 *
 * It is the one comparison body rather than a second rule, and it exists so a derivation over a
 * source array that may hold thousands of values does not allocate a wrapper per value on every
 * pass. Like `ineligibleOptionValue`, it judges a supplied closed list; a caller holding partial
 * evidence must not treat absence as a readiness refusal.
 */
export function ineligibleWireValue(
  selected: WireValue | undefined,
  values: readonly WireValue[],
): WireValue | undefined {
  return ineligibleAmong(selected, values, (value) => value);
}

function ineligibleAmong<T>(
  selected: WireValue | undefined,
  items: readonly T[],
  valueOf: (item: T) => WireValue,
): WireValue | undefined {
  if (selected === undefined || selected === null) return undefined;
  if (isWireArray(selected)) {
    // The array arm is the multi-select selection: every member must be offered.
    for (const member of selected) {
      if (ineligibleAmong(member, items, valueOf) !== undefined) return member;
    }
    return undefined;
  }
  return items.some((item) => sameWireValue(valueOf(item), selected)) ? undefined : selected;
}

/**
 * Whether a closed domain offers every value a selection names, by the wire contract's equality.
 *
 * Like `ineligibleOptionValue`, it answers only for the list it is given; a caller holding
 * partial evidence must not use absence from that list as a readiness refusal.
 */
export function optionEligibility(
  selected: WireValue | undefined,
  items: readonly OptionValue[],
): boolean {
  return ineligibleOptionValue(selected, items) === undefined;
}

/**
 * The refusal code a selection an option domain no longer offers is reported under,
 * `[DATA-5.1.3]`.
 *
 * The runtime states it as the field's `invalidValue`, never as a diagnostic code: the
 * metaschema and the report vocabulary stay closed, and the selected value is not wiped.
 */
export const OPTION_NO_LONGER_ELIGIBLE = 'OPTION_NO_LONGER_ELIGIBLE';

/**
 * The loaded domain of each binding, keyed by the runtime's own `fieldKey`.
 *
 * A host that loads a page hands the derivation this map, so eligibility is decided once
 * inside `deriveFormState` and no caller recomputes it. The engine stores no option state of
 * its own: this is a derivation input, like the record and the access answer. A bare
 * `readonly OptionItem[]` is shorthand for `{ items, complete: true }`; wrap the list in an
 * `OptionDomain` with `complete: false` when it is partial evidence from a page sequence that
 * has not exhausted the domain.
 */
export type OptionDomains = ReadonlyMap<string, OptionDomainEntry>;

/** Whether an option-domain entry is the bare complete item list shorthand. */
export function isOptionItemArray<V extends WireValue>(
  entry: OptionDomainEntry<V>,
): entry is readonly OptionItem<V>[] {
  return Array.isArray(entry);
}

/** The loaded items of one binding's entry, complete or not, or `undefined` when unanswered. */
export function optionDomainItems<V extends WireValue>(
  entry: OptionDomainEntry<V> | undefined,
): readonly OptionItem<V>[] | undefined {
  if (entry === undefined) return undefined;
  return isOptionItemArray(entry) ? entry : entry.items;
}

/** The loaded items of one binding's entry only when they exhaust its domain. */
export function completeOptionDomainItems<V extends WireValue>(
  entry: OptionDomainEntry<V> | undefined,
): readonly OptionItem<V>[] | undefined {
  if (entry === undefined) return undefined;
  if (isOptionItemArray(entry)) return entry;
  return entry.complete ? entry.items : undefined;
}
