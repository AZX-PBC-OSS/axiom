import { renderValueText, translateMessage } from '@azx-pbc/axiom-react';
import type {
  AsyncOptionList,
  FieldProps,
  RenderControlNode,
  RenderTranslate,
  ValueDisplay,
} from '@azx-pbc/axiom-react';
import { canonicalizeRestricted, optionCodeValue, sameWireValue } from '@azx-pbc/axiom-runtime';
import type { FieldOption, OptionItem, UnavailableOption, WireValue } from '@azx-pbc/axiom-runtime';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactElement } from 'react';
import { useHostCopy } from '../copy/context.js';
import type { HostCopy } from '../copy/core.js';
import { OptionsMore } from '../options-more.js';
import { ControlLabel, errorTextOf, useFieldWrite, visibleErrorsOf } from './shared.js';
import type { SharedProps } from './shared.js';

/**
 * One entry of a choice list: the value it writes, the words it shows, and its availability.
 *
 * `state` is the runtime's answer, never a second decision made here: a declared condition and a
 * host page's `available: false` both arrive in `field.unavailableOptions`, and `reason` is either
 * the sentence the declaration or the page stated or the host's own words for the case.
 */
export interface ChoiceEntry {
  /** The value the record takes when the entry is pressed; `null` is the no-choice entry. */
  readonly value: WireValue;
  readonly key: string;
  /** The wire code, kept for a `data-` attribute rather than for a sentence. */
  readonly code: string;
  readonly label: string;
  readonly deprecated?: boolean;
  readonly state?: 'unavailable' | 'undetermined';
  readonly reason?: string;
}

/**
 * Why one offered code may not be chosen, in the words the page renders, `ENGINE-7.1.7`.
 *
 * A declaration that states a reason key has its words translated; a host page that states none,
 * and a code whose availability is still undecided, fall back to the host's own sentence, because
 * the artifact never declared one and the catalogue must not invent a message key.
 */
function availabilityWords(
  answer: UnavailableOption,
  fieldLabel: string,
  optionLabel: string,
  translate: RenderTranslate,
  copy: HostCopy,
): Pick<ChoiceEntry, 'state' | 'reason'> {
  if (answer.messageKey !== undefined) {
    return {
      state: answer.state,
      reason: translateMessage(
        translate,
        answer.messageKey,
        answer.params,
        answer.paramsWithheld,
        copy.withheldMessage,
      ),
    };
  }
  return {
    state: answer.state,
    reason:
      answer.state === 'unavailable'
        ? copy.unavailableOption(optionLabel)
        : copy.undeterminedOption(fieldLabel, optionLabel, answer.cause ?? 'unknown'),
  };
}

/**
 * How a control's options reach a choice list, or `undefined` when it paints its own affordance.
 *
 * The list is used exactly when the record's own answer states that an offered code may not be
 * chosen, and that answer already merges a declared condition with a host page's item, so one
 * condition decides the caption's home and the widget alike. Three shapes are left alone: a
 * `timeslot` page's value is a slot record the runtime states no code for, a `rank` orders its
 * options rather than selecting among them, and a `barcode` always keeps its manual text entry.
 */
export function choiceListSource(
  node: RenderControlNode,
  field: FieldProps,
): 'declared' | 'host' | undefined {
  const { declaration } = node;
  if (field.unavailableOptions === undefined || field.unavailableOptions.length === 0)
    return undefined;
  if (node.control === 'rank' || node.control === 'timeslot' || node.control === 'barcode')
    return undefined;
  if (declaration.options !== undefined) return 'declared';
  return declaration.optionSource?.kind === 'host' ? 'host' : undefined;
}

