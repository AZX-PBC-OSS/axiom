// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { FormProvider, seededIdFactory, useFieldArray, useWizard } from '@azx-pbc/axiom-react';
import type { CompiledField } from '@azx-pbc/axiom-runtime';
import { admitFixture, FIXTURES } from '@azx-pbc/example-shared/fixtures';
import type { AdmittedFixture } from '@azx-pbc/example-shared/fixtures';
import { RenderedForm } from '@azx-pbc/axiom-web';

/**
 * The row list is keyed by row identity, proven in the DOM rather than by values.
 *
 * A list keyed by index reuses the element at a position, so a reorder moves the *data* through
 * static nodes: focus stays in the box for whatever row now sits there, and an insertion in the
 * middle can repaint a later row's node instead of mounting a new one. Assertions on values cannot
 * see that, because the values are right either way. These cases therefore compare element
 * identity across the reorder and the insertion, and check that focus never leaves the control
 * the user was in.
 *
 * The rows come from `RenderedForm`, the production DOM adapter, not a test list: the key under
 * test is the one the host paints. The reorder is driven through `useFieldArray`, the same
 * operation a host's move button calls.
 */

afterEach(cleanup);

const RECORDS = '[data-records="f_measures"]';
const ROWS = `${RECORDS} [data-row]`;

function homeInspection(): AdmittedFixture {
  const source = FIXTURES.find((fixture) => fixture.name === 'home-inspection');
  if (source === undefined) throw new Error('no home-inspection fixture');
  const admitted = admitFixture(source);
  if (admitted.kind !== 'ready') throw new Error('home-inspection was not admitted');
  return admitted;
}

/** The browser host's own access decision: this form is editable, members included. */
function editableAccess(
  fields: readonly CompiledField[],
): readonly { readonly fieldId: string; readonly access: 'read_write' }[] {
  const entries: { fieldId: string; access: 'read_write' }[] = [];
  const visit = (declarations: readonly CompiledField[]): void => {
    for (const field of declarations) {
      entries.push({ fieldId: field.fieldId, access: 'read_write' });
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(fields);
  return entries;
}

/** The operations a host's own row controls call, exposed as buttons for this test. */
function RowControls({ fieldId }: { readonly fieldId: string }): ReactElement {
  const list = useFieldArray(fieldId);
  return (
    <div>
      <button type="button" onClick={() => list.move(0, 1)}>
        Move first row down
      </button>
      <button
        type="button"
        onClick={() => list.insert(1, { f_measure_label: 'middle', f_measure_value: '10' })}
      >
        Insert middle row
      </button>
    </div>
  );
}

/**
 * The adapter with the session's own cursor.
 *
 * This case is about row identity, not navigation: the measures list lives on a page a
 * partially-filled record cannot reach with Next, so the test places the cursor on that page
 * through the same session API a host's own navigation calls. The cursor is session-owned now,
 * so this is the one control that moves it.
 */
function WizardRenderedForm({
  fields,
}: {
  readonly fields: readonly CompiledField[];
}): ReactElement {
  const wizard = useWizard();
  return (
    <>
      <RenderedForm fields={fields} translate={(key) => key} />
      <button type="button" data-measure-step="" onClick={() => wizard.setStepId('step_measures')}>
        Measure rows
      </button>
    </>
  );
}

function mount(): void {
  const fixture = homeInspection();
  // Only the rows this case exercises: the list paints regardless of which other fields a record
  // holds, and a literal of the wire shape needs no boundary read here.
  const initialValues = {
    f_measures: [
      { f_measure_label: 'kitchen', f_measure_value: '13.25' },
      { f_measure_label: 'garage', f_measure_value: '12' },
    ],
  };
  render(
    <FormProvider
      compiled={fixture.artifact}
      initialValues={initialValues}
      env={{ ...fixture.vector.env, lookup: fixture.store }}
      access={editableAccess(fixture.artifact.fields)}
      idFactory={seededIdFactory('row-dom-identity')}
      context={fixture.vector.input.context ?? {}}
    >
      <WizardRenderedForm fields={fixture.artifact.fields} />
      <RowControls fieldId="f_measures" />
    </FormProvider>,
  );
  // The measures list is on its own page; place the session's cursor there.
  fireEvent.click(screen.getByRole('button', { name: 'Measure rows' }));
}

/** Every row element, in painted order. */
function rows(): readonly HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(ROWS)];
}

