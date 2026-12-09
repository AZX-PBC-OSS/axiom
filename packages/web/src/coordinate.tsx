import { useRef, useState } from 'react';
import type { ChangeEvent, ReactElement, ReactNode } from 'react';
import { useBindingAttempt } from '@azx-pbc/axiom-react';
import {
  AxiomDecimal,
  DECIMAL_TEXT_PATTERN,
  asDecimalString,
  canonicalDecimal,
  compareDecimalTexts,
  isRecord,
  sameWireValue,
} from '@azx-pbc/axiom-runtime';
import type { WireRecord, WireValue } from '@azx-pbc/axiom-runtime';
import { useHostCopy } from './copy.js';
import { resolveLocale } from './format/locale.js';
import { formatDecimal, isDecimalString } from './format/number.js';
import { useHostActions, useLocale } from './host.js';
import type { HostPositionResult } from './host.js';
import { usePendingTriggerFocus } from './pending-focus.js';

/**
 * One `coordinate` value with two ways to answer it.
 *
 * **Capture** asks the host through `HostActions.capturePosition` and paints every outcome the
 * host can report — idle, requesting, granted, denied, unavailable, timed out — as words. A host
 * that supplies no capture port gets the manual path alone: the adapter never reads
 * `navigator.geolocation` itself, because permission, hardware and the timeout are the host's
 * policy and a denial must never look like a button that silently did nothing.
 *
 * **Manual** latitude and longitude entries are always available, so a denied or offline reader
 * can still answer. They accept decimal degrees only, refuse a value outside latitude −90…90 or
 * longitude −180…180 inline, and write the canonical decimal text the wire holds. Accuracy is
 * kept only when the position was captured: editing the point by hand invalidates the radius
 * that described the old one.
 *
 * No network call and no map tiles are involved. A map is the host's own control, supplied
 * through the adapter's component slot map; this editor neither draws one nor asks for one, so it
 * works with the radio off.
 */
export interface CoordinateEditorProps {
  readonly controlId: string;
  /** The binding the host action acts on. */
  readonly fieldId: string;
  /** The repeating-row key when this coordinate sits inside a repeating record. */
  readonly rowKey?: string | number | undefined;
  /** The field's label and required marker, already translated for this page. */
  readonly legend: ReactNode;
  readonly label: string;
  readonly value: WireValue | undefined;
  readonly setValue: (value: WireValue) => boolean;
  /** The binding's stable writer, retired when reset starts a fresh session. */
  readonly sessionWriter: (value: WireValue) => void;
  readonly describedBy: string | undefined;
  readonly required: boolean;
  readonly invalid: boolean;
  readonly disabled: boolean;
  readonly onBlur: () => void;
}

const LATITUDE_LOW = '-90';
const LATITUDE_HIGH = '90';
const LONGITUDE_LOW = '-180';
const LONGITUDE_HIGH = '180';

type MemberParse =
  | { readonly kind: 'empty' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'range' }
  | { readonly kind: 'value'; readonly value: string };

/**
 * One decimal-degree entry, read as canonical text inside its declared range.
 *
 * The canonical spelling is the only spelling written: `+1`, `1.`, `1e3` and `-0` are refused
 * rather than normalised, because two spellings of one point must not be two values. The bounds
 * are compared as exact decimals through the runtime, so `90.0000000000000000001` is out of
 * range rather than rounded into it.
 */
function parseCoordinateMember(raw: string, low: string, high: string): MemberParse {
  const text = raw.trim();
  if (text === '') return { kind: 'empty' };
  if (text === '-0' || !DECIMAL_TEXT_PATTERN.test(text)) return { kind: 'invalid' };
  const value = asDecimalString(text);
  if (compareDecimalTexts(value, asDecimalString(low)) < 0) return { kind: 'range' };
  if (compareDecimalTexts(value, asDecimalString(high)) > 0) return { kind: 'range' };
  return { kind: 'value', value };
}

/** A finite number as canonical decimal text, or `undefined` when it has no exact spelling. */
function canonicalCoordinateText(amount: number): string | undefined {
  if (!Number.isFinite(amount)) return undefined;
  try {
    return canonicalDecimal(new AxiomDecimal(amount));
  } catch {
    return undefined;
  }
}

interface CoordinateDraft {
  readonly latitude: string;
  readonly longitude: string;
}

const BLANK: CoordinateDraft = Object.freeze({ latitude: '', longitude: '' });

