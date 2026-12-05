// @vitest-environment jsdom
/**
 * The required/withheld contract, read from the runtime's own vocabulary.
 *
 * `RequiredStatus` has three answers and only `missing` is the user's failure: `undetermined`
 * covers a server-tier answer this device cannot settle and a value the server withheld
 * (`redacted`). `WithheldReason` has four members and only the three access reasons are the
 * `access` error; `redacted` is the server's decision, not the resolved access, so a writable
 * binding is still editable and must not say otherwise. Its requirement is the server's to
 * settle, so the page paints no required marker or `aria-required` for it: the mark asks a
 * question this reader cannot answer.
 */
import { cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AccessEntry,
  CompiledMessage,
  CompiledSchema,
  EngineFieldState,
  FieldAccess,
  RequiredStatus,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { FormProvider, renderErrorSummary, useField, useFormState } from '@azx-pbc/axiom-react';
import type { FieldError, FieldProps, FormSummary } from '@azx-pbc/axiom-react';
import { bindingErrors } from '../store/errors.js';

afterEach(cleanup);

const BASE: EngineFieldState = {
  fieldId: 'f_email',
  bindingKey: 'f_email',
  primitive: 'string',
  visible: true,
  access: 'read_write',
  value: { kind: 'value', value: 'stored' },
  enabled: true,
  fillable: true,
  systemComputed: false,
  required: true,
  missingRequired: 'satisfied',
  computation: { kind: 'none' },
  messages: [],
};

const STATUSES: readonly RequiredStatus[] = ['satisfied', 'missing', 'undetermined', 'deferred'];
const REASONS = ['masked', 'hidden', 'write_only', 'redacted'] as const;
const ACCESSES: readonly FieldAccess[] = [
  'read_write',
  'read_only',
  'write_only',
  'masked',
  'hidden',
];

function kinds(errors: readonly FieldError[]): readonly string[] {
  return errors.map((error) => error.kind);
}

function stateWith(
  required: boolean,
  missing: RequiredStatus,
  access: FieldAccess,
  reason: (typeof REASONS)[number],
): EngineFieldState {
  return {
    ...BASE,
    access,
    required,
    missingRequired: missing,
    value: { kind: 'withheld', reason },
  };
}

describe('RequiredStatus × WithheldReason × access', () => {
  const CELLS = STATUSES.flatMap((status) =>
    REASONS.flatMap((reason) => ACCESSES.map((access) => ({ status, reason, access }))),
  );

  it.each(CELLS)(
    'missing=$status reason=$reason access=$access derives the decided errors only',
    ({ status, reason, access }) => {
      const derived = bindingErrors(stateWith(true, status, access, reason));
      const required = derived.errors.filter((error) => error.kind === 'required');
      const withheld = derived.errors.filter((error) => error.kind === 'access');

      // Only a decided `missing` is a blocking required failure. `undetermined` is "this device
      // cannot answer" and `deferred` is "the server holds it"; neither accuses the user.
      expect(required).toHaveLength(status === 'missing' ? 1 : 0);
      if (required[0]?.kind === 'required') {
        expect(required[0]).toMatchObject({ blocking: true, status: 'FAIL', missing: 'missing' });
      }

      // Only an access reason withholds under the resolved access. `redacted` is the server's
      // withholding, so it produces no `access` error for any access state.
      expect(withheld).toHaveLength(reason === 'redacted' ? 0 : 1);
      if (withheld[0]?.kind === 'access') {
        expect(withheld[0]).toMatchObject({ blocking: false, access });
      }

      // No rule message is present in this matrix, so the only blocking member is `missing`.
      expect(derived.invalid).toBe(status === 'missing');
      expect(derived.readOnlyDiagnostics).toEqual([]);
      expect(kinds(derived.errors)).not.toContain('validate');
      expect(kinds(derived.errors)).not.toContain('deferred');
    },
  );

  it('never states a required failure for a redacted value, whatever its access', () => {
    for (const access of ACCESSES) {
      const derived = bindingErrors(stateWith(true, 'undetermined', access, 'redacted'));
      expect(kinds(derived.errors), access).not.toContain('required');
      expect(kinds(derived.errors), access).not.toContain('access');
      expect(derived.invalid, access).toBe(false);
    }
  });

  it('keeps a missing binding blocking and named, whether or not access withholds a write', () => {
    for (const access of ACCESSES) {
      const derived = bindingErrors(stateWith(true, 'missing', access, 'redacted'));
      expect(kinds(derived.errors), access).toContain('required');
      expect(derived.invalid, access).toBe(true);
    }
  });
});

function plain(source: string): CompiledMessage {
  return { source, nodes: [{ kind: 'content', value: source }], locale: 'en' };
}

const SCHEMA: CompiledSchema = {
  schemaId: 'react_required_withheld_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [{ fieldId: 'f_email', primitive: 'string', control: 'text', labelKey: 'field.email' }],
  rules: [
    {
      ruleId: 'r_email_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_email',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
    {
      // The server-tier check this device cannot settle: `hasDeferredChecks` states it, and it
      // contributes a non-blocking `deferred` error rather than a failure the device decided.
      ruleId: 'r_email_server',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_email',
      severity: 'block',
      evaluateOn: 'server',
      messageKey: 'validate.email',
      expr: {
        kind: 'call',
        op: 'contains',
        args: [
          { kind: 'path', path: 'f_email' },
          { kind: 'literal', domain: 'string', value: '@' },
        ],
      },
    },
  ],
  messages: {
    'field.email': { en: plain('Email address') },
    'validate.email': { en: plain('This is not an email address.') },
  },
};

const ACCESS: readonly AccessEntry[] = [{ fieldId: 'f_email', access: 'read_write' }];

const VALUES: Readonly<Record<string, WireValue>> = { f_email: 'ada@example.com' };

function textOf(error: FieldError): string {
  switch (error.kind) {
    case 'required':
      return 'Email address is required';
    case 'access':
      return 'Email address is not editable';
    case 'validate':
    case 'deferred':
      return error.messageKey;
    case 'cardinality':
      return `cardinality:${error.bound}`;
    case 'invalid-value':
      return 'Email address no longer offers that value';
    case 'gate':
      return error.messageKey;
    case 'screen':
      return error.screenId;
    case 'row-key':
      return `Another row already uses the key ${String(error.rowKey)}`;
  }
}

interface Log {
  readonly fields: Map<string, FieldProps>;
  readonly summaries: FormSummary[];
}

/** One control painted the way the integration host paints it, so the text is the host's. */
function EmailField({ log }: { readonly log: Log }): ReactElement {
  const field = useField('f_email');
  const summary = useFormState();
  log.fields.set('f_email', field);
  log.summaries.push(summary);
  return (
    <div>
      <label htmlFor={field.a11y.controlId}>Email address{field.a11y.required ? ' *' : ''}</label>
      <input
        id={field.a11y.controlId}
        type="email"
        value={field.text}
        disabled={field.disabled}
        readOnly={field.readOnly}
        aria-required={field.a11y.required}
        aria-invalid={field.a11y.invalid}
      />
      {field.showError ? (
        <p id={field.a11y.errorId} role="alert">
          {field.errors.map(textOf).join(' ')}
        </p>
      ) : null}
      <section role="alert" data-summary="">
        {summary.missingRequiredFields.length === 0 ? null : (
          <p data-missing="">Missing: {summary.missingRequiredFields.join(', ')}</p>
        )}
        {summary.errors.map((error, index) => (
          <p key={`${error.kind}-${String(index)}`} data-error="">
            {textOf(error)}
          </p>
        ))}
      </section>
    </div>
  );
}

const createLog = (): Log => ({ fields: new Map(), summaries: [] });

function fieldOf(log: Log): FieldProps {
  const field = log.fields.get('f_email');
  if (field === undefined) throw new Error('the field did not render');
  return field;
}

function summaryOf(log: Log): FormSummary {
  const summary = log.summaries.at(-1);
  if (summary === undefined) throw new Error('the summary did not render');
  return summary;
}

function mountRedacted(): { log: Log; container: HTMLElement } {
  const log = createLog();
  const { container } = render(
    <FormProvider
      compiled={SCHEMA}
      initialValues={VALUES}
      access={ACCESS}
      redacted={[{ fieldId: 'f_email' }]}
      showErrors="touched"
      idPrefix="form"
    >
      <EmailField log={log} />
    </FormProvider>,
  );
  return { log, container };
}

describe('a redacted but writable required field', () => {
  it('is editable and submits with the requirement deferred to the server', () => {
    const { log, container } = mountRedacted();
    const field = fieldOf(log);
    const summary = summaryOf(log);

    // The value is withheld because the server redacted it; the binding is still writable.
    expect(field.value).toBeUndefined();
    expect(field.access).toBe('read_write');
    expect(field.mayWrite).toBe(true);
    expect(field.required).toBe(true);
    // The server-tier check is a handoff (`deferred`, non-blocking), never a required or
    // access failure the device decided.
    expect(field.errors.map((error) => error.kind)).toEqual(['deferred']);
    expect(field.errors.some((error) => error.blocking)).toBe(false);
    expect(field.invalid).toBe(false);
    expect(field.showError).toBe(false);

    // A redacted value is one the server holds, so the requirement is the server's to enforce:
    // the record submits, nothing blocks, and no field is named as a missing value.
    expect(summary.errors).toEqual([]);
    expect(summary.missingRequiredFields).toEqual([]);
    expect(summary.blockers).toEqual([]);
    expect(summary.verdict).toBe('SUBMIT');
    expect(summary.isValid).toBe(true);
    // The announced summary is derived from the same blocking errors, so it has nothing to say.
    expect(
      renderErrorSummary({
        errors: summary.errors.map((error) => ({ message: textOf(error) })),
        fields: SCHEMA.fields,
        translate: (key) => key,
        idPrefix: 'form',
      }),
    ).toBeUndefined();

    // The exact paint: the label with no required marker, an empty editable input, no alert
    // text in the control and no text in the summary announcement. The mark is absent because
    // the value is the server's handoff: a requirement the reader cannot settle is not one the
    // page announces, whatever the access answer permits.
    expect(container.textContent).toBe('Email address');
    expect(container.querySelectorAll('[role="alert"] p')).toHaveLength(0);
    const input = container.querySelector('input');
    expect(input?.value).toBe('');
    expect(input?.disabled).toBe(false);
    expect(input?.readOnly).toBe(false);
    expect(input?.getAttribute('aria-required')).toBe('false');
    expect(input?.getAttribute('aria-invalid')).toBe('false');
  });

  it('still names a decided missing required value as blocking and missing', () => {
    const log = createLog();
    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{}}
        access={ACCESS}
        showErrors="submit"
        idPrefix="form"
      >
        <EmailField log={log} />
      </FormProvider>,
    );
    const field = fieldOf(log);
    const summary = summaryOf(log);
    expect(field.value).toBeUndefined();
    expect(field.errors.map((error) => error.kind)).toContain('required');
    expect(field.errors.find((error) => error.kind === 'required')).toMatchObject({
      blocking: true,
      missing: 'missing',
    });
    expect(field.invalid).toBe(true);
    expect(summary.missingRequiredFields).toEqual(['f_email']);
    expect(summary.errors.map((error) => error.kind)).toEqual(['required']);
    expect(summary.verdict).not.toBe('SUBMIT');
  });

  it('states the deferred nature through ready and hasDeferredChecks, never a failure', () => {
    const { log } = mountRedacted();
    const summary = summaryOf(log);
    expect(summary.verdict).toBe('SUBMIT');
    expect(summary.hasDeferredChecks).toBe(true);
    // The runtime keeps the two answers distinct; a host that needs "waiting" reads `ready`,
    // and `isValid` states only the failures the device has decided.
    expect(summary.isValid).toBe(true);
  });
});

