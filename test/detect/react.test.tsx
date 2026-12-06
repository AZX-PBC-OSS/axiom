// @vitest-environment jsdom
/**
 * The render-contract lane: are the React bindings render-pure, SSR-deterministic and
 * React-Compiler eligible?
 *
 * The root workspace declares React and the bindings as dev dependencies, so the bindings are
 * imported through their package door (the built entry a host resolves) and React from the root
 * install. The shared fixture lives under `test/support/` so this file never imports a package
 * source tree. JSX is avoided by choice: `e` is `createElement`, so the lane reads as the calls
 * the bindings make.
 */
import {
  Fragment as F,
  StrictMode,
  act,
  cleanup,
  createElement as e,
  fireEvent,
  hydrateRoot,
  render,
  renderToString,
  useEffect,
} from '../a11y/support.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FormProvider,
  useBufferedInput,
  useField,
  useFieldArray,
  useForm,
  useFormState,
  useIdPrefix,
} from '@azx-pbc/axiom-react';
import type { FieldProps, PublishTrace } from '@azx-pbc/axiom-react';
import type { ReactNode } from 'react';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import {
  ADVANCED_ACCESS,
  ADVANCED_SCHEMA,
  ADVANCED_VALUES,
  advancedRows,
} from '../support/react-advanced-fixture.js';

afterEach(cleanup);

type Node = ReturnType<typeof e>;

/** The shared fixture is the widest artifact the bindings already evaluate: buffers, rows, layout. */
function Form(props: {
  readonly children?: ReactNode;
  readonly idPrefix?: string;
  readonly onPublish?: (trace: PublishTrace) => void;
}): Node {
  return e(
    FormProvider,
    {
      compiled: ADVANCED_SCHEMA,
      initialValues: ADVANCED_VALUES,
      access: ADVANCED_ACCESS,
      showErrors: 'touched',
      ...(props.idPrefix === undefined ? {} : { idPrefix: props.idPrefix }),
      ...(props.onPublish === undefined ? {} : { onPublish: props.onPublish }),
    },
    props.children,
  );
}

function textOf(selector: string): string {
  return document.querySelector(selector)?.textContent ?? '';
}

function inputOf(selector: string): HTMLInputElement {
  const element = document.querySelector(selector);
  if (!(element instanceof HTMLInputElement)) {
    throw new Error(`${selector} did not render an input`);
  }
  return element;
}

/** The element ids one binding renders, which are what two providers used to collide on. */
function idsOf(field: FieldProps): readonly string[] {
  return [field.a11y.controlId, field.a11y.errorId, field.a11y.descriptionId].filter(
    (id): id is string => id !== undefined,
  );
}

describe('two providers on one page', () => {
  it('mints distinct ids and keeps two sessions from sharing a value', () => {
    const fields = new Map<string, FieldProps>();
    const prefixes = new Map<string, string>();
    function FieldView({ label }: { readonly label: string }): Node {
      const field = useField('f_line');
      const summary = useFormState();
      fields.set(label, field);
      prefixes.set(label, useIdPrefix());
      return e(
        'div',
        { 'data-form': label },
        e('label', { htmlFor: field.a11y.controlId }, label),
        e('input', { id: field.a11y.controlId, readOnly: true, value: field.text }),
        e('p', { id: field.a11y.descriptionId }, `${label} description`),
        e('output', { 'data-testid': `${label}-dirty` }, String(summary.isDirty)),
      );
    }

    render(
      e(
        F,
        null,
        e(Form, null, e(FieldView, { label: 'A' })),
        e(Form, null, e(FieldView, { label: 'B' })),
      ),
    );

    const a = fields.get('A');
    const b = fields.get('B');
    if (a === undefined || b === undefined) throw new Error('a provider did not render');

    expect(prefixes.get('A')).not.toBe(prefixes.get('B'));
    expect(a.a11y.controlId).not.toBe(b.a11y.controlId);
    for (const id of [...idsOf(a), ...idsOf(b)]) {
      // The failure id is not painted while the field is valid; every id that is painted is
      // named once, and the two sessions never agree on one.
      const painted = document.querySelectorAll(`[id="${id}"]`);
      expect(painted.length, id).toBeLessThanOrEqual(1);
    }
    expect(document.querySelectorAll(`[id="${a.a11y.controlId}"]`)).toHaveLength(1);
    expect(document.querySelectorAll(`[id="${b.a11y.controlId}"]`)).toHaveLength(1);

    act(() => {
      a.setValue('5');
    });

    // The write moved A's session and nothing in B's.
    expect(textOf('[data-testid="A-dirty"]')).toBe('true');
    expect(textOf('[data-testid="B-dirty"]')).toBe('false');
    expect(inputOf(`[id="${b.a11y.controlId}"]`).value).toBe('4');
  });
});

