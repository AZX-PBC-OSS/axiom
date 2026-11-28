// @vitest-environment jsdom
/**
 * The buffer is the BINDING's, not the component instance's.
 *
 * A control reused for another field or row must start from that binding's committed value in
 * both directions: leaving a binding abandons the entry typed for it, so returning to it cannot
 * resurrect text the user entered against a binding the control no longer showed.
 */
import { StrictMode, useEffect } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, useBufferedInput, useField, useFieldArray } from '@azx-pbc/axiom-react';
import { ADVANCED_ACCESS, ADVANCED_SCHEMA, ADVANCED_VALUES } from './advanced-fixture.js';

afterEach(cleanup);

/** Three rows whose committed values are canonical decimals, so a draft is visibly not one. */
const ROWS: readonly WireValue[] = Array.from({ length: 3 }, (_, index) => ({
  f_row_id: `r${String(index)}`,
  f_row_kind: 'a',
  f_row_choice: 'a',
  f_row_value: String(index + 1),
}));

const VALUES: Readonly<Record<string, WireValue>> = { ...ADVANCED_VALUES, f_rows: [...ROWS] };

interface ProviderProps {
  readonly children?: ReactNode;
  readonly idPrefix: string;
  readonly values?: Readonly<Record<string, WireValue>>;
}

function Provider({ children, idPrefix, values = VALUES }: ProviderProps): ReactElement {
  return (
    <FormProvider
      compiled={ADVANCED_SCHEMA}
      initialValues={values}
      access={ADVANCED_ACCESS}
      showErrors="touched"
      idPrefix={idPrefix}
    >
      {children}
    </FormProvider>
  );
}

interface ControlProps {
  readonly label: string;
  readonly fieldId: string;
  readonly rowKey?: string | number;
}

/** One buffered control whose binding is named by props, as a host renders a reused control. */
function Control({ label, fieldId, rowKey }: ControlProps): ReactElement {
  const input = useBufferedInput(fieldId, { kind: 'decimal' }, rowKey);
  const field = useField(fieldId, rowKey);
  return (
    <div>
      <input
        aria-label={label}
        value={input.text}
        onChange={(event) => input.setText(event.target.value)}
      />
      <span data-testid={`${label}-dirty`}>{input.dirty ? 'dirty' : 'clean'}</span>
      <span data-testid={`${label}-value`}>{JSON.stringify(field.value)}</span>
    </div>
  );
}

function inputOf(label: string): HTMLInputElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  if (!(element instanceof HTMLInputElement)) throw new Error(`${label} did not render an input`);
  return element;
}

function textOf(testId: string): string {
  return document.querySelector(`[data-testid="${testId}"]`)?.textContent ?? '';
}

function typeInto(label: string, value: string): void {
  fireEvent.change(inputOf(label), { target: { value } });
}

/** A structural control over the fixture's rows, so a row can be removed while buffered. */
function RemoveRow({ rowKey }: { readonly rowKey: string }): ReactElement {
  const array = useFieldArray('f_rows');
  return (
    <button type="button" onClick={() => array.remove(rowKey)}>
      remove
    </button>
  );
}

/** Publishes one binding's writer, so a test can move a value while the control is away. */
function WriterSink({
  fieldId,
  sink,
}: {
  readonly fieldId: string;
  readonly sink: Map<string, (value: WireValue) => void>;
}): ReactElement {
  const field = useField(fieldId);
  sink.set(fieldId, field.setValue);
  return <span />;
}

