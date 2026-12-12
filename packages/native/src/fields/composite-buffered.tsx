/**
 * The entries whose value is composed of more than one member, or typed before it can be written:
 * quantity, duration, address, the buffered time and instant, and the buffered scalar, numeric,
 * money and slider entries.
 *
 * Each keeps the keystrokes the wire cannot hold yet in a draft scoped to the committed value and
 * session writer it was typed over, so a reset retires the draft and a refusal is painted beside
 * the entry rather than thrown out of a keystroke handler.
 */

import { useBufferedInput } from '@azx-pbc/axiom-react';
import type {
  BufferedFormat,
  BufferRefusalReason,
  FieldProps,
  RenderControlNode,
} from '@azx-pbc/axiom-react';
import {
  AxiomDecimal,
  COUNTRY_CODE_PATTERN,
  canonicalDecimal,
  isRecord,
  sameWireValue,
} from '@azx-pbc/axiom-runtime';
import type { CompiledField, WireRecord, WireValue } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { useHostCopy, useLocale } from '../copy.js';
import type { BufferParams, ExtraBufferReason } from '../copy.js';
import { parseInstantDraft, parseTimeDraft } from '../draft-parsers.js';
import { useInputChain } from '../input-chain.js';
import { controlA11yProps } from '../render/native.js';
import type { NativeTheme } from '../theme.js';
import { OptionChip } from './options-shared.js';
import type { EntryA11y, FieldStyles } from './shared.js';
import { joinTokens } from './shared.js';

/** The amount member of a committed quantity, when the value carries one. */
function quantityAmountOf(value: WireValue | undefined): string | undefined {
  if (!isRecord(value)) return undefined;
  const amount = value['value'];
  return typeof amount === 'string' ? amount : undefined;
}

/** The unit member of a committed quantity, when the value carries one. */
function quantityUnitOf(value: WireValue | undefined): string | undefined {
  if (!isRecord(value)) return undefined;
  const unit = value['unit'];
  return typeof unit === 'string' ? unit : undefined;
}

/**
 * The unit a reader picked before the record held an amount, scoped to the binding it was picked
 * in.
 *
 * A reset replaces the writer behind the binding, so the pick retires with the draft it belonged
 * to instead of silently choosing the unit of the next amount the reader types.
 */
interface PendingQuantityUnit {
  readonly key: string;
  readonly sessionWriter: FieldProps['setValue'];
  readonly unit: string;
}

/**
 * An over-scale refusal restated for a quantity, whose parse key names the money family.
 *
 * The parser states one over-scale key because the money and quantity amounts share one decimal
 * reader; a quantity that printed that key would accuse a currency it does not hold.
 */
function quantityReasonOf(reason: BufferRefusalReason): BufferRefusalReason | ExtraBufferReason {
  return reason === 'buffer.money.scale_exceeded' ? 'buffer.quantity.scale_exceeded' : reason;
}

/**
 * A quantity: a buffered decimal amount and the declared unit selector beside it.
 *
 * The amount is the buffered entry every numeric control reads, in the active locale, so
 * `1.234,5` is one amount where the marks say so and the wire still receives `1234.5`. The unit
 * selector supplies the value's second member, so a write is always `{ value, unit }` and never a
 * bare number the wire would refuse. A committed measurement owns its unit; the reader's pending
 * pick only carries the next amount the record does not hold yet.
 */