function draftOf(value: WireValue | undefined): CoordinateDraft {
  if (!isRecord(value)) return BLANK;
  const latitude = value['latitude'];
  const longitude = value['longitude'];
  return {
    latitude: typeof latitude === 'string' ? latitude : '',
    longitude: typeof longitude === 'string' ? longitude : '',
  };
}

/** The coordinator's own state, including every way a host request may end. */
type CaptureState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'requesting' }
  | {
      readonly kind: 'granted';
      readonly accuracy: string | undefined;
      readonly capturedAt: string;
    }
  | { readonly kind: 'denied' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'timed-out' }
  | {
      readonly kind: 'failed';
      /** The catalogue's sentence; the host's reason is painted apart from it. */
      readonly sentence: string;
      readonly detail?: string;
    };

const IDLE: CaptureState = { kind: 'idle' };

interface ManualMemberProps {
  readonly id: string;
  readonly label: string;
  readonly scope: string;
  readonly value: string;
  readonly range: string;
  readonly hintId: string;
  readonly required: boolean;
  readonly invalid: boolean;
  readonly describedBy: string;
  readonly refusal: string | undefined;
  readonly disabled: boolean;
  readonly onChange: (text: string) => void;
}

/** One manual latitude or longitude: its label, its range, and its own inline refusal. */
function ManualMember({
  id,
  label,
  scope,
  value,
  range,
  hintId,
  required,
  invalid,
  describedBy,
  refusal,
  disabled,
  onChange,
}: ManualMemberProps): ReactElement {
  const refusalId = `${id}-refusal`;
  const described = [describedBy, hintId, refusal === undefined ? undefined : refusalId]
    .filter((entry) => entry !== undefined && entry !== '')
    .join(' ');
  return (
    <div className="ax-location-member">
      <label className="ax-label" htmlFor={id}>
        {label} <span className="ax-visually-hidden axiom-visually-hidden">{scope}</span>
      </label>
      <input
        id={id}
        className="ax-control ax-control--coordinate"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        aria-required={required}
        aria-invalid={invalid || refusal !== undefined}
        {...(described === '' ? {} : { 'aria-describedby': described })}
        disabled={disabled}
        onChange={(event: ChangeEvent<HTMLInputElement>) => onChange(event.target.value)}
      />
      <p className="ax-hint" id={hintId}>
        {range}
      </p>
      {refusal === undefined ? null : (
        <p className="ax-error" role="alert" id={refusalId}>
          {refusal}
        </p>
      )}
    </div>
  );
}