/** The declared domain as choice entries, each carrying the record's availability answer. */
export function declaredChoiceEntries(
  node: RenderControlNode,
  field: FieldProps,
  translate: RenderTranslate,
  copy: HostCopy,
): readonly ChoiceEntry[] {
  const answers = field.unavailableOptions ?? [];
  return (node.declaration.options ?? []).map((option) => {
    const label = translate(option.labelKey);
    const answer = answers.find((entry) => sameWireValue(entry.code, option.code));
    return {
      // The runtime owns the code-to-wire mapping: boolean and duration choices do not hold
      // their source code as the record's value.
      value: optionCodeValue(node.declaration, option.code),
      key: `declared:${String(option.code)}`,
      code: String(option.code),
      label,
      ...(option.deprecated === true ? { deprecated: true } : {}),
      ...(answer === undefined
        ? {}
        : availabilityWords(answer, node.label, label, translate, copy)),
    };
  });
}

/**
 * A host option's code as a DOM value and a `data-option-code` hook state it.
 *
 * A primitive code is its own text. A structured value has no such text — `String(value)` collapses
 * every record to `[object Object]` and every list to a comma-joined one — so it is stated as its
 * canonical wire text, which is also the identity the choice list compares membership by. The code
 * is only ever a hook and a form value; the entry's `value` is what a press writes.
 */
function hostChoiceCode(value: WireValue): string {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return canonicalizeRestricted(value);
}

/** A loaded page as choice entries, matched to the record's answer for the same code. */
export function hostChoiceEntries(
  items: readonly OptionItem[],
  answers: readonly UnavailableOption[],
  fieldLabel: string,
  translate: RenderTranslate,
  copy: HostCopy,
  display: ValueDisplay,
  declaration: RenderControlNode['declaration'],
): readonly ChoiceEntry[] {
  const primitive =
    declaration.primitive === 'array' ? declaration.items?.primitive : declaration.primitive;
  return items.map((item, index) => {
    const label =
      item.labelKey === ''
        ? renderValueText(item.value, display, primitive)
        : translate(item.labelKey);
    const answer = answers.find((entry) => sameWireValue(entry.code, item.value));
    return {
      value: item.value,
      key: `host:${String(index)}:${canonicalizeRestricted(item.value)}`,
      code: hostChoiceCode(item.value),
      label,
      ...(item.deprecated === true ? { deprecated: true } : {}),
      ...(answer === undefined
        ? {}
        : availabilityWords(answer, fieldLabel, label, translate, copy)),
    };
  });
}

/**
 * A multiple-selection write with the held values no painted entry represents.
 *
 * A host page is a window onto its domain, not the whole record. Values outside that window were
 * not toggled, so they keep their existing order ahead of the selected entries' painted order.
 */
export function withUnpaintedHeldValues(
  heldValues: readonly WireValue[],
  paintedValues: readonly WireValue[],
  selectedValues: readonly WireValue[],
): WireValue[] {
  const painted = new Set(paintedValues.map((value) => canonicalizeRestricted(value)));
  return [
    ...heldValues.filter((value) => !painted.has(canonicalizeRestricted(value))),
    ...selectedValues,
  ];
}

/**
 * The keyboard hand-off a host choice list owes the affordance that replaces it.
 *
 * A page refresh can remove the entry the reader was on, and the availability branch can give way
 * to the declared control. Both take the focused element out of the document, and a browser drops
 * focus to `<body>` rather than to what replaced it. The list cannot make that hand-off itself,
 * because the list is what is being removed, so the owner whose lifetime spans the remount
 * remembers the request and answers it after the replacement has painted.
 *
 * The request is spent once it lands, which is the same contract `OptionsStatus` and the rank
 * control keep. A request that stayed armed would reclaim focus from the page body on every later
 * render of this owner, whether a host page settled or a sibling wrote, long after the reader had
 * left of their own accord, and a move the reader did not cause is the one WCAG 3.2.1 forbids. It
 * is not spent before it lands either: the replacement can be painted in a later commit than the
 * one that dropped focus, so a render with nothing to hand on to leaves the request outstanding.
 */