export function QuantityEntry({
  node,
  field,
  a11y,
  write,
  guard,
  styles,
  activeTheme,
  rowKey,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly guard: (action: () => void) => void;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly rowKey?: string | number;
}): ReactElement {
  const copy = useHostCopy();
  const locale = useLocale();
  const { setInputRef, focusNext } = useInputChain(node.fieldId, rowKey);
  const units = node.declaration.units ?? [];
  const storedAmount = quantityAmountOf(field.value);
  const committedUnit = quantityUnitOf(field.value);
  const [pick, setPick] = useState<PendingQuantityUnit | undefined>(undefined);
  const pendingUnit =
    pick !== undefined && pick.key === field.renderKey && pick.sessionWriter === field.setValue
      ? pick.unit
      : undefined;
  // A committed measurement owns its unit: after a reset or a re-baseline the record's unit wins
  // over a local choice, and the local choice only carries an amount the record does not hold.
  const unit =
    storedAmount !== undefined && committedUnit !== undefined && units.includes(committedUnit)
      ? committedUnit
      : pendingUnit !== undefined && units.includes(pendingUnit)
        ? pendingUnit
        : committedUnit !== undefined && units.includes(committedUnit)
          ? committedUnit
          : (units[0] ?? '');
  const buffer = useBufferedInput(
    node.fieldId,
    { kind: 'quantity', unit },
    rowKey,
    locale === undefined ? undefined : { locale },
  );
  const shownParseError =
    buffer.parseError === undefined ? undefined : quantityReasonOf(buffer.parseError);
  const parseErrorText =
    shownParseError === undefined
      ? undefined
      : copy.buffer(shownParseError, buffer.parseErrorParams);
  const parseErrorId = parseErrorText === undefined ? undefined : `${field.a11y.errorId}-quantity`;
  const mergedHint = joinTokens(a11y.errorHint, parseErrorText);
  const mergedDescribedBy = joinTokens(a11y.describedBy, parseErrorId);
  const quantityA11y: EntryA11y = {
    props: a11y.props,
    ...(mergedHint === undefined ? {} : { errorHint: mergedHint }),
    ...(mergedDescribedBy === undefined ? {} : { describedBy: mergedDescribedBy }),
    ...(a11y.invalid === true || parseErrorText !== undefined ? { invalid: true } : {}),
  };
  const inputA11y = controlA11yProps(a11y.props, quantityA11y);
  // A retained draft can become complete when the locale changes. Commit it before deciding to
  // reprint; a refused commit throws before `accepted` is set and keeps the reader's draft.
  const commit = (): boolean => {
    let accepted = false;
    guard(() => {
      buffer.commit();
      accepted = true;
    });
    return accepted && buffer.parseKind === 'value';
  };
  const changeUnit = (candidate: string): void => {
    setPick({ key: field.renderKey, sessionWriter: field.setValue, unit: candidate });
    // With no committed amount the selector only chooses what the next amount will write.
    if (storedAmount === undefined) return;
    write({ value: storedAmount, unit: candidate });
  };
  return (
    <>
      <View style={styles.row}>
        <TextInput
          {...inputA11y}
          style={styles.input}
          placeholderTextColor={activeTheme.color.muted}
          editable={field.mayWrite}
          keyboardType={node.hints.native.keyboardType}
          {...(node.placeholder === undefined ? {} : { placeholder: node.placeholder })}
          value={buffer.text}
          onChangeText={(next) => guard(() => buffer.setText(next))}
          onBlur={() => {
            // The visit is recorded whether or not the entry was a value: a refused write caught
            // by `guard` must not keep the touched state from showing.
            const shouldCanonicalize = commit();
            field.onBlur();
            if (shouldCanonicalize) buffer.reset();
          }}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => {
            if (commit()) buffer.reset();
            focusNext();
          }}
          ref={setInputRef}
        />
        <View
          style={styles.row}
          accessibilityRole="radiogroup"
          accessibilityLabel={a11y.props.accessibilityLabel}
          accessibilityState={{ disabled: !field.mayWrite }}
          aria-disabled={!field.mayWrite}
        >
          {units.map((candidate) => (
            <OptionChip
              key={candidate}
              role="radio"
              selected={candidate === unit}
              enabled={field.mayWrite}
              label={candidate}
              a11y={quantityA11y}
              onPress={() => changeUnit(candidate)}
              styles={styles}
            />
          ))}
        </View>
      </View>
      {parseErrorText === undefined ? null : (
        <Text
          style={styles.danger}
          {...(parseErrorId === undefined ? {} : { nativeID: parseErrorId })}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          {parseErrorText}
        </Text>
      )}
    </>
  );
}

/**
 * How one duration text entry reads against the declaration: a whole number of units, at least
 * zero.
 *
 * `partial` is an entry the wire cannot hold yet and the reader is still typing (a lone `+`);
 * `invalid` is one the record may never take, and it names the reason so the control can state it.
 */
type DurationParse =
  | { readonly kind: 'empty' }
  | { readonly kind: 'partial' }
  | { readonly kind: 'value'; readonly amount: number }
  | {
      readonly kind: 'invalid';
      readonly reason: BufferRefusalReason | ExtraBufferReason;
      readonly params?: BufferParams;
    };

/** Text typed over one binding in one session; a reset replaces the writer and retires the draft. */
interface DurationDraft {
  readonly key: string;
  readonly text: string;
  readonly sessionWriter: FieldProps['setValue'];
}

