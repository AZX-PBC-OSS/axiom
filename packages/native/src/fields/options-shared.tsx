/**
 * The option machinery every Native choice, list and rank domain shares: one focusable chip, the
 * record's answer for an offered code, the combobox filter, page deduplication, and the loading,
 * failure and next-page state of a host-supplied domain.
 *
 * A domain that paints radios, checkboxes or a ranking states its accessibility here once, so no
 * two option controls can disagree about how an unavailable code is announced.
 */

import { translateMessage, useFields, useForm } from '@azx-pbc/axiom-react';
import type {
  AsyncOptionList,
  FieldProps,
  RenderControlNode,
  RenderTranslate,
} from '@azx-pbc/axiom-react';
import { canonicalizeRestricted, optionCodeValue, sameWireValue } from '@azx-pbc/axiom-runtime';
import type { CompiledField, OptionItem, WireValue } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { Pressable, Text } from 'react-native';
import type { PressableInstance } from 'react-native';
import { useHostCopy } from '../copy.js';
import type { HostCopy } from '../copy.js';
import { controlA11yProps } from '../render/native.js';
import type { EntryA11y, FieldStyles } from './shared.js';

/** The two option roles: a single choice, and a member of a selection. */
type OptionRole = 'radio' | 'checkbox';

/**
 * One focusable option in a choice, list or rank domain.
 *
 * React Native has no group relation a plain `View` can use to name the controls it encloses: a
 * view that is not itself an accessibility element is never announced with its children. The
 * field's projected label therefore leads every option's accessible name, so a reader who lands
 * on an option hears the question it answers. The field's active error travels with the same
 * projection, as the platform hint and as the Web-mapped description relation, so the reason the
 * field is invalid is reachable from the option rather than only from a sibling sentence.
 *
 * One component paints every option chip, which is what keeps the option domains that paint a
 * radio or a checkbox from stating their accessibility differently. An unavailable option stays
 * pressable: the press reaches the session's own policy, which stages the write for confirmation,
 * so the answer is the hint that says why it is unavailable rather than disabled state.
 */
export function OptionChip({
  role,
  selected,
  enabled,
  label,
  answer,
  a11y,
  onPress,
  buttonRef,
  styles,
}: {
  readonly role: OptionRole;
  readonly selected: boolean;
  readonly enabled: boolean;
  readonly label: string;
  readonly answer?: string;
  readonly a11y: EntryA11y;
  readonly onPress: () => void;
  readonly buttonRef?: (instance: PressableInstance | null) => void;
  readonly styles: FieldStyles;
}): ReactElement {
  const named = controlA11yProps(
    {
      ...a11y.props,
      accessibilityLabel: `${a11y.props.accessibilityLabel}: ${label}`,
      ...(answer === undefined ? {} : { accessibilityHint: answer }),
    },
    {
      ...(a11y.errorHint === undefined ? {} : { errorHint: a11y.errorHint }),
      ...(a11y.describedBy === undefined ? {} : { describedBy: a11y.describedBy }),
      ...(a11y.invalid === true ? { invalid: true } : {}),
    },
  );
  return (
    <Pressable
      {...named}
      {...(buttonRef === undefined ? {} : { ref: buttonRef })}
      accessibilityRole={role}
      accessibilityState={{ checked: selected, disabled: !enabled }}
      aria-checked={selected}
      aria-disabled={!enabled}
      disabled={!enabled}
      onPress={onPress}
      style={selected ? styles.selected : styles.option}
    >
      <Text style={styles.body}>{label}</Text>
      {answer === undefined ? null : <Text style={styles.description}>{answer}</Text>}
    </Pressable>
  );
}

/**
 * The record's answer for one offered code, in the host's words, or `undefined` when available.
 *
 * An unavailable code states the sentence its declaration carries; a code the record cannot
 * decide states the open question with its cause. This is the one place the device reads the
 * answer, so the hint, the painted reason and the control's pressability cannot disagree.
 */
export function availabilityOf(
  field: FieldProps,
  code: WireValue,
  fieldLabel: string,
  label: string,
  translate: RenderTranslate,
  copy: HostCopy,
  declaration?: CompiledField,
): string | undefined {
  const answer = (field.unavailableOptions ?? []).find((entry) =>
    sameWireValue(
      declaration === undefined ? entry.code : optionCodeValue(declaration, entry.code),
      code,
    ),
  );
  if (answer === undefined) return undefined;
  if (answer.messageKey !== undefined) {
    return translateMessage(
      translate,
      answer.messageKey,
      answer.params,
      answer.paramsWithheld,
      copy.withheldMessage,
    );
  }
  return answer.state === 'unavailable'
    ? copy.unavailableOption(label)
    : copy.undeterminedOption(fieldLabel, label, answer.cause ?? 'unknown');
}

