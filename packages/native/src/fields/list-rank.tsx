/**
 * The many-answer controls: `multiselect`, `tags` and `rank`, over a declared option list, another
 * field's recorded array, or a host-supplied page.
 *
 * Every domain here paints the shared option chip as a checkbox and writes the whole selection,
 * so a list or a ranking keeps one selection rule rather than one per source.
 */

import { renderValueText, useAsyncOptions, useField } from '@azx-pbc/axiom-react';
import type { FieldProps, RenderControlNode, RenderTranslate } from '@azx-pbc/axiom-react';
import { canonicalizeRestricted, optionCodeValue, sameWireValue } from '@azx-pbc/axiom-runtime';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { useHostCopy } from '../copy.js';
import { useHostValueDisplay } from '../display.js';
import { useInputChain } from '../input-chain.js';
import { controlA11yProps } from '../render/native.js';
import type { NativeTheme } from '../theme.js';
import { isWireArray } from '../wire-value.js';
import {
  availabilityOf,
  deduplicateOptionItems,
  hostItemUnavailableReason,
  OptionChip,
  OptionPagesStatus,
} from './options-shared.js';
import type { EntryA11y, FieldStyles } from './shared.js';
import { ReadOnlyValue, useFocusableControl } from './shared.js';

/** A list control: option toggles, a field's own domain, or comma-separated text. */
export function ListEntry({
  node,
  field,
  a11y,
  write,
  styles,
  activeTheme,
  rowKey,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement {
  const copy = useHostCopy();
  const display = useHostValueDisplay();
  const { setInputRef, focusNext } = useInputChain(node.fieldId, rowKey);
  const focusOptionRef = useFocusableControl(node.fieldId, rowKey);
  // The freeform entry is a draft until it is committed: a controlled value derived from the
  // record erases the separator on the keystroke that types it, so a second entry could never
  // be typed. Keeping the line until blur is what lets the split see both entries.
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const options = node.declaration.options;
  const source = node.declaration.optionSource;
  if (options === undefined && source?.kind === 'host') {
    return (
      <AsyncListEntry
        node={node}
        field={field}
        a11y={a11y}
        write={write}
        styles={styles}
        {...(rowKey === undefined ? {} : { rowKey })}
        translate={translate}
      />
    );
  }
  if (options === undefined && source?.kind === 'field') {
    return (
      <SourceListEntry
        node={node}
        field={field}
        a11y={a11y}
        write={write}
        styles={styles}
        {...(rowKey === undefined ? {} : { rowKey })}
        sourceFieldId={source.fieldId}
      />
    );
  }
  if (options === undefined) {
    if (node.declaration.items?.primitive !== 'string')
      return <ReadOnlyValue field={field} styles={styles} />;
    const committed = isWireArray(field.value)
      ? field.value
          .map((entry) => renderValueText(entry, display, node.declaration.items?.primitive))
          .join(', ')
      : '';
    const text = draft ?? committed;
    const commit = (): void => {
      const entries = text
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '');
      write(entries.length === 0 ? null : entries);
      setDraft(undefined);
    };
    return (
      <TextInput
        {...controlA11yProps(a11y.props, a11y)}
        style={styles.input}
        placeholderTextColor={activeTheme.color.muted}
        editable={field.mayWrite}
        {...(node.placeholder === undefined ? {} : { placeholder: node.placeholder })}
        value={text}
        onChangeText={setDraft}
        onBlur={() => {
          commit();
          field.onBlur();
        }}
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => {
          commit();
          focusNext();
        }}
        ref={setInputRef}
      />
    );
  }
  const held: readonly WireValue[] = isWireArray(field.value) ? field.value : [];
  const heldKeys = new Set(held.map((entry) => canonicalizeRestricted(entry)));
  const declaredValues = options.map((candidate) =>
    optionCodeValue(node.declaration, candidate.code),
  );
  const declaredKeys = new Set(declaredValues.map((value) => canonicalizeRestricted(value)));
  return (
    <View style={styles.row} accessibilityRole="group" {...controlA11yProps(a11y.props, a11y)}>
      {options.map((option, index) => {
        const value = declaredValues[index] ?? optionCodeValue(node.declaration, option.code);
        const selected = heldKeys.has(canonicalizeRestricted(value));
        const label = translate(option.labelKey);
        const answer = availabilityOf(
          field,
          value,
          node.label,
          label,
          translate,
          copy,
          node.declaration,
        );
        return (
          <OptionChip
            key={String(option.code)}
            role="checkbox"
            selected={selected}
            enabled={field.mayWrite}
            label={label}
            {...(answer === undefined ? {} : { answer })}
            a11y={a11y}
            {...(index === 0 ? { buttonRef: focusOptionRef } : {})}
            onPress={() => {
              const next = [
                ...held.filter((entry) => !declaredKeys.has(canonicalizeRestricted(entry))),
                ...declaredValues.filter((candidate) =>
                  sameWireValue(candidate, value)
                    ? !selected
                    : heldKeys.has(canonicalizeRestricted(candidate)),
                ),
              ];
              write(next);
            }}
            styles={styles}
          />
        );
      })}
    </View>
  );
}

