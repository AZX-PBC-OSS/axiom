// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { WriteRefusedError } from '@azx-pbc/axiom-runtime';
import type { CompiledField, WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, useBufferedInput, useField, useForm } from '@azx-pbc/axiom-react';
import type {
  BufferedFormat,
  BufferedInput,
  FormatContract,
  ParseOutcome,
  PublishTrace,
} from '@azx-pbc/axiom-react';
import { ADVANCED_ACCESS, ADVANCED_SCHEMA, ADVANCED_VALUES } from './advanced-fixture.js';

afterEach(cleanup);

const DECIMAL: FormatContract = { format: { kind: 'decimal' } };
const INTEGER: FormatContract = { format: { kind: 'integer' } };
const MONEY: FormatContract = {
  format: { kind: 'money' },
  currency: 'USD',
  scale: 2,
  separators: { decimal: '.', group: ',' },
};
const QUANTITY: FormatContract = {
  format: { kind: 'quantity', unit: 'sqm' },
  scale: 2,
  separators: { decimal: '.', group: ',' },
};
const QUANTITY_INTEGER: FormatContract = {
  format: { kind: 'quantity', unit: 'each' },
  scale: 0,
  separators: { decimal: '.', group: ',' },
};
const PHONE: FormatContract = { format: { kind: 'phone' } };
const DATE: FormatContract = { format: { kind: 'date' } };

// Imported lazily through the package's public module graph is unnecessary here: the parse
// contract is exported by the binding, and importing it directly keeps the table readable.
import { formatContractOf, parseEntry, printEntry } from '../store/parse-print.js';

const PARSES: readonly (readonly [string, FormatContract, ParseOutcome])[] = [
  ['', DECIMAL, { kind: 'value', value: null }],
  ['12.', DECIMAL, { kind: 'partial' }],
  ['-', DECIMAL, { kind: 'partial' }],
  ['.', DECIMAL, { kind: 'partial' }],
  ['0.50', DECIMAL, { kind: 'value', value: '0.5' }],
  ['1,200.00', DECIMAL, { kind: 'value', value: '1200' }],
  ['007', DECIMAL, { kind: 'value', value: '7' }],
  ['+12', DECIMAL, { kind: 'value', value: '12' }],
  ['+', DECIMAL, { kind: 'partial' }],
  ['+-12', DECIMAL, { kind: 'invalid', reason: 'buffer.decimal.digits' }],
  ['1\u00A0234.56', DECIMAL, { kind: 'invalid', reason: 'buffer.decimal.digits' }],
  ['-0', DECIMAL, { kind: 'value', value: '0' }],
  ['abc', DECIMAL, { kind: 'invalid', reason: expect.any(String) }],
  ['1.2.3', DECIMAL, { kind: 'invalid', reason: 'buffer.decimal.one_point' }],
  ['1,20', DECIMAL, { kind: 'invalid', reason: expect.any(String) }],
  ['12', INTEGER, { kind: 'value', value: 12 }],
  ['+12', INTEGER, { kind: 'value', value: 12 }],
  ['-', INTEGER, { kind: 'partial' }],
  ['12.5', INTEGER, { kind: 'invalid', reason: 'buffer.integer.no_point' }],
  ['1,000', INTEGER, { kind: 'value', value: 1000 }],
  ['9007199254740992', INTEGER, { kind: 'invalid', reason: expect.any(String) }],
  ['1,200.00', MONEY, { kind: 'value', value: { minor: '120000', currency: 'USD', scale: 2 } }],
  ['0.50', MONEY, { kind: 'value', value: { minor: '50', currency: 'USD', scale: 2 } }],
  ['12.', MONEY, { kind: 'partial' }],
  [
    '12.345',
    MONEY,
    { kind: 'invalid', reason: 'buffer.money.scale_exceeded', params: { scale: 2 } },
  ],
  ['', MONEY, { kind: 'value', value: null }],
  // A quantity writes both members: the amount is canonical decimal text and the unit is the
  // one the control's picker holds, `MODEL-2.1.21`.
  ['24', QUANTITY, { kind: 'value', value: { value: '24', unit: 'sqm' } }],
  ['24.5', QUANTITY, { kind: 'value', value: { value: '24.5', unit: 'sqm' } }],
  ['24.', QUANTITY, { kind: 'partial' }],
  [
    '24.555',
    QUANTITY,
    { kind: 'invalid', reason: 'buffer.money.scale_exceeded', params: { scale: 2 } },
  ],
  ['3', QUANTITY_INTEGER, { kind: 'value', value: { value: '3', unit: 'each' } }],
  ['3.5', QUANTITY_INTEGER, { kind: 'invalid', reason: 'buffer.integer.no_point' }],
  ['+14155550123', PHONE, { kind: 'value', value: '+14155550123' }],
  // E.164 admits any 1–15 digits, so a short complete number is a value, not half-typed text.
  ['+1415', PHONE, { kind: 'value', value: '+1415' }],
  ['+', PHONE, { kind: 'partial' }],
  ['4155550123', PHONE, { kind: 'partial' }],
  ['abc', PHONE, { kind: 'invalid', reason: expect.any(String) }],
  ['+0123456', PHONE, { kind: 'invalid', reason: expect.any(String) }],
  ['2026-03-01', DATE, { kind: 'value', value: '2026-03-01' }],
  ['2026-3', DATE, { kind: 'partial' }],
  ['2026-13-01', DATE, { kind: 'invalid', reason: 'buffer.date.nonexistent_day' }],
  ['03/01/2026', DATE, { kind: 'invalid', reason: 'buffer.date.format' }],
  ['', DATE, { kind: 'value', value: null }],
];