describe('StrictMode', () => {
  it('paints one identical tree after the double render, and warns about nothing', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const renders = new Map<string, number>();
    function FieldView(): Node {
      const field = useField('f_line');
      const summary = useFormState();
      const buffered = useBufferedInput('f_line', { kind: 'decimal' });
      renders.set('fieldView', (renders.get('fieldView') ?? 0) + 1);
      return e(
        'div',
        null,
        e('label', { htmlFor: field.a11y.controlId }, field.text),
        e('input', { id: field.a11y.controlId, readOnly: true, value: buffered.text }),
        e('span', { 'data-testid': 'dirty' }, String(summary.isDirty)),
      );
    }

    const production = render(e(Form, { idPrefix: 'strict-compare' }, e(FieldView)));
    const productionHtml = production.container.innerHTML;

    const strict = render(
      e(StrictMode, null, e(Form, { idPrefix: 'strict-compare' }, e(FieldView))),
    );

    expect(strict.container.innerHTML).toBe(productionHtml);
    // StrictMode invokes the render function twice; it must not leave the tree different.
    expect(renders.get('fieldView')).toBeGreaterThanOrEqual(2);
    expect(errorSpy.mock.calls).toEqual([]);
    expect(warnSpy.mock.calls).toEqual([]);
  });
});

describe('render purity', () => {
  it('does not publish for a render that changes nothing, and never updates during render', () => {
    const traces: PublishTrace[] = [];
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    function FieldView(): Node {
      const field = useField('f_line');
      useFormState();
      useBufferedInput('f_line', { kind: 'decimal' });
      return e('span', null, field.text);
    }
    const page = (): Node =>
      e(
        Form,
        { idPrefix: 'pure', onPublish: (trace: PublishTrace) => traces.push(trace) },
        e(FieldView),
      );
    const view = render(page());
    const before = document.body.innerHTML;
    // Mounting adopts the provider's display props once; that publish is not a render update.
    const publishedAtMount = traces.length;

    view.rerender(page());

    expect(document.body.innerHTML).toBe(before);
    expect(traces).toHaveLength(publishedAtMount);
    expect(errorSpy.mock.calls).toEqual([]);
  });
});

describe('subscriptions', () => {
  it('releases a control subscription on unmount and accepts it again on remount', () => {
    const traces: PublishTrace[] = [];
    const writes = new Map<string, (value: WireValue) => void>();
    function Handle(): Node {
      const form = useForm();
      writes.set('handle', (value) => form.setValue('f_line', value));
      return e('span');
    }
    function FieldSubscriber(): Node {
      const field = useField('f_line');
      writes.set('subscriber', field.setValue);
      return e('span', { 'data-testid': 'field-value' }, field.text);
    }
    function Page({ show }: { readonly show: boolean }): Node {
      return e(
        Form,
        { idPrefix: 'subs', onPublish: (trace: PublishTrace) => traces.push(trace) },
        e(Handle),
        show ? e(FieldSubscriber) : null,
      );
    }

    const view = render(e(Page, { show: true }));
    const write = writes.get('handle');
    if (write === undefined) throw new Error('the handle never rendered');

    act(() => write('5'));
    expect(traces.at(-1)?.bindings).toContain('f_line');

    view.rerender(e(Page, { show: false }));
    traces.length = 0;
    act(() => write('6'));

    // The only field listener unmounted, so the store has no binding left to deliver to.
    expect(traces.at(-1)?.bindings).toEqual([]);
    expect(document.querySelector('[data-testid="field-value"]')).toBeNull();

    view.rerender(e(Page, { show: true }));
    traces.length = 0;
    act(() => write('7'));
    expect(traces.at(-1)?.bindings).toContain('f_line');
    expect(textOf('[data-testid="field-value"]')).toBe('7');
  });
});

