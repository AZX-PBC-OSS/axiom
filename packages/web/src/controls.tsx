import {
  errorKey,
  renderDisplayText,
  renderFieldText,
  renderValueText,
  translateMessage,
  useAsyncOptions,
  useBindingAttempt,
  useBufferedInput,
  useField,
  useFieldArray,
  useForm,
  useFormState,
  useUnaddressedRowKeys,
} from '@azx-pbc/axiom-react';
import type {
  AsyncOptionList,
  BufferedFormat,
  BufferRefusalReason,
  FieldArray,
  FieldError,
  FieldProps,
  RenderControlNode,
  RenderTranslate,
  ValueDisplay,
} from '@azx-pbc/axiom-react';
import {
  AxiomError,
  WriteRefusedError,
  canonicalizeRestricted,
  isRecord,
  mediaAcceptMatches,
  optionCodeValue,
  sameWireValue,
} from '@azx-pbc/axiom-runtime';
import type {
  Control,
  FieldOption,
  FormBlocker,
  OptionItem,
  UnavailableOption,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { ChangeEvent, Context, KeyboardEvent, ReactElement, ReactNode } from 'react';
import { formCopy, useFormCopy, useHostCopy } from './copy.js';
import type { FormCopy, HostCopy, WebBufferReason } from './copy.js';
import { valueDirection } from './direction.js';
import { unavailableOptionReason, useValueDisplay } from './display.js';
import { useHostActions, useLocale } from './host.js';
import { OptionsMore } from './options-more.js';
import { usePendingTriggerFocus } from './pending-focus.js';
import { AddressEditor } from './address.js';
import { CoordinateEditor } from './coordinate.js';
import { DatePicker } from './pickers/DatePicker.js';
import { TimeSegments } from './pickers/TimeSegments.js';
import { ScheduleField } from './schedule/SchedulePicker.js';
import { scheduleText } from './schedule/timeslot.js';
import {
  friendlyMediaType,
  humanSize,
  isAudioMedia,
  isImageMedia,
  mediaBytes,
  mediaDisplayLine,
  mediaLine,
  mediaMime,
} from './media.js';
import { isKnownMediaType } from './format/media-type.js';
import { isCanonicalMoneyText } from './format/money.js';
import { formatDecimal, groupCanonicalNumericText, isDecimalString } from './format/number.js';
import { DEFAULT_DIGIT_POLICY } from './format/digits.js';
import { resolveLocale } from './format/locale.js';
import type { Locale } from './format/locale.js';
import { isWireArray } from './wire-value.js';

/**
 * One control, painted from its declaration.
 *
 * The declared control decides which native affordance appears, and nothing here knows which
 * document it is painting. A control whose value the host cannot write from the domain it holds
 * — a media reference, a timeslot with no host loader — is shown read-only rather than as a text
 * box that would write a value the wire contract refuses. A captured signature is read-only too,
 * with the host's own sign action beside it when the page has a signer: the record it signs is the
 * one the page shows, so a branch the page excluded is not in the signing.
 *
 * An address and a coordinate are edited as their declared records rather than as text: the
 * address editor writes only a complete shape, and the coordinate editor offers the host's
 * capture beside manual decimal entries so a denied or offline reader is never left without a
 * path to answer.
 */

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

/** How one declared control is painted, with the parse contract a text entry needs. */
type ControlPlan =
  | { readonly family: 'buffered'; readonly format: BufferedFormat }
  | { readonly family: 'text' }
  | { readonly family: 'barcode' }
  | { readonly family: 'boolean' }
  | { readonly family: 'boolean-choice' }
  | { readonly family: 'choice' }
  | { readonly family: 'radio-group' }
  | { readonly family: 'combobox' }
  | { readonly family: 'rating' }
  | { readonly family: 'list' }
  | { readonly family: 'media' }
  | { readonly family: 'signature' }
  | { readonly family: 'quantity' }
  | { readonly family: 'slider' }
  | { readonly family: 'date' }
  | { readonly family: 'datetime' }
  | { readonly family: 'time' }
  | { readonly family: 'duration' }
  | { readonly family: 'address' }
  | { readonly family: 'coordinate' }
  | { readonly family: 'static' };

/**
 * The control-to-affordance table, keyed by the primitive and the hint together.
 *
 * The hint alone is not enough: the wire refuses a value of the wrong shape, and a refused write
 * is surfaced rather than silently absorbed. A plan keyed only by `control` therefore writes a
 * value the wire cannot hold for the two pairs where the hint's affordance and the primitive
 * disagree: an integer `percentage` and a boolean `select`/`radio`. Each branch below states the
 * wire type its affordance writes.
 *
 * A hint the compiler admits on a primitive it cannot write (a `checkbox` on a string) falls back
 * to the primitive's own entry rather than an affordance that would be refused. `datetime`,
 * `media_capture` and `timeslot` paint their own interactive controls: a local date and clock, the
 * host's capture port, and the host-loaded schedule respectively.
 */
function planOf(node: RenderControlNode): ControlPlan {
  const { primitive } = node.declaration;
  switch (node.control) {
    case 'percentage':
      return primitive === 'integer'
        ? { family: 'buffered', format: { kind: 'integer' } }
        : { family: 'buffered', format: { kind: 'decimal' } };
    case 'checkbox':
    case 'switch':
      // A checkbox writes a JSON boolean. A string field carrying the hint keeps a text entry.
      return primitive === 'boolean' ? { family: 'boolean' } : { family: 'text' };
    case 'select':
      return primitive === 'boolean' ? { family: 'boolean-choice' } : { family: 'choice' };
    // A radio is a radio group and a combobox is a filtering picker. Painting either as a
    // `<select>` would erase the affordance the author declared while claiming to honour it.
    case 'radio':
      return primitive === 'boolean' ? { family: 'boolean-choice' } : { family: 'radio-group' };
    case 'combobox':
      return primitive === 'boolean' ? { family: 'boolean-choice' } : { family: 'combobox' };
    // A rating is a short scale of stops, which is a radio group of stars or numbers rather
    // than a dropdown. `likert` keeps the picker: its domain is usually a long labelled scale.
    case 'rating':
      return { family: 'rating' };
    case 'likert':
      return { family: 'choice' };
    case 'text':
    case 'textarea':
    case 'email':
    case 'url':
    case 'password':
      return { family: 'text' };
    // A barcode is manual text entry plus the host's scan action. The value is the string the
    // reader types or a device decodes, and the hint already asks the platform for no autofill,
    // correction or capitalisation. A host that can scan supplies it through `scanBarcode`.
    case 'barcode':
      return { family: 'barcode' };
    case 'phone':
      // A control hint implies no validation (`MODEL-3.1.3`). A national spelling such as
      // `(415) 555-0123` writes the raw string; `is_phone` is the optional canonical check.
      return { family: 'text' };
    case 'integer':
      return { family: 'buffered', format: { kind: 'integer' } };
    case 'decimal':
      return { family: 'buffered', format: { kind: 'decimal' } };
    case 'money':
      return { family: 'buffered', format: { kind: 'money' } };
    case 'quantity':
      // A quantity is an exact amount and a unit. The numeric entry is buffered against the
      // declaration's scale and the picker supplies the value's second member, so one control
      // writes `{ value, unit }` rather than a bare number the wire would refuse.
      return { family: 'quantity' };
    case 'slider':
      return { family: 'slider' };
    case 'date':
      return { family: 'date' };
    case 'datetime':
      return { family: 'datetime' };
    case 'time':
      return { family: 'time' };
    case 'duration':
      return { family: 'duration' };
    // An address and a coordinate are structured records, not scalars: the wire refuses a
    // string where either shape is required, so a text box would silently lose the write. The
    // matrix admits exactly one hint per primitive, and the primitive is restated here because
    // a hint the compiler refuses on a string was historically painted as a static value.
    case 'address':
      return primitive === 'address' ? { family: 'address' } : { family: 'static' };
    case 'map':
      return primitive === 'coordinate' ? { family: 'coordinate' } : { family: 'static' };
    case 'media_capture':
      return { family: 'media' };
    case 'signature_capture':
      return { family: 'signature' };
    case 'multiselect':
    case 'rank':
    case 'tags':
      return { family: 'list' };
    case 'timeslot':
      return { family: 'choice' };
    default:
      return assertNeverControl(node.control);
  }
}

/** A union arm the compiler proves unreachable. */
function assertNeverControl(value: never): never {
  throw new Error(`unreachable control: ${JSON.stringify(value)}`);
}

/** How one write a control attempted ended, with the session's own reason when it refused. */
type WriteAttempt =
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
function writeTo(field: FieldProps, value: WireValue): WriteAttempt {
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
function absorbWrite(run: () => void): WriteAttempt {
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
type WriteReporter = (attempt: WriteAttempt) => void;

/**
 * The field's refusal region, supplied by the one `Control` that paints this binding.
 *
 * One region per binding is the contract: a field with several affordances (an amount and its
 * unit, a ranking and its add picker) states one refusal where the reader will look, and an
 * accepted write clears the refusal it answered. A control is only ever rendered inside
 * `Control`, so the reporter is the binding's own; the absent answer covers a direct render of a
 * control outside that wrapper, where there is no field to report to.
 */
const WriteRefusalContext: Context<WriteReporter | undefined> = createContext<
  WriteReporter | undefined
>(undefined);

/** The reporter one control uses when its write is made inside a buffered hook. */
function useWriteReporter(): WriteReporter {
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
function useFieldWrite(field: FieldProps): (value: WireValue) => WriteAttempt {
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
function visibleErrorsOf(field: FieldProps): readonly FieldError[] {
  return field.visibleErrors;
}

/**
 * The artifact states a message key for a rule, deferred check or gate and none for the rest, so
 * the four message-less kinds carry the host's own copy in the selected locale.
 */
function errorTextOf(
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
        undefined,
        undefined,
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
function controlClassName(control: Control): string {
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

interface ControlProps {
  readonly node: RenderControlNode;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}

type ControlField = FieldProps & Pick<ControlComponentProps, 'trySetValue'>;

/**
 * One control, bound to its session binding. Returns `null` when `!field.visible` (including
 * hidden bindings and absent rows).
 */
export function Control({ node, rowKey, translate }: ControlProps): ReactElement | null {
  const field = useField(node.fieldId, rowKey);
  if (!field.visible) return null;
  return (
    <ControlBinding
      // A binding's local drafts and refusal belong to its mounted control. Reusing the public
      // Control for another field or row starts a fresh subtree instead of reviving them on a
      // later visit, while renaming the row in place keeps this subtree — and the caret in it.
      key={field.renderKey}
      node={node}
      field={field}
      {...(rowKey === undefined ? {} : { rowKey })}
      translate={translate}
    />
  );
}

function ControlBinding({
  node,
  field,
  rowKey,
  translate,
}: ControlProps & { readonly field: ControlField }): ReactElement {
  const copy = useHostCopy();
  const locale = useLocale();
  const components = useContext(ControlComponentsContext);
  const Custom =
    components?.[node.control] ??
    (node.declaration.primitive === 'signature_ref'
      ? components?.signature
      : node.declaration.primitive === 'media_ref'
        ? components?.media
        : undefined);
  const canCustom =
    Custom !== undefined && field.computation.kind === 'none' && !withheldIsStatic(field);
  // The binding owns the ids: the control, its failure and its description are three elements
  // the session already names, so a row cannot collide with its sibling and this adapter invents
  // no convention of its own.
  const id = field.a11y.controlId;
  const errorId = field.a11y.errorId;
  const descriptionId = field.a11y.descriptionId;
  // A value the record withholds is one the reader did not answer, so the note describes the
  // record rather than a control the reader has changed. The binding owns the answer, so a masked,
  // redacted or stored `write_only` value states it without the host naming the field again.
  const showDeferred = field.withheld === true;
  // The deferral is text the control is described by, so a reader who lands on the empty box is
  // told the record holds a value the server chose not to send rather than that nobody answered.
  const deferredId = `${id}-deferred`;
  const hasVisibleErrors = visibleErrorsOf(field).length > 0;
  const [refusal, setRefusal] = useState<
    | {
        readonly detail: string | undefined;
        readonly writer: ControlField['setValue'];
      }
    | undefined
  >(undefined);
  // Reset retires the binding's writers. A refusal from that session must not paint over the fresh
  // record, while ordinary renders keep the same writer and leave the refusal in place.
  const shownRefusal =
    refusal !== undefined && refusal.writer === field.setValue ? refusal : undefined;
  const refusalId = `${id}-write-refusal`;
  const reportWrite: WriteReporter = (attempt) => {
    setRefusal(
      attempt.kind === 'refused' ? { detail: attempt.detail, writer: field.setValue } : undefined,
    );
  };
  // A visible failure and the hint are both reasons the control cannot be used as it stands, so
  // the control is described by the concatenation rather than by whichever one wins: swapping
  // the hint out on failure removes the help text exactly when the reader needs it.
  const describedBy = [
    hasVisibleErrors ? errorId : undefined,
    node.description === undefined ? undefined : descriptionId,
    showDeferred ? deferredId : undefined,
    shownRefusal === undefined ? undefined : refusalId,
  ]
    .filter((entry) => entry !== undefined)
    .join(' ');
  const plan = planOf(node);
  // A caption that names a group is never a `<label for>`: pointing one at the first option let
  // a click on the caption answer for the user. These families paint the caption as their own
  // `<legend>` instead, and the group is the element a summary link reaches.
  const checkboxGroup =
    plan.family === 'list' &&
    node.control !== 'rank' &&
    node.declaration.primitive === 'array' &&
    (node.declaration.options !== undefined || node.declaration.optionSource !== undefined);
  // The states belong on the field wrapper so the label, hint and failure can react to them; the
  // control itself still carries `aria-invalid`/`aria-required`, which is what assistive
  // technology reads. A value this device may not write is read-only in every branch below.
  // A masked or unfillable stored `write_only` value has no editable control at all; a redacted
  // value the access answer still permits a write, and a fillable stored `write_only` value the
  // reader may replace blind, keep an ordinary control and state the handoff beside it. The
  // wrapper's read-only marker follows the same answer.
  const settled = withheldIsStatic(field);
  const readOnlyLike = field.computation.kind !== 'none' || settled || field.readOnly;
  // A standalone boolean is one row: the mark and its label side by side. Its label is the
  // choice's own `<label>`, so no second label above it is painted unless the entry is read-only
  // or replaced by a host slot.
  const labelBeside = !readOnlyLike && plan.family === 'boolean';
  const readableMediaList =
    plan.family === 'list' &&
    node.declaration.items?.primitive === 'media_ref' &&
    field.computation.kind === 'none' &&
    !settled;
  const labelInGroup =
    readableMediaList ||
    (!readOnlyLike &&
      ((plan.family === 'radio-group' &&
        (node.declaration.options !== undefined ||
          node.declaration.optionSource?.kind === 'host')) ||
        plan.family === 'rating' ||
        plan.family === 'address' ||
        plan.family === 'coordinate' ||
        checkboxGroup ||
        choiceListSource(node, field) !== undefined ||
        node.control === 'rank' ||
        (plan.family === 'boolean-choice' && node.control === 'radio')));
  const customPaint = canCustom && Custom !== undefined;
  return (
    <div
      className="ax-field"
      data-control={node.control}
      data-binding={node.fieldId}
      {...(field.a11y.invalid || shownRefusal !== undefined ? { 'data-invalid': '' } : {})}
      {...(field.a11y.required ? { 'data-required': '' } : {})}
      {...(readOnlyLike ? { 'data-readonly': '' } : {})}
      {...(field.withheld === true ? { 'data-deferred': node.fieldId } : {})}
    >
      {(labelBeside && !customPaint) ||
      (labelInGroup && (!customPaint || (node.control === 'address' && field.mayWrite))) ? null : (
        <label className="ax-label" htmlFor={id} id={`${id}-label`}>
          <ControlLabel label={node.label} required={field.a11y.required} />
        </label>
      )}
      {customPaint && Custom !== undefined ? (
        <Custom
          controlId={id}
          descriptionId={descriptionId}
          errorId={errorId}
          label={node.label}
          field={field}
          value={field.value}
          setValue={field.setValue}
          trySetValue={field.trySetValue}
          error={visibleErrorsOf(field)[0]}
          required={field.a11y.required}
          disabled={field.disabled}
          readOnly={field.readOnly}
          mayWrite={field.mayWrite}
          locale={locale}
          options={node.declaration.options}
          constraints={{
            minimum: node.declaration.minimum,
            maximum: node.declaration.maximum,
            step: node.declaration.step,
            units: node.declaration.units,
            accept: node.declaration.accept,
            minBytes: node.declaration.minBytes,
            maxBytes: node.declaration.maxBytes,
            scale: node.declaration.scale,
            currency: node.declaration.currency,
          }}
        />
      ) : (
        <WriteRefusalContext.Provider value={reportWrite}>
          <Entry
            node={node}
            field={field}
            plan={plan}
            id={id}
            refused={shownRefusal !== undefined}
            {...(rowKey === undefined ? {} : { rowKey })}
            {...(describedBy === '' ? {} : { describedBy })}
            translate={translate}
          />
        </WriteRefusalContext.Provider>
      )}
      {node.description === undefined ? null : (
        <p className="ax-hint" id={descriptionId}>
          {node.description}
        </p>
      )}
      {showDeferred ? (
        <p className="ax-hint" id={deferredId} data-deferred-note="">
          {copy.deferredValue()}
        </p>
      ) : null}
      {shownRefusal === undefined ? null : (
        <div className="ax-error" role="alert" id={refusalId} data-write="refused">
          <p>{copy.writeRefused()}</p>
          {shownRefusal.detail === undefined ? null : (
            <p className="ax-hint" data-write-detail="">
              {shownRefusal.detail}
            </p>
          )}
        </div>
      )}
      <Errors id={errorId} field={field} translate={translate} copy={copy} />
    </div>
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
function withheldIsStatic(field: FieldProps): boolean {
  return (
    field.withheldReason === 'masked' || (field.withheldReason === 'write_only' && !field.mayWrite)
  );
}

/** The failures a control announces, in the artifact's order. */
function Errors({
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

/**
 * A wire value read as text, for a control the host does not write from its own domain.
 *
 * A static value is still a control a reader can reach, so it carries the relations the
 * interactive branches carry: the failure it is described by when one is visible, the help text
 * otherwise, and `aria-invalid` when a rule fails. A `masked` value is the one case where the
 * visible text is a placeholder and the withholding itself is the fact to announce, so a
 * visually-hidden sentence states it inside the same output.
 */
function ReadOnlyValue({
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
interface SharedProps {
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

function Entry({
  node,
  field,
  plan,
  id,
  refused,
  rowKey,
  describedBy,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly plan: ControlPlan;
  readonly id: string;
  /** The field is currently stating a refused write, so its control is invalid too. */
  readonly refused: boolean;
  readonly rowKey?: string | number;
  readonly describedBy?: string;
  readonly translate: RenderTranslate;
}): ReactElement {
  const copy = useHostCopy();
  const display = useValueDisplay();
  const locale = useLocale();
  const { nativeTimeslot } = useHostActions();
  const write = useFieldWrite(field);
  // A writer owns this value. Painting its control would offer a write the session must refuse.
  if (field.computation.kind !== 'none')
    return <ReadOnlyValue field={field} id={id} control={node.control} />;
  // A value the record withholds is delivered as `undefined` on purpose: for a masked binding the
  // host's stand-in (`field.text`) is the only text the page may show, and a stored `write_only`
  // one has no readable text at all. A masked or unfillable stored `write_only` binding paints the
  // static answer, with a note that the value is settled elsewhere. A fillable stored `write_only`
  // binding keeps its control: the reader can replace the value blind without the page ever showing
  // what it replaces.
  if (withheldIsStatic(field))
    return <ReadOnlyValue field={field} id={id} control={node.control} />;
  const shared: SharedProps = {
    className: controlClassName(node.control),
    id,
    'aria-required': field.a11y.required,
    'aria-invalid': field.a11y.invalid || refused,
    'aria-describedby': describedBy,
    'aria-busy': field.a11y.busy ? true : undefined,
    disabled: field.disabled,
    readOnly: field.readOnly,
    onBlur: field.onBlur,
  };
  // For controls that use the shared choice-list branch, an unavailable or undecided offered code
  // is painted as a list that states each answer in place. A held code the domain no longer offers
  // keeps the sentence the select and radio group state beside it, because the list is not the place
  // to describe a value that is not an entry.
  if (choiceListSource(node, field) === 'declared') {
    if (field.readOnly) return <ReadOnlyValue field={field} id={id} control={node.control} />;
    const options = node.declaration.options ?? [];
    const heldCode = unmatchedDeclaredCode(options, field.value);
    return (
      <>
        <ChoiceList
          node={node}
          field={field}
          shared={shared}
          entries={declaredChoiceEntries(node, field, translate, copy)}
          multiple={node.declaration.primitive === 'array'}
          allowClear={
            plan.family === 'choice' ||
            plan.family === 'combobox' ||
            (plan.family === 'boolean-choice' && node.control !== 'radio')
          }
        />
        {heldCode === undefined ? null : (
          <p className="ax-hint" data-held-value="">
            {heldCodeSentence(field, translate, copy)}
          </p>
        )}
      </>
    );
  }
  switch (plan.family) {
    case 'buffered':
      return (
        <BufferedEntry
          node={node}
          field={field}
          id={id}
          refused={refused}
          {...(rowKey === undefined ? {} : { rowKey })}
          {...(describedBy === undefined ? {} : { describedBy })}
          format={plan.format}
        />
      );
    case 'text':
      return <TextEntry node={node} field={field} shared={shared} />;
    case 'barcode':
      // Switching bindings retires the old entry's pending scan through its unmount guard while an
      // in-place rename stays mounted.
      return (
        <BarcodeEntry
          key={field.renderKey}
          node={node}
          field={field}
          shared={shared}
          translate={translate}
        />
      );
    case 'boolean':
      // A checkbox has no `readonly` state in HTML: a `readonly` attribute is ignored and the
      // box still toggles, which would hand the session a write it must refuse. A value the
      // access answer leaves read-only is painted as a value instead.
      if (field.readOnly) return <ReadOnlyValue field={field} id={id} control={node.control} />;
      return (
        <label className="ax-choice" htmlFor={shared.id} id={`${shared.id}-label`}>
          <input
            {...shared}
            type="checkbox"
            {...(node.control === 'switch' ? { role: 'switch' } : {})}
            checked={field.value === true}
            onChange={(event: ChangeEvent<HTMLInputElement>) => write(event.target.checked)}
          />
          <span>
            <ControlLabel label={node.label} required={field.a11y.required} />
          </span>
        </label>
      );
    case 'boolean-choice':
      if (field.readOnly) return <ReadOnlyValue field={field} id={id} control={node.control} />;
      return <BooleanChoice node={node} field={field} shared={shared} translate={translate} />;
    case 'choice': {
      // Nor does a `<select>`: an option is still selectable under a `readonly` attribute, so
      // the same refusal would be thrown out of `onChange`. Paint the read-only answer instead.
      if (field.readOnly) return <ReadOnlyValue field={field} id={id} control={node.control} />;
      // An unsourced timeslot takes the configuration refusal in either presentation.
      if (
        node.control === 'timeslot' &&
        (nativeTimeslot !== true || node.declaration.optionSource === undefined)
      ) {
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
      const options = node.declaration.options;
      if (options === undefined && node.declaration.optionSource !== undefined) {
        return (
          <AsyncChoice
            node={node}
            field={field}
            shared={shared}
            {...(rowKey === undefined ? {} : { rowKey })}
            translate={translate}
          />
        );
      }
      if (options === undefined)
        return <ReadOnlyValue field={field} id={id} control={node.control} />;
      // A measured option's record value is not its source code. Match through the runtime's
      // mapping so a selected duration paints its own entry rather than the no-choice entry.
      const selected = options.find((option) =>
        sameWireValue(optionCodeValue(node.declaration, option.code), field.value),
      );
      // A held code no option matches keeps its own disabled entry: the control must not look
      // empty while the record still holds a value, and the sentence beside it says why the
      // entry cannot be chosen again.
      const heldCode = unmatchedDeclaredCode(options, field.value);
      const heldSentence =
        heldCode === undefined ? undefined : heldCodeSentence(field, translate, copy);
      return (
        <>
          <select
            {...shared}
            value={selected === undefined ? codeText(field.value) : String(selected.code)}
            onChange={(event: ChangeEvent<HTMLSelectElement>) => {
              const value = event.target.value;
              // The placeholder is the "no choice" entry: choosing it writes `null`, exactly as
              // emptying a text input does. Reading it as an index would select the first option.
              if (value === '') {
                write(null);
                return;
              }
              const chosen = options.find((option) => String(option.code) === value);
              if (chosen !== undefined) {
                write(optionCodeValue(node.declaration, chosen.code));
              }
            }}
          >
            <option value="">{copy.selectPlaceholder()}</option>
            {heldCode === undefined ? null : (
              <option value={heldCode} disabled>
                {renderValueText(
                  field.value,
                  display,
                  field.descriptor.primitive,
                  field.descriptor.items?.primitive,
                )}
              </option>
            )}
            {options.map((option) => (
              <option key={String(option.code)} value={String(option.code)}>
                {translate(option.labelKey)}
                {option.deprecated === true ? copy.deprecatedSuffix() : null}
              </option>
            ))}
          </select>
          {heldSentence === undefined ? null : (
            <p className="ax-hint" data-held-value="">
              {heldSentence}
            </p>
          )}
          {heldCode === undefined && options.length === 0 ? (
            <p className="ax-hint" role="status" data-empty-options="">
              {copy.emptyOptions()}
            </p>
          ) : null}
        </>
      );
    }
    case 'list':
      return (
        <ListEntry
          node={node}
          field={field}
          shared={shared}
          {...(rowKey === undefined ? {} : { rowKey })}
          translate={translate}
        />
      );
    case 'radio-group':
    case 'rating': {
      if (field.readOnly) return <ReadOnlyValue field={field} id={id} control={node.control} />;
      if (node.declaration.options === undefined) {
        if (node.declaration.optionSource?.kind === 'host') {
          return (
            <AsyncChoice
              node={node}
              field={field}
              shared={shared}
              {...(rowKey === undefined ? {} : { rowKey })}
              translate={translate}
            />
          );
        }
        return <ReadOnlyValue field={field} id={id} control={node.control} />;
      }
      const options = node.declaration.options;
      const heldCode = unmatchedDeclaredCode(options, field.value);
      const heldSentence =
        heldCode === undefined ? undefined : heldCodeSentence(field, translate, copy);
      return (
        <ChoiceRadioGroup
          node={node}
          field={field}
          shared={shared}
          entries={declaredChoiceEntries(node, field, translate, copy)}
          variant={plan.family === 'rating' ? 'rating' : 'plain'}
          {...(heldSentence === undefined ? {} : { heldSentence })}
          showEmpty={heldCode === undefined}
        />
      );
    }
    case 'combobox':
      if (field.readOnly) return <ReadOnlyValue field={field} id={id} control={node.control} />;
      if (node.declaration.options === undefined) {
        if (node.declaration.optionSource?.kind === 'host') {
          return (
            <AsyncChoice
              node={node}
              field={field}
              shared={shared}
              {...(rowKey === undefined ? {} : { rowKey })}
              translate={translate}
            />
          );
        }
        return <ReadOnlyValue field={field} id={id} control={node.control} />;
      }
      return <ComboboxEntry node={node} field={field} shared={shared} translate={translate} />;
    case 'date':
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
    case 'datetime':
      return (
        <DateTimeEntry
          node={node}
          field={field}
          id={id}
          describedBy={describedBy}
          invalid={field.a11y.invalid || refused}
        />
      );
    case 'time':
      return (
        <TimeEntry
          node={node}
          field={field}
          id={id}
          describedBy={describedBy}
          invalid={field.a11y.invalid || refused}
        />
      );
    case 'duration':
      return <DurationEntry node={node} field={field} shared={shared} />;
    case 'media':
      return (
        <MediaEntry
          key={field.renderKey}
          field={field}
          id={id}
          translate={translate}
          accept={node.declaration.accept}
          minBytes={node.declaration.minBytes}
          maxBytes={node.declaration.maxBytes}
        />
      );
    case 'signature':
      return (
        <SignatureEntry
          key={field.renderKey}
          field={field}
          id={id}
          control={node.control}
          translate={translate}
        />
      );
    case 'quantity':
      return (
        <QuantityEntry
          node={node}
          field={field}
          id={id}
          refused={refused}
          {...(rowKey === undefined ? {} : { rowKey })}
          {...(describedBy === undefined ? {} : { describedBy })}
        />
      );
    case 'slider':
      return (
        <SliderEntry
          node={node}
          field={field}
          shared={shared}
          refused={refused}
          translate={translate}
        />
      );
    case 'address':
      // A read-only address is a value, not six disabled boxes: the static reading states the
      // whole address through the host's display formatter and offers no write at all.
      if (field.readOnly) return <ReadOnlyValue field={field} id={id} control={node.control} />;
      return (
        <AddressEditor
          controlId={id}
          legend={<ControlLabel label={node.label} required={field.a11y.required} />}
          label={node.label}
          value={field.value}
          setValue={(value) => write(value)}
          describedBy={describedBy}
          required={field.a11y.required}
          invalid={field.a11y.invalid || refused}
          disabled={field.disabled}
          onBlur={field.onBlur}
        />
      );
    case 'coordinate':
      if (field.readOnly) return <ReadOnlyValue field={field} id={id} control={node.control} />;
      return (
        <CoordinateEditor
          controlId={id}
          fieldId={node.fieldId}
          {...(field.rowKey === undefined ? {} : { rowKey: field.rowKey })}
          legend={<ControlLabel label={node.label} required={field.a11y.required} />}
          label={node.label}
          value={field.value}
          setValue={(value) => write(value).kind === 'accepted'}
          sessionWriter={field.setValue}
          describedBy={describedBy}
          required={field.a11y.required}
          invalid={field.a11y.invalid || refused}
          disabled={field.disabled}
          onBlur={field.onBlur}
        />
      );
    case 'static':
      return <ReadOnlyValue field={field} id={id} control={node.control} />;
    default:
      return assertNeverPlan(plan);
  }
}

/**
 * A captured signature as a person reads it.
 *
 * The wire id (`sig_1`) is an internal reference, never visible text. What matters is that the
 * record is signed, when, and how many declared fields the signature covers; a value that does
 * not carry those facts falls back to the ordinary read-only value.
 */
function SignatureValue({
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
  // A hook must run before the branches that fall back to the ordinary read-only value.
  const deferred = field.withheld === true;
  if (field.maskedText !== undefined || field.access === 'masked') {
    return (
      <ReadOnlyValue
        field={field}
        id={id}
        control={control}
        {...(extraDescribedBy === undefined ? {} : { extraDescribedBy })}
      />
    );
  }
  const value = field.computation.kind === 'value' ? field.computation.value : field.value;
  const record = isRecord(value) ? value : undefined;
  const signedAt =
    record !== undefined && typeof record['signedAt'] === 'string' ? record['signedAt'] : undefined;
  const targets =
    record !== undefined && Array.isArray(record['coveredTargets'])
      ? record['coveredTargets']
      : undefined;
  if (signedAt === undefined && targets === undefined) {
    return (
      <ReadOnlyValue
        field={field}
        id={id}
        control={control}
        {...(extraDescribedBy === undefined ? {} : { extraDescribedBy })}
      />
    );
  }
  const covered = targets?.length ?? field.descriptor.covers?.length;
  const describedBy = [
    visibleErrorsOf(field).length > 0 ? field.a11y.errorId : undefined,
    field.a11y.descriptionId,
    deferred ? `${id}-deferred` : undefined,
    extraDescribedBy,
  ]
    .filter((entry) => entry !== undefined && entry !== '')
    .join(' ');
  return (
    <output
      id={id}
      tabIndex={-1}
      className={controlClassName(control)}
      data-readonly={field.fieldId}
      aria-invalid={field.a11y.invalid}
      {...(describedBy === '' ? {} : { 'aria-describedby': describedBy })}
    >
      <bdi>{copy.signed(signedAt, covered)}</bdi>
    </output>
  );
}

/**
 * A captured signature: its value, and the host's sign action when this page has a signer.
 *
 * The binding is read like every other host-domain control: nothing here writes a signature the
 * wire contract did not produce, and the action asks the host to sign the record as it stands.
 * A page with no signer (an offline build or a host without a capture port) paints the value
 * alongside a localized notice explaining that this device cannot sign, rather than offering a
 * button that can only fail or leaving a blocked field unexplained.
 */
function SignatureEntry({
  field,
  id,
  control,
  translate,
}: {
  readonly field: FieldProps;
  readonly id: string;
  readonly control: Control;
  readonly translate: RenderTranslate;
}): ReactElement {
  const { captureSignature } = useHostActions();
  const copy = useHostCopy();
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const triggerRef = usePendingTriggerFocus(pending);
  const inFlight = useRef(false);
  const asyncBinding = useBindingAttempt(field.setValue, () => {
    inFlight.current = false;
    setPending(false);
    setFailure(undefined);
  });
  // `maySign` is the runtime's one gate for whether this binding may capture a signature: visible,
  // enabled, `read_write` access, `signature_ref` declaration, and no writer owning the value.
  if (!field.maySign) return <SignatureValue field={field} id={id} control={control} />;
  const label = translateMessage(
    translate,
    field.descriptor.labelKey ?? field.fieldId,
    undefined,
    undefined,
    copy.withheldMessage,
  );
  if (captureSignature === undefined) {
    const unavailableId = `${id}-signature-unavailable`;
    return (
      <>
        <SignatureValue field={field} id={id} control={control} extraDescribedBy={unavailableId} />
        <p className="ax-hint" id={unavailableId}>
          {copy.signatureUnavailable(label)}
        </p>
      </>
    );
  }
  const settle = (detail: string | undefined, attempt: number): void => {
    if (!asyncBinding.owns(attempt)) return;
    asyncBinding.finish(attempt);
    inFlight.current = false;
    setPending(false);
    setFailure(detail);
  };
  const fail = (error: unknown, attempt: number): void => {
    if (!asyncBinding.owns(attempt)) return;
    asyncBinding.finish(attempt);
    inFlight.current = false;
    setPending(false);
    setFailure(
      error instanceof Error && error.message !== '' ? error.message : copy.signerFailed(),
    );
  };
  const capture = (): void => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setFailure(undefined);
    const controller = new AbortController();
    const attempt = asyncBinding.begin(() => controller.abort());
    // The action is host code on the other side of a boundary: a synchronous throw and a
    // rejected promise are the same failure, and neither may escape an event handler unhandled.
    try {
      void captureSignature(field.fieldId, {
        label,
        ...(field.rowKey === undefined ? {} : { rowKey: field.rowKey }),
        signal: controller.signal,
      }).then(
        (detail) => settle(detail, attempt),
        (error: unknown) => fail(error, attempt),
      );
    } catch (error) {
      fail(error, attempt);
    }
  };
  return (
    <>
      <SignatureValue field={field} id={id} control={control} />
      <div className="ax-actions">
        <button
          ref={triggerRef}
          type="button"
          className="ax-button ax-button--secondary"
          onClick={capture}
          disabled={pending}
          aria-busy={pending ? true : undefined}
        >
          {copy.captureSignature(label)}
        </button>
      </div>
      {failure === undefined ? null : (
        <div className="ax-error" role="alert">
          <p>{copy.captureFailed()}</p>
          <p className="ax-hint">{failure}</p>
        </div>
      )}
    </>
  );
}

/**
 * A boolean painted as a choice.
 *
 * The compiler admits `select`/`radio` on a boolean and states its two codes as the strings
 * `"true"` and `"false"` — a code is the value the control writes, and a boolean's wire value is
 * a JSON boolean. This converts the selected code back to one; writing the code itself would leave
 * the record unchanged and paint the engine's refusal.
 */
function BooleanChoice({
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
function ChoiceRadioGroup({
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
 * One entry of a choice list: the value it writes, the words it shows, and its availability.
 *
 * `state` is the runtime's answer, never a second decision made here: a declared condition and a
 * host page's `available: false` both arrive in `field.unavailableOptions`, and `reason` is either
 * the sentence the declaration or the page stated or the host's own words for the case.
 */
interface ChoiceEntry {
  /** The value the record takes when the entry is pressed; `null` is the no-choice entry. */
  readonly value: WireValue;
  readonly key: string;
  /** The wire code, kept for a `data-` attribute rather than for a sentence. */
  readonly code: string;
  readonly label: string;
  readonly deprecated?: boolean;
  readonly state?: 'unavailable' | 'undetermined';
  readonly reason?: string;
}

/**
 * Why one offered code may not be chosen, in the words the page renders, `ENGINE-7.1.7`.
 *
 * A declaration that states a reason key has its words translated; a host page that states none,
 * and a code whose availability is still undecided, fall back to the host's own sentence, because
 * the artifact never declared one and the catalogue must not invent a message key.
 */
function availabilityWords(
  answer: UnavailableOption,
  fieldLabel: string,
  optionLabel: string,
  translate: RenderTranslate,
  copy: HostCopy,
): Pick<ChoiceEntry, 'state' | 'reason'> {
  if (answer.messageKey !== undefined) {
    return {
      state: answer.state,
      reason: translateMessage(
        translate,
        answer.messageKey,
        answer.params,
        answer.paramsWithheld,
        copy.withheldMessage,
      ),
    };
  }
  return {
    state: answer.state,
    reason:
      answer.state === 'unavailable'
        ? copy.unavailableOption(optionLabel)
        : copy.undeterminedOption(fieldLabel, optionLabel, answer.cause ?? 'unknown'),
  };
}

/**
 * How a control's options reach a choice list, or `undefined` when it paints its own affordance.
 *
 * The list is used exactly when the record's own answer states that an offered code may not be
 * chosen, and that answer already merges a declared condition with a host page's item, so one
 * condition decides the caption's home and the widget alike. Three shapes are left alone: a
 * `timeslot` page's value is a slot record the runtime states no code for, a `rank` orders its
 * options rather than selecting among them, and a `barcode` always keeps its manual text entry.
 */
function choiceListSource(
  node: RenderControlNode,
  field: FieldProps,
): 'declared' | 'host' | undefined {
  const { declaration } = node;
  if (field.unavailableOptions === undefined || field.unavailableOptions.length === 0)
    return undefined;
  if (node.control === 'rank' || node.control === 'timeslot' || node.control === 'barcode')
    return undefined;
  if (declaration.options !== undefined) return 'declared';
  return declaration.optionSource?.kind === 'host' ? 'host' : undefined;
}

/** The declared domain as choice entries, each carrying the record's availability answer. */
function declaredChoiceEntries(
  node: RenderControlNode,
  field: FieldProps,
  translate: RenderTranslate,
  copy: HostCopy,
): readonly ChoiceEntry[] {
  const answers = field.unavailableOptions ?? [];
  return (node.declaration.options ?? []).map((option) => {
    const label = translate(option.labelKey);
    const answer = answers.find((entry) => sameWireValue(entry.code, option.code));
    return {
      // The runtime owns the code-to-wire mapping: boolean and duration choices do not hold
      // their source code as the record's value.
      value: optionCodeValue(node.declaration, option.code),
      key: `declared:${String(option.code)}`,
      code: String(option.code),
      label,
      ...(option.deprecated === true ? { deprecated: true } : {}),
      ...(answer === undefined
        ? {}
        : availabilityWords(answer, node.label, label, translate, copy)),
    };
  });
}

/**
 * A host option's code as a DOM value and a `data-option-code` hook state it.
 *
 * A primitive code is its own text. A structured value has no such text — `String(value)` collapses
 * every record to `[object Object]` and every list to a comma-joined one — so it is stated as its
 * canonical wire text, which is also the identity the choice list compares membership by. The code
 * is only ever a hook and a form value; the entry's `value` is what a press writes.
 */
function hostChoiceCode(value: WireValue): string {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return canonicalizeRestricted(value);
}

/** A loaded page as choice entries, matched to the record's answer for the same code. */
function hostChoiceEntries(
  items: readonly OptionItem[],
  answers: readonly UnavailableOption[],
  fieldLabel: string,
  translate: RenderTranslate,
  copy: HostCopy,
  display: ValueDisplay,
  declaration: RenderControlNode['declaration'],
): readonly ChoiceEntry[] {
  const primitive =
    declaration.primitive === 'array' ? declaration.items?.primitive : declaration.primitive;
  return items.map((item, index) => {
    const label =
      item.labelKey === ''
        ? renderValueText(item.value, display, primitive)
        : translate(item.labelKey);
    const answer = answers.find((entry) => sameWireValue(entry.code, item.value));
    return {
      value: item.value,
      key: `host:${String(index)}:${canonicalizeRestricted(item.value)}`,
      code: hostChoiceCode(item.value),
      label,
      ...(item.deprecated === true ? { deprecated: true } : {}),
      ...(answer === undefined
        ? {}
        : availabilityWords(answer, fieldLabel, label, translate, copy)),
    };
  });
}

/**
 * A multiple-selection write with the held values no painted entry represents.
 *
 * A host page is a window onto its domain, not the whole record. Values outside that window were
 * not toggled, so they keep their existing order ahead of the selected entries' painted order.
 */
function withUnpaintedHeldValues(
  heldValues: readonly WireValue[],
  paintedValues: readonly WireValue[],
  selectedValues: readonly WireValue[],
): WireValue[] {
  const painted = new Set(paintedValues.map((value) => canonicalizeRestricted(value)));
  return [
    ...heldValues.filter((value) => !painted.has(canonicalizeRestricted(value))),
    ...selectedValues,
  ];
}

/**
 * The keyboard hand-off a host choice list owes the affordance that replaces it.
 *
 * A page refresh can remove the entry the reader was on, and the availability branch can give way
 * to the declared control. Both take the focused element out of the document, and a browser drops
 * focus to `<body>` rather than to what replaced it. The list cannot make that hand-off itself,
 * because the list is what is being removed, so the owner whose lifetime spans the remount
 * remembers the request and answers it after the replacement has painted.
 *
 * The request is spent once it lands, which is the same contract `OptionsStatus` and the rank
 * control keep. A request that stayed armed would reclaim focus from the page body on every later
 * render of this owner, whether a host page settled or a sibling wrote, long after the reader had
 * left of their own accord, and a move the reader did not cause is the one WCAG 3.2.1 forbids. It
 * is not spent before it lands either: the replacement can be painted in a later commit than the
 * one that dropped focus, so a render with nothing to hand on to leaves the request outstanding.
 */
function useChoiceListFocusHandoff(
  shared: SharedProps,
  pending = false,
): {
  readonly shared: SharedProps;
  readonly onListFocus: () => void;
} {
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (!restoreFocus.current || pending) return;
    const active = document.activeElement;
    const control = document.getElementById(shared.id);
    // Focus inside this binding's own affordance says the entry the reader was on is still
    // painted, so the hand-off is not due and a later render must still be able to make it.
    if (active !== null && control !== null && control.contains(active)) return;
    if (active === null || active === document.body) {
      if (control !== null) {
        restoreFocus.current = false;
        control.focus();
        if (document.activeElement !== control) restoreFocus.current = true;
      }
      return;
    }
    // The reader is on an element the page can name, so they moved on: there is nothing to hand
    // the keyboard on to and a later render must not take it back from them.
    restoreFocus.current = false;
  });
  // `ChoiceList` keeps the hand-off in an effect's dependencies, so the callback is one identity
  // for the owner's lifetime rather than a new one per render.
  const onListFocus = useCallback(() => {
    restoreFocus.current = true;
  }, []);
  return {
    shared: {
      ...shared,
      onBlur: () => {
        // A named exit is the reader's own move: there is nothing to hand the keyboard on to.
        restoreFocus.current = false;
        shared.onBlur();
      },
    },
    onListFocus,
  };
}

/**
 * A choice field whose options stay selectable when the record may not hold them.
 *
 * A native `<select>` and a native radio both express "unavailable" by removing the option from
 * the tab order or refusing the click, which is exactly what a reader needs here: the reason is
 * read at the option, and pressing an unavailable option still hands the write to the session so
 * a host can stage the alternative it suggests. So every entry is a focusable `option` carrying
 * `aria-selected` and, when the record refuses its code, `aria-disabled` and the sentence that
 * says why. Focus moves by arrow, `Home` and `End`, and one entry is the list's tab stop; `Enter`
 * and `Space` write, as a click does.
 *
 * The HTML `disabled` attribute is never set: an unavailable option is announced as such and
 * stays pressable, and a field-level refusal is announced on the list while `writeTo` keeps the
 * write from reaching the session.
 */
function ChoiceList({
  node,
  field,
  shared,
  entries,
  multiple,
  allowClear,
  onFocus,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: SharedProps;
  readonly entries: readonly ChoiceEntry[];
  readonly multiple: boolean;
  readonly allowClear: boolean;
  readonly onFocus?: () => void;
}): ReactElement {
  const copy = useHostCopy();
  const write = useFieldWrite(field);
  const labelId = `${shared.id}-label`;
  // The entry the list focuses when a reader tabs to it, and the one the arrows move from. It is
  // the record's own choice until the reader moves it, so the list opens where the answer is.
  const [movedTo, setMovedTo] = useState<number | undefined>(undefined);
  const list = useRef<HTMLUListElement | null>(null);
  const focusWithin = useRef(false);
  useEffect(() => {
    return () => {
      // A write can make the last refused code available and replace this list with the declared
      // control. If the reader was inside the list, land on that replacement rather than <body>.
      // An async host hands this to its owner, whose lifetime covers the page refresh too.
      if (onFocus === undefined && focusWithin.current) {
        document.getElementById(shared.id)?.focus();
      }
    };
  }, [onFocus, shared.id]);
  // A key no declared code can spell, because a code is any string: the no-choice entry is the
  // one entry that belongs to no domain.
  const options =
    allowClear && !multiple
      ? [{ value: null, key: 'no-choice', code: '', label: copy.selectPlaceholder() }, ...entries]
      : entries;
  // One comparison states both what the record holds and what a press toggles: a wire value is
  // identified by its canonical text, which is how the checkbox group beside this list decides
  // membership too. Two comparators would let the entry the reader sees selected and the entry a
  // press removes disagree.
  const heldValues = multiple && Array.isArray(field.value) ? field.value : [];
  const held = new Set(heldValues.map((value) => canonicalizeRestricted(value)));
  const isSelected = (entry: ChoiceEntry): boolean => {
    if (multiple) return held.has(canonicalizeRestricted(entry.value));
    if (entry.value === null) return field.value === undefined || field.value === null;
    return field.value !== undefined && sameWireValue(field.value, entry.value);
  };
  const chosen = options.findIndex((entry) => isSelected(entry));
  const active =
    options.length === 0 ? -1 : Math.min(movedTo ?? Math.max(chosen, 0), options.length - 1);
  const focusAt = (index: number): void => {
    setMovedTo(index);
    const painted = list.current?.querySelectorAll<HTMLElement>('[role="option"]');
    painted?.[index]?.focus();
  };
  const activate = (entry: ChoiceEntry): void => {
    if (!multiple) {
      write(entry.value);
      return;
    }
    // A multiple selection writes the entries in the order they are painted, never in the order
    // the reader happened to press them, so two records holding one set hold one array. A host
    // page is only a window onto its domain: values held outside that window are not entries the
    // reader toggled and stay in the record in their existing order.
    const next = new Set(held);
    const token = canonicalizeRestricted(entry.value);
    if (next.has(token)) next.delete(token);
    else next.add(token);
    write(
      withUnpaintedHeldValues(
        heldValues,
        options.map((option) => option.value),
        options
          .filter((option) => next.has(canonicalizeRestricted(option.value)))
          .map((option) => option.value),
      ),
    );
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>, index: number): void => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        focusAt(Math.min(index + 1, options.length - 1));
        return;
      case 'ArrowUp':
        event.preventDefault();
        focusAt(Math.max(index - 1, 0));
        return;
      case 'Home':
        event.preventDefault();
        focusAt(0);
        return;
      case 'End':
        event.preventDefault();
        focusAt(options.length - 1);
        return;
      // Enter and Space are the two ways a keyboard presses a button, and an option is one: the
      // write is the same one a pointer makes, so the session decides what happens to it.
      case 'Enter':
      case ' ': {
        event.preventDefault();
        const entry = options[index];
        if (entry !== undefined) activate(entry);
        return;
      }
      default:
        return;
    }
  };
  return (
    <fieldset
      className="ax-choice-list"
      {...(shared.disabled ? { 'aria-disabled': true } : {})}
      onFocus={() => {
        focusWithin.current = true;
        onFocus?.();
      }}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        focusWithin.current = false;
        shared.onBlur();
      }}
    >
      <legend className="ax-label" id={labelId}>
        <ControlLabel label={node.label} required={field.a11y.required} />
      </legend>
      <ul
        ref={list}
        // The list is the control a summary link and this binding's `id` name, and it is
        // focusable by script so a link lands on it without adding a tab stop of its own.
        id={shared.id}
        tabIndex={-1}
        role="listbox"
        aria-labelledby={labelId}
        aria-describedby={shared['aria-describedby']}
        aria-invalid={shared['aria-invalid']}
        aria-required={shared['aria-required']}
        aria-busy={shared['aria-busy']}
        {...(multiple ? { 'aria-multiselectable': true } : {})}
      >
        {options.map((entry, index) => {
          const entryId = `${shared.id}-option-${String(index)}`;
          const reasonId = `${entryId}-reason`;
          return (
            <li
              key={entry.key}
              id={entryId}
              className="ax-option"
              role="option"
              // The name is the entry's own visible text: the label, and the reason when the
              // record refuses the code. `label-content-name-mismatch` (WCAG 2.5.3) requires the
              // name to contain what is painted, because a voice user reads the reason on screen
              // and addresses the option by it.
              aria-labelledby={
                entry.reason === undefined ? `${entryId}-label` : `${entryId}-label ${reasonId}`
              }
              aria-selected={isSelected(entry)}
              {...(entry.state === 'unavailable' ? { 'aria-disabled': 'true' as const } : {})}
              {...(entry.state === undefined ? {} : { 'data-option-state': entry.state })}
              data-option-code={entry.code}
              tabIndex={index === active ? 0 : -1}
              onClick={() => activate(entry)}
              onKeyDown={(event) => onKeyDown(event, index)}
            >
              <span className="ax-option-label" id={`${entryId}-label`}>
                {entry.label}
                {entry.deprecated === true ? copy.deprecatedSuffix() : null}
              </span>{' '}
              {/* The space is the word boundary the accessible-name comparison reads: without it
                  the label and the reason are one token, and a reader addressing the entry by the
                  reason is not. It sits between two grid items, so it paints nothing. */}
              {entry.reason === undefined ? null : (
                <span className="ax-option-reason" id={reasonId} data-option-reason="">
                  {entry.reason}
                </span>
              )}
            </li>
          );
        })}
      </ul>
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
function ComboboxEntry({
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

/** The object URL a media reference can be previewed from, when the host answers one. */
function mediaSrcOf(
  mediaSrc: ((reference: Readonly<Record<string, WireValue>>) => string | undefined) | undefined,
  value: WireValue,
): string | undefined {
  if (mediaSrc === undefined || !isRecord(value)) return undefined;
  return mediaSrc(value);
}

/**
 * Whether the media list may still be written when an asynchronous capture settles.
 *
 * The props from the render that opened the picker can be stale by then, so this reads committed
 * state through the session rather than the list the closure holds. `undefined` refuses the
 * append when the binding is gone or its latest state is withheld: appending to a list this device
 * may not read would commit a value the reader is then told the server never sent. The append
 * itself is the store's own structural operation, so the list it extends is committed state, not
 * the copy in this answer.
 */
function latestMediaItems(
  form: ReturnType<typeof useForm>,
  field: FieldProps,
): readonly WireValue[] | undefined {
  try {
    const state = form.getField(field.fieldId, field.rowKey);
    if (state.value.kind === 'withheld') return undefined;
    if (state.value.kind === 'value' && isWireArray(state.value.value)) {
      return state.value.value;
    }
    return [];
  } catch {
    return undefined;
  }
}

/**
 * One row per reference, keyed by the key the list allocated for it.
 *
 * A media list's rows are the session's own identities (`useFieldArray`) wherever the container
 * has them: two entries may hold the same reference, and only the identity says which of them the
 * reader removed. A key derived from the value cannot, even with an occurrence count: removing the
 * first of two identical rows leaves the second carrying what was the first's key, so React keeps
 * the player of the row that is gone and unmounts the one still on screen; playback stops and the
 * metadata is fetched again for a file the reader did not touch.
 *
 * A list the engine addresses no rows for (a `media_ref[]` inside a repeating record row) takes
 * its keys from `useUnaddressedRowKeys` instead, which is where that list's keys are kept across
 * the removals this control performs. The value-derived key below fills in a key `keys` does not
 * carry, which is the answer such a list has always had when nothing planned its current shape.
 */
function mediaRows(
  values: readonly WireValue[],
  keys: readonly string[],
): readonly { readonly key: string; readonly value: WireValue }[] {
  const occurrences = new Map<string, number>();
  const rows: { key: string; value: WireValue }[] = [];
  for (const [index, value] of values.entries()) {
    const canonical = canonicalizeRestricted(value);
    const occurrence = occurrences.get(canonical) ?? 0;
    occurrences.set(canonical, occurrence + 1);
    // A stated key is the identity alone: a value-derived suffix would move with the occurrence
    // count and hand the surviving row the removed row's key. The suffix is only the gap filler.
    rows.push({ key: keys[index] ?? `${canonical}#${String(occurrence)}`, value });
  }
  return rows;
}

/**
 * The detail a structural refusal carries, in the host's own words when the engine gave any.
 *
 * A failed append or removal is painted, never thrown out of a click handler and never swallowed:
 * the reader pressed a button and nothing changed, so the list has to say why.
 */
function mediaRefusalDetail(error: unknown, copy: HostCopy): string {
  return error instanceof Error ? error.message : copy.rowRefused();
}

/**
 * A media reference's preview: the host's object URL for an image, an inline player for audio, or a
 * neutral glyph and the media type. A missing preview is a capability answer, never a broken image
 * frame. `name` is the localized field or item name, so several players in a list stay distinct.
 *
 * A player the browser cannot decode is the fourth case. A missing codec fires `error` on an
 * `<audio>` and leaves a control that does nothing when pressed, with no way to reach the bytes, so
 * the failed source is remembered and replaced by the neutral glyph and a link to the same URL. The
 * failed source is the state rather than a boolean: a new `src` is a different recording, and
 * comparing it on render clears the fallback without an effect that would paint one stale frame.
 */
function MediaPreview({
  value,
  src,
  name,
}: {
  readonly value: WireValue;
  readonly src: string | undefined;
  readonly name: string;
}): ReactElement {
  const copy = useHostCopy();
  const locale = useLocale();
  const [failedSrc, setFailedSrc] = useState<string | undefined>(undefined);
  const mime = mediaMime(value);
  if (src !== undefined && isImageMedia(value)) {
    return <img className="ax-media-thumb" src={src} alt="" loading="lazy" />;
  }
  if (src !== undefined && isAudioMedia(value)) {
    // The visible label is the host's own name for the type. The closed table decides whether the
    // default catalogue's phrase can stand as a label at all: its unknown-type phrase is refusal
    // copy, so a type the table does not carry falls back to the file line unless the host has
    // answered for that type itself. Asking the table rather than comparing the host's two answers
    // keeps a host that labels every type the same way from losing its label on a known type.
    const typeName = copy.mediaTypeName(mime);
    const description =
      isKnownMediaType(mime) || typeName !== copy.mediaTypeName('application/x-unknown')
        ? typeName
        : mediaLine(value, locale);
    if (failedSrc === src) {
      return (
        <span className="ax-media-thumb ax-media-thumb--glyph" data-media-glyph="">
          <span className="ax-media-glyph" aria-hidden="true">
            ▧
          </span>
          <a className="ax-media-type ax-media-link" href={src} rel="noreferrer" target="_blank">
            {description === '' ? name : description}
          </a>
        </span>
      );
    }
    return (
      <audio
        className="ax-media-audio"
        src={src}
        controls
        preload="metadata"
        aria-label={description === '' ? name : `${name}: ${description}`}
        onError={() => setFailedSrc(src)}
      />
    );
  }
  const typeLabel = friendlyMediaType(mime);
  return (
    <span className="ax-media-thumb ax-media-thumb--glyph" data-media-glyph="">
      <span className="ax-media-glyph" aria-hidden="true">
        ▧
      </span>
      {typeLabel === '' ? null : <span className="ax-media-type">{typeLabel}</span>}
    </span>
  );
}

/** The media blockers a summary is painting for one file of one field. */
function mediaBlockersOf(
  blockers: readonly FormBlocker[],
  fieldId: string,
  index: number | undefined,
  rowKey: string | number | undefined,
): readonly Extract<FormBlocker, { readonly kind: 'media' }>[] {
  return blockers.flatMap((blocker) =>
    blocker.kind === 'media' &&
    blocker.fieldId === fieldId &&
    blocker.index === index &&
    blocker.rowKey === rowKey
      ? [blocker]
      : [],
  );
}

/** The host's sentence for a media constraint, under the file it is about. */
function MediaConstraintErrors({
  blockers,
  fieldId,
  label,
}: {
  readonly blockers: readonly Extract<FormBlocker, { readonly kind: 'media' }>[];
  readonly fieldId: string;
  readonly label: string;
}): ReactElement | null {
  const copy = useHostCopy();
  if (blockers.length === 0) return null;
  return (
    <>
      {blockers.map((blocker) => (
        <p
          className="ax-error"
          role="alert"
          key={`${fieldId}:${blocker.member}:${String(blocker.value)}`}
        >
          {copy.mediaConstraint(label, blocker.member, blocker.limit, blocker.value)}
        </p>
      ))}
    </>
  );
}

/** How one capture failed, kept structural so the sentence is chosen here, not by the host. */
type MediaFailure =
  | { readonly kind: 'too-large'; readonly bytes: number; readonly limit: number }
  | { readonly kind: 'server'; readonly limit: number | undefined }
  | {
      readonly kind: 'constraint';
      readonly member: 'accept' | 'minBytes';
      readonly limit: readonly string[] | number;
      readonly value: string | number;
    }
  | { readonly kind: 'remove'; readonly detail: string }
  | { readonly kind: 'write' }
  | { readonly kind: 'detail'; readonly detail: string };

/** The catalogue sentence one capture failure states, and the host detail kept apart from it. */
interface MediaFailureText {
  readonly sentence: string;
  readonly detail?: string;
}

/** The host sentence one capture failure states, with both sizes in the host's own units. */
function mediaFailureText(
  failure: MediaFailure,
  label: string,
  copy: HostCopy,
  locale: string | undefined,
): MediaFailureText {
  switch (failure.kind) {
    case 'too-large':
      return {
        sentence: copy.mediaTooLarge(
          humanSize(failure.bytes, locale),
          humanSize(failure.limit, locale),
        ),
      };
    case 'server':
      return { sentence: copy.mediaServerRefused() };
    case 'constraint':
      return {
        sentence: copy.mediaConstraint(label, failure.member, failure.limit, failure.value),
      };
    case 'remove':
      return { sentence: copy.rowRemoveFailed(), detail: failure.detail };
    case 'write':
      return { sentence: copy.writeRefused() };
    case 'detail':
      return { sentence: copy.mediaFailed(), detail: failure.detail };
  }
}

/** The declaration facts a capture reference is checked against, before it is written. */
interface MediaBounds {
  readonly accept: readonly string[] | undefined;
  readonly minBytes: number | undefined;
  readonly maxBytes: number | undefined;
}

/**
 * Why a captured reference is outside its declaration, in the declaration's own terms.
 *
 * The adapter never uploads, but a host can return a reference it already stored. `maxBytes`
 * has its own catalogue sentence; a `minBytes` or `accept` violation is stated as the detail the
 * host sentence wraps, because those two need the file's own type and size to be actionable.
 */
function mediaOutsideDeclared(reference: WireValue, bounds: MediaBounds): MediaFailure | undefined {
  const bytes = mediaBytes(reference);
  if (bytes !== undefined && bounds.maxBytes !== undefined && bytes > bounds.maxBytes) {
    return { kind: 'too-large', bytes, limit: bounds.maxBytes };
  }
  if (bytes !== undefined && bounds.minBytes !== undefined && bytes < bounds.minBytes) {
    return { kind: 'constraint', member: 'minBytes', limit: bounds.minBytes, value: bytes };
  }
  const mime = mediaMime(reference);
  if (
    mime !== '' &&
    bounds.accept !== undefined &&
    bounds.accept.length > 0 &&
    !mediaAcceptMatches(bounds.accept, mime)
  ) {
    return { kind: 'constraint', member: 'accept', limit: bounds.accept, value: mime };
  }
  return undefined;
}

/**
 * The failure a rejected capture action states.
 *
 * A host that already knows why (the file's type or size) throws `CaptureRefusedError`, whose
 * message is a clause the catalogue sentence wraps; any other rejection is the store's, and its
 * status code is never repeated. A synchronous throw and a rejected promise are the same case.
 */
function mediaCaptureFailure(error: unknown, bounds: MediaBounds): MediaFailure {
  if (error instanceof Error && error.name === 'AxiomCaptureRefused' && error.message !== '') {
    return { kind: 'detail', detail: error.message };
  }
  return { kind: 'server', limit: bounds.maxBytes };
}

/**
 * One `media_ref`: the reference the host already resolved, and the host's capture action.
 *
 * The adapter never uploads. `captureMedia` is host code that opens a picker and returns the
 * closed `media_ref` it chose (id, digest, media type, size); this control writes that answer.
 * A media blocker carries no artifact message, so its host sentence is painted here, under the
 * file it names, when the blocker has no array index.
 */
function MediaEntry({
  field,
  id,
  translate,
  accept,
  minBytes,
  maxBytes,
}: {
  readonly field: FieldProps;
  readonly id: string;
  readonly translate: RenderTranslate;
  readonly accept: readonly string[] | undefined;
  readonly minBytes: number | undefined;
  readonly maxBytes: number | undefined;
}): ReactElement {
  const { captureMedia, mediaSrc } = useHostActions();
  const copy = useHostCopy();
  const locale = useLocale();
  const summary = useFormState();
  const [failure, setFailure] = useState<MediaFailure | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const triggerRef = usePendingTriggerFocus(pending);
  const inFlight = useRef(false);
  const asyncBinding = useBindingAttempt(field.setValue, () => {
    inFlight.current = false;
    setPending(false);
    setFailure(undefined);
  });
  const value = field.value;
  const label = translate(field.descriptor.labelKey ?? field.fieldId);
  const hasValue = value !== undefined && value !== null;
  // A capture is a write, so the trigger is offered exactly where a write would be accepted.
  // `mayWrite` is that one answer: it admits an empty `write_only` scalar, which an equality
  // against `read_write` hid.
  const canCapture = captureMedia !== undefined && field.mayWrite;
  const src = value === undefined || value === null ? undefined : mediaSrcOf(mediaSrc, value);
  const blockers = mediaBlockersOf(summary.visibleBlockers, field.fieldId, undefined, field.rowKey);
  const bounds: MediaBounds = { accept, minBytes, maxBytes };
  const capture = (): void => {
    if (captureMedia === undefined || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setFailure(undefined);
    const controller = new AbortController();
    const attempt = asyncBinding.begin(() => controller.abort());
    try {
      void captureMedia(field.fieldId, {
        label,
        ...(accept === undefined ? {} : { accept }),
        ...(minBytes === undefined ? {} : { minBytes }),
        ...(maxBytes === undefined ? {} : { maxBytes }),
        ...(field.rowKey === undefined ? {} : { rowKey: field.rowKey }),
        signal: controller.signal,
      }).then(
        (reference) => {
          // A picker can outlive the control or record that opened it. Its answer belongs to
          // neither a later binding nor a reset session.
          if (!asyncBinding.owns(attempt)) return;
          asyncBinding.finish(attempt);
          inFlight.current = false;
          setPending(false);
          if (reference === undefined) return;
          const refused = mediaOutsideDeclared(reference, bounds);
          if (refused !== undefined) {
            setFailure(refused);
            return;
          }
          setFailure(writeTo(field, reference).kind === 'accepted' ? undefined : { kind: 'write' });
        },
        (error: unknown) => {
          if (!asyncBinding.owns(attempt)) return;
          asyncBinding.finish(attempt);
          inFlight.current = false;
          setPending(false);
          setFailure(mediaCaptureFailure(error, bounds));
        },
      );
    } catch (error) {
      if (!asyncBinding.owns(attempt)) return;
      asyncBinding.finish(attempt);
      inFlight.current = false;
      setPending(false);
      setFailure(mediaCaptureFailure(error, bounds));
    }
  };
  const refusalId = `${id}-media-refusal`;
  // An id may be stated only when its element is rendered: the persistent error region is named
  // only when failures are visible, the description only when declared, the deferral note only
  // when withheld, and the capture refusal only after a rejected capture.
  const describedBy = [
    visibleErrorsOf(field).length > 0 ? field.a11y.errorId : undefined,
    field.a11y.descriptionId,
    field.withheld === true ? `${id}-deferred` : undefined,
    failure === undefined ? undefined : refusalId,
  ]
    .filter((entry) => entry !== undefined && entry !== '')
    .join(' ');
  const describedAttr = describedBy === '' ? undefined : describedBy;
  const invalid = field.a11y.invalid || failure !== undefined;
  const failureText =
    failure === undefined ? undefined : mediaFailureText(failure, label, copy, locale);
  return (
    <>
      {hasValue ? (
        <output
          id={id}
          // A summary's media-constraint link lands here; programmatic focus must follow it.
          tabIndex={-1}
          className={`${controlClassName('media_capture')} ax-media`}
          data-readonly={field.fieldId}
          aria-invalid={invalid}
          aria-describedby={describedAttr}
        >
          <MediaPreview value={value} src={src} name={label} />
          <span className="ax-media-body">
            <span className="ax-media-line ax-row-key" title={mediaLine(value, locale)}>
              {mediaDisplayLine(value, 28, locale)}
            </span>
            {canCapture ? (
              <span className="ax-actions">
                <button
                  ref={triggerRef}
                  type="button"
                  className="ax-button ax-button--secondary"
                  aria-describedby={describedAttr}
                  onClick={capture}
                  disabled={pending}
                  aria-busy={pending ? true : undefined}
                >
                  {copy.attachMedia()}
                </button>
                <button
                  type="button"
                  className="ax-button ax-button--danger"
                  onClick={() =>
                    setFailure(
                      writeTo(field, null).kind === 'accepted' ? undefined : { kind: 'write' },
                    )
                  }
                >
                  {copy.removeMedia(label)}
                </button>
              </span>
            ) : null}
          </span>
        </output>
      ) : (
        // The empty value is still the binding's element: the field's label points at this id, so
        // an empty media field that can be filled must paint the output too, or its label names
        // nothing. `data-readonly` marks a static display, so a field this renderer offers to fill
        // does not claim it.
        <output
          id={id}
          tabIndex={-1}
          className={controlClassName('media_capture')}
          {...(canCapture ? {} : { 'data-readonly': field.fieldId })}
          aria-invalid={invalid}
          aria-describedby={describedAttr}
        >
          {renderDisplayText('', field.withheld)}
        </output>
      )}
      {!hasValue && canCapture ? (
        <div className="ax-actions">
          <button
            ref={triggerRef}
            type="button"
            className="ax-button ax-button--secondary"
            aria-describedby={describedAttr}
            onClick={capture}
            disabled={pending}
            aria-busy={pending ? true : undefined}
          >
            {copy.attachMedia()}
          </button>
        </div>
      ) : null}
      <MediaConstraintErrors blockers={blockers} fieldId={field.fieldId} label={label} />
      {failureText === undefined ? null : (
        <>
          <p className="ax-error" role="alert" id={refusalId} data-media-failure={failure?.kind}>
            {failureText.sentence}
          </p>
          {failureText.detail === undefined ? null : (
            <p className="ax-hint">{failureText.detail}</p>
          )}
        </>
      )}
    </>
  );
}

/**
 * A `media_ref[]` value: the captured references, and the host's capture action per file.
 *
 * `minItems` is the count contract, so adding the first reference is what clears a `belowMin`
 * blocker and removing the last restores it. Nothing is uploaded; the host owns storage. A media
 * blocker with an `index` is painted under that entry, where the file it names is visible.
 */
interface MediaListEntryProps {
  readonly field: FieldProps;
  readonly id: string;
  readonly translate: RenderTranslate;
  readonly accept: readonly string[] | undefined;
  readonly minBytes: number | undefined;
  readonly maxBytes: number | undefined;
}

function MediaListEntry(props: MediaListEntryProps): ReactElement {
  // `useFieldArray` addresses a top-level container only. A media list inside a repeating record
  // already has its row binding and must keep the row-keyed value write instead of asking for a
  // second, row-less binding that the engine refuses.
  if (props.field.rowKey !== undefined) return <MediaListEntryCore {...props} />;
  return <AddressedMediaListEntry {...props} />;
}

function AddressedMediaListEntry(props: MediaListEntryProps): ReactElement {
  const array = useFieldArray(props.field.fieldId);
  return <MediaListEntryCore {...props} array={array} />;
}

function MediaListEntryCore({
  field,
  id,
  translate,
  accept,
  minBytes,
  maxBytes,
  array,
}: MediaListEntryProps & { readonly array?: FieldArray }): ReactElement {
  const { captureMedia, mediaSrc } = useHostActions();
  const copy = useHostCopy();
  const locale = useLocale();
  const form = useForm();
  const summary = useFormState();
  const [failure, setFailure] = useState<MediaFailure | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const triggerRef = usePendingTriggerFocus(pending);
  const inFlight = useRef(false);
  const asyncBinding = useBindingAttempt(field.setValue, () => {
    inFlight.current = false;
    setPending(false);
    setFailure(undefined);
  });
  // A picker outlives the render that opened it. An outer natural-key rename keeps this control
  // and its writer mounted but moves the row address a call-time read must name.
  const latestField = useRef(field);
  useLayoutEffect(() => {
    latestField.current = field;
  });
  const values: readonly WireValue[] = Array.isArray(field.value) ? field.value : [];
  // The rows are the session's identities where the container has them, so a removal keeps every
  // surviving row's player. A row-bound or otherwise unaddressed list has no identity to read, so
  // it keeps the keys it allocated for the list it committed (`useUnaddressedRowKeys`).
  const arrayRows = array?.rows ?? [];
  const unaddressed = useUnaddressedRowKeys(values);
  const keys =
    arrayRows.length === values.length ? arrayRows.map((row) => row.renderKey) : unaddressed.keys;
  const rows = mediaRows(values, keys);
  const label = translate(field.descriptor.labelKey ?? field.fieldId);
  // An append needs a list the reader can see. A redacted list is not one: appending would replace
  // the server's items with `[reference]`. A withheld list is not one either, and `withheld` is the
  // whole answer: it is false for a `write_only` list the record holds nothing in, which is the
  // blind list a reader can still fill — the session's own append delivers it — and true for one
  // that already holds rows, which this control may neither inspect nor append to on the reader's
  // behalf. `mayWrite` carries the rest.
  const canCapture = captureMedia !== undefined && field.mayWrite && field.withheld !== true;
  const bounds: MediaBounds = { accept, minBytes, maxBytes };
  // A settled capture appends to the list the session holds now: the append is the store's own
  // structural operation, so a write that landed while the picker was open survives it, and the
  // rows already on screen keep their identities instead of being re-minted under new keys.
  const appendCaptured = (reference: WireValue): void => {
    const current = latestMediaItems(form, latestField.current);
    if (current === undefined) return;
    try {
      if (array === undefined) {
        // The appended row needs a key, and the rows on screen keep theirs only if the list about to
        // be committed is the one they were keyed for.
        if (sameWireValue(current, values)) unaddressed.expectAppend(reference);
        if (writeTo(field, [...current, reference]).kind === 'refused')
          setFailure({ kind: 'write' });
      } else {
        array.append(reference);
      }
    } catch (error) {
      setFailure(
        error instanceof WriteRefusedError
          ? { kind: 'write' }
          : { kind: 'detail', detail: mediaRefusalDetail(error, copy) },
      );
    }
  };
  // Removal is the same story: an identity-addressed remove keeps the other rows' players, while
  // rewriting the whole list re-reconciles a manifest whose length just changed. A list this
  // binding addresses no rows for falls back to the container write it has always used.
  const removeAt = (index: number, canonical: string): void => {
    setFailure(undefined);
    const identity = arrayRows[index];
    if (array === undefined || identity === undefined) {
      // The write is the session's own list, not this render's, for the same reason the append
      // reads it: a write that landed while the row was on screen survives this removal. Its keys
      // are planned against this render's list, so a list that already moved is committed without
      // a plan and re-derives its keys rather than naming a row that is not the one removed.
      const current = latestMediaItems(form, latestField.current);
      if (current === undefined) return;
      // A concurrent insertion or removal can move the value this button named away from its
      // rendered position. Remove that value, not whichever attachment now holds the position.
      const atExactIndex = current[index];
      const removeAt =
        atExactIndex !== undefined && canonicalizeRestricted(atExactIndex) === canonical
          ? index
          : current.findIndex((entry) => canonicalizeRestricted(entry) === canonical);
      if (removeAt === -1) return;
      if (sameWireValue(current, values)) unaddressed.expectRemoval(removeAt);
      if (
        writeTo(
          field,
          current.filter((_, at) => at !== removeAt),
        ).kind === 'refused'
      ) {
        setFailure({ kind: 'write' });
      }
      return;
    }
    try {
      array.remove(identity.rowKey);
    } catch (error) {
      setFailure(
        error instanceof WriteRefusedError
          ? { kind: 'write' }
          : { kind: 'remove', detail: mediaRefusalDetail(error, copy) },
      );
    }
  };
  const capture = (): void => {
    if (captureMedia === undefined || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setFailure(undefined);
    const controller = new AbortController();
    const attempt = asyncBinding.begin(() => controller.abort());
    try {
      void captureMedia(field.fieldId, {
        label,
        ...(accept === undefined ? {} : { accept }),
        ...(minBytes === undefined ? {} : { minBytes }),
        ...(maxBytes === undefined ? {} : { maxBytes }),
        ...(field.rowKey === undefined ? {} : { rowKey: field.rowKey }),
        signal: controller.signal,
      }).then(
        (reference) => {
          if (!asyncBinding.owns(attempt)) return;
          asyncBinding.finish(attempt);
          inFlight.current = false;
          setPending(false);
          if (reference === undefined) return;
          const refused = mediaOutsideDeclared(reference, bounds);
          if (refused !== undefined) {
            setFailure(refused);
            return;
          }
          appendCaptured(reference);
        },
        (error: unknown) => {
          if (!asyncBinding.owns(attempt)) return;
          asyncBinding.finish(attempt);
          inFlight.current = false;
          setPending(false);
          setFailure(mediaCaptureFailure(error, bounds));
        },
      );
    } catch (error) {
      if (!asyncBinding.owns(attempt)) return;
      asyncBinding.finish(attempt);
      inFlight.current = false;
      setPending(false);
      setFailure(mediaCaptureFailure(error, bounds));
    }
  };
  // An id may be stated only when its element is rendered: the persistent error region is named
  // only when the failure is painted, the description only when declared, and the deferral note
  // only when withheld. An unconditional relation to either conditional node would promise
  // nothing: axe reports it as incomplete and a screen reader reads no description, or whatever
  // later takes the id.
  const describedBy = [
    field.showError ? field.a11y.errorId : undefined,
    field.a11y.descriptionId,
    field.withheld === true ? `${id}-deferred` : undefined,
  ]
    .filter((entry) => entry !== undefined && entry !== '')
    .join(' ');
  const failureText =
    failure === undefined ? undefined : mediaFailureText(failure, label, copy, locale);
  // Capture and removal already follow `canCapture`. Disabling the fieldset itself would also
  // disable every audio player in it, even though playing a stored attachment writes nothing.
  return (
    <fieldset
      className="ax-checklist"
      id={id}
      tabIndex={-1}
      aria-invalid={field.a11y.invalid || failure !== undefined}
      {...(describedBy === '' ? {} : { 'aria-describedby': describedBy })}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        field.onBlur();
      }}
    >
      <legend className="ax-label">{label}</legend>
      {/* A withheld list is not empty: the record holds items this device may not read, so the
          deferral note is the answer and the empty-list hint would contradict it. */}
      {field.withheld !== true && rows.length === 0 ? (
        <p className="ax-hint">{copy.rowsEmpty()}</p>
      ) : null}
      {rows.length === 0 ? null : (
        <ul id={`${id}-list`} className="ax-rows ax-media-list">
          {rows.map(({ value, key }, index) => {
            const name = `${label} ${String(index + 1)}`;
            const blockers = mediaBlockersOf(
              summary.visibleBlockers,
              field.fieldId,
              index,
              field.rowKey,
            );
            let removed = false;
            return (
              <li key={key} className="ax-row ax-media-item">
                <MediaPreview value={value} src={mediaSrcOf(mediaSrc, value)} name={name} />
                <span className="ax-media-body">
                  <span className="ax-media-line ax-row-key" title={mediaLine(value, locale)}>
                    {mediaDisplayLine(value, 28, locale)}
                  </span>
                  {canCapture ? (
                    <span className="ax-actions">
                      <button
                        type="button"
                        className="ax-button ax-button--danger"
                        onClick={() => {
                          // Two events from one stale press must not remove the next attachment
                          // after the first write moves this row's position.
                          if (removed) return;
                          removed = true;
                          removeAt(index, canonicalizeRestricted(value));
                        }}
                      >
                        {copy.removeMedia(name)}
                      </button>
                    </span>
                  ) : null}
                </span>
                <MediaConstraintErrors blockers={blockers} fieldId={field.fieldId} label={label} />
              </li>
            );
          })}
        </ul>
      )}
      {canCapture ? (
        <div className="ax-actions">
          <button
            ref={triggerRef}
            type="button"
            className="ax-button ax-button--secondary"
            onClick={capture}
            disabled={pending}
            aria-busy={pending ? true : undefined}
          >
            {copy.attachMedia()}
          </button>
        </div>
      ) : null}
      {failureText === undefined ? null : (
        <>
          <p className="ax-error" role="alert" data-media-failure={failure?.kind}>
            {failureText.sentence}
          </p>
          {failureText.detail === undefined ? null : (
            <p className="ax-hint">{failureText.detail}</p>
          )}
        </>
      )}
    </fieldset>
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
/**
 * Deduplicates paginated host items by canonical wire value, keeping each value's first position
 * while taking the latest page's item so updated labels or availability replace stale entries.
 */
function deduplicateOptionItems(items: readonly OptionItem[]): readonly OptionItem[] {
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

function AsyncChoice({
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
  // Keep a committed choice visible while the domain may still hold it on a page not yet loaded
  // (or while pages are still loading / failed), and keep any value this basis already offered in
  // `pages.offered` even if the current page window omits it. Once the full domain has resolved
  // without offering the value, it is withdrawn rather than painted as a bookable choice.
  const keepUnloadedHeld =
    heldValue !== undefined &&
    !heldInItems &&
    heldOffered === undefined &&
    pages.readable &&
    (!pages.resolved || pages.error !== undefined || pages.hasMore);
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
        <OptionsStatus pages={pages} copy={copy} controlId={shared.id} />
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
        footer={<OptionsStatus pages={pages} copy={copy} controlId={shared.id} />}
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
      <OptionsStatus pages={pages} copy={copy} controlId={shared.id} />
    </>
  );
}

/** A union arm the compiler proves unreachable. */
function assertNeverPlan(value: never): never {
  throw new Error(`unreachable control plan: ${JSON.stringify(value)}`);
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
        emptySentence={
          query === undefined || query.trim() === '' ? copy.emptyOptions() : copy.noMatches()
        }
        onLeave={leave}
      />
    </>
  );
}

function codeText(value: FieldProps['value']): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

/**
 * A scalar code the record holds that no declared option matches, or `undefined`.
 *
 * Only a complete declared domain can answer this: a paginated host page may hold the value on
 * a later page, so async domains never report a held code as missing.
 */
function unmatchedDeclaredCode(
  options: readonly FieldOption[],
  value: FieldProps['value'],
): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const offered = options.some((option) => sameWireValue(option.code, value));
  return offered ? undefined : codeText(value);
}

/**
 * The sentence a held code is announced with.
 *
 * The field's own invalid-value words win when the engine states them; otherwise the host's
 * generic sentence says the domain no longer offers the value. An unavailable option is a
 * blocker the summary names, while a code no option matches is invalid, so the invalid words
 * are the reuse here.
 */
function heldCodeSentence(field: FieldProps, translate: RenderTranslate, copy: HostCopy): string {
  const label = translate(field.descriptor.labelKey ?? field.fieldId);
  const invalid = visibleErrorsOf(field).find((error) => error.kind === 'invalid-value');
  if (invalid !== undefined) return errorTextOf(invalid, field, translate, copy);
  return copy.invalidValue(label);
}

function TextEntry({
  node,
  field,
  shared,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: SharedProps;
}): ReactElement {
  // A refused write leaves the value as it was; the field's refusal region says so beside the
  // control, so the page that snaps back never reads as a dead input.
  const write = useFieldWrite(field);
  const text = typeof field.value === 'string' ? field.value : '';
  if (node.control === 'textarea') {
    return (
      <textarea
        {...shared}
        placeholder={node.placeholder}
        value={text}
        onChange={(event: ChangeEvent<HTMLTextAreaElement>) =>
          write(event.target.value === '' ? null : event.target.value)
        }
      />
    );
  }
  return (
    <input
      {...shared}
      // A string field carrying the `checkbox`/`switch` hint is painted as text (a boolean is
      // the only wire value a checkbox can write), so the hint's own `type="checkbox"` would
      // turn the entry into a control that never carries the text the user types.
      type={node.control === 'checkbox' || node.control === 'switch' ? 'text' : node.hints.web.type}
      inputMode={node.hints.web.inputMode}
      autoComplete={node.hints.web.autoComplete}
      // A password entry is never autocorrected or autocapitalised: the platform's suggestion
      // bubble would show fragments of a secret beside the field it belongs to.
      autoCorrect={node.hints.web.autoCorrect}
      autoCapitalize={node.hints.web.autoCapitalize}
      placeholder={node.placeholder}
      value={text}
      onChange={(event: ChangeEvent<HTMLInputElement>) =>
        write(event.target.value === '' ? null : event.target.value)
      }
    />
  );
}

/** A scan the host could not complete, with its own reason when it stated one. */
type BarcodeFailure = { readonly kind: 'scan'; readonly detail?: string };

/**
 * A barcode entry: the manual code, plus the host's scan action when the host has one.
 *
 * The text entry is the control, not a fallback: a host with no scanner, a denied camera or a
 * damaged label still leaves the reader a way to answer, and a host that supplies no
 * `scanBarcode` gets exactly that entry with no button to press. A host that can scan returns
 * the decoded string, and the adapter writes it through the same path a keystroke uses.
 *
 * The scan is host code on the other side of a boundary, so a synchronous throw and a rejected
 * promise are the same failure, and neither may escape an event handler unhandled. The guards
 * are refs rather than state because none may wait for a render: a second trigger that arrives
 * while one scan is in flight is ignored, a settlement after unmount touches neither state nor
 * record, and a settlement after a newer manual edit cannot replace that answer or its recovery.
 */
function BarcodeEntry({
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
  const { scanBarcode } = useHostActions();
  const copy = useHostCopy();
  const write = useFieldWrite(field);
  const [failure, setFailure] = useState<BarcodeFailure | undefined>(undefined);
  const [scanning, setScanning] = useState(false);
  const triggerRef = usePendingTriggerFocus(scanning);
  const inFlight = useRef(false);
  const manualEditVersion = useRef(0);
  const asyncBinding = useBindingAttempt(field.setValue, () => {
    inFlight.current = false;
    manualEditVersion.current += 1;
    setScanning(false);
    setFailure(undefined);
  });
  const label = translate(field.descriptor.labelKey ?? field.fieldId);
  // A scan is a write, so it is offered exactly where a write would be accepted: `mayWrite`,
  // which admits an empty `write_only` value that an equality against `read_write` hid.
  const canScan = scanBarcode !== undefined && field.mayWrite;
  const failureId = `${shared.id}-barcode-failure`;
  const described = [shared['aria-describedby'], failure === undefined ? undefined : failureId]
    .filter((entry) => entry !== undefined && entry !== '')
    .join(' ');
  // A scan that failed leaves the control showing a value the record does not hold, so the
  // failure is stated here; a refused write is the field's own refusal and is reported to the
  // region `Control` paints. An accepted write, by scan or by hand, clears the scan failure.
  const commit = (value: WireValue): void => {
    setFailure(undefined);
    write(value);
  };
  const settle = (scanned: unknown, editVersion: number, attempt: number): void => {
    if (!asyncBinding.owns(attempt)) return;
    asyncBinding.finish(attempt);
    // The host is a runtime boundary too: JavaScript can answer outside the Promise's type. Only
    // a string is a decoded code; in particular, null must not become the authored empty value.
    if (scanned !== undefined && typeof scanned !== 'string') {
      fail(scanned, editVersion, attempt);
      return;
    }
    inFlight.current = false;
    setScanning(false);
    // The reader's newer manual answer owns the field. The old scan still clears its pending
    // state, but neither its value nor its failure may replace what the reader has since typed.
    if (editVersion !== manualEditVersion.current) return;
    // A cancel keeps the code the reader already has; only a decode replaces it.
    if (scanned === undefined || scanned === '') return;
    commit(scanned);
  };
  const fail = (error: unknown, editVersion: number, attempt: number): void => {
    if (!asyncBinding.owns(attempt)) return;
    asyncBinding.finish(attempt);
    inFlight.current = false;
    setScanning(false);
    if (editVersion !== manualEditVersion.current) return;
    setFailure({
      kind: 'scan',
      ...(error instanceof Error && error.message !== '' ? { detail: error.message } : {}),
    });
  };
  const scan = (): void => {
    if (scanBarcode === undefined || inFlight.current) return;
    inFlight.current = true;
    setScanning(true);
    const controller = new AbortController();
    const editVersion = manualEditVersion.current;
    const attempt = asyncBinding.begin(() => controller.abort());
    try {
      void scanBarcode(field.fieldId, {
        label,
        ...(field.rowKey === undefined ? {} : { rowKey: field.rowKey }),
        signal: controller.signal,
      }).then(
        (scanned) => settle(scanned, editVersion, attempt),
        (error: unknown) => fail(error, editVersion, attempt),
      );
    } catch (error) {
      fail(error, editVersion, attempt);
    }
  };
  const entry = (
    <input
      {...shared}
      {...(described === '' ? {} : { 'aria-describedby': described })}
      aria-invalid={shared['aria-invalid'] || failure !== undefined}
      type={node.hints.web.type}
      inputMode={node.hints.web.inputMode}
      autoComplete={node.hints.web.autoComplete}
      autoCorrect={node.hints.web.autoCorrect}
      autoCapitalize={node.hints.web.autoCapitalize}
      // A decoded code is an exact string: a suggestion bubble over it would rewrite it.
      spellCheck={false}
      placeholder={node.placeholder}
      value={typeof field.value === 'string' ? field.value : ''}
      onChange={(event: ChangeEvent<HTMLInputElement>) => {
        manualEditVersion.current += 1;
        commit(event.target.value === '' ? null : event.target.value);
      }}
    />
  );
  return (
    <>
      {canScan ? (
        <div className="ax-barcode">
          {entry}
          <button
            ref={triggerRef}
            type="button"
            className="ax-button ax-button--secondary"
            onClick={scan}
            disabled={scanning}
            aria-busy={scanning ? true : undefined}
          >
            {copy.scanBarcode(label)}
          </button>
        </div>
      ) : (
        entry
      )}
      {canScan ? (
        // The region stays mounted so the pending sentence is announced: a status node that
        // arrives together with its text is silent in some readers.
        <p className="ax-hint" role="status" data-barcode-status="">
          {scanning ? copy.barcodeScanning() : ''}
        </p>
      ) : null}
      {failure === undefined ? null : (
        <div className="ax-error" role="alert" id={failureId}>
          <p>{copy.barcodeFailed()}</p>
          {failure.detail === undefined ? null : <p className="ax-hint">{failure.detail}</p>}
        </div>
      )}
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
function ListEntry({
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

/**
 * The page states a host-loaded domain reports, painted under the control that offers it.
 *
 * Loading, a domain that resolved to nothing, a page the loader refused and a domain that holds
 * further pages are different answers, so each has its own line or action. An unresolved page and
 * one whose dependency is withheld state neither loading nor an empty domain, and a page that
 * states another page is not yet an empty domain.
 *
 * `controlId` is the id of whichever affordance this domain is painted through: a press that
 * finishes the domain removes the action it was pressed on, and the reader's keyboard has to land
 * on the control rather than on the document.
 */
function OptionsStatus({
  pages,
  copy,
  controlId,
  includeEmpty = true,
  emptySentence,
  onLeave,
}: {
  readonly pages: AsyncOptionList;
  readonly copy: HostCopy;
  readonly controlId: string;
  /** A checkbox group paints its own empty sentence; every other control delegates it here. */
  readonly includeEmpty?: boolean;
  /** What an empty domain says: a search that matched nothing states its own sentence. */
  readonly emptySentence?: string;
  /** Moves focus from the paging action, naming where it went. */
  readonly onLeave?: (destination: EventTarget | null) => void;
}): ReactElement {
  return (
    <>
      <p className="ax-hint" role="status" data-options-status="">
        {pages.readable && pages.loading ? copy.loadingOptions() : ''}
      </p>
      {includeEmpty &&
      pages.readable &&
      pages.resolved &&
      pages.error === undefined &&
      pages.items.length === 0 &&
      !pages.hasMore ? (
        <p className="ax-hint" role="status" data-empty-options="">
          {emptySentence ?? copy.emptyOptions()}
        </p>
      ) : null}
      {!pages.readable || pages.error === undefined ? null : (
        <div className="ax-error" role="alert" data-options="failed">
          <p>{copy.optionsFailed()}</p>
          <p className="ax-hint" data-options-detail="">
            {pages.error.message}
          </p>
        </div>
      )}
      <OptionsMore
        pages={pages}
        controlId={controlId}
        label={copy.loadMoreOptions()}
        {...(onLeave === undefined ? {} : { onLeave })}
      />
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

/** A ranking whose domain is another field's value, or a host source: loaded pages of items. */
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
function SliderEntry({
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
      readonly reason: BufferRefusalReason | WebBufferReason;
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
function DurationEntry({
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

/** A time of day on its own, written as `HH:MM` or `HH:MM:SS`. */
function TimeEntry({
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
function DateTimeEntry({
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

/** A text entry whose raw keystrokes are not the value, `[MODEL-7.1.1]`. */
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
function percentageReasonOf(reason: BufferRefusalReason): BufferRefusalReason | WebBufferReason {
  if (reason === 'buffer.integer.digits') return 'buffer.percentage.digits';
  if (reason === 'buffer.integer.no_point') return 'buffer.percentage.no_point';
  if (reason === 'buffer.integer.not_safe') return 'buffer.percentage.not_safe';
  return reason;
}

/** An over-scale refusal restated for a quantity, whose parser key names the money family. */
function quantityReasonOf(reason: BufferRefusalReason): BufferRefusalReason | WebBufferReason {
  if (reason === 'buffer.money.scale_exceeded') return 'buffer.quantity.scale_exceeded';
  return reason;
}

function BufferedEntry({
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
function QuantityEntry({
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