/** One row's element, by the natural key the record holds. */
function rowNode(rowKey: string): HTMLElement {
  const node = document.querySelector<HTMLElement>(`${RECORDS} [data-row="${rowKey}"]`);
  if (node === null) throw new Error(`row ${rowKey} is not painted`);
  return node;
}

/** The first text box inside a row, focused, so a move can be tracked by the element itself. */
function focusFirstControl(row: HTMLElement): HTMLInputElement {
  const input = row.querySelector('input');
  if (!(input instanceof HTMLInputElement)) throw new Error('the row has no input');
  input.focus();
  expect(document.activeElement).toBe(input);
  return input;
}

describe('the row list across a reorder', () => {
  it('moves the surviving row elements and keeps focus in the same input', () => {
    mount();
    const kitchen = rowNode('kitchen');
    const garage = rowNode('garage');
    const focused = focusFirstControl(kitchen);

    fireEvent.click(screen.getByRole('button', { name: 'Move first row down' }));

    // The data moved; the nodes did not. An index key would leave `kitchen`'s element at position
    // zero and paint `garage` into it, so `rowNode('kitchen')` would be a different element.
    const after = rows();
    expect(after[0]).toBe(garage);
    expect(after[1]).toBe(kitchen);
    expect(rowNode('kitchen')).toBe(kitchen);
    expect(rowNode('garage')).toBe(garage);
    // Focus followed the row rather than staying at the position.
    expect(document.activeElement).toBe(focused);
    expect(kitchen.contains(focused)).toBe(true);
  });

  it('inserts in the middle without recreating the rows on either side', () => {
    mount();
    const kitchen = rowNode('kitchen');
    const garage = rowNode('garage');
    const focused = focusFirstControl(kitchen);

    fireEvent.click(screen.getByRole('button', { name: 'Insert middle row' }));

    const after = rows();
    expect(after).toHaveLength(3);
    expect(after[0]).toBe(kitchen);
    expect(after[1]?.getAttribute('data-row')).toBe('middle');
    expect(after[2]).toBe(garage);
    expect(document.activeElement).toBe(focused);
  });
});

/** One row's Remove action, the way a pointer reaches it. */
function removeRow(row: HTMLElement): void {
  fireEvent.click(within(row).getByRole('button', { name: /Remove row/u }));
}

/**
 * Renaming a row is an edit inside the row, and the row keeps its place in the reader's work.
 *
 * The key cell is where the row's address is authored: every keystroke in it commits a new row
 * key, and every control in the row binds under that key. The row the reader is in is still the
 * row they are in, so the element is the same element, the caret is in the same cell, and a
 * removal elsewhere returns them to that cell rather than to a row that no longer exists under
 * the key it was focused with.
 */
describe('a row renamed in place', () => {
  it('keeps the row and its caret while its own key is edited', () => {
    mount();
    const kitchen = rowNode('kitchen');
    const input = focusFirstControl(kitchen);

    for (const value of ['kitchen 2', 'kitchen 2 a']) {
      fireEvent.change(input, { target: { value } });
      expect(rowNode(value)).toBe(kitchen);
      expect(document.activeElement).toBe(input);
      // The row's committed key is what `data-row` states, and it is the key just typed.
      expect(kitchen.getAttribute('data-row')).toBe(value);
    }
    expect(rows()).toHaveLength(2);
  });

  it('returns focus to the renamed row when a sibling is removed', () => {
    mount();
    const kitchen = rowNode('kitchen');
    const garage = rowNode('garage');
    const input = focusFirstControl(kitchen);
    fireEvent.change(input, { target: { value: 'garden' } });
    expect(rowNode('garden')).toBe(kitchen);

    // Removing the row the reader is *not* in leaves them where they were working: the row they
    // renamed, found by its mounted identity rather than by the key it was focused under.
    removeRow(garage);

    expect(rows()).toHaveLength(1);
    expect(document.activeElement).toBe(input);
    expect(kitchen.contains(document.activeElement)).toBe(true);
  });

  it('leaves focus on the surviving row when the renamed row itself is removed', () => {
    mount();
    const kitchen = rowNode('kitchen');
    const garage = rowNode('garage');
    const input = focusFirstControl(kitchen);
    fireEvent.change(input, { target: { value: 'garden' } });
    expect(document.activeElement).toBe(input);

    // The reader removes the row they are in: that control is gone, so focus moves into the list
    // that remains rather than falling to the body.
    removeRow(kitchen);

    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toBe(garage);
    expect(document.activeElement).not.toBe(document.body);
    expect(garage.contains(document.activeElement)).toBe(true);
  });
});
