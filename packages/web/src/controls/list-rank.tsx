import { renderValueText, useAsyncOptions, useField } from '@azx-pbc/axiom-react';
import type { FieldProps, RenderControlNode, RenderTranslate } from '@azx-pbc/axiom-react';
import { canonicalizeRestricted, optionCodeValue, sameWireValue } from '@azx-pbc/axiom-runtime';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent, ReactElement } from 'react';
import { useHostCopy } from '../copy/context.js';
import type { HostCopy } from '../copy/core.js';
import { useValueDisplay } from '../display.js';
import { useHostActions } from '../host.js';
import { isWireArray } from '../wire-value.js';
import { MediaListEntry } from './media.js';
import {
  ChoiceList,
  OptionsStatus,
  choiceListSource,
  deduplicateOptionItems,
  hostChoiceEntries,
  useChoiceListFocusHandoff,
  withUnpaintedHeldValues,
} from './options-shared.js';
import { ControlLabel, ReadOnlyValue, useFieldWrite } from './shared.js';
import type { SharedProps } from './shared.js';

/**
 * A freeform list of text entries, typed as one comma-separated line.
 *
 * The comma rule is stated beside the entry through the control's own description relation,
 * and each commit announces how many entries the record now holds.
 *
 * The text is a draft until it is committed, because a controlled value derived from the record
 * erases the separator on the keystroke that types it: the record is `["one"]`, the rendered text
 * is `one`, and a comma written into it is removed before the next character. Keeping the typed
 * line until blur or Enter is what lets a person write a second entry at all.
 */
function FreeformListEntry({
  field,
  shared,
}: {
  readonly field: FieldProps;
  readonly shared: SharedProps;
}): ReactElement {
  const copy = useHostCopy();
  const display = useValueDisplay();
  const write = useFieldWrite(field);
  const committed = isWireArray(field.value)
    ? field.value
        .map((entry) => renderValueText(entry, display, field.descriptor.items?.primitive))
        .join(', ')
    : '';
  const [draft, setDraft] = useState<string | undefined>(undefined);
  // One live region for the entry count, always present so a committed count is announced:
  // a status node that mounts together with its text is silent in some readers.
  const [announcement, setAnnouncement] = useState('');
  const text = draft ?? committed;
  // The comma rule travels in the same description relation the control already carries, so
  // a reader who lands on the entry hears how to write a second one before typing it.
  const hintId = `${shared.id}-tags-hint`;
  const described = [shared['aria-describedby'], hintId]
    .filter((entry) => entry !== undefined && entry !== '')
    .join(' ');
  const commit = (): void => {
    const entries = text
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry !== '');
    write(entries.length === 0 ? null : entries);
    setDraft(undefined);
    setAnnouncement(copy.freeformTagsCount(entries.length));
  };
  return (
    <>
      <input
        {...shared}
        {...(described === '' ? {} : { 'aria-describedby': described })}
        type="text"
        value={text}
        onChange={(event: ChangeEvent<HTMLInputElement>) => setDraft(event.target.value)}
        onBlur={() => {
          commit();
          shared.onBlur?.();
        }}
        onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          commit();
        }}
      />
      <p className="ax-hint" id={hintId}>
        {copy.freeformTagsHint()}
      </p>
      <p className="ax-hint" role="status" data-tags-count="">
        {announcement}
      </p>
    </>
  );
}

/** One choice in a checkbox group, with the value it writes and the text it shows. */
interface CheckboxChoice {
  readonly key: string;
  readonly value: WireValue;
  readonly label: string;
  readonly disabled?: boolean;
  /** A declared option the domain still offers but no longer recommends; never disabling. */
  readonly deprecated?: boolean;
}

/**
 * A multiple selection as a checkbox group.
 *
 * It is the default for every list family: a native `<select multiple>` needs modifier-click on
 * desktop and has no usable affordance on iOS. Each box is a 44 px target, the group carries the
 * field's required/invalid/described-by relations, and the write is the options in declaration
 * order — never the order the user happened to tick them — so two records with the same selection
 * hold the same array.
 */
