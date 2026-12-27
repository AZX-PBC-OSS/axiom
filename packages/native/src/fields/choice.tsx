/**
 * The single-answer controls: `select`, `radio`, `combobox`, `rating`, `likert` and `timeslot`,
 * plus the boolean painted as its two declared codes and the host-paged domain.
 *
 * Each of these paints one pressable per offered code through the shared option chip, so the
 * accessibility and unavailability answer is stated once for every single-answer domain.
 */

import { renderValueText, useAsyncOptions } from '@azx-pbc/axiom-react';
import type { FieldProps, RenderControlNode, RenderTranslate } from '@azx-pbc/axiom-react';
import { canonicalizeRestricted, optionCodeValue, sameWireValue } from '@azx-pbc/axiom-runtime';
import type { OptionItem, WireValue } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { useHostCopy } from '../copy.js';
import { useHostValueDisplay } from '../display.js';
import { useInputChain } from '../input-chain.js';
import { controlA11yProps } from '../render/native.js';
import type { NativeTheme } from '../theme.js';
import {
  availabilityOf,
  deduplicateOptionItems,
  filterOptionsByQuery,
  hostItemUnavailableReason,
  OptionChip,
  OptionPagesStatus,
} from './options-shared.js';
import type { EntryA11y, FieldStyles } from './shared.js';
import { ReadOnlyValue, useFocusableControl } from './shared.js';

/**
 * A declared option domain: one pressable per option, plus a search input for `combobox` controls.
 *
 * A `timeslot` states a host source instead of a fixed list, and its items arrive from
 * `useAsyncOptions` keyed by the declared dependencies; a source the host does not answer paints
 * the load failure rather than a box that could only write a value the contract refuses.
 */
