import { assertNever, sameWireValue } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  EngineFieldState,
  FieldMessage,
  FieldRef,
  EvaluatedSuggestion,
  ScreenReason,
  SuggestedOperation,
  UnavailableOption,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { fieldDescriptionId, fieldDomId, fieldErrorId } from '../field-props.js';
import type { FieldA11y, FieldProps } from '../field-props.js';
import type { FieldError } from '../field-error.js';
import { getInputHints } from '../hints.js';
import type { InputHints } from '../hints.js';
import { renderFieldText } from '../render/value-text.js';
import type { ValueDisplay } from '../render/value-text.js';
import { bindingErrors } from './errors.js';
import type { MissingMessageArgumentHandler } from './messages.js';
import type { BindingVisibility, ShowErrorsPolicy } from './visibility.js';
import { showsErrorOf, visibleErrorsOf } from './visibility.js';
import type { BindingView } from './binding-view.js';

export type { BindingView } from './binding-view.js';

/**
 * The static placeholder text a host shows in place of a `masked` value.
 *
 * A string applies one placeholder to every masked field; a record keys per `fieldId` using own
 * properties only; a callback resolves per `fieldId` and returns `undefined` for `''`. Never
 * derived from the stored value or its length.
 */
export type MaskedDisplay =
  | string
  | Readonly<Record<string, string>>
  | ((fieldId: string) => string | undefined);

/** The display-only inputs a provider supplies; none of them reaches an evaluation. */
export interface DisplayOptions {
  /** When a decided failure is painted; the one policy that governs every binding. */
  readonly reveal: ShowErrorsPolicy;
  readonly maskedDisplay: MaskedDisplay | undefined;
  /**
   * The host's display formatter for a value a control shows but does not edit.
   *
   * It answers the text a boolean, a list, a money amount or any other value reads as in the
   * host's locale. The library ships no words of its own: without this port a boolean and a list
   * render as empty text rather than as the English `true`/`false` or a comma-joined list.
   */
  readonly valueDisplay: ValueDisplay | undefined;
  /**
   * The host's fallback for a declared message whose placeholder had no argument supplied, shared
   * across `useFormatMessage`, `useMessage`, `hostMessageFormatter`, and layout slice text.
   */
  readonly onMissingArgument: MissingMessageArgumentHandler | undefined;
  /**
   * The prefix every element id this session emits begins with.
   *
   * It is what keeps two providers over one artifact from emitting the same `id`, `htmlFor` and
   * `aria-describedby` values: `bindingKey` is identical in both, so the session has to state
   * its own identity. `FormProvider` settles it once per mount — the host's `idPrefix` when it
   * names one, `useId()` otherwise — and the store carries it on every display it derives, so
   * the id of a binding never depends on which pass or which hook read it.
   */
  readonly idPrefix: string;
}

/**
 * Whether two display rule sets state the same rules, so a render reuses the session it holds.
 *
 * A host may rebuild `DisplayOptions` on every render while stating the same rules: the policies,
 * the value formatter and the missing-argument handler are compared by identity because a host
 * that wants the session reused keeps those stable, `maskedDisplay` is compared by value because
 * the common case is an inline record of placeholders, and the prefix is compared because a
 * display naming a different one belongs to another form rather than to an unchanged one.
 */
export function sameDisplay(left: DisplayOptions, right: DisplayOptions): boolean {
  if (left.idPrefix !== right.idPrefix) return false;
  if (left.reveal !== right.reveal) return false;
  if (left.valueDisplay !== right.valueDisplay) return false;
  if (left.onMissingArgument !== right.onMissingArgument) return false;
  return sameMaskedDisplay(left.maskedDisplay, right.maskedDisplay);
}

/**
 * Whether two masked-display rules hide the same fields with the same text.
 *
 * A string applies to every masked field, so identity is the whole answer; a record is compared by
 * own members, because two hosts that both spell `{ f_ssn: '***' }` inline state one rule.
 */
