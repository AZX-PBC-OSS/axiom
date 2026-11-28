import { useField, useFormatMessage } from '@azx-pbc/axiom-react';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useEffect, useRef, useState } from 'react';
import { declarationIn } from './form-support';
import { chromeFor } from './host-copy';
import type { AdmittedFixture } from '@azx-pbc/example-shared/fixtures';

/**
 * A live branch on the real form.
 *
 * The panel writes the controlling answer through the same binding the form paints, so the
 * section's appearance is the artifact's visibility rule deciding, not a mirror of it. The
 * "before" value is the state the session opened with; "now" is the binding's current answer.
 */

interface BranchDemo {
  readonly controllerFieldId: string;
  readonly controlledFieldId: string;
  /** A label distinct from the form control's own, so the two controls stay separately nameable. */
  readonly controllerLabel: string;
  readonly instruction: string;
}

const BRANCH_DEMOS: Readonly<Record<string, BranchDemo>> = {
  'intake-request': {
    controllerFieldId: 'f_request_kind',
    controlledFieldId: 'f_site_access',
    controllerLabel: 'Request kind',
    instruction:
      'Choose “Repair” to hide the site-access section, then “Installation” to bring it back.',
  },
  'request-info': {
    controllerFieldId: 'f_has_pet',
    controlledFieldId: 'f_pet_name',
    controllerLabel: 'Show the pet fields',
    instruction: 'Turn the pet answer off to hide the pet fields, then on to show them again.',
  },
};

export function branchDemoOf(name: string): BranchDemo | undefined {
  return BRANCH_DEMOS[name];
}

export function BranchTryIt({
  fixture,
  locale,
  demo,
}: {
  readonly fixture: AdmittedFixture;
  readonly locale: string | undefined;
  readonly demo: BranchDemo;
}): ReactElement | null {
  const translate = useFormatMessage(locale);
  const chrome = chromeFor(locale);
  const controller = useField(demo.controllerFieldId);
  const controlled = useField(demo.controlledFieldId);
  const [initialVisible] = useState(controlled.visible);
  const previousVisible = useRef(controlled.visible);
  useEffect(() => {
    if (previousVisible.current === controlled.visible) return;
    previousVisible.current = controlled.visible;
    if (controlled.visible) {
      const target = document.querySelector<HTMLElement>(
        `[data-record="${demo.controlledFieldId}"] input, [data-binding="${demo.controlledFieldId}"] input, [data-binding="${demo.controlledFieldId}"] textarea, [data-binding="${demo.controlledFieldId}"] select`,
      );
      target?.focus();
    } else {
      document.getElementById('branch-controller')?.focus();
    }
  }, [controlled.visible, demo.controlledFieldId]);
  const declaration = declarationIn(fixture.artifact.fields, demo.controllerFieldId);
  if (declaration === undefined) return null;
  const controlledDeclaration = declarationIn(fixture.artifact.fields, demo.controlledFieldId);
  const controlledLabel =
    controlledDeclaration?.labelKey === undefined
      ? demo.controlledFieldId
      : translate(controlledDeclaration.labelKey);
  const change = (value: WireValue): void => {
    if (controller.enabled) controller.setValue(value);
  };
  return (
    <section className="tryit" aria-labelledby="tryit-title" data-branch-demo="">
      <h2 id="tryit-title">{chrome.tryIt}</h2>
      <p>{demo.instruction}</p>
      <div className="control">
        {declaration.options === undefined ? (
          <label className="demo__check">
            <input
              id="branch-controller"
              type="checkbox"
              checked={controller.value === true}
              disabled={!controller.enabled}
              onChange={(event) => {
                change(event.target.checked);
              }}
            />
            {demo.controllerLabel}
          </label>
        ) : (
          <>
            <label htmlFor="branch-controller">{demo.controllerLabel}</label>
            <select
              id="branch-controller"
              value={typeof controller.value === 'string' ? controller.value : ''}
              disabled={!controller.enabled}
              onChange={(event) => {
                change(event.target.value);
              }}
            >
              {declaration.options.map((option) => (
                <option key={String(option.code)} value={String(option.code)}>
                  {translate(option.labelKey)}
                </option>
              ))}
            </select>
          </>
        )}
      </div>
      <p role="status" aria-live="polite" data-branch-status="">
        {controlled.visible
          ? `${controlledLabel} is shown for this record.`
          : `${controlledLabel} was removed from this record; the question is back in view.`}
      </p>
      <p className="tryit__state" data-branch-state={controlled.visible ? 'shown' : 'hidden'}>
        <span data-branch-before="">
          {controlledLabel}: {initialVisible ? 'shown' : 'hidden'} when you arrived
        </span>
        {' → '}
        <span data-branch-now="">{controlled.visible ? 'shown now' : 'hidden now'}</span>
      </p>
    </section>
  );
}