function CheckboxGroup({
  node,
  field,
  shared,
  choices,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: SharedProps;
  readonly choices: readonly CheckboxChoice[];
}): ReactElement {
  const copy = useHostCopy();
  const write = useFieldWrite(field);
  const heldValues = Array.isArray(field.value) ? field.value : [];
  const selected = new Set(heldValues.map((value) => canonicalizeRestricted(value)));
  const labelId = `${shared.id}-label`;
  const toggle = (choice: CheckboxChoice, checked: boolean): void => {
    const next = new Set(selected);
    const token = canonicalizeRestricted(choice.value);
    if (checked) next.add(token);
    else next.delete(token);
    write(
      withUnpaintedHeldValues(
        heldValues,
        choices.map((choice) => choice.value),
        choices
          .filter((choice) => next.has(canonicalizeRestricted(choice.value)))
          .map((choice) => choice.value),
      ),
    );
  };
  return (
    <fieldset
      className="ax-checklist"
      // The group itself is the element a summary link lands on: a `<label for>` pointing at the
      // first box would make the caption answer the question for the user.
      id={shared.id}
      tabIndex={-1}
      aria-describedby={shared['aria-describedby']}
      aria-invalid={shared['aria-invalid']}
      aria-busy={shared['aria-busy']}
      disabled={shared.disabled}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        shared.onBlur();
      }}
    >
      <legend className="ax-label" id={labelId}>
        <ControlLabel label={node.label} required={field.a11y.required} />
      </legend>
      {choices.map((choice, index) => (
        <label key={choice.key} className="ax-check">
          <input
            id={`${shared.id}-${String(index)}`}
            type="checkbox"
            value={choice.key}
            checked={selected.has(canonicalizeRestricted(choice.value))}
            disabled={shared.disabled || choice.disabled === true}
            aria-required={shared['aria-required']}
            aria-invalid={shared['aria-invalid']}
            aria-describedby={shared['aria-describedby']}
            onChange={(event: ChangeEvent<HTMLInputElement>) =>
              toggle(choice, event.target.checked)
            }
          />
          <span>
            {choice.label}
            {choice.deprecated === true ? copy.deprecatedSuffix() : null}
          </span>
        </label>
      ))}
      {choices.length === 0 ? (
        <p className="ax-hint" role="status" data-empty-options="">
          {copy.emptyOptions()}
        </p>
      ) : null}
    </fieldset>
  );
}

/** Whether this declaration paints the ordered rank editor rather than the static fallback. */
export function paintsRankEditor(node: RenderControlNode): boolean {
  return (
    node.declaration.options !== undefined ||
    node.declaration.optionSource !== undefined ||
    node.declaration.items?.primitive === 'string'
  );
}

/**
 * A list control: a declared option domain is a multiple selection, and a freeform list of
 * strings is comma-separated text. A list of structured items has no text spelling, so it is
 * shown read-only rather than written as a string the item contract would refuse.
 *
 * `rank` is not a multiple selection: a native multi-select reports which options are chosen,
 * never the order the user chose them in. It gets an ordered list whose writes are the order on
 * screen (`MODEL-3.1.6`). A readable media list keeps its previews when read-only: playing an
 * attachment writes nothing, so its rows precede the static fallback.
 */