export function CoordinateEditor({
  controlId,
  fieldId,
  rowKey,
  legend,
  label,
  value,
  setValue,
  sessionWriter,
  describedBy,
  required,
  invalid,
  disabled,
  onBlur,
}: CoordinateEditorProps): ReactElement {
  const copy = useHostCopy();
  const locale = useLocale();
  const { capturePosition } = useHostActions();
  const published = draftOf(value);
  const [draft, setDraft] = useState<CoordinateDraft | undefined>(undefined);
  const [state, setState] = useState<CaptureState>(IDLE);
  const triggerRef = usePendingTriggerFocus(state.kind === 'requesting');
  /**
   * The point the reader has typed, advanced by every manual edit.
   *
   * A position fix is the longest wait this control makes of a reader, so typing while it is
   * pending is ordinary. The request that was in flight when the edit happened describes a point
   * the reader has already replaced, and its answer may neither write that point back nor
   * announce a capture over it.
   */
  const manualEditVersion = useRef(0);
  const asyncBinding = useBindingAttempt(sessionWriter, () => {
    manualEditVersion.current += 1;
    setDraft(undefined);
    setState(IDLE);
  });
  const shown = draft ?? published;
  const latitudeParse = parseCoordinateMember(shown.latitude, LATITUDE_LOW, LATITUDE_HIGH);
  const longitudeParse = parseCoordinateMember(shown.longitude, LONGITUDE_LOW, LONGITUDE_HIGH);
  const latitudeRefusal =
    latitudeParse.kind === 'range'
      ? copy.coordinateOutOfRange(copy.coordinateLatitude(), LATITUDE_LOW, LATITUDE_HIGH)
      : latitudeParse.kind === 'invalid'
        ? copy.coordinateNotDecimal(copy.coordinateLatitude())
        : undefined;
  const longitudeRefusal =
    longitudeParse.kind === 'range'
      ? copy.coordinateOutOfRange(copy.coordinateLongitude(), LONGITUDE_LOW, LONGITUDE_HIGH)
      : longitudeParse.kind === 'invalid'
        ? copy.coordinateNotDecimal(copy.coordinateLongitude())
        : undefined;
  const change = (member: 'latitude' | 'longitude', text: string): void => {
    manualEditVersion.current += 1;
    const next = { ...shown, [member]: text };
    setDraft(next);
    // A manual edit is a new point; a captured radius describes the old one and cannot travel.
    // A request that is still outstanding stays outstanding: its button must not look ready for
    // a second request while the first is unanswered, even though its answer is now stale.
    setState((current) => (current.kind === 'requesting' ? current : IDLE));
    const latitude = parseCoordinateMember(next.latitude, LATITUDE_LOW, LATITUDE_HIGH);
    const longitude = parseCoordinateMember(next.longitude, LONGITUDE_LOW, LONGITUDE_HIGH);
    if (latitude.kind === 'value' && longitude.kind === 'value') {
      const record: WireRecord = { latitude: latitude.value, longitude: longitude.value };
      // A refused point is the field's own refusal: the region beside the control states why the
      // record kept its previous value, so the editor stays on the answer the reader typed.
      if (!sameWireValue(record, value)) setValue(record);
      return;
    }
    // The stored value was a complete point and this edit no longer states one. Keeping it would
    // export a point the control no longer shows, so a clear is the write that makes the record
    // and the screen agree; a field that never held a point has nothing to clear, so its draft
    // stays local.
    const storedComplete =
      parseCoordinateMember(published.latitude, LATITUDE_LOW, LATITUDE_HIGH).kind === 'value' &&
      parseCoordinateMember(published.longitude, LONGITUDE_LOW, LONGITUDE_HIGH).kind === 'value';
    if (storedComplete) {
      setValue(null);
    }
  };
  const blur = (): void => {
    // A draft the record holds is the answer now, so the control may follow a reset again. A draft
    // the record refused stays on screen so the reader can correct it rather than losing it.
    const complete =
      latitudeParse.kind === 'value' && longitudeParse.kind === 'value'
        ? { latitude: latitudeParse.value, longitude: longitudeParse.value }
        : undefined;
    if (complete !== undefined && sameWireValue(complete, value)) setDraft(undefined);
    onBlur();
  };
  const settle = (result: HostPositionResult, editVersion: number, attempt: number): void => {
    if (!asyncBinding.owns(attempt)) return;
    asyncBinding.finish(attempt);
    if (editVersion !== manualEditVersion.current) {
      // The reader typed the point while this request was pending. The request is over, so the
      // control stops claiming to wait, and its fix cannot replace the typed answer.
      setState(IDLE);
      return;
    }
    switch (result.outcome) {
      case 'granted': {
        const latitude = canonicalCoordinateText(result.latitude);
        const longitude = canonicalCoordinateText(result.longitude);
        if (
          latitude === undefined ||
          longitude === undefined ||
          parseCoordinateMember(latitude, LATITUDE_LOW, LATITUDE_HIGH).kind !== 'value' ||
          parseCoordinateMember(longitude, LONGITUDE_LOW, LONGITUDE_HIGH).kind !== 'value'
        ) {
          setState({ kind: 'failed', sentence: copy.positionInvalidReading() });
          return;
        }
        const accuracy =
          result.accuracy === undefined ? undefined : canonicalCoordinateText(result.accuracy);
        const accuracyText =
          accuracy !== undefined &&
          compareDecimalTexts(asDecimalString(accuracy), asDecimalString('0')) >= 0
            ? accuracy
            : undefined;
        const accepted = setValue({
          latitude,
          longitude,
          ...(accuracyText === undefined ? {} : { accuracy: accuracyText }),
        });
        if (!accepted) {
          // The field's refusal region states why the record kept its previous point; the
          // capture itself is over, so the editor returns to its idle state.
          setState(IDLE);
          return;
        }
        setDraft(undefined);
        setState({
          kind: 'granted',
          accuracy: accuracyText,
          capturedAt: result.capturedAt,
        });
        return;
      }
      case 'denied':
        setState({ kind: 'denied' });
        return;
      case 'unavailable':
        setState({ kind: 'unavailable' });
        return;
      case 'timed-out':
        setState({ kind: 'timed-out' });
        return;
    }
  };
  const failure = (error: unknown, editVersion: number, attempt: number): void => {
    if (!asyncBinding.owns(attempt)) return;
    asyncBinding.finish(attempt);
    if (editVersion !== manualEditVersion.current) {
      setState(IDLE);
      return;
    }
    setState({
      kind: 'failed',
      sentence: copy.positionFailed(),
      ...(error instanceof Error && error.message !== '' ? { detail: error.message } : {}),
    });
  };
  const capture = (): void => {
    if (capturePosition === undefined) return;
    const controller = new AbortController();
    const editVersion = manualEditVersion.current;
    const attempt = asyncBinding.begin(() => controller.abort());
    setState({ kind: 'requesting' });
    // The action is host code on the other side of a boundary: a synchronous throw and a
    // rejected promise are the same failure, and neither may escape an event handler unhandled.
    try {
      void capturePosition(fieldId, {
        label,
        ...(rowKey === undefined ? {} : { rowKey }),
        signal: controller.signal,
      }).then(
        (result) => settle(result, editVersion, attempt),
        (error: unknown) => failure(error, editVersion, attempt),
      );
    } catch (error) {
      failure(error, editVersion, attempt);
    }
  };
  const status = ((): ReactNode => {
    switch (state.kind) {
      case 'idle':
        // A page with no capture port states the manual path alone: promising "use your current
        // location" beside no button would be a sentence about an affordance that is not there.
        return (
          <p className="ax-hint">
            {capturePosition === undefined ? copy.positionManualHint() : copy.positionIdleHint()}
          </p>
        );
      case 'requesting':
        return <p className="ax-hint">{copy.positionRequesting()}</p>;
      case 'denied':
        return <p className="ax-hint">{copy.positionDenied()}</p>;
      case 'unavailable':
        return <p className="ax-hint">{copy.positionUnavailable()}</p>;
      case 'timed-out':
        return <p className="ax-hint">{copy.positionTimedOut()}</p>;
      case 'failed':
        return (
          <div className="ax-error" role="alert">
            <p>{state.sentence}</p>
            {state.detail === undefined ? null : <p className="ax-hint">{state.detail}</p>}
          </div>
        );
      case 'granted': {
        const accuracyDisplay =
          state.accuracy === undefined
            ? undefined
            : locale !== undefined && isDecimalString(state.accuracy)
              ? formatDecimal(state.accuracy, resolveLocale(locale).language)
              : state.accuracy;
        return (
          <dl className="ax-position-summary">
            {accuracyDisplay === undefined ? null : (
              <div>
                <dt>{copy.positionAccuracyLabel()}</dt>
                <dd>
                  <bdi dir="ltr">{copy.positionMetres(accuracyDisplay)}</bdi>
                </dd>
              </div>
            )}
            <div>
              <dt>{copy.positionCapturedAtLabel()}</dt>
              <dd>
                <bdi dir="ltr">{copy.positionCapturedAt(state.capturedAt)}</bdi>
              </dd>
            </div>
          </dl>
        );
      }
    }
  })();
  return (
    <fieldset
      className="ax-location"
      // The group is the element a summary link lands on; `-1` makes it focusable by script
      // without adding a tab stop. Its members follow as their own stops.
      id={controlId}
      tabIndex={-1}
      aria-invalid={invalid}
      {...(describedBy === undefined || describedBy === ''
        ? {}
        : { 'aria-describedby': describedBy })}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        blur();
      }}
    >
      <legend className="ax-label">{legend}</legend>
      {capturePosition === undefined ? null : (
        <div className="ax-location-capture">
          <button
            ref={triggerRef}
            type="button"
            className="ax-button ax-button--secondary"
            onClick={capture}
            disabled={disabled || state.kind === 'requesting'}
            aria-busy={state.kind === 'requesting' ? true : undefined}
          >
            {copy.positionCapture(label)}
          </button>
        </div>
      )}
      <div
        className="ax-position-status"
        role="status"
        aria-live="polite"
        data-position-status={state.kind}
      >
        {status}
      </div>
      <div className="ax-location-manual">
        <ManualMember
          id={`${controlId}-latitude`}
          label={copy.coordinateLatitude()}
          scope={copy.memberScope(label)}
          value={shown.latitude}
          range={copy.coordinateRange(LATITUDE_LOW, LATITUDE_HIGH)}
          hintId={`${controlId}-latitude-range`}
          required={required}
          invalid={invalid}
          describedBy={describedBy ?? ''}
          refusal={latitudeRefusal}
          disabled={disabled}
          onChange={(text) => change('latitude', text)}
        />
        <ManualMember
          id={`${controlId}-longitude`}
          label={copy.coordinateLongitude()}
          scope={copy.memberScope(label)}
          value={shown.longitude}
          range={copy.coordinateRange(LONGITUDE_LOW, LONGITUDE_HIGH)}
          hintId={`${controlId}-longitude-range`}
          required={required}
          invalid={invalid}
          describedBy={describedBy ?? ''}
          refusal={longitudeRefusal}
          disabled={disabled}
          onChange={(text) => change('longitude', text)}
        />
      </div>
    </fieldset>
  );
}
