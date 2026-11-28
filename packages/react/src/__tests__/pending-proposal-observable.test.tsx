// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { FormProvider } from '../FormProvider.js';
import { useField } from '../useField.js';
import { useForm } from '../useForm.js';
import { useFormState } from '../useFormState.js';
import type { WriteProposal } from '../store/proposals.js';
import { PENDING_ACCESS, PENDING_SCHEMA, PENDING_VALUES } from './pending-proposal-fixture.js';

afterEach(cleanup);

/**
 * The full proposal the last `onWriteProposed` delivered.
 *
 * `summary.pendingProposal` is a value-free projection, so the proposal a host applies or
 * discards is the one the callback delivered (or `form.propose` returned), never the summary.
 */
let delivered: WriteProposal | undefined;

/**
 * The pending proposal is one observable, not a second write door.
 *
 * A host reads `useFormState().pendingProposal` to state that a change is waiting, disable the
 * submit it would pre-empt and offer a cancel. That member is a value-free projection, so the
 * proposal the host answers is the one `onWriteProposed` delivered. These cases drive that
 * surface through the roles and names a keyboard or screen-reader user meets, not through the
 * store's internals.
 */

function PlanControl(): ReactElement {
  const field = useField('f_plan');
  return (
    <input
      aria-label="plan"
      value={typeof field.value === 'string' ? field.value : ''}
      onChange={(event) => field.setValue(event.target.value)}
    />
  );
}

function Confirmation(): ReactElement {
  const summary = useFormState();
  const form = useForm();
  // The summary states that a confirmation waits and which binding it edits; the proposal to
  // answer is the one `onWriteProposed` delivered.
  const pending = summary.pendingProposal;
  return (
    <section aria-label="Confirmation">
      <p role="status">{pending === undefined ? 'no proposal' : 'awaiting confirmation'}</p>
      <button
        type="button"
        disabled={pending === undefined}
        onClick={() => {
          if (delivered !== undefined) form.applyProposal(delivered);
        }}
      >
        Accept change
      </button>
      <button
        type="button"
        disabled={pending === undefined}
        onClick={() => {
          if (delivered !== undefined) form.discardProposal(delivered);
        }}
      >
        Cancel change
      </button>
      <button type="button" onClick={() => form.reset()}>
        Reset form
      </button>
      <button type="button" disabled={pending !== undefined}>
        Submit
      </button>
    </section>
  );
}

function renderForm(): void {
  delivered = undefined;
  render(
    <FormProvider
      compiled={PENDING_SCHEMA}
      initialValues={PENDING_VALUES}
      access={PENDING_ACCESS}
      onWriteProposed={(proposal) => {
        delivered = proposal;
      }}
    >
      <PlanControl />
      <Confirmation />
    </FormProvider>,
  );
}

function planInput(): HTMLInputElement {
  return screen.getByLabelText('plan', { selector: 'input' });
}

function statusText(): string {
  return screen.getByRole('status').textContent ?? '';
}

function button(name: string): HTMLButtonElement {
  const control = screen.getByRole('button', { name });
  if (!(control instanceof HTMLButtonElement)) {
    throw new Error(`the ${name} control is not a button`);
  }
  return control;
}

function stagePlan(code: string): void {
  act(() => {
    fireEvent.change(planInput(), { target: { value: code } });
  });
}

describe('the pending proposal a host renders', () => {
  it('states the confirmation, disables submit and clears on cancel', () => {
    renderForm();
    expect(statusText()).toBe('no proposal');
    expect(button('Submit').disabled).toBe(false);

    stagePlan('gold');
    expect(statusText()).toBe('awaiting confirmation');
    expect(button('Submit').disabled).toBe(true);
    expect(button('Accept change').disabled).toBe(false);
    expect(button('Cancel change').disabled).toBe(false);

    act(() => {
      fireEvent.click(button('Cancel change'));
    });

    // Declining writes nothing: the control paints the committed value and the form is no longer
    // waiting on an answer.
    expect(statusText()).toBe('no proposal');
    expect(button('Submit').disabled).toBe(false);
    expect(planInput().value).toBe('bronze');
  });

  it('commits the proposal the host accepts and clears the confirmation', () => {
    renderForm();
    stagePlan('gold');

    act(() => {
      fireEvent.click(button('Accept change'));
    });

    expect(statusText()).toBe('no proposal');
    expect(button('Submit').disabled).toBe(false);
    expect(planInput().value).toBe('gold');
  });

  it('states the newer staged write and clears on reset', () => {
    renderForm();
    stagePlan('gold');
    stagePlan('silver');
    // Both writes staged; the store holds the newer one, so the confirmation stays up.
    expect(statusText()).toBe('awaiting confirmation');

    act(() => {
      fireEvent.click(button('Reset form'));
    });

    expect(statusText()).toBe('no proposal');
    expect(button('Submit').disabled).toBe(false);
    expect(planInput().value).toBe('bronze');
  });
});
