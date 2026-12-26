import { assertNever } from '@azx-pbc/axiom-runtime';
import type { CompiledField, FormBlocker, WireValue } from '@azx-pbc/axiom-runtime';
import type { FieldError } from '../field-error.js';
import { fieldDomId } from '../field-props.js';
import { bindingKey } from '../store/bindings.js';
import type { FormSummary } from '../store/form-channel.js';
import { translateMessage } from '../store/messages.js';
import type { RenderTranslate } from '../store/messages.js';
import type { RenderErrorInput } from './nodes.js';

/**
 * Host copy port for blocker kinds that carry no artifact message of their own.
 *
 * Both `@azx-pbc/axiom-web` and `@azx-pbc/axiom-native` copy catalogues satisfy this port so both
 * renderers share one blocker-to-issue derivation without duplicating deduplication, `stepId`
 * attribution, `paramsWithheld` forwarding and fallback, or `extraItems` merging.
 */
export interface IssueCopy {
  readonly required: (label: string, rowName?: string) => string;
  readonly cardinality: (
    label: string,
    bound: 'minItems' | 'maxItems',
    count: number,
    limit: number,
  ) => string | undefined;
  readonly mediaConstraint: (
    label: string,
    member: 'accept' | 'minBytes' | 'maxBytes',
    limit: readonly string[] | number,
    value: string | number,
  ) => string;
  readonly rowCount: (
    label: string,
    expected: number,
    actual: number,
    source: string,
    reason?: 'integer' | 'negative' | 'ceiling',
    ceiling?: number,
  ) => string;
  readonly invalidValue: (label: string) => string;
  readonly unavailableOption: (label: string) => string;
  /**
   * Non-disclosing fallback sentence used when a translated message had withheld parameters
   * (`paramsWithheld: true`) and `translate` returned the raw message key.
   */
  readonly withheldMessage: () => string;
  /** Sentence for an untouched waiting requirement; falls back to `required` when absent. */
  readonly notAnswered?: ((label: string, rowName?: string) => string) | undefined;
}

/** Inputs to host-neutral blocker-to-issue derivation. */
export interface DeriveIssuesInput {
  readonly summary: Pick<
    FormSummary,
    'visibleBlockers' | 'unansweredBlockers' | 'visibleBlockingErrors'
  >;
  readonly fields: readonly CompiledField[];
  readonly translate: RenderTranslate;
  readonly copy: IssueCopy;
  readonly idPrefix: string;
  /** Optional `fieldId -> stepId` map from `fieldStepMap` / `useFieldStepMap`. */
  readonly stepByField?: ReadonlyMap<string, string> | undefined;
  /** Host-supplied issues appended after session issues and counted as decided failures. */
  readonly extraItems?: readonly RenderErrorInput[] | undefined;
  /**
   * Optional label customiser for `media` blockers (for example appending a 1-based item index
   * on array-of-media fields). Defaults to the field's translated label.
   */
  readonly formatMediaLabel?:
    | ((label: string, blocker: Extract<FormBlocker, { readonly kind: 'media' }>) => string)
    | undefined;
}

/** The derived host-neutral issue list: decided failures, waiting requirements, and host extras. */
export interface DerivedIssues {
  /** Decided failures first, then waiting requirements, then host-supplied `extraItems`. */
  readonly items: readonly RenderErrorInput[];
  /** Number of decided failures (including host `extraItems`). */
  readonly failureCount: number;
  /** Whether any decided failure is present (assertive alert vs polite status). */
  readonly failed: boolean;
  /** Total number of entries in `items`. */
  readonly count: number;
}

type RequiredBlocker = Extract<FormBlocker, { readonly kind: 'required' }>;

