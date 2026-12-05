// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AccessOverlay, CompiledSchema, ValueState } from '@azx-pbc/axiom-runtime';
import {
  AccessSourceError,
  FormProvider,
  useField,
  useForm,
  useFormState,
  useWatch,
} from '@azx-pbc/axiom-react';
import type { FieldProps, FormHandle, FormProviderProps, FormSummary } from '@azx-pbc/axiom-react';
import { HOOKS_ACCESS, HOOKS_SCHEMA, HOOKS_VALUES } from './hooks-fixture.js';

afterEach(cleanup);

interface Log {
  readonly fields: Map<string, FieldProps>;
  readonly watched: Map<string, ValueState>;
  readonly summaries: Map<string, FormSummary>;
  readonly handles: Map<string, FormHandle>;
}

function createLog(): Log {
  return { fields: new Map(), watched: new Map(), summaries: new Map(), handles: new Map() };
}

function summaryOf(log: Log): FormSummary | undefined {
  return log.summaries.get('current');
}

function handleOf(log: Log): FormHandle | undefined {
  return log.handles.get('current');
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

function Watch({ fieldId, log }: { readonly fieldId: string; readonly log: Log }): ReactElement {
  log.watched.set(fieldId, useWatch(fieldId));
  return <span data-testid={`watch-${fieldId}`} />;
}

function Summary({ log }: { readonly log: Log }): ReactElement {
  log.summaries.set('current', useFormState());
  return <span data-testid="summary" />;
}

function Handle({ log }: { readonly log: Log }): ReactElement {
  log.handles.set('current', useForm());
  return <span data-testid="handle" />;
}

/** Everything the hooks hand a component, as bytes, so a leak has a place to show up. */
function hookBytes(log: Log): string {
  const surfaces: unknown[] = [
    ...log.fields.values(),
    ...log.watched.values(),
    summaryOf(log),
    handleOf(log)?.getField('f_secret'),
    handleOf(log)?.getField('f_masked'),
    handleOf(log)?.getField('f_hidden'),
    handleOf(log)?.explainField('f_secret'),
    handleOf(log)?.inspectFieldDeps('f_secret'),
    handleOf(log)?.getState(),
    handleOf(log)?.exportSubmission(),
  ];
  return JSON.stringify(surfaces);
}

describe('the access source', () => {
  it('refuses an overlay supplied beside a projection', () => {
    let refusal: unknown;
    try {
      // A JavaScript host can still supply both. The prop type is a union, so this case is built
      // at the untyped boundary the runtime guard exists for rather than spelled as JSX.
      const bothSources = {
        compiled: HOOKS_SCHEMA,
        initialValues: HOOKS_VALUES,
        access: HOOKS_ACCESS,
        overlay: { accessVersion: 1, defaultAccess: 'read_only', rules: [] },
      } as unknown as FormProviderProps;
      render(createElement(FormProvider, bothSources));
    } catch (error) {
      refusal = error;
    }

    expect(refusal).toBeInstanceOf(AccessSourceError);
    expect((refusal as AccessSourceError).code).toBe('ACCESS_SOURCE_INVALID');
  });
});

describe('a stored write_only value', () => {
  it('never appears in a hook snapshot, subscription, diagnostic or explanation', () => {
    const log = createLog();
    render(
      <FormProvider
        compiled={HOOKS_SCHEMA}
        initialValues={HOOKS_VALUES}
        access={HOOKS_ACCESS}
        maskedDisplay={{ f_masked: '••••' }}
      >
        <FieldReader fieldId="f_secret" log={log} />
        <FieldReader fieldId="f_masked" log={log} />
        <FieldReader fieldId="f_hidden" log={log} />
        <Watch fieldId="f_secret" log={log} />
        <Watch fieldId="f_masked" log={log} />
        <Summary log={log} />
        <Handle log={log} />
      </FormProvider>,
    );

    const bytes = hookBytes(log);
    expect(bytes).not.toContain('SENTINEL-WRITE-ONLY');
    expect(bytes).not.toContain('SENTINEL-MASKED');
    expect(bytes).not.toContain('EXCLUDED-SENTINEL');
    // The test cannot pass by delivering nothing: the surfaces did render the withheld state.
    expect(log.fields.get('f_secret')?.value).toBeUndefined();
    expect(log.fields.get('f_secret')?.access).toBe('write_only');
    expect(log.watched.get('f_secret')).toEqual({ kind: 'withheld', reason: 'write_only' });
  });
});

describe('a masked value', () => {
  it('delivers the host’s mask text and no value, and never masks another field', () => {
    const log = createLog();
    render(
      <FormProvider
        compiled={HOOKS_SCHEMA}
        initialValues={HOOKS_VALUES}
        access={HOOKS_ACCESS}
        maskedDisplay={{ f_masked: '••••', f_name: 'not-a-mask' }}
      >
        <FieldReader fieldId="f_masked" log={log} />
        <FieldReader fieldId="f_name" log={log} />
      </FormProvider>,
    );

    const masked = log.fields.get('f_masked');
    expect(masked?.access).toBe('masked');
    expect(masked?.value).toBeUndefined();
    expect(masked?.maskedText).toBe('••••');
    // The mask text belongs to a masked binding only; a readable field is not decorated.
    expect(log.fields.get('f_name')?.maskedText).toBeUndefined();
  });
});

const LOCKED_SCHEMA: CompiledSchema = {
  schemaId: 'react_locked_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_locked', primitive: 'string', control: 'text' },
    { fieldId: 'f_open', primitive: 'string', control: 'text' },
  ],
  rules: [
    {
      ruleId: 'r_locked',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_locked',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.locked',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'f_locked' },
          { kind: 'literal', domain: 'string', value: 'ok' },
        ],
      },
    },
  ],
};

