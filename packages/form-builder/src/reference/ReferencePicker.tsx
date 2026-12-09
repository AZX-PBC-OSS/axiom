import { useId, useState } from 'react';
import type { KeyboardEvent, ReactElement } from 'react';
import { mergeDefined } from '../merge-defined.js';
import type { DefinedPartial } from '../merge-defined.js';
import { referenceIndex } from './token.js';
import type { FieldReference, ReferableField } from './types.js';

/**
 * The English chrome the picker uses when a host supplies none.
 *
 * Every string is a fallback, never a claim about the document: a host passes its own labels (or
 * its own message formatter) through `labels` to localise the picker. The picker itself carries
 * no document text, because the field labels and the declared ids are the document's and arrive
 * as props.
 */
export interface ReferencePickerLabels {
  /** The visible label above the search input. */
  readonly label: string;
  /** The search input's placeholder. */
  readonly placeholder: string;
  /** Shown when the host supplies no fields. */
  readonly empty: string;
  /** Shown when a search matches nothing. */
  readonly noResults: string;
  /** The accessible name for a field whose page names no group. */
  readonly ungrouped: string;
  /** The hint naming the short token, e.g. "Short token". */
  readonly tokenHint: string;
  /** The button label for one field, receiving the field's translated label. */
  readonly choose: (label: string) => string;
}

/** The overridable chrome, with the package's English defaults. */
export const DEFAULT_REFERENCE_PICKER_LABELS: ReferencePickerLabels = {
  label: 'Insert a question',
  placeholder: 'Search questions',
  empty: 'This form has no questions yet.',
  noResults: 'No question matches that search.',
  ungrouped: 'Questions',
  tokenHint: 'Short name',
  choose: (label: string) => `Insert ${label}`,
};

/** The picker's props: a field view in, one picked reference out. */
export interface ReferencePickerProps {
  /** The fields this picker offers; the caller may narrow them to the operands that fit. */
  readonly fields: readonly ReferableField[];
  /**
   * The full field list tokens are drawn from, when `fields` is a filtered view.
   *
   * A token is a position in the document's field order, not in the current filter: the same field
   * must read `$F7` in every picker, or the short handle an author learned would mean two fields.
   * Omitted, it defaults to `fields`.
   */
  readonly tokenFields?: readonly ReferableField[] | undefined;
  /** Called with the picked field's token, id and label. */
  readonly onPick: (reference: FieldReference) => void;
  readonly labels?: DefinedPartial<ReferencePickerLabels> | undefined;
  readonly disabled?: boolean | undefined;
  /** Mark the search control after its owner has validated the selected reference. */
  readonly invalid?: boolean | undefined;
  /** Called when the author leaves the search control. */
  readonly onBlur?: (() => void) | undefined;
  readonly autoFocus?: boolean | undefined;
  readonly id?: string | undefined;
  readonly className?: string | undefined;
  /** Refuse to render more than this many matches; the search still reaches every field. */
  readonly maxResults?: number | undefined;
}

interface PickerGroup {
  readonly key: string;
  readonly pageLabel: string;
  readonly sectionLabel: string | undefined;
  readonly references: readonly FieldReference[];
}

function groupsOf(
  references: readonly FieldReference[],
  ungrouped: string,
): readonly PickerGroup[] {
  const groups = new Map<
    string,
    { pageLabel: string; sectionLabel?: string; references: FieldReference[] }
  >();
  for (const reference of references) {
    const pageLabel = reference.pageLabel ?? ungrouped;
    const sectionLabel = reference.sectionLabel;
    const key = `${pageLabel}\u0000${sectionLabel ?? ''}`;
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, {
        pageLabel,
        ...(sectionLabel === undefined ? {} : { sectionLabel }),
        references: [reference],
      });
    } else {
      group.references.push(reference);
    }
  }
  return [...groups].map(([key, group]) => ({
    key,
    pageLabel: group.pageLabel,
    sectionLabel: group.sectionLabel,
    references: group.references,
  }));
}

function matches(reference: FieldReference, query: string): boolean {
  if (query.length === 0) return true;
  // A locale-independent fold: the search must match the same fields on every machine, and the
  // package states that it never reads a browser locale.
  const needle = query.toLowerCase();
  return (
    reference.label.toLowerCase().includes(needle) ||
    reference.fieldId.toLowerCase().includes(needle) ||
    reference.token.toLowerCase().includes(needle) ||
    (reference.pageLabel?.toLowerCase().includes(needle) ?? false) ||
    (reference.sectionLabel?.toLowerCase().includes(needle) ?? false)
  );
}

