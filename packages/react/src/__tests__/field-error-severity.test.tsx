// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledRule, CompiledSchema, ValidateRule } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField, useForm, useFormState } from '@azx-pbc/axiom-react';
import type { FieldProps, FormHandle, FormSummary } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * What a binding's `errors` list means, and which of its entries stop a submit.
 *
 * The severity is the artifact's, and the binding reports it rather than folding it away: a
 * `warn` is a decided failure the control shows, and it is not a blocking one. The form summary
 * lists blocking reasons only, so a warning appears beside its control and nowhere in the
 * summary; the submit control is what the difference is for. A gate is a form-level blocker
 * that names its gate and item, and a screen is an error of its own kind that names its screen.
 */

const FIELDS: CompiledSchema['fields'] = [
  { fieldId: 'f_open', primitive: 'string', control: 'text' },
  { fieldId: 'f_other', primitive: 'string', control: 'text' },
];

const ACCESS = [
  { fieldId: 'f_open', access: 'read_write' },
  { fieldId: 'f_other', access: 'read_write' },
] as const;

const ALWAYS_FALSE: CompiledRule['expr'] = { kind: 'literal', domain: 'boolean', value: false };

function equalsOk(): CompiledRule['expr'] {
  return {
    kind: 'compare',
    op: '==',
    args: [
      { kind: 'path', path: 'f_open' },
      { kind: 'literal', domain: 'string', value: 'ok' },
    ],
  };
}

function rule(
  partial: Omit<ValidateRule, 'ruleId' | 'kind' | 'scope' | 'evaluateOn'> & {
    readonly ruleId: string;
  },
): CompiledRule {
  return { kind: 'validate', scope: 'field', evaluateOn: 'client', ...partial };
}

const WARN: CompiledRule = rule({
  ruleId: 'r_open_warn',
  fieldId: 'f_open',
  severity: 'warn',
  messageKey: 'validate.warn',
  expr: ALWAYS_FALSE,
});

const BLOCK: CompiledRule = rule({
  ruleId: 'r_open_block',
  fieldId: 'f_open',
  severity: 'block',
  messageKey: 'validate.block',
  expr: equalsOk(),
});

interface Log {
  readonly fields: Map<string, FieldProps>;
  readonly summaries: Map<string, FormSummary>;
  readonly handles: Map<string, FormHandle>;
}

function createLog(): Log {
  return { fields: new Map(), summaries: new Map(), handles: new Map() };
}

function FieldReader({ log }: { readonly log: Log }): ReactElement {
  log.fields.set('f_open', useField('f_open'));
  log.summaries.set('current', useFormState());
  log.handles.set('current', useForm());
  return <span />;
}

function mount(rules: readonly CompiledRule[], value = 'nope'): Log {
  const log = createLog();
  render(
    <FormProvider
      compiled={{
        schemaId: 'react_error_severity_fixture',
        schemaVersion: 1,
        exprVersion: 1,
        fields: FIELDS,
        rules,
      }}
      initialValues={{ f_open: value }}
      access={ACCESS}
    >
      <FieldReader log={log} />
    </FormProvider>,
  );
  return log;
}

function fieldOf(log: Log): FieldProps {
  const field = log.fields.get('f_open');
  if (field === undefined) throw new Error('f_open never rendered');
  return field;
}

function summaryOf(log: Log): FormSummary {
  const summary = log.summaries.get('current');
  if (summary === undefined) throw new Error('the summary never rendered');
  return summary;
}

function handleOf(log: Log): FormHandle {
  const handle = log.handles.get('current');
  if (handle === undefined) throw new Error('the handle never rendered');
  return handle;
}

async function submit(log: Log): Promise<{ readonly valid: number; readonly invalid: number }> {
  let valid = 0;
  let invalid = 0;
  await act(async () => {
    await handleOf(log).handleSubmit(
      () => {
        valid += 1;
      },
      () => {
        invalid += 1;
      },
    );
  });
  return { valid, invalid };
}

describe('a warn-severity failure', () => {
  it('is reported beside its control with the severity the artifact stated', () => {
    const log = mount([WARN]);
    const field = fieldOf(log);

    expect(field.errors).toEqual([
      {
        kind: 'validate',
        blocking: false,
        severity: 'warn',
        status: 'FAIL',
        messageKey: 'validate.warn',
        ruleId: 'r_open_warn',
      },
    ]);
    // A warning is not a failure that makes the control invalid, so no display rule reveals it.
    expect(field.invalid).toBe(false);
    expect(field.showError).toBe(false);
    expect(field.a11y.invalid).toBe(false);
  });

  it('does not stop the submit control, and is not a blocking reason in the summary', async () => {
    const log = mount([WARN]);
    // The summary lists blocking reasons; a warning is a fact for the control that owns it.
    expect(summaryOf(log).errors).toEqual([]);
    expect(summaryOf(log).isValid).toBe(true);
    expect(summaryOf(log).verdict).toBe('SUBMIT');

    await expect(submit(log)).resolves.toEqual({ valid: 1, invalid: 0 });
  });

  it('still fails the submit when a block-severity rule on the same binding fails', async () => {
    const log = mount([WARN, BLOCK]);
    const kinds = fieldOf(log).errors.map(
      (error) => `${error.kind}:${'severity' in error ? error.severity : ''}`,
    );
    // One entry per failing rule, in artifact order, and the block is what makes it invalid.
    expect(kinds).toEqual(['validate:warn', 'validate:block']);
    expect(fieldOf(log).invalid).toBe(true);
    expect(summaryOf(log).errors.map((error) => error.kind)).toEqual(['validate']);
    expect(summaryOf(log).isValid).toBe(false);

    await expect(submit(log)).resolves.toEqual({ valid: 0, invalid: 1 });
  });
});

describe('a gate that blocks', () => {
  it('names the gate and the item it is about', () => {
    const gate: CompiledRule = {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      expr: ALWAYS_FALSE,
      gate: {
        hard: true,
        items: [{ itemId: 'i_open', expr: ALWAYS_FALSE, messageKey: 'gate.open' }],
      },
    };
    const log = mount([gate], 'ok');

    const blockers = summaryOf(log).blockers.filter((blocker) => blocker.kind === 'gate');
    expect(blockers).toHaveLength(1);
    expect(blockers[0]).toMatchObject({
      kind: 'gate',
      gateId: 'r_gate',
      itemId: 'i_open',
      messageKey: 'gate.open',
    });
    // The gate is stated once: `blockers` names it and `errors` does not repeat it.
    expect(summaryOf(log).errors).toEqual([]);
    expect(summaryOf(log).isValid).toBe(false);
    expect(summaryOf(log).verdict).toBe('BLOCKED');
  });
});

describe('a screen that blocks', () => {
  it('names the screen and its outcome as an error of its own kind', () => {
    const screen: CompiledRule = {
      ruleId: 'r_screen',
      kind: 'screen',
      scope: 'field',
      fieldId: 'f_open',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'screen.check',
      expr: ALWAYS_FALSE,
      referWhen: { kind: 'literal', domain: 'boolean', value: true },
    };
    const log = mount([screen], 'ok');

    const screenErrors = summaryOf(log).errors.filter((error) => error.kind === 'screen');
    expect(screenErrors).toHaveLength(1);
    const error = screenErrors[0];
    if (error?.kind !== 'screen') throw new Error('the summary carried no screen error');
    expect(error.screenId).toBe('r_screen');
    expect(error.outcome).not.toBe('SCREEN_PASS');
    expect(error.blocking).toBe(true);
    expect(Object.isFrozen(error)).toBe(true);
    expect(summaryOf(log).isValid).toBe(false);
  });
});