export function useChoiceListFocusHandoff(
  shared: SharedProps,
  pending = false,
): {
  readonly shared: SharedProps;
  readonly onListFocus: () => void;
} {
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (!restoreFocus.current || pending) return;
    const active = document.activeElement;
    const control = document.getElementById(shared.id);
    // Focus inside this binding's own affordance says the entry the reader was on is still
    // painted, so the hand-off is not due and a later render must still be able to make it.
    if (active !== null && control !== null && control.contains(active)) return;
    if (active === null || active === document.body) {
      if (control !== null) {
        restoreFocus.current = false;
        control.focus();
        if (document.activeElement !== control) restoreFocus.current = true;
      }
      return;
    }
    // The reader is on an element the page can name, so they moved on: there is nothing to hand
    // the keyboard on to and a later render must not take it back from them.
    restoreFocus.current = false;
  });
  // `ChoiceList` keeps the hand-off in an effect's dependencies, so the callback is one identity
  // for the owner's lifetime rather than a new one per render.
  const onListFocus = useCallback(() => {
    restoreFocus.current = true;
  }, []);
  return {
    shared: {
      ...shared,
      onBlur: () => {
        // A named exit is the reader's own move: there is nothing to hand the keyboard on to.
        restoreFocus.current = false;
        shared.onBlur();
      },
    },
    onListFocus,
  };
}

/**
 * A choice field whose options stay selectable when the record may not hold them.
 *
 * A native `<select>` and a native radio both express "unavailable" by removing the option from
 * the tab order or refusing the click, which is exactly what a reader needs here: the reason is
 * read at the option, and pressing an unavailable option still hands the write to the session so
 * a host can stage the alternative it suggests. So every entry is a focusable `option` carrying
 * `aria-selected` and, when the record refuses its code, `aria-disabled` and the sentence that
 * says why. Focus moves by arrow, `Home` and `End`, and one entry is the list's tab stop; `Enter`
 * and `Space` write, as a click does.
 *
 * The HTML `disabled` attribute is never set: an unavailable option is announced as such and
 * stays pressable, and a field-level refusal is announced on the list while `writeTo` keeps the
 * write from reaching the session.
 */