function sameMaskedDisplay(
  left: MaskedDisplay | undefined,
  right: MaskedDisplay | undefined,
): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined) return false;
  if (typeof left === 'string' || typeof right === 'string') return false;
  if (typeof left === 'function' || typeof right === 'function') return false;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && left[key] === right[key])
  );
}

/** Resolves the host's masked display text for one field without consulting the prototype chain. */
function resolveMaskedText(maskedDisplay: MaskedDisplay | undefined, fieldId: string): string {
  if (maskedDisplay === undefined) return '';
  if (typeof maskedDisplay === 'string') return maskedDisplay;
  if (typeof maskedDisplay === 'function') return maskedDisplay(fieldId) ?? '';
  return Object.hasOwn(maskedDisplay, fieldId) ? (maskedDisplay[fieldId] ?? '') : '';
}

/** The stable callbacks one binding's control is handed. */
export interface BindingWriters {
  readonly setValue: (value: WireValue) => void;
  readonly setNull: () => void;
  readonly removeValue: () => void;
  readonly onBlur: () => void;
}

/** Everything one binding's props are derived from. */
export interface DeriveContext {
  readonly state: EngineFieldState;
  readonly descriptor: CompiledField;
  readonly bindingKey: string;
  /** The mounted lifetime of this control, which a row's identity survives a key edit with. */
  readonly renderKey: string;
  readonly view: BindingView;
  readonly display: DisplayOptions;
  readonly visibility: BindingVisibility;
  readonly writers: BindingWriters;
  readonly signature: string;
}

/**
 * Maps one engine binding state to the props a control renders.
 *
 * The engine owns visibility, access, delivery, the computed value and the messages; this adds
 * only what a session and a host own — the value's move from its baseline, the touch flag, the
 * display rule and the input hints — so there is no second classifier and no second access
 * resolver here.
 */
export function deriveFieldProps(context: DeriveContext): FieldProps {
  const { state, view, display, visibility, writers } = context;
  const value = state.value.kind === 'value' ? state.value.value : undefined;
  const engineErrors = bindingErrors(state);
  // A refused entry is not a fact about the record, so it is appended to the derived list
  // rather than cached with the engine state: the record the binding shows is still valid.
  const errors =
    view.refusal === undefined
      ? engineErrors
      : {
          errors: Object.freeze([...engineErrors.errors, view.refusal]),
          readOnlyDiagnostics: engineErrors.readOnlyDiagnostics,
          invalid: engineErrors.invalid,
        };
  const readOnly = state.access === 'read_only';
  // `read_only` is announced with `readOnly`, not `disabled`: a disabled input leaves the tab
  // order and cannot be copied, which is not what a value the user is meant to read should do.
  // `enabled` still states "may accept a user write"; `disabled` states the element attribute.
  const disabled = !state.enabled && !readOnly;
  const invalid = errors.invalid;
  const visibleErrors = visibleErrorsOf(state, view, display.reveal, visibility);
  const showError = showsErrorOf(visibleErrors);
  // Masked is the one access state with no value to bind at all, so the binding states the text
  // to render in its place: an input (or a buffer) would show an empty control, and every
  // keystroke would be refused.
  const maskedText =
    state.access === 'masked' ? resolveMaskedText(display.maskedDisplay, state.fieldId) : undefined;
  return {
    fieldId: state.fieldId,
    ...(state.rowKey === undefined ? {} : { rowKey: state.rowKey }),
    bindingKey: context.bindingKey,
    renderKey: context.renderKey,
    descriptor: context.descriptor,
    value,
    text: renderFieldText(
      { value, maskedText, computation: state.computation, descriptor: context.descriptor },
      display.valueDisplay,
    ),
    initialValue: view.initialValue,
    access: state.access,
    visible: state.visible,
    enabled: state.enabled,
    // The runtime answers fillability once: the write predicate plus the facts the engine
    // refuses before it and visibility. A control gating an affordance on this cannot offer a
    // write the session would refuse.
    mayWrite: state.fillable,
    maySign:
      context.descriptor.primitive === 'signature_ref' &&
      state.visible &&
      state.enabled &&
      state.access === 'read_write' &&
      !state.systemComputed,
    disabled,
    readOnly,
    required: state.required,
    ...(state.cardinality === undefined || state.cardinality.kind === 'undetermined'
      ? {}
      : {
          rowCount: state.cardinality.count,
          ...(state.cardinality.kind === 'belowMin'
            ? {
                countViolation: {
                  kind: 'belowMin' as const,
                  count: state.cardinality.count,
                  limit: state.cardinality.minItems,
                },
              }
            : state.cardinality.kind === 'aboveMax'
              ? {
                  countViolation: {
                    kind: 'aboveMax' as const,
                    count: state.cardinality.count,
                    limit: state.cardinality.maxItems,
                  },
                }
              : {}),
        }),
    computation: state.computation,
    ...(state.unavailableOptions === undefined
      ? {}
      : { unavailableOptions: state.unavailableOptions }),
    messages: state.messages,
    errors: errors.errors,
    visibleErrors,
    readOnlyDiagnostics: errors.readOnlyDiagnostics,
    invalid,
    showError,
    touched: view.touched,
    dirty: dirtyOf(state, view),
    maskedText,
    withheld: state.value.kind === 'withheld',
    ...(state.value.kind === 'withheld' ? { withheldReason: state.value.reason } : {}),
    a11y: a11yOf(
      // A requirement the reader cannot act on is not marked: a value the record withholds is
      // the tier that holds it to settle. A session-written `write_only` value is settled too;
      // only the genuinely empty arm asks this reader for an answer.
      state.required &&
        state.value.kind !== 'withheld' &&
        !(
          state.access === 'write_only' &&
          state.value.kind === 'value' &&
          state.value.value !== null
        ),
      showError,
      disabled,
      readOnly,
      display.idPrefix,
      context.bindingKey,
      state.descriptionKey !== undefined,
      busyOf(state, view.submitting),
    ),
    hints: hintsOf(state),
    signature: context.signature,
    setValue: writers.setValue,
    onChange: writers.setValue,
    setNull: writers.setNull,
    removeValue: writers.removeValue,
    onBlur: writers.onBlur,
  };
}

