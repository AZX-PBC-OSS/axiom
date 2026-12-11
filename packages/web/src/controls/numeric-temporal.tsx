import { useBufferedInput } from '@azx-pbc/axiom-react';
import type {
  BufferedFormat,
  BufferRefusalReason,
  FieldProps,
  RenderControlNode,
  RenderTranslate,
} from '@azx-pbc/axiom-react';
import type { RestatedBufferReason } from '@azx-pbc/axiom-react/copy';
import { isRecord, sameWireValue } from '@azx-pbc/axiom-runtime';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { useState } from 'react';
import type { ChangeEvent, KeyboardEvent, ReactElement } from 'react';
import { formCopy, useHostCopy } from '../copy.js';
import type { FormCopy } from '../copy.js';
import { useValueDisplay } from '../display.js';
import { DEFAULT_DIGIT_POLICY } from '../format/digits.js';
import { resolveLocale } from '../format/locale.js';
import type { Locale } from '../format/locale.js';
import { isCanonicalMoneyText } from '../format/money.js';
import { formatDecimal, groupCanonicalNumericText, isDecimalString } from '../format/number.js';
import { useLocale } from '../host.js';
import { DatePicker } from '../pickers/DatePicker.js';
import { TimeSegments } from '../pickers/TimeSegments.js';
import { ScheduleField } from '../schedule/SchedulePicker.js';
import { scheduleText } from '../schedule/timeslot.js';
import {
  ReadOnlyValue,
  absorbWrite,
  controlClassName,
  useFieldWrite,
  useWriteReporter,
  visibleErrorsOf,
} from './shared.js';
import type { SharedProps } from './shared.js';

/**
 * A bounded number as a slider.
 *
 * The bounds and step are the compiled presentation hints, not the enforcement: the declared
 * rules still decide what may be submitted. The current value is stated beside the track, the
 * ends are labelled, and a declared option domain supplies tick labels. A range input cannot be
 * read-only, so a read-only binding paints its value instead.
 *
 * A range input with no value paints the platform's midpoint, which would claim an answer the
 * record does not hold and disagree with both the empty output beside it and the first nudge.
 * An unanswered field therefore pins the thumb to the declared minimum — where a nudge starts —
 * and states that it has no answer yet, visibly and through `aria-valuetext`.
 */
