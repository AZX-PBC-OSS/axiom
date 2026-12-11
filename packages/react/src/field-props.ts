import type {
  CompiledField,
  EngineOutcome,
  FieldAccess,
  FieldMessage,
  UnavailableOption,
  WireValue,
  WithheldReason,
} from '@azx-pbc/axiom-runtime';
import type { FieldComputation } from '@azx-pbc/axiom-runtime';
import type { FieldError } from './field-error.js';
import type { InputHints } from './hints.js';

export type { FieldComputation, FieldMessage } from '@azx-pbc/axiom-runtime';

/**
 * The element id one binding's control uses, under one provider's prefix.
 *
 * Two facts make up the id, and both are needed:
 *
 * - The prefix identifies the form session. `bindingKey` alone is the same string in every
 *   provider over one artifact, so two forms on a page emitted duplicate `id`, `htmlFor` and
 *   `aria-describedby` values and the second form's label and error text pointed at the first
 *   form's control. `FormProvider` supplies one prefix per mount (`useId()` by default, or the
 *   host's `idPrefix`), so the ids differ by session and every relation resolves inside its own.
 * - The key is percent-encoded because a natural row key is user text: a row called
 *   `kitchen island` keys as `f_label@string:kitchen island`, and an id with a space breaks every
 *   `htmlFor`/`aria-describedby` that names it. The encoding is injective, so two bindings never
 *   share an id. `%`, `@` and `.` are not CSS identifier characters, so a `#id` selector needs
 *   `CSS.escape`; `htmlFor`, `aria-describedby` and `getElementById` need no escaping.
 *
 * The prefix is encoded too, so a host's readable `idPrefix` cannot reintroduce an invalid id.
 */
export function fieldDomId(idPrefix: string, bindingKey: string): string {
  return `${encodeIdComponent(idPrefix)}-${encodeIdComponent(bindingKey)}`;
}

/**
 * One id component, encoded per UTF-16 code unit.
 *
 * `encodeURIComponent` refuses an unpaired surrogate with `URIError`, and a natural row key is a
 * string a host may have read from anywhere. Encoding each code unit keeps every JavaScript
 * string representable, and `%uXXXX` is distinct from every `%XX` escape the built-in emits, so
 * two distinct lone surrogates cannot collapse into one id.
 */
function encodeIdComponent(value: string): string {
  let encoded = '';
  for (const unit of value.split('')) {
    const code = unit.charCodeAt(0);
    encoded +=
      code >= 0xd800 && code <= 0xdfff
        ? `%u${code.toString(16).toUpperCase().padStart(4, '0')}`
        : encodeURIComponent(unit);
  }
  return encoded;
}

/**
 * The identifier a binding renders its failure text into.
 *
 * Derived from `bindingKey`, so a field and each of its rows have distinct ids without the host
 * inventing a convention. It tracks the committed address, deliberately: an in-place edit of a
 * natural key moves the id, so `fieldDomId(prefix, bindingKey) === a11y.controlId` stays exact and
 * a summary's `href` still points at the control the failure is on. The element stays mounted
 * across that move because a control is keyed by `renderKey`, not by this id.
 *
 * `@` separates the role from the key because it is always `%40` inside an encoded component, and
 * a row key is user text: a row called `r1.error` must not own the id that carries row `r1`'s
 * failure (`fieldErrorId(prefix, '…@string:r1')`).
 */
export function fieldErrorId(idPrefix: string, bindingKey: string): string {
  return `${fieldDomId(idPrefix, bindingKey)}@error`;
}

/**
 * The identifier a binding renders its description text into, beside `fieldErrorId`.
 *
 * A control that shows both a description and a failure names both ids in `aria-describedby`,
 * in that order, or swaps to the failure alone.
 */
export function fieldDescriptionId(idPrefix: string, bindingKey: string): string {
  return `${fieldDomId(idPrefix, bindingKey)}@description`;
}