/** Localized unavailability reason for a host-supplied option item whose `available === false`. */
export function hostItemUnavailableReason(
  item: OptionItem,
  label: string,
  translate: RenderTranslate,
  copy: HostCopy,
): string | undefined {
  if (item.available !== false) return undefined;
  return item.unavailableMessageKey !== undefined
    ? translateMessage(
        translate,
        item.unavailableMessageKey,
        item.unavailableParams,
        undefined,
        copy.withheldMessage,
      )
    : copy.unavailableOption(label);
}

/** Prefix-first case-insensitive filtering over option labels and codes for combobox search. */
export function filterOptionsByQuery<T>(
  items: readonly T[],
  query: string,
  labelOf: (item: T) => string,
  codeOf: (item: T) => string,
): readonly T[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return items;
  const prefix: T[] = [];
  const contains: T[] = [];
  for (const item of items) {
    const label = labelOf(item).toLowerCase();
    const code = codeOf(item).toLowerCase();
    if (label.startsWith(needle) || code.startsWith(needle)) {
      prefix.push(item);
    } else if (label.includes(needle) || code.includes(needle)) {
      contains.push(item);
    }
  }
  return [...prefix, ...contains];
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

/** Translated labels of declared top-level host-source dependencies that currently hold no value. */
function missingDependencyLabels(
  node: RenderControlNode,
  fields: readonly CompiledField[],
  values: Readonly<Record<string, WireValue>>,
  translate: RenderTranslate,
): readonly string[] {
  const source = node.declaration.optionSource;
  if (source?.kind !== 'host' || source.dependsOn === undefined || source.dependsOn.length === 0) {
    return [];
  }
  const topLevel = new Map(fields.map((entry) => [entry.fieldId, entry]));
  const missing: string[] = [];
  for (const depId of source.dependsOn) {
    const declaration = topLevel.get(depId);
    if (declaration === undefined) continue;
    const value = values[depId];
    if (value === undefined || value === null || value === '') {
      missing.push(declaration.labelKey === undefined ? depId : translate(declaration.labelKey));
    }
  }
  return missing;
}

/** The loading, failure and reader-controlled next-page state every host domain shares. */
export function OptionPagesStatus({
  node,
  pages,
  styles,
  translate,
  hasSearchQuery = false,
  suppressEmpty = false,
}: {
  readonly node: RenderControlNode;
  readonly pages: AsyncOptionList;
  readonly styles: FieldStyles;
  readonly translate: RenderTranslate;
  readonly hasSearchQuery?: boolean;
  /** Suppresses the empty sentence while the caller paints a retained held fallback option. */
  readonly suppressEmpty?: boolean;
}): ReactElement {
  const copy = useHostCopy();
  const fields = useFields();
  const form = useForm();
  const empty =
    !suppressEmpty &&
    pages.readable &&
    pages.resolved &&
    pages.error === undefined &&
    pages.items.length === 0 &&
    !pages.hasMore;
  const missing =
    empty && !hasSearchQuery
      ? missingDependencyLabels(node, fields, form.getValues(), translate)
      : [];
  const emptyText = empty
    ? hasSearchQuery
      ? copy.noMatches()
      : missing.length > 0
        ? copy.optionsNeedDependencies(missing)
        : copy.emptyOptions()
    : '';
  return (
    <>
      {pages.hasMore ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copy.loadMoreOptions()}
          accessibilityState={{ disabled: pages.loading }}
          aria-disabled={pages.loading}
          disabled={pages.loading}
          onPress={pages.loadMore}
          style={styles.option}
        >
          <Text style={styles.body}>{copy.loadMoreOptions()}</Text>
        </Pressable>
      ) : null}
      {pages.loading ? <Text style={styles.description}>{copy.loadingOptions()}</Text> : null}
      <Text style={styles.description} accessibilityLiveRegion="polite">
        {emptyText}
      </Text>
      {pages.error === undefined ? null : (
        <Text style={styles.danger} accessibilityRole="alert" accessibilityLiveRegion="assertive">
          {copy.optionsFailed()}
        </Text>
      )}
    </>
  );
}