/**
 * Reads one duration entry, refusing a fractional or negative amount rather than discarding it.
 *
 * The refusal keys are the buffered layer's own, so a duration states what a money or quantity
 * entry states in the same words instead of inventing a second vocabulary for one defect.
 */
function parseDurationAmount(raw: string): DurationParse {
  const trimmed = raw.trim();
  if (trimmed === '') return { kind: 'empty' };
  if (trimmed === '+') return { kind: 'partial' };
  const body = trimmed.startsWith('+') ? trimmed.slice(1) : trimmed;
  if (body.startsWith('-')) {
    return { kind: 'invalid', reason: 'buffer.integer.minimum', params: { minimum: 0 } };
  }
  if (/^[0-9]*[.,][0-9]*$/u.test(body)) {
    return { kind: 'invalid', reason: 'buffer.integer.no_point' };
  }
  if (!/^[0-9]+$/u.test(body)) {
    return { kind: 'invalid', reason: 'buffer.integer.digits' };
  }
  const amount = Number(body);
  if (!Number.isSafeInteger(amount)) {
    return { kind: 'invalid', reason: 'buffer.integer.not_safe' };
  }
  return { kind: 'value', amount };
}

/**
 * A duration: one whole amount in the unit the declaration names.
 *
 * The wire value is `{ amount, unit }` and the unit is the field's, so the entry writes both
 * members and never a bare number. The text is a draft held beside the binding it was typed for:
 * an amount the declaration cannot hold (`1.5`, `-3`, or a paste of either) stays exactly as typed
 * with the localized refusal under it, because a controlled input that reverted to the committed
 * amount on every keystroke is what let a fractional entry read back as ten times the amount.
 * A whole number is written on the keystroke that completes it.
 */
export function DurationEntry({
  node,
  field,
  a11y,
  write,
  styles,
  activeTheme,
  rowKey,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly rowKey?: string | number;
}): ReactElement {
  const copy = useHostCopy();
  const record = isRecord(field.value) ? field.value : undefined;
  const committed =
    record !== undefined && typeof record['amount'] === 'number' ? record['amount'] : undefined;
  const unit = node.declaration.unit ?? 'minutes';
  const unitLabel = copy.durationUnit(unit);
  const { setInputRef, focusNext } = useInputChain(node.fieldId, rowKey);
  const [draft, setDraft] = useState<DurationDraft | undefined>(undefined);
  const text =
    draft !== undefined && draft.key === field.renderKey && draft.sessionWriter === field.setValue
      ? draft.text
      : committed === undefined
        ? ''
        : String(committed);
  const parsed = parseDurationAmount(text);
  const parseErrorText =
    parsed.kind === 'invalid' ? copy.buffer(parsed.reason, parsed.params) : undefined;
  const parseErrorId = parseErrorText === undefined ? undefined : `${field.a11y.errorId}-duration`;
  const mergedHint = joinTokens(a11y.errorHint, parseErrorText);
  const mergedDescribedBy = joinTokens(a11y.describedBy, parseErrorId);
  const inputA11y = controlA11yProps(a11y.props, {
    ...(mergedHint === undefined ? {} : { errorHint: mergedHint }),
    ...(mergedDescribedBy === undefined ? {} : { describedBy: mergedDescribedBy }),
    ...(a11y.invalid === true || parseErrorText !== undefined ? { invalid: true } : {}),
  });
  const commit = (raw: string): void => {
    const next = parseDurationAmount(raw);
    if (next.kind === 'empty') {
      if (committed !== undefined) write(null);
      setDraft(undefined);
      return;
    }
    if (next.kind === 'value') {
      if (next.amount !== committed) write({ amount: next.amount, unit });
      // A spelling the canonical text does not state (`090`, `+7`) stays as typed until the reader
      // leaves the field, so an entry is never rewritten under their cursor.
      setDraft(
        raw === String(next.amount)
          ? undefined
          : { key: field.renderKey, text: raw, sessionWriter: field.setValue },
      );
      return;
    }
    setDraft({ key: field.renderKey, text: raw, sessionWriter: field.setValue });
  };
  return (
    <>
      <View style={styles.row}>
        <TextInput
          {...inputA11y}
          style={styles.input}
          placeholderTextColor={activeTheme.color.muted}
          editable={field.mayWrite}
          keyboardType={node.hints.native.keyboardType}
          {...(node.placeholder === undefined ? {} : { placeholder: node.placeholder })}
          value={text}
          onChangeText={commit}
          onBlur={() => {
            // The visit is recorded whether or not the entry was a value: the refusal is painted
            // either way and must not keep the touched state from showing.
            commit(text);
            if (parsed.kind === 'value') setDraft(undefined);
            field.onBlur();
          }}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => {
            commit(text);
            focusNext();
          }}
          ref={setInputRef}
        />
        <Text style={styles.currency}>{unitLabel}</Text>
      </View>
      {parseErrorText === undefined ? null : (
        <Text
          style={styles.danger}
          {...(parseErrorId === undefined ? {} : { nativeID: parseErrorId })}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          {parseErrorText}
        </Text>
      )}
    </>
  );
}