describe('a control reused for another binding', () => {
  /**
   * The two fields hold different committed values and different drafts. Each direction must
   * start from the committed value of the binding the control now names.
   */
  it('starts from the committed value in both directions', () => {
    const view = render(
      <Provider idPrefix="both-ways">
        <Control label="buffer" fieldId="f_line" />
      </Provider>,
    );

    expect(inputOf('buffer').value).toBe('4');
    typeInto('buffer', '3.');
    expect(inputOf('buffer').value).toBe('3.');

    view.rerender(
      <Provider idPrefix="both-ways">
        <Control label="buffer" fieldId="f_amount" />
      </Provider>,
    );
    expect(inputOf('buffer').value).toBe('12.5');
    expect(textOf('buffer-dirty')).toBe('clean');

    typeInto('buffer', '12.');
    expect(inputOf('buffer').value).toBe('12.');

    view.rerender(
      <Provider idPrefix="both-ways">
        <Control label="buffer" fieldId="f_line" />
      </Provider>,
    );
    // f_line's committed value is 4: neither abandoned partial entry comes back.
    expect(inputOf('buffer').value).toBe('4');
    expect(textOf('buffer-dirty')).toBe('clean');
    expect(textOf('buffer-value')).toBe('"4"');

    // The control buffers normally again once it is bound to a binding it has returned to.
    typeInto('buffer', '5.');
    expect(inputOf('buffer').value).toBe('5.');
    expect(textOf('buffer-value')).toBe('"4"');
  });

  it('keeps a committed entry the user wrote rather than the draft it replaced', () => {
    const view = render(
      <Provider idPrefix="committed">
        <Control label="buffer" fieldId="f_line" />
      </Provider>,
    );

    typeInto('buffer', '3');
    expect(textOf('buffer-value')).toBe('"3"');
    view.rerender(
      <Provider idPrefix="committed">
        <Control label="buffer" fieldId="f_amount" />
      </Provider>,
    );
    expect(inputOf('buffer').value).toBe('12.5');
    view.rerender(
      <Provider idPrefix="committed">
        <Control label="buffer" fieldId="f_line" />
      </Provider>,
    );
    // The entry was written to f_line, so its committed value is what the binding shows.
    expect(inputOf('buffer').value).toBe('3');
    expect(textOf('buffer-dirty')).toBe('clean');
  });

  it('resyncs a binding whose committed value moved while the control was away', () => {
    const writes = new Map<string, (value: WireValue) => void>();
    const page = (fieldId: 'f_line' | 'f_amount'): ReactElement => (
      <Provider idPrefix="moved">
        <WriterSink fieldId="f_line" sink={writes} />
        <Control label="buffer" fieldId={fieldId} />
      </Provider>
    );
    const view = render(page('f_line'));

    typeInto('buffer', '3.');
    view.rerender(page('f_amount'));
    expect(inputOf('buffer').value).toBe('12.5');

    const write = writes.get('f_line');
    if (write === undefined) throw new Error('f_line never rendered');
    act(() => write('9'));

    view.rerender(page('f_line'));
    expect(inputOf('buffer').value).toBe('9');
    expect(textOf('buffer-dirty')).toBe('clean');
  });
});

describe('rapid keystrokes across a binding change', () => {
  it('drops the entry typed before the change and keeps the one typed after it', () => {
    function Page({ fieldId }: { readonly fieldId: 'f_line' | 'f_amount' }): ReactElement {
      return (
        <Provider idPrefix="rapid">
          <Control label="buffer" fieldId={fieldId} />
        </Provider>
      );
    }
    const view = render(<Page fieldId="f_line" />);

    typeInto('buffer', '3.');
    view.rerender(<Page fieldId="f_amount" />);
    // A keystroke that lands in the new binding before any other interaction.
    typeInto('buffer', '12.');
    expect(inputOf('buffer').value).toBe('12.');

    view.rerender(<Page fieldId="f_line" />);
    expect(inputOf('buffer').value).toBe('4');

    typeInto('buffer', '3.');
    view.rerender(<Page fieldId="f_amount" />);
    // The earlier 12. draft was abandoned when the control returned to f_line.
    expect(inputOf('buffer').value).toBe('12.5');
    expect(textOf('buffer-dirty')).toBe('clean');
  });
});

describe('a row binding on the same field', () => {
  it('starts each row from its own committed value', () => {
    const view = render(
      <Provider idPrefix="row-key">
        <Control label="row-buffer" fieldId="f_row_value" rowKey="r0" />
      </Provider>,
    );
    expect(inputOf('row-buffer').value).toBe('1');

    typeInto('row-buffer', '9.');
    view.rerender(
      <Provider idPrefix="row-key">
        <Control label="row-buffer" fieldId="f_row_value" rowKey="r1" />
      </Provider>,
    );
    expect(inputOf('row-buffer').value).toBe('2');

    view.rerender(
      <Provider idPrefix="row-key">
        <Control label="row-buffer" fieldId="f_row_value" rowKey="r0" />
      </Provider>,
    );
    // Row zero's abandoned 9. entry is gone; its committed value is 1.
    expect(inputOf('row-buffer').value).toBe('1');
    expect(textOf('row-buffer-dirty')).toBe('clean');
  });

  it('does not carry a draft across a row removal to the surviving row', () => {
    function Page({ rowKey }: { readonly rowKey: string }): ReactElement {
      return (
        <Provider idPrefix="row-removal">
          <Control label="row-buffer" fieldId="f_row_value" rowKey={rowKey} />
          <RemoveRow rowKey="r1" />
        </Provider>
      );
    }

    const view = render(<Page rowKey="r1" />);
    typeInto('row-buffer', '9.');
    expect(inputOf('row-buffer').value).toBe('9.');

    act(() => {
      fireEvent.click(document.querySelector('button') as HTMLButtonElement);
    });
    view.rerender(<Page rowKey="r0" />);

    // Row one was removed while buffered; row zero's own committed value is what the control
    // now shows, and row zero's control never held row one's entry.
    expect(inputOf('row-buffer').value).toBe('1');
    expect(textOf('row-buffer-dirty')).toBe('clean');
  });
});

