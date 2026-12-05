// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AccessEntry,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { FormProvider, PreviewFormProvider, useFormRuleTargets } from '@azx-pbc/axiom-react';
import { previewSource } from '../../../../test/support/preview-source.js';

afterEach(cleanup);

/**
 * The rule-to-control map a warning dialog links a reported `ruleId` through.
 *
 * A `severity: 'warn'` rule reports without blocking, and its result carries the rule id and the
 * message key but no binding. A host showing those warnings needs the control each rule is about,
 * and it must get the same answer over a compiled artifact and over a live draft, without
 * reaching into an `AuthoringDocument` it does not have in preview mode.
 */

const ALWAYS: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

/**
 * One rule that decides a single binding, and one that decides two.
 *
 * The second exists because the map states one control per rule id: a rule deciding two bindings
 * has no single control a dialog could jump to, so it states no entry at all.
 */
const RULES: readonly CompiledRule[] = [
  {
    ruleId: 'r_amount_warn',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_amount',
    severity: 'warn',
    evaluateOn: 'client',
    messageKey: 'm.amount_warn',
    expr: ALWAYS,
  },
  {
    ruleId: 'r_pair_visible',
    kind: 'visible',
    scope: 'record',
    fieldIds: ['f_left', 'f_right'],
    evaluateOn: 'client',
    expr: ALWAYS,
  },
];

const SCHEMA: CompiledSchema = {
  schemaId: 'react_rule_targets_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_left', primitive: 'string', control: 'text' },
    { fieldId: 'f_right', primitive: 'string', control: 'text' },
  ],
  rules: RULES,
  messages: {
    'm.amount_warn': {
      en: {
        source: 'Check the amount',
        locale: 'en',
        nodes: [{ kind: 'content', value: 'Check the amount' }],
      },
    },
  },
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_amount', access: 'read_write' },
  { fieldId: 'f_left', access: 'read_write' },
  { fieldId: 'f_right', access: 'read_write' },
];

const VALUES: Readonly<Record<string, WireValue>> = { f_amount: '1', f_left: 'a', f_right: 'b' };

/** Records the map each render reads, so a case can assert what the hook answered. */
function RuleTargetsRecorder({
  onTargets,
}: {
  readonly onTargets: (map: ReadonlyMap<string, string>) => void;
}): ReactElement {
  onTargets(useFormRuleTargets());
  return <span />;
}

function targetsOf(maps: readonly ReadonlyMap<string, string>[]): ReadonlyMap<string, string> {
  const map = maps.at(-1);
  if (map === undefined) throw new Error('the recorder never rendered');
  return map;
}

describe('the rule-to-control map a warning dialog links through', () => {
  it('states every rule that decides exactly one binding, over a compiled artifact', () => {
    const maps: ReadonlyMap<string, string>[] = [];
    render(
      <FormProvider compiled={SCHEMA} initialValues={VALUES} access={ACCESS} idPrefix="c">
        <RuleTargetsRecorder onTargets={(map) => maps.push(map)} />
      </FormProvider>,
    );

    expect([...targetsOf(maps)]).toEqual([['r_amount_warn', 'f_amount']]);
  });

  it('answers identically over a live preview draft', () => {
    const maps: ReadonlyMap<string, string>[] = [];
    render(
      <PreviewFormProvider
        preview={previewSource(SCHEMA)}
        initialValues={VALUES}
        access={ACCESS}
        idPrefix="p"
      >
        <RuleTargetsRecorder onTargets={(map) => maps.push(map)} />
      </PreviewFormProvider>,
    );

    expect([...targetsOf(maps)]).toEqual([['r_amount_warn', 'f_amount']]);
  });

  it('maps an item-scoped rule to its targetFieldId rather than its enclosing array container', () => {
    const itemSchema: CompiledSchema = {
      schemaId: 'react_item_rule_targets_fixture',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'readings',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'label' },
          fields: [
            { fieldId: 'label', primitive: 'string', control: 'text' },
            { fieldId: 'value', primitive: 'decimal', control: 'decimal' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_reading_value_warn',
          kind: 'validate',
          scope: 'item',
          fieldId: 'readings',
          targetFieldId: 'value',
          severity: 'warn',
          evaluateOn: 'client',
          messageKey: 'm.reading_warn',
          expr: ALWAYS,
        },
        {
          ruleId: 'r_reading_row_warn',
          kind: 'validate',
          scope: 'item',
          fieldId: 'readings',
          severity: 'warn',
          evaluateOn: 'client',
          messageKey: 'm.reading_row_warn',
          expr: ALWAYS,
        },
      ],
      messages: {
        'm.reading_warn': {
          en: {
            source: 'Check reading value',
            locale: 'en',
            nodes: [{ kind: 'content', value: 'Check reading value' }],
          },
        },
        'm.reading_row_warn': {
          en: {
            source: 'Check reading row',
            locale: 'en',
            nodes: [{ kind: 'content', value: 'Check reading row' }],
          },
        },
      },
    };
    const itemValues: Readonly<Record<string, WireValue>> = {
      readings: [{ label: 'r1', value: '1' }],
    };
    const itemAccess: readonly AccessEntry[] = [
      { fieldId: 'readings', access: 'read_write' },
      { fieldId: 'label', access: 'read_write' },
      { fieldId: 'value', access: 'read_write' },
    ];

    const compiledMaps: ReadonlyMap<string, string>[] = [];
    render(
      <FormProvider
        compiled={itemSchema}
        initialValues={itemValues}
        access={itemAccess}
        idPrefix="ci"
      >
        <RuleTargetsRecorder onTargets={(map) => compiledMaps.push(map)} />
      </FormProvider>,
    );
    expect(targetsOf(compiledMaps).get('r_reading_value_warn')).toBe('value');
    expect(targetsOf(compiledMaps).get('r_reading_row_warn')).toBe('readings');

    cleanup();
    const previewMaps: ReadonlyMap<string, string>[] = [];
    render(
      <PreviewFormProvider
        preview={previewSource(itemSchema)}
        initialValues={itemValues}
        access={itemAccess}
        idPrefix="pi"
      >
        <RuleTargetsRecorder onTargets={(map) => previewMaps.push(map)} />
      </PreviewFormProvider>,
    );
    expect(targetsOf(previewMaps).get('r_reading_value_warn')).toBe('value');
    expect(targetsOf(previewMaps).get('r_reading_row_warn')).toBe('readings');
  });
});
