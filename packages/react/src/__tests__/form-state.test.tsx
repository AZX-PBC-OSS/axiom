// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledRule, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField, useFormState } from '@azx-pbc/axiom-react';
import type { FieldProps, FormSummary } from '@azx-pbc/axiom-react';

afterEach(cleanup);

interface Log {
  readonly summaries: Map<string, FormSummary>;
  readonly fields: Map<string, FieldProps>;
}

function createLog(): Log {
  return { summaries: new Map(), fields: new Map() };
}

function SummaryReader({ log }: { readonly log: Log }): ReactElement {
  log.summaries.set('current', useFormState());
  return <span data-testid="summary" />;
}

function FieldReader({
  fieldId,
  log,
}: {
  readonly fieldId: string;
  readonly log: Log;
}): ReactElement {
  log.fields.set(fieldId, useField(fieldId));
  return <span data-testid={fieldId} />;
}

function summaryWith(compiled: CompiledSchema, fieldId = 'f_open'): FormSummary {
  const log = createLog();
  render(
    <FormProvider
      compiled={compiled}
      initialValues={{ [fieldId]: 'nope' }}
      access={[
        { fieldId: 'f_open', access: 'read_write' },
        { fieldId: 'f_other', access: 'read_write' },
      ]}
    >
      <SummaryReader log={log} />
      <FieldReader fieldId={fieldId} log={log} />
    </FormProvider>,
  );
  const summary = log.summaries.get('current');
  if (summary === undefined) throw new Error('the summary never rendered');
  return summary;
}

const FIELDS: CompiledSchema['fields'] = [
  { fieldId: 'f_open', primitive: 'string', control: 'text' },
  { fieldId: 'f_other', primitive: 'string', control: 'text' },
];

const failingValidate: CompiledRule = {
  ruleId: 'r_open',
  kind: 'validate',
  scope: 'field',
  fieldId: 'f_open',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'validate.open',
  expr: {
    kind: 'compare',
    op: '==',
    args: [
      { kind: 'path', path: 'f_open' },
      { kind: 'literal', domain: 'string', value: 'ok' },
    ],
  },
};

describe('the form summary', () => {
  it('states a blocking gate once: in blockers, never re-projected as an error', () => {
    // A hard gate's failing item blocks submission and has no field failure behind it, so the
    // summary is the only place the fact appears. One fact, one list: `blockers` states it and
    // `errors` does not state it again in a second shape.
    const gate: CompiledRule = {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: true },
      gate: {
        hard: true,
        items: [
          {
            itemId: 'i_open',
            expr: { kind: 'literal', domain: 'boolean', value: false },
            messageKey: 'gate.open',
          },
        ],
      },
    };
    const log = createLog();
    render(
      <FormProvider
        compiled={{
          schemaId: 'react_gate_only_fixture',
          schemaVersion: 1,
          exprVersion: 1,
          fields: FIELDS,
          rules: [gate],
        }}
        initialValues={{ f_open: 'ok' }}
        access={[{ fieldId: 'f_open', access: 'read_write' }]}
      >
        <SummaryReader log={log} />
        <FieldReader fieldId="f_open" log={log} />
      </FormProvider>,
    );
    const summary = log.summaries.get('current');
    if (summary === undefined) throw new Error('the summary never rendered');

    expect(summary.errors.filter((error) => error.kind === 'gate')).toEqual([]);
    expect(summary.blockers.filter((blocker) => blocker.kind === 'gate')).toHaveLength(1);
    expect(summary.isValid).toBe(false);
    expect(summary.verdict).not.toBe('SUBMIT');
  });

  it('reports a screen as an error of its own kind and a gate as a blocker', () => {
    const gate: CompiledRule = {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'field',
      evaluateOn: 'client',
      expr: {
        kind: 'call',
        op: 'rule_ok',
        args: [{ kind: 'literal', domain: 'string', value: 'r_open' }],
      },
      gate: {
        hard: true,
        items: [
          {
            itemId: 'i_open',
            expr: {
              kind: 'call',
              op: 'no_blocking',
              args: [{ kind: 'literal', domain: 'string', value: 'validate' }],
            },
            messageKey: 'gate.open',
          },
        ],
      },
    };
    const screen: CompiledRule = {
      ruleId: 'r_screen',
      kind: 'screen',
      scope: 'field',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'screen.check',
      expr: { kind: 'literal', domain: 'boolean', value: false },
      referWhen: { kind: 'literal', domain: 'boolean', value: true },
    };
    const summary = summaryWith({
      schemaId: 'react_gate_fixture',
      schemaVersion: 1,
      exprVersion: 1,
      fields: FIELDS,
      rules: [failingValidate, gate, screen],
    });

    const kinds = summary.errors.map((error) => error.kind);
    expect(kinds).toContain('validate');
    expect(kinds).toContain('screen');
    expect(kinds).not.toContain('gate');
    const screenError = summary.errors.find((error) => error.kind === 'screen');
    expect(screenError).toBeDefined();
    expect(Object.isFrozen(screenError)).toBe(true);
    expect(summary.verdict).not.toBe('SUBMIT');
    expect(summary.blockers.some((blocker) => blocker.kind === 'gate')).toBe(true);
    expect(Object.isFrozen(summary)).toBe(true);
    expect(Object.isFrozen(summary.blockers)).toBe(true);
    expect(Object.isFrozen(summary.blockers[0])).toBe(true);
  });

  it('reports a server-tier check as a deferred handoff, never as a failure', () => {
    const server: CompiledRule = { ...failingValidate, evaluateOn: 'server' };
    const log = createLog();
    render(
      <FormProvider
        compiled={{
          schemaId: 'react_deferred_fixture',
          schemaVersion: 1,
          exprVersion: 1,
          fields: FIELDS,
          rules: [server],
        }}
        initialValues={{ f_open: 'nope' }}
        access={[{ fieldId: 'f_open', access: 'read_write' }]}
      >
        <SummaryReader log={log} />
        <FieldReader fieldId="f_open" log={log} />
      </FormProvider>,
    );

    const field = log.fields.get('f_open');
    expect(field?.errors).toEqual([
      {
        kind: 'deferred',
        blocking: false,
        severity: 'block',
        status: 'DEFERRED',
        messageKey: 'validate.open',
        ruleId: 'r_open',
      },
    ]);
    expect(field?.invalid).toBe(false);
    expect(field?.showError).toBe(false);
    expect(log.summaries.get('current')?.hasDeferredChecks).toBe(true);
  });

  it('separates isValid from ready when only a record-scope rule blocks', () => {
    // A record-scope failure names no field, so no binding is invalid — but the record is not
    // ready. The two answers are deliberately not the same question.
    const recordRule: CompiledRule = {
      ruleId: 'r_record',
      kind: 'validate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'validate.record',
      expr: { kind: 'literal', domain: 'boolean', value: false },
    };
    const summary = summaryWith(
      {
        schemaId: 'react_record_failure_fixture',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_other', primitive: 'string', control: 'text' }],
        rules: [recordRule],
      },
      'f_other',
    );

    expect(summary.isValid).toBe(true);
    expect(summary.verdict).not.toBe('SUBMIT');
    expect(summary.blockers).toHaveLength(1);
  });
});
