import type { Outcome, ScreenOutcome } from '../../model/types.js';

/**
 * The five screen states in their precedence, highest first: `UNKNOWN` > `DEFERRED` >
 * `SCREEN_FAIL` > `SCREEN_REFER` > `SCREEN_PASS`. The undecided states outrank every decided
 * one, and a failure always beats a referral.
 */
const SCREEN_RANK: Readonly<Record<ScreenOutcome, number>> = {
  UNKNOWN: 4,
  DEFERRED: 3,
  SCREEN_FAIL: 2,
  SCREEN_REFER: 1,
  SCREEN_PASS: 0,
};

/** A base outcome as the screen state it decides. */
function screenState(outcome: Outcome): ScreenOutcome {
  switch (outcome) {
    case 'PASS':
      return 'SCREEN_PASS';
    case 'FAIL':
      return 'SCREEN_FAIL';
    case 'UNKNOWN':
    case 'DEFERRED':
      return outcome;
  }
}

/**
 * A screen's five-state outcome from its base expression and its `referWhen` condition.
 *
 * `referWhen` is a condition, not a decision: it either holds (`PASS`, producing
 * `SCREEN_REFER`), is undecided (`UNKNOWN`/`DEFERRED`, contributing that state), or does not
 * hold (`FAIL`, contributing nothing). The winner is the highest-ranked state, so a base
 * failure stays `SCREEN_FAIL` even when the record also needs review, and an undecided screen
 * is never promoted to a pass.
 */
export function foldScreen(base: Outcome, refer: Outcome): ScreenOutcome {
  const baseState = screenState(base);
  if (refer === 'FAIL') return baseState;
  const referState: ScreenOutcome = refer === 'PASS' ? 'SCREEN_REFER' : refer;
  return SCREEN_RANK[referState] > SCREEN_RANK[baseState] ? referState : baseState;
}

/**
 * The rule status a screen outcome reports. `SCREEN_REFER` is a decision that the record needs a
 * human, so it is not `PASS`; both non-pass decided outcomes report `FAIL`, and the two
 * undecided states keep their own outcome.
 */
export function screenStatus(outcome: ScreenOutcome): Outcome {
  switch (outcome) {
    case 'SCREEN_PASS':
      return 'PASS';
    case 'SCREEN_FAIL':
    case 'SCREEN_REFER':
      return 'FAIL';
    case 'UNKNOWN':
    case 'DEFERRED':
      return outcome;
  }
}