export function ChoiceEntry({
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
  const [query, setQuery] = useState('');
  const { setInputRef, focusNext } = useInputChain(node.fieldId, rowKey);
  const focusOptionRef = useFocusableControl(node.fieldId, rowKey);
  const options = node.declaration.options;
  if (options === undefined && node.declaration.optionSource !== undefined) {
    return (
      <AsyncChoice
        node={node}
        field={field}
        a11y={a11y}
        write={write}
        styles={styles}
        activeTheme={activeTheme}
        {...(rowKey === undefined ? {} : { rowKey })}
        translate={translate}
      />
    );
  }
  if (options === undefined) return <ReadOnlyValue field={field} styles={styles} />;
  const searchable = node.control === 'combobox';
  const visibleOptions = searchable
    ? filterOptionsByQuery(
        options,
        query,
        (option) => translate(option.labelKey),
        (option) => String(option.code),
      )
    : options;
  const searchA11y = controlA11yProps(
    {
      ...a11y.props,
      accessibilityLabel: copy.searchOptions(node.label),
    },
    a11y,
  );
  return (
    <View style={styles.stack}>
      {searchable ? (
        <TextInput
          {...searchA11y}
          style={styles.input}
          placeholderTextColor={activeTheme.color.muted}
          placeholder={copy.searchOptions(node.label)}
          editable={field.mayWrite}
          value={query}
          onChangeText={setQuery}
          onBlur={field.onBlur}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => focusNext()}
          ref={setInputRef}
        />
      ) : null}
      <View
        style={styles.row}
        accessibilityRole="radiogroup"
        {...controlA11yProps(a11y.props, a11y)}
        accessibilityState={{ disabled: !field.enabled }}
        aria-disabled={!field.enabled}
      >
        {visibleOptions.map((option, index) => {
          const value = optionCodeValue(node.declaration, option.code);
          const selected = sameWireValue(field.value, value);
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
              role="radio"
              selected={selected}
              enabled={field.enabled}
              label={label}
              {...(answer === undefined ? {} : { answer })}
              a11y={a11y}
              {...(!searchable && index === 0 ? { buttonRef: focusOptionRef } : {})}
              onPress={() => write(value)}
              styles={styles}
            />
          );
        })}
      </View>
      {searchable ? (
        <Text style={styles.description} accessibilityLiveRegion="polite">
          {visibleOptions.length === 0 ? copy.noMatches() : ''}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * A boolean painted as its two codes.
 *
 * The compiler admits `select`/`radio`/`combobox` on a boolean and states the two codes as the
 * strings `"true"` and `"false"`; the field's wire value is a JSON boolean. Choosing a code
 * therefore writes the boolean it names, never the code itself, which the wire would refuse.
 */
export function BooleanChoiceEntry({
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
  const [query, setQuery] = useState('');
  const { setInputRef, focusNext } = useInputChain(node.fieldId, rowKey);
  const focusOptionRef = useFocusableControl(node.fieldId, rowKey);
  const declared = node.declaration.options;
  const options =
    declared === undefined
      ? ([
          { code: 'true', labelKey: '' },
          { code: 'false', labelKey: '' },
        ] as const)
      : declared;
  const searchable = node.control === 'combobox';
  const visibleOptions = searchable
    ? filterOptionsByQuery(
        options,
        query,
        (option) => (option.labelKey === '' ? String(option.code) : translate(option.labelKey)),
        (option) => String(option.code),
      )
    : options;
  const searchA11y = controlA11yProps(
    {
      ...a11y.props,
      accessibilityLabel: copy.searchOptions(node.label),
    },
    a11y,
  );
  return (
    <View style={styles.stack}>
      {searchable ? (
        <TextInput
          {...searchA11y}
          style={styles.input}
          placeholderTextColor={activeTheme.color.muted}
          placeholder={copy.searchOptions(node.label)}
          editable={field.mayWrite}
          value={query}
          onChangeText={setQuery}
          onBlur={field.onBlur}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => focusNext()}
          ref={setInputRef}
        />
      ) : null}
      <View
        style={styles.row}
        accessibilityRole="radiogroup"
        {...controlA11yProps(a11y.props, a11y)}
        accessibilityState={{ disabled: !field.enabled }}
        aria-disabled={!field.enabled}
      >
        {visibleOptions.map((option, index) => {
          const value = optionCodeValue(node.declaration, option.code);
          const selected = sameWireValue(field.value, value);
          const label = option.labelKey === '' ? String(option.code) : translate(option.labelKey);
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
              role="radio"
              selected={selected}
              enabled={field.enabled}
              label={label}
              {...(answer === undefined ? {} : { answer })}
              a11y={a11y}
              {...(!searchable && index === 0 ? { buttonRef: focusOptionRef } : {})}
              onPress={() => write(value)}
              styles={styles}
            />
          );
        })}
      </View>
      {searchable ? (
        <Text style={styles.description} accessibilityLiveRegion="polite">
          {visibleOptions.length === 0 ? copy.noMatches() : ''}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * A choice whose domain the host loads on demand, whether a timeslot or a generic host domain.
 *
 * The items come from `useAsyncOptions`, keyed by the declared dependencies, so the host offers
 * the slots for the window the form holds and one change loads one source. The selected item is
 * matched by the wire contract's own equality, because a timeslot is an object rather than a
 * code.
 */
function AsyncChoice({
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
  const pages = useAsyncOptions(node.fieldId, rowKey);
  const copy = useHostCopy();
  const display = useHostValueDisplay();
  const [query, setQuery] = useState('');
  const { setInputRef, focusNext } = useInputChain(node.fieldId, rowKey);
  const focusOptionRef = useFocusableControl(node.fieldId, rowKey);
  const items = deduplicateOptionItems(pages.items);
  const searchable = node.control === 'combobox';
  const hasSearchQuery = searchable && query.trim() !== '';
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
  // Keep a committed choice visible while unfiltered and the loaded pages are incomplete evidence,
  // and keep any value this basis already offered in `pages.offered` even if the current page
  // window omits it. Once the complete domain has answered without offering the value, it is
  // withdrawn. During an active combobox search, render only the query's matching page items so a
  // zero-match search never paints the committed radio right above "No options match that search."
  const keepUnloadedHeld =
    heldValue !== undefined &&
    !heldInItems &&
    heldOffered === undefined &&
    pages.readable &&
    !pages.domainComplete;
  const visibleItems: readonly OptionItem[] = hasSearchQuery
    ? items
    : heldOffered !== undefined
      ? [...items, heldOffered]
      : keepUnloadedHeld
        ? [...items, { value: heldValue, labelKey: '' }]
        : items;
  const selected = visibleItems.findIndex((item) => sameWireValue(item.value, field.value));
  const searchA11y = controlA11yProps(
    {
      ...a11y.props,
      accessibilityLabel: copy.searchOptions(node.label),
    },
    a11y,
  );
  return (
    <View style={styles.stack}>
      {searchable ? (
        <TextInput
          {...searchA11y}
          style={styles.input}
          placeholderTextColor={activeTheme.color.muted}
          placeholder={copy.searchOptions(node.label)}
          editable={field.mayWrite}
          value={query}
          onChangeText={(next) => {
            // Invoke `pages.search` before updating the local query so a missing `FormProvider.defer`
            // port fails loudly before moving pages, mutating query state, or calling the loader.
            pages.search(next);
            setQuery(next);
          }}
          onBlur={field.onBlur}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => focusNext()}
          ref={setInputRef}
        />
      ) : null}
      <View
        style={styles.row}
        accessibilityRole="radiogroup"
        {...controlA11yProps(a11y.props, a11y)}
        accessibilityState={{ disabled: !field.mayWrite }}
        aria-disabled={!field.mayWrite}
      >
        {visibleItems.map((item, index) => {
          const chosen = index === selected;
          const label =
            item.labelKey === ''
              ? renderValueText(item.value, display, node.declaration.primitive)
              : translate(item.labelKey);
          const itemUnavailable = hostItemUnavailableReason(item, label, translate, copy);
          const answer =
            availabilityOf(
              field,
              item.value,
              node.label,
              label,
              translate,
              copy,
              node.declaration,
            ) ?? itemUnavailable;
          return (
            <OptionChip
              key={canonicalizeRestricted(item.value)}
              role="radio"
              selected={chosen}
              enabled={field.mayWrite && item.available !== false}
              label={label}
              {...(answer === undefined ? {} : { answer })}
              a11y={a11y}
              {...(!searchable && index === 0 ? { buttonRef: focusOptionRef } : {})}
              onPress={() => {
                if (item.available !== false) write(item.value);
              }}
              styles={styles}
            />
          );
        })}
        <OptionPagesStatus
          node={node}
          pages={pages}
          styles={styles}
          translate={translate}
          hasSearchQuery={hasSearchQuery}
          suppressEmpty={keepUnloadedHeld && !hasSearchQuery}
        />
      </View>
    </View>
  );
}
