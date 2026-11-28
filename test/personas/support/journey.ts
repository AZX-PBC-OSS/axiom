import { expect } from '@playwright/test';

/**
 * A journey budget, counted in named user intents rather than in wall-clock milliseconds.
 *
 * The persona lanes are about a person's patience, not the runner's speed. A stopwatch over a
 * browser run measures the machine and the network; it says nothing about whether the person had
 * to hunt for a control, reopen a panel, or backtrack. So each budget below is a count of steps a
 * persona takes, and each step is one thing they mean to do: open a form, type one answer, press
 * one action, translate one sentence. A step may be several DOM events, but it is one decision.
 *
 * The conversion is stated once, and deliberately generous: a deliberate phone user spends about
 * three seconds on one step (read the label, tap, type, check the result). Three minutes is
 * therefore sixty steps, and five minutes is a hundred. The counts are ceilings, not targets: a
 * journey that needs more than the ceiling has stopped being a short form for the person living
 * it, even if the browser finished in a second.
 *
 * Nothing here sleeps. The ledger only counts; every wait in the suites is on state the product
 * paints (`data-draft`, `data-pay`, a receipt, a published edition), never on a timer.
 */
export interface JourneyLedger {
  /** How many named steps have begun. */
  readonly count: number;
  /** The labels, in order, so a failure can name the step the budget was spent on. */
  readonly steps: readonly string[];
  /** Records one user intent, then performs it. */
  step<T>(label: string, action: () => Promise<T>): Promise<T>;
}

/** A fresh, empty journey ledger. */
export function createJourney(): JourneyLedger {
  const steps: string[] = [];
  return {
    get count(): number {
      return steps.length;
    },
    get steps(): readonly string[] {
      return [...steps];
    },
    async step<T>(label: string, action: () => Promise<T>): Promise<T> {
      steps.push(label);
      return action();
    },
  };
}

/**
 * The filler's ceiling: three minutes of deliberate interaction, at three seconds a step.
 *
 * The journey this bounds is the short request form: open it, answer the one question that is
 * not already answered, sign, send, read the receipt. The budget exists to catch a dead end that
 * forces the person to retry a step, not to time the browser.
 */
export const FILLER_STEP_BUDGET = 60;

/**
 * The administrator's ceiling: five minutes of deliberate building, at three seconds a step.
 *
 * The journey this bounds is the small company form: open a template, rename a question, add one
 * required check, close the publish gate's evidence, advance the edition, publish. It is the
 * build a person should be able to finish in a coffee break without a developer beside them.
 */
export const ADMIN_STEP_BUDGET = 100;

/** Fails a journey that spent more named steps than its persona's patience allows. */
export function expectWithinBudget(ledger: JourneyLedger, budget: number, who: string): void {
  expect(
    ledger.count,
    `${who} took ${String(ledger.count)} named steps (${ledger.steps.join(' → ')}); the budget is ${String(budget)}`,
  ).toBeLessThanOrEqual(budget);
  expect(ledger.count, `${who} took no steps, so the journey did not run`).toBeGreaterThan(0);
}
