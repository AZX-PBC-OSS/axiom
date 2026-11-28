// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  CompiledField,
  CompiledMessage,
  CompiledRule,
  CompiledSchema,
  ExprNode,
} from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  useField,
  useFieldArray,
  useForm,
  useFormatMessage,
} from '@azx-pbc/axiom-react';
import type { FieldError, FormHandle, MessageFormatter } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * A message argument that names an undecided computed value, and a subtree that throws.
 *
 * Both are states a form may legally reach; neither may unmount the page or lose the record.
 */

const FALSE: ExprNode = { kind: 'literal', domain: 'boolean', value: false };
const path = (value: string): ExprNode => ({ kind: 'path', path: value });

function sealedMessage(): CompiledMessage {
  return {
    source: 'The total must equal {total}.',
    locale: 'en',
    nodes: [
      { kind: 'content', value: 'The total must equal ' },
      { kind: 'argument', name: 'total' },
      { kind: 'content', value: '.' },
    ],
  };
}

const ROWS: CompiledField = {
  fieldId: 'f_rows',
  primitive: 'array',
  rowKey: { mode: 'natural', fieldId: 'f_key' },
  fields: [
    { fieldId: 'f_key', primitive: 'string', control: 'text' },
    { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
  ],
};

const FIELDS: readonly CompiledField[] = [
  ROWS,
  { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_other', primitive: 'string', control: 'text' },
];

const ACCESS = [
  { fieldId: 'f_rows', access: 'read_write' as const },
  { fieldId: 'f_key', access: 'read_write' as const },
  { fieldId: 'f_qty', access: 'read_write' as const },
  { fieldId: 'f_total', access: 'read_write' as const },
  { fieldId: 'f_other', access: 'read_write' as const },
];

const SUM_ROWS: ExprNode = {
  kind: 'call',
  op: 'sum',
  args: [
    {
      kind: 'comprehension',
      binder: { name: 'r' },
      source: path('f_rows'),
      valueExpr: path('r.f_qty'),
    },
  ],
};

const RULES: readonly CompiledRule[] = [
  {
    ruleId: 'r_total',
    kind: 'compute',
    scope: 'field',
    fieldId: 'f_total',
    evaluateOn: 'client',
    expr: SUM_ROWS,
  },
  {
    ruleId: 'r_total_matches',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_other',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.total_matches',
    params: { total: path('f_total') },
    expr: FALSE,
  },
];

const SCHEMA: CompiledSchema = {
  schemaId: 'react_provider_resilience',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
  rules: RULES,
  messages: { 'validate.total_matches': { en: sealedMessage() } },
};

function Append(): ReactElement {
  const rows = useFieldArray('f_rows');
  return (
    <button
      type="button"
      onClick={() => {
        rows.append({ f_key: 'r2' });
      }}
    >
      add row
    </button>
  );
}

/**
 * The text of one failure, narrowed to the arms that carry an artifact sentence.
 *
 * A cardinality, option-domain, access or refused-entry failure has no `messageKey` by design;
 * this probe only exists to exercise the formatter, so it states the kind for those rather than
 * reading a member the arm does not have.
 */
function messageTextOf(error: FieldError, format: MessageFormatter): string {
  switch (error.kind) {
    case 'validate':
    case 'deferred':
    case 'gate':
      return format(error.messageKey, error.params);
    case 'required':
      return error.messageKey === undefined ? error.kind : format(error.messageKey, error.params);
    case 'screen':
      return format(error.messageKey);
    case 'cardinality':
    case 'invalid-value':
    case 'access':
    case 'row-key':
      return error.kind;
  }
}

function MessageProbe(): ReactElement {
  const field = useField('f_other');
  const format = useFormatMessage();
  return (
    <div>
      <span data-testid="value">{String(field.value ?? '')}</span>
      {field.visibleErrors.map((error) => (
        <p key={error.kind} data-testid="message">
          {messageTextOf(error, format)}
        </p>
      ))}
    </div>
  );
}

function HandleProbe({
  capture,
}: {
  readonly capture: (handle: FormHandle) => void;
}): ReactElement {
  capture(useForm());
  return <span />;
}

describe('a rule message whose computed argument is undecided', () => {
  it('keeps the page and the record when adding a row makes the argument absent', () => {
    let handle: FormHandle | undefined;
    const capture = (next: FormHandle): void => {
      handle = next;
    };
    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{ f_rows: [{ f_key: 'r1', f_qty: 2 }] }}
        access={ACCESS}
        showErrors="always"
      >
        <HandleProbe capture={capture} />
        <MessageProbe />
        <Append />
      </FormProvider>,
    );

    // The computed total is undecided, so the rule's `total` argument is absent. The
    // documented fallback for an unformattable value is the message key, and the page is up.
    expect(screen.getByTestId('message').textContent).toBe('validate.total_matches');

    act(() => {
      handle?.setValue('f_other', 'typed');
    });
    expect(screen.getByTestId('value').textContent).toBe('typed');

    // The appended row has no quantity yet, so the computed total is undecided and the message
    // argument is absent. The formatter falls back to the key; the page stays up.
    act(() => {
      screen.getByRole('button', { name: 'add row' }).click();
    });

    expect(screen.getByTestId('message').textContent).toBe('validate.total_matches');
    expect(screen.getByTestId('value').textContent).toBe('typed');
    // The record survives the render, including the value typed before the row was added.
    expect(handle?.getValues()['f_other']).toBe('typed');
    expect(handle?.getValues()['f_rows']).toEqual([{ f_key: 'r1', f_qty: 2 }, { f_key: 'r2' }]);
  });
});

const THROWING: CompiledSchema = {
  schemaId: 'react_provider_resilience_throw',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
};

function Boom({ when }: { readonly when: boolean }): ReactElement {
  if (when) throw new Error('a control threw while painting');
  return <span data-testid="boom-not-here" />;
}

function Capture({ capture }: { readonly capture: (handle: FormHandle) => void }): ReactElement {
  capture(useForm());
  return <span />;
}

function boundaryTree(
  when: boolean,
  capture: (handle: FormHandle) => void,
  renderError?: () => ReactElement,
): ReactElement {
  return (
    <FormProvider
      compiled={THROWING}
      initialValues={{}}
      access={[{ fieldId: 'f_note', access: 'read_write' }]}
      {...(renderError === undefined ? {} : { renderError })}
    >
      <Capture capture={capture} />
      <Boom when={when} />
    </FormProvider>
  );
}

describe('a subtree that throws while painting', () => {
  it('renders a diagnostic inside the provider and keeps the session record', () => {
    // A host could not type into a subtree that throws, so this proves the session outlives the
    // failed paint: the handle is captured before the throw and still reads the record after.
    let handle: FormHandle | undefined;
    const capture = (next: FormHandle): void => {
      handle = next;
    };
    const { rerender } = render(boundaryTree(false, capture));
    act(() => {
      handle?.setValue('f_note', 'typed');
    });
    expect(handle?.getValues()['f_note']).toBe('typed');

    rerender(boundaryTree(true, capture));

    expect(screen.getByRole('alert').textContent).toContain('could not be displayed');
    expect(handle?.getValues()['f_note']).toBe('typed');
  });

  it('renders the host fallback when it supplies one', () => {
    render(
      boundaryTree(
        true,
        () => undefined,
        () => <p data-testid="host-fallback">The form is unavailable.</p>,
      ),
    );
    expect(screen.getByTestId('host-fallback').textContent).toBe('The form is unavailable.');
  });
});