describe('read-only diagnostics', () => {
  it('are display state and never silence the readiness answer', () => {
    const log = createLog();
    render(
      <FormProvider
        compiled={LOCKED_SCHEMA}
        initialValues={{ f_locked: 'nope' }}
        access={[
          { fieldId: 'f_locked', access: 'read_only' },
          { fieldId: 'f_open', access: 'read_write' },
        ]}
      >
        <FieldReader fieldId="f_locked" log={log} />
        <Summary log={log} />
      </FormProvider>,
    );

    const locked = log.fields.get('f_locked');
    // The bucket is a grouping of the same errors, for display beside a control.
    expect(locked?.readOnlyDiagnostics).toHaveLength(1);
    expect(locked?.readOnlyDiagnostics[0]).toBe(locked?.errors[0]);
    expect(locked?.invalid).toBe(true);
    // The engine still counts the failure, so readiness is decided by it.
    expect(summaryOf(log)?.verdict).not.toBe('SUBMIT');
    expect(summaryOf(log)?.blockers.length).toBeGreaterThan(0);
  });
});

const MASKED_READ_SCHEMA: CompiledSchema = {
  schemaId: 'react_masked_read_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_masked_read', primitive: 'string', control: 'text' },
    { fieldId: 'f_check', primitive: 'string', control: 'text' },
  ],
  rules: [
    {
      ruleId: 'r_check',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_check',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.check',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'call', op: 'len', args: [{ kind: 'path', path: 'f_masked_read' }] },
          { kind: 'literal', domain: 'integer', value: 5 },
        ],
      },
    },
  ],
};

const MASKED_READ_OVERLAY: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_only',
  allowMaskedRead: ['f_masked_read'],
  rules: [
    { kind: 'exact', match: 'f_masked_read', access: 'masked' },
    { kind: 'exact', match: 'f_check', access: 'read_write' },
  ],
};

describe('allowMaskedRead', () => {
  it('lets a rule read a masked value while the hook still delivers none', () => {
    const log = createLog();
    render(
      <FormProvider
        compiled={MASKED_READ_SCHEMA}
        initialValues={{ f_masked_read: 'ABCDE' }}
        overlay={MASKED_READ_OVERLAY}
        maskedDisplay={{ f_masked_read: '•••••' }}
      >
        <FieldReader fieldId="f_masked_read" log={log} />
        <FieldReader fieldId="f_check" log={log} />
      </FormProvider>,
    );

    // The rule saw five characters and passed; the control saw the host's mask and no value.
    expect(log.fields.get('f_check')?.messages).toEqual([]);
    expect(log.fields.get('f_masked_read')?.value).toBeUndefined();
    expect(log.fields.get('f_masked_read')?.maskedText).toBe('•••••');
    expect(JSON.stringify(log.fields.get('f_masked_read'))).not.toContain('ABCDE');
  });

  it('is not implied by a flattened projection, which has no such member', () => {
    const log = createLog();
    render(
      <FormProvider
        compiled={MASKED_READ_SCHEMA}
        initialValues={{ f_masked_read: 'ABCDE' }}
        access={[
          { fieldId: 'f_masked_read', access: 'masked' },
          { fieldId: 'f_check', access: 'read_write' },
        ]}
      >
        <FieldReader fieldId="f_check" log={log} />
      </FormProvider>,
    );

    // Without the lift the read is undecided, and the control is told so rather than told it passed.
    expect(log.fields.get('f_check')?.messages).toEqual([
      {
        ruleId: 'r_check',
        severity: 'block',
        status: 'UNKNOWN',
        messageKey: 'validate.check',
      },
    ]);
  });
});
