// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createAuthoringStore } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { RuleBuilder, defaultRuleTemplateDraft } from '@azx-pbc/axiom-form-builder';
import type { EmittedRule, RuleTemplateDraft } from '@azx-pbc/axiom-form-builder';
import { CONTEXT } from './fixtures.js';

/**
 * The column selector of the "calculate a total" template.
 *
 * The select is controlled by the host's draft. A choice that paints in the select but never
 * reaches the draft leaves the sentence on the previous column, which is the defect this case
 * reproduces: choose `Amount`, assert the emitted expression names `f_amount`, then dispatch the
 * command the host builds from that emission into a real store.
 */

afterEach(cleanup);

/** A host-shaped wrapper: one draft, one committed rule, and the builder in between. */
function Harness(props: { readonly onEmit: (rule: EmittedRule) => void }): ReactElement {
  const [draft, setDraft] = useState<RuleTemplateDraft>(() =>
    defaultRuleTemplateDraft('calculate-total', CONTEXT),
  );
  return (
    <RuleBuilder
      value={draft}
      context={CONTEXT}
      onChange={setDraft}
      onCommit={(rule) => {
        props.onEmit(rule);
      }}
    />
  );
}

const DOCUMENT: AuthoringDocument = {
  schemaId: 'rule_builder_total',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal', labelKey: 'field.f_amount' },
    {
      fieldId: 'f_items',
      primitive: 'array',
      labelKey: 'field.f_items',
      rowKey: { mode: 'assigned' },
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text', labelKey: 'field.f_code' },
        {
          fieldId: 'f_line_total',
          primitive: 'decimal',
          control: 'decimal',
          labelKey: 'field.f_line_total',
        },
      ],
    },
  ],
  layout: [{ kind: 'field', fieldId: 'f_amount' }],
  messages: {
    'field.f_amount': { en: 'Amount' },
    'field.f_items': { en: 'Items' },
    'field.f_code': { en: 'Code' },
    'field.f_line_total': { en: 'Line total' },
  },
};

describe('calculate a total', () => {
  it('commits the chosen column into the emitted expression and the store', () => {
    let emitted: EmittedRule | undefined;
    render(<Harness onEmit={(rule) => (emitted = rule)} />);

    // The default column is the table's first; move it to the numeric one.
    fireEvent.change(screen.getByLabelText('Table'), { target: { value: 'f_items' } });
    fireEvent.change(screen.getByLabelText('Column'), { target: { value: 'f_line_total' } });

    const add = screen.getByRole('button', { name: 'Add check' });
    expect(add).toHaveProperty('disabled', false);
    fireEvent.click(add);
    expect(emitted?.expr).toBe('sum(r in f_items: r.f_line_total)');

    const store = createAuthoringStore(DOCUMENT);
    const outcome = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_total',
        kind: emitted?.kind ?? 'compute',
        scope: emitted?.scope ?? 'field',
        evaluateOn: 'client',
        expression: { mode: 'advanced', source: emitted?.expr ?? '' },
        ...(emitted?.fieldId === undefined ? {} : { fieldId: emitted.fieldId }),
      },
    });
    expect(outcome).toMatchObject({ ok: true });
  });

  it('renders a disabled placeholder option when field, table, column or section selections are stale', () => {
    const staleTotal: RuleTemplateDraft = {
      template: 'calculate-total',
      fieldId: '',
      tableFieldId: 'f_removed_table',
      columnFieldId: '',
    };
    const { rerender } = render(
      <RuleBuilder
        id="stale-selection"
        value={staleTotal}
        context={CONTEXT}
        onChange={() => undefined}
        onCommit={() => undefined}
      />,
    );

    const targetSelect = screen.getByLabelText('Question to total') as HTMLSelectElement;
    const tableSelect = screen.getByLabelText('Table') as HTMLSelectElement;
    expect(targetSelect.value).toBe('');
    expect(targetSelect.options[0]?.disabled).toBe(true);
    expect(tableSelect.value).toBe('');
    expect(tableSelect.options[0]?.disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Add check' })).toHaveProperty('disabled', true);

    const staleColumn: RuleTemplateDraft = {
      template: 'calculate-total',
      fieldId: 'f_amount',
      tableFieldId: 'f_items',
      columnFieldId: 'f_deleted_col',
    };
    rerender(
      <RuleBuilder
        id="stale-selection"
        value={staleColumn}
        context={CONTEXT}
        onChange={() => undefined}
        onCommit={() => undefined}
      />,
    );
    const columnSelect = screen.getByLabelText('Column') as HTMLSelectElement;
    expect(columnSelect.value).toBe('');
    expect(columnSelect.options[0]?.disabled).toBe(true);

    const staleSection: RuleTemplateDraft = {
      template: 'show-hide',
      mode: 'show',
      target: { kind: 'section', sectionId: 's_removed' },
      condition: { kind: 'predicate', predicate: { fieldId: 'f_count', operator: 'is_not_empty' } },
    };
    rerender(
      <RuleBuilder
        id="stale-selection"
        value={staleSection}
        context={CONTEXT}
        onChange={() => undefined}
        onCommit={() => undefined}
      />,
    );
    const sectionSelect = screen.getByLabelText('A section') as HTMLSelectElement;
    expect(sectionSelect.value).toBe('');
    expect(sectionSelect.options[0]?.disabled).toBe(true);
  });
});
