import { assertNever } from '../../model/errors.js';
import type {
  FormBlocker,
  FormSkippedCheck,
  FormUndeterminedCheck,
  Readiness,
  SubmissionVerdict,
} from './readiness.js';

/**
 * The value-free readiness projection: one closed allowlist answer for hosts that log readiness
 * or return blocker diagnostics across a trust boundary.
 *
 * `Readiness` carries the record's values (`params`, `value`, row keys and names, suggestions,
 * option codes, source text, gate field lists, screen reasons) because in-form rendering needs
 * them. A host that only reports *why a record did not submit* needs none of them, and a host
 * that hand-rolls a sanitizer has to re-check it every time a blocker arm is added. This module
 * owns that projection instead: every output type below is closed, so a new `FormBlocker` arm
 * fails the exhaustive switches here at typecheck rather than leaking a value by default.
 *
 * What survives is exactly the allowlist: kind discriminants, artifact identifiers, artifact
 * `messageKey`s, counts, limits, bounds, scales, indices, outcomes and causes, plus the
 * projected `skippedChecks` so a host cannot paint a skipped check as passed. A `messageKey`
 * travels without its parameters: the host maps the key to a generic sentence in its own
 * catalogue and never renders a respondent's value on a log line or a support ticket.
 */

/**
 * A blocker stripped to its allowlisted facts.
 *
 * Every arm matches its `FormBlocker` arm with the value-bearing members removed. Row keys and
 * names are dropped with the values: a natural key is authored text a person recognises, so it
 * is a value too.
 */
export type ValueFreeBlocker =
  | {
      readonly kind: 'rule';
      readonly ruleId: string;
      readonly fieldId?: string;
      readonly messageKey: string;
    }
  | { readonly kind: 'required'; readonly fieldId: string; readonly messageKey?: string }
  | {
      readonly kind: 'gate';
      readonly gateId: string;
      readonly itemId: string;
      readonly messageKey: string;
    }
  | {
      readonly kind: 'cardinality';
      readonly fieldId: string;
      readonly bound: 'minItems' | 'maxItems';
      readonly count: number;
      readonly limit: number;
    }
  | {
      readonly kind: 'scale';
      readonly fieldId: string;
      readonly member: 'maxScale';
      readonly limit: number;
      readonly scale: number;
      readonly messageKey?: string;
    }
  | {
      readonly kind: 'media';
      readonly fieldId: string;
      readonly member: 'accept';
      readonly limit: readonly string[];
      readonly index?: number;
    }
  | {
      readonly kind: 'media';
      readonly fieldId: string;
      readonly member: 'minBytes' | 'maxBytes';
      readonly limit: number;
      readonly index?: number;
    }
  | {
      readonly kind: 'rowCount';
      readonly fieldId: string;
      readonly expected: number;
      readonly actual: number;
      readonly reason?: 'integer' | 'negative' | 'ceiling';
      readonly ceiling?: number;
    }
  | { readonly kind: 'invalidOption'; readonly fieldId: string }
  | { readonly kind: 'unavailableOption'; readonly fieldId: string; readonly messageKey?: string }
  | {
      readonly kind: 'screen';
      readonly screenId: string;
      readonly outcome: 'SCREEN_FAIL' | 'SCREEN_REFER';
      readonly messageKey?: string;
    };

/** An open question stripped to its allowlisted facts: which check, on which artifact, and why it is open. */
export type ValueFreeUndeterminedCheck =
  | {
      readonly kind: 'rule';
      readonly ruleId: string;
      readonly fieldId?: string;
      readonly messageKey?: string;
    }
  | { readonly kind: 'required'; readonly fieldId: string; readonly messageKey?: string }
  | { readonly kind: 'screen'; readonly screenId: string; readonly messageKey?: string }
  | { readonly kind: 'gate'; readonly gateId: string; readonly itemId?: string }
  | {
      readonly kind: 'unavailableOption';
      readonly fieldId: string;
      readonly cause: 'deferred' | 'unknown';
    };

/** A skipped check stripped to the artifact it names, so a host leaves it out of a painted result list. */
export type ValueFreeSkippedCheck =
  | { readonly kind: 'rule'; readonly ruleId: string; readonly fieldId?: string }
  | { readonly kind: 'screen'; readonly screenId: string }
  | { readonly kind: 'gate'; readonly gateId: string; readonly itemId?: string };

/** The readiness facts a host may publish, and nothing else. */
export interface ValueFreeReadiness {
  readonly verdict: SubmissionVerdict;
  readonly ready: boolean;
  readonly hasDeferredChecks: boolean;
  readonly blockers: readonly ValueFreeBlocker[];
  readonly undeterminedChecks: readonly ValueFreeUndeterminedCheck[];
  readonly skippedChecks: readonly ValueFreeSkippedCheck[];
}

/**
 * Projects a readiness answer onto its value-free allowlist.
 *
 * Accepts any `Readiness`, including a `FormState`, which carries this shape plus the report
 * and field detail. The input is read, never mutated: every returned object and the `media`
 * `accept` limit array are new, so the projection shares no mutable reference with the record.
 */
export function valueFreeReadiness(readiness: Readiness): ValueFreeReadiness {
  return {
    verdict: readiness.verdict,
    ready: readiness.ready,
    hasDeferredChecks: readiness.hasDeferredChecks,
    blockers: readiness.blockers.map(blockerOf),
    undeterminedChecks: readiness.undeterminedChecks.map(undeterminedCheckOf),
    skippedChecks: readiness.skippedChecks.map(skippedCheckOf),
  };
}