const WITHHELD_SCHEMA: CompiledSchema = {
  ...SCHEMA,
  fields: [
    { fieldId: 'f_mask', primitive: 'string', control: 'text', labelKey: 'field.email' },
    { fieldId: 'f_secret', primitive: 'string', control: 'text', labelKey: 'field.email' },
    { fieldId: 'f_hidden', primitive: 'string', control: 'text', labelKey: 'field.email' },
  ],
  rules: ['f_mask', 'f_secret', 'f_hidden'].flatMap((fieldId) => [
    {
      ruleId: `r_${fieldId}_required`,
      kind: 'required' as const,
      scope: 'field' as const,
      fieldId,
      evaluateOn: 'client' as const,
      expr: { kind: 'literal' as const, domain: 'boolean' as const, value: true },
    },
    {
      ruleId: `r_${fieldId}_server`,
      kind: 'validate' as const,
      scope: 'field' as const,
      fieldId,
      severity: 'block' as const,
      evaluateOn: 'server' as const,
      messageKey: 'validate.email',
      expr: {
        kind: 'call' as const,
        op: 'contains' as const,
        args: [
          { kind: 'path' as const, path: fieldId },
          { kind: 'literal' as const, domain: 'string' as const, value: '@' },
        ],
      },
    },
  ]),
};