/** The text an address value shows in the one-line entry, or empty while it is incomplete. */
type AddressMember = 'line1' | 'line2' | 'city' | 'region' | 'postalCode' | 'country';

interface AddressDraft {
  readonly line1: string;
  readonly line2: string;
  readonly city: string;
  readonly region: string;
  readonly postalCode: string;
  readonly country: string;
}

const BLANK_ADDRESS: AddressDraft = Object.freeze({
  line1: '',
  line2: '',
  city: '',
  region: '',
  postalCode: '',
  country: '',
});

/** Extracts all six declared address members from a wire record, reading non-strings as empty. */
function addressDraftOf(value: WireValue | undefined): AddressDraft {
  if (!isRecord(value)) return BLANK_ADDRESS;
  const member = (key: AddressMember): string => {
    const held = value[key];
    return typeof held === 'string' ? held : '';
  };
  return {
    line1: member('line1'),
    line2: member('line2'),
    city: member('city'),
    region: member('region'),
    postalCode: member('postalCode'),
    country: member('country'),
  };
}

/**
 * Builds the closed six-member `address` wire record, or `undefined` while incomplete.
 *
 * Empty optional members (`line2`, `region`, `postalCode`) are omitted rather than written as
 * empty strings, matching `packages/web/src/address.tsx` and `MODEL-2.1.25`.
 */
function addressRecordOf(draft: AddressDraft): WireRecord | undefined {
  const line1 = draft.line1.trim();
  const line2 = draft.line2.trim();
  const city = draft.city.trim();
  const region = draft.region.trim();
  const postalCode = draft.postalCode.trim();
  const country = draft.country.trim().toUpperCase();
  if (line1 === '' || city === '' || !COUNTRY_CODE_PATTERN.test(country)) {
    return undefined;
  }
  return {
    line1,
    city,
    country,
    ...(line2 === '' ? {} : { line2 }),
    ...(region === '' ? {} : { region }),
    ...(postalCode === '' ? {} : { postalCode }),
  };
}

/**
 * Local in-progress address draft scoped to the committed value and session writer it was typed
 * over.
 *
 * Kept in an external store (`createAddressDraftStore`) rather than React state so a committed
 * external `setValue` or `reset` can retire a stale draft silently in `useEffect` without a
 * render-phase write or a `setState`-in-effect re-render, preventing a later `setValue(null)` or
 * `removeValue` from resurrecting an abandoned draft.
 */
interface ScopedAddressDraft {
  readonly baseValue: WireValue | undefined;
  readonly sessionWriter: FieldProps['setValue'];
  readonly draft: AddressDraft;
}

interface AddressDraftStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly snapshot: () => ScopedAddressDraft | undefined;
  readonly set: (next: ScopedAddressDraft | undefined) => void;
  readonly retireIfStale: (
    sessionWriter: FieldProps['setValue'],
    value: WireValue | undefined,
  ) => void;
}

function createAddressDraftStore(): AddressDraftStore {
  let held: ScopedAddressDraft | undefined = undefined;
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return (): void => {
        listeners.delete(listener);
      };
    },
    snapshot: () => held,
    set: (next) => {
      if (held === next) return;
      held = next;
      for (const listener of listeners) listener();
    },
    retireIfStale: (sessionWriter, value) => {
      if (
        held !== undefined &&
        (held.sessionWriter !== sessionWriter || !sameWireValue(held.baseValue, value))
      ) {
        // The committed render already derived `draft = undefined` from the mismatch, so clearing
        // without notifying listeners retires the stale draft with zero extra render.
        held = undefined;
      }
    },
  };
}