/**
 * Whether a binding's value moved from the session's baseline, with `empty()` semantics.
 *
 * The comparison is against the value the *record* held, which no access answer can change: a
 * value that becomes readable was always there, so widening a mask over an untouched record is
 * not an edit. A value a writer owns is derived from the record rather than entered in it, so it
 * is never an edit either. A value this device may not read is one it cannot compare — and one
 * the submission projection would not carry — so it is reported as unmoved rather than guessed at.
 */
export function dirtyOf(state: EngineFieldState, view: BindingView): boolean {
  if (state.systemComputed) return false;
  switch (state.value.kind) {
    case 'value':
      return !sameHeld(state.value.value, view.initialHeld);
    case 'absent':
      return !isEmptyHeld(view.initialHeld);
    case 'withheld':
      return false;
  }
}

/** `empty()` treats the authored `null` and an absent value as one empty state. */
function isEmptyHeld(value: WireValue | undefined): boolean {
  return value === undefined || value === null;
}

/** Whether two held values state the same fact; `empty()` semantics, then wire equality. */
function sameHeld(left: WireValue | undefined, right: WireValue | undefined): boolean {
  if (isEmptyHeld(left) || isEmptyHeld(right)) return isEmptyHeld(left) && isEmptyHeld(right);
  return sameWireValue(left, right);
}

/** The hint table is the only control-to-hint authority; this only remembers the answer. */
function hintsOf(state: EngineFieldState): InputHints {
  return getInputHints(state.control);
}