/** One item in a `rank` control's offered domain. */
interface RankOption {
  readonly key: string;
  readonly value: WireValue;
  readonly label: string;
  readonly available: boolean;
  readonly availability?: string;
}

/**
 * An ordered ranking control (`MODEL-3.1.6`), separate from unordered `multiselect`/`tags`.
 *
 * Pressing an option appends it in the respondent's chosen order (rather than rewriting to
 * declaration or source order), pressing it again removes it, and the ranked list provides move
 * up, move down, and remove controls for reordering.
 */
export function RankEntry({
  node,
  field,
  a11y,
  write,
  styles,
  rowKey,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement {
  const copy = useHostCopy();
  const options = node.declaration.options;
  const source = node.declaration.optionSource;
  if (options === undefined && source?.kind === 'field') {
    return (
      <SourceRankEntry
        node={node}
        field={field}
        a11y={a11y}
        write={write}
        styles={styles}
        {...(rowKey === undefined ? {} : { rowKey })}
        sourceFieldId={source.fieldId}
      />
    );
  }
  if (options === undefined && source?.kind === 'host') {
    return (
      <AsyncRankEntry
        node={node}
        field={field}
        a11y={a11y}
        write={write}
        styles={styles}
        {...(rowKey === undefined ? {} : { rowKey })}
        translate={translate}
      />
    );
  }
  if (options === undefined) return <ReadOnlyValue field={field} styles={styles} />;
  const domain: readonly RankOption[] = options.map((option) => {
    const value = optionCodeValue(node.declaration, option.code);
    const label = translate(option.labelKey);
    const availability = availabilityOf(
      field,
      value,
      node.label,
      label,
      translate,
      copy,
      node.declaration,
    );
    return {
      key: String(option.code),
      value,
      label,
      available: true,
      ...(availability === undefined ? {} : { availability }),
    };
  });
  return (
    <RankEditor
      node={node}
      field={field}
      a11y={a11y}
      domain={domain}
      write={write}
      styles={styles}
      {...(rowKey === undefined ? {} : { rowKey })}
    />
  );
}

function SourceRankEntry({
  node,
  field,
  a11y,
  write,
  styles,
  rowKey,
  sourceFieldId,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly rowKey?: string | number;
  readonly sourceFieldId: string;
}): ReactElement {
  const source = useField(sourceFieldId);
  const display = useHostValueDisplay();
  const items: readonly WireValue[] = isWireArray(source.value) ? source.value : [];
  const domain: readonly RankOption[] = items.map((value, index) => ({
    key: `${String(index)}:${canonicalizeRestricted(value)}`,
    value,
    label: renderValueText(value, display, node.declaration.items?.primitive),
    available: true,
  }));
  return (
    <RankEditor
      node={node}
      field={field}
      a11y={a11y}
      domain={domain}
      write={write}
      styles={styles}
      {...(rowKey === undefined ? {} : { rowKey })}
    />
  );
}

function AsyncRankEntry({
  node,
  field,
  a11y,
  write,
  styles,
  rowKey,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement {
  const pages = useAsyncOptions(node.fieldId, rowKey);
  const copy = useHostCopy();
  const display = useHostValueDisplay();
  const items = deduplicateOptionItems(pages.items);
  const domain: readonly RankOption[] = items.map((item) => {
    const label =
      item.labelKey === ''
        ? renderValueText(item.value, display, node.declaration.items?.primitive)
        : translate(item.labelKey);
    const itemUnavailable = hostItemUnavailableReason(item, label, translate, copy);
    const availability =
      availabilityOf(field, item.value, node.label, label, translate, copy, node.declaration) ??
      itemUnavailable;
    return {
      key: canonicalizeRestricted(item.value),
      value: item.value,
      label,
      available: item.available !== false,
      ...(availability === undefined ? {} : { availability }),
    };
  });
  return (
    <>
      <RankEditor
        node={node}
        field={field}
        a11y={a11y}
        domain={domain}
        write={write}
        styles={styles}
        {...(rowKey === undefined ? {} : { rowKey })}
      />
      <OptionPagesStatus node={node} pages={pages} styles={styles} translate={translate} />
    </>
  );
}

/** Presentational editor for an ordered ranking: option toggles plus move up/down/remove. */
function RankEditor({
  node,
  field,
  a11y,
  domain,
  write,
  styles,
  rowKey,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly domain: readonly RankOption[];
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly rowKey?: string | number;
}): ReactElement {
  const copy = useHostCopy();
  const display = useHostValueDisplay();
  const focusOptionRef = useFocusableControl(node.fieldId, rowKey);
  const chosen: readonly WireValue[] = isWireArray(field.value) ? field.value : [];
  const isChosen = (value: WireValue): boolean =>
    chosen.some((entry) => sameWireValue(entry, value));
  const toggle = (value: WireValue): void => {
    if (isChosen(value)) {
      write(chosen.filter((entry) => !sameWireValue(entry, value)));
      return;
    }
    // Append in respondent press order rather than sorting by declaration/source order.
    write([...chosen, value]);
  };
  const move = (index: number, delta: -1 | 1): void => {
    const target = index + delta;
    if (target < 0 || target >= chosen.length) return;
    const next = [...chosen];
    const moved = next.splice(index, 1)[0];
    if (moved === undefined) return;
    next.splice(target, 0, moved);
    write(next);
  };
  const labelFor = (value: WireValue): string =>
    domain.find((item) => sameWireValue(item.value, value))?.label ??
    renderValueText(value, display, node.declaration.items?.primitive);
  return (
    <View style={styles.stack} accessibilityRole="group" {...controlA11yProps(a11y.props, a11y)}>
      <View style={styles.row}>
        {domain.map((item, index) => {
          const selected = isChosen(item.value);
          // Gate adding an unavailable item, never removing one already held.
          const interactive = field.mayWrite && (item.available || selected);
          return (
            <OptionChip
              key={item.key}
              role="checkbox"
              selected={selected}
              enabled={interactive}
              label={item.label}
              {...(item.availability === undefined ? {} : { answer: item.availability })}
              a11y={a11y}
              {...(index === 0 ? { buttonRef: focusOptionRef } : {})}
              onPress={() => {
                if (item.available || selected) toggle(item.value);
              }}
              styles={styles}
            />
          );
        })}
      </View>
      {chosen.length === 0 ? null : (
        <View style={styles.stack}>
          {chosen.map((value, index) => {
            const itemLabel = labelFor(value);
            const canMoveUp = field.enabled && index > 0;
            const canMoveDown = field.enabled && index < chosen.length - 1;
            return (
              <View key={canonicalizeRestricted(value)} style={styles.row}>
                <Text style={styles.body}>{`${String(index + 1)}. ${itemLabel}`}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={copy.rankMoveUp(itemLabel)}
                  accessibilityState={{ disabled: !canMoveUp }}
                  aria-disabled={!canMoveUp}
                  disabled={!canMoveUp}
                  onPress={() => move(index, -1)}
                  style={styles.option}
                >
                  <Text style={styles.body}>{copy.rankMoveUp(itemLabel)}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={copy.rankMoveDown(itemLabel)}
                  accessibilityState={{ disabled: !canMoveDown }}
                  aria-disabled={!canMoveDown}
                  disabled={!canMoveDown}
                  onPress={() => move(index, 1)}
                  style={styles.option}
                >
                  <Text style={styles.body}>{copy.rankMoveDown(itemLabel)}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={copy.rankRemove(itemLabel)}
                  accessibilityState={{ disabled: !field.enabled }}
                  aria-disabled={!field.enabled}
                  disabled={!field.enabled}
                  onPress={() => write(chosen.filter((_, at) => at !== index))}
                  style={styles.option}
                >
                  <Text style={styles.body}>{copy.rankRemove(itemLabel)}</Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

/** A multiple selection whose domain arrives through the shared paged option machine. */
function AsyncListEntry({
  node,
  field,
  a11y,
  write,
  styles,
  rowKey,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement {
  const pages = useAsyncOptions(node.fieldId, rowKey);
  const copy = useHostCopy();
  const display = useHostValueDisplay();
  const focusOptionRef = useFocusableControl(node.fieldId, rowKey);
  const items = deduplicateOptionItems(pages.items);
  const held: readonly WireValue[] = isWireArray(field.value) ? field.value : [];
  const toggle = (value: WireValue): void => {
    const selected = held.some((entry) => sameWireValue(entry, value));
    const painted = new Set(items.map((item) => canonicalizeRestricted(item.value)));
    const next = [
      // A page is a window onto the domain, not the whole record: values outside it were not
      // toggled and keep their existing order ahead of the painted entries' declaration order.
      ...held.filter((entry) => !painted.has(canonicalizeRestricted(entry))),
      ...items
        .filter((item) =>
          sameWireValue(item.value, value)
            ? !selected
            : held.some((entry) => sameWireValue(entry, item.value)),
        )
        .map((item) => item.value),
    ];
    write(next);
  };
  return (
    <View style={styles.row} accessibilityRole="group" {...controlA11yProps(a11y.props, a11y)}>
      {items.map((item, index) => {
        const selected = held.some((entry) => sameWireValue(entry, item.value));
        const label =
          item.labelKey === ''
            ? renderValueText(item.value, display, node.declaration.items?.primitive)
            : translate(item.labelKey);
        const itemUnavailable = hostItemUnavailableReason(item, label, translate, copy);
        const answer =
          availabilityOf(field, item.value, node.label, label, translate, copy, node.declaration) ??
          itemUnavailable;
        const itemAvailable = item.available !== false;
        // Gate adding an unavailable item, never removing an already-held value that blocks submit.
        const interactive = field.mayWrite && (itemAvailable || selected);
        return (
          <OptionChip
            key={canonicalizeRestricted(item.value)}
            role="checkbox"
            selected={selected}
            enabled={interactive}
            label={label}
            {...(answer === undefined ? {} : { answer })}
            a11y={a11y}
            {...(index === 0 ? { buttonRef: focusOptionRef } : {})}
            onPress={() => {
              if (itemAvailable || selected) toggle(item.value);
            }}
            styles={styles}
          />
        );
      })}
      <OptionPagesStatus node={node} pages={pages} styles={styles} translate={translate} />
    </View>
  );
}

/**
 * A list whose domain is another field's recorded array.
 *
 * The values are read through the same binding the source control writes, so a value the person
 * typed in the source field is an option here immediately. The result is built in the source's
 * order, which is what makes a `rank` an order the person can express without a separate
 * reordering gesture: the domain is the ranking.
 */
function SourceListEntry({
  node,
  field,
  a11y,
  write,
  styles,
  rowKey,
  sourceFieldId,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly rowKey?: string | number;
  readonly sourceFieldId: string;
}): ReactElement {
  const source = useField(sourceFieldId);
  const display = useHostValueDisplay();
  const focusOptionRef = useFocusableControl(node.fieldId, rowKey);
  const items: readonly WireValue[] = isWireArray(source.value) ? source.value : [];
  const chosen: readonly WireValue[] = isWireArray(field.value) ? field.value : [];
  const isChosen = (value: WireValue): boolean =>
    chosen.some((entry) => sameWireValue(entry, value));
  const toggle = (value: WireValue): void => {
    const selected = isChosen(value);
    const next = items.filter((item) => (sameWireValue(item, value) ? !selected : isChosen(item)));
    write(next);
  };
  return (
    <View style={styles.row} accessibilityRole="group" {...controlA11yProps(a11y.props, a11y)}>
      {items.map((value, index) => {
        const selected = isChosen(value);
        return (
          <OptionChip
            key={`${String(index)}:${canonicalizeRestricted(value)}`}
            role="checkbox"
            selected={selected}
            enabled={field.mayWrite}
            label={renderValueText(value, display, node.declaration.items?.primitive)}
            a11y={a11y}
            {...(index === 0 ? { buttonRef: focusOptionRef } : {})}
            onPress={() => toggle(value)}
            styles={styles}
          />
        );
      })}
    </View>
  );
}
