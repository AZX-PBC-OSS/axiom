// @vitest-environment jsdom
import { FormProvider, seededIdFactory, useWizard } from '@azx-pbc/axiom-react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CompiledField } from '@azx-pbc/axiom-runtime';
import { FIXTURES } from '@azx-pbc/example-shared/fixtures';
import { admitFixture } from '@azx-pbc/example-shared/fixtures';
import type { AdmittedFixture } from '@azx-pbc/example-shared/fixtures';
import { RenderedForm } from '@azx-pbc/axiom-web';
import { App } from '../App';
import { openFixture } from './open-fixture';

/**
 * A repeating record's row identity survives a step change.
 *
 * A wizard unmounts the step it is not painting, so any counter a row list keeps in its own
 * state starts again from its first value when the step is painted a second time. The natural
 * key a host supplies must therefore be derived from the rows the record currently holds: the
 * engine refuses `ROW_KEY_DUPLICATE`, and a refusal thrown from the handler leaves the counter
 * where it was and every later click refused too.
 */

beforeEach(() => {
  // The workspace restores a draft on open. Every case below starts from the committed fixture,
  // not from the draft a case the shuffle drew before it left behind.
  globalThis.localStorage.clear();
});

afterEach(cleanup);

function homeInspection(): ReturnType<typeof admitFixture> {
  const source = FIXTURES.find((fixture) => fixture.name === 'home-inspection');
  if (source === undefined) throw new Error('no home-inspection fixture');
  return admitFixture(source);
}

/** The browser host's own access decision: this form is editable, members included. */
function editableAccess(
  fixture: AdmittedFixture,
): readonly { readonly fieldId: string; readonly access: 'read_write' }[] {
  const entries: { fieldId: string; access: 'read_write' }[] = [];
  const visit = (fields: readonly CompiledField[]): void => {
    for (const field of fields) {
      entries.push({ fieldId: field.fieldId, access: 'read_write' });
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(fixture.artifact.fields);
  return entries;
}

const rowKeys = (): readonly string[] =>
  [...document.querySelectorAll('[data-records="f_measures"] [data-row]')].map(
    (row) => row.getAttribute('data-row') ?? '',
  );

const rowsStatus = (): string => document.querySelector('[data-rows-status]')?.textContent ?? '';

/**
 * The wizard body with the host's own cursor and footer, which is what a render tree without a
 * workspace would otherwise lack: a page ahead is reached with Next, never a forward jump.
 */
function WizardRenderedForm({
  fields,
}: {
  readonly fields: readonly CompiledField[];
}): React.ReactElement {
  const wizard = useWizard();
  return (
    <>
      <RenderedForm fields={fields} translate={(key) => key} />
      <button type="button" data-wizard-next="" onClick={() => wizard.next()}>
        Next
      </button>
      <button type="button" data-measure-step="" onClick={() => wizard.setStepId('step_measures')}>
        Measure rows
      </button>
    </>
  );
}

const goToStep = (name: string): void => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const target = [...document.querySelectorAll<HTMLElement>('[data-stepper-step]')].find(
      (candidate) => (candidate.textContent ?? '').includes(name),
    );
    if (target === undefined) throw new Error(`no ${name} step`);
    if (target.dataset['stepState'] === 'current') return;
    if (target.tagName === 'BUTTON') {
      fireEvent.click(target);
      return;
    }
    const next = document.querySelector<HTMLElement>('[data-wizard-next]');
    if (next === null) throw new Error(`no Next control to reach ${name}`);
    fireEvent.click(next);
  }
  throw new Error(`the wizard could not reach ${name}`);
};

describe('a wizard row list across a step change', () => {
  it('adds a row on the second visit with a key the record still holds', () => {
    render(<App />);
    openFixture('home-inspection');
    goToStep('Measures');

    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    expect(rowKeys()).toHaveLength(3);

    goToStep('Safety checks');
    goToStep('Measures');

    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    const keys = rowKeys();
    expect(keys).toHaveLength(4);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.filter((key) => key.startsWith('row_'))).toHaveLength(2);
  });

  it('derives a free key when the record already holds the counter’s first choice', () => {
    // A record may be hydrated with a row already called `row_1`. A host that starts counting
    // at one again appends a duplicate and the engine refuses it.
    const fixture = homeInspection();
    if (fixture.kind !== 'ready') throw new Error('home-inspection was not admitted');
    render(
      <FormProvider
        compiled={fixture.artifact}
        initialValues={{
          f_measures: [{ f_measure_label: 'row_1' }, { f_measure_label: 'row_2' }],
        }}
        access={editableAccess(fixture)}
        idFactory={seededIdFactory('home-inspection')}
      >
        <WizardRenderedForm fields={fixture.artifact.fields} />
      </FormProvider>,
    );
    // The measures page cannot be reached with Next from this partially-filled record, so the
    // case places the session cursor there directly and then exercises the free-key property.
    fireEvent.click(screen.getByRole('button', { name: 'Measure rows' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    const keys = rowKeys();
    expect(keys).toHaveLength(4);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('removing a row', () => {
  it('moves focus to the next row and announces the count', async () => {
    render(<App />);
    openFixture('home-inspection');
    goToStep('Measures');

    const kitchen = screen.getByRole('button', { name: 'Remove row kitchen' });
    kitchen.focus();
    fireEvent.click(kitchen);

    const garage = await screen.findByRole('button', { name: 'Remove row garage' });
    await waitFor(() => expect(document.activeElement).toBe(garage));
    expect(rowsStatus()).toBe('Row removed. 1 row remains.');

    fireEvent.click(garage);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add row' })),
    );
    expect(rowsStatus()).toBe('Row removed. No rows remain.');
  });
});