/** Whether two derivations say the same thing, so a re-derivation keeps the props identity. */
export function sameFieldProps(left: FieldProps, right: FieldProps): boolean {
  return (
    left.fieldId === right.fieldId &&
    left.rowKey === right.rowKey &&
    left.bindingKey === right.bindingKey &&
    left.renderKey === right.renderKey &&
    left.descriptor === right.descriptor &&
    sameWireValue(left.value, right.value) &&
    left.text === right.text &&
    sameWireValue(left.initialValue, right.initialValue) &&
    left.access === right.access &&
    left.visible === right.visible &&
    left.enabled === right.enabled &&
    left.mayWrite === right.mayWrite &&
    left.maySign === right.maySign &&
    left.disabled === right.disabled &&
    left.readOnly === right.readOnly &&
    left.required === right.required &&
    sameUnavailableOptions(left.unavailableOptions, right.unavailableOptions) &&
    sameComputation(left.computation, right.computation) &&
    sameMessages(left.messages, right.messages) &&
    sameFieldErrors(left.errors, right.errors) &&
    sameFieldErrors(left.visibleErrors, right.visibleErrors) &&
    sameFieldErrors(left.readOnlyDiagnostics, right.readOnlyDiagnostics) &&
    left.invalid === right.invalid &&
    left.showError === right.showError &&
    left.touched === right.touched &&
    left.dirty === right.dirty &&
    left.maskedText === right.maskedText &&
    left.withheld === right.withheld &&
    left.withheldReason === right.withheldReason &&
    sameA11y(left.a11y, right.a11y) &&
    left.hints === right.hints &&
    left.setValue === right.setValue &&
    left.onChange === right.onChange &&
    left.setNull === right.setNull &&
    left.removeValue === right.removeValue &&
    left.onBlur === right.onBlur
  );
}

/**
 * Whether two availability answers state the same refusal.
 *
 * The list is the binding's only sign that an option the domain offers may not be chosen, so a
 * column that changed while every other published fact stayed put still has to replace the props
 * object: reusing the previous one would keep a control painting the option as offered.
 */
function sameUnavailableOptions(
  left: readonly UnavailableOption[] | undefined,
  right: readonly UnavailableOption[] | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return (
    left.length === right.length &&
    left.every((option, index) => {
      const other = right[index];
      return (
        other !== undefined &&
        option.code === other.code &&
        option.state === other.state &&
        option.messageKey === other.messageKey &&
        option.cause === other.cause &&
        option.paramsWithheld === other.paramsWithheld &&
        sameWireParams(option.params, other.params)
      );
    })
  );
}

/** Whether two computed values state the same fact; the engine's own union, exhaustively. */
function sameComputation(
  left: FieldProps['computation'],
  right: FieldProps['computation'],
): boolean {
  switch (left.kind) {
    case 'none':
      return right.kind === 'none';
    case 'withheld':
      return right.kind === 'withheld' && left.overridden === right.overridden;
    case 'value':
      return (
        right.kind === 'value' &&
        left.overridden === right.overridden &&
        sameWireValue(left.value, right.value)
      );
    case 'undetermined':
      return (
        right.kind === 'undetermined' &&
        left.status === right.status &&
        left.overridden === right.overridden
      );
    default:
      return assertNever(left);
  }
}

/**
 * One frozen object per combination of the four attributes a control sets.
 *
 * The ids and the busy flag are per binding and are added beside the cached combination rather
 * than inside it: six identities multiplied by every row would be a cache with the record's
 * cardinality. `sameA11y` compares the whole shape by value, so a fresh wrapper does not replace
 * a binding's props on every pass — the identity the sibling-render test pins is the props
 * object, and this keeps it decided by the facts rather than by allocation.
 */
const A11Y: readonly A11yBase[] = Array.from({ length: 16 }, (_, bits) =>
  Object.freeze({
    required: (bits & 1) !== 0,
    invalid: (bits & 2) !== 0,
    disabled: (bits & 4) !== 0,
    readOnly: (bits & 8) !== 0,
  }),
);

function a11yOf(
  required: boolean,
  invalid: boolean,
  disabled: boolean,
  readOnly: boolean,
  idPrefix: string,
  bindingKey: string,
  hasDescription: boolean,
  busy: boolean,
): FieldA11y {
  const index = (required ? 1 : 0) | (invalid ? 2 : 0) | (disabled ? 4 : 0) | (readOnly ? 8 : 0);
  // The index is a bitmask over four booleans, so every value is one of the sixteen entries.
  const base = A11Y[index];
  if (base === undefined) throw new Error('unreachable a11y combination');
  return {
    required: base.required,
    invalid: base.invalid,
    disabled: base.disabled,
    readOnly: base.readOnly,
    controlId: fieldDomId(idPrefix, bindingKey),
    errorId: fieldErrorId(idPrefix, bindingKey),
    // A binding that declares no description renders no element, so naming an id for one would
    // make every `aria-describedby` that used it a dangling IDREF.
    ...(hasDescription ? { descriptionId: fieldDescriptionId(idPrefix, bindingKey) } : {}),
    busy,
  };
}