describe('a repeating record', () => {
  it('keeps the surviving inputs’ identity across a removal and an append', () => {
    const fields = new Map<string, FieldProps>();
    const mounts = new Map<string, number>();
    function Row({ rowKey }: { readonly rowKey: string | number }): Node {
      const field = useField('f_row_value', rowKey);
      fields.set(String(rowKey), field);
      useEffect(() => {
        mounts.set(String(rowKey), (mounts.get(String(rowKey)) ?? 0) + 1);
      }, [rowKey]);
      return e('input', { 'data-row': String(rowKey), readOnly: true, value: field.text });
    }
    function Rows(): Node {
      const array = useFieldArray('f_rows');
      const first = array.rows[0];
      return e(
        'div',
        null,
        array.rows.map((row) => e(Row, { key: row.bindingKey, rowKey: row.rowKey })),
        e(
          'button',
          {
            'data-testid': 'remove-first',
            onClick: () => {
              if (first !== undefined) array.remove(first.rowKey);
            },
          },
          'remove',
        ),
        e(
          'button',
          {
            'data-testid': 'append',
            onClick: () =>
              array.append({
                f_row_id: 'r99',
                f_row_kind: 'a',
                f_row_choice: 'a',
                f_row_value: 'appended',
              }),
          },
          'append',
        ),
      );
    }

    render(e(Form, { idPrefix: 'rows' }, e(Rows)));

    const rowIds = advancedRows().map((row) =>
      String((row as Record<string, WireValue>)['f_row_id']),
    );
    const survivorKey = rowIds[1];
    if (survivorKey === undefined) throw new Error('the fixture lost its second row');
    const survivor = fields.get(survivorKey);
    const survivorElement = document.querySelector(`[data-row="${survivorKey}"]`);
    if (survivor === undefined || survivorElement === null) {
      throw new Error('row two never rendered');
    }
    const mountsBefore = mounts.get(survivorKey);

    act(() => {
      fireEvent.click(document.querySelector('[data-testid="remove-first"]') as HTMLButtonElement);
    });

    expect(fields.get(survivorKey)).toBe(survivor);
    expect(document.querySelector(`[data-row="${survivorKey}"]`)).toBe(survivorElement);
    expect(mounts.get(survivorKey)).toBe(mountsBefore);

    act(() => {
      fireEvent.click(document.querySelector('[data-testid="append"]') as HTMLButtonElement);
    });

    expect(fields.get(survivorKey)).toBe(survivor);
    expect(document.querySelector(`[data-row="${survivorKey}"]`)).toBe(survivorElement);
  });
});

describe('a buffered control', () => {
  function Buffered({ fieldId }: { readonly fieldId: 'f_line' | 'f_amount' }): Node {
    const input = useBufferedInput(fieldId, { kind: 'decimal' });
    const field = useField(fieldId);
    return e(
      'div',
      null,
      e('input', {
        'data-testid': 'buffer',
        value: input.text,
        onChange: (event: { readonly target: { readonly value: string } }) =>
          input.setText(event.target.value),
      }),
      e('span', { 'data-testid': 'value' }, JSON.stringify(field.value)),
      e('span', { 'data-testid': 'dirty' }, String(input.dirty)),
    );
  }

  it('keeps every keystroke of a half-typed entry and commits the finished one', () => {
    const view = render(e(Form, { idPrefix: 'buffer' }, e(Buffered, { fieldId: 'f_line' })));

    for (const entry of ['1', '12', '12.', '12.5']) {
      fireEvent.change(inputOf('[data-testid="buffer"]'), { target: { value: entry } });
    }

    expect(inputOf('[data-testid="buffer"]').value).toBe('12.5');
    expect(textOf('[data-testid="value"]')).toBe('"12.5"');
    expect(textOf('[data-testid="dirty"]')).toBe('false');

    // A partial entry is kept as typed, not written as zero or null.
    fireEvent.change(inputOf('[data-testid="buffer"]'), { target: { value: '3.' } });
    expect(inputOf('[data-testid="buffer"]').value).toBe('3.');
    expect(textOf('[data-testid="value"]')).toBe('"12.5"');

    // Rebinding the same control to another binding must not carry the entry across.
    view.rerender(e(Form, { idPrefix: 'buffer' }, e(Buffered, { fieldId: 'f_amount' })));
    expect(inputOf('[data-testid="buffer"]').value).toBe('12.5');
    expect(textOf('[data-testid="value"]')).toBe('"12.5"');
  });

  /**
   * Binding reuse: a control reused for a changed binding is documented as a fresh start from that
   * binding's committed value. The store retires an entry whose key no longer matches, so
   * moving back cannot resurrect the abandoned text.
   */
  it('does not resurrect a stale entry when the control returns to an earlier binding', () => {
    const view = render(e(Form, { idPrefix: 'buffer' }, e(Buffered, { fieldId: 'f_line' })));

    fireEvent.change(inputOf('[data-testid="buffer"]'), { target: { value: '3.' } });
    expect(inputOf('[data-testid="buffer"]').value).toBe('3.');

    view.rerender(e(Form, { idPrefix: 'buffer' }, e(Buffered, { fieldId: 'f_amount' })));
    expect(inputOf('[data-testid="buffer"]').value).toBe('12.5');

    view.rerender(e(Form, { idPrefix: 'buffer' }, e(Buffered, { fieldId: 'f_line' })));

    // f_line's committed value is '4'; the abandoned '3.' entry must not come back.
    expect(inputOf('[data-testid="buffer"]').value).toBe('4');
  });

  it('does not resurrect a stale row entry when the control returns to an earlier row', () => {
    function RowBuffered({ rowKey }: { readonly rowKey: string }): Node {
      // A row member is a string; `phone` is only the text carrier that lets '+' be a partial
      // entry rather than an invalid date or decimal.
      const input = useBufferedInput('f_row_value', { kind: 'phone' }, rowKey);
      return e('input', {
        'data-testid': 'row-buffer',
        value: input.text,
        onChange: (event: { readonly target: { readonly value: string } }) =>
          input.setText(event.target.value),
      });
    }

    const view = render(e(Form, { idPrefix: 'row-buffer' }, e(RowBuffered, { rowKey: 'r0' })));

    expect(inputOf('[data-testid="row-buffer"]').value).toBe('value-0');
    fireEvent.change(inputOf('[data-testid="row-buffer"]'), { target: { value: '+' } });
    expect(inputOf('[data-testid="row-buffer"]').value).toBe('+');

    view.rerender(e(Form, { idPrefix: 'row-buffer' }, e(RowBuffered, { rowKey: 'r1' })));
    expect(inputOf('[data-testid="row-buffer"]').value).toBe('value-1');

    view.rerender(e(Form, { idPrefix: 'row-buffer' }, e(RowBuffered, { rowKey: 'r0' })));
    // r0's committed value is 'value-0'; the abandoned '+' entry must not come back.
    expect(inputOf('[data-testid="row-buffer"]').value).toBe('value-0');
  });

  it('holds the same A→B→A answer under StrictMode', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const view = render(
      e(
        StrictMode,
        null,
        e(Form, { idPrefix: 'buffer-strict' }, e(Buffered, { fieldId: 'f_line' })),
      ),
    );

    fireEvent.change(inputOf('[data-testid="buffer"]'), { target: { value: '3.' } });
    expect(inputOf('[data-testid="buffer"]').value).toBe('3.');

    view.rerender(
      e(
        StrictMode,
        null,
        e(Form, { idPrefix: 'buffer-strict' }, e(Buffered, { fieldId: 'f_amount' })),
      ),
    );
    expect(inputOf('[data-testid="buffer"]').value).toBe('12.5');

    view.rerender(
      e(
        StrictMode,
        null,
        e(Form, { idPrefix: 'buffer-strict' }, e(Buffered, { fieldId: 'f_line' })),
      ),
    );

    expect(inputOf('[data-testid="buffer"]').value).toBe('4');
    expect(errorSpy.mock.calls).toEqual([]);
  });
});