/**
 * Derives one ordered, deduplicated issue list from `FormSummary` blockers, binding errors, and
 * host `extraItems`.
 *
 * Single source of truth for Web and Native `useIssueList`:
 * - Splits `unansweredBlockers` into decided failures (kept as failures) and waiting `required`
 *   questions (appended after failures).
 * - Deduplicates `visibleBlockingErrors` against `rule` and `gate` blockers so no reason repeats.
 * - Routes every translated message through `translateMessage`, forwarding `{ paramsWithheld: true }`
 *   so host `onMissingArgument` runs first and falling back to `copy.withheldMessage()` when the
 *   raw message key is returned.
 * - Omits `fieldId` on host-copy and field-specific sentence items (`required`, `cardinality`,
 *   `scale`, `media`, `rowCount`, `invalidOption`, `unavailableOption`) so renderers never prepend
 *   a duplicate field label while preserving `targetId` and `stepId` for jump-to-field and
 *   cross-step reveal. Field-scoped `rule` blockers keep `fieldId` for label attribution.
 * - Attaches `stepId` from `stepByField` on every field-linked item and on `extraItems` that name
 *   a `fieldId` without an explicit `stepId`.
 * - Defaults `targetId` on `extraItems` that name a `fieldId` without an explicit `targetId` to
 *   the field's control id under the session prefix (`fieldDomId(idPrefix, fieldId)`), matching
 *   the `RenderErrorInput.targetId` contract, so `useIssueList` consumers and invalid marking see
 *   the same target the summary link resolves. Record-level items are returned unchanged, so they
 *   never gain a `targetId` and preserve one supplied explicitly.
 */
export function deriveIssueItems(input: DeriveIssuesInput): DerivedIssues {
  const { summary, fields, translate, copy, idPrefix, stepByField, extraItems, formatMediaLabel } =
    input;
  const labelOf = labelReaderOf(fields, translate);
  const waiting = splitWaiting(summary.unansweredBlockers);
  const decidedBlockers =
    waiting.decided.length === 0
      ? summary.visibleBlockers
      : [...summary.visibleBlockers, ...waiting.decided];
  const failures = blockingOf(
    decidedBlockers,
    summary.visibleBlockingErrors,
    labelOf,
    translate,
    copy,
    idPrefix,
    stepByField,
    formatMediaLabel,
  );
  const questions =
    waiting.questions.length === 0
      ? []
      : unansweredOf(waiting.questions, labelOf, translate, copy, idPrefix, stepByField);
  const mergedExtra = mergeExtraItems(extraItems, idPrefix, stepByField);
  const items: readonly RenderErrorInput[] =
    mergedExtra.length === 0
      ? [...failures, ...questions]
      : [...failures, ...questions, ...mergedExtra];
  const failureCount = failures.length + mergedExtra.length;
  return {
    items,
    failureCount,
    failed: failureCount > 0,
    count: items.length,
  };
}