/** The four cached attributes; the ids and the busy flag come from the binding. */
type A11yBase = Omit<FieldA11y, 'controlId' | 'errorId' | 'descriptionId' | 'busy'>;

/** Whether two a11y answers state the same relations, so the cached props keep their identity. */
function sameA11y(left: FieldA11y, right: FieldA11y): boolean {
  return (
    left.controlId === right.controlId &&
    left.errorId === right.errorId &&
    left.descriptionId === right.descriptionId &&
    left.busy === right.busy &&
    left.required === right.required &&
    left.invalid === right.invalid &&
    left.disabled === right.disabled &&
    left.readOnly === right.readOnly
  );
}

/**
 * Whether `aria-busy` should announce this control.
 *
 * A deferred failure is the server's handoff, not a refusal, and at rest the device is not
 * waiting for anything: announcing it as busy made a client artifact's controls look like they
 * were loading forever. The one moment the answer really is in flight is a submission that may
 * settle the check, so that is the only state reported. The readiness summary counts the same
 * deferred fact once for the form in `hasDeferredChecks`.
 */
function busyOf(state: EngineFieldState, submitting: boolean): boolean {
  return submitting && state.messages.some((message) => message.status === 'DEFERRED');
}

/** Whether two message lists state the same failures; a new engine rebuilds the arrays. */
function sameMessages(left: readonly FieldMessage[], right: readonly FieldMessage[]): boolean {
  return (
    left.length === right.length &&
    left.every((message, index) => {
      const other = right[index];
      return other !== undefined && sameMessage(message, other);
    })
  );
}

function sameMessage(left: FieldMessage, right: FieldMessage): boolean {
  return (
    left.ruleId === right.ruleId &&
    left.severity === right.severity &&
    left.status === right.status &&
    left.messageKey === right.messageKey &&
    left.paramsWithheld === right.paramsWithheld &&
    sameWireParams(left.params, right.params)
  );
}

/** Whether two message parameter sets state the same arguments, at any depth. */
export function sameWireParams(
  left: Readonly<Record<string, WireValue>> | undefined,
  right: Readonly<Record<string, WireValue>> | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => sameWireValue(left[key], right[key]));
}

/** Whether two evaluated alternatives state the same operations and concrete values. */
export function sameSuggestions(
  left: readonly EvaluatedSuggestion[] | undefined,
  right: readonly EvaluatedSuggestion[] | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return (
    left.length === right.length &&
    left.every((suggestion, index) => {
      const other = right[index];
      return (
        other !== undefined &&
        suggestion.labelKey === other.labelKey &&
        suggestion.disabledReason === other.disabledReason &&
        sameSuggestedOperations(suggestion.operations, other.operations)
      );
    })
  );
}

function sameSuggestedOperations(
  left: readonly SuggestedOperation[],
  right: readonly SuggestedOperation[],
): boolean {
  return (
    left.length === right.length &&
    left.every((operation, index) => {
      const other = right[index];
      return other !== undefined && sameSuggestedOperation(operation, other);
    })
  );
}

function sameSuggestedOperation(left: SuggestedOperation, right: SuggestedOperation): boolean {
  if (left.kind !== right.kind) return false;
  switch (left.kind) {
    case 'value':
      return (
        right.kind === 'value' &&
        sameFieldRef(left.ref, right.ref) &&
        sameWireValue(left.value, right.value)
      );
    case 'null':
    case 'remove':
      return (
        (right.kind === 'null' || right.kind === 'remove') && sameFieldRef(left.ref, right.ref)
      );
    case 'append':
      return (
        right.kind === 'append' &&
        left.fieldId === right.fieldId &&
        sameWireParams(left.row, right.row)
      );
    case 'removeRow':
      return (
        right.kind === 'removeRow' && left.fieldId === right.fieldId && left.rowKey === right.rowKey
      );
    default:
      return assertNever(left);
  }
}

