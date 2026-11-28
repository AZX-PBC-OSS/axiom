// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { RuleBuilder, defaultRuleTemplateDraft } from '@azx-pbc/axiom-form-builder';
import type { RuleContext, RuleField, RuleTable } from '@azx-pbc/axiom-form-builder';
import { CONTEXT, FIELDS } from './fixtures.js';

afterEach(cleanup);

/** The preview a host reads, as the builder paints it. */
function previewOf(
  context: RuleContext,
  draft: ReturnType<typeof defaultRuleTemplateDraft>,
): string {
  render(<RuleBuilder value={draft} context={context} onChange={() => {}} />);
  const text = document.querySelector('.axb-rule-preview')?.textContent ?? '';
  cleanup();
  return text;
}

function primitiveOf(context: RuleContext, fieldId: string): string | undefined {
  return context.fields.find((field) => field.fieldId === fieldId)?.primitive;
}

describe('the first draft of a template', () => {
  it.each(['calculate-count', 'calculate-any', 'calculate-all'] as const)(
    '%s targets a field of the type it needs and does not claim a question was removed',
    (template) => {
      // The fixture's first array is a tag list (array of string) and its first scalar is text,
      // which is what a real document looks like; the template must still open on a usable draft.
      const draft = defaultRuleTemplateDraft(template, CONTEXT);
      if (
        draft.template !== 'calculate-count' &&
        draft.template !== 'calculate-any' &&
        draft.template !== 'calculate-all'
      ) {
        throw new Error(`expected an aggregate draft, got ${draft.template}`);
      }
      expect(primitiveOf(CONTEXT, draft.fieldId)).toBe(
        template === 'calculate-count' ? 'integer' : 'boolean',
      );
      expect(primitiveOf(CONTEXT, draft.tableFieldId)).toBe('array');
      expect(previewOf(CONTEXT, draft)).not.toContain('no longer in the form');
    },
  );

  it('picks a table with rows for a total, not a scalar list', () => {
    const draft = defaultRuleTemplateDraft('calculate-total', CONTEXT);
    if (draft.template !== 'calculate-total') throw new Error('expected a total draft');
    const table = CONTEXT.fields.find((field) => field.fieldId === draft.tableFieldId);
    expect(table?.columns?.length ?? 0).toBeGreaterThan(0);
    expect(previewOf(CONTEXT, draft)).not.toContain('Choose a column.');
  });

  it('seeds a decision table key with a declared field, not the dataset column id', () => {
    // A dataset's columns live in the dataset's own namespace: `columnId` is `region`, and the
    // document declares the field whose value supplies it. `decide_keys` reads the field.
    const table: RuleTable = {
      tableId: 't_zone',
      label: 'Zone rates',
      kind: 'decision_table',
      binding: 'data',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'region', label: 'Region', primitive: 'string', role: 'key' },
        { columnId: 'rate', label: 'Rate', primitive: 'decimal', role: 'output' },
      ],
    };
    const context: RuleContext = { fields: FIELDS, tables: [table] };
    const draft = defaultRuleTemplateDraft('choose-from-table', context);
    expect(draft.template).toBe('choose-from-table');
    if (draft.template !== 'choose-from-table') return;
    for (const fieldId of draft.keyFieldIds) {
      expect(context.fields.some((field) => field.fieldId === fieldId)).toBe(true);
    }
  });

  it('picks distinct declared fields for composite key columns of the same primitive and seeds empty when none remain', () => {
    const table: RuleTable = {
      tableId: 't_matrix',
      label: 'Region and tier rates',
      kind: 'decision_table',
      binding: 'data',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'region', label: 'Region', primitive: 'string', role: 'key' },
        { columnId: 'tier', label: 'Tier', primitive: 'string', role: 'key' },
        { columnId: 'rate', label: 'Rate', primitive: 'decimal', role: 'output' },
      ],
    };

    const keyFieldsFor = (fields: readonly RuleField[]): readonly string[] => {
      const draft = defaultRuleTemplateDraft('choose-from-table', { fields, tables: [table] });
      if (draft.template !== 'choose-from-table') {
        throw new Error(`expected choose-from-table, got ${draft.template}`);
      }
      return draft.keyFieldIds;
    };

    // Matching by columnId/label wins even when declared fields appear in the opposite order.
    const reversedFields: readonly RuleField[] = [
      { fieldId: 'f_tier', label: 'Tier', primitive: 'string' },
      { fieldId: 'f_region', label: 'Region', primitive: 'string' },
    ];
    expect(keyFieldsFor(reversedFields)).toEqual(['f_region', 'f_tier']);

    // When only one field of that primitive exists, the second key is seeded empty instead of duplicating.
    const singleStringField: readonly RuleField[] = [
      { fieldId: 'f_region', label: 'Region', primitive: 'string' },
      { fieldId: 'f_count', label: 'Count', primitive: 'integer' },
    ];
    expect(keyFieldsFor(singleStringField)).toEqual(['f_region', '']);

    // When no names match, distinct fields of the matching primitive are assigned in order.
    const unmatchedFields: readonly RuleField[] = [
      { fieldId: 'f_alpha', label: 'Alpha', primitive: 'string' },
      { fieldId: 'f_beta', label: 'Beta', primitive: 'string' },
    ];
    expect(keyFieldsFor(unmatchedFields)).toEqual(['f_alpha', 'f_beta']);
  });
});
