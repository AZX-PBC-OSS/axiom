// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { buildDocument, createAuthoringStore, createEmptySchema } from '@azx-pbc/axiom-builder';
import {
  RuleBuilder,
  commandsForRule,
  conditionExpression,
  defaultConditionDraft,
  defaultRuleTemplateDraft,
  ruleContextOf,
} from '@azx-pbc/axiom-form-builder';
import type {
  ConditionDraft,
  EmittedRule,
  RuleBuilderLabels,
  RuleTemplateDraft,
  RuleTemplateId,
} from '@azx-pbc/axiom-form-builder';
import { CONTEXT } from './fixtures.js';

afterEach(cleanup);

function RuleBuilderHarness(props: {
  readonly template: RuleTemplateId;
  readonly context?: typeof CONTEXT;
  readonly labels?: Partial<RuleBuilderLabels>;
  readonly initialMessage?: string;
  readonly onEmit: (rule: EmittedRule) => void;
}): ReactElement {
  const ctx = props.context ?? CONTEXT;
  const [draft, setDraft] = useState<RuleTemplateDraft>(() =>
    defaultRuleTemplateDraft(props.template, ctx),
  );
  const [message, setMessage] = useState(props.initialMessage ?? 'Check failed.');
  return (
    <RuleBuilder
      value={draft}
      context={ctx}
      labels={props.labels}
      messageValue={message}
      onMessageChange={setMessage}
      onChange={setDraft}
      onCommit={props.onEmit}
    />
  );
}

describe('public condition draft helpers', () => {
  it('exports defaultConditionDraft and conditionExpression from the package entry', () => {
    const initial = defaultConditionDraft(CONTEXT);
    expect(initial.kind).toBe('predicate');
    const built = conditionExpression(initial, CONTEXT);
    expect(built.ok).toBe(true);

    const compound: ConditionDraft = {
      kind: 'and',
      operands: [
        {
          kind: 'predicate',
          predicate: {
            fieldId: 'f_count',
            operator: 'greater_than',
            operand: { kind: 'value', text: '1' },
          },
        },
        {
          kind: 'not',
          operand: {
            kind: 'predicate',
            predicate: {
              fieldId: 'f_name',
              operator: 'is_empty',
            },
          },
        },
      ],
    };
    const compoundBuilt = conditionExpression(compound, CONTEXT);
    expect(compoundBuilt.ok).toBe(true);
    if (compoundBuilt.ok) {
      expect(compoundBuilt.source).toBe('f_count > 1 and not empty(f_name)');
    }

    const missing = conditionExpression(
      {
        kind: 'predicate',
        predicate: { fieldId: 'f_unknown', operator: 'is_not_empty' },
      },
      CONTEXT,
    );
    expect(missing).toEqual({
      ok: false,
      problem: { code: 'missing-field', fieldId: 'f_unknown' },
    });
  });
});