type AddressLabelKey =
  | 'addressLine1'
  | 'addressLine2'
  | 'addressCity'
  | 'addressRegion'
  | 'addressPostalCode'
  | 'addressCountry';

interface AddressMemberSpec {
  readonly member: AddressMember;
  readonly labelKey: AddressLabelKey;
  readonly required: boolean;
  readonly autoCapitalize: 'none' | 'sentences' | 'words' | 'characters';
}

const ADDRESS_MEMBER_SPECS: readonly AddressMemberSpec[] = Object.freeze([
  { member: 'line1', labelKey: 'addressLine1', required: true, autoCapitalize: 'words' },
  { member: 'line2', labelKey: 'addressLine2', required: false, autoCapitalize: 'words' },
  { member: 'city', labelKey: 'addressCity', required: true, autoCapitalize: 'words' },
  { member: 'region', labelKey: 'addressRegion', required: false, autoCapitalize: 'words' },
  {
    member: 'postalCode',
    labelKey: 'addressPostalCode',
    required: false,
    autoCapitalize: 'characters',
  },
  {
    member: 'country',
    labelKey: 'addressCountry',
    required: true,
    autoCapitalize: 'characters',
  },
]);

function AddressMemberInput({
  fieldId,
  rowKey,
  member,
  memberIndex,
  label,
  accessibleLabel,
  value,
  editable,
  a11y,
  styles,
  activeTheme,
  autoCapitalize,
  onChange,
  onBlur,
}: {
  readonly fieldId: string;
  readonly rowKey?: string | number;
  readonly member: AddressMember;
  readonly memberIndex: number;
  readonly label: string;
  readonly accessibleLabel: string;
  readonly value: string;
  readonly editable: boolean;
  readonly a11y: EntryA11y;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly autoCapitalize: 'none' | 'sentences' | 'words' | 'characters';
  readonly onChange: (text: string) => void;
  readonly onBlur: () => void;
}): ReactElement {
  const { setInputRef, focusNext } = useInputChain(`${fieldId}:${member}`, rowKey, memberIndex);
  return (
    <View style={styles.stack}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        {...controlA11yProps(a11y.props, a11y)}
        style={styles.input}
        placeholderTextColor={activeTheme.color.muted}
        accessibilityLabel={accessibleLabel}
        testID={
          rowKey === undefined
            ? `address:${fieldId}:${member}`
            : `address:${fieldId}:${String(rowKey)}:${member}`
        }
        editable={editable}
        autoCapitalize={autoCapitalize}
        value={value}
        onChangeText={onChange}
        onBlur={onBlur}
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => focusNext()}
        ref={setInputRef}
      />
    </View>
  );
}

/**
 * All six declared members of an `address` record (`line1`, `line2`, `city`, `region`,
 * `postalCode`, `country`), matching `packages/web/src/address.tsx`.
 *
 * Focus and blur without edits preserves existing optional members (`line2`, `region`,
 * `postalCode`) and writes nothing; unchanged records are skipped via `sameWireValue`.
 */
export function AddressEntry({
  node,
  field,
  a11y,
  write,
  styles,
  activeTheme,
  rowKey,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly rowKey?: string | number;
}): ReactElement {
  const copy = useHostCopy();
  const published = addressDraftOf(field.value);
  const [draftStore] = useState(createAddressDraftStore);
  const scoped = useSyncExternalStore(
    draftStore.subscribe,
    draftStore.snapshot,
    draftStore.snapshot,
  );
  const draft =
    scoped !== undefined &&
    scoped.sessionWriter === field.setValue &&
    sameWireValue(scoped.baseValue, field.value)
      ? scoped.draft
      : undefined;
  useEffect(() => {
    draftStore.retireIfStale(field.setValue, field.value);
  }, [draftStore, field.setValue, field.value]);
  const shown = draft ?? published;
  const change = (member: AddressMember, text: string): void => {
    const next: AddressDraft = { ...shown, [member]: text };
    const record = addressRecordOf(next);
    if (record !== undefined) {
      if (!sameWireValue(record, field.value)) {
        draftStore.set({ baseValue: record, sessionWriter: field.setValue, draft: next });
        write(record);
      } else {
        draftStore.set({ baseValue: field.value, sessionWriter: field.setValue, draft: next });
      }
      return;
    }
    if (addressRecordOf(published) !== undefined) {
      draftStore.set({ baseValue: null, sessionWriter: field.setValue, draft: next });
      write(null);
      return;
    }
    draftStore.set({ baseValue: field.value, sessionWriter: field.setValue, draft: next });
  };
  const blur = (): void => {
    if (addressRecordOf(shown) !== undefined) draftStore.set(undefined);
    field.onBlur();
  };
  return (
    <View
      style={styles.stack}
      accessibilityRole="group"
      accessibilityLabel={a11y.props.accessibilityLabel}
    >
      {ADDRESS_MEMBER_SPECS.map((spec, memberIndex) => {
        const memberLabel = copy[spec.labelKey]();
        return (
          <AddressMemberInput
            key={spec.member}
            fieldId={node.fieldId}
            {...(rowKey === undefined ? {} : { rowKey })}
            member={spec.member}
            memberIndex={memberIndex}
            label={memberLabel}
            accessibleLabel={
              field.a11y.required && spec.required
                ? `${node.label}: ${memberLabel} (${copy.requiredMarker()})`
                : `${node.label}: ${memberLabel}`
            }
            value={shown[spec.member]}
            editable={field.mayWrite}
            a11y={a11y}
            styles={styles}
            activeTheme={activeTheme}
            autoCapitalize={spec.autoCapitalize}
            onChange={(text) => change(spec.member, text)}
            onBlur={blur}
          />
        );
      })}
    </View>
  );
}

