// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledSchema, FormBlocker, WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, useForm, useFormState, useStep } from '@azx-pbc/axiom-react';
import type { FormSummary, StepState } from '@azx-pbc/axiom-react';

afterEach(cleanup);

const schema: CompiledSchema = {
  schemaId: 'rule_suggestion_publication',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_replacement', primitive: 'string', control: 'text' },
    { fieldId: 'f_cpu', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_ram',
      primitive: 'string',
      control: 'select',
      options: [
        { code: 'r64', labelKey: 'msg.ram.r64' },
        { code: 'r128', labelKey: 'msg.ram.r128' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_ram',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_ram',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'msg.ram',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'f_ram' },
          { kind: 'literal', domain: 'string', value: 'r64' },
        ],
      },
      suggests: [
        {
          labelKey: 'msg.alt.cpu',
          operations: [
            {
              kind: 'value',
              ref: { fieldId: 'f_cpu' },
              value: { kind: 'path', path: 'f_replacement' },
            },
          ],
        },
      ],
    },
  ],
  layout: [
    {
      kind: 'wizard',
      children: [
        {
          kind: 'step',
          stepId: 'w_main',
          titleKey: 'step.main',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_ram', colSpan: 1 }],
        },
      ],
    },
  ],
};

interface Log {
  readonly summaries: Map<string, FormSummary>;
  readonly steps: Map<string, StepState>;
  readonly writes: Map<string, (value: WireValue) => void>;
}

/** The concrete value the failing rule's alternative would write, as its blocker reports it. */
function suggestedValue(blockers: readonly FormBlocker[]): WireValue | undefined {
  const blocker = blockers.find((entry) => entry.kind === 'rule');
  if (blocker?.kind !== 'rule') throw new Error('no rule blocker');
  const operation = blocker.suggestions?.[0]?.operations[0];
  if (operation?.kind !== 'value') throw new Error('no concrete suggested value');
  return operation.value;
}

function SuggestionReader({ log }: { readonly log: Log }): ReactElement {
  const summary = useFormState();
  const step = useStep('w_main');
  const form = useForm();
  log.summaries.set('current', summary);
  log.steps.set('current', step);
  log.writes.set('replace', (value) => {
    form.setValue('f_replacement', value);
  });
  return <span />;
}

function summaryOf(log: Log): FormSummary {
  const summary = log.summaries.get('current');
  if (summary === undefined) throw new Error('the summary never rendered');
  return summary;
}

function stepOf(log: Log): StepState {
  const step = log.steps.get('current');
  if (step === undefined) throw new Error('the step never rendered');
  return step;
}

function write(log: Log, value: WireValue): void {
  const replace = log.writes.get('replace');
  if (replace === undefined) throw new Error('the writer never rendered');
  replace(value);
}

function renderReader(): Log {
  const log: Log = { summaries: new Map(), steps: new Map(), writes: new Map() };
  render(
    <FormProvider
      compiled={schema}
      initialValues={{ f_ram: 'r128', f_replacement: 'c24' }}
      access={[
        { fieldId: 'f_ram', access: 'read_write' },
        { fieldId: 'f_replacement', access: 'read_write' },
        { fieldId: 'f_cpu', access: 'read_write' },
      ]}
    >
      <SuggestionReader log={log} />
    </FormProvider>,
  );
  expect(suggestedValue(summaryOf(log).blockers)).toBe('c24');
  expect(suggestedValue(stepOf(log).blockers)).toBe('c24');
  return log;
}

describe('a rule alternative whose concrete value moves', () => {
  it('publishes the new operation through the form summary', () => {
    const log = renderReader();
    act(() => write(log, 'c40'));
    expect(suggestedValue(summaryOf(log).blockers)).toBe('c40');

    // The first edit also changes dirtiness. The second changes only the suggestion payload, so
    // the summary may not reuse the previous blocker as though it were equal.
    act(() => write(log, 'c48'));
    expect(suggestedValue(summaryOf(log).blockers)).toBe('c48');
  });

  it('publishes the new operation through the wizard step', () => {
    const log = renderReader();
    act(() => write(log, 'c40'));
    expect(suggestedValue(stepOf(log).blockers)).toBe('c40');
    // The step keeps its own memo of the blockers it placed, so it must see the same change the
    // summary did rather than holding the alternative it published first.
    act(() => write(log, 'c48'));
    expect(suggestedValue(stepOf(log).blockers)).toBe('c48');
  });
});