describe('the parse contract', () => {
  it.each(PARSES)('reads %j as %j', (text, contract, expected) => {
    expect(parseEntry(text, contract)).toEqual(expected);
  });

  it.each([
    [undefined, DECIMAL, ''],
    [null, DECIMAL, ''],
    ['0.5', DECIMAL, '0.5'],
    ['12', INTEGER, '12'],
    ['+14155550123', PHONE, '+14155550123'],
    ['2026-03-01', DATE, '2026-03-01'],
    [{ minor: '120000', currency: 'USD', scale: 2 }, MONEY, '1,200.00'],
    [{ minor: '50', currency: 'USD', scale: 2 }, MONEY, '0.50'],
    [{ minor: '-120050', currency: 'USD', scale: 2 }, MONEY, '-1,200.50'],
    [{ minor: '0', currency: 'USD', scale: 2 }, MONEY, '0.00'],
    [{ value: '24', unit: 'sqm' }, QUANTITY, '24'],
    [{ value: '24.5', unit: 'sqm' }, QUANTITY, '24.5'],
    [{ value: '3', unit: 'each' }, QUANTITY_INTEGER, '3'],
  ] as const)('prints %j as %j', (value, contract, expected) => {
    expect(printEntry(value as WireValue | undefined, contract)).toBe(expected);
  });

  it('takes the money domain from the field declaration only', () => {
    const price = ADVANCED_SCHEMA.fields.find((field) => field.fieldId === 'f_price');
    if (price === undefined) throw new Error('the fixture lost its money field');
    expect(formatContractOf(price, { kind: 'money' })).toEqual(MONEY);
    const line = ADVANCED_SCHEMA.fields.find((field) => field.fieldId === 'f_line');
    if (line === undefined) throw new Error('the fixture lost its decimal field');
    expect(() => formatContractOf(line, { kind: 'money' })).toThrow(/currency, scale/);
  });

  it('takes a quantity unit and scale from the field declaration only', () => {
    const area: CompiledField = {
      fieldId: 'f_area',
      primitive: 'quantity',
      units: ['sqm', 'lm'],
      scale: 2,
    };
    expect(formatContractOf(area, { kind: 'quantity', unit: 'sqm' })).toEqual(QUANTITY);
    // The compiler states scale only when the author did; an absent scale is the integer
    // quantity, not a missing format.
    const count: CompiledField = {
      fieldId: 'f_count',
      primitive: 'quantity',
      units: ['each'],
    };
    expect(formatContractOf(count, { kind: 'quantity', unit: 'each' })).toEqual({
      ...QUANTITY_INTEGER,
      format: { kind: 'quantity', unit: 'each' },
    });
    expect(() => formatContractOf(area, { kind: 'quantity', unit: 'kg' })).toThrow(/declares/);
  });
});

