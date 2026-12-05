import {
  FormProvider,
  fieldDomId,
  seededIdFactory,
  useFormHandle,
  useFormState,
  useFormatMessage,
  useIdPrefix,
  useWizard,
} from '@azx-pbc/axiom-react';
import { fieldKey } from '@azx-pbc/axiom-runtime';
import type { AccessOverlay, EvaluationEnv, WireValue } from '@azx-pbc/axiom-runtime';
import { ErrorSummary, FormCopyContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import type { ReactElement } from 'react';
import { useEffect, useRef, useState } from 'react';
import artifactJson from './fixtures/checkpoint.artifact.json';
import { readArtifact } from '@azx-pbc/example-shared/fixtures';
import { LocaleShell } from './locale-shell';

/**
 * The checkpoint fixture: a compiled wizard whose first page has a required value and a numeric
 * rule, whose second page is untouched, and whose hidden page sits between the second and the
 * last.
 *
 * It exists so the browser lane can prove the checkpoint facts — a refused Next, the visible
 * count, the heading focus and the skip of a hidden page — on one real compiled artifact. The
 * page is not a product screen and is not served by the API: like the layout fixture it is reached
 * with `?fixture=checkpoints`.
 */

const artifact = readArtifact(artifactJson, 'checkpoint.artifact.json');

/** Every field is writable; this fixture exercises navigation, not authorisation. */
const ACCESS: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_write',
  rules: [],
};

const VALUES: Readonly<Record<string, WireValue>> = {};
const CONTEXT: Readonly<Record<string, unknown>> = {};
const ENV: EvaluationEnv = { recordDate: '2026-09-01' };

export function CheckpointFixture(): ReactElement {
  return (
    <FormCopyContext.Provider value={formCopy('en')}>
      <FormProvider
        compiled={artifact}
        initialValues={VALUES}
        idFactory={seededIdFactory(artifact.schemaId)}
        overlay={ACCESS}
        showErrors="touched"
        context={CONTEXT}
        env={ENV}
      >
        <LocaleShell locale="en">
          <form
            onSubmit={(event) => {
              event.preventDefault();
            }}
          >
            <CheckpointBody />
          </form>
        </LocaleShell>
      </FormProvider>
    </FormCopyContext.Provider>
  );
}

function CheckpointBody(): ReactElement {
  const wizard = useWizard();
  const summary = useFormState();
  const form = useFormHandle();
  const translate = useFormatMessage('en');
  const idPrefix = useIdPrefix();
  const [refusals, setRefusals] = useState(0);
  const checkpoint = wizard.steps.find((step) => step.stepId === wizard.stepId);
  const problemCount = checkpoint?.problemCount ?? wizard.blockedBy.length;
  const last = wizard.steps[wizard.steps.length - 1]?.stepId === wizard.stepId;
  const refused = refusals > 0 && !wizard.canAdvance;
  // A refused Next moves the reader to the page's own summary, and the summary is painted by
  // the reveal that refuses the page — a commit that has not happened when the click handler
  // runs. The intent is therefore recorded and acted on after the paint, in an effect below.
  // `ErrorSummary`'s own post-submit effect focuses the first invalid control, so letting this
  // one land afterwards is what keeps a navigation refusal on the announcement while a refused
  // submit still goes straight to the control that needs the reader.
  const focusSummaryOnPaint = useRef(false);
  const refuse = (): void => {
    setRefusals((count) => count + 1);
    // A refused Next is an attempt to move on, and it reveals the same problems a refused
    // submit does: the session's reveal policy is `touched`, so a required value nobody has
    // visited yet would otherwise leave the reader with a count and no sentence. `handleSubmit`
    // is the public attempt door — with a blocked record it marks the blocking bindings and
    // calls the invalid arm without submitting anything.
    focusSummaryOnPaint.current = true;
    void form.handleSubmit(() => undefined);
  };
  useEffect(() => {
    if (!focusSummaryOnPaint.current) return;
    focusSummaryOnPaint.current = false;
    const summaryElement = document.querySelector<HTMLElement>('[data-error-summary]');
    if (summaryElement !== null) {
      summaryElement.focus();
      return;
    }
    const invalid = document.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (invalid !== null) {
      invalid.focus();
      return;
    }
    const firstField = wizard.blockedBy.find((problem) => problem.kind === 'field');
    if (firstField?.kind !== 'field') return;
    const { fieldId } = firstField.blocker;
    const rowKey = 'rowKey' in firstField.blocker ? firstField.blocker.rowKey : undefined;
    const binding = rowKey === undefined ? fieldKey({ fieldId }) : fieldKey({ fieldId, rowKey });
    document.getElementById(fieldDomId(idPrefix, binding))?.focus();
  });
  return (
    <>
      <h1>{translate('checkpoint.title')}</h1>
      <ErrorSummary fields={artifact.fields} translate={translate} />
      <RenderedForm fields={artifact.fields} translate={translate} />
      <div className="action-bar" data-action-bar="">
        <div className="action-bar__actions">
          {wizard.stepId !== undefined && wizard.steps[0]?.stepId !== wizard.stepId ? (
            <button
              type="button"
              data-wizard-back=""
              onClick={() => {
                setRefusals(0);
                wizard.previous();
              }}
            >
              Back
            </button>
          ) : null}
          {last ? (
            <button type="submit" data-wizard-submit="">
              Submit
            </button>
          ) : (
            <button
              type="button"
              data-wizard-next=""
              data-step-can-advance={String(wizard.canAdvance)}
              {...(refused ? { 'aria-describedby': 'step-next-reason' } : {})}
              onClick={() => {
                if (!wizard.canAdvance) {
                  refuse();
                  return;
                }
                setRefusals(0);
                wizard.next();
              }}
            >
              Next
            </button>
          )}
        </div>
        {refused ? (
          <p id="step-next-reason" className="action-bar__reason" role="status">
            {problemCount === 1
              ? '1 problem on this page; fix it to continue.'
              : `${String(problemCount)} problems on this page; fix them to continue.`}
          </p>
        ) : null}
        <p role="status" data-fixture-verdict={summary.verdict}>
          {summary.verdict}
        </p>
      </div>
    </>
  );
}