function blockingOf(
  blockers: readonly FormBlocker[],
  errors: readonly FieldError[],
  labelOf: (fieldId: string) => string,
  translate: RenderTranslate,
  copy: IssueCopy,
  idPrefix: string,
  stepByField: ReadonlyMap<string, string> | undefined,
  formatMediaLabel: DeriveIssuesInput['formatMediaLabel'],
): readonly RenderErrorInput[] {
  const items: RenderErrorInput[] = [];
  const required: RenderErrorInput[] = [];
  const ruleKeys = new Set<string>();
  const gateKeys = new Set<string>();

  for (const blocker of blockers) {
    switch (blocker.kind) {
      case 'required': {
        required.push({
          targetId: targetOf(idPrefix, blocker.fieldId, blocker.rowKey),
          ...stepAttr(stepByField, blocker.fieldId),
          message: declaredText(
            translate,
            blocker.messageKey,
            blocker.params,
            blocker.paramsWithheld,
            copy.withheldMessage,
            () => copy.required(labelOf(blocker.fieldId), blocker.rowName),
          ),
        });
        break;
      }
      case 'cardinality': {
        const message = copy.cardinality(
          labelOf(blocker.fieldId),
          blocker.bound,
          blocker.count,
          blocker.limit,
        );
        if (message !== undefined) {
          items.push({
            targetId: fieldDomId(idPrefix, blocker.fieldId),
            ...stepAttr(stepByField, blocker.fieldId),
            message,
          });
        }
        break;
      }
      case 'scale': {
        items.push({
          targetId: targetOf(idPrefix, blocker.fieldId, blocker.rowKey),
          ...stepAttr(stepByField, blocker.fieldId),
          message: declaredText(
            translate,
            blocker.messageKey,
            undefined,
            undefined,
            copy.withheldMessage,
            () => labelOf(blocker.fieldId),
          ),
        });
        break;
      }
      case 'media': {
        const baseLabel = labelOf(blocker.fieldId);
        const named =
          formatMediaLabel === undefined ? baseLabel : formatMediaLabel(baseLabel, blocker);
        items.push({
          targetId: targetOf(idPrefix, blocker.fieldId, blocker.rowKey),
          ...stepAttr(stepByField, blocker.fieldId),
          message: copy.mediaConstraint(named, blocker.member, blocker.limit, blocker.value),
        });
        break;
      }
      case 'rowCount': {
        items.push({
          targetId: fieldDomId(idPrefix, blocker.fieldId),
          ...stepAttr(stepByField, blocker.fieldId),
          message: copy.rowCount(
            labelOf(blocker.fieldId),
            blocker.expected,
            blocker.actual,
            blocker.source,
            blocker.reason,
            blocker.ceiling,
          ),
        });
        break;
      }
      case 'invalidOption': {
        items.push({
          targetId: targetOf(idPrefix, blocker.fieldId, blocker.rowKey),
          ...stepAttr(stepByField, blocker.fieldId),
          message: copy.invalidValue(labelOf(blocker.fieldId)),
        });
        break;
      }
      case 'unavailableOption': {
        items.push({
          targetId: targetOf(idPrefix, blocker.fieldId, blocker.rowKey),
          ...stepAttr(stepByField, blocker.fieldId),
          message: declaredText(
            translate,
            blocker.messageKey,
            blocker.params,
            blocker.paramsWithheld,
            copy.withheldMessage,
            () => copy.unavailableOption(labelOf(blocker.fieldId)),
          ),
        });
        break;
      }
      case 'screen': {
        items.push({
          message: declaredText(
            translate,
            blocker.messageKey,
            blocker.params,
            blocker.paramsWithheld,
            copy.withheldMessage,
            () => translate(blocker.screenId),
          ),
        });
        for (const reason of blocker.reasons) {
          items.push({
            message: translateMessage(
              translate,
              reason.messageKey,
              reason.params,
              reason.paramsWithheld,
              copy.withheldMessage,
            ),
          });
        }
        break;
      }
      case 'gate': {
        gateKeys.add(gateKeyOf(blocker.gateId, blocker.itemId));
        items.push({
          message: translateMessage(
            translate,
            blocker.messageKey,
            blocker.params,
            blocker.paramsWithheld,
            copy.withheldMessage,
          ),
        });
        break;
      }
      case 'rule': {
        ruleKeys.add(ruleKeyOf(blocker.ruleId, blocker.messageKey));
        items.push({
          ...(blocker.fieldId === undefined
            ? {}
            : {
                fieldId: blocker.fieldId,
                targetId: targetOf(idPrefix, blocker.fieldId, blocker.rowKey),
                ...stepAttr(stepByField, blocker.fieldId),
              }),
          message: translateMessage(
            translate,
            blocker.messageKey,
            blocker.params,
            blocker.paramsWithheld,
            copy.withheldMessage,
          ),
        });
        break;
      }
      default:
        assertNever(blocker);
    }
  }

  for (const error of errors) {
    switch (error.kind) {
      case 'required':
      case 'cardinality':
      case 'invalid-value':
      case 'screen':
      case 'access':
      case 'row-key':
        break;
      case 'validate':
      case 'deferred':
        if (ruleKeys.has(ruleKeyOf(error.ruleId, error.messageKey))) break;
        items.push({
          message: translateMessage(
            translate,
            error.messageKey,
            error.params,
            error.paramsWithheld,
            copy.withheldMessage,
          ),
        });
        break;
      case 'gate':
        if (gateKeys.has(gateKeyOf(error.gateId, error.itemId))) break;
        items.push({
          message: translateMessage(
            translate,
            error.messageKey,
            error.params,
            error.paramsWithheld,
            copy.withheldMessage,
          ),
        });
        break;
      default:
        assertNever(error);
    }
  }

  items.push(...required);
  return items;
}