interface CaptureLog {
  readonly writes: Map<string, (value: WireValue) => void>;
  readonly resync: Map<string, () => void>;
  readonly commits: Map<string, () => void>;
  readonly resets: Map<string, () => void>;
  /** One entry per store publish, which is once per write. */
  readonly publishes: PublishTrace[];
}

function writerOf(log: CaptureLog, fieldId: string): (value: WireValue) => void {
  const write = log.writes.get(fieldId);
  if (write === undefined) throw new Error(`${fieldId} never rendered`);
  return write;
}

/** The flush and forget callbacks of one buffered control, as its last committed render held them. */
function actionsOf(log: CaptureLog, fieldId: string): Pick<BufferedInput, 'commit' | 'reset'> {
  const commit = log.commits.get(fieldId);
  const reset = log.resets.get(fieldId);
  if (commit === undefined || reset === undefined) throw new Error(`${fieldId} never rendered`);
  return { commit, reset };
}

function resyncOf(log: CaptureLog): () => void {
  const resync = log.resync.get('external');
  if (resync === undefined) throw new Error('the external writer never rendered');
  return resync;
}

function BufferedReader({
  fieldId,
  format,
  log,
  onRefusal,
}: {
  readonly fieldId: string;
  readonly format: BufferedFormat;
  readonly log: CaptureLog;
  /** Stands in for the guard a control installs: the hook rethrows the session's refusal. */
  readonly onRefusal?: (error: unknown) => void;
}): ReactElement {
  const input = useBufferedInput(fieldId, format);
  const field = useField(fieldId);
  log.writes.set(fieldId, field.setValue);
  log.commits.set(fieldId, input.commit);
  log.resets.set(fieldId, input.reset);
  return (
    <div>
      <input
        aria-label={fieldId}
        data-testid={`${fieldId}-kind`}
        value={input.text}
        onChange={(event) => {
          try {
            input.setText(event.target.value);
          } catch (error) {
            if (onRefusal === undefined) throw error;
            onRefusal(error);
          }
        }}
        onBlur={() => input.onBlur()}
      />
      <span data-testid={`${fieldId}-dirty`}>{input.dirty ? 'dirty' : 'clean'}</span>
      <span data-testid={`${fieldId}-kind-value`}>{input.parseKind}</span>
      <span data-testid={`${fieldId}-error`}>{input.parseError ?? ''}</span>
      <span data-testid={`${fieldId}-value`}>{JSON.stringify(field.value)}</span>
      <span data-testid={`${fieldId}-touched`}>{String(field.touched)}</span>
      <span data-testid={`${fieldId}-show-error`}>{String(field.showError)}</span>
    </div>
  );
}

/** Writes an external value, which is how a resync of an untouched buffer is exercised. */
function ExternalWriter({ log }: { readonly log: CaptureLog }): ReactElement {
  const form = useForm();
  log.resync.set('external', () => {
    form.setValue('f_line', '77');
  });
  return <span />;
}

function Harness({
  fieldId,
  format,
  log,
  policy = 'touched',
}: {
  readonly fieldId: string;
  readonly format: BufferedFormat;
  readonly log: CaptureLog;
  readonly policy?: 'touched' | 'always' | 'submit';
}): ReactElement {
  return (
    <FormProvider
      compiled={ADVANCED_SCHEMA}
      initialValues={ADVANCED_VALUES}
      access={ADVANCED_ACCESS}
      showErrors={policy}
      onPublish={(trace) => log.publishes.push(trace)}
    >
      <BufferedReader fieldId={fieldId} format={format} log={log} />
      <ExternalWriter log={log} />
    </FormProvider>
  );
}

function createLog(): CaptureLog {
  return {
    writes: new Map(),
    resync: new Map(),
    commits: new Map(),
    resets: new Map(),
    publishes: [],
  };
}

function text(fieldId: string): string {
  return (document.querySelector(`[data-testid="${fieldId}-kind"]`) as HTMLInputElement).value;
}

