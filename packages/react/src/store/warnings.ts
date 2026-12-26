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
import type { FormStateIndex, WarningFormState } from './form-state-index.js';

/** The non-blocking severities surfaced by warning projection. */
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
  readonly params?: Readonly<Record<string, WireValue>>;
  readonly paramsWithheld?: true;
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
 * One non-blocking warning derived from unsealed derived form state.
 *
 * Covers the three rule kinds that surface non-blocking advisories (`validate`, `screen`, `gate`)
 * without sealing the evaluation report (zero SHA-256 seals).
 */
export type FormWarning = ValidateFormWarning | ScreenFormWarning | GateFormWarning;

/**
 * The presentation slice warning projection reads.
 *
 * A session presentation and a headless caller's `{ ruleTargets: ruleTargetFieldMapOf(compiled) }`
 * both satisfy it, so the warning derivation needs no compiled artifact or React session.
 */
export interface WarningPresentation {
  readonly ruleTargets: ReadonlyMap<string, string>;
}

const EMPTY_WARNINGS: readonly FormWarning[] = Object.freeze([]);

/**
 * Derives every visible non-blocking warning from unsealed derived form state.
 *
 * Field-, item-, and array-scoped `validate` warnings whose target field or row is hidden are
 * filtered out so a host never surfaces warnings about bindings the reader cannot see. Record-scoped
 * `validate` warnings, non-blocking `screen` outcomes, and non-blocking `gate` failures follow
 * the order of their input collections.
 *
 * `byId` is the declaration table a caller already holds; when it is omitted this derivation
 * builds one on the first warning that names a field.
 */
export function deriveFormWarnings(
  form: WarningFormState,
  presentation: WarningPresentation,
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
        ...(screen.params === undefined ? {} : { params: screen.params }),
        ...(screen.paramsWithheld === true ? { paramsWithheld: true as const } : {}),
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

/**
 * Reads the committed session's warnings.
 *
 * A channel asks for them only when it must: a subscribe with a list already published, and a
 * publish with no listener, derive nothing.
 */
export type CommittedWarningsReader = () => readonly FormWarning[];

/** One derived warning list, under the form and presentation that stated it. */
interface WarningCache {
  readonly form: SessionFormState;
  readonly presentation: SessionPresentation;
  readonly warnings: readonly FormWarning[];
}

/** A candidate's derived list, under the candidate render that owns it. */
interface CandidateWarningCache extends WarningCache {
  readonly owner: CandidateRenderOwner;
}

/**
 * The identity of one candidate render, as the warnings channel keys its cache by.
 *
 * Only the identity is read: the channel states no member of the candidate, which is what keeps
 * this module clear of the store's candidate shape. An abandoned render's identity is simply
 * never adopted.
 */
type CandidateRenderOwner = object;

/**
 * The change-only warnings channel of one session.
 *
 * A read derives from one `(form, presentation)` pair, a candidate keeps its own derivation until
 * a commit adopts it, and a listener hears a publish only when the committed list moved. The
 * published list outlives a reset on purpose: re-deriving an equal list after a reset must not
 * notify a live region about warnings that did not change.
 */
export interface WarningsChannel {
  /**
   * The visible non-blocking warnings one form and presentation state, without sealing the report.
   *
   * `byId` is the declaration index the caller already holds. `owner` names the candidate render
   * a read answers for; when it is omitted the read answers for committed state.
   */
  read(
    form: SessionFormState,
    presentation: SessionPresentation,
    byId: ReadonlyMap<string, FormFieldState>,
    owner?: CandidateRenderOwner,
  ): readonly FormWarning[];
  /**
   * Adopts the list a committed candidate derived, so committed reads keep its identity.
   *
   * A candidate whose render was abandoned never commits, so its cache is simply never adopted.
   */
  adoptCandidate(owner: CandidateRenderOwner): void;
  /** Registers `listener` on the change-only channel; the release is idempotent. */
  subscribe(listener: () => void, readCommitted: CommittedWarningsReader): () => void;
  /** Notifies every listener when committed warnings moved since the last publish. */
  publish(readCommitted: CommittedWarningsReader): void;
  /**
   * Drops the committed and candidate derivation caches.
   *
   * The published list and the subscriptions survive: the next read re-derives committed state,
   * and a list it states unchanged is the very identity a listener already has.
   */
  clearDerived(): void;
}

/** Opens the warnings channel of one session. */
export function createWarningsChannel(): WarningsChannel {
  const subscriptions = new Set<() => void>();
  let published: readonly FormWarning[] | undefined;
  let committedCache: WarningCache | undefined;
  let candidateCache: CandidateWarningCache | undefined;

  function read(
    form: SessionFormState,
    presentation: SessionPresentation,
    byId: ReadonlyMap<string, FormFieldState>,
    owner?: CandidateRenderOwner,
  ): readonly FormWarning[] {
    const cached: WarningCache | undefined =
      owner === undefined
        ? committedCache
        : candidateCache?.owner === owner
          ? candidateCache
          : undefined;
    if (cached !== undefined && cached.form === form && cached.presentation === presentation) {
      return cached.warnings;
    }
    const built = deriveFormWarnings(form, presentation, byId);
    const previous =
      cached?.warnings ?? (owner === undefined ? published : committedCache?.warnings);
    const warnings = previous !== undefined && sameFormWarnings(previous, built) ? previous : built;
    if (owner === undefined) {
      committedCache = { form, presentation, warnings };
    } else {
      candidateCache = { owner, form, presentation, warnings };
    }
    return warnings;
  }

  function adoptCandidate(owner: CandidateRenderOwner): void {
    if (candidateCache?.owner !== owner) return;
    committedCache = {
      form: candidateCache.form,
      presentation: candidateCache.presentation,
      warnings: candidateCache.warnings,
    };
    candidateCache = undefined;
  }

  function subscribe(listener: () => void, readCommitted: CommittedWarningsReader): () => void {
    if (subscriptions.size === 0 && published === undefined) published = readCommitted();
    subscriptions.add(listener);
    return (): void => {
      subscriptions.delete(listener);
    };
  }

  function publish(readCommitted: CommittedWarningsReader): void {
    if (subscriptions.size === 0) return;
    const warnings = readCommitted();
    if (published === warnings) return;
    published = warnings;
    for (const listener of [...subscriptions]) listener();
  }

  function clearDerived(): void {
    committedCache = undefined;
    candidateCache = undefined;
  }

  return { read, adoptCandidate, subscribe, publish, clearDerived };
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
        left.paramsWithheld === right.paramsWithheld &&
        sameWireParams(left.params, right.params) &&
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
