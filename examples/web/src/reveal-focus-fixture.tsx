import { FormProvider, useFormatMessage, useForm } from '@azx-pbc/axiom-react';
import type { AccessOverlay } from '@azx-pbc/axiom-runtime';
import { ErrorSummary, FormCopyContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import type { ControlComponentProps } from '@azx-pbc/axiom-web';
import { readArtifact } from '@azx-pbc/example-shared/fixtures';
import { useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import revealFocusArtifact from './fixtures/reveal-focus.artifact.json';
import { LocaleShell } from './locale-shell';

/**
 * The reveal focus fixture, reached via `/?fixture=reveal-focus`.
 *
 * Every control is painted by a host `ControlComponents` slot the way a consumer's own would be:
 * a wrapper `<div>` carries the binding's id (`controlId`) and holds the real control inside it,
 * so the element a summary link names is a container the browser cannot focus. The page exists
 * for the reveal lane (`e2e/validation-feedback.spec.ts`), which proves in a real browser where
 * focus lands when a summary link names such a wrapper, a collapsed section holds one, or a
 * refused submit has nothing inside the first failure to move to.
 */

const artifact = readArtifact(revealFocusArtifact, 'reveal-focus.artifact.json');

const ACCESS: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_write',
  rules: [],
};

const CONTEXT: Readonly<Record<string, unknown>> = {};

/**
 * The text slot, branched on the binding: one wrapper the reveal can only cross, one it can
 * enter, and one that holds nothing a reveal could focus at all.
 */
function RevealTextSlot(props: ControlComponentProps): ReactElement {
  const value = typeof props.value === 'string' ? props.value : '';
  const entry = (
    <input
      aria-labelledby={`${props.controlId}-label`}
      value={value}
      onChange={(event) => props.setValue(event.target.value)}
    />
  );
  if (props.field.fieldId === 'f_reference') {
    // The plain container is the only thing this slot paints: a refusal that names it has
    // nothing inside to move focus to, which is the state the summary's own fallback answers.
    return (
      <div id={props.controlId}>
        <p>The reference is stated by the office that raised the visit.</p>
      </div>
    );
  }
  if (props.field.fieldId === 'f_brief') {
    return (
      <div id={props.controlId}>
        {/* One sibling per rule a browser and the reveal must agree on, each standing between
            the wrapper and the entry: a disabled control, a [hidden] branch, a display: none
            branch, a visibility: hidden entry, an inert subtree, an aria-hidden subtree and a
            disabled fieldset. The closed disclosure below also holds a control the walk must
            skip before it can land on the entry. */}
        <button type="button" disabled>
          Unavailable action
        </button>
        <div hidden>
          <input aria-label="Hidden branch" />
        </div>
        <div style={{ display: 'none' }}>
          <input aria-label="Display none branch" />
        </div>
        <input style={{ visibility: 'hidden' }} aria-label="Invisible entry" />
        <div inert>
          <input aria-label="Inert branch" />
        </div>
        <div aria-hidden="true">
          <input aria-label="Hidden from readers branch" />
        </div>
        <fieldset disabled>
          <legend>Unavailable group</legend>
          <input aria-label="Disabled group entry" />
        </fieldset>
        {/* Negative tab stops keep the disclosure and its summary behind the entry without
            hiding the control inside the closed disclosure from this check. */}
        <details tabIndex={-1}>
          <summary tabIndex={-1}>Closed disclosure</summary>
          <input aria-label="Closed disclosure entry" />
        </details>
        {entry}
      </div>
    );
  }
  return <div id={props.controlId}>{entry}</div>;
}

/**
 * The radio slot: a group whose tab stop sits after a programmatically focusable sibling.
 *
 * The adapter keeps painting the group's own label above a host slot and gives that label the
 * `-label` id, so the group is named by it rather than by a second label painted inside.
 */
function RevealRadioSlot(props: ControlComponentProps): ReactElement {
  const translate = useFormatMessage(props.locale);
  return (
    <div id={props.controlId} role="radiogroup" aria-labelledby={`${props.controlId}-label`}>
      <button type="button" tabIndex={-1}>
        Not the tab stop
      </button>
      {(props.options ?? []).map((option) => (
        <label key={String(option.code)}>
          <input
            type="radio"
            name="reveal-channel"
            value={String(option.code)}
            checked={props.value === option.code}
            onChange={() => props.setValue(option.code)}
          />
          {translate(option.labelKey)}
        </label>
      ))}
    </div>
  );
}

/** The submit a reader presses; a record with unanswered fields is refused by the runtime. */
function FixtureSubmit(): ReactElement {
  const form = useForm();
  const [submitted, setSubmitted] = useState(false);
  return (
    <>
      <button
        type="button"
        data-fixture-submit=""
        onClick={() => void form.handleSubmit(() => setSubmitted(true))}
      >
        Submit
      </button>
      {submitted ? (
        <p role="status" data-fixture-submitted="">
          Submitted
        </p>
      ) : null}
    </>
  );
}

export function RevealFocusFixture(): ReactElement {
  const copy = useMemo(() => formCopy('en'), []);
  return (
    <main>
      <FormCopyContext.Provider value={copy}>
        <FormProvider
          compiled={artifact}
          initialValues={{}}
          overlay={ACCESS}
          showErrors="always"
          idPrefix="reveal"
          context={CONTEXT}
        >
          <LocaleShell locale="en">
            <RevealFocusFixtureBody />
          </LocaleShell>
        </FormProvider>
      </FormCopyContext.Provider>
    </main>
  );
}

function RevealFocusFixtureBody(): ReactElement {
  const translate = useFormatMessage('en');
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <h1>{translate('fixture.reveal.title')}</h1>
      <FixtureSubmit />
      <ErrorSummary fields={artifact.fields} translate={translate} />
      <RenderedForm
        fields={artifact.fields}
        translate={translate}
        components={{ text: RevealTextSlot, radio: RevealRadioSlot }}
      />
    </form>
  );
}
