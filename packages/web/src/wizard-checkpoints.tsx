import type { Wizard, WizardStep } from '@azx-pbc/axiom-react';
import type { ReactElement } from 'react';
import { useFormCopy } from './copy/context.js';

/**
 * The wizard's checkpoints, as a sequence rather than a tab bar.
 *
 * The bar is one `nav` holding an ordered list, so a reader hears "step 1 of 4" from the list
 * itself. Each checkpoint carries its own number, its title and — in text, never colour alone —
 * whether it is complete, current, blocked or not yet visited. A completed page is a button that
 * goes back; the cursor's page states `aria-current="step"` and is not interactive; a page the
 * reader has not reached is a plain label and never a control. The facts are the wizard's own
 * (`Wizard.steps`), so this component invents no readiness rule.
 */
export function WizardCheckpoints({
  wizard,
  titles,
}: {
  readonly wizard: Wizard;
  /** Resolved step titles by id, from the render tree's own translated chrome. */
  readonly titles: ReadonlyMap<string, string>;
}): ReactElement | null {
  const copy = useFormCopy();
  if (wizard.steps.length === 0) return null;
  return (
    <nav className="ax-checkpoints" aria-label={copy.stepsLabel()} data-checkpoints="">
      <ol className="ax-checkpoints__list">
        {wizard.steps.map((step) => (
          <Checkpoint
            key={step.stepId}
            step={step}
            title={titles.get(step.stepId) ?? step.titleKey}
            current={step.stepId === wizard.stepId}
            // A page the reader has reached stays reachable, wherever the cursor is: going back
            // two pages and forward one must not turn a visited page into a plain label. A page
            // never reached is the label.
            past={step.status !== 'unvisited' && step.stepId !== wizard.stepId}
            onSelect={() => {
              wizard.setStepId(step.stepId);
            }}
          />
        ))}
      </ol>
    </nav>
  );
}

function Checkpoint({
  step,
  title,
  current,
  past,
  onSelect,
}: {
  readonly step: WizardStep;
  readonly title: string;
  readonly current: boolean;
  readonly past: boolean;
  readonly onSelect: () => void;
}): ReactElement {
  const copy = useFormCopy();
  // A blocked checkpoint's visible count is its state, so it is not repeated to a screen
  // reader; the other states have no visible word of their own and carry one here.
  const stateText =
    step.status === 'current'
      ? copy.stepStateCurrent()
      : step.status === 'complete'
        ? copy.stepStateComplete()
        : step.status === 'blocked'
          ? undefined
          : copy.stepStateUnvisited();
  const content = (
    <>
      <span className="ax-checkpoint__marker" aria-hidden="true">
        {markerOf(step)}
      </span>
      <span className="ax-checkpoint__label">{title}</span>
      {stateText === undefined ? null : (
        <span className="ax-visually-hidden axiom-visually-hidden">{`, ${stateText}`}</span>
      )}
      {step.problemCount > 0 && step.status !== 'unvisited' ? (
        <span className="ax-checkpoint__count">{copy.stepStateBlocked(step.problemCount)}</span>
      ) : null}
    </>
  );
  const attributes = {
    'data-stepper-step': step.stepId,
    'data-step-state': step.status,
    'data-checkpoint-problems': String(step.problemCount),
  } as const;
  return (
    <li className="ax-checkpoint" data-checkpoint={step.stepId}>
      {current ? (
        <span className="ax-checkpoint__item" aria-current="step" {...attributes}>
          {content}
        </span>
      ) : past ? (
        <button type="button" className="ax-checkpoint__item" onClick={onSelect} {...attributes}>
          {content}
        </button>
      ) : (
        <span className="ax-checkpoint__item" {...attributes}>
          {content}
        </span>
      )}
    </li>
  );
}

/** The glyph a circle states; the number stays for a page that has no other state to show. */
function markerOf(step: WizardStep): string {
  switch (step.status) {
    case 'complete':
      return '\u2713';
    case 'blocked':
      return '!';
    case 'current':
    case 'unvisited':
      return String(step.index + 1);
  }
}
