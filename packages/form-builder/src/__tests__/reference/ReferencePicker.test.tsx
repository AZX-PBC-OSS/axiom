// @vitest-environment jsdom
import { useState } from 'react';
import type { ReactElement } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ValidationEditor } from '@azx-pbc/axiom-form-builder';
import type { ValidationDraft } from '@azx-pbc/axiom-form-builder';
import { CONTEXT } from '../rules/fixtures.js';

afterEach(cleanup);

function Harness(): ReactElement {
  const [value, setValue] = useState<ValidationDraft>({
    fieldId: 'f_total_area_sqm',
    operator: 'equals',
    operand: { kind: 'field', fieldId: '' },
  });
  return <ValidationEditor value={value} context={CONTEXT} onChange={setValue} />;
}

describe('ReferencePicker through the validation editor', () => {
  it('picks a field by its label and the emitted expression names its declared id', () => {
    render(<Harness />);

    const search = screen.getByRole('combobox', {
      name: /Choose the question to compare with/,
    });
    fireEvent.focus(search);
    const list = screen.getByRole('listbox');

    // The row leads with the label and the short token; the declared id is not shown.
    expect(within(list).getByText('Minimum area')).toBeTruthy();
    expect(within(list).getByText('$F11')).toBeTruthy();
    expect(within(list).queryByText('f_min_area')).toBeNull();

    fireEvent.click(screen.getByTitle('Insert Minimum area'));

    const expression = screen.getByText('f_total_area_sqm == f_min_area');
    expect(expression).toBeTruthy();
    expect(expression.textContent?.includes('$F11')).toBe(false);
  });
});