export function SliderEntry({
  node,
  field,
  shared,
  refused,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: SharedProps;
  readonly refused: boolean;
  readonly translate: RenderTranslate;
}): ReactElement {
  const copy = useHostCopy();
  const write = useFieldWrite(field);
  if (field.readOnly) return <ReadOnlyValue field={field} id={shared.id} control={node.control} />;
  const minimum = node.declaration.minimum;
  const maximum = node.declaration.maximum;
  if (minimum === undefined || maximum === undefined) {
    // A slider without a whole range has no track; until the declaration carries one, the value
    // is still editable as a number rather than painted by a control that cannot move.
    return (
      <BufferedEntry
        node={node}
        field={field}
        id={shared.id}
        refused={refused}
        format={{ kind: 'decimal' }}
      />
    );
  }
  const step = node.declaration.step;
  const value = field.value;
  const text = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  const unanswered = text === '';
  // The thumb sits at the start of the declared range, not at the browser's midpoint. That is
  // also the value the first nudge steps away from, so the track and the write agree.
  const position = unanswered ? String(minimum) : text;
  const positionNumber = Number(position);
  const unansweredText = unanswered ? copy.notAnswered(node.label) : undefined;
  const options = node.declaration.options ?? [];
  return (
    <div className="ax-slider">
      <div className="ax-slider-head">
        <output htmlFor={shared.id} className="ax-slider-value" aria-label={node.label}>
          {unansweredText === undefined ? <bdi dir="ltr">{text}</bdi> : unansweredText}
        </output>
        <span className="ax-slider-bounds">
          {String(minimum)}–{String(maximum)}
        </span>
      </div>
      <input
        {...shared}
        type="range"
        min={String(minimum)}
        max={String(maximum)}
        {...(step === undefined ? {} : { step: String(step) })}
        value={position}
        {...(Number.isFinite(positionNumber) ? { 'aria-valuenow': positionNumber } : {})}
        {...(unansweredText === undefined ? {} : { 'aria-valuetext': unansweredText })}
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          const next = event.target.value;
          write(node.declaration.primitive === 'integer' ? Number(next) : next);
        }}
      />
      {options.length === 0 ? null : (
        <div className="ax-slider-ticks" aria-hidden="true">
          {options.map((option) => (
            <span key={String(option.code)} className="ax-slider-tick">
              {translate(option.labelKey)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Whether a stored time of day carries seconds an edit must not erase.
 *
 * The closed annotation schema has no `seconds` member, so the affordance is derived from the
 * value the record holds: a clock reading `09:30:45` keeps its third segment, and hiding it would
 * silently zero the seconds on the first edit of any other segment. A reading whose seconds are
 * zero needs no segment, because the reconstructed value keeps the same instant.
 */
function carriesSeconds(value: FieldProps['value']): boolean {
  if (typeof value !== 'string') return false;
  const match = /^\d{2}:\d{2}:(\d{2})$/u.exec(value);
  const seconds = match?.[1];
  return seconds !== undefined && Number(seconds) !== 0;
}

/** The local civil date and clock of a stored instant, when it is one. */
function localPartsOf(
  iso: string | undefined,
): { readonly date: string; readonly time: string; readonly milliseconds: number } | undefined {
  if (iso === undefined) return undefined;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return undefined;
  const pad = (value: number): string => String(value).padStart(2, '0');
  return {
    date: `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`,
    milliseconds: date.getMilliseconds(),
  };
}

/** How one duration text entry parses against `MODEL-2.1.24` (a whole number at least zero). */
type DurationParse =
  | { readonly kind: 'empty' }
  | { readonly kind: 'partial' }
  | { readonly kind: 'value'; readonly amount: number }
  | {
      readonly kind: 'invalid';
      readonly reason: BufferRefusalReason | RestatedBufferReason;
      readonly params?: Readonly<Record<string, string | number>>;
    };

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
 * A duration as a whole number and the declared unit, `MODEL-2.1.24`.
 *
 * The unit travels in the value, so the control writes `{ amount, unit }` and never a bare
 * number; the affix states the localized unit and is associated with the input through
 * `aria-describedby` so assistive technology announces the unit beside the field label.
 * Invalid edits (negative or fractional entries) stay buffered in the input with an explicit
 * localized refusal sentence rather than silently reverting to the committed value.
 */
export function DurationEntry({
  node,
  field,
  shared,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: SharedProps;
}): ReactElement {
  const copy = useHostCopy();
  const report = useWriteReporter();
  const record = isRecord(field.value) ? field.value : undefined;
  const committed =
    record !== undefined && typeof record['amount'] === 'number' ? String(record['amount']) : '';
  const unit = node.declaration.unit ?? 'minutes';
  const [draft, setDraft] = useState<{ readonly id: string; readonly text: string } | undefined>(
    undefined,
  );
  const text = draft !== undefined && draft.id === shared.id ? draft.text : committed;
  const parsed = parseDurationAmount(text);
  const parseError = parsed.kind === 'invalid' ? parsed : undefined;
  const unitId = `${shared.id}-unit`;
  const refusalId = `${shared.id}-refusal`;
  const described = [
    shared['aria-describedby'],
    unitId,
    parseError === undefined ? undefined : refusalId,
  ]
    .filter((entry) => entry !== undefined && entry !== '')
    .join(' ');
  const commitValue = (next: WireValue, canonicalText: string, raw: string): void => {
    const result = absorbWrite(() => field.setValue(next));
    report(result);
    if (result.kind === 'accepted') {
      setDraft(raw === canonicalText ? undefined : { id: shared.id, text: raw });
      return;
    }
    setDraft({ id: shared.id, text: raw });
  };
  return (
    <>
      <div className="ax-duration">
        <input
          {...shared}
          type={node.hints.web.type}
          inputMode={node.hints.web.inputMode}
          autoComplete={node.hints.web.autoComplete}
          autoCorrect={node.hints.web.autoCorrect}
          autoCapitalize={node.hints.web.autoCapitalize}
          placeholder={node.placeholder}
          aria-invalid={shared['aria-invalid'] || parseError !== undefined}
          aria-describedby={described === '' ? undefined : described}
          value={text}
          onChange={(event: ChangeEvent<HTMLInputElement>) => {
            const raw = event.target.value;
            const next = parseDurationAmount(raw);
            if (next.kind === 'empty') {
              commitValue(null, '', raw);
              return;
            }
            if (next.kind === 'value') {
              commitValue({ amount: next.amount, unit }, String(next.amount), raw);
              return;
            }
            setDraft({ id: shared.id, text: raw });
          }}
          onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
            if (event.key !== 'Escape') return;
            setDraft(undefined);
          }}
          onBlur={() => {
            if (parsed.kind === 'empty') {
              if (committed !== '') {
                commitValue(null, '', '');
              } else {
                setDraft(undefined);
              }
            } else if (parsed.kind === 'value') {
              const target: WireValue = { amount: parsed.amount, unit };
              if (!sameWireValue(target, field.value)) {
                commitValue(target, String(parsed.amount), String(parsed.amount));
              } else {
                setDraft(undefined);
              }
            }
            shared.onBlur();
          }}
        />
        <span className="ax-duration-unit" id={unitId}>
          {copy.durationUnit(unit)}
        </span>
      </div>
      {parseError === undefined ? null : (
        <p className="ax-error" role="alert" id={refusalId} data-buffer="refused">
          {copy.buffer(parseError.reason, parseError.params)}
        </p>
      )}
    </>
  );
}

/** A date on its own binding: the picker edits the record's local civil date. */
export function DateEntry({
  node,
  field,
  id,
  describedBy,
  refused,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly id: string;
  readonly describedBy: string | undefined;
  readonly refused: boolean;
}): ReactElement {
  const locale = useLocale();
  const write = useFieldWrite(field);
  return (
    <DatePicker
      controlId={id}
      descriptionId={describedBy}
      errorId={visibleErrorsOf(field).length > 0 ? field.a11y.errorId : ''}
      label={node.label}
      value={typeof field.value === 'string' ? field.value : undefined}
      setValue={(value) => write(value)}
      onClear={() => write(null)}
      required={field.a11y.required}
      invalid={field.a11y.invalid || refused}
      disabled={field.disabled}
      readOnly={field.readOnly}
      locale={locale}
      minimum={node.declaration.minimum}
      maximum={node.declaration.maximum}
      onBlur={field.onBlur}
    />
  );
}

/** A time of day on its own, written as `HH:MM` or `HH:MM:SS`. */
export function TimeEntry({
  node,
  field,
  id,
  describedBy,
  invalid,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly id: string;
  readonly describedBy: string | undefined;
  readonly invalid: boolean;
}): ReactElement {
  const locale = useLocale();
  const write = useFieldWrite(field);
  return (
    <TimeSegments
      controlId={id}
      value={typeof field.value === 'string' ? field.value : undefined}
      onChange={(text) => write(text)}
      onClear={() => write(null)}
      seconds={carriesSeconds(field.value)}
      locale={locale}
      disabled={field.disabled}
      readOnly={field.readOnly}
      label={node.label}
      describedBy={describedBy}
      invalid={invalid}
      required={field.a11y.required}
      onBlur={field.onBlur}
    />
  );
}

/**
 * A date and a time of day on one binding.
 *
 * The value is still the wire's canonical UTC instant. The date picker edits the local civil
 * date, the segments edit the local clock, and the two are combined into the instant the record
 * holds; the browser's zone is the host commitment `datetime` already documents.
 *
 * A time alone is not an instant, so the clock segments are disabled — and say why — until a date
 * has been chosen. Previously an empty field still painted an editable `09:00` clock whose
 * keystrokes were silently dropped: `write` returned early with no date, so ArrowUp moved nothing
 * and wrote nothing. Refusing the interaction with a stated reason is the honest empty state, and
 * choosing a date enables the clock at the default reading it shows.
 */
export function DateTimeEntry({
  node,
  field,
  id,
  describedBy,
  invalid,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly id: string;
  readonly describedBy: string | undefined;
  readonly invalid: boolean;
}): ReactElement {
  const locale = useLocale();
  const write = useFieldWrite(field);
  const stored = typeof field.value === 'string' ? field.value : undefined;
  const local = localPartsOf(stored);
  const date = local?.date;
  const time = local?.time ?? '09:00:00';
  const seconds = carriesSeconds(local?.time);
  const dateFirstId = `${id}-date-first`;
  // The reason is the calendar's own word for the gesture, so a reader who lands on a disabled
  // segment hears the action that would enable it rather than a sentence invented here. A field
  // the session has already made read-only or disabled offers no such gesture, so it states no
  // instruction it cannot honour.
  const clockBlocked = date === undefined && !field.readOnly && !field.disabled;
  const dateFirst = clockBlocked ? scheduleText(locale).chooseDate : undefined;
  const timeDescribed = [describedBy, dateFirst === undefined ? undefined : dateFirstId]
    .filter((entry) => entry !== undefined && entry !== '')
    .join(' ');
  const writeInstant = (nextDate: string | undefined, nextTime: string): void => {
    if (nextDate === undefined) return;
    const [year, month, day] = nextDate.split('-').map(Number);
    const [hours, minutes, secondsPart] = nextTime.split(':').map(Number);
    if (
      year === undefined ||
      month === undefined ||
      day === undefined ||
      hours === undefined ||
      minutes === undefined
    ) {
      return;
    }
    const instant = new Date(
      year,
      month - 1,
      day,
      hours,
      minutes,
      secondsPart ?? 0,
      local?.milliseconds ?? 0,
    );
    if (Number.isNaN(instant.getTime())) return;
    write(instant.toISOString());
  };
  return (
    <div className="ax-datetime">
      <DatePicker
        controlId={id}
        descriptionId={describedBy}
        errorId={visibleErrorsOf(field).length > 0 ? field.a11y.errorId : ''}
        label={node.label}
        value={date}
        setValue={(next) => writeInstant(next, time)}
        onClear={() => write(null)}
        required={field.a11y.required}
        invalid={invalid}
        disabled={field.disabled}
        readOnly={field.readOnly}
        locale={locale}
        minimum={node.declaration.minimum}
        maximum={node.declaration.maximum}
        onBlur={field.onBlur}
      />
      <TimeSegments
        controlId={`${id}-time`}
        value={time}
        onChange={(next) => writeInstant(date, next)}
        seconds={seconds}
        locale={locale}
        disabled={field.disabled || date === undefined}
        readOnly={field.readOnly}
        label={node.label}
        describedBy={timeDescribed === '' ? undefined : timeDescribed}
        invalid={invalid}
        required={field.a11y.required}
        onBlur={field.onBlur}
      />
      {dateFirst === undefined ? null : (
        <p className="ax-hint" id={dateFirstId}>
          {dateFirst}
        </p>
      )}
    </div>
  );
}

/**
 * A timeslot page: the schedule picker over the slots the host loads for the page's window.
 *
 * The dispatcher routes here when the page has no host loader, or a host that cannot present the
 * schedule at all: the picker then states the configuration refusal instead of offering a choice
 * it cannot fill.
 */
export function TimeslotEntry({
  node,
  field,
  id,
  describedBy,
  refused,
  rowKey,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly id: string;
  readonly describedBy: string | undefined;
  readonly refused: boolean;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement {
  const write = useFieldWrite(field);
  return (
    <ScheduleField
      fieldId={node.fieldId}
      label={node.label}
      value={field.value}
      hasHostSource={node.declaration.optionSource !== undefined}
      controlId={id}
      describedBy={describedBy}
      required={field.a11y.required}
      invalid={field.a11y.invalid || refused}
      busy={field.a11y.busy}
      disabled={field.disabled}
      readOnly={field.readOnly}
      translate={translate}
      {...(rowKey === undefined ? {} : { rowKey })}
      onBlur={field.onBlur}
      onChange={(value) => write(value)}
      sessionWriter={field.setValue}
    />
  );
}

/** One currency's mark and the side the copy layer puts it on. */
interface CurrencyAffix {
  readonly side: 'before' | 'after';
  readonly mark: string;
}

/**
 * The currency mark and placement `formCopy` uses, read back from its own output.
 *
 * The mark table and `MONEY_MARK` live in the copy layer, and this adapter must not carry a
 * second copy of either: the summary and the entry would then be two chances to state the same
 * amount differently. Formatting a sentinel amount through `display` and removing the digits it
 * printed yields exactly the mark and gap the sentence uses, on the side it uses.
 */
function currencyAffix(
  copy: FormCopy,
  language: Locale,
  currency: string,
): CurrencyAffix | undefined {
  const sentinel = '123456789';
  const shown = copy.display({ minor: sentinel, currency, scale: 0 });
  if (shown === undefined) return undefined;
  const digits = groupCanonicalNumericText(sentinel, language, DEFAULT_DIGIT_POLICY);
  const at = shown.indexOf(digits);
  if (at === -1) return undefined;
  const before = shown.slice(0, at);
  const after = shown.slice(at + digits.length);
  if (before.trim() === '' && after.trim() === '') return undefined;
  return before.trim() === '' ? { side: 'after', mark: after } : { side: 'before', mark: before };
}

/**
 * Canonical numeric text in the locale's marks.
 *
 * The value is the caller's: a percentage or a quantity arrives as canonical decimal text, while
 * a scaled quantity may keep trailing zeros and is money text. Anything else has no display, so
 * the summary says nothing rather than formatting a value the record does not hold.
 */
function localeNumberText(text: string, language: Locale): string | undefined {
  if (isDecimalString(text)) return formatDecimal(text, language);
  if (isCanonicalMoneyText(text)) {
    return groupCanonicalNumericText(text, language, DEFAULT_DIGIT_POLICY);
  }
  return undefined;
}

/** A declared bound as an integer, when it is one; a decimal bound is ignored by the stepper. */
function integerBoundOf(value: number | string | undefined): number | undefined {
  if (typeof value === 'number') return Number.isInteger(value) ? value : undefined;
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : undefined;
}

/** The declared step as a positive integer; an absent or fractional step steps by one. */
function integerStepOf(node: RenderControlNode): number {
  const parsed = integerBoundOf(node.declaration.step);
  return parsed === undefined || parsed <= 0 ? 1 : parsed;
}

/** The committed value as an integer, when the wire holds one. */
function integerOf(value: FieldProps['value']): number | undefined {
  if (typeof value === 'number') return Number.isInteger(value) ? value : undefined;
  if (typeof value === 'string' && /^-?\d+$/u.test(value.trim())) {
    const parsed = Number(value);
    return Number.isInteger(parsed) ? parsed : undefined;
  }
  return undefined;
}

/**
 * The value one step would write, or `undefined` when the step would leave the declared range.
 *
 * Refusing rather than clamping is deliberate: a reader at the maximum who presses `+` should
 * see the button disabled and the value unchanged, not a silent write that looks like a step.
 * An empty entry steps from the minimum when one is declared, so the first press lands inside
 * the range rather than at a value the artifact forbids.
 */
function steppedInteger(
  value: FieldProps['value'],
  delta: number,
  minimum: number | undefined,
  maximum: number | undefined,
): number | undefined {
  const current = integerOf(value) ?? minimum ?? 0;
  const next = current + delta;
  if (minimum !== undefined && next < minimum) return undefined;
  if (maximum !== undefined && next > maximum) return undefined;
  return next;
}

/** Whether the declared step can move an integer stepper: absent, or a positive whole number. */
function integerStepUsable(step: number | string | undefined): boolean {
  if (step === undefined) return true;
  const parsed = integerBoundOf(step);
  return parsed !== undefined && parsed > 0;
}

/**
 * The bounds sentence an integer entry states, or `undefined` when the declaration states none.
 *
 * The engine stays the only decider of a refused value: this states the declared bounds in
 * words and on the input's own `min` and `max`, so the stepper, the attributes and the words
 * agree before any value is written.
 */
function integerBoundsOf(
  minimum: number | undefined,
  maximum: number | undefined,
):
  | {
      readonly reason: 'buffer.integer.minimum' | 'buffer.integer.maximum' | 'buffer.integer.range';
      readonly params: Readonly<Record<string, number>>;
    }
  | undefined {
  if (minimum !== undefined && maximum !== undefined) {
    return { reason: 'buffer.integer.range', params: { minimum, maximum } };
  }
  if (minimum !== undefined) {
    return { reason: 'buffer.integer.minimum', params: { minimum } };
  }
  if (maximum !== undefined) {
    return { reason: 'buffer.integer.maximum', params: { maximum } };
  }
  return undefined;
}

/**
 * A whole-number refusal restated for a percentage, which names the percent instead.
 *
 * Only the three reasons that talk about whole numbers are restated; a neutral decimal reason
 * passes through unchanged.
 */
function percentageReasonOf(
  reason: BufferRefusalReason,
): BufferRefusalReason | RestatedBufferReason {
  if (reason === 'buffer.integer.digits') return 'buffer.percentage.digits';
  if (reason === 'buffer.integer.no_point') return 'buffer.percentage.no_point';
  if (reason === 'buffer.integer.not_safe') return 'buffer.percentage.not_safe';
  return reason;
}

/** An over-scale refusal restated for a quantity, whose parser key names the money family. */
function quantityReasonOf(reason: BufferRefusalReason): BufferRefusalReason | RestatedBufferReason {
  if (reason === 'buffer.money.scale_exceeded') return 'buffer.quantity.scale_exceeded';
  return reason;
}

/** A text entry whose raw keystrokes are not the value, `[MODEL-7.1.1]`. */
export function BufferedEntry({
  node,
  field,
  id,
  refused,
  rowKey,
  describedBy,
  format,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly id: string;
  readonly refused: boolean;
  readonly rowKey?: string | number;
  readonly describedBy?: string;
  readonly format: BufferedFormat;
}): ReactElement {
  const locale = useLocale();
  const language = resolveLocale(locale).language;
  const buffer = useBufferedInput(
    node.fieldId,
    format,
    rowKey,
    locale === undefined ? undefined : { locale },
  );
  const copy = useHostCopy();
  const display = useValueDisplay();
  const report = useWriteReporter();
  const currency = format.kind === 'money' ? node.declaration.currency : undefined;
  // The value and the sign are the host's copy. The marker and its side come from the same copy
  // when its display exposes placement. A custom display that does not is still paired with the
  // packaged marker rather than leaving the amount unidentified; the value itself stays the
  // host's, never the packaged one.
  const affix =
    currency === undefined
      ? undefined
      : (currencyAffix(copy, language, currency) ??
        currencyAffix(formCopy(language), language, currency));
  const percentage = node.control === 'percentage';
  // The summary states the committed amount, never the half-typed entry: a group mark or a bare
  // `12.` is an entry the record does not hold yet, and formatting it would invent a value.
  // A money value is the wire record, so the same `display` the read-only control and the demo
  // use is the only formatter: one amount cannot be grouped one way here and another way there.
  const committedText =
    buffer.dirty || format.kind === 'money'
      ? undefined
      : percentage && (typeof field.value === 'string' || typeof field.value === 'number')
        ? String(field.value)
        : undefined;
  const amountText =
    committedText === undefined ? undefined : localeNumberText(committedText, language);
  // The domain a bare number does not state: the currency for money, the sign for a percentage.
  // The entry keeps the canonical text; these are the visible and announced words beside it.
  const displayText = buffer.dirty
    ? undefined
    : format.kind === 'money'
      ? field.value === undefined || field.value === null
        ? undefined
        : display(field.value, node.declaration.primitive)
      : percentage && committedText !== undefined
        ? `${amountText ?? committedText}${copy.percentageSign()}`
        : undefined;
  // The mark and its side are the copy layer's, read once through `currencyAffix`; the span that
  // carries it is named so a reader who lands on the entry hears which currency it is in.
  const prefix = affix?.side === 'before' ? affix.mark : undefined;
  const suffix = affix?.side === 'after' ? affix.mark : undefined;
  const domainId = affix === undefined ? (percentage ? `${id}-unit` : undefined) : `${id}-currency`;
  const displayId = `${id}-display`;
  // A refusal is about this control, so it is described by it: an invalid input whose description
  // omits the reason it is invalid leaves a reader who returns to the field without the answer.
  const refusalId = `${id}-refusal`;
  // The buffer writes through `field.setValue` itself, so its answer is reported to the field's
  // refusal region rather than escaping the keystroke handler.
  const attempt = (run: () => void): void => {
    report(absorbWrite(run));
  };
  // A whole number is a quantity a reader adjusts as often as types: the stepper is the mouse and
  // arrow-key path, while the input keeps the buffered parse contract untouched.
  const integer = format.kind === 'integer';
  const step = integerStepOf(node);
  const minimum = integerBoundOf(node.declaration.minimum);
  const maximum = integerBoundOf(node.declaration.maximum);
  // A declared step the stepper cannot honour stays stated instead of stepping by one: the
  // stepper is disabled, the declaration is worded, and typing still writes exact values the
  // engine alone decides on.
  const stepUsable = integerStepUsable(node.declaration.step);
  const stepId = `${id}-step`;
  const stepSentence =
    integer && !stepUsable && node.declaration.step !== undefined
      ? copy.buffer('buffer.integer.step', { step: String(node.declaration.step) })
      : undefined;
  // The declared bounds the stepper respects, stated in words and on the input itself.
  const bounds = integer ? integerBoundsOf(minimum, maximum) : undefined;
  const boundsText = bounds === undefined ? undefined : copy.buffer(bounds.reason, bounds.params);
  const boundsId = `${id}-bounds`;
  // A percentage names the percent in a whole-number refusal; the params travel unchanged.
  const shownParseError =
    percentage && integer && buffer.parseError !== undefined
      ? percentageReasonOf(buffer.parseError)
      : buffer.parseError;
  const described = [
    describedBy,
    shownParseError === undefined ? undefined : refusalId,
    boundsText === undefined ? undefined : boundsId,
    stepSentence === undefined ? undefined : stepId,
    domainId,
    displayText === undefined ? undefined : displayId,
  ]
    .filter((entry) => entry !== undefined)
    .join(' ');
  // A dirty buffer is an entry the record does not hold yet: a half-typed `12.` or a refused
  // write. Disabling the stepper while dirty prevents an enabled handle from silently no-oping or
  // discarding the reader's draft before it commits.
  const stepperDisabled = field.disabled || field.readOnly || !stepUsable || buffer.dirty;
  const stepTo = (delta: number): void => {
    if (stepperDisabled) return;
    const next = steppedInteger(field.value, delta, minimum, maximum);
    if (next !== undefined) attempt(() => buffer.setText(String(next)));
  };
  const blur = (): void => {
    const result = absorbWrite(() => buffer.onBlur());
    report(result);
    if (result.kind === 'accepted') return;
    // The buffer's handler stopped before recording the visit; a refused commit is still the
    // reader leaving the field, so the host's reveal rule must still see it.
    field.onBlur();
  };
  const nextDown =
    integer && stepUsable ? steppedInteger(field.value, -step, minimum, maximum) : undefined;
  const nextUp =
    integer && stepUsable ? steppedInteger(field.value, step, minimum, maximum) : undefined;
  const input = (
    <input
      id={id}
      className={controlClassName(node.control)}
      type={node.hints.web.type}
      inputMode={node.hints.web.inputMode}
      autoComplete={node.hints.web.autoComplete}
      autoCorrect={node.hints.web.autoCorrect}
      autoCapitalize={node.hints.web.autoCapitalize}
      placeholder={node.placeholder}
      aria-required={field.a11y.required}
      aria-invalid={field.a11y.invalid || refused || buffer.parseKind === 'invalid'}
      aria-describedby={described}
      // A buffered entry builds its own attributes rather than sharing `SharedProps`; without
      // this line a submission that settles a server-tier check leaves the control silent.
      aria-busy={field.a11y.busy ? true : undefined}
      disabled={field.disabled}
      readOnly={field.readOnly}
      value={buffer.text}
      onChange={(event: ChangeEvent<HTMLInputElement>) =>
        attempt(() => buffer.setText(event.target.value))
      }
      {...(!integer || minimum === undefined ? {} : { min: String(minimum) })}
      {...(!integer || maximum === undefined ? {} : { max: String(maximum) })}
      // Escape forgets the half-typed or refused entry and shows the committed value again;
      // focus stays in the entry and the refusal pattern is unchanged. Arrow keys step a whole
      // number and never scroll the page: they run only for an integer entry with a usable
      // step, and `preventDefault` is what keeps a focused input from moving the viewport.
      onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Escape') {
          buffer.reset();
          return;
        }
        if (!integer || !stepUsable) return;
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        stepTo(event.key === 'ArrowUp' ? step : -step);
      }}
      // The buffer's own blur commits the entry and records the visit; `blur` keeps that contract
      // and only adds the refusal it would otherwise have thrown out of the handler.
      onBlur={blur}
    />
  );
  const stepper = (
    <span className="ax-stepper" data-stepper="">
      <button
        type="button"
        className="ax-stepper__button"
        aria-label={copy.integerStep(node.label, 'decrease')}
        aria-controls={id}
        disabled={stepperDisabled || nextDown === undefined}
        onClick={() => stepTo(-step)}
      >
        −
      </button>
      {input}
      <button
        type="button"
        className="ax-stepper__button"
        aria-label={copy.integerStep(node.label, 'increase')}
        aria-controls={id}
        disabled={stepperDisabled || nextUp === undefined}
        onClick={() => stepTo(step)}
      >
        +
      </button>
    </span>
  );
  return (
    <>
      {integer ? (
        percentage ? (
          <span className="ax-percentage">
            {stepper}
            <span className="ax-control-suffix" id={`${id}-unit`}>
              {copy.percentageSign()}
            </span>
          </span>
        ) : (
          stepper
        )
      ) : prefix === undefined && suffix === undefined && !percentage ? (
        input
      ) : (
        <span
          className={percentage ? 'ax-percentage' : 'ax-money'}
          {...(suffix === undefined
            ? {}
            : { style: { gridTemplateColumns: 'minmax(0, 1fr) auto' } })}
        >
          {prefix === undefined ? null : (
            <span className="ax-money-prefix" id={`${id}-currency`}>
              {prefix}
            </span>
          )}
          {input}
          {suffix === undefined ? null : (
            <span
              className="ax-money-prefix"
              id={`${id}-currency`}
              style={{ borderInlineStart: 0, borderInlineEnd: '1px solid var(--ax-border)' }}
            >
              {suffix}
            </span>
          )}
          {percentage ? (
            <span className="ax-control-suffix" id={`${id}-unit`}>
              {copy.percentageSign()}
            </span>
          ) : null}
        </span>
      )}
      {displayText === undefined ? null : (
        <p className="ax-hint" id={displayId} data-value-display="">
          {displayText}
        </p>
      )}
      {boundsText === undefined ? null : (
        <p className="ax-hint" id={boundsId}>
          {boundsText}
        </p>
      )}
      {stepSentence === undefined ? null : (
        <p className="ax-hint" id={stepId}>
          {stepSentence}
        </p>
      )}
      {shownParseError === undefined ? null : (
        <p className="ax-error" role="alert" id={refusalId} data-buffer="refused">
          {copy.buffer(shownParseError, buffer.parseErrorParams)}
        </p>
      )}
    </>
  );
}

/** The amount member of a committed quantity, when the value carries one. */
function quantityAmountOf(value: FieldProps['value']): string | undefined {
  if (!isRecord(value)) return undefined;
  const amount = value['value'];
  return typeof amount === 'string' ? amount : undefined;
}

/** The unit member of a committed quantity, when the value carries one. */
function quantityUnitOf(value: FieldProps['value']): string | undefined {
  if (!isRecord(value)) return undefined;
  const unit = value['unit'];
  return typeof unit === 'string' ? unit : undefined;
}

/**
 * A measured quantity: an exact amount and the unit the declaration admits, `MODEL-2.1.21`.
 *
 * The text entry is buffered like every decimal, so `12.` is kept as an entry and only a
 * complete amount is written; the unit picker supplies the value's second member, so a write is
 * always `{ value, unit }` and never a bare number the wire would refuse. A declaration with
 * scale zero is an integer quantity, so it uses a whole-number keypad and a stepper, and its
 * parse refuses a decimal point the declaration could not hold.
 */
export function QuantityEntry({
  node,
  field,
  id,
  refused,
  rowKey,
  describedBy,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly id: string;
  readonly refused: boolean;
  readonly rowKey?: string | number;
  readonly describedBy?: string;
}): ReactElement {
  const locale = useLocale();
  const language = resolveLocale(locale).language;
  const copy = useHostCopy();
  const report = useWriteReporter();
  const write = useFieldWrite(field);
  const units = node.declaration.units ?? [];
  const storedAmount = quantityAmountOf(field.value);
  const committedUnit = quantityUnitOf(field.value);
  const [chosenUnit, setChosenUnit] = useState<string | undefined>(undefined);
  // A committed measurement owns its unit: after a reset or a re-baseline the record's unit wins
  // over a local choice, and the local choice only carries the next keystroke while the record
  // holds no amount. Otherwise a reset would silently rewrite the unit on the next edit.
  const unit =
    storedAmount !== undefined && committedUnit !== undefined && units.includes(committedUnit)
      ? committedUnit
      : chosenUnit !== undefined && units.includes(chosenUnit)
        ? chosenUnit
        : committedUnit !== undefined && units.includes(committedUnit)
          ? committedUnit
          : (units[0] ?? '');
  const integer = (node.declaration.scale ?? 0) === 0;
  const buffer = useBufferedInput(
    node.fieldId,
    { kind: 'quantity', unit },
    rowKey,
    locale === undefined ? undefined : { locale },
  );
  const refusalId = `${id}-refusal`;
  // Same contract as `BufferedEntry`: the buffer writes through the binding itself, so its answer
  // is reported to the field's refusal region instead of escaping the amount entry or its blur.
  const attempt = (run: () => void): void => {
    report(absorbWrite(run));
  };
  const committedAmount = buffer.dirty ? undefined : storedAmount;
  const amountText =
    committedAmount === undefined ? undefined : localeNumberText(committedAmount, language);
  const display = amountText === undefined ? undefined : `${amountText} ${unit}`;
  const displayId = `${id}-display`;
  // An over-scale quantity refuses under its own key; the money key would misname the family.
  const shownParseError =
    buffer.parseError === undefined ? undefined : quantityReasonOf(buffer.parseError);
  // The summary carries the unit, so a reader who cannot see the picker still hears the measure,
  // and the failure and the help text are both still named.
  const described = [
    describedBy,
    shownParseError === undefined ? undefined : refusalId,
    display === undefined ? undefined : displayId,
  ]
    .filter((entry) => entry !== undefined)
    .join(' ');
  const changeUnit = (next: string): void => {
    setChosenUnit(next);
    // With no committed amount the picker only chooses what the next keystroke will write.
    if (storedAmount === undefined) return;
    write({ value: storedAmount, unit: next });
  };
  const stepAmount = integerStepOf(node);
  const minimum = integerBoundOf(node.declaration.minimum);
  const maximum = integerBoundOf(node.declaration.maximum);
  const stepUsable = integerStepUsable(node.declaration.step);
  const stepperDisabled =
    field.disabled ||
    field.readOnly ||
    !field.enabled ||
    !stepUsable ||
    buffer.dirty ||
    unit === '';
  const nextDown =
    integer && stepUsable ? steppedInteger(storedAmount, -stepAmount, minimum, maximum) : undefined;
  const nextUp =
    integer && stepUsable ? steppedInteger(storedAmount, stepAmount, minimum, maximum) : undefined;
  const stepBy = (delta: number): void => {
    if (stepperDisabled) return;
    const next = steppedInteger(storedAmount, delta, minimum, maximum);
    if (next === undefined || !Number.isSafeInteger(next)) return;
    write({ value: String(next), unit });
  };
  return (
    <>
      <div className="ax-quantity">
        {integer ? (
          <button
            type="button"
            className="ax-quantity-step"
            aria-label={copy.quantityStep(node.label, 'decrease')}
            aria-controls={id}
            disabled={stepperDisabled || nextDown === undefined}
            onClick={() => stepBy(-stepAmount)}
          >
            −
          </button>
        ) : null}
        <input
          id={id}
          className={controlClassName(node.control)}
          type={node.hints.web.type}
          inputMode={integer ? 'numeric' : node.hints.web.inputMode}
          autoComplete={node.hints.web.autoComplete}
          placeholder={node.placeholder}
          // Two controls share this field, so each says which half it is: "Area, amount" and
          // "Area, unit" are two names, where the field label twice was one name for both.
          aria-label={copy.quantityAmount(node.label)}
          aria-required={field.a11y.required}
          aria-invalid={field.a11y.invalid || refused || buffer.parseKind === 'invalid'}
          aria-describedby={described}
          aria-busy={field.a11y.busy ? true : undefined}
          disabled={field.disabled}
          readOnly={field.readOnly}
          value={buffer.text}
          onChange={(event: ChangeEvent<HTMLInputElement>) =>
            attempt(() => buffer.setText(event.target.value))
          }
          onBlur={() => {
            const result = absorbWrite(() => buffer.onBlur());
            report(result);
            if (result.kind === 'accepted') return;
            field.onBlur();
          }}
        />
        {integer ? (
          <button
            type="button"
            className="ax-quantity-step"
            aria-label={copy.quantityStep(node.label, 'increase')}
            aria-controls={id}
            disabled={stepperDisabled || nextUp === undefined}
            onClick={() => stepBy(stepAmount)}
          >
            +
          </button>
        ) : null}
        <select
          className="ax-control ax-control--quantity-unit"
          aria-label={copy.quantityUnit(node.label)}
          aria-describedby={described}
          disabled={field.disabled || field.readOnly || !field.enabled}
          value={unit}
          onChange={(event: ChangeEvent<HTMLSelectElement>) => changeUnit(event.target.value)}
        >
          {units.map((entry) => (
            <option key={entry} value={entry}>
              {entry}
            </option>
          ))}
        </select>
      </div>
      {display === undefined ? null : (
        <p className="ax-hint" id={displayId} data-value-display="">
          {display}
        </p>
      )}
      {shownParseError === undefined ? null : (
        <p className="ax-error" role="alert" id={refusalId} data-buffer="refused">
          {copy.buffer(shownParseError, buffer.parseErrorParams)}
        </p>
      )}
    </>
  );
}