interface TemporalDraft {
  readonly key: string;
  readonly sessionWriter: FieldProps['setValue'];
  readonly text: string;
  readonly blurred: boolean;
}

/**
 * Buffered entry for `time` (`HH:MM` / `HH:MM:SS`) and `datetime` (`YYYY-MM-DDTHH:mm:ss.sssZ`).
 *
 * Intermediate keystrokes stay in the local draft without hitting the wire validator, complete
 * spellings write canonically immediately, emptying clears to `null`, and invalid or blurred
 * incomplete drafts paint an inline refusal without erasing what the user typed.
 */
export function TemporalEntry({
  node,
  field,
  a11y,
  write,
  styles,
  activeTheme,
  rowKey,
  kind,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly rowKey?: string | number;
  readonly kind: 'time' | 'instant';
}): ReactElement {
  const copy = useHostCopy();
  const { setInputRef, focusNext } = useInputChain(node.fieldId, rowKey);
  const [draft, setDraft] = useState<TemporalDraft | undefined>(undefined);
  const scoped =
    draft !== undefined && draft.key === field.renderKey && draft.sessionWriter === field.setValue
      ? draft
      : undefined;
  const committed = typeof field.value === 'string' ? field.value : '';
  const text = scoped === undefined ? committed : scoped.text;
  const parse = kind === 'time' ? parseTimeDraft : parseInstantDraft;
  const parsed = parse(text);
  const showFormatError =
    parsed.kind === 'invalid' || (parsed.kind === 'partial' && scoped?.blurred === true);
  const formatErrorText = showFormatError
    ? kind === 'time'
      ? copy.timeFormat()
      : copy.instantFormat()
    : undefined;
  const formatErrorId = formatErrorText === undefined ? undefined : `${field.a11y.errorId}-${kind}`;
  const mergedHint = joinTokens(a11y.errorHint, formatErrorText);
  const mergedDescribedBy = joinTokens(a11y.describedBy, formatErrorId);
  const inputA11y = controlA11yProps(a11y.props, {
    ...(mergedHint === undefined ? {} : { errorHint: mergedHint }),
    ...(mergedDescribedBy === undefined ? {} : { describedBy: mergedDescribedBy }),
    ...(a11y.invalid === true || formatErrorText !== undefined ? { invalid: true } : {}),
  });
  const handleChange = (raw: string): void => {
    const next = parse(raw);
    if (next.kind === 'empty') {
      if (committed !== '') write(null);
      setDraft(undefined);
      return;
    }
    if (next.kind === 'value') {
      if (next.value !== committed) write(next.value);
      setDraft(
        raw === next.value
          ? undefined
          : { key: field.renderKey, sessionWriter: field.setValue, text: raw, blurred: false },
      );
      return;
    }
    setDraft({
      key: field.renderKey,
      sessionWriter: field.setValue,
      text: raw,
      blurred: false,
    });
  };
  const commit = (): void => {
    const next = parse(text);
    if (next.kind === 'empty') {
      if (committed !== '') write(null);
      setDraft(undefined);
      return;
    }
    if (next.kind === 'value') {
      if (next.value !== committed) write(next.value);
      setDraft(undefined);
      return;
    }
    setDraft({
      key: field.renderKey,
      sessionWriter: field.setValue,
      text,
      blurred: true,
    });
  };
  return (
    <>
      <TextInput
        {...inputA11y}
        style={styles.input}
        placeholderTextColor={activeTheme.color.muted}
        editable={field.mayWrite}
        keyboardType={node.hints.native.keyboardType}
        textContentType={node.hints.native.textContentType}
        autoCapitalize="none"
        autoCorrect={false}
        {...(node.placeholder === undefined ? {} : { placeholder: node.placeholder })}
        value={text}
        onChangeText={handleChange}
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
      {formatErrorText === undefined ? null : (
        <Text
          style={styles.danger}
          {...(formatErrorId === undefined ? {} : { nativeID: formatErrorId })}
          accessibilityLiveRegion="polite"
        >
          {formatErrorText}
        </Text>
      )}
    </>
  );
}

