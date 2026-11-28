import type { GateOutcome, RequiredStatus, ScreenOutcome } from '@azx-pbc/axiom-runtime';

export { isOutcome } from '../vocabulary.js';

/**
 * The one reading of each closed wire vocabulary a document states as text.
 *
 * A document is untrusted, so a vocabulary member is a `string` until a predicate narrows it.
 * Each table below is the totality gate: `satisfies Record<Union, Union>` stops compiling when the
 * runtime union gains a variant this file does not name, which is the guarantee an `assertNever`
 * arm gives a switch. There is no silent fallback — a text outside the set is `undefined` and the
 * caller refuses it at its own path, where it knows which member was being read.
 *
 * The rule-outcome table is not here: the dataset compiler reads it too, so it lives in
 * `../vocabulary.ts` and this module re-exports the predicate for its existing callers.
 */

const SCREEN_TEXT = {
  SCREEN_PASS: 'SCREEN_PASS',
  SCREEN_FAIL: 'SCREEN_FAIL',
  SCREEN_REFER: 'SCREEN_REFER',
  UNKNOWN: 'UNKNOWN',
  DEFERRED: 'DEFERRED',
} as const satisfies Record<ScreenOutcome, ScreenOutcome>;

const GATE_TEXT = {
  OPEN: 'OPEN',
  BLOCKED: 'BLOCKED',
  DEFERRED: 'DEFERRED',
  OVERRIDDEN: 'OVERRIDDEN',
  INACTIVE: 'INACTIVE',
} as const satisfies Record<GateOutcome, GateOutcome>;

const REQUIRED_TEXT = {
  missing: 'missing',
  satisfied: 'satisfied',
  undetermined: 'undetermined',
  // A server-redacted required value is a handoff, not an open question (`ACCESS-3.1.2`).
  deferred: 'deferred',
} as const satisfies Record<RequiredStatus, RequiredStatus>;

/**
 * The screen outcomes an `expected`/`screen` tag admits.
 *
 * A vector's `expected` states a screen's *decision*, and a suite's explicit `screen` tag states
 * the same three; `UNKNOWN` and `DEFERRED` are not decisions, so a vector reads them as an
 * outcome and a suite states them through `screens.outcome` instead.
 */
export type VectorScreenOutcome = Exclude<ScreenOutcome, 'UNKNOWN' | 'DEFERRED'>;

const VECTOR_SCREEN_TEXT = {
  SCREEN_PASS: 'SCREEN_PASS',
  SCREEN_FAIL: 'SCREEN_FAIL',
  SCREEN_REFER: 'SCREEN_REFER',
} as const satisfies Record<VectorScreenOutcome, VectorScreenOutcome>;

/** Whether a text names one of the five outcomes a screen reports. */
export function isScreenOutcome(text: string): text is ScreenOutcome {
  return Object.hasOwn(SCREEN_TEXT, text);
}

/** Whether a text names the three screen outcomes an assertion's `screen` tag admits. */
export function isVectorScreenOutcome(text: string): text is VectorScreenOutcome {
  return Object.hasOwn(VECTOR_SCREEN_TEXT, text);
}

/** Whether a text names one of the five outcomes a gate presents. */
export function isGateOutcome(text: string): text is GateOutcome {
  return Object.hasOwn(GATE_TEXT, text);
}

/** Whether a text names one of the four states `missingRequired` reports. */
export function isRequiredStatus(text: string): text is RequiredStatus {
  return Object.hasOwn(REQUIRED_TEXT, text);
}