describe('RuleBuilder severity selection', () => {
  it.each(['check', 'no-duplicate', 'choose-from-table'] as const)(
    'defaults %s severity to block and emits warn or info when selected',
    (template) => {
      const emitted: EmittedRule[] = [];
      render(<RuleBuilderHarness template={template} onEmit={(rule) => emitted.push(rule)} />);

      expect((screen.getByLabelText('Severity') as HTMLSelectElement).value).toBe('block');

      fireEvent.click(screen.getByRole('button', { name: 'Add check' }));
      expect(emitted.at(-1)?.severity).toBe('block');

      // Re-query after commit because RuleBuilder resets its nested template subtree on commit.
      fireEvent.change(screen.getByLabelText('Severity'), { target: { value: 'warn' } });
      fireEvent.click(screen.getByRole('button', { name: 'Add check' }));
      expect(emitted.at(-1)?.severity).toBe('warn');

      fireEvent.change(screen.getByLabelText('Severity'), { target: { value: 'info' } });
      fireEvent.click(screen.getByRole('button', { name: 'Add check' }));
      expect(emitted.at(-1)?.severity).toBe('info');
    },
  );

  it('localises severity chrome through RuleBuilderLabels', () => {
    render(
      <RuleBuilderHarness
        template="check"
        labels={{
          severity: 'Gravite',
          severityBlock: 'Bloquer',
          severityWarn: 'Avertir',
          severityInfo: 'Information',
        }}
        onEmit={() => undefined}
      />,
    );
    const select = screen.getByLabelText('Gravite') as HTMLSelectElement;
    expect([...select.options].map((option) => option.textContent)).toEqual([
      'Bloquer',
      'Avertir',
      'Information',
    ]);
  });

  it('commits a warn check rule through commandsForRule into a compiling document', () => {
    const store = createAuthoringStore(
      createEmptySchema({ schemaId: 'severity_store', locales: ['en'], defaultLocale: 'en' }),
    );
    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_count', label: 'Count', primitive: 'integer', control: 'integer' },
    });
    const context = ruleContextOf(store.getState().document, 'en');
    let emitted: EmittedRule | undefined;
    render(
      <RuleBuilderHarness
        template="check"
        context={context}
        initialMessage="Count should be positive."
        onEmit={(rule) => {
          emitted = rule;
        }}
      />,
    );

    fireEvent.change(screen.getByLabelText('Severity'), { target: { value: 'warn' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add check' }));
    if (emitted === undefined) throw new Error('expected emitted rule');
    expect(emitted.severity).toBe('warn');

    const commands = commandsForRule(
      { ...emitted, ruleId: 'r_warn_count' },
      'Count should be positive.',
    );
    for (const command of commands) {
      expect(store.dispatch(command).ok).toBe(true);
    }
    expect(store.getState().document.rules?.[0]?.severity).toBe('warn');
    expect(buildDocument(store.getState().document).ok).toBe(true);
  });
});

describe('RuleBuilder defaultCompute support', () => {
  it('emits compute without an override question and defaultCompute with one, compiling end to end', () => {
    const store = createAuthoringStore(
      createEmptySchema({
        schemaId: 'default_compute_store',
        locales: ['en'],
        defaultLocale: 'en',
      }),
    );
    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_base', label: 'Base', primitive: 'integer', control: 'integer' },
    });
    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_result', label: 'Result', primitive: 'integer', control: 'integer' },
    });
    store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_result_override',
        label: 'Override result',
        primitive: 'boolean',
        control: 'checkbox',
      },
    });
    const context = ruleContextOf(store.getState().document, 'en');
    const emitted: EmittedRule[] = [];
    render(
      <RuleBuilderHarness
        template="calculate-formula"
        context={context}
        onEmit={(rule) => emitted.push(rule)}
      />,
    );

    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'f_result' } });
    fireEvent.change(screen.getByLabelText('Formula'), { target: { value: 'f_base + 10' } });

    // Without an override question, the rule stays a standard `compute`.
    fireEvent.click(screen.getByRole('button', { name: 'Add check' }));
    expect(emitted.at(-1)).toMatchObject({
      kind: 'compute',
      fieldId: 'f_result',
      expr: 'f_base + 10',
    });
    expect(emitted.at(-1)?.overrideFieldId).toBeUndefined();

    // Choosing a companion override question switches the emitted rule to `defaultCompute`.
    fireEvent.change(screen.getByLabelText('Override question (optional)'), {
      target: { value: 'f_result_override' },
    });
    expect(document.querySelector('.axb-rule-preview__sentence')?.textContent).toContain(
      'Start Result at',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add check' }));
    const defaultRule = emitted.at(-1);
    expect(defaultRule).toMatchObject({
      kind: 'defaultCompute',
      fieldId: 'f_result',
      overrideFieldId: 'f_result_override',
      expr: 'f_base + 10',
    });
    if (defaultRule === undefined) throw new Error('expected defaultCompute rule');

    const commands = commandsForRule({ ...defaultRule, ruleId: 'r_default_result' }, '');
    for (const command of commands) {
      expect(store.dispatch(command).ok).toBe(true);
    }
    expect(store.getState().document.rules?.[0]).toMatchObject({
      ruleId: 'r_default_result',
      kind: 'defaultCompute',
      fieldId: 'f_result',
      overrideFieldId: 'f_result_override',
    });
    expect(buildDocument(store.getState().document).ok).toBe(true);

    // Clearing the override question returns to `compute`.
    fireEvent.change(screen.getByLabelText('Override question (optional)'), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add check' }));
    expect(emitted.at(-1)?.kind).toBe('compute');
    expect(emitted.at(-1)?.overrideFieldId).toBeUndefined();
  });
});