const WITHHELD_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_mask', access: 'masked' },
  { fieldId: 'f_secret', access: 'write_only' },
  { fieldId: 'f_hidden', access: 'hidden' },
];

const WITHHELD_VALUES: Readonly<Record<string, WireValue>> = {
  f_mask: 'masked-value',
  f_secret: 'stored-secret',
  f_hidden: 'hidden-value',
};

describe('the access error only names an access withholding', () => {
  function FieldReader({
    fieldId,
    log,
  }: {
    readonly fieldId: string;
    readonly log: Map<string, FieldProps>;
  }): ReactElement {
    const field = useField(fieldId);
    log.set(fieldId, field);
    return <span />;
  }

  function SummaryReader({ log }: { readonly log: FormSummary[] }): ReactElement {
    log.push(useFormState());
    return <span />;
  }

  it('emits masked, write_only and hidden, and never redacted', () => {
    const log = new Map<string, FieldProps>();
    const summaries: FormSummary[] = [];
    render(
      <FormProvider
        compiled={WITHHELD_SCHEMA}
        initialValues={WITHHELD_VALUES}
        access={WITHHELD_ACCESS}
        maskedDisplay={{ f_mask: '••••' }}
      >
        <FieldReader fieldId="f_mask" log={log} />
        <FieldReader fieldId="f_secret" log={log} />
        <FieldReader fieldId="f_hidden" log={log} />
        <SummaryReader log={summaries} />
      </FormProvider>,
    );
    const accessOf = (fieldId: string): FieldProps['errors'][number] | undefined =>
      log.get(fieldId)?.errors.find((error) => error.kind === 'access');

    expect(accessOf('f_mask')).toMatchObject({ kind: 'access', access: 'masked', blocking: false });
    expect(accessOf('f_secret')).toMatchObject({
      kind: 'access',
      access: 'write_only',
      blocking: false,
    });
    // A hidden binding has no painted control; the binding still reports why it shows no value.
    expect(accessOf('f_hidden')).toMatchObject({
      kind: 'access',
      access: 'hidden',
      blocking: false,
    });
    // A stored value satisfies the requirement in every one of these states.
    for (const fieldId of ['f_mask', 'f_secret', 'f_hidden']) {
      expect(
        log.get(fieldId)?.errors.map((error) => error.kind),
        fieldId,
      ).not.toContain('required');
    }
    // The access error is display-only: it never names a missing value and never blocks.
    const summary = summaries.at(-1);
    expect(summary?.missingRequiredFields).toEqual([]);
    expect(summary?.errors).toEqual([]);
    expect(summary?.isValid).toBe(true);
  });
});