function at(fieldId: string, suffix: string): string {
  return document.querySelector(`[data-testid="${fieldId}-${suffix}"]`)?.textContent ?? '';
}

function type(fieldId: string, value: string): void {
  fireEvent.change(document.querySelector(`[data-testid="${fieldId}-kind"]`) as HTMLInputElement, {
    target: { value },
  });
}

describe('a decimal buffer', () => {
  it('keeps a half-typed entry as text and never writes it as zero', () => {
    const log = createLog();
    render(<Harness fieldId="f_line" format={{ kind: 'decimal' }} log={log} />);
    expect(text('f_line')).toBe('4');

    type('f_line', '12.');
    expect(text('f_line')).toBe('12.');
    expect(at('f_line', 'value')).toBe('"4"');
    expect(at('f_line', 'dirty')).toBe('dirty');
    expect(at('f_line', 'kind-value')).toBe('partial');

    type('f_line', '-');
    expect(text('f_line')).toBe('-');
    expect(at('f_line', 'value')).toBe('"4"');

    type('f_line', '12.5');
    expect(at('f_line', 'value')).toBe('"12.5"');
    expect(text('f_line')).toBe('12.5');
  });

  it('commits a grouped entry canonically and keeps the typed spelling', () => {
    const log = createLog();
    render(<Harness fieldId="f_line" format={{ kind: 'decimal' }} log={log} />);

    type('f_line', '1,200.00');
    expect(at('f_line', 'value')).toBe('"1200"');
    expect(at('f_line', 'dirty')).toBe('clean');
    expect(text('f_line')).toBe('1,200.00');
  });

  it('commits the authored empty value for an emptied input', () => {
    const log = createLog();
    render(<Harness fieldId="f_line" format={{ kind: 'decimal' }} log={log} />);
    type('f_line', '');
    expect(at('f_line', 'value')).toBe('null');
  });

  it('reports a refused entry with a stable reason key and writes nothing', () => {
    const log = createLog();
    render(<Harness fieldId="f_line" format={{ kind: 'decimal' }} log={log} />);
    type('f_line', 'abc');
    expect(at('f_line', 'kind-value')).toBe('invalid');
    expect(at('f_line', 'error')).not.toBe('');
    expect(at('f_line', 'value')).toBe('"4"');
  });

  it('resyncs an untouched buffer and leaves a dirty one as typed', () => {
    const log = createLog();
    render(<Harness fieldId="f_line" format={{ kind: 'decimal' }} log={log} />);
    act(() => resyncOf(log)());
    expect(text('f_line')).toBe('77');
    expect(at('f_line', 'dirty')).toBe('clean');

    type('f_line', '3.');
    act(() => writerOf(log, 'f_line')('99'));
    // The buffer is dirty, so the external value is the session's but not the user's text.
    expect(text('f_line')).toBe('3.');
    expect(at('f_line', 'value')).toBe('"99"');
  });

  it('shows an external write that follows a complete keystroke', () => {
    const log = createLog();
    render(<Harness fieldId="f_line" format={{ kind: 'decimal' }} log={log} />);

    // `12.5` is a complete entry, so the keystroke wrote it and the buffer is clean.
    type('f_line', '12.5');
    expect(at('f_line', 'value')).toBe('"12.5"');

    act(() => writerOf(log, 'f_line')('99'));
    expect(text('f_line')).toBe('99');
    expect(at('f_line', 'dirty')).toBe('clean');

    // Blur must not write the entry the external update replaced.
    const published = log.publishes.length;
    act(() => actionsOf(log, 'f_line').commit());
    expect(at('f_line', 'value')).toBe('"99"');
    expect(text('f_line')).toBe('99');
    expect(log.publishes).toHaveLength(published);
  });

  it('leaves the committed value in place when the session refuses a complete entry', () => {
    const log = createLog();
    let refusal: unknown;
    const page = (writable: boolean): ReactElement => (
      <FormProvider
        compiled={ADVANCED_SCHEMA}
        initialValues={ADVANCED_VALUES}
        access={writable ? ADVANCED_ACCESS : []}
      >
        <BufferedReader
          fieldId="f_line"
          format={{ kind: 'decimal' }}
          log={log}
          onRefusal={(error) => {
            refusal = error;
          }}
        />
      </FormProvider>
    );
    const view = render(page(true));
    type('f_line', '5');
    view.rerender(page(false));

    // The refusal reaches the guard outside the hook, and the entry never becomes a draft: the
    // control goes on showing the value the record holds rather than one the session refused.
    type('f_line', '6');
    expect(refusal).toBeInstanceOf(WriteRefusedError);
    expect(at('f_line', 'value')).toBe('"5"');
    expect(text('f_line')).toBe('5');
    expect(at('f_line', 'dirty')).toBe('clean');
  });

  it('starts a fresh buffer when the control is reused for another field', () => {
    const log = createLog();
    const { rerender } = render(
      <Harness fieldId="f_line" format={{ kind: 'decimal' }} log={log} />,
    );
    type('f_line', '3');
    expect(at('f_line', 'value')).toBe('"3"');

    rerender(<Harness fieldId="f_amount" format={{ kind: 'decimal' }} log={log} />);
    expect(text('f_amount')).toBe('12.5');

    act(() => actionsOf(log, 'f_amount').commit());
    expect(at('f_amount', 'value')).toBe('"12.5"');
  });

  it('does not carry a dirty entry into the binding the control now names', () => {
    const log = createLog();
    const { rerender } = render(
      <Harness fieldId="f_line" format={{ kind: 'decimal' }} log={log} />,
    );
    // A partial entry is never written, so a buffer keyed to the component instance would
    // still hold this text and show it over the next binding's committed value.
    type('f_line', '3.');
    expect(text('f_line')).toBe('3.');

    rerender(<Harness fieldId="f_amount" format={{ kind: 'decimal' }} log={log} />);
    expect(text('f_amount')).toBe('12.5');

    act(() => actionsOf(log, 'f_amount').commit());
    expect(at('f_amount', 'value')).toBe('"12.5"');
  });

  it('reveals an entry the user committed, and keeps a partial entry private', () => {
    const log = createLog();
    render(<Harness fieldId="f_line" format={{ kind: 'decimal' }} log={log} policy="touched" />);
    // `0` is a complete entry the minimum rule refuses, so the error is already evaluated. A
    // complete entry is a write, which is the visit `touched` reveals on.
    type('f_line', '0');
    expect(at('f_line', 'kind-value')).toBe('value');
    expect(at('f_line', 'show-error')).toBe('true');

    // Enter commits the value the buffer already holds: a change of provenance, not a new
    // visit, and it must not repaint anything.
    act(() => actionsOf(log, 'f_line').commit());
    expect(at('f_line', 'touched')).toBe('true');
    expect(at('f_line', 'show-error')).toBe('true');

    fireEvent.blur(document.querySelector('[data-testid="f_line-kind"]') as HTMLInputElement);
    expect(at('f_line', 'touched')).toBe('true');
    expect(at('f_line', 'show-error')).toBe('true');
  });

  it('commits a half-typed entry to nothing and leaves it dirty', () => {
    const log = createLog();
    render(<Harness fieldId="f_line" format={{ kind: 'decimal' }} log={log} />);
    type('f_line', '12.');
    expect(at('f_line', 'kind-value')).toBe('partial');

    const published = log.publishes.length;
    const { commit } = actionsOf(log, 'f_line');
    act(() => commit());

    // `12.` is not a value the wire can hold, so a blur must neither write nor clean the buffer.
    expect(at('f_line', 'value')).toBe('"4"');
    expect(text('f_line')).toBe('12.');
    expect(at('f_line', 'kind-value')).toBe('partial');
    expect(at('f_line', 'dirty')).toBe('dirty');
    expect(log.publishes).toHaveLength(published);
  });

  it('resets a refused entry to the committed value without writing', () => {
    const log = createLog();
    render(<Harness fieldId="f_line" format={{ kind: 'decimal' }} log={log} />);
    type('f_line', 'abc');
    expect(at('f_line', 'kind-value')).toBe('invalid');
    expect(at('f_line', 'dirty')).toBe('dirty');

    const published = log.publishes.length;
    const { reset } = actionsOf(log, 'f_line');
    act(() => reset());

    expect(text('f_line')).toBe('4');
    expect(at('f_line', 'kind-value')).toBe('value');
    expect(at('f_line', 'dirty')).toBe('clean');
    expect(at('f_line', 'value')).toBe('"4"');
    expect(log.publishes).toHaveLength(published);
  });
});