/** Parses a finite decimal bound or step, or returns `undefined`. */
function decimalBoundOf(
  raw: number | string | undefined,
): InstanceType<typeof AxiomDecimal> | undefined {
  if (raw === undefined) return undefined;
  try {
    const parsed = new AxiomDecimal(raw);
    return parsed.isFinite() ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Exact next slider value for one stepper press, or `undefined` when outside declared bounds.
 *
 * Uses `AxiomDecimal` + `canonicalDecimal` so fractional slider steps (`0.1`, `0.25`) never suffer
 * binary floating-point drift. An integer slider answers with the number the wire holds, and a
 * decimal slider with canonical decimal text: the stepper writes the value itself rather than
 * handing text back to a localised entry, which a comma-decimal locale would refuse.
 */
function steppedSliderValue(
  value: WireValue | undefined,
  direction: -1 | 1,
  declaration: CompiledField,
  kind: 'integer' | 'decimal',
): number | string | undefined {
  const min = decimalBoundOf(declaration.minimum);
  const max = decimalBoundOf(declaration.maximum);
  const rawStep = decimalBoundOf(declaration.step);
  if (declaration.step !== undefined) {
    if (rawStep === undefined || !rawStep.gt(0)) return undefined;
    if (kind === 'integer' && !rawStep.isInteger()) return undefined;
  }
  const step = rawStep ?? new AxiomDecimal(1);
  const current =
    typeof value === 'number' || typeof value === 'string' ? decimalBoundOf(value) : undefined;
  const base = current ?? min ?? new AxiomDecimal(0);
  const next = direction === 1 ? base.plus(step) : base.minus(step);
  if (min !== undefined && next.lt(min)) return undefined;
  if (max !== undefined && next.gt(max)) return undefined;
  if (kind === 'integer') {
    if (!next.isInteger()) return undefined;
    const whole = next.toNumber();
    return Number.isSafeInteger(whole) ? whole : undefined;
  }
  try {
    return canonicalDecimal(next);
  } catch {
    return undefined;
  }
}

/**
 * A whole-number refusal restated for a percentage, which names the percent instead.
 *
 * Only the three reasons that talk about whole numbers are restated; a neutral decimal reason
 * passes through unchanged, so a decimal percentage keeps the decimal wording it earned.
 */
function percentageReasonOf(reason: BufferRefusalReason): BufferRefusalReason | ExtraBufferReason {
  if (reason === 'buffer.integer.digits') return 'buffer.percentage.digits';
  if (reason === 'buffer.integer.no_point') return 'buffer.percentage.no_point';
  if (reason === 'buffer.integer.not_safe') return 'buffer.percentage.not_safe';
  return reason;
}

export function BufferedEntry({
  node,
  field,
  a11y,
  guard,
  styles,
  activeTheme,
  rowKey,
  format,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly guard: (action: () => void) => void;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly rowKey?: string | number;
  readonly format: BufferedFormat;
}): ReactElement {
  const locale = useLocale();
  const buffer = useBufferedInput(
    node.fieldId,
    format,
    rowKey,
    locale === undefined ? undefined : { locale },
  );
  const copy = useHostCopy();
  const { setInputRef, focusNext } = useInputChain(node.fieldId, rowKey);
  // A percentage names the percent in a whole-number refusal; the params travel unchanged, and a
  // decimal percentage keeps the decimal reasons it earned.
  const percentage = node.control === 'percentage';
  const shownParseError =
    percentage && format.kind === 'integer' && buffer.parseError !== undefined
      ? percentageReasonOf(buffer.parseError)
      : buffer.parseError;
  const parseErrorText =
    shownParseError === undefined
      ? undefined
      : copy.buffer(shownParseError, buffer.parseErrorParams);
  const parseErrorId = parseErrorText === undefined ? undefined : `${field.a11y.errorId}-buffer`;
  const mergedHint = joinTokens(a11y.errorHint, parseErrorText);
  const mergedDescribedBy = joinTokens(a11y.describedBy, parseErrorId);
  const inputA11y = controlA11yProps(a11y.props, {
    ...(mergedHint === undefined ? {} : { errorHint: mergedHint }),
    ...(mergedDescribedBy === undefined ? {} : { describedBy: mergedDescribedBy }),
    ...(a11y.invalid === true || parseErrorText !== undefined ? { invalid: true } : {}),
  });
  // The Enter key writes the entry now, so a value cannot sit uncommitted behind a keyboard
  // with no Done affordance; the chain then moves focus, and the blur that follows records
  // the visit exactly as a tap-away would.
  const submit = (): void => {
    guard(buffer.commit);
    focusNext();
  };
  // The declaration names the currency, never the host: the adornment below prints that same
  // string beside the entry, and the wire write stays the buffer's own commit.
  const currency = format.kind === 'money' ? node.declaration.currency : undefined;
  const isSlider =
    node.control === 'slider' && (format.kind === 'integer' || format.kind === 'decimal');
  const sliderKind: 'integer' | 'decimal' = format.kind === 'decimal' ? 'decimal' : 'integer';
  const stepperDisabled = !field.mayWrite || buffer.dirty;
  const nextDown = isSlider
    ? steppedSliderValue(field.value, -1, node.declaration, sliderKind)
    : undefined;
  const nextUp = isSlider
    ? steppedSliderValue(field.value, 1, node.declaration, sliderKind)
    : undefined;
  const input = (
    <TextInput
      {...inputA11y}
      style={styles.input}
      placeholderTextColor={activeTheme.color.muted}
      editable={field.mayWrite}
      keyboardType={node.hints.native.keyboardType}
      {...(node.placeholder === undefined ? {} : { placeholder: node.placeholder })}
      value={buffer.text}
      onChangeText={(text) => guard(() => buffer.setText(text))}
      onBlur={() => {
        // The visit is recorded whether or not the entry was a value: the buffer owns the
        // write, and a refusal it reports must not keep the touched state from showing.
        guard(buffer.commit);
        field.onBlur();
      }}
      returnKeyType="next"
      submitBehavior="submit"
      onSubmitEditing={submit}
      ref={setInputRef}
    />
  );
  return (
    <>
      {isSlider ? (
        <View style={styles.row}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.integerStep(node.label, 'decrease')}
            accessibilityState={{ disabled: stepperDisabled || nextDown === undefined }}
            aria-disabled={stepperDisabled || nextDown === undefined}
            disabled={stepperDisabled || nextDown === undefined}
            onPress={() => {
              if (stepperDisabled || nextDown === undefined) return;
              guard(() => field.setValue(nextDown));
            }}
            style={styles.option}
          >
            <Text style={styles.body}>−</Text>
          </Pressable>
          {input}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.integerStep(node.label, 'increase')}
            accessibilityState={{ disabled: stepperDisabled || nextUp === undefined }}
            aria-disabled={stepperDisabled || nextUp === undefined}
            disabled={stepperDisabled || nextUp === undefined}
            onPress={() => {
              if (stepperDisabled || nextUp === undefined) return;
              guard(() => field.setValue(nextUp));
            }}
            style={styles.option}
          >
            <Text style={styles.body}>+</Text>
          </Pressable>
        </View>
      ) : currency === undefined ? (
        input
      ) : (
        <View style={styles.row}>
          {input}
          <Text
            style={styles.currency}
            accessibilityElementsHidden={true}
            importantForAccessibility="no-hide-descendants"
            aria-hidden={true}
          >
            {currency}
          </Text>
        </View>
      )}
      {parseErrorText === undefined ? null : (
        <Text
          style={styles.danger}
          {...(parseErrorId === undefined ? {} : { nativeID: parseErrorId })}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          {parseErrorText}
        </Text>
      )}
    </>
  );
}