/** What a control puts on the element it renders, so assistive technology agrees with the UI. */
export interface FieldA11y {
  readonly required: boolean;
  /** `showError`, not `invalid`: a rule that decided before the host's display rule said so is silent. */
  readonly invalid: boolean;
  /** Whether the control is disabled; a `read_only` control is not (it is `readOnly`). */
  readonly disabled: boolean;
  /** Whether the control is read-only and must stay focusable and copyable. */
  readonly readOnly: boolean;
  /**
   * The element id the control uses, `fieldDomId(prefix, bindingKey)`.
   *
   * Use it for `id` and for the `htmlFor` of the label. It is not `bindingKey`: that is the
   * session's cache key, it carries no session identity (two providers over one artifact agree on
   * it) and a natural row key may carry spaces, which an HTML id cannot.
   */
  readonly controlId: string;
  /**
   * The id the failure text renders into, `fieldErrorId(prefix, bindingKey)`.
   *
   * The binding states the relation; the host paints the element. A control sets
   * `aria-describedby={showError ? a11y.errorId : a11y.descriptionId}` and renders
   * `<p id={a11y.errorId}>`, so the relation resolves without a host-wide id convention and two
   * rows of one array cannot collide.
   */
  readonly errorId: string;
  /**
   * The id the description text renders into, `fieldDescriptionId(prefix, bindingKey)`.
   *
   * Present exactly when the binding declares a `descriptionKey`. Absent otherwise, so a control
   * that puts it in `aria-describedby` never points at an element nothing renders; a host that
   * paints its own help text must supply its own id.
   */
  readonly descriptionId?: string;
  /**
   * Whether an asynchronous answer this control is waiting for is in flight.
   *
   * It is true only while a submission that will settle a server-tier check on this binding is
   * running. At rest a `deferred` check is a fact the device has not decided, reported as a
   * `deferred` entry in `errors`, not a loading state, so `aria-busy` must not advertise a
   * control as permanently busy. It is not `isSubmitting`, which belongs to the form and is read
   * from `useFormState()`.
   */
  readonly busy: boolean;
}

/**
 * The evaluated state of one binding: everything a control renders, and nothing else.
 *
 * It is a projection of the engine's frozen per-binding state plus the session facts the engine
 * does not own, including whether the control was touched, whether the value moved from its
 * baseline, and the host's display rules, so a component never holds a value tree of its own.
 *
 * Painting guide: one affordance reads one answer. `mayWrite` is the only fillability answer;
 * when it is false, a write reaches `setValue` and is refused, so an affordance without a
 * read-only state paints the value as static text instead of an interactive control. `disabled`
 * states the element attribute and never whether a write would be accepted. `readOnly` states
 * that the resolved access is exactly `read_only`, in which case a text input stays focusable
 * and copyable while every other affordance paints static text.
 *
 * | `mayWrite` | `readOnly` | `disabled` | paint                                                  |
 * | true       | false      | false      | the interactive control                                |
 * | false      | true       | false      | read-only text input, or static text where the        |
 * |            |            |            | affordance has no read-only state                      |
 * | false      | false      | true       | static text (`text`), or a disabled control            |
 * | false      | false      | false      | static text (`text`); the binding is masked, hidden,  |
 * |            |            |            | computed, or a `signature_ref`                         |
 */