/**
 * A searchable field selector grouped by page and section.
 *
 * Each row shows the field's translated label and its short token; the declared id is what
 * `onPick` carries and what an expression stores, so the author chooses by label without the id
 * appearing as a second, competing name. Keyboard use is the WAI-ARIA combobox pattern: the input
 * keeps focus, `aria-activedescendant` names the active row, and Arrow/Home/End/Enter/Escape move
 * and choose without a second tab stop per option.
 */
export function ReferencePicker(props: ReferencePickerProps): ReactElement {
  const labels: ReferencePickerLabels = mergeDefined(DEFAULT_REFERENCE_PICKER_LABELS, props.labels);
  const reactId = useId();
  const baseId = props.id ?? `axb-reference-${reactId}`;
  const listId = `${baseId}-list`;
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const tokenFields = props.tokenFields ?? props.fields;
  const extra = props.fields.filter(
    (field) => !tokenFields.some((tokenField) => tokenField.fieldId === field.fieldId),
  );
  const index = referenceIndex([...tokenFields, ...extra]);
  const offered = props.fields
    .map((field) => index.byId.get(field.fieldId))
    .filter((reference): reference is FieldReference => reference !== undefined);
  const filtered = offered.filter((reference) => matches(reference, query));
  const limit = props.maxResults === undefined ? filtered.length : Math.max(0, props.maxResults);
  const visible = filtered.slice(0, limit);
  const groups = groupsOf(visible, labels.ungrouped);
  const active = visible[activeIndex];

  const choose = (reference: FieldReference): void => {
    props.onPick(reference);
    setQuery('');
    setOpen(false);
    setActiveIndex(0);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setActiveIndex((current) =>
        visible.length === 0 ? 0 : Math.min(current + 1, visible.length - 1),
      );
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      setActiveIndex((current) => Math.max(current - 1, 0));
      return;
    }
    if (event.key === 'Home') {
      if (!open) return;
      event.preventDefault();
      setActiveIndex(0);
      return;
    }
    if (event.key === 'End') {
      if (!open) return;
      event.preventDefault();
      setActiveIndex(Math.max(visible.length - 1, 0));
      return;
    }
    if (event.key === 'Enter') {
      if (!open || active === undefined) return;
      event.preventDefault();
      choose(active);
      return;
    }
    if (event.key === 'Escape') {
      if (!open) return;
      event.preventDefault();
      setOpen(false);
    }
  };

  const optionId = (position: number): string => `${baseId}-option-${String(position)}`;
  const positions = new Map(visible.map((reference, index) => [reference.fieldId, index]));

  return (
    <div
      className={['axb-reference', props.className].filter(Boolean).join(' ')}
      data-axb-reference=""
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        setOpen(false);
      }}
    >
      <label className="axb-reference__label" htmlFor={`${baseId}-input`}>
        {labels.label}
      </label>
      <input
        id={`${baseId}-input`}
        className="axb-reference__input"
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active !== undefined ? optionId(activeIndex) : undefined}
        placeholder={labels.placeholder}
        value={query}
        disabled={props.disabled === true}
        autoFocus={props.autoFocus === true}
        aria-invalid={props.invalid === true ? true : undefined}
        onBlur={props.onBlur}
        onChange={(event) => {
          setQuery(event.currentTarget.value);
          setOpen(true);
          setActiveIndex(0);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {props.fields.length === 0 ? <p className="axb-reference__empty">{labels.empty}</p> : null}
      {open && props.fields.length > 0 ? (
        <ul id={listId} className="axb-reference__list" role="listbox" aria-label={labels.label}>
          {groups.map((group) => (
            <li
              key={group.key}
              role="group"
              aria-label={group.sectionLabel ?? group.pageLabel}
              className="axb-reference__group"
            >
              <div className="axb-reference__page">{group.pageLabel}</div>
              {group.sectionLabel === undefined ? null : (
                <div className="axb-reference__section">{group.sectionLabel}</div>
              )}
              <ul className="axb-reference__options" role="presentation">
                {group.references.map((reference) => {
                  const current = positions.get(reference.fieldId) ?? 0;
                  const selected = current === activeIndex;
                  return (
                    <li
                      key={reference.fieldId}
                      id={optionId(current)}
                      role="option"
                      aria-selected={selected}
                      className={
                        selected
                          ? 'axb-reference__option axb-reference__option--active'
                          : 'axb-reference__option'
                      }
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => choose(reference)}
                      title={labels.choose(reference.label)}
                    >
                      <span className="axb-reference__field-label">{reference.label}</span>
                      <span className="axb-reference__token" title={labels.tokenHint}>
                        {reference.token}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
          {visible.length === 0 ? (
            <li role="presentation" className="axb-reference__no-results">
              {labels.noResults}
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
