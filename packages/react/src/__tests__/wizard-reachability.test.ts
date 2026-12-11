import { describe, expect, it } from 'vitest';
import { isReachableWizardStep } from '@azx-pbc/axiom-react';
import type { StepStatus, WizardStep } from '@azx-pbc/axiom-react';

/** One visible checkpoint, positioned and counted the way `useWizard` publishes it. */
function step(stepId: string, index: number, status: StepStatus, problemCount = 0): WizardStep {
  return { stepId, titleKey: `step.${stepId}`, index, status, problemCount };
}

describe('isReachableWizardStep', () => {
  it('refuses a target the flow does not show', () => {
    const steps = [step('s_details', 0, 'current'), step('s_verify', 1, 'unvisited')];
    expect(isReachableWizardStep(steps, 's_hidden')).toBe(false);
    expect(isReachableWizardStep([], 's_details')).toBe(false);
  });

  it('allows the step the reader is on, even while it has problems', () => {
    const steps = [step('s_details', 0, 'current', 2), step('s_verify', 1, 'unvisited')];
    expect(isReachableWizardStep(steps, 's_details')).toBe(true);
  });

  it('allows a step the reader has already left', () => {
    const steps = [
      step('s_details', 0, 'complete'),
      step('s_verify', 1, 'current'),
      step('s_confirm', 2, 'unvisited'),
    ];
    expect(isReachableWizardStep(steps, 's_details')).toBe(true);
  });

  it('allows a previously visited step that still has problems', () => {
    const steps = [step('s_details', 0, 'blocked', 1), step('s_verify', 1, 'current')];
    expect(isReachableWizardStep(steps, 's_details')).toBe(true);
  });

  it('allows an unvisited step whose predecessors are all clean', () => {
    const steps = [
      step('s_details', 0, 'complete'),
      step('s_verify', 1, 'complete'),
      step('s_confirm', 2, 'unvisited'),
    ];
    expect(isReachableWizardStep(steps, 's_confirm')).toBe(true);
  });

  it('refuses an unvisited step behind a predecessor that still has a problem', () => {
    const steps = [
      step('s_details', 0, 'complete'),
      step('s_verify', 1, 'unvisited', 1),
      step('s_confirm', 2, 'unvisited'),
    ];
    expect(isReachableWizardStep(steps, 's_confirm')).toBe(false);
    // The predecessor itself is the page the reader has to answer, so it stays reachable.
    expect(isReachableWizardStep(steps, 's_verify')).toBe(true);
  });

  it('never reads a step after the target', () => {
    // The next page's problems are not a reason to refuse a move to this one.
    const steps = [step('s_details', 0, 'unvisited'), step('s_verify', 1, 'unvisited', 3)];
    expect(isReachableWizardStep(steps, 's_details')).toBe(true);
  });
});