describe('an integer buffer', () => {
  it('commits a safe integer number rather than decimal text', () => {
    const log = createLog();
    render(<Harness fieldId="f_count" format={{ kind: 'integer' }} log={log} />);
    expect(text('f_count')).toBe('3');

    type('f_count', '42');

    expect(at('f_count', 'value')).toBe('42');
    expect(at('f_count', 'dirty')).toBe('clean');
  });
});

describe('a phone buffer', () => {
  it('keeps the sign while the number is typed and commits the complete one', () => {
    const log = createLog();
    render(<Harness fieldId="f_phone" format={{ kind: 'phone' }} log={log} />);
    type('f_phone', '+');
    expect(text('f_phone')).toBe('+');
    expect(at('f_phone', 'kind-value')).toBe('partial');
    // An absent value prints as no JSON text at all: the partial entry wrote nothing.
    expect(at('f_phone', 'value')).toBe('');
    type('f_phone', '+14155550123');
    expect(text('f_phone')).toBe('+14155550123');
    expect(at('f_phone', 'value')).toBe('"+14155550123"');
  });
});

describe('a date buffer', () => {
  it('preserves a half-typed date and refuses a day that does not exist', () => {
    const log = createLog();
    render(<Harness fieldId="f_date" format={{ kind: 'date' }} log={log} />);
    type('f_date', '2026-03');
    expect(text('f_date')).toBe('2026-03');
    expect(at('f_date', 'kind-value')).toBe('partial');
    type('f_date', '2026-02-30');
    expect(at('f_date', 'error')).toBe('buffer.date.nonexistent_day');
    type('f_date', '2026-02-28');
    expect(at('f_date', 'value')).toBe('"2026-02-28"');
  });
});

