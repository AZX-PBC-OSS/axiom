// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { FormProvider, useField, useForm, useFormState } from '@azx-pbc/axiom-react';
import type { FieldProps, FormHandle, FormSummary, ShowErrorsPolicy } from '@azx-pbc/axiom-react';
import { FormStore } from '../form-store.js';
import type { BindingView } from '../store/derive.js';
import { errorKey, visibleErrorsOf } from '../store/visibility.js';

afterEach(cleanup);

/**
 * When a decided failure is painted.
 *
 * The engine's verdict is the record's fact and never moves with these policies. What moves is
 * the sentence a user sees: an untouched requirement is silent, a comparison missing an operand
 * waits for the operand, and a painted failure stays painted until it is corrected.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const path = (value: string): ExprNode => ({ kind: 'path', path: value });

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_a', primitive: 'string', control: 'text' },
  { fieldId: 'f_b', primitive: 'string', control: 'text' },
  { fieldId: 'f_min', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_max', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_show', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_extra', primitive: 'string', control: 'text' },
];

const ACCESS = FIELDS.map((field) => ({ fieldId: field.fieldId, access: 'read_write' as const }));

const required = (fieldId: string, ruleId: string): CompiledRule => ({
  ruleId,
  kind: 'required',
  scope: 'field',
  fieldId,
  evaluateOn: 'client',
  expr: TRUE,
});

/** Fails while `f_max` is empty, because `coalesce` supplies a zero the minimum exceeds. */
const MAXIMUM_RULE: CompiledRule = {
  ruleId: 'r_min_max',
  kind: 'validate',
  scope: 'field',
  fieldId: 'f_min',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'validate.max',
  expr: {
    kind: 'compare',
    op: '<',
    args: [
      path('f_min'),
      { kind: 'coalesce', args: [path('f_max'), { kind: 'literal', domain: 'integer', value: 0 }] },
    ],
  },
};

const EXTRA_SHOWN: CompiledRule = {
  ruleId: 'r_extra_visible',
  kind: 'visible',
  scope: 'field',
  fieldId: 'f_extra',
  evaluateOn: 'client',
  expr: path('f_show'),
};

const EXTRA_REQUIRED = required('f_extra', 'r_extra_required');

function schema(id: string, rules: readonly CompiledRule[]): CompiledSchema {
  return { schemaId: id, schemaVersion: 1, exprVersion: 1, fields: FIELDS, rules };
}

interface Log {
  readonly fields: Map<string, FieldProps>;
  readonly summaries: Map<string, FormSummary>;
  readonly handles: Map<string, FormHandle>;
}

function createLog(): Log {
  return { fields: new Map(), summaries: new Map(), handles: new Map() };
}

function FieldReader({
  fieldId,
  log,
}: {
  readonly fieldId: string;
  readonly log: Log;
}): ReactElement {
  const field = useField(fieldId);
  log.fields.set(fieldId, field);
  return <span data-testid={fieldId} />;
}

function SummaryReader({ log }: { readonly log: Log }): ReactElement {
  log.summaries.set('current', useFormState());
  return <span data-testid="summary" />;
}

function HandleReader({ log }: { readonly log: Log }): ReactElement {
  log.handles.set('current', useForm());
  return <span data-testid="handle" />;
}

