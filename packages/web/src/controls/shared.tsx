import {
  errorKey,
  renderDisplayText,
  renderFieldText,
  translateMessage,
} from '@azx-pbc/axiom-react';
import type { FieldError, FieldProps, RenderTranslate } from '@azx-pbc/axiom-react';
import { AxiomError, WriteRefusedError } from '@azx-pbc/axiom-runtime';
import type { Control, FieldOption, WireValue } from '@azx-pbc/axiom-runtime';
import { createContext, useContext } from 'react';
import type { Context, ReactElement, ReactNode } from 'react';
import { useFormCopy, useHostCopy } from '../copy/context.js';
import type { HostCopy } from '../copy/core.js';
import { valueDirection } from '../direction.js';
import { useValueDisplay } from '../display.js';

/** The presentation hints a compiled field carries for a host component. */
export interface ControlConstraints {
  readonly minimum: number | string | undefined;
  readonly maximum: number | string | undefined;
  readonly step: number | string | undefined;
  readonly units: readonly string[] | undefined;
  readonly accept: readonly string[] | undefined;
  readonly minBytes: number | undefined;
  readonly maxBytes: number | undefined;
  readonly scale: number | undefined;
  readonly currency: string | undefined;
}

/** The controlled props every custom control slot receives. */
export interface ControlComponentProps {
  readonly controlId: string;
  readonly descriptionId: string | undefined;
  readonly errorId: string;
  /** The translated field label, matching the `<label>` or `<legend>` rendered for this binding. */
  readonly label: string;
  readonly field: FieldProps;
  readonly value: WireValue | undefined;
  readonly setValue: (value: WireValue) => void;
  /**
   * Non-throwing write path: returns the engine outcome (`committed` or `refused`) instead of
   * throwing `WriteRefusedError`, so a custom control can inspect and display expected refusals.
   */
  readonly trySetValue: NonNullable<FieldProps['trySetValue']>;
  readonly error: FieldError | undefined;
  readonly required: boolean;
  readonly disabled: boolean;
  readonly readOnly: boolean;
  readonly mayWrite: boolean;
  readonly locale: string | undefined;
  readonly options: readonly FieldOption[] | undefined;
  readonly constraints: ControlConstraints;
}

/** A host component that replaces one default control entry. */
export type ControlComponent = (props: ControlComponentProps) => ReactElement | null;

/** The slot map a host supplies to `RenderedForm` / `LayoutTree`. */
export type ControlComponents = {
  readonly [K in Control | 'signature' | 'media']?: ControlComponent | undefined;
};

/** The map in force for the tree; absent means every control uses the adapter's default. */
export const ControlComponentsContext: Context<ControlComponents | undefined> = createContext<
  ControlComponents | undefined
>(undefined);

/** How one write a control attempted ended, with the session's own reason when it refused. */
export type WriteAttempt =
  | { readonly kind: 'accepted' }
  | {
      readonly kind: 'refused';
      /** The engine's sentence: the refusal code and the repair it names, never the value. */
      readonly detail: string | undefined;
    };

/**
 * One write a control attempts, with the session's refusal kept out of the event handler.
 *
 * `field.enabled` is the binding's own answer — access permits a write and every `enabled` rule
 * passes — so a refused interaction is not offered at all. The guard is still repeated at the
 * write because access can be revoked between the render and the click, and the engine's
 * structured refusal must never escape a DOM handler: a browser reports an uncaught handler error
 * to the console and continues, leaving the control showing a value the record does not hold.
 * The attempt keeps the engine's own reason so the field that paints the refusal can state it
 * beside the host's localized sentence rather than discarding it.
 */
export function writeTo(field: FieldProps, value: WireValue): WriteAttempt {
  if (!field.enabled) return { kind: 'refused', detail: undefined };
  return absorbWrite(() => {
    field.setValue(value);
  });
}

/**
 * A write a control makes by handing the binding straight to a hook, caught before it escapes.
 *
 * `useBufferedInput` calls `field.setValue` itself, so its `setText`/`onBlur` callbacks are the
 * one write path this adapter does not route through `writeTo`. Access may still be revoked
 * between the render that offered the control and the keystroke that answers it, and the engine's
 * refusal must become a sentence beside the control rather than an uncaught handler error the
 * browser reports and then continues past. An `AxiomError` is the session's structured refusal
 * too; a programmer error is not caught here.
 */
export function absorbWrite(run: () => void): WriteAttempt {
  try {
    run();
    return { kind: 'accepted' };
  } catch (error) {
    if (error instanceof WriteRefusedError) {
      return { kind: 'refused', detail: refusalDetailOf(error.message) };
    }
    if (error instanceof AxiomError) {
      return { kind: 'refused', detail: refusalDetailOf(error.detail) };
    }
    throw error;
  }
}

/** A refusal's own sentence, or `undefined` when the error stated none. */
function refusalDetailOf(text: string): string | undefined {
  return text.trim() === '' ? undefined : text;
}

/** Reports one write attempt to the field region that paints its refusal. */
export type WriteReporter = (attempt: WriteAttempt) => void;