export function ListEntry({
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
  const copy = useHostCopy();
  const { nativeMultiSelect } = useHostActions();
  const write = useFieldWrite(field);
  const options = node.declaration.options;
  const source = node.declaration.optionSource;
  if (node.declaration.items?.primitive === 'media_ref') {
    return (
      <MediaListEntry
        key={field.renderKey}
        field={field}
        id={shared.id}
        translate={translate}
        accept={node.declaration.accept}
        minBytes={node.declaration.minBytes}
        maxBytes={node.declaration.maxBytes}
      />
    );
  }
  if (field.readOnly) return <ReadOnlyValue field={field} id={shared.id} control={node.control} />;
  if (node.control === 'rank') {
    if (options !== undefined)
      return <StaticRankEntry node={node} field={field} shared={shared} translate={translate} />;
    if (source?.kind === 'field') {
      return (
        <FieldRankEntry
          field={field}
          shared={shared}
          sourceFieldId={source.fieldId}
          label={node.label}
        />
      );
    }
    if (source?.kind === 'host') {
      return (
        <HostRankEntry
          node={node}
          field={field}
          shared={shared}
          {...(rowKey === undefined ? {} : { rowKey })}
          translate={translate}
        />
      );
    }
    // With no domain there is nothing to add, and an assigned-key list may repeat a value. A
    // value-keyed rank editor cannot give those rows distinct identities, so only freeform text
    // keeps the editor; every other unsourced item domain paints through the shared fallback.
    if (!paintsRankEditor(node)) {
      return <ReadOnlyValue field={field} id={shared.id} control={node.control} />;
    }
    return <StaticRankEntry node={node} field={field} shared={shared} translate={translate} />;
  }
  if (options === undefined && source?.kind === 'field') {
    // A `tags` domain declared as another field's recorded array. The domain is that field's
    // current value, read through the same binding; it is not a page list and has no loader.
    return (
      <FieldListEntry node={node} field={field} shared={shared} sourceFieldId={source.fieldId} />
    );
  }
  if (options === undefined && source?.kind === 'host') {
    // A `tags` domain loaded from the host is the same paginated domain a `timeslot` picker uses.
    return (
      <HostListEntry
        node={node}
        field={field}
        shared={shared}
        {...(rowKey === undefined ? {} : { rowKey })}
        translate={translate}
      />
    );
  }
  if (options === undefined) {
    if (node.declaration.items?.primitive !== 'string')
      return <ReadOnlyValue field={field} id={shared.id} control={node.control} />;
    return <FreeformListEntry field={field} shared={shared} />;
  }
  const heldValues: readonly WireValue[] = Array.isArray(field.value) ? field.value : [];
  const held = new Set(heldValues.map((entry) => canonicalizeRestricted(entry)));
  const chosen = new Set(
    options.flatMap((option) =>
      held.has(canonicalizeRestricted(optionCodeValue(node.declaration, option.code)))
        ? [String(option.code)]
        : [],
    ),
  );
  const choices = options.map((option) => ({
    key: String(option.code),
    value: optionCodeValue(node.declaration, option.code),
    label: translate(option.labelKey),
    deprecated: option.deprecated === true,
  }));
  if (!nativeMultiSelect) {
    return <CheckboxGroup node={node} field={field} shared={shared} choices={choices} />;
  }
  return (
    <fieldset
      className="ax-checklist"
      id={`${shared.id}-group`}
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
      <select
        {...shared}
        id={shared.id}
        aria-required={shared['aria-required']}
        multiple
        value={[...chosen]}
        onChange={(event: ChangeEvent<HTMLSelectElement>) => {
          const selected = new Set<string>();
          for (const option of event.target.options) {
            if (option.selected) selected.add(option.value);
          }
          write(
            withUnpaintedHeldValues(
              heldValues,
              choices.map((choice) => choice.value),
              options
                .filter((option) => selected.has(String(option.code)))
                .map((option) => optionCodeValue(node.declaration, option.code)),
            ),
          );
        }}
      >
        {options.map((option) => (
          <option key={String(option.code)} value={String(option.code)}>
            {translate(option.labelKey)}
            {option.deprecated === true ? copy.deprecatedSuffix() : null}
          </option>
        ))}
      </select>
      {options.length === 0 ? (
        <p className="ax-hint" role="status" data-empty-options="">
          {copy.emptyOptions()}
        </p>
      ) : null}
    </fieldset>
  );
}

/**
 * A list control whose domain is a host source.
 *
 * `tags` and `rank` may declare a host `optionSource`; it is the same paginated domain a
 * `timeslot` picker uses, so it resolves through `useAsyncOptions` rather than a bare text box.
 */
function HostListEntry({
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
  const { nativeMultiSelect } = useHostActions();
  const write = useFieldWrite(field);
  const handoff = useChoiceListFocusHandoff(
    shared,
    pages.readable && !pages.resolved && pages.error === undefined,
  );
  const items = deduplicateOptionItems(pages.items);
  const chosen = isWireArray(field.value) ? field.value : [];
  const selected = items.flatMap((item, index) =>
    chosen.some((entry) => sameWireValue(entry, item.value)) ? [String(index)] : [],
  );
  const busy = pages.readable && pages.loading;
  // A multiple selection whose loaded page carries a code the record refuses is painted as the
  // same list, so the reason and the press reach the reader in place of a checkbox it could not
  // tick and a reason it could not read.
  if (choiceListSource(node, field) === 'host') {
    return (
      <>
        <ChoiceList
          node={node}
          field={field}
          shared={handoff.shared}
          entries={hostChoiceEntries(
            items,
            field.unavailableOptions ?? [],
            node.label,
            translate,
            copy,
            display,
            node.declaration,
          )}
          multiple
          allowClear={false}
          onFocus={handoff.onListFocus}
        />
        <OptionsStatus pages={pages} copy={copy} controlId={shared.id} />
      </>
    );
  }
  // A further page does not change the affordance: the group keeps the items it has while one
  // more is requested, rather than handing the reader a native list they did not ask for. The
  // group owns the empty sentence, but the same status component stays mounted across every
  // affordance so the further-page action keeps its press and focus state.
  if (
    pages.readable &&
    pages.resolved &&
    !nativeMultiSelect &&
    pages.error === undefined &&
    (items.length > 0 || !pages.hasMore)
  ) {
    return (
      <>
        <CheckboxGroup
          node={node}
          field={field}
          shared={shared}
          choices={items.map((item, index) => ({
            key: `${String(index)}:${canonicalizeRestricted(item.value)}`,
            value: item.value,
            label:
              item.labelKey === ''
                ? renderValueText(item.value, display, node.declaration.items?.primitive)
                : translate(item.labelKey),
            deprecated: item.deprecated === true,
          }))}
        />
        <OptionsStatus pages={pages} copy={copy} controlId={shared.id} includeEmpty={false} />
      </>
    );
  }
  return (
    <>
      <select
        {...shared}
        multiple
        aria-busy={busy ? true : shared['aria-busy']}
        disabled={shared.disabled || busy}
        value={selected}
        onChange={(event: ChangeEvent<HTMLSelectElement>) => {
          const picked: WireValue[] = [];
          for (const option of event.target.options) {
            if (!option.selected) continue;
            const item = items[Number(option.value)];
            if (item !== undefined) picked.push(item.value);
          }
          write(
            withUnpaintedHeldValues(
              chosen,
              items.map((item) => item.value),
              picked,
            ),
          );
        }}
      >
        {items.map((item, index) => (
          <option
            key={`${String(index)}:${canonicalizeRestricted(item.value)}`}
            value={String(index)}
          >
            {item.labelKey === ''
              ? renderValueText(item.value, display, node.declaration.items?.primitive)
              : translate(item.labelKey)}
            {item.deprecated === true ? copy.deprecatedSuffix() : null}
          </option>
        ))}
      </select>
      <OptionsStatus pages={pages} copy={copy} controlId={shared.id} />
    </>
  );
}

/** A decorated value in a ranking: its label, already resolved for this locale. */
interface RankItem {
  readonly key: string;
  readonly value: WireValue;
  readonly label: string;
}

/**
 * A list control whose domain is another field's recorded array.
 *
 * `optionSource: { kind: "field" }` names a sibling binding, not a page list; asking
 * `useAsyncOptions` for one is a programming error. The domain is that binding's current value,
 * read through the same session, so an edit to the source repaints this picker.
 */
function FieldListEntry({
  node,
  field,
  shared,
  sourceFieldId,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: SharedProps;
  readonly sourceFieldId: string;
}): ReactElement {
  const source = useField(sourceFieldId);
  const copy = useHostCopy();
  const display = useValueDisplay();
  const { nativeMultiSelect } = useHostActions();
  const write = useFieldWrite(field);
  const items: readonly WireValue[] = Array.isArray(source.value) ? source.value : [];
  const chosen: readonly WireValue[] = Array.isArray(field.value) ? field.value : [];
  const selected = items.flatMap((value, index) =>
    chosen.some((entry) => sameWireValue(entry, value)) ? [String(index)] : [],
  );
  if (!nativeMultiSelect) {
    return (
      <CheckboxGroup
        node={node}
        field={field}
        shared={shared}
        choices={items.map((value, index) => ({
          key: `${String(index)}:${canonicalizeRestricted(value)}`,
          value,
          label: renderValueText(value, display, node.declaration.items?.primitive),
        }))}
      />
    );
  }
  return (
    <fieldset
      className="ax-checklist"
      id={`${shared.id}-group`}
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
      <select
        {...shared}
        id={shared.id}
        aria-required={shared['aria-required']}
        multiple
        value={selected}
        onChange={(event: ChangeEvent<HTMLSelectElement>) => {
          const picked: WireValue[] = [];
          for (const option of event.target.options) {
            if (!option.selected) continue;
            const value = items[Number(option.value)];
            if (value !== undefined) picked.push(value);
          }
          write(withUnpaintedHeldValues(chosen, items, picked));
        }}
      >
        {items.map((value, index) => (
          <option key={`${String(index)}:${canonicalizeRestricted(value)}`} value={String(index)}>
            {renderValueText(value, display, node.declaration.items?.primitive)}
          </option>
        ))}
      </select>
      {items.length === 0 ? (
        <p className="ax-hint" role="status" data-empty-options="">
          {copy.emptyOptions()}
        </p>
      ) : null}
    </fieldset>
  );
}

/** A ranking with a static, declared option domain. */
function StaticRankEntry({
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
  const domain: readonly RankItem[] = (node.declaration.options ?? []).map((option) => ({
    key: String(option.code),
    // The runtime owns the code-to-wire mapping: a duration ranking holds `{ amount, unit }`, not
    // the source code, so writing the code would be refused and match no held item.
    value: optionCodeValue(node.declaration, option.code),
    label: translate(option.labelKey),
  }));
  return (
    <RankEditor
      field={field}
      shared={shared}
      label={node.label}
      domain={domain}
      busy={false}
      status=""
      failure={undefined}
    />
  );
}

/** A ranking whose domain is a host source: loaded pages of items. */
function HostRankEntry({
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
  const items = deduplicateOptionItems(pages.items);
  const domain: readonly RankItem[] = items.map((item) => ({
    key: canonicalizeRestricted(item.value),
    value: item.value,
    label:
      item.labelKey === ''
        ? renderValueText(item.value, display, node.declaration.items?.primitive)
        : translate(item.labelKey),
  }));
  return (
    <RankEditor
      field={field}
      shared={shared}
      label={node.label}
      domain={domain}
      busy={pages.loading}
      status={pages.loading ? copy.loadingOptions() : ''}
      failure={pages.error === undefined ? undefined : copy.optionsFailed()}
      failureDetail={pages.error?.message}
    />
  );
}

/** A ranking whose domain is another field's recorded array, read through the same session. */
function FieldRankEntry({
  field,
  shared,
  sourceFieldId,
  label,
}: {
  readonly field: FieldProps;
  readonly shared: SharedProps;
  readonly sourceFieldId: string;
  readonly label: string;
}): ReactElement {
  const source = useField(sourceFieldId);
  const display = useValueDisplay();
  const items: readonly WireValue[] = Array.isArray(source.value) ? source.value : [];
  const domain: readonly RankItem[] = items.map((value, index) => ({
    key: `${String(index)}:${canonicalizeRestricted(value)}`,
    value,
    label: renderValueText(value, display, field.descriptor.items?.primitive),
  }));
  return (
    <RankEditor
      field={field}
      shared={shared}
      label={label}
      domain={domain}
      busy={false}
      status=""
      failure={undefined}
    />
  );
}

/**
 * The orderable list, shared by a declared and a loaded domain.
 *
 * A native `<select multiple>` reports membership, not order, so it can never store a ranking.
 * This control renders the current value as an ordered list; moving, removing or adding writes
 * the array in the order on screen, which is the order the user expressed.
 */
function RankEditor({
  field,
  shared,
  label,
  domain,
  busy,
  status,
  failure,
  failureDetail,
}: {
  readonly field: FieldProps;
  readonly shared: SharedProps;
  readonly label: string;
  readonly domain: readonly RankItem[];
  readonly busy: boolean;
  readonly status: string;
  readonly failure: string | undefined;
  /** The loader's own reason, painted apart from the failure sentence. */
  readonly failureDetail?: string | undefined;
}): ReactElement {
  const copy = useHostCopy();
  const display = useValueDisplay();
  const write = useFieldWrite(field);
  const values: readonly WireValue[] = Array.isArray(field.value) ? field.value : [];
  const entries: readonly RankItem[] = values.map((value) => {
    const match = domain.find((item) => sameWireValue(item.value, value));
    return {
      // A ranking's values are unique, so the value alone is the identity: a move changes the
      // position but not the row, and a key carrying the index would remount it (and lose focus).
      key: canonicalizeRestricted(value),
      value,
      label: match?.label ?? renderValueText(value, display, field.descriptor.items?.primitive),
    };
  });
  const addable = domain.filter(
    (item) => !values.some((value) => sameWireValue(value, item.value)),
  );
  const commit = (next: readonly WireValue[]): void => {
    write(next);
  };
  return (
    <RankOrder
      shared={shared}
      label={label}
      entries={entries}
      addable={addable}
      busy={busy}
      status={status}
      failure={failure}
      failureDetail={failureDetail}
      copy={copy}
      onMove={(index, delta) => {
        const next = [...values];
        const target = index + delta;
        if (target < 0 || target >= next.length) return;
        const moved = next.splice(index, 1)[0];
        if (moved === undefined) return;
        next.splice(target, 0, moved);
        commit(next);
      }}
      onRemove={(index) => {
        commit(values.filter((_, at) => at !== index));
      }}
      onAdd={(value) => {
        commit([...values, value]);
      }}
    />
  );
}

/** Where a rank interaction should leave the keyboard when the list repaints. */
type RankFocus =
  | { readonly where: 'button'; readonly action: 'up' | 'down' | 'remove'; readonly key: string }
  | { readonly where: 'add' };

/** The presentational half of a ranking: an ordered list plus one add picker. */
function RankOrder({
  shared,
  label,
  entries,
  addable,
  busy,
  status,
  failure,
  failureDetail,
  copy,
  onMove,
  onRemove,
  onAdd,
}: {
  readonly shared: SharedProps;
  readonly label: string;
  readonly entries: readonly RankItem[];
  readonly addable: readonly RankItem[];
  readonly busy: boolean;
  readonly status: string;
  readonly failure: string | undefined;
  /** The loader's own reason, painted apart from the failure sentence. */
  readonly failureDetail?: string | undefined;
  readonly copy: HostCopy;
  readonly onMove: (index: number, delta: 1 | -1) => void;
  readonly onRemove: (index: number) => void;
  readonly onAdd: (value: WireValue) => void;
}): ReactElement {
  // Each handle registers itself under its action and its value, so a reordered list still has
  // one address per row and the effect below can hand the keyboard back after the repaint.
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const addPicker = useRef<HTMLSelectElement | null>(null);
  const pendingFocus = useRef<RankFocus | undefined>(undefined);
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => {
    const request = pendingFocus.current;
    if (request === undefined) return;
    pendingFocus.current = undefined;
    if (request.where === 'add' || entries.length === 0) {
      addPicker.current?.focus();
      return;
    }
    const wanted = buttons.current.get(`${request.action}:${request.key}`);
    // A moved row's pressed button may have become disabled at the end of its travel (the first
    // row has no "up"), so its other move handle is the same row's handle.
    const alternate =
      request.action === 'remove'
        ? undefined
        : buttons.current.get(`${request.action === 'up' ? 'down' : 'up'}:${request.key}`);
    const target = [wanted, alternate].find((button) => button !== undefined && !button.disabled);
    if (target !== undefined) {
      target.focus();
      return;
    }
    // The row itself may be gone (a removal whose neighbour was already at its bound). Land on
    // the next enabled handle rather than on `<body>`.
    for (const button of buttons.current.values()) {
      if (!button.disabled) {
        button.focus();
        return;
      }
    }
    addPicker.current?.focus();
  }, [entries]);
  const register = (
    action: 'up' | 'down' | 'remove',
    key: string,
  ): ((element: HTMLButtonElement | null) => void) => {
    return (element) => {
      const token = `${action}:${key}`;
      if (element === null) buttons.current.delete(token);
      else buttons.current.set(token, element);
    };
  };
  const move = (index: number, delta: 1 | -1): void => {
    const entry = entries[index];
    if (entry === undefined) return;
    const position = index + delta + 1;
    if (position < 1 || position > entries.length) return;
    pendingFocus.current = {
      where: 'button',
      action: delta === -1 ? 'up' : 'down',
      key: entry.key,
    };
    setAnnouncement(copy.rankMoved(entry.label, position, entries.length));
    onMove(index, delta);
  };
  const remove = (index: number): void => {
    const entry = entries[index];
    if (entry === undefined) return;
    const next = entries[index + 1] ?? entries[index - 1];
    pendingFocus.current =
      next === undefined ? { where: 'add' } : { where: 'button', action: 'remove', key: next.key };
    setAnnouncement(copy.rankRemoved(entry.label, entries.length - 1));
    onRemove(index);
  };
  return (
    <fieldset
      className="ax-rank"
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
      <legend className="ax-label">{label}</legend>
      {entries.length === 0 ? (
        <p className="ax-hint">{copy.rankEmpty()}</p>
      ) : (
        <ol className="ax-rank-list">
          {entries.map((entry, index) => (
            <li key={entry.key} className="ax-rank-item">
              <span className="ax-rank-label">{entry.label}</span>
              <div className="ax-actions">
                <button
                  type="button"
                  ref={register('up', entry.key)}
                  aria-label={copy.rankMoveUp(entry.label)}
                  disabled={busy || index === 0}
                  onClick={() => move(index, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  ref={register('down', entry.key)}
                  aria-label={copy.rankMoveDown(entry.label)}
                  disabled={busy || index === entries.length - 1}
                  onClick={() => move(index, 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  ref={register('remove', entry.key)}
                  aria-label={copy.rankRemove(entry.label)}
                  disabled={busy}
                  onClick={() => remove(index)}
                >
                  ×
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}
      {/* The fieldset above carries the binding's id and described-by relations; this picker
          uses a distinct id and clears `aria-describedby` so the failure is not announced twice.
          It stays rendered with no addable option so focus can still land here when the list
          empties, and `aria-label` names both the action and the field. */}
      <select
        {...shared}
        id={`${shared.id}-add`}
        aria-describedby={undefined}
        aria-required={shared['aria-required']}
        ref={addPicker}
        className="ax-control ax-control--rank"
        aria-label={copy.rankAddTo(label)}
        disabled={shared.disabled || busy}
        value=""
        onChange={(event: ChangeEvent<HTMLSelectElement>) => {
          const value = event.target.value;
          // The placeholder is the picker's current value, not an option: choosing it is a
          // "no choice" gesture and appends nothing. `Number('')` would be `0`, the first item.
          if (value === '') return;
          const item = addable[Number(value)];
          if (item !== undefined) onAdd(item.value);
        }}
      >
        <option value="">{copy.rankAdd()}</option>
        {addable.map((item, index) => (
          <option key={item.key} value={String(index)}>
            {item.label}
          </option>
        ))}
      </select>
      {/* One live region for the ranking, always present so a message written into it is
          announced: a status node that mounts together with its text is silent in some readers. */}
      <p className="ax-hint" role="status" data-rank-status="">
        {status === '' ? announcement : status}
      </p>
      {failure === undefined ? null : (
        <div className="ax-error" role="alert">
          <p>{failure}</p>
          {failureDetail === undefined ? null : <p className="ax-hint">{failureDetail}</p>}
        </div>
      )}
    </fieldset>
  );
}
