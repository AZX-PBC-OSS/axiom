import { OPTION_NO_LONGER_ELIGIBLE } from '@azx-pbc/axiom-runtime';
import type { EngineFieldState } from '@azx-pbc/axiom-runtime';
import type {
  AccessFieldError,
  FieldError,
  InvalidValueFieldError,
  RuleFieldError,
} from '../field-error.js';

/** What one binding's errors say, with the read-only subset a display groups out. */
interface BindingErrors {
  readonly errors: readonly FieldError[];
  /** The errors of a `read_only` or `masked` binding, which a control shows beside itself. */
  readonly readOnlyDiagnostics: readonly FieldError[];
  /** Whether any error stops a submission on this device. */
  readonly invalid: boolean;
}

const CACHE = new WeakMap<EngineFieldState, BindingErrors>();

/**
 * Derives one binding's errors from the engine's frozen state.
 *
 * Memoised by the state object, which the engine hands back unchanged while a binding's facts
 * hold, so a control that reads its errors twice reads the same arrays and its published props
 * keep their identity across an unrelated write.
 */
export function bindingErrors(state: EngineFieldState): BindingErrors {
  const cached = CACHE.get(state);
  if (cached !== undefined) return cached;
  const errors: FieldError[] = [];
  for (const message of state.messages) {
    errors.push(
      Object.freeze({
        kind: message.status === 'DEFERRED' ? 'deferred' : 'validate',
        // Only a decided `FAIL` is a failure a control announces. A server-tier check that has
        // not run is a handoff, and an `UNKNOWN` result is a check the device could not decide
        // (`RULES-2.1.1`): both leave `invalid` false, so `showError` stays false and the form's
        // undetermined state is reported once, by the summary and `verdict`.
        blocking: message.severity === 'block' && message.status === 'FAIL',
        severity: message.severity,
        status: message.status,
        messageKey: message.messageKey,
        ruleId: message.ruleId,
        ...(message.params === undefined ? {} : { params: message.params }),
        ...(message.paramsWithheld === true ? { paramsWithheld: true as const } : {}),
      }),
    );
  }
  // Only the decided `missing` is the user's failure. `undetermined` covers a server-tier
  // answer this device cannot settle and a value the server withheld on purpose (`redacted`):
  // it leaves the form unready, but it is not a blocking reason the user can act on, and
  // announcing it as `required` accused the user of a value the server chose not to send.
  if (state.visible && state.required && state.missingRequired === 'missing') {
    const rowName =
      state.rowKey !== undefined &&
      (state.rowAddressing === 'natural' || state.rowAddressing === 'value')
        ? String(state.rowKey)
        : undefined;
    errors.push(
      Object.freeze({
        kind: 'required',
        blocking: true,
        status: 'FAIL',
        missing: 'missing',
        fieldId: state.fieldId,
        ...(state.rowKey === undefined ? {} : { rowKey: state.rowKey }),
        ...(rowName === undefined ? {} : { rowName }),
        ...(state.requiredMessageKey === undefined ? {} : { messageKey: state.requiredMessageKey }),
        ...(state.requiredParams === undefined ? {} : { params: state.requiredParams }),
        ...(state.requiredParamsWithheld === true ? { paramsWithheld: true as const } : {}),
      }),
    );
  }
  // A count outside the declared range is a decided refusal with no artifact sentence: like a
  // missing required value, the host writes the text, and the error carries both numbers.
  if (
    state.visible &&
    state.cardinality !== undefined &&
    (state.cardinality.kind === 'belowMin' || state.cardinality.kind === 'aboveMax')
  ) {
    errors.push(
      Object.freeze({
        kind: 'cardinality',
        blocking: true,
        status: 'FAIL',
        bound: state.cardinality.kind === 'belowMin' ? 'minItems' : 'maxItems',
        count: state.cardinality.count,
        limit:
          state.cardinality.kind === 'belowMin'
            ? state.cardinality.minItems
            : state.cardinality.maxItems,
      }),
    );
  }
  if (state.invalidValue !== undefined) {
    const invalid: InvalidValueFieldError = Object.freeze({
      kind: 'invalid-value',
      code: OPTION_NO_LONGER_ELIGIBLE,
      blocking: true,
      status: 'FAIL',
    });
    errors.push(invalid);
  }
  // The access error states that access withholds the value — `masked`, `hidden` or
  // `write_only`. A `redacted` value is withheld by the *server*, not by the resolved access,
  // and on a writable binding the user can still act; saying "not editable" there was false.
  if (state.value.kind === 'withheld' && state.value.reason !== 'redacted') {
    const withheld: AccessFieldError = Object.freeze({
      kind: 'access',
      blocking: false,
      access: state.access,
    });
    errors.push(withheld);
  }
  const readOnly = state.access === 'read_only' || state.access === 'masked';
  const derived: BindingErrors = Object.freeze({
    errors: Object.freeze(errors),
    readOnlyDiagnostics: readOnly
      ? Object.freeze(errors.filter(isRuleError))
      : (Object.freeze([]) as readonly RuleFieldError[]),
    invalid: errors.some((error) => error.blocking),
  });
  CACHE.set(state, derived);
  return derived;
}

function isRuleError(error: FieldError): boolean {
  return error.kind === 'validate' || error.kind === 'deferred';
}