/**
 * The field's refusal region, supplied by the one `Control` that paints this binding.
 *
 * One region per binding is the contract: a field with several affordances (an amount and its
 * unit, a ranking and its add picker) states one refusal where the reader will look, and an
 * accepted write clears the refusal it answered. A control is only ever rendered inside
 * `Control`, so the reporter is the binding's own; the absent answer covers a direct render of a
 * control outside that wrapper, where there is no field to report to.
 */
export const WriteRefusalContext: Context<WriteReporter | undefined> = createContext<
  WriteReporter | undefined
>(undefined);

/** The reporter one control uses when its write is made inside a buffered hook. */
export function useWriteReporter(): WriteReporter {
  return useContext(WriteRefusalContext) ?? ignoreWriteAttempt;
}

/** A control painted outside `Control` has no field region to report to. */
function ignoreWriteAttempt(): void {}

/**
 * The write one control offers, reporting the session's answer to its field's refusal region.
 *
 * Every family that reports through the field region writes through this rather than through
 * `writeTo` directly, so a refusal is never silently absorbed and the engine's reason reaches the
 * reader.
 */
export function useFieldWrite(field: FieldProps): (value: WireValue) => WriteAttempt {
  const report = useWriteReporter();
  return (value: WireValue) => {
    const attempt = writeTo(field, value);
    report(attempt);
    return attempt;
  };
}

/**
 * The failures one control paints.
 *
 * The binding already answers this under the session's reveal policy: a warning, a refused entry
 * and the failures a visit or a submit has revealed are in `visibleErrors`, while an untouched
 * requirement and a rule still missing an operand are not. The adapter adds no second policy.
 */
export function visibleErrorsOf(field: FieldProps): readonly FieldError[] {
  return field.visibleErrors;
}

/**
 * The artifact states a message key for a rule, deferred check or gate and none for the rest, so
 * the four message-less kinds carry the host's own copy in the selected locale.
 */
export function errorTextOf(
  error: FieldError,
  field: FieldProps,
  translate: RenderTranslate,
  copy: HostCopy,
): string {
  const label = translateMessage(
    translate,
    field.descriptor.labelKey ?? field.fieldId,
    undefined,
    undefined,
    copy.withheldMessage,
  );
  switch (error.kind) {
    case 'validate':
    case 'deferred':
    case 'gate':
      return translateMessage(
        translate,
        error.messageKey,
        error.params,
        error.paramsWithheld,
        copy.withheldMessage,
      );
    case 'required':
      // The artifact's own sentence wins when it declared one; the host's generic sentence
      // exists for a requirement the artifact states no message for.
      return error.messageKey === undefined
        ? copy.required(label, error.rowName)
        : translateMessage(
            translate,
            error.messageKey,
            error.params,
            error.paramsWithheld,
            copy.withheldMessage,
          );
    case 'cardinality':
      // A minimum of zero cannot fail, so the catalogue states no sentence and the control
      // paints none rather than an empty paragraph.
      return copy.cardinality(label, error.bound, error.count, error.limit) ?? '';
    case 'invalid-value':
      return copy.invalidValue(label);
    case 'access':
      return copy.notEditable(label, error.access);
    case 'screen': {
      const sentence = translateMessage(
        translate,
        error.messageKey,
        error.params,
        error.paramsWithheld,
        copy.withheldMessage,
      );
      const reasons = error.reasons.map((reason) =>
        translateMessage(
          translate,
          reason.messageKey,
          reason.params,
          reason.paramsWithheld,
          copy.withheldMessage,
        ),
      );
      return reasons.length === 0 ? sentence : `${sentence} ${reasons.join('; ')}`;
    }
    case 'row-key':
      // The entry, not the record: the value on screen still belongs to the row it showed.
      return copy.rowKey(label, error.rowName);
    default:
      return assertNeverError(error);
  }
}

/** A union arm the compiler proves unreachable. */
function assertNeverError(value: never): never {
  throw new Error(`unreachable field error: ${JSON.stringify(value)}`);
}

/** The classes one affordance carries: the base control hook plus its declared kind. */
export function controlClassName(control: Control): string {
  return `ax-control ax-control--${control}`;
}

/** Props for `ControlLabel`, pairing a control's visible name with its required indicator. */
export interface ControlLabelProps {
  readonly label: ReactNode;
  readonly required: boolean;
}

/**
 * A field's visible name and required indicator, wherever the control paints it.
 *
 * A single control places it inside `<label>`, a radio or checkbox group places it inside
 * `<legend>`, and a standalone checkbox or switch places it beside the toggle. Reading
 * `useFormCopy()` keeps the visually hidden required marker localized across every site,
 * including custom controls built through `ControlComponents`.
 */
export function ControlLabel({ label, required }: ControlLabelProps): ReactElement {
  const copy = useFormCopy();
  return (
    <>
      {label}
      {required ? (
        <>
          <span className="ax-required" aria-hidden="true">
            {' '}
            *
          </span>
          <span className="ax-visually-hidden axiom-visually-hidden"> {copy.requiredMarker()}</span>
        </>
      ) : null}
    </>
  );
}