function sameFieldRef(left: FieldRef, right: FieldRef): boolean {
  return left.fieldId === right.fieldId && left.rowKey === right.rowKey;
}

/** Whether two optional field-reference lists name the same bindings in the same order. */
export function sameFieldRefs(
  left: readonly FieldRef[] | undefined,
  right: readonly FieldRef[] | undefined,
): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined) return false;
  return (
    left.length === right.length &&
    left.every((ref, index) => {
      const other = right[index];
      return other !== undefined && sameFieldRef(ref, other);
    })
  );
}

/** Whether two media limits name the same admitted types or the same byte bound. */
export function sameMediaLimit(
  left: readonly string[] | number,
  right: readonly string[] | number,
): boolean {
  if (typeof left === 'number' || typeof right === 'number') return left === right;
  return left.length === right.length && left.every((entry, index) => entry === right[index]);
}

/** Whether two derived error lists state the same reasons, which a new engine rebuilds. */
export function sameFieldErrors(
  left: readonly FieldError[],
  right: readonly FieldError[],
): boolean {
  return (
    left.length === right.length &&
    left.every((error, index) => {
      const other = right[index];
      return other !== undefined && sameError(error, other);
    })
  );
}

function sameError(left: FieldError, right: FieldError): boolean {
  switch (left.kind) {
    case 'validate':
    case 'deferred':
      return (
        right.kind === left.kind &&
        left.blocking === right.blocking &&
        left.severity === right.severity &&
        left.status === right.status &&
        left.messageKey === right.messageKey &&
        left.ruleId === right.ruleId &&
        left.paramsWithheld === right.paramsWithheld &&
        sameWireParams(left.params, right.params)
      );
    case 'required':
      return (
        right.kind === 'required' &&
        left.missing === right.missing &&
        left.fieldId === right.fieldId &&
        left.rowKey === right.rowKey &&
        left.messageKey === right.messageKey &&
        left.paramsWithheld === right.paramsWithheld &&
        sameWireParams(left.params, right.params)
      );
    case 'invalid-value':
      return right.kind === 'invalid-value' && left.code === right.code;
    case 'cardinality':
      return (
        right.kind === 'cardinality' &&
        left.bound === right.bound &&
        left.count === right.count &&
        left.limit === right.limit
      );
    case 'access':
      return right.kind === 'access' && left.access === right.access;
    case 'gate':
      return (
        right.kind === 'gate' &&
        left.gateId === right.gateId &&
        left.itemId === right.itemId &&
        left.messageKey === right.messageKey &&
        left.paramsWithheld === right.paramsWithheld &&
        sameWireParams(left.params, right.params) &&
        sameFieldRefs(left.fields, right.fields)
      );
    case 'screen':
      return (
        right.kind === 'screen' &&
        left.screenId === right.screenId &&
        left.messageKey === right.messageKey &&
        left.paramsWithheld === right.paramsWithheld &&
        sameWireParams(left.params, right.params) &&
        left.outcome === right.outcome &&
        sameScreenReasons(left.reasons, right.reasons)
      );
    case 'row-key':
      return right.kind === 'row-key' && left.rowKey === right.rowKey && left.code === right.code;
  }
}

/**
 * Whether two screens state the same reasons, in the same order, with the same bindings.
 *
 * Exported because `sameFormSummary` compares the same value; a weaker comparator beside this
 * one would let two screens a reader sees as different compare equal in the memo.
 */
export function sameScreenReasons(
  left: readonly ScreenReason[],
  right: readonly ScreenReason[],
): boolean {
  return (
    left.length === right.length &&
    left.every((reason, index) => {
      const other = right[index];
      return (
        other !== undefined &&
        reason.code === other.code &&
        reason.messageKey === other.messageKey &&
        reason.paramsWithheld === other.paramsWithheld &&
        sameWireParams(reason.params, other.params)
      );
    })
  );
}
