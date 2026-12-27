import { renderFieldText, renderValueText, useAsyncOptions } from '@azx-pbc/axiom-react';
import type { FieldProps, RenderControlNode, RenderTranslate } from '@azx-pbc/axiom-react';
import { canonicalizeRestricted, optionCodeValue, sameWireValue } from '@azx-pbc/axiom-runtime';
import type { FieldOption, OptionItem } from '@azx-pbc/axiom-runtime';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent, ReactElement, ReactNode } from 'react';
import { useHostCopy } from '../copy/context.js';
import { unavailableOptionReason, useValueDisplay } from '../display.js';
import {
  ChoiceList,
  OptionsStatus,
  choiceListSource,
  deduplicateOptionItems,
  heldCodeSentence,
  hostChoiceEntries,
  unmatchedDeclaredCode,
  useChoiceListFocusHandoff,
} from './options-shared.js';
import type { ChoiceEntry } from './options-shared.js';
import { ControlLabel, ReadOnlyValue, useFieldWrite } from './shared.js';
import type { SharedProps } from './shared.js';

/**
 * A boolean painted as a choice.
 *
 * The compiler admits `select`/`radio` on a boolean and states its two codes as the strings
 * `"true"` and `"false"` — a code is the value the control writes, and a boolean's wire value is
 * a JSON boolean. This converts the selected code back to one; writing the code itself would leave
 * the record unchanged and paint the engine's refusal.
 */
export function BooleanChoice({
  node,
  field,
  shared,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: SharedProps;
  readonly translate: RenderTranslate;
}): ReactElement {
  const copy = useHostCopy();
  const display = useValueDisplay();
  const write = useFieldWrite(field);
  const declared = node.declaration.options;
  const options: readonly FieldOption[] =
    declared === undefined
      ? ([
          { code: 'true', labelKey: '' },
          { code: 'false', labelKey: '' },
        ] as const)
      : declared;
  const value = field.value === true ? 'true' : field.value === false ? 'false' : '';
  if (node.control === 'radio') {
    return (
      <fieldset
        className="ax-radio-group"
        id={shared.id}
        tabIndex={-1}
        aria-invalid={shared['aria-invalid']}
        aria-describedby={shared['aria-describedby']}
        aria-busy={shared['aria-busy']}
        disabled={shared.disabled}
        onBlur={(event) => {
          if (event.currentTarget.contains(event.relatedTarget)) return;
          shared.onBlur();
        }}
      >
        <legend className="ax-label">
          <ControlLabel label={node.label} required={field.a11y.required} />
        </legend>
        {options.map((option, index) => {
          const code = String(option.code);
          return (
            <label key={code} className="ax-choice">
              <input
                id={`${shared.id}-${String(index)}`}
                className="ax-control--radio"
                type="radio"
                name={shared.id}
                value={code}
                checked={value === code}
                disabled={shared.disabled}
                aria-required={shared['aria-required']}
                onChange={() => write(code === 'true')}
              />
              <span>
                {option.labelKey === ''
                  ? (display(code === 'true', node.declaration.primitive) ?? code)
                  : translate(option.labelKey)}
                {option.deprecated === true ? copy.deprecatedSuffix() : null}
              </span>
            </label>
          );
        })}
      </fieldset>
    );
  }
  return (
    <select
      {...shared}
      value={value}
      onChange={(event: ChangeEvent<HTMLSelectElement>) => {
        const next = event.target.value;
        if (next === '') {
          write(null);
          return;
        }
        write(next === 'true');
      }}
    >
      <option value="">{copy.selectPlaceholder()}</option>
      {options.map((option) => {
        const code = String(option.code);
        return (
          <option key={code} value={code}>
            {option.labelKey === ''
              ? (display(code === 'true', node.declaration.primitive) ?? code)
              : translate(option.labelKey)}
            {option.deprecated === true ? copy.deprecatedSuffix() : null}
          </option>
        );
      })}
    </select>
  );
}