/** One blocker's allowlist projection, exhaustive over every `FormBlocker` arm. */
function blockerOf(blocker: FormBlocker): ValueFreeBlocker {
  switch (blocker.kind) {
    case 'rule':
      return {
        kind: 'rule',
        ruleId: blocker.ruleId,
        ...(blocker.fieldId === undefined ? {} : { fieldId: blocker.fieldId }),
        messageKey: blocker.messageKey,
      };
    case 'required':
      return {
        kind: 'required',
        fieldId: blocker.fieldId,
        ...(blocker.messageKey === undefined ? {} : { messageKey: blocker.messageKey }),
      };
    case 'gate':
      return {
        kind: 'gate',
        gateId: blocker.gateId,
        itemId: blocker.itemId,
        messageKey: blocker.messageKey,
      };
    case 'cardinality':
      return {
        kind: 'cardinality',
        fieldId: blocker.fieldId,
        bound: blocker.bound,
        count: blocker.count,
        limit: blocker.limit,
      };
    case 'scale':
      return {
        kind: 'scale',
        fieldId: blocker.fieldId,
        member: blocker.member,
        limit: blocker.limit,
        scale: blocker.scale,
        ...(blocker.messageKey === undefined ? {} : { messageKey: blocker.messageKey }),
      };
    case 'media':
      return mediaBlockerOf(blocker);
    case 'rowCount':
      return {
        kind: 'rowCount',
        fieldId: blocker.fieldId,
        expected: blocker.expected,
        actual: blocker.actual,
        ...(blocker.reason === undefined ? {} : { reason: blocker.reason }),
        ...(blocker.ceiling === undefined ? {} : { ceiling: blocker.ceiling }),
      };
    case 'invalidOption':
      return { kind: 'invalidOption', fieldId: blocker.fieldId };
    case 'unavailableOption':
      return {
        kind: 'unavailableOption',
        fieldId: blocker.fieldId,
        ...(blocker.messageKey === undefined ? {} : { messageKey: blocker.messageKey }),
      };
    case 'screen':
      return {
        kind: 'screen',
        screenId: blocker.screenId,
        outcome: blocker.outcome,
        ...(blocker.messageKey === undefined ? {} : { messageKey: blocker.messageKey }),
      };
    default:
      return assertNever(blocker);
  }
}

/** One media constraint's projection, exhaustive over both `member` shapes. */
function mediaBlockerOf(blocker: Extract<FormBlocker, { kind: 'media' }>): ValueFreeBlocker {
  switch (blocker.member) {
    case 'accept':
      // The admitted-type list is copied: the projection must not share a mutable array with
      // the readiness answer it was read from.
      return {
        kind: 'media',
        fieldId: blocker.fieldId,
        member: blocker.member,
        limit: [...blocker.limit],
        ...(blocker.index === undefined ? {} : { index: blocker.index }),
      };
    case 'minBytes':
    case 'maxBytes':
      return {
        kind: 'media',
        fieldId: blocker.fieldId,
        member: blocker.member,
        limit: blocker.limit,
        ...(blocker.index === undefined ? {} : { index: blocker.index }),
      };
    default:
      // The nested discriminant narrows the whole media arm to never here, so this call
      // proves both the member union and the enclosing arm are exhausted.
      return assertNever(blocker);
  }
}

/** One open question's projection, exhaustive over every `FormUndeterminedCheck` arm. */
function undeterminedCheckOf(check: FormUndeterminedCheck): ValueFreeUndeterminedCheck {
  switch (check.kind) {
    case 'rule':
      return {
        kind: 'rule',
        ruleId: check.ruleId,
        ...(check.fieldId === undefined ? {} : { fieldId: check.fieldId }),
        ...(check.messageKey === undefined ? {} : { messageKey: check.messageKey }),
      };
    case 'required':
      return {
        kind: 'required',
        fieldId: check.fieldId,
        ...(check.messageKey === undefined ? {} : { messageKey: check.messageKey }),
      };
    case 'screen':
      return {
        kind: 'screen',
        screenId: check.screenId,
        ...(check.messageKey === undefined ? {} : { messageKey: check.messageKey }),
      };
    case 'gate':
      return {
        kind: 'gate',
        gateId: check.gateId,
        ...(check.itemId === undefined ? {} : { itemId: check.itemId }),
      };
    case 'unavailableOption':
      return { kind: 'unavailableOption', fieldId: check.fieldId, cause: check.cause };
    default:
      return assertNever(check);
  }
}

/** One skipped check's projection, exhaustive over every `FormSkippedCheck` arm. */
function skippedCheckOf(check: FormSkippedCheck): ValueFreeSkippedCheck {
  switch (check.kind) {
    case 'rule':
      return {
        kind: 'rule',
        ruleId: check.ruleId,
        ...(check.fieldId === undefined ? {} : { fieldId: check.fieldId }),
      };
    case 'screen':
      return { kind: 'screen', screenId: check.screenId };
    case 'gate':
      return {
        kind: 'gate',
        gateId: check.gateId,
        ...(check.itemId === undefined ? {} : { itemId: check.itemId }),
      };
    default:
      return assertNever(check);
  }
}
