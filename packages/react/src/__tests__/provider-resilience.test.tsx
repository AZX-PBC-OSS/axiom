// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  CompiledField,
  CompiledMessage,
  CompiledRule,
  CompiledSchema,
  ExprNode,
} from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  renderErrorDetail,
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
 * this reader only exists to exercise the formatter, so it states the kind for those rather than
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

function MessageReader(): ReactElement {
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

function HandleReader({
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
        <HandleReader capture={capture} />
        <MessageReader />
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

// JavaScript children can throw outside TypeScript's Error contract. This value has no primitive conversion.
const UNCONVERTIBLE_THROW = Object.create(null) as Error;

function Boom({ when, thrown }: { readonly when: boolean; readonly thrown?: Error }): ReactElement {
  if (when) {
    if (thrown !== undefined) throw thrown;
    throw new Error('a control threw while painting');
  }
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
  thrown?: Error,
): ReactElement {
  return (
    <FormProvider
      compiled={THROWING}
      initialValues={{}}
      access={[{ fieldId: 'f_note', access: 'read_write' }]}
      {...(renderError === undefined ? {} : { renderError })}
    >
      <Capture capture={capture} />
      <Boom when={when} {...(thrown === undefined ? {} : { thrown })} />
    </FormProvider>
  );
}

describe('the shared render-error detail', () => {
  it('spells the message an Error carries', () => {
    expect(renderErrorDetail(new Error('a control threw while painting'))).toBe(
      'a control threw while painting',
    );
  });

  it('spells a thrown value that is not an Error', () => {
    expect(renderErrorDetail('a bare string')).toBe('a bare string');
    expect(renderErrorDetail(7)).toBe('7');
  });

  it('contributes no detail for a value with no conversion contract', () => {
    // A null-prototype object has no `toString`, and a thrown value has no obligation to have
    // one. The fallback keeps the alert and the session instead of throwing a second time.
    expect(renderErrorDetail(UNCONVERTIBLE_THROW)).toBe('');
  });

  it('contributes no detail for an Error whose message cannot become a string', () => {
    const thrown = new Error('a control threw while painting');
    Object.defineProperty(thrown, 'message', { value: Object.create(null) });

    expect(renderErrorDetail(thrown)).toBe('');
  });

  it('contributes no detail when reading an Error message throws', () => {
    const thrown = new Error('a control threw while painting');
    Object.defineProperty(thrown, 'message', {
      get: () => {
        throw new Error('the message getter failed');
      },
    });

    expect(renderErrorDetail(thrown)).toBe('');
  });
});

describe('a subtree that throws while painting', () => {
  it('renders a diagnostic inside the provider and keeps the session record', () => {
    // A host could not type into a subtree that throws, so this proves the session outlives the
    // failed paint: the handle is captured before the throw and still reads the record after.
    let handle: FormHandle | undefined;
    const capture = (next: FormHandle): void => {
      handle = next;
    };
    const { container, rerender } = render(boundaryTree(false, capture));
    act(() => {
      handle?.setValue('f_note', 'typed');
    });
    expect(handle?.getValues()['f_note']).toBe('typed');

    rerender(boundaryTree(true, capture));

    expect(screen.getByRole('alert').textContent).toContain('could not be displayed');
    expect(container.innerHTML).toBe(
      '<div role="alert" data-form-render-error="">This form could not be displayed. The answers already entered are still held by this page.<span data-form-render-error-detail=""> a control threw while painting</span></div>',
    );
    expect(handle?.getValues()['f_note']).toBe('typed');
  });

  it('keeps the diagnostic and session when a thrown value cannot become a string', () => {
    let handle: FormHandle | undefined;
    const capture = (next: FormHandle): void => {
      handle = next;
    };
    const { rerender } = render(boundaryTree(false, capture, undefined, UNCONVERTIBLE_THROW));
    act(() => {
      handle?.setValue('f_note', 'typed');
    });

    rerender(boundaryTree(true, capture, undefined, UNCONVERTIBLE_THROW));

    expect(screen.getByRole('alert').textContent).toContain('could not be displayed');
    expect(handle?.getValues()['f_note']).toBe('typed');
  });

  it('keeps the diagnostic and session when an Error message cannot become a string', () => {
    const thrown = new Error('a control threw while painting');
    Object.defineProperty(thrown, 'message', { value: Object.create(null) });
    let handle: FormHandle | undefined;
    const capture = (next: FormHandle): void => {
      handle = next;
    };
    const { rerender } = render(boundaryTree(false, capture, undefined, thrown));
    act(() => {
      handle?.setValue('f_note', 'typed');
    });

    rerender(boundaryTree(true, capture, undefined, thrown));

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

  it('still propagates a named binding refusal', () => {
    const thrown = new Error('@azx-pbc/axiom-react: an invalid binding');

    expect(() => render(boundaryTree(true, () => undefined, undefined, thrown))).toThrow(thrown);
  });

  it('paints the shared detail conversion’s answer as the fallback’s detail', () => {
    const thrown = new Error('a control threw while painting');
    render(boundaryTree(true, () => undefined, undefined, thrown));

    // One conversion answers every renderer, so the Web and Native fallbacks cannot drift from
    // this module's. The assertion reads the same function the element was built from.
    expect(
      screen.getByRole('alert').querySelector('[data-form-render-error-detail]')?.textContent,
    ).toBe(` ${renderErrorDetail(thrown)}`);
  });

  const REACT_NATIVE_MARKERS: readonly {
    readonly label: string;
    readonly install: () => void;
  }[] = [
    {
      label: 'navigator.product === "ReactNative"',
      install: () => {
        vi.stubGlobal(
          'navigator',
          Object.create(globalThis.navigator, {
            product: { value: 'ReactNative', enumerable: true, configurable: true },
          }),
        );
      },
    },
    {
      label: 'globalThis.RN$Bridgeless === true',
      install: () => {
        vi.stubGlobal('RN$Bridgeless', true);
      },
    },
    {
      label: 'globalThis.nativeFabricUIManager',
      install: () => {
        vi.stubGlobal('nativeFabricUIManager', {});
      },
    },
    {
      label: 'globalThis.__turboModuleProxy',
      install: () => {
        vi.stubGlobal('__turboModuleProxy', () => undefined);
      },
    },
  ];

  it.each(REACT_NATIVE_MARKERS)(
    'returns null instead of DOM elements on React Native ($label) when renderError is omitted and preserves the session record',
    ({ install }) => {
      install();
      let handle: FormHandle | undefined;
      const capture = (next: FormHandle): void => {
        handle = next;
      };
      const { container, rerender } = render(boundaryTree(false, capture));
      act(() => {
        handle?.setValue('f_note', 'typed');
      });
      expect(handle?.getValues()['f_note']).toBe('typed');

      rerender(boundaryTree(true, capture));

      expect(container.querySelector('div, span')).toBeNull();
      expect(container.innerHTML).toBe('');
      expect(screen.queryByRole('alert')).toBeNull();
      expect(handle?.getValues()['f_note']).toBe('typed');
    },
  );

  it('chooses a safe fallback when a global getter throws while it is being chosen', () => {
    // A host is free to trap any global. A secondary throw here would be the same fatal escape
    // the React Native arm exists to prevent, so an unreadable host is treated as "no DOM".
    const readable = globalThis.navigator;
    vi.spyOn(globalThis, 'navigator', 'get').mockReturnValue(
      Object.create(readable, {
        product: {
          get: () => {
            throw new Error('this host traps navigator.product');
          },
        },
      }),
    );
    let handle: FormHandle | undefined;
    const capture = (next: FormHandle): void => {
      handle = next;
    };
    const { container, rerender } = render(boundaryTree(false, capture));
    act(() => {
      handle?.setValue('f_note', 'typed');
    });

    rerender(boundaryTree(true, capture));

    expect(container.innerHTML).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(handle?.getValues()['f_note']).toBe('typed');
  });

  it('still renders a custom renderError callback under a React Native runtime marker', () => {
    vi.stubGlobal(
      'navigator',
      Object.create(globalThis.navigator, {
        product: { value: 'ReactNative', enumerable: true, configurable: true },
      }),
    );
    render(
      boundaryTree(
        true,
        () => undefined,
        () => <p data-testid="native-custom-fallback">Custom native fallback</p>,
      ),
    );
    expect(screen.getByTestId('native-custom-fallback').textContent).toBe('Custom native fallback');
  });
});