/**
 * Whether a withheld value has no control this device may use.
 *
 * A masked value has no readable text at all, and a stored `write_only` value is one the record
 * holds but will not deliver. When the access answer still permits a write, a stored `write_only`
 * binding is the reader's to replace blind, so it keeps its control; only a binding the runtime
 * reports unfillable paints the record's static answer.
 */
export function withheldIsStatic(field: FieldProps): boolean {
  return (
    field.withheldReason === 'masked' || (field.withheldReason === 'write_only' && !field.mayWrite)
  );
}

/** The failures a control announces, in the artifact's order. */
export function Errors({
  id,
  field,
  translate,
  copy,
}: {
  readonly id: string;
  readonly field: FieldProps;
  readonly translate: RenderTranslate;
  readonly copy: HostCopy;
}): ReactElement {
  const errors = visibleErrorsOf(field);
  // The region is mounted before its first message. Assistive technology does not reliably
  // announce text inserted together with a newly mounted live region, so a null body here would
  // swallow the first inline failure; an always-present polite region announces every one.
  return (
    <div id={id} aria-live="polite">
      {errors.map((error) => (
        <p
          className="ax-error"
          key={errorKey(error)}
          {...(error.kind === 'screen' ? { 'data-screen-id': error.screenId } : {})}
        >
          {errorTextOf(error, field, translate, copy)}
        </p>
      ))}
    </div>
  );
}

/**
 * A wire value read as text, for a control the host does not write from its own domain.
 *
 * A static value is still a control a reader can reach, so it carries the relations the
 * interactive branches carry: the failure it is described by when one is visible, the help text
 * otherwise, and `aria-invalid` when a rule fails. A `masked` value is the one case where the
 * visible text is a placeholder and the withholding itself is the fact to announce, so a
 * visually-hidden sentence states it inside the same output.
 */
export function ReadOnlyValue({
  field,
  id,
  control,
  extraDescribedBy,
}: {
  readonly field: FieldProps;
  readonly id: string;
  readonly control: Control;
  readonly extraDescribedBy?: string;
}): ReactElement {
  const copy = useHostCopy();
  const display = useValueDisplay();
  // The same relation `Control` computes: the hint, the visible failure and the deferral are
  // three answers to "why is this what it is", so the control is described by all of them.
  // See `Control`: the note describes a withheld value, not a control the reader has answered.
  const showDeferred = field.withheld === true;
  const deferredId = `${id}-deferred`;
  const describedBy = [
    visibleErrorsOf(field).length > 0 ? field.a11y.errorId : undefined,
    field.a11y.descriptionId,
    showDeferred ? deferredId : undefined,
    extraDescribedBy,
  ]
    .filter((entry) => entry !== undefined && entry !== '')
    .join(' ');
  const text = renderFieldText(field, display);
  // A computed value the engine cannot decide has no text. A blank cell reads as "this value
  // does not exist"; the shared dash says the same without the empty box.
  // A value this record holds and the device may not read was never entered here, so the
  // static branch paints no placeholder of its own: the sentence beside it is the answer.
  const shown = renderDisplayText(text, field.withheld);
  const showPercentageSign =
    control === 'percentage' &&
    field.withheld !== true &&
    field.maskedText === undefined &&
    field.access !== 'masked' &&
    text !== '';
  return (
    <output
      id={id}
      // A read-only value is still a value a keyboard may copy or a summary link may land on.
      // `-1` makes it focusable by script without adding a tab stop of its own.
      tabIndex={-1}
      className={controlClassName(control)}
      data-readonly={field.fieldId}
      aria-invalid={field.a11y.invalid}
      {...(describedBy === '' ? {} : { 'aria-describedby': describedBy })}
    >
      {/* A value may be a number, a date, a money amount or a Latin identifier inside an RTL
          sentence. Isolating the run keeps its own direction and stops the punctuation around
          it from being reordered. */}
      <bdi
        {...(valueDirection(field.value, field.descriptor.primitive) === undefined
          ? {}
          : { dir: 'ltr' })}
      >
        {shown}
        {/* A percentage's canonical number is a ratio of one hundred; without its sign the
            reader cannot tell it from an ordinary decimal. Never append it to an empty dash or
            a masked stand-in. */}
        {showPercentageSign ? copy.percentageSign() : null}
      </bdi>
      {field.withheld === true ? (
        <span className="ax-visually-hidden axiom-visually-hidden" data-withheld="">
          {copy.withheldValue()}
        </span>
      ) : null}
    </output>
  );
}

/** The list of attributes every entry shares, so each affordance states only what differs. */
export interface SharedProps {
  readonly className: string;
  readonly id: string;
  readonly 'aria-required': boolean;
  readonly 'aria-invalid': boolean;
  readonly 'aria-describedby': string | undefined;
  readonly 'aria-busy': boolean | undefined;
  readonly disabled: boolean;
  readonly readOnly: boolean;
  readonly onBlur: () => void;
}