describe('a money buffer', () => {
  it('parses and prints from the declared currency and scale', () => {
    const log = createLog();
    render(<Harness fieldId="f_price" format={{ kind: 'money' }} log={log} />);
    // A printed amount groups its digits at the contract's mark; the wire value stays canonical.
    expect(text('f_price')).toBe('1,200.00');

    type('f_price', '1300.5');
    expect(at('f_price', 'value')).toBe(
      JSON.stringify({ minor: '130050', currency: 'USD', scale: 2 }),
    );
    expect(text('f_price')).toBe('1300.5');
  });
});

describe('buffered callback identities', () => {
  it('keeps setText, commit, onBlur and reset stable across keystrokes', () => {
    const seen: BufferedInput[] = [];
    function Capture(): ReactElement {
      const input = useBufferedInput('f_line', { kind: 'decimal' });
      seen.push(input);
      return (
        <input
          aria-label="capture"
          value={input.text}
          onChange={(event) => input.setText(event.target.value)}
        />
      );
    }
    render(
      <FormProvider
        compiled={ADVANCED_SCHEMA}
        initialValues={ADVANCED_VALUES}
        access={ADVANCED_ACCESS}
      >
        <Capture />
      </FormProvider>,
    );
    const first = seen[0];
    if (first === undefined) throw new Error('the control never rendered');
    const box = document.querySelector('[aria-label="capture"]') as HTMLInputElement;
    fireEvent.change(box, { target: { value: '12.5' } });
    fireEvent.change(box, { target: { value: '12.6' } });
    // Each complete keystroke writes and re-renders, so a render-captured callback would
    // already be stale here.
    expect(seen.length).toBeGreaterThan(1);
    for (const input of seen) {
      expect(input.setText).toBe(first.setText);
      expect(input.commit).toBe(first.commit);
      expect(input.onBlur).toBe(first.onBlur);
      expect(input.reset).toBe(first.reset);
    }
  });
});