function splitWaiting(waiting: readonly FormBlocker[]): {
  readonly decided: readonly FormBlocker[];
  readonly questions: readonly RequiredBlocker[];
} {
  const decided: FormBlocker[] = [];
  const questions: RequiredBlocker[] = [];
  for (const blocker of waiting) {
    if (blocker.kind === 'required') questions.push(blocker);
    else decided.push(blocker);
  }
  return { decided, questions };
}

function unansweredOf(
  blockers: readonly RequiredBlocker[],
  labelOf: (fieldId: string) => string,
  translate: RenderTranslate,
  copy: IssueCopy,
  idPrefix: string,
  stepByField: ReadonlyMap<string, string> | undefined,
): readonly RenderErrorInput[] {
  const waitingCopy = copy.notAnswered ?? copy.required;
  return blockers.map((blocker) => ({
    targetId: targetOf(idPrefix, blocker.fieldId, blocker.rowKey),
    ...stepAttr(stepByField, blocker.fieldId),
    message: declaredText(
      translate,
      blocker.messageKey,
      blocker.params,
      blocker.paramsWithheld,
      copy.withheldMessage,
      () => waitingCopy(labelOf(blocker.fieldId), blocker.rowName),
    ),
  }));
}

function mergeExtraItems(
  extraItems: readonly RenderErrorInput[] | undefined,
  idPrefix: string,
  stepByField: ReadonlyMap<string, string> | undefined,
): readonly RenderErrorInput[] {
  if (extraItems === undefined || extraItems.length === 0) return [];
  return extraItems.map((item) => {
    if (item.fieldId === undefined) return item;
    // Strict `??` preserves explicit targets verbatim, including `targetId: ''`.
    const targetId = item.targetId ?? fieldDomId(idPrefix, item.fieldId);
    const stepId = item.stepId ?? stepByField?.get(item.fieldId);
    if (targetId === item.targetId && stepId === item.stepId) return item;
    return stepId === undefined ? { ...item, targetId } : { ...item, targetId, stepId };
  });
}

function targetOf(idPrefix: string, fieldId: string, rowKey: string | number | undefined): string {
  return fieldDomId(idPrefix, bindingKey(fieldId, rowKey));
}

function stepAttr(
  stepByField: ReadonlyMap<string, string> | undefined,
  fieldId: string | undefined,
): { readonly stepId?: string } {
  if (stepByField === undefined || fieldId === undefined) return {};
  const stepId = stepByField.get(fieldId);
  return stepId === undefined ? {} : { stepId };
}

function declaredText(
  translate: RenderTranslate,
  messageKey: string | undefined,
  params: Readonly<Record<string, WireValue>> | undefined,
  paramsWithheld: true | undefined,
  withheldMessage: () => string,
  fallback: () => string,
): string {
  return messageKey === undefined
    ? fallback()
    : translateMessage(translate, messageKey, params, paramsWithheld, withheldMessage);
}

function labelReaderOf(
  fields: readonly CompiledField[],
  translate: RenderTranslate,
): (fieldId: string) => string {
  const labels = new Map<string, string>();
  const visit = (entries: readonly CompiledField[]): void => {
    for (const entry of entries) {
      if (entry.labelKey !== undefined) labels.set(entry.fieldId, entry.labelKey);
      if (entry.fields !== undefined) visit(entry.fields);
    }
  };
  visit(fields);
  return (fieldId) => {
    const key = labels.get(fieldId);
    return key === undefined ? fieldId : translate(key);
  };
}

function ruleKeyOf(ruleId: string, messageKey: string): string {
  return `${ruleId}\u0000${messageKey}`;
}

function gateKeyOf(gateId: string, itemId: string): string {
  return `${gateId}\u0000${itemId}`;
}
