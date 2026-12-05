// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledRule, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField, useFormState } from '@azx-pbc/axiom-react';
import type { FieldProps, FormSummary } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * An undecided check is not a failure at the binding either, `[RULES-2.1.1]`.
 *
 * The runtime's report says `UNKNOWN`, but the binding layer used to project it as a blocking
 * `validate` error: after a submit the control announced "Describe the hazard..." on a field the
 * respondent had left blank, while the same pass said `ready`, `verdict: SUBMIT` and
 * `isValid`. The binding now agrees with the rule: an undecided check is reported as undecided,
 * `showError` stays false, and `isValid` no longer contradicts `verdict`.
 */

interface Log {
  readonly summaries: FormSummary[];
  readonly fields: Map<string, FieldProps>;
}

const schema: CompiledSchema = {
  schemaId: 'undetermined_binding',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_open', primitive: 'string', control: 'text' },
    { fieldId: 'f_absent', primitive: 'integer', control: 'integer' },
  ],
  rules: [
    {
      ruleId: 'r_open',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_open',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.open',
      // An absent operand leaves `len` undecided: the rule does not fail, it decides nothing.
      expr: {
        kind: 'compare',
        op: '>',
        args: [
          {
            kind: 'call',
            op: 'len',
            args: [{ kind: 'path', path: 'f_absent' }],
          },
          { kind: 'literal', domain: 'integer', value: 0 },
        ],
      },
    } satisfies CompiledRule,
  ],
};

function renderForm(
  onSummary: (summary: FormSummary) => void,
  onField: (field: FieldProps) => void,
): void {
  function BindingReader(): ReactElement {
    onSummary(useFormState());
    onField(useField('f_open'));
    return <span />;
  }
  render(
    <FormProvider compiled={schema} initialValues={{}} showErrors="submit" idPrefix="form">
      <BindingReader />
    </FormProvider>,
  );
}

describe('an undecided binding', () => {
  it('is reported as undecided, never as a failure, and agrees with the verdict', () => {
    const log: Log = { summaries: [], fields: new Map() };
    renderForm(
      (summary) => log.summaries.push(summary),
      (field) => log.fields.set('f_open', field),
    );
    const field = log.fields.get('f_open');
    const summary = log.summaries.at(-1);
    if (field === undefined || summary === undefined) throw new Error('the form never rendered');

    // The rule's own message is still readable, but it is not a failure the control announces.
    expect(field.errors).toEqual([
      {
        kind: 'validate',
        blocking: false,
        severity: 'block',
        status: 'UNKNOWN',
        messageKey: 'validate.open',
        ruleId: 'r_open',
      },
    ]);
    expect(field.invalid).toBe(false);
    expect(field.showError).toBe(false);
    expect(field.a11y.invalid).toBe(false);

    // One answer for the undecided state, not four: the summary says which check and why.
    expect(summary.errors).toEqual([]);
    expect(summary.blockers).toEqual([]);
    expect(summary.isValid).toBe(true);
    expect(summary.undeterminedChecks.length).toBeGreaterThan(0);
    expect(summary.undeterminedChecks).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_open',
        fieldId: 'f_open',
        messageKey: 'validate.open',
      },
    ]);
    expect(summary.verdict).not.toBe('SUBMIT');
    expect(summary.verdict).toBe('UNDETERMINED');
  });
});