function fieldOf(log: Log, fieldId: string): FieldProps {
  const field = log.fields.get(fieldId);
  if (field === undefined) throw new Error(`${fieldId} never rendered`);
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

function Harness({
  compiled,
  values,
  showErrors,
  fields,
  log,
}: {
  readonly compiled: CompiledSchema;
  readonly values: Readonly<Record<string, WireValue>>;
  readonly showErrors?: ShowErrorsPolicy;
  readonly fields: readonly string[];
  readonly log: Log;
}): ReactElement {
  return (
    <FormProvider
      compiled={compiled}
      initialValues={values}
      access={ACCESS}
      {...(showErrors === undefined ? {} : { showErrors })}
    >
      <HandleReader log={log} />
      <SummaryReader log={log} />
      {fields.map((fieldId) => (
        <FieldReader key={fieldId} fieldId={fieldId} log={log} />
      ))}
    </FormProvider>
  );
}

const REQUIRED_A = schema('react_error_visibility_required', [required('f_a', 'r_a_required')]);
const REQUIRED_AB = schema('react_error_visibility_required_pair', [
  required('f_a', 'r_a_required'),
  required('f_b', 'r_b_required'),
]);
const COMPARISON = schema('react_error_visibility_comparison', [MAXIMUM_RULE]);
const HIDDEN = schema('react_error_visibility_hidden', [EXTRA_SHOWN, EXTRA_REQUIRED]);

describe('an untouched requirement is not a failure the user sees', () => {
  it('keeps the engine verdict and states the blocker as not yet answered', () => {
    const log = createLog();
    render(<Harness compiled={REQUIRED_A} values={{}} fields={['f_a']} log={log} />);

    const field = fieldOf(log, 'f_a');
    const summary = summaryOf(log);
    expect(field.invalid).toBe(true);
    expect(field.errors.map((error) => error.kind)).toEqual(['required']);
    expect(field.touched).toBe(false);
    expect(field.visibleErrors).toEqual([]);
    expect(field.showError).toBe(false);

    // The record is blocked — this is presentation, not a second verdict — but the summary
    // states the missing answer rather than announcing a failure the user has not reached.
    expect(summary.verdict).toBe('BLOCKED');
    expect(summary.errors.map((error) => error.kind)).toEqual(['required']);
    expect(summary.visibleBlockingErrors).toEqual([]);
    expect(summary.visibleErrorCount).toBe(0);
    expect(summary.visibleMissingRequiredFields).toEqual([]);
    expect(summary.unansweredBlockers.map((blocker) => blocker.kind)).toEqual(['required']);
    expect(summary.hasUnansweredBlockers).toBe(true);
  });

  it('shows the sentence once the field is touched', () => {
    const log = createLog();
    render(<Harness compiled={REQUIRED_A} values={{}} fields={['f_a']} log={log} />);

    act(() => {
      fieldOf(log, 'f_a').onBlur();
    });

    const field = fieldOf(log, 'f_a');
    const summary = summaryOf(log);
    expect(field.touched).toBe(true);
    expect(field.visibleErrors.map((error) => error.kind)).toEqual(['required']);
    expect(field.showError).toBe(true);
    expect(summary.visibleErrorCount).toBe(1);
    expect(summary.visibleMissingRequiredFields).toEqual(['f_a']);
    expect(summary.unansweredBlockers).toEqual([]);
    expect(summary.hasUnansweredBlockers).toBe(false);
    expect(summary.verdict).toBe('BLOCKED');
  });

  it('treats a deliberate value change as a visit, and clears the sentence when corrected', () => {
    const log = createLog();
    render(<Harness compiled={REQUIRED_A} values={{}} fields={['f_a']} log={log} />);

    act(() => {
      fieldOf(log, 'f_a').setValue('answered');
    });
    expect(fieldOf(log, 'f_a').touched).toBe(true);
    // A present value satisfies the requirement: there is nothing to paint.
    expect(fieldOf(log, 'f_a').showError).toBe(false);
    expect(summaryOf(log).visibleErrorCount).toBe(0);
    expect(summaryOf(log).verdict).toBe('SUBMIT');
  });
});

describe('a comparison whose operand is unanswered', () => {
  it('waits for the operand even though the rule already decided FAIL', () => {
    const log = createLog();
    render(
      <Harness compiled={COMPARISON} values={{ f_min: 5 }} fields={['f_min', 'f_max']} log={log} />,
    );

    act(() => {
      fieldOf(log, 'f_min').onBlur();
    });

    const field = fieldOf(log, 'f_min');
    const summary = summaryOf(log);
    // The engine decided FAIL (the coalesced maximum is zero, below the minimum) but `f_max`
    // has never been supplied, so the message would accuse the user of a missing fact.
    expect(field.invalid).toBe(true);
    expect(field.errors.map((error) => error.kind)).toEqual(['validate']);
    expect(field.touched).toBe(true);
    expect(field.visibleErrors).toEqual([]);
    expect(field.showError).toBe(false);
    expect(summary.verdict).toBe('BLOCKED');
    expect(summary.visibleErrorCount).toBe(0);
    expect(summary.unansweredBlockers.map((blocker) => blocker.kind)).toEqual(['rule']);
  });

  it('shows the failure once the operand is answered, and hides it when corrected', () => {
    const log = createLog();
    render(
      <Harness compiled={COMPARISON} values={{ f_min: 5 }} fields={['f_min', 'f_max']} log={log} />,
    );

    act(() => {
      fieldOf(log, 'f_min').onBlur();
    });
    act(() => {
      fieldOf(log, 'f_max').setValue(1);
    });

    // `5 < 1` still fails, but every operand has now been supplied.
    expect(fieldOf(log, 'f_min').showError).toBe(true);
    expect(summaryOf(log).visibleErrorCount).toBe(1);
    expect(summaryOf(log).unansweredBlockers).toEqual([]);
    expect(summaryOf(log).verdict).toBe('BLOCKED');

    act(() => {
      fieldOf(log, 'f_min').setValue(0);
    });
    expect(fieldOf(log, 'f_min').showError).toBe(false);
    expect(fieldOf(log, 'f_min').visibleErrors).toEqual([]);
    expect(summaryOf(log).visibleErrorCount).toBe(0);
    expect(summaryOf(log).verdict).toBe('SUBMIT');
  });

  it('keeps a painted failure painted once its operand question is reopened', () => {
    // The policy unit: an already painted failure is not re-judged by the completeness gate.
    // That is the anti-flicker arm, independent of how the operand became unanswered again.
    const store = new FormStore(
      { compiled: COMPARISON, initialValues: { f_min: 5, f_max: 1 }, access: ACCESS },
      'test',
    );
    const state = store.handle().getField('f_min');
    const view: BindingView = {
      touched: true,
      blurred: true,
      changed: false,
      submitted: false,
      submitting: false,
      refusal: undefined,
      revealed: new Set<string>(),
      initialValue: 5,
      initialHeld: 5,
    };
    const [failure] = visibleErrorsOf(state, view, 'always', {
      incompleteRules: new Set<string>(),
      revealedErrors: new Set<string>(),
    });
    if (failure === undefined) throw new Error('the comparison never failed');
    const key = errorKey(failure);

    expect(
      visibleErrorsOf(state, { ...view, revealed: new Set([key]) }, 'touched', {
        incompleteRules: new Set(['r_min_max']),
        revealedErrors: new Set([key]),
      }).map(errorKey),
    ).toEqual([key]);
    // Without the painted key the same facts are judged afresh and stay silent.
    expect(
      visibleErrorsOf(state, view, 'touched', {
        incompleteRules: new Set(['r_min_max']),
        revealedErrors: new Set<string>(),
      }),
    ).toEqual([]);
  });
});

describe('the summary count', () => {
  it('counts the painted failures, not every blocker', () => {
    const log = createLog();
    render(<Harness compiled={REQUIRED_AB} values={{}} fields={['f_a', 'f_b']} log={log} />);

    expect(summaryOf(log).visibleErrorCount).toBe(0);
    expect(summaryOf(log).unansweredBlockers).toHaveLength(2);

    act(() => {
      fieldOf(log, 'f_a').onBlur();
    });
    expect(summaryOf(log).visibleErrorCount).toBe(1);
    expect(summaryOf(log).visibleMissingRequiredFields).toEqual(['f_a']);
    expect(summaryOf(log).unansweredBlockers).toHaveLength(1);

    act(() => {
      fieldOf(log, 'f_b').onBlur();
    });
    expect(summaryOf(log).visibleErrorCount).toBe(2);
    expect(summaryOf(log).visibleMissingRequiredFields).toEqual(['f_a', 'f_b']);
    expect(summaryOf(log).unansweredBlockers).toEqual([]);
    expect(summaryOf(log).verdict).toBe('BLOCKED');
  });
});

describe('a hidden binding', () => {
  it('never paints its failure, and states the blocker as not yet answered', () => {
    const log = createLog();
    render(
      <Harness
        compiled={HIDDEN}
        values={{ f_show: true }}
        fields={['f_show', 'f_extra']}
        log={log}
      />,
    );

    act(() => {
      fieldOf(log, 'f_extra').onBlur();
    });
    expect(fieldOf(log, 'f_extra').showError).toBe(true);
    expect(summaryOf(log).visibleErrorCount).toBe(1);

    act(() => {
      fieldOf(log, 'f_show').setValue(false);
    });

    const field = fieldOf(log, 'f_extra');
    const summary = summaryOf(log);
    expect(field.visible).toBe(false);
    expect(field.visibleErrors).toEqual([]);
    expect(field.showError).toBe(false);
    expect(summary.visibleBlockingErrors).toEqual([]);
    expect(summary.visibleErrorCount).toBe(0);
    // A hidden requirement does not block: the record no longer asks this device for the value,
    // and nothing about it may be announced.
    expect(summary.verdict).toBe('SUBMIT');
  });
});

describe('the provider policy', () => {
  it('changes what is painted without changing the verdict', () => {
    const log = createLog();
    const view = (showErrors: ShowErrorsPolicy): ReactElement => (
      <Harness
        compiled={REQUIRED_A}
        values={{}}
        showErrors={showErrors}
        fields={['f_a']}
        log={log}
      />
    );
    const { rerender } = render(view('touched'));

    expect(fieldOf(log, 'f_a').showError).toBe(false);
    expect(summaryOf(log).verdict).toBe('BLOCKED');

    rerender(view('always'));
    expect(fieldOf(log, 'f_a').showError).toBe(true);
    expect(summaryOf(log).visibleErrorCount).toBe(1);
    expect(summaryOf(log).verdict).toBe('BLOCKED');

    rerender(view('submit'));
    expect(fieldOf(log, 'f_a').showError).toBe(false);
    expect(summaryOf(log).visibleErrorCount).toBe(0);
    expect(summaryOf(log).verdict).toBe('BLOCKED');

    act(() => {
      fieldOf(log, 'f_a').onBlur();
    });
    // A visit alone does not reveal under `submit`.
    expect(fieldOf(log, 'f_a').showError).toBe(false);

    act(() => {
      void handleOf(log).handleSubmit(() => undefined);
    });
    expect(fieldOf(log, 'f_a').showError).toBe(true);
    expect(summaryOf(log).visibleErrorCount).toBe(1);
    expect(summaryOf(log).verdict).toBe('BLOCKED');
  });

  it('still refuses a submit and reports the blockers while nothing is painted', () => {
    const log = createLog();
    const refusals: number[] = [];
    render(
      <Harness compiled={REQUIRED_A} values={{}} showErrors="submit" fields={['f_a']} log={log} />,
    );

    act(() => {
      void handleOf(log).handleSubmit(
        () => {
          throw new Error('a blocked form must not submit');
        },
        (errors) => refusals.push(errors.length),
      );
    });

    expect(refusals).toEqual([1]);
    expect(summaryOf(log).verdict).toBe('BLOCKED');
    expect(summaryOf(log).visibleErrorCount).toBe(1);
  });
});