describe('the buffer lifecycle', () => {
  it('keeps a control independent of the same binding in another provider', () => {
    render(
      <>
        <Provider idPrefix="left">
          <Control label="left-buffer" fieldId="f_line" />
        </Provider>
        <Provider idPrefix="right">
          <Control label="right-buffer" fieldId="f_line" />
        </Provider>
      </>,
    );

    typeInto('left-buffer', '3.');
    expect(inputOf('left-buffer').value).toBe('3.');
    // The other provider's session committed 4, and its buffer holds no draft.
    expect(inputOf('right-buffer').value).toBe('4');
    expect(textOf('right-buffer-dirty')).toBe('clean');

    typeInto('right-buffer', '8.');
    expect(inputOf('right-buffer').value).toBe('8.');
    expect(inputOf('left-buffer').value).toBe('3.');
  });

  it('starts from the committed value again after an unmount and remount', () => {
    const first = render(
      <Provider idPrefix="remount">
        <Control label="buffer" fieldId="f_line" />
      </Provider>,
    );
    typeInto('buffer', '3.');
    expect(inputOf('buffer').value).toBe('3.');
    first.unmount();

    render(
      <Provider idPrefix="remount">
        <Control label="buffer" fieldId="f_line" />
      </Provider>,
    );
    expect(inputOf('buffer').value).toBe('4');
    expect(textOf('buffer-dirty')).toBe('clean');
  });

  it('keeps a draft retired across StrictMode’s double render and warns about nothing', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const page = (fieldId: 'f_line' | 'f_amount'): ReactElement => (
      <StrictMode>
        <Provider idPrefix="strict-buffer">
          <Control label="buffer" fieldId={fieldId} />
        </Provider>
      </StrictMode>
    );
    const view = render(page('f_line'));

    typeInto('buffer', '3.');
    view.rerender(page('f_amount'));
    expect(inputOf('buffer').value).toBe('12.5');

    view.rerender(page('f_line'));
    expect(inputOf('buffer').value).toBe('4');
    expect(textOf('buffer-dirty')).toBe('clean');
    expect(errorSpy.mock.calls).toEqual([]);
    expect(warnSpy.mock.calls).toEqual([]);
  });
});

describe('callbacks a host captured earlier', () => {
  it('marks the binding the control names now, not the one it was captured for', () => {
    const seen: { onBlur?: () => void } = {};
    function Switching({ fieldId }: { readonly fieldId: string }): ReactElement {
      const input = useBufferedInput(fieldId, { kind: 'decimal' });
      const field = useField(fieldId);
      useEffect(() => {
        seen.onBlur ??= input.onBlur;
      });
      return (
        <div>
          <span data-testid="touched">{String(field.touched)}</span>
        </div>
      );
    }
    const view = render(
      <Provider idPrefix="stale-blur">
        <Switching fieldId="f_line" />
      </Provider>,
    );
    view.rerender(
      <Provider idPrefix="stale-blur">
        <Switching fieldId="f_amount" />
      </Provider>,
    );
    const blur = seen.onBlur;
    if (blur === undefined) throw new Error('the mount blur was never captured');
    act(() => blur());
    // The blur visited the binding the control names now; a render-captured blur would have
    // visited the binding it was typed against instead.
    expect(textOf('touched')).toBe('true');

    view.rerender(
      <Provider idPrefix="stale-blur">
        <Switching fieldId="f_line" />
      </Provider>,
    );
    expect(textOf('touched')).toBe('false');
  });
});