export function ChoiceList({
  node,
  field,
  shared,
  entries,
  multiple,
  allowClear,
  onFocus,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: SharedProps;
  readonly entries: readonly ChoiceEntry[];
  readonly multiple: boolean;
  readonly allowClear: boolean;
  readonly onFocus?: () => void;
}): ReactElement {
  const copy = useHostCopy();
  const write = useFieldWrite(field);
  const labelId = `${shared.id}-label`;
  // The entry the list focuses when a reader tabs to it, and the one the arrows move from. It is
  // the record's own choice until the reader moves it, so the list opens where the answer is.
  const [movedTo, setMovedTo] = useState<number | undefined>(undefined);
  const list = useRef<HTMLUListElement | null>(null);
  const focusWithin = useRef(false);
  useEffect(() => {
    return () => {
      // A write can make the last refused code available and replace this list with the declared
      // control. If the reader was inside the list, land on that replacement rather than <body>.
      // An async host hands this to its owner, whose lifetime covers the page refresh too.
      if (onFocus === undefined && focusWithin.current) {
        document.getElementById(shared.id)?.focus();
      }
    };
  }, [onFocus, shared.id]);
  // A key no declared code can spell, because a code is any string: the no-choice entry is the
  // one entry that belongs to no domain.
  const options =
    allowClear && !multiple
      ? [{ value: null, key: 'no-choice', code: '', label: copy.selectPlaceholder() }, ...entries]
      : entries;
  // One comparison states both what the record holds and what a press toggles: a wire value is
  // identified by its canonical text, which is how the checkbox group beside this list decides
  // membership too. Two comparators would let the entry the reader sees selected and the entry a
  // press removes disagree.
  const heldValues = multiple && Array.isArray(field.value) ? field.value : [];
  const held = new Set(heldValues.map((value) => canonicalizeRestricted(value)));
  const isSelected = (entry: ChoiceEntry): boolean => {
    if (multiple) return held.has(canonicalizeRestricted(entry.value));
    if (entry.value === null) return field.value === undefined || field.value === null;
    return field.value !== undefined && sameWireValue(field.value, entry.value);
  };
  const chosen = options.findIndex((entry) => isSelected(entry));
  const active =
    options.length === 0 ? -1 : Math.min(movedTo ?? Math.max(chosen, 0), options.length - 1);
  const focusAt = (index: number): void => {
    setMovedTo(index);
    const painted = list.current?.querySelectorAll<HTMLElement>('[role="option"]');
    painted?.[index]?.focus();
  };
  const activate = (entry: ChoiceEntry): void => {
    if (!multiple) {
      write(entry.value);
      return;
    }
    // A multiple selection writes the entries in the order they are painted, never in the order
    // the reader happened to press them, so two records holding one set hold one array. A host
    // page is only a window onto its domain: values held outside that window are not entries the
    // reader toggled and stay in the record in their existing order.
    const next = new Set(held);
    const token = canonicalizeRestricted(entry.value);
    if (next.has(token)) next.delete(token);
    else next.add(token);
    write(
      withUnpaintedHeldValues(
        heldValues,
        options.map((option) => option.value),
        options
          .filter((option) => next.has(canonicalizeRestricted(option.value)))
          .map((option) => option.value),
      ),
    );
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>, index: number): void => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        focusAt(Math.min(index + 1, options.length - 1));
        return;
      case 'ArrowUp':
        event.preventDefault();
        focusAt(Math.max(index - 1, 0));
        return;
      case 'Home':
        event.preventDefault();
        focusAt(0);
        return;
      case 'End':
        event.preventDefault();
        focusAt(options.length - 1);
        return;
      // Enter and Space are the two ways a keyboard presses a button, and an option is one: the
      // write is the same one a pointer makes, so the session decides what happens to it.
      case 'Enter':
      case ' ': {
        event.preventDefault();
        const entry = options[index];
        if (entry !== undefined) activate(entry);
        return;
      }
      default:
        return;
    }
  };
  return (
    <fieldset
      className="ax-choice-list"
      {...(shared.disabled ? { 'aria-disabled': true } : {})}
      onFocus={() => {
        focusWithin.current = true;
        onFocus?.();
      }}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        focusWithin.current = false;
        shared.onBlur();
      }}
    >
      <legend className="ax-label" id={labelId}>
        <ControlLabel label={node.label} required={field.a11y.required} />
      </legend>
      <ul
        ref={list}
        // The list is the control a summary link and this binding's `id` name, and it is
        // focusable by script so a link lands on it without adding a tab stop of its own.
        id={shared.id}
        tabIndex={-1}
        role="listbox"
        aria-labelledby={labelId}
        aria-describedby={shared['aria-describedby']}
        aria-invalid={shared['aria-invalid']}
        aria-required={shared['aria-required']}
        aria-busy={shared['aria-busy']}
        {...(multiple ? { 'aria-multiselectable': true } : {})}
      >
        {options.map((entry, index) => {
          const entryId = `${shared.id}-option-${String(index)}`;
          const reasonId = `${entryId}-reason`;
          return (
            <li
              key={entry.key}
              id={entryId}
              className="ax-option"
              role="option"
              // The name is the entry's own visible text: the label, and the reason when the
              // record refuses the code. `label-content-name-mismatch` (WCAG 2.5.3) requires the
              // name to contain what is painted, because a voice user reads the reason on screen
              // and addresses the option by it.
              aria-labelledby={
                entry.reason === undefined ? `${entryId}-label` : `${entryId}-label ${reasonId}`
              }
              aria-selected={isSelected(entry)}
              {...(entry.state === 'unavailable' ? { 'aria-disabled': 'true' as const } : {})}
              {...(entry.state === undefined ? {} : { 'data-option-state': entry.state })}
              data-option-code={entry.code}
              tabIndex={index === active ? 0 : -1}
              onClick={() => activate(entry)}
              onKeyDown={(event) => onKeyDown(event, index)}
            >
              <span className="ax-option-label" id={`${entryId}-label`}>
                {entry.label}
                {entry.deprecated === true ? copy.deprecatedSuffix() : null}
              </span>{' '}
              {/* The space is the word boundary the accessible-name comparison reads: without it
                  the label and the reason are one token, and a reader addressing the entry by the
                  reason is not. It sits between two grid items, so it paints nothing. */}
              {entry.reason === undefined ? null : (
                <span className="ax-option-reason" id={reasonId} data-option-reason="">
                  {entry.reason}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

/**
 * Deduplicates paginated host items by canonical wire value, keeping each value's first position
 * while taking the latest page's item so updated labels or availability replace stale entries.
 */
export function deduplicateOptionItems(items: readonly OptionItem[]): readonly OptionItem[] {
  const indexByKey = new Map<string, number>();
  const unique: OptionItem[] = [];
  for (const item of items) {
    const key = canonicalizeRestricted(item.value);
    const existing = indexByKey.get(key);
    if (existing === undefined) {
      indexByKey.set(key, unique.length);
      unique.push(item);
    } else {
      unique[existing] = item;
    }
  }
  return unique;
}

/**
 * The page states a host-loaded domain reports, painted under the control that offers it.
 *
 * Loading, a domain that resolved to nothing, a page the loader refused and a domain that holds
 * further pages are different answers, so each has its own line or action. An unresolved page and
 * one whose dependency is withheld state neither loading nor an empty domain, and a page that
 * states another page is not yet an empty domain.
 *
 * `controlId` is the id of whichever affordance this domain is painted through: a press that
 * finishes the domain removes the action it was pressed on, and the reader's keyboard has to land
 * on the control rather than on the document.
 */
export function OptionsStatus({
  pages,
  copy,
  controlId,
  includeEmpty = true,
  emptySentence,
  onLeave,
}: {
  readonly pages: AsyncOptionList;
  readonly copy: HostCopy;
  readonly controlId: string;
  /** A checkbox group paints its own empty sentence; every other control delegates it here. */
  readonly includeEmpty?: boolean;
  /** What an empty domain says: a search that matched nothing states its own sentence. */
  readonly emptySentence?: string;
  /** Moves focus from the paging action, naming where it went. */
  readonly onLeave?: (destination: EventTarget | null) => void;
}): ReactElement {
  return (
    <>
      <p className="ax-hint" role="status" data-options-status="">
        {pages.readable && pages.loading ? copy.loadingOptions() : ''}
      </p>
      {includeEmpty &&
      pages.readable &&
      pages.resolved &&
      pages.error === undefined &&
      pages.items.length === 0 &&
      !pages.hasMore ? (
        <p className="ax-hint" role="status" data-empty-options="">
          {emptySentence ?? copy.emptyOptions()}
        </p>
      ) : null}
      {!pages.readable || pages.error === undefined ? null : (
        <div className="ax-error" role="alert" data-options="failed">
          <p>{copy.optionsFailed()}</p>
          <p className="ax-hint" data-options-detail="">
            {pages.error.message}
          </p>
        </div>
      )}
      <OptionsMore
        pages={pages}
        controlId={controlId}
        label={copy.loadMoreOptions()}
        {...(onLeave === undefined ? {} : { onLeave })}
      />
    </>
  );
}

/** A scalar code's text, or the empty string when the wire holds no scalar. */
export function codeText(value: FieldProps['value']): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

/**
 * A scalar code the record holds that no declared option matches, or `undefined`.
 *
 * Only a complete declared domain can answer this: a paginated host page may hold the value on
 * a later page, so async domains never report a held code as missing.
 */
export function unmatchedDeclaredCode(
  options: readonly FieldOption[],
  value: FieldProps['value'],
): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const offered = options.some((option) => sameWireValue(option.code, value));
  return offered ? undefined : codeText(value);
}

/**
 * The sentence a held code is announced with.
 *
 * The field's own invalid-value words win when the engine states them; otherwise the host's
 * generic sentence says the domain no longer offers the value. An unavailable option is a
 * blocker the summary names, while a code no option matches is invalid, so the invalid words
 * are the reuse here.
 */
export function heldCodeSentence(
  field: FieldProps,
  translate: RenderTranslate,
  copy: HostCopy,
): string {
  const label = translate(field.descriptor.labelKey ?? field.fieldId);
  const invalid = visibleErrorsOf(field).find((error) => error.kind === 'invalid-value');
  if (invalid !== undefined) return errorTextOf(invalid, field, translate, copy);
  return copy.invalidValue(label);
}