describe('a server render', () => {
  function Row({ rowKey }: { readonly rowKey: string | number }): Node {
    const field = useField('f_row_value', rowKey);
    return e('input', { 'data-row': String(rowKey), readOnly: true, value: field.text });
  }
  function Buffered(): Node {
    const input = useBufferedInput('f_line', { kind: 'decimal' });
    const field = useField('f_line');
    return e(
      'div',
      null,
      e('label', { htmlFor: field.a11y.controlId }, field.text),
      e('input', { id: field.a11y.controlId, readOnly: true, value: input.text }),
      e('span', { 'data-testid': 'dirty' }, String(field.dirty)),
    );
  }
  function Rows(): Node {
    const array = useFieldArray('f_rows');
    return e(
      'div',
      null,
      array.rows.map((row) => e(Row, { key: row.bindingKey, rowKey: row.rowKey })),
    );
  }
  function Page(): Node {
    return e(
      F,
      null,
      e(Form, { idPrefix: 'ssr-one' }, e(Buffered), e(Rows)),
      e(Form, { idPrefix: 'ssr-two' }, e(Buffered)),
      // No host prefix: the provider's own useId() is the hydration-safe default it documents.
      e(Form, null, e(Buffered)),
    );
  }

  it('hydrates to the same markup for the same state', () => {
    const element = e(Page);
    const serverHtml = renderToString(element);
    // jsdom serialises the parsed server string differently from React's server string (attribute
    // case, input self-closing); compare the two after the same parse so only real moves differ.
    const expected = document.createElement('div');
    expected.innerHTML = serverHtml;
    const container = document.createElement('div');
    container.innerHTML = serverHtml;
    document.body.appendChild(container);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    let root: { unmount: () => void } | undefined;
    act(() => {
      root = hydrateRoot(container, element);
    });

    expect(container.innerHTML).toBe(expected.innerHTML);
    expect(errorSpy.mock.calls).toEqual([]);

    act(() => root?.unmount());
    container.remove();
  });
});
