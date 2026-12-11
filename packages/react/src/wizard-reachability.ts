import type { WizardStep } from './useWizard.js';

/**
 * Whether a wizard step may be navigated to directly from an error summary or a focus helper.
 *
 * A step the reader has already reached is always reachable: it is behind them, and a problem on
 * it is what the summary is pointing at. An unvisited step is reachable only when every step
 * before it is clean, because stepping over a page that still has a problem would hide the answer
 * the reader has to give first. A target that is not among the visible steps names nothing this
 * flow can move to, so it answers `false` rather than falling through to a move that would not
 * happen.
 *
 * The rule is stated once here because both renderers move the cursor with it, and a summary that
 * navigated on the browser and refused on the device would be one behaviour with two spellings.
 */
export function isReachableWizardStep(steps: readonly WizardStep[], targetStepId: string): boolean {
  const target = steps.find((step) => step.stepId === targetStepId);
  if (target === undefined) return false;
  if (target.status !== 'unvisited') return true;
  return steps.slice(0, target.index).every((step) => step.problemCount === 0);
}
