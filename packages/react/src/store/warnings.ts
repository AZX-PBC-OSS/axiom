import { assertNever } from '@azx-pbc/axiom-runtime';
import type {
  FieldRef,
  FormFieldState,
  RuleScope,
  ScreenReason,
  Severity,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type { SessionFormState } from '../session-engine.js';
import type { SessionPresentation } from '../session-source.js';
import { sameFieldRefs, sameScreenReasons, sameWireParams } from './derive.js';
import { createFormStateIndex } from './form-state-index.js';
import type { FormStateIndex } from './form-state-index.js';

/** The non-blocking severities surfaced by `useWarnings()`. */
export type WarningSeverity = Exclude<Severity, 'block'>;

/** One non-blocking `validate` rule failure. */
export interface ValidateFormWarning {
  readonly kind: 'validate';
  readonly ruleId: string;
  readonly scope: RuleScope;
  readonly severity: WarningSeverity;
  readonly messageKey: string;
  readonly fieldId?: string;
  readonly rowKey?: string | number;
  /**
   * The runtime's static read set (`RuleResult.fields`, using `@azx-pbc/axiom-runtime`'s
   * `FieldRef`), in report order, when the runtime stated any.
   *
   * Because this is the static read set, it can include hidden or short-circuited reads and is not
   * necessarily a reveal-target list.
   */
  readonly fields?: readonly FieldRef[];
  readonly params?: Readonly<Record<string, WireValue>>;
  readonly paramsWithheld?: true;
}

/** One non-blocking `screen` failure or referral. */
export interface ScreenFormWarning {
  readonly kind: 'screen';
  readonly screenId: string;
  readonly severity: WarningSeverity;
  readonly outcome: 'SCREEN_FAIL' | 'SCREEN_REFER';
  readonly messageKey: string;
  readonly reasons: readonly ScreenReason[];
}

/** One non-blocking `gate` item failure (or gate-level failure when no item failed). */
export interface GateFormWarning {
  readonly kind: 'gate';
  readonly gateId: string;
  readonly itemId: string;
  readonly severity: WarningSeverity;
  readonly messageKey: string;
  readonly params?: Readonly<Record<string, WireValue>>;
  readonly paramsWithheld?: true;
}

/**
 * One non-blocking warning derived from unsealed `SessionFormState`.
 *
 * Covers the three rule kinds that surface non-blocking advisories (`validate`, `screen`, `gate`)
 * without sealing the evaluation report (zero SHA-256 seals).
 */
export type FormWarning = ValidateFormWarning | ScreenFormWarning | GateFormWarning;

const EMPTY_WARNINGS: readonly FormWarning[] = Object.freeze([]);

/**
 * Derives every visible non-blocking warning from unsealed `SessionFormState`.
 *
 * Field- and item-scoped `validate` warnings whose target field or row is hidden are filtered out
 * so a host never surfaces warnings about bindings the reader cannot see. Record-scoped `validate`
 * warnings, non-blocking `screen` outcomes, and non-blocking `gate` failures are included in
 * declaration order.
 *
 * `byId` is the declaration table a caller already holds; when it is omitted this derivation
 * builds one on the first warning that names a field.
 */
export function deriveFormWarnings(
  form: SessionFormState,
  presentation: SessionPresentation,
  byId?: ReadonlyMap<string, FormFieldState>,
): readonly FormWarning[] {
  const index = createFormStateIndex(form, byId);
  const warnings: FormWarning[] = [];
  for (const result of form.report.rules) {
    if (result.kind !== 'validate' || result.status !== 'FAIL' || result.severity === 'block') {
      continue;
    }
    const targetFieldId =
      presentation.ruleTargets.get(result.ruleId) ??
      (result.fields?.length === 1 ? result.fields[0]?.fieldId : undefined);
    if (
      (result.scope === 'field' || result.scope === 'item' || result.scope === 'array') &&
      !isWarningTargetVisible(targetFieldId, result.rowKey, result.fields, index)
    ) {
      continue;
    }
    // `result.fields` is already recursively frozen by runtime report assembly and omits own
    // `rowKey: undefined` keys, so publish the runtime's static read set directly when non-empty.
    warnings.push(
      Object.freeze({
        kind: 'validate' as const,
        ruleId: result.ruleId,
        scope: result.scope,
        severity: result.severity,
        messageKey: result.messageKey ?? result.ruleId,
        ...(targetFieldId === undefined ? {} : { fieldId: targetFieldId }),
        ...(result.rowKey === undefined ? {} : { rowKey: result.rowKey }),
        ...(result.fields !== undefined && result.fields.length > 0
          ? { fields: result.fields }
          : {}),
        ...(result.params === undefined ? {} : { params: result.params }),
        ...(result.paramsWithheld === true ? { paramsWithheld: true as const } : {}),
      }),
    );
  }
  for (const screen of form.screens) {
    if (screen.severity === 'block') continue;
    if (screen.outcome !== 'SCREEN_FAIL' && screen.outcome !== 'SCREEN_REFER') continue;
    warnings.push(
      Object.freeze({
        kind: 'screen' as const,
        screenId: screen.screenId,
        severity: screen.severity,
        outcome: screen.outcome,
        messageKey: screen.messageKey ?? screen.screenId,
        reasons: Object.freeze(screen.reasons.map((reason) => Object.freeze({ ...reason }))),
      }),
    );
  }
  for (const gate of form.gates) {
    if (gate.severity === 'block') continue;
    if (gate.outcome !== 'BLOCKED') continue;
    const failed = gate.items.filter((item) => item.status === 'FAIL');
    if (failed.length > 0) {
      for (const item of failed) {
        warnings.push(
          Object.freeze({
            kind: 'gate' as const,
            gateId: gate.gateId,
            itemId: item.itemId,
            severity: gate.severity,
            messageKey: item.messageKey,
            ...(item.params === undefined ? {} : { params: item.params }),
            ...(item.paramsWithheld === true ? { paramsWithheld: true as const } : {}),
          }),
        );
      }
      continue;
    }
    if (gate.status === 'FAIL') {
      warnings.push(
        Object.freeze({
          kind: 'gate' as const,
          gateId: gate.gateId,
          itemId: gate.gateId,
          severity: gate.severity,
          messageKey: gate.gateId,
        }),
      );
    }
  }
  return warnings.length === 0 ? EMPTY_WARNINGS : Object.freeze(warnings);
}

/** Whether a field-, item-, or array-scoped warning targets at least one visible binding. */
function isWarningTargetVisible(
  targetFieldId: string | undefined,
  rowKey: string | number | undefined,
  fields: readonly { readonly fieldId: string }[] | undefined,
  index: FormStateIndex,
): boolean {
  if (targetFieldId !== undefined) {
    const field = index.field(targetFieldId);
    if (field === undefined) return true;
    if (!field.visible) return false;
    if (rowKey !== undefined && field.rows !== undefined) {
      const row = index.row(field, rowKey);
      if (row === undefined || row.access === 'hidden') return false;
    }
    return true;
  }
  if (fields === undefined || fields.length === 0) return true;
  return fields.some((ref) => index.field(ref.fieldId)?.visible !== false);
}

/** Whether two warning lists state the exact same warnings, so unchanged publishes reuse identity. */
export function sameFormWarnings(
  left: readonly FormWarning[],
  right: readonly FormWarning[],
): boolean {
  if (left === right) return true;
  return (
    left.length === right.length &&
    left.every((warning, index) => {
      const other = right[index];
      return other !== undefined && sameFormWarning(warning, other);
    })
  );
}

function sameFormWarning(left: FormWarning, right: FormWarning): boolean {
  if (left.kind !== right.kind) return false;
  switch (left.kind) {
    case 'validate':
      return (
        right.kind === 'validate' &&
        left.ruleId === right.ruleId &&
        left.scope === right.scope &&
        left.severity === right.severity &&
        left.messageKey === right.messageKey &&
        left.fieldId === right.fieldId &&
        left.rowKey === right.rowKey &&
        sameFieldRefs(left.fields, right.fields) &&
        left.paramsWithheld === right.paramsWithheld &&
        sameWireParams(left.params, right.params)
      );
    case 'screen':
      return (
        right.kind === 'screen' &&
        left.screenId === right.screenId &&
        left.severity === right.severity &&
        left.outcome === right.outcome &&
        left.messageKey === right.messageKey &&
        sameScreenReasons(left.reasons, right.reasons)
      );
    case 'gate':
      return (
        right.kind === 'gate' &&
        left.gateId === right.gateId &&
        left.itemId === right.itemId &&
        left.severity === right.severity &&
        left.messageKey === right.messageKey &&
        left.paramsWithheld === right.paramsWithheld &&
        sameWireParams(left.params, right.params)
      );
    default:
      return assertNever(left);
  }
}