export interface FieldProps {
  readonly fieldId: string;
  /** The row this binding names, absent for a field binding. */
  readonly rowKey?: string | number;
  /** `fieldId`, or `fieldId@<wire-typed row key>`; the key every cache and summary uses. */
  readonly bindingKey: string;
  /**
   * The mounted lifetime of this control for a React `key`, a memo boundary and a local draft.
   *
   * Session-owned. It separates the two identities a binding has: `bindingKey`,
   * `a11y.controlId` and `rowKey` track the committed wire address, which an in-place edit of a
   * natural key moves on every keystroke, while this tracks the mounted control, which must not
   * move with it. Key a control with `key={field.renderKey}`: a control re-keyed on the address
   * remounts mid-typing, losing focus and the character the user just typed.
   *
   * A top-level binding's value is constant for the session — a top-level `reset()` keeps the same
   * control mounted while the writer behind it changes — and moves when the binding itself does
   * (another field, another provider prefix). A row binding's value stays put across a reorder and
   * across an in-place edit of the row's own key, and is fresh for a row that arrives: an append,
   * a re-appended key, a row a `replace()` added, or any row of a session that was `reset()`.
   *
   * A host keys with it and never reads or stores it: it is not an engine address, DOM id,
   * persistence id or submitted value, and the only one that spells an address is the temporary
   * identity a preview gives a row committed state has not minted yet.
   */
  readonly renderKey: string;
  /** The artifact's declaration, which a formatting layer reads. */
  readonly descriptor: CompiledField;
  /** The submitted value, or `undefined` when absent or withheld by access. */
  readonly value: WireValue | undefined;
  /**
   * The text this binding shows, whatever its domain.
   *
   * `value` is the wire union: a money amount is an object, an authored empty value is `null`,
   * so a control that interpolated it rendered `[object Object]` or the word `null`. This is the
   * one display answer, the same text `renderFieldText(field)` returns: `maskedText` beside a
   * withheld value, a writer's value for a computed field, a money amount in its declared scale,
   * and `''` for absent. A control that *edits* a value reads `useFieldValue` for the tagged
   * domain; this is for the label, the read-only control and the summary.
   */
  readonly text: string;
  /**
   * The value the device was delivered when the session was opened, or re-baselined by a reset.
   *
   * It is the baseline as this device may *read* it, so it is `undefined` for a value the access
   * answer withholds, because delivering the record's stored value here would disclose it.
   * `dirty` is measured against the record's baseline rather than this projection, so a value
   * that becomes readable is not an edit.
   */
  readonly initialValue: WireValue | undefined;
  readonly access: FieldAccess;
  /**
   * Whether the binding is on the screen: neither the field, an enclosing container, nor (for a
   * row binding) that row's own resolved access is `hidden`; a member is delivered only through
   * its container, and no `visible` rule failed.
   */
  readonly visible: boolean;
  /** Whether a control may accept user input: access permits a write and `enabled` rules pass. */
  readonly enabled: boolean;
  /**
   * Whether an interactive affordance may accept a user write at all.
   *
   * It is the runtime's one fillability answer (`fillable`): the write predicate (the access
   * permits a user write and every `enabled` rule passes) plus the facts the engine refuses
   * before it (no writer owns the value, the field is not a `signature_ref`) and visibility. A
   * checkbox, a `<select>`, a `Pressable` or any other affordance with no read-only state gates
   * on this: when it is false,
   * paint the value as static text (`text`) rather than an interactive control, or the write
   * reaches `setValue` and throws `WriteRefusedError`. A text input is the one exception only
   * when the answer is false for `read_only` access: it may stay focusable and copyable with
   * `readOnly`. Every other false answer, including masked, computed, a `signature_ref`, a failed
   * `enabled` rule or a hidden binding, paints static or disabled.
   *
   * Not `enabled`: `enabled` states the access and `enabled` rules alone, so a writer-owned value
   * and a `signature_ref` are `enabled` but never `mayWrite`.
   */
  readonly mayWrite: boolean;
  /**
   * Whether the host's signature-capture affordance may capture and commit a signature for this
   * binding.
   *
   * `mayWrite` is always `false` for a `signature_ref` because no user write may fill one directly;
   * `maySign` is the companion gate: `true` exactly when the declaration is `signature_ref`, the
   * binding is visible and enabled, access is `read_write`, and no writer owns the value.
   */
  readonly maySign: boolean;
  /**
   * Whether a host sets `disabled` on the control.
   *
   * Not `!enabled`: a `read_only` binding is `!enabled` but stays focusable and copyable, so it
   * is announced by `readOnly`, not disabled. A field a failed `enabled` rule or an access that
   * withholds writing (other than `read_only`) stops is disabled. Neither attribute says whether
   * a write would be accepted; `mayWrite` is that answer.
   */
  readonly disabled: boolean;
  /** Whether the resolved access is exactly `read_only` (`[ACCESS-1.2.1]`). */
  readonly readOnly: boolean;
  readonly required: boolean;
  /**
   * How many entries an array binding holds, when the device can count them, `MODEL-2.1.17`.
   *
   * Present exactly on an array binding whose declaration states `minItems` or `maxItems` and
   * whose value this device may read or whose writer decided. `undefined` is an answer too: a
   * withheld list states no length, and a host must not infer one from the absence of this
   * member.
   */
  readonly rowCount?: number;
  /**
   * The declared entry-count refusal, if the array is outside its range.
   *
   * The host writes the sentence: `{count} of at least {limit}` for `belowMin`, or
   * `{count} of at most {limit}` for `aboveMax`. It is also in `errors` as
   * `kind: "cardinality"`, so a summary that reads one error list sees the same refusal.
   */
  readonly countViolation?: {
    readonly kind: 'belowMin' | 'aboveMax';
    readonly count: number;
    readonly limit: number;
  };
  readonly computation: FieldComputation;
  /**
   * The option codes this record may not choose now, `ENGINE-7.1.7`.
   *
   * One answer per code, whether the declaration stated the condition or a host page marked the
   * item `available: false`; the two are merged at the runtime and never re-decided here. A
   * control paints a code it finds in this list as selectable-but-unavailable rather than as an
   * offered choice, and a binding the record holds stays in the value (`RULES-7.1.6` never
   * clears it). Absent when every offered code is available, so a control reads presence rather
   * than an empty list to decide whether availability applies at all.
   *
   * The reason travels with the answer: `messageKey` and `params` when the declaration or the
   * page stated words, and `cause` on an undetermined code, which the host writes its own
   * sentence for.
   */
  readonly unavailableOptions?: readonly UnavailableOption[];
  /** Every `validate` message targeting this binding, in artifact order. */
  readonly messages: readonly FieldMessage[];
  /**
   * Every reason this binding cannot be submitted as it stands, plus the last entry the session
   * refused. Only a blocking member stops a submission; a `row-key` entry states an attempted
   * write the record would not take.
   *
   * This is the engine's fact list: it states every reason even when the host's reveal policy has
   * not painted it yet. Read `visibleErrors` for the reasons to show now.
   */
  readonly errors: readonly FieldError[];
  /**
   * The reasons a control paints now, in artifact order.
   *
   * It is `errors` filtered by the session's reveal policy: a failure on a binding the user has
   * not visited waits under `showErrors: "touched"`, a rule whose operands the user has not
   * supplied waits even on a visited binding, and a failure already painted stays painted until
   * it is corrected. A warning, a refused entry and the reasons a submit has just revealed are
   * included. `readOnlyDiagnostics` remains the separate display list for a read-only binding.
   */
  readonly visibleErrors: readonly FieldError[];
  /** The subset of `errors` a `read_only` or `masked` binding produced, for display only. */
  readonly readOnlyDiagnostics: readonly FieldError[];
  /** Whether any error blocks a submission on this device. */
  readonly invalid: boolean;
  /**
   * Whether the control shows a failure: any blocking member of `visibleErrors`, or a refused
   * entry.
   *
   * A refused write is an answer to something the user just did, so it is shown immediately and
   * is not deferred by the reveal policy; a warning is in `visibleErrors` without making the
   * control invalid.
   */
  readonly showError: boolean;
  /**
   * The failures a control renders now, in artifact order.
   *
   * It is `visibleErrors` when `showError` is true, and the painted warnings alone otherwise: a
   * warning is visible without making the control invalid, while a blocking failure and a
   * refused entry wait for `showError`. Read this in a control; read `errors` for a summary
   * and `visibleErrors` for custom reveal chrome. Always present on props `useField` returns;
   * see `PublishedFieldProps`.
   */
  readonly announce?: readonly FieldError[];
  /**
   * Whether the user has visited this binding: it lost focus, or its value changed deliberately.
   *
   * A programmatic write the session accepts is a deliberate change too. `dirty` answers a
   * different question, whether the record moved from the one the session opened with, so a
   * host can be touched without being dirty and dirty without being touched (`reset`).
   */
  readonly touched: boolean;
  /**
   * Whether the *record* moved from the session's baseline for this binding.
   *
   * The comparison is against what the record held, never against what access delivered: a
   * `masked` value the host widens, a `hidden` value, or a server-redacted one was always there,
   * so an access change is not an edit. A computed value is not an edit either: a writer owns
   * it. A value this device may no longer read reports `false`, because it cannot compare what
   * it may not see and the submission projection would not carry it.
   */
  readonly dirty: boolean;
  /**
   * The static text a control renders in place of an input, present exactly when the resolved
   * access is `masked`.
   *
   * The record holds a value this device may not read, so there is nothing for a control to
   * bind: render this text, never an input, a `<select>` or a buffered control. It is the host's
   * `maskedDisplay` for this field, the text `text` already carries, or `''` when the host
   * supplied none; it is never derived from the value or its length. A masked binding is never a
   * buffer: `useBufferedInput` has no value to start from, and every keystroke would be refused.
   */
  readonly maskedText: string | undefined;
  /**
   * Whether this binding's value state is withheld from the device.
   *
   * Derived where `maskedText` is, from the value state the engine publishes: true exactly when
   * that state is `withheld`, so a host never infers it from `value === undefined` (which also
   * states an absent value). A `masked` binding is never an edit target: render `maskedText` or
   * `text`, never an input. A `write_only` binding with `mayWrite === true` is different even when
   * it is withheld (a stored or redacted value the device cannot read): it stays an editable
   * blind-write control, and the non-blocking `access` entry in `errors` is the deferral notice to
   * render beside it. That entry retires once the session writes a value. A `deferred` entry does
   * not: it is a server-tier rule the device cannot settle, whatever the control holds. Gate the
   * affordance on `mayWrite`, never on `withheld`.
   */
  readonly withheld: boolean;
  /**
   * Why the record withholds the value, present exactly when it does and absent otherwise, so a
   * host reads presence rather than `undefined`.
   */
  readonly withheldReason?: WithheldReason;
  readonly a11y: FieldA11y;
  readonly hints: InputHints;
  /**
   * An opaque token that changes exactly when this binding's published props are replaced, so
   * a host may use it as a memo key. It spells no value.
   */
  readonly signature: string;
  /**
   * Writes one value for this binding. The identity is owned by the store, so it is stable
   * across renders and safe to pass to a memoised child or an effect dependency. It refuses by
   * throwing the runtime's structured write error.
   */
  readonly setValue: (value: WireValue) => void;
  /** `setValue`, under the handler name a control binds to `onChange`. */
  readonly onChange: (value: WireValue) => void;
  /**
   * Writes one value for this binding without throwing for an expected refusal.
   *
   * It judges the write the way `setValue` does (the same guard, the same declaration parse,
   * the same engine verdict) and returns the engine outcome instead of throwing it: a refused
   * outcome carries the code the throwing door raises as `WriteRefusedError`, and a committed
   * one carries the patches the write applied. A reference no binding addresses (an undeclared
   * id, a row the record does not hold) still throws, because that is a programmer error rather
   * than an answer to user intent. The identity is owned by the store, so it is stable across
   * renders. Prefer this in an event handler; keep `setValue` where a throw already unwinds to
   * a boundary the host paints. Always present on props `useField` returns; see
   * `PublishedFieldProps`.
   */
  readonly trySetValue?: (value: WireValue) => EngineOutcome;
  /** `trySetValue` for the authored empty value, `null`. */
  readonly trySetNull?: () => EngineOutcome;
  /** `trySetValue` for removing the value from the record. */
  readonly tryRemoveValue?: () => EngineOutcome;
  /** Writes the authored empty value, `null`. */
  readonly setNull: () => void;
  /** Removes the value from the record. */
  readonly removeValue: () => void;
  /**
   * Records that a control for this binding lost focus. A no-op on a binding that is not
   * writable or not visible, because a control the user could not use was never visited.
   */
  readonly onBlur: () => void;
}

/**
 * The props a control actually renders: `FieldProps` with every derived member present.
 *
 * The snapshot layer states the members it owns and leaves these absent; the store extends each
 * snapshot once per published state, so a props object read through `useField` always carries
 * them. `withheldReason` is the one member presence still decides: it is present exactly when
 * the record withholds the value, and absent otherwise. A host holding a bare `FieldProps`
 * narrows with a check rather than a cast.
 */
export type PublishedFieldProps = Omit<
  FieldProps,
  'announce' | 'trySetValue' | 'trySetNull' | 'tryRemoveValue'
> & {
  readonly announce: readonly FieldError[];
  readonly trySetValue: (value: WireValue) => EngineOutcome;
  readonly trySetNull: () => EngineOutcome;
  readonly tryRemoveValue: () => EngineOutcome;
};