/**
 * A non-boolean choice as a real radio group, and a rating as its numbered stops.
 *
 * A `<select>` was the wrong affordance for both: it hides the domain behind a picker, opens a
 * wheel on iOS, and makes a three-stop rating a dropdown. Native radios keep the whole domain
 * visible, move as one tab stop, and take their group name from a `<legend>` — which, unlike the
 * `<label>` a single control uses, cannot be clicked to answer for the user.
 *
 * A rating's stops keep the declared labels (usually numbers 1–5) and add a star that is
 * decoration only, so the word the screen reader hears is the scale's own.
 */
export function ChoiceRadioGroup({
  node,
  field,
  shared,
  entries,
  variant,
  busy = false,
  heldSentence,
  showEmpty = true,
  bodyFallback,
  footer,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: SharedProps;
  readonly entries: readonly ChoiceEntry[];
  readonly variant: 'plain' | 'rating';
  readonly busy?: boolean;
  readonly heldSentence?: string;
  readonly showEmpty?: boolean;
  readonly bodyFallback?: ReactNode;
  readonly footer?: ReactNode;
}): ReactElement {
  const copy = useHostCopy();
  const write = useFieldWrite(field);
  const groupDisabled = shared.disabled || busy;
  return (
    <fieldset
      className={variant === 'rating' ? 'ax-radio-group ax-rating' : 'ax-radio-group'}
      // The group is the element a summary link lands on; `-1` makes it focusable by script
      // without adding a tab stop of its own. The radios follow it as one tab stop.
      id={shared.id}
      tabIndex={-1}
      aria-invalid={shared['aria-invalid']}
      aria-describedby={shared['aria-describedby']}
      aria-busy={busy ? true : shared['aria-busy']}
      disabled={groupDisabled}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        shared.onBlur();
      }}
    >
      <legend className="ax-label">
        <ControlLabel label={node.label} required={field.a11y.required} />
      </legend>
      {bodyFallback !== undefined
        ? bodyFallback
        : entries.map((entry, index) => (
            <label key={entry.key} className="ax-choice">
              <input
                id={`${shared.id}-${String(index)}`}
                className="ax-control--radio"
                type="radio"
                name={shared.id}
                value={entry.code}
                checked={sameWireValue(field.value, entry.value)}
                disabled={groupDisabled}
                aria-required={shared['aria-required']}
                onChange={() => write(entry.value)}
              />
              <span>
                {variant === 'rating' ? (
                  <span className="ax-rating-star" aria-hidden="true">
                    ★{' '}
                  </span>
                ) : null}
                {entry.label}
                {entry.deprecated === true ? copy.deprecatedSuffix() : null}
              </span>
            </label>
          ))}
      {heldSentence === undefined ? null : (
        <p className="ax-hint" data-held-value="">
          {heldSentence}
        </p>
      )}
      {showEmpty && entries.length === 0 ? (
        <p className="ax-hint" role="status" data-empty-options="">
          {copy.emptyOptions()}
        </p>
      ) : null}
      {footer}
    </fieldset>
  );
}

/**
 * A choice whose declared affordance is a filtering combobox.
 *
 * The input keeps the typed query, the listbox filters on the visible labels, and only an
 * explicit choice (a click, or Enter on the active option) writes a value. Arrow keys move the
 * active option through `aria-activedescendant`, so focus never leaves the input and a keyboard
 * user hears each candidate as they pass it. Typing nothing must not select anything: the
 * placeholder problem a `<select>` has cannot arise here. Prefix matches lead substring matches
 * so typing the start of a label finds it first. The hint below the input states the contract in
 * one sentence, because filtering plus Enter-to-commit is not what a native select does.
 */
export function ComboboxEntry({
  node,
  field,
  shared,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: SharedProps;
  readonly translate: RenderTranslate;
}): ReactElement {
  const copy = useHostCopy();
  const write = useFieldWrite(field);
  const options = node.declaration.options ?? [];
  const listId = `${shared.id}-listbox`;
  const hintId = `${shared.id}-combobox-hint`;
  const [query, setQuery] = useState<string | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const selected = options.find((option) =>
    sameWireValue(optionCodeValue(node.declaration, option.code), field.value),
  );
  // A held code no option matches leaves the entry empty: the typed text is a query, never the
  // record, so showing the stale label would turn it into a filter that hides the domain. The
  // sentence below the input says what the record holds and why it is not offered.
  const heldCode = unmatchedDeclaredCode(options, field.value);
  const heldSentence =
    heldCode === undefined ? undefined : heldCodeSentence(field, translate, copy);
  const text = query ?? (selected === undefined ? '' : translate(selected.labelKey));
  // The selected label is not a query: opening the list offers the whole domain, and only what
  // the user types narrows it. Otherwise focusing a selected combobox would hide every other
  // option and a reader could not change their answer.
  const needle = query === undefined ? '' : query.trim().toLowerCase();
  const lowered = (option: FieldOption): string => translate(option.labelKey).toLowerCase();
  const matching =
    needle === '' ? options : options.filter((option) => lowered(option).includes(needle));
  // Prefix matches lead substring matches, keeping declaration order inside each run: typing the
  // start of a label must not bury it under a longer label that merely contains those letters.
  const filtered =
    needle === ''
      ? matching
      : [
          ...matching.filter((option) => lowered(option).startsWith(needle)),
          ...matching.filter((option) => !lowered(option).startsWith(needle)),
        ];
  const active = filtered[Math.min(activeIndex, filtered.length - 1)];
  // A list with no candidate is not a listbox: the control stays closed rather than announcing
  // an empty popup, and `aria-activedescendant` never names an option that is not painted.
  const showList = open && filtered.length > 0;
  const comboboxDescribed = [shared['aria-describedby'], hintId]
    .filter((entry) => entry !== undefined && entry !== '')
    .join(' ');
  const choose = (option: FieldOption): void => {
    write(optionCodeValue(node.declaration, option.code));
    setQuery(undefined);
    setOpen(false);
    setActiveIndex(0);
  };
  return (
    <>
      <input
        {...shared}
        aria-describedby={comboboxDescribed === '' ? undefined : comboboxDescribed}
        type="text"
        role="combobox"
        autoComplete={node.hints.web.autoComplete}
        aria-autocomplete="list"
        aria-expanded={showList}
        {...(showList
          ? {
              'aria-controls': listId,
              ...(active === undefined
                ? {}
                : { 'aria-activedescendant': `${shared.id}-option-${String(activeIndex)}` }),
            }
          : {})}
        value={text}
        onFocus={() => setOpen(true)}
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          const next = event.target.value;
          setQuery(next);
          setOpen(true);
          setActiveIndex(0);
          // Emptying the entry is a clear, exactly as it is in a text field; a prefix still
          // being typed writes nothing until it names an option.
          if (next === '') write(null);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            if (!showList) {
              setOpen(true);
              return;
            }
            setActiveIndex((index) => Math.min(index + 1, filtered.length - 1));
            return;
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActiveIndex((index) => Math.max(index - 1, 0));
            return;
          }
          if (event.key === 'Home') {
            event.preventDefault();
            if (!showList) setOpen(true);
            setActiveIndex(0);
            return;
          }
          if (event.key === 'End') {
            event.preventDefault();
            if (!showList) setOpen(true);
            setActiveIndex(Math.max(filtered.length - 1, 0));
            return;
          }
          if (event.key === 'Enter' && showList && active !== undefined) {
            event.preventDefault();
            choose(active);
            return;
          }
          if (event.key === 'Escape') {
            setOpen(false);
            setQuery(undefined);
          }
        }}
        onBlur={() => {
          setOpen(false);
          setQuery(undefined);
          shared.onBlur();
        }}
      />
      <p className="ax-hint" id={hintId}>
        {copy.comboboxHint()}
      </p>
      {heldSentence === undefined ? null : (
        <p className="ax-hint" data-held-value="">
          {heldSentence}
        </p>
      )}
      {filtered.length === 0 ? (
        <p className="ax-hint" role="status" data-empty-options="">
          {copy.emptyOptions()}
        </p>
      ) : null}
      {showList ? (
        <ul className="ax-rank-list" id={listId} role="listbox" aria-label={node.label}>
          {filtered.map((option, index) => (
            <li
              key={String(option.code)}
              id={`${shared.id}-option-${String(index)}`}
              role="option"
              aria-selected={sameWireValue(
                optionCodeValue(node.declaration, option.code),
                field.value,
              )}
              {...(index === activeIndex ? { 'data-active': '' } : {})}
              // Selecting on mousedown keeps focus in the input: the blur that a click would
              // cause is what would otherwise close the list before the choice lands.
              onMouseDown={(event) => {
                event.preventDefault();
                choose(option);
              }}
            >
              {translate(option.labelKey)}
              {option.deprecated === true ? copy.deprecatedSuffix() : null}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/**
 * A choice whose domain the host loads on demand, `[MODEL-3.1.8]`.
 *
 * The items come from `useAsyncOptions`, keyed by the declared dependencies, so a source offers
 * the values the window the form holds asks for and one change reloads one source. The selected
 * item is matched by the wire contract's own equality, because a timeslot is an object rather
 * than a code. A `combobox` over the same domain is `SearchableChoice`: the one declaration that
 * states a filtering affordance gets a search.
 */
export function AsyncChoice({
  node,
  field,
  shared,
  rowKey,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: SharedProps;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement {
  const pages = useAsyncOptions(node.fieldId, rowKey);
  const copy = useHostCopy();
  const display = useValueDisplay();
  const write = useFieldWrite(field);
  // The query belongs to the host-choice composite, not to one affordance it can temporarily
  // replace: an unreadable basis or an availability list must not revive an invisible filter.
  const [query, setQuery] = useState<string | undefined>(undefined);
  // This owner outlives the availability branch it can replace, so it is the one that can hand
  // the keyboard on to the control that takes the branch's place. The combobox input stays mounted
  // and enabled while a refreshed page is in flight, so it accepts focus immediately; select and
  // radio controls disable or replace their target until the refreshed page settles.
  const handoff = useChoiceListFocusHandoff(
    shared,
    node.control !== 'combobox' && pages.readable && !pages.resolved && pages.error === undefined,
  );
  const items = deduplicateOptionItems(pages.items);
  const heldValue =
    field.value === undefined || field.value === null || field.withheld === true
      ? undefined
      : field.value;
  const heldInItems =
    heldValue !== undefined && items.some((item) => sameWireValue(item.value, heldValue));
  const heldOffered =
    heldValue === undefined || heldInItems
      ? undefined
      : pages.offered.find((item) => sameWireValue(item.value, heldValue));
  // Keep a committed choice visible while the loaded pages are incomplete evidence, and keep any
  // value this basis already offered in `pages.offered` even if the current page window omits it.
  // Once the complete domain has answered without offering the value, it is withdrawn rather than
  // painted as a bookable choice.
  const keepUnloadedHeld =
    heldValue !== undefined &&
    !heldInItems &&
    heldOffered === undefined &&
    pages.readable &&
    !pages.domainComplete;
  const displayedItems: readonly OptionItem[] =
    heldOffered !== undefined
      ? [...items, heldOffered]
      : keepUnloadedHeld
        ? [...items, { value: heldValue, labelKey: '' }]
        : items;
  const selected = displayedItems.findIndex((item) => sameWireValue(item.value, field.value));
  // A picker whose domain has not arrived offers nothing yet: its first page is still loading,
  // so the select is not usable and states that it is busy while the status line announces it.
  const busy = pages.readable && pages.loading;
  // The loaded page is the domain a reader is choosing from, so a code the record refuses is
  // painted in place: the answers are the record's own, and the labels are the page's. The list
  // replaces the search too, because a page that states availability cannot be painted by a
  // native affordance and the declared form of the control is already that list.
  if (choiceListSource(node, field) === 'host') {
    return (
      <>
        <ChoiceList
          node={node}
          field={field}
          shared={handoff.shared}
          entries={hostChoiceEntries(
            displayedItems,
            field.unavailableOptions ?? [],
            node.label,
            translate,
            copy,
            display,
            node.declaration,
          )}
          multiple={false}
          allowClear={node.control !== 'radio' && node.control !== 'rating'}
          onFocus={handoff.onListFocus}
        />
        <OptionsStatus
          pages={pages}
          copy={copy}
          controlId={shared.id}
          includeEmpty={!keepUnloadedHeld}
        />
      </>
    );
  }
  if (node.control === 'combobox') {
    // A domain keyed by a value this device may not read is not a search the reader can use: no
    // page is requested, every candidate would be missing, and an empty entry that accepts text
    // would say nothing about why. The value the record holds is painted instead.
    if (!pages.readable) {
      return (
        <>
          <ReadOnlyValue field={field} id={shared.id} control={node.control} />
          <OptionsStatus pages={pages} copy={copy} controlId={shared.id} />
        </>
      );
    }
    return (
      <SearchableChoice
        node={node}
        field={field}
        shared={handoff.shared}
        {...(rowKey === undefined ? {} : { rowKey })}
        translate={translate}
        query={query}
        setQuery={setQuery}
        onFocus={handoff.onListFocus}
      />
    );
  }
  if (node.control === 'radio' || node.control === 'rating') {
    const entries = pages.readable
      ? hostChoiceEntries(
          displayedItems,
          [],
          node.label,
          translate,
          copy,
          display,
          node.declaration,
        )
      : [];
    const heldFallback =
      !pages.readable && heldValue !== undefined ? (
        <p className="ax-hint" data-readonly={field.fieldId}>
          <bdi>{renderFieldText(field, display)}</bdi>
        </p>
      ) : undefined;
    return (
      <ChoiceRadioGroup
        node={node}
        field={field}
        shared={shared}
        entries={entries}
        variant={node.control === 'rating' ? 'rating' : 'plain'}
        busy={busy}
        showEmpty={false}
        {...(heldFallback === undefined ? {} : { bodyFallback: heldFallback })}
        footer={
          <OptionsStatus
            pages={pages}
            copy={copy}
            controlId={shared.id}
            includeEmpty={!keepUnloadedHeld}
          />
        }
      />
    );
  }
  return (
    <>
      <select
        {...shared}
        aria-busy={busy ? true : shared['aria-busy']}
        disabled={shared.disabled || busy}
        value={selected === -1 ? '' : String(selected)}
        onChange={(event: ChangeEvent<HTMLSelectElement>) => {
          const value = event.target.value;
          // `Number('')` is `0`, so the placeholder would otherwise read as "choose the first
          // slot". The placeholder is the no-choice entry and writes `null`.
          if (value === '') {
            write(null);
            return;
          }
          const item = displayedItems[Number(value)];
          if (item !== undefined && item.available !== false) write(item.value);
        }}
      >
        <option value="">{copy.selectPlaceholder()}</option>
        {displayedItems.map((item, index) => {
          const label =
            item.labelKey === ''
              ? renderValueText(item.value, display, node.declaration.primitive)
              : translate(item.labelKey);
          const reason = unavailableOptionReason(item, label, translate, copy);
          return (
            <option
              key={canonicalizeRestricted(item.value)}
              value={String(index)}
              disabled={reason !== undefined}
              aria-disabled={reason === undefined ? undefined : true}
            >
              {label}
              {item.deprecated === true ? copy.deprecatedSuffix() : null}
              {reason === undefined ? null : ` (${reason})`}
            </option>
          );
        })}
      </select>
      <OptionsStatus
        pages={pages}
        copy={copy}
        controlId={shared.id}
        includeEmpty={!keepUnloadedHeld}
      />
    </>
  );
}

/**
 * A host-loaded domain the reader can search, `[MODEL-3.1.8]`.
 *
 * The input is the query and nothing else: what the reader types narrows the host's pages, and
 * the record changes only when an option is chosen or the entry is cleared to empty (writing
 * `null`). Enter on text that names nothing writes nothing, Escape restores the committed value,
 * and emptying the entry clears the field to `null` and restores the first page.
 * The committed label is read from the domain the pages have offered rather than from the last
 * page, so a value chosen out of a search keeps its words when the search moves on; it is not
 * painted as one of the current matches, because the page the reader is looking at may not hold
 * it.
 *
 * A page for the current text has not arrived yet while the pages are loading, and the empty
 * result states its own sentence: a search that matches nothing is a different answer from a
 * source that offers nothing.
 */
function SearchableChoice({
  node,
  field,
  shared,
  rowKey,
  translate,
  query,
  setQuery,
  onFocus,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: SharedProps;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
  readonly query: string | undefined;
  readonly setQuery: (query: string | undefined) => void;
  readonly onFocus?: () => void;
}): ReactElement {
  const pages = useAsyncOptions(node.fieldId, rowKey);
  const copy = useHostCopy();
  const display = useValueDisplay();
  const write = useFieldWrite(field);
  const listId = `${shared.id}-listbox`;
  const hintId = `${shared.id}-combobox-hint`;
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const list = useRef<HTMLUListElement | null>(null);
  // A page that marks a code unavailable paints the choice list instead of this search (see
  // `choiceListSource`), so this list states no availability answer and no entry is refused.
  const entries = hostChoiceEntries(
    deduplicateOptionItems(pages.items),
    [],
    node.label,
    translate,
    copy,
    display,
    node.declaration,
  );
  const held = field.value === undefined || field.value === null ? undefined : field.value;
  const blankQuery = query === undefined || query.trim() === '';
  // A held value the incomplete pages have not offered yet is still painted in the entry, so a
  // blank query must not also claim the domain offers nothing. An active search keeps its
  // no-match sentence beside the retained record value.
  const suppressEmpty = blankQuery && held !== undefined && pages.readable && !pages.domainComplete;
  const committedItem =
    held === undefined ? undefined : pages.offered.find((item) => sameWireValue(item.value, held));
  const committed =
    held === undefined
      ? ''
      : committedItem === undefined || committedItem.labelKey === ''
        ? renderValueText(held, display, node.declaration.primitive)
        : translate(committedItem.labelKey);
  const text = query ?? committed;
  const busy = pages.readable && pages.loading;
  // A list with no candidate is not a listbox: the control stays closed rather than announcing
  // an empty popup, and `aria-activedescendant` never names an option that is not painted. A
  // page still in flight holds the list open and busy, so the reader is told the answer is the
  // host's rather than seeing the list disappear on every keystroke.
  const showList = open && (busy || entries.length > 0);
  // The active entry is read through the list rather than stored: a page that arrives after a
  // dependency moved can hold fewer options than the reader had moved through, and an index past
  // the end would name an option that is not painted and commit one that is.
  const activeAt = entries.length === 0 ? -1 : Math.min(activeIndex, entries.length - 1);
  const active = activeAt === -1 ? undefined : entries[activeAt];
  const described = [shared['aria-describedby'], hintId]
    .filter((entry) => entry !== undefined && entry !== '')
    .join(' ');
  useEffect(() => {
    if (!showList) return;
    const painted = list.current?.children[activeAt];
    // `scrollIntoView` is a browser behaviour; a DOM without layout (jsdom) has none.
    if (painted instanceof HTMLElement) painted.scrollIntoView?.({ block: 'nearest' });
  }, [showList, activeAt]);
  const search = (next: string): void => {
    setQuery(next);
    setOpen(true);
    setActiveIndex(0);
    pages.search(next);
    // Emptying the entry clears a committed answer, matching static `ComboboxEntry`.
    if (next === '') write(null);
  };
  const resetSearch = (): void => {
    setQuery(undefined);
    setOpen(false);
    setActiveIndex(0);
    // The entry shows the value the record holds, so the pages go back to the first one the
    // source offers rather than staying narrowed by text that is no longer on screen.
    pages.search('');
  };
  const choose = (entry: ChoiceEntry): void => {
    write(entry.value);
    resetSearch();
  };
  /** Moves the active entry, clamped to the list the current page paints. */
  const move = (to: number): void => {
    setActiveIndex(Math.max(0, Math.min(to, entries.length - 1)));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    // Composing readers use the same arrows, Escape and Enter to operate the IME. Those keys
    // belong to the text composition, not to a candidate the record could commit.
    if (event.nativeEvent.isComposing) return;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!showList) setOpen(true);
        else move(activeAt + 1);
        return;
      case 'ArrowUp':
        event.preventDefault();
        move(activeAt - 1);
        return;
      case 'Home':
        event.preventDefault();
        if (!showList) setOpen(true);
        move(0);
        return;
      case 'End':
        event.preventDefault();
        if (!showList) setOpen(true);
        move(entries.length - 1);
        return;
      // Only an entry commits. Text that names no option is a search that found nothing, and
      // writing it would turn the record into free text the domain never offered.
      case 'Enter':
        if (!showList || active === undefined) return;
        event.preventDefault();
        choose(active);
        return;
      case 'Escape':
        resetSearch();
        return;
      default:
        return;
    }
  };
  const leave = (destination: EventTarget | null): void => {
    if (destination instanceof HTMLElement) {
      const paging = destination.closest('[data-options-more]');
      // Moving between this entry and its own paging action stays inside one composite control.
      // Another control's action, and a return from paging to this entry, are distinguished by id.
      if (destination.id === shared.id || paging?.getAttribute('data-options-more') === shared.id) {
        return;
      }
    }
    resetSearch();
    shared.onBlur();
  };
  return (
    <>
      <input
        {...shared}
        aria-describedby={described === '' ? undefined : described}
        type="text"
        role="combobox"
        autoComplete={node.hints.web.autoComplete}
        aria-autocomplete="list"
        aria-expanded={showList}
        {...(showList ? { 'aria-controls': listId } : {})}
        {...(showList && active !== undefined
          ? { 'aria-activedescendant': `${shared.id}-option-${String(activeAt)}` }
          : {})}
        value={text}
        onFocus={() => {
          onFocus?.();
          setOpen(true);
        }}
        onChange={(event: ChangeEvent<HTMLInputElement>) => search(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={(event) => leave(event.relatedTarget)}
      />
      <p className="ax-hint" id={hintId}>
        {copy.comboboxHint()}
      </p>
      {showList ? (
        <ul
          ref={list}
          className="ax-rank-list"
          id={listId}
          role="listbox"
          aria-label={node.label}
          aria-busy={busy ? true : undefined}
        >
          {entries.map((entry, index) => (
            <li
              key={entry.key}
              id={`${shared.id}-option-${String(index)}`}
              role="option"
              aria-selected={sameWireValue(entry.value, field.value)}
              {...(index === activeAt ? { 'data-active': '' } : {})}
              // Selecting on mousedown keeps focus in the input: the blur a click would cause
              // is what would otherwise close the list before the choice lands.
              onMouseDown={(event) => {
                event.preventDefault();
                choose(entry);
              }}
            >
              {entry.label}
              {entry.deprecated === true ? copy.deprecatedSuffix() : null}
            </li>
          ))}
        </ul>
      ) : null}
      <OptionsStatus
        pages={pages}
        copy={copy}
        controlId={shared.id}
        includeEmpty={!suppressEmpty}
        emptySentence={blankQuery ? copy.emptyOptions() : copy.noMatches()}
        onLeave={leave}
      />
    </>
  );
}
