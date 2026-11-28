import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { evaluateExpr, UNKNOWN } from '@azx-pbc/axiom-runtime';
import type { RuntimeValue, WireValue } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  EvaluationInput,
  ExprEvaluation,
  ExpressionDeclarations,
  Outcome,
} from '@azx-pbc/axiom-runtime';

const fields: readonly CompiledField[] = [
  { fieldId: 'f_reading', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
  { fieldId: 'f_note', primitive: 'string', control: 'text' },
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_today', primitive: 'date', control: 'date' },
  { fieldId: 'f_at', primitive: 'instant', control: 'datetime' },
  { fieldId: 'f_total', primitive: 'money', control: 'money' },
  { fieldId: 'f_slot', primitive: 'timeslot', control: 'timeslot' },
  {
    fieldId: 'f_lines',
    primitive: 'array',
    fields: [
      { fieldId: 'f_line_note', primitive: 'string', control: 'text' },
      { fieldId: 'f_line_total', primitive: 'money', control: 'money' },
      { fieldId: 'f_line_slot', primitive: 'timeslot', control: 'timeslot' },
    ],
  },
  { fieldId: 'f_address', primitive: 'record', fields: [] },
];

const declarations: ExpressionDeclarations = {
  fields,
  context: {
    roots: [
      { path: 'region', primitive: 'string' },
      { path: 'nickname', primitive: 'string', nullability: 'optional' },
    ],
  },
};

function run(source: string, input: EvaluationInput = { values: {} }): ExprEvaluation {
  const compiled = compileExpr(source, declarations);
  if (!compiled.ok) {
    throw new Error(
      `\`${source}\` did not compile: ${compiled.diagnostics
        .map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`)
        .join(' | ')}`,
    );
  }
  return evaluateExpr(compiled.expression, input, {});
}

function value(source: string, input: EvaluationInput = { values: {} }): RuntimeValue {
  const result = run(source, input);
  if (result.kind === 'failed') throw new Error(`\`${source}\` failed: ${result.diagnostic.code}`);
  return result.value;
}

function outcome(source: string, input: EvaluationInput = { values: {} }): Outcome {
  const result = run(source, input);
  if (result.kind !== 'outcome') throw new Error(`\`${source}\` produced ${result.kind}`);
  return result.outcome;
}

/** The refusal one expression compile raised, failing when it compiled instead. */
function compileRefusal(source: string): { code: string; detail: string } {
  const compiled = compileExpr(source, declarations);
  if (compiled.ok) throw new Error(`\`${source}\` compiled but should have been refused`);
  const [diagnostic] = compiled.diagnostics;
  if (diagnostic === undefined) throw new Error(`\`${source}\` was refused without a diagnostic`);
  return { code: diagnostic.code, detail: diagnostic.detail };
}

const AUD = 'money { "minor": "%s", "currency": "AUD", "scale": 2 }';
const aud = (minor: string): string => AUD.replace('%s', minor);

/** A bookable slot, typed so spreading it into a malformed probe keeps its members. */
const SLOT = {
  slotId: 'slot_0900',
  localDate: '2026-11-20',
  start: '2026-11-20T09:00:00.000Z',
  end: '2026-11-20T10:00:00.000Z',
} as const satisfies WireValue;

const CONTEXT_PRESENCE_CASES: readonly (readonly [
  string,
  EvaluationInput,
  Outcome,
  Outcome,
  Outcome,
])[] = [
  ['a required root the host omits', { values: {} }, 'FAIL', 'FAIL', 'UNKNOWN'],
  ['an optional root the host omits', { values: {} }, 'FAIL', 'PASS', 'PASS'],
  ['an explicit null', { values: {}, context: { region: null } }, 'FAIL', 'FAIL', 'PASS'],
  ['an empty string', { values: {}, context: { region: '' } }, 'PASS', 'FAIL', 'PASS'],
  ['a value', { values: {}, context: { region: 'north' } }, 'PASS', 'FAIL', 'FAIL'],
];

describe('context presence', () => {
  it.each(CONTEXT_PRESENCE_CASES)(
    'answers %s through present, absent and empty',
    (label: string, input: EvaluationInput, present: Outcome, absent: Outcome, empty: Outcome) => {
      const path = label.startsWith('an optional') ? 'context.nickname' : 'context.region';
      expect(outcome(`present(${path})`, input), label).toBe(present);
      expect(outcome(`absent(${path})`, input), label).toBe(absent);
      expect(outcome(`empty(${path})`, input), label).toBe(empty);
    },
  );

  it('treats a reserved root the environment omits as undetermined, not absent', () => {
    // Presence stays boolean; only the required-root classification changes, so this is
    // the difference between an omitted required root and a genuinely absent optional one.
    expect(outcome('present(context.record_date)', { values: {} })).toBe('FAIL');
    expect(outcome('absent(context.record_date)', { values: {} })).toBe('FAIL');
    expect(outcome('empty(context.record_date)', { values: {} })).toBe('UNKNOWN');
  });
});

describe('empty', () => {
  it.each([
    ['an absent value', 'f_note', { values: {} }, true],
    ['an explicit null', 'f_note', { values: { f_note: null } }, true],
    ['an empty string', 'f_note', { values: { f_note: '' } }, true],
    ['a non-empty value', 'f_note', { values: { f_note: 'x' } }, false],
    ['an empty list', 'f_lines', { values: { f_lines: [] } }, true],
    ['a non-empty list', 'f_lines', { values: { f_lines: [{ f_line_note: 'x' }] } }, false],
    ['a zero', 'f_reading', { values: { f_reading: 0 } }, false],
    ['a false', 'f_flag', { values: { f_flag: false } }, false],
  ])('%s: empty(%s)', (label: string, path: string, input: EvaluationInput, expected: boolean) => {
    expect(value(`empty(${path})`, input), label).toBe(expected);
  });

  it('is undetermined when the reading is', () => {
    expect(outcome('empty(context.region)', { values: {} })).toBe('UNKNOWN');
  });

  it('is deferred when the reading is redacted, never empty', () => {
    expect(
      outcome('empty(f_note)', { values: { f_note: 'x' }, redacted: [{ fieldId: 'f_note' }] }),
    ).toBe('DEFERRED');
  });

  it.each([
    ['null', 'true'],
    ['""', 'true'],
    ['0', 'false'],
    ['false', 'false'],
    ['"x"', 'false'],
    ['[]', 'true'],
    ['[1]', 'false'],
  ])('decides a value operand: empty(%s) is %s', (operand: string, expected) => {
    expect(value(`empty(${operand})`)).toBe(expected === 'true');
  });

  it('answers an expression that produced no content, whether null or empty text', () => {
    // A parse miss is `null`; a trimmed-to-nothing string is `""`. Neither holds content, so
    // both are empty. A zero and a false are values and stay non-empty.
    expect(value('empty(parse_integer("nope"))')).toBe(true);
    expect(value('empty(trim("   "))')).toBe(true);
    expect(value('empty(to_string(f_note))', { values: { f_note: '' } })).toBe(true);
  });

  it('agrees with the path form when a composed expression produced absence', () => {
    // `f_note ?? f_note` with nothing supplied is absent, not missing: `empty` answers the
    // same `true` the bare path does.
    expect(value('empty(f_note ?? f_note)')).toBe(true);
    expect(value('empty(f_note ?? f_note)', { values: { f_note: 'x' } })).toBe(false);
    expect(value('empty(f_note ?? f_note)', { values: { f_note: null } })).toBe(true);
  });
});

describe('trim', () => {
  it.each([
    ['  padded  ', 'padded'],
    ['\t line\r\n', 'line'],
    ['   ', ''],
    ['kept', 'kept'],
  ])('trims %j to %j', (input: string, expected: string) => {
    expect(value(`trim(${JSON.stringify(input)})`)).toBe(expected);
  });

  it('trims the two ASCII whitespace characters JSON cannot spell', () => {
    expect(value('trim("\\u{000b}\\u{000c} x \\u{000b}")')).toBe('x');
  });

  it('leaves non-ASCII whitespace alone', () => {
    // U+00A0 is not ASCII whitespace, so a value padded with it is not trimmed.
    expect(value('trim("\u00a0x\u00a0")')).toBe('\u00a0x\u00a0');
  });
});

describe('is_email', () => {
  it.each([
    ['clerk@example.com', true],
    ['first.last+tag@sub.example.co', true],
    ['A_1@example.io', true],
    ['clerk@example', false],
    ['@example.com', false],
    ['clerk@', false],
    ['clerk@@example.com', false],
    ['.clerk@example.com', false],
    ['clerk.@example.com', false],
    ['cl.erk@example..com', false],
    ['clerk@-example.com', false],
    ['clerk@example.com ', false],
    ['clerk+tag@exa_mple.com', false],
    ['clérk@example.com', false],
  ])('answers %j as %j', (input: string, expected: boolean) => {
    expect(value(`is_email(${JSON.stringify(input)})`)).toBe(expected);
  });

  it('refuses a local part one character over its own bound', () => {
    expect(value(`is_email("${'a'.repeat(65)}@example.com")`)).toBe(false);
  });

  it('is bounded at 254 ASCII characters', () => {
    const atCap = `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}`;
    expect(atCap.length).toBe(254);
    expect(value(`is_email(${JSON.stringify(atCap)})`)).toBe(true);
    const overCap = `a${atCap}`;
    expect(overCap.length).toBe(255);
    expect(value(`is_email(${JSON.stringify(overCap)})`)).toBe(false);
  });

  it('decides a hostile local part in bounded work', () => {
    // No nested quantifier exists to backtrack over: the local part is a single linear scan
    // and the domain is one scan per label, so a hostile input is refused rather than run.
    const hostile = `${'a'.repeat(64)}..${'a'.repeat(64)}@${'b.'.repeat(100)}com`;
    expect(value(`is_email(${JSON.stringify(hostile)})`)).toBe(false);
  });
});

describe('is_phone', () => {
  it.each([
    ['+61491570006', true],
    ['+14155550123', true],
    ['+123456789012345', true],
    ['+1', true],
    ['61491570006', false],
    ['0491570006', false],
    ['+0491570006', false],
    ['+1234567890123456', false],
    ['+61 491 570 006', false],
    ['+61-491-570-006', false],
    ['+(61)491570006', false],
    ['+', false],
    ['', false],
    ['+６1491570006', false],
  ])('answers %j as %j', (input: string, expected: boolean) => {
    expect(value(`is_phone(${JSON.stringify(input)})`)).toBe(expected);
  });
});

describe('is_url', () => {
  it.each([
    ['https://example.com', true],
    ['http://example.com/path?query=1#fragment', true],
    ['https://sub.example.co.uk:8443/a/b', true],
    ['https://192.168.0.1/', true],
    ['https://example.com:65535', true],
    ['ftp://example.com', false],
    ['example.com', false],
    ['//example.com', false],
    ['https://', false],
    ['https://exa mple.com', false],
    ['https://example.com\t', false],
    ['https://exämple.com', false],
    ['https://-example.com', false],
    ['https://example.com:0', false],
    ['https://example.com:99999', false],
  ])('answers %j as %j', (input: string, expected: boolean) => {
    expect(value(`is_url(${JSON.stringify(input)})`)).toBe(expected);
  });

  it('is bounded', () => {
    const atCap = `https://example.com/${'a'.repeat(2048 - 'https://example.com/'.length)}`;
    expect(atCap.length).toBe(2048);
    expect(value(`is_url(${JSON.stringify(atCap)})`)).toBe(true);
    expect(value(`is_url("${atCap}a")`)).toBe(false);
  });
});

describe('the explicit casts to', () => {
  it('widens numeric values to decimal total and pure', () => {
    expect(value('to_decimal(f_reading)', { values: { f_reading: 4 } })).toBe('4');
    expect(value('to_decimal(f_amount)', { values: { f_amount: '1.5' } })).toBe('1.5');
    expect(
      outcome('to_decimal(f_reading) == f_amount', { values: { f_reading: 4, f_amount: '4' } }),
    ).toBe('PASS');
  });

  it.each([
    ['to_string(f_reading)', { values: { f_reading: 4 } }, '4'],
    ['to_string(f_amount)', { values: { f_amount: '1.5' } }, '1.5'],
    ['to_string(f_flag)', { values: { f_flag: true } }, 'true'],
    ['to_string(f_flag)', { values: { f_flag: false } }, 'false'],
    ['to_string(f_note)', { values: { f_note: 'x' } }, 'x'],
    ['to_string(f_today)', { values: { f_today: '2026-01-31' } }, '2026-01-31'],
    [
      'to_string(f_at)',
      { values: { f_at: '2026-01-31T00:00:00.000Z' } },
      '2026-01-31T00:00:00.000Z',
    ],
  ])('renders %s as canonical text', (source: string, input: EvaluationInput, expected: string) => {
    expect(value(source, input)).toBe(expected);
  });

  it.each([
    ['parse_integer("42")', 42],
    ['parse_integer("-7")', -7],
    ['parse_integer("0")', 0],
    ['parse_integer("007")', null],
    ['parse_integer("-0")', null],
    ['parse_integer("+7")', null],
    ['parse_integer("1.5")', null],
    ['parse_integer(" 7")', null],
    ['parse_integer("7 ")', null],
    ['parse_integer("")', null],
    ['parse_integer("9007199254740992")', null],
  ])('parses %s to %j', (source: string, expected: number | null) => {
    expect(value(source)).toBe(expected);
  });

  it.each([
    ['parse_decimal("1.5")', '1.5'],
    ['parse_decimal("0")', '0'],
    ['parse_decimal("-2.25")', '-2.25'],
    ['parse_decimal("1.50")', null],
    ['parse_decimal("01")', null],
    ['parse_decimal("-0")', null],
    ['parse_decimal("1.")', null],
    ['parse_decimal(".5")', null],
    ['parse_decimal("1e3")', null],
    ['parse_decimal("")', null],
  ])('parses %s to %j', (source: string, expected: string | null) => {
    expect(value(source)).toBe(expected);
  });

  it('refuses a parse result no canonical text can carry rather than raising', () => {
    const wide = '1'.repeat(35);
    expect(value(`parse_decimal("${wide}")`)).toBe(null);
  });

  it('lets an author coalesce a parse failure without coalescing a missing reading', () => {
    expect(value('parse_integer(f_note) ?? 0', { values: { f_note: 'nope' } })).toBe(0);
    expect(value('parse_integer(f_note) ?? 0', { values: { f_note: null } })).not.toBe(0);
  });
});

describe('the money accessors and sum to', () => {
  it('reads the currency and the scale of a money value', () => {
    expect(value(`money_currency(${aud('1050')})`)).toBe('AUD');
    expect(value(`money_scale(${aud('1050')})`)).toBe(2);
    expect(value(`money_scale(money { "minor": "5", "currency": "JPY", "scale": 0 })`)).toBe(0);
  });

  it('sums money of one currency and scale in minor units', () => {
    expect(value(`sum([${aud('1050')}, ${aud('250')}])`)).toEqual({
      minor: '1300',
      currency: 'AUD',
      scale: 2,
    });
  });

  it('refuses a mixed currency or scale at compile time', () => {
    // One money expression is one spelling (`EXPR-12.1.3`). The runtime `ENGINE_ERROR` remains
    // reachable through an unpinned spelling, and `expr.money_plus.mixed-currency` pins it.
    for (const source of [
      `sum([${aud('100')}, money { "minor": "100", "currency": "NZD", "scale": 2 }])`,
      `sum([${aud('100')}, money { "minor": "100", "currency": "AUD", "scale": 0 }])`,
    ]) {
      expect(compileRefusal(source).code).toBe('TYPE_MISMATCH');
    }
  });

  it('keeps an undetermined money element undetermined, never a zero amount', () => {
    // `sum([])` over a numeric empty list is decimal zero (`EXPR-10.2.2`); a money element
    // that is missing or null decides the money fold as undetermined.
    expect(value('sum([])')).toBe('0');
    expect(value('sum([f_total])', { values: { f_total: null } })).toBe(UNKNOWN);
    expect(value('sum([f_total])', { values: {} })).toBe(UNKNOWN);
  });

  it('propagates a redacted element as deferred', () => {
    const result = run('sum([f_total])', {
      values: { f_total: { minor: '100', currency: 'AUD', scale: 2 } },
      redacted: [{ fieldId: 'f_total' }],
    });
    expect(result.kind === 'outcome' ? result.outcome : result.kind).toBe('DEFERRED');
  });
});

describe('the new built-ins are typed before evaluation', () => {
  it.each([
    ['trim(1)', 'TYPE_MISMATCH'],
    ['lower(f_reading)', 'TYPE_MISMATCH'],
    ['is_email(f_reading)', 'TYPE_MISMATCH'],
    ['is_phone(f_flag)', 'TYPE_MISMATCH'],
    ['is_url(f_total)', 'TYPE_MISMATCH'],
    ['to_decimal(f_note)', 'TYPE_MISMATCH'],
    ['to_string(f_address)', 'TYPE_MISMATCH'],
    ['to_string(f_lines)', 'TYPE_MISMATCH'],
    ['parse_integer(f_reading)', 'TYPE_MISMATCH'],
    ['parse_decimal(f_flag)', 'TYPE_MISMATCH'],
    ['money_currency(f_amount)', 'TYPE_MISMATCH'],
    ['money_scale(f_note)', 'TYPE_MISMATCH'],
    ['sum(f_amount)', 'TYPE_MISMATCH'],
    ['sum([f_note])', 'TYPE_MISMATCH'],
    ['present("text")', 'TYPE_MISMATCH'],
    ['trim(f_note, f_note)', 'TYPE_MISMATCH'],
  ])('refuses %s with %s', (source: string, code: string) => {
    expect(compileRefusal(source).code).toBe(code);
  });
});

describe('the timeslot value', () => {
  it.each<readonly [string, EvaluationInput, boolean]>([
    ['an absent slot', { values: {} }, true],
    ['an explicit null', { values: { f_slot: null } }, true],
    ['a supplied slot', { values: { f_slot: SLOT } }, false],
  ])('answers empty for %s', (_label, input, expected) => {
    // A supplied slot is one object, so it is present even though every member is text:
    // "no reading" and "a reading whose content is text" stay distinct answers.
    expect(value('empty(f_slot)', input)).toBe(expected);
  });

  it('reads and validates a slot inside a record-array row at its own path', () => {
    const rows: EvaluationInput = { values: { f_lines: [{ f_line_slot: SLOT }] } };
    expect(
      value('all(line in f_lines: line.f_line_slot.localDate == date "2026-11-20")', rows),
    ).toBe(true);
    expect(value('any(line in f_lines: line.f_line_slot.slotId == "slot_0900")', rows)).toBe(true);

    // A row's slot that ends where it starts fails closed at the nested member, rather than
    // answering the member read off an impossible value.
    const reversed = run('all(line in f_lines: line.f_line_slot.localDate == date "2026-11-20")', {
      values: { f_lines: [{ f_line_slot: { ...SLOT, start: SLOT.end } }] },
    });
    expect(reversed.kind, 'the impossible row slot was read as a value').toBe('failed');
    if (reversed.kind !== 'failed') return;
    expect(reversed.diagnostic.code).toBe('ENGINE_ERROR');
    expect(reversed.diagnostic.params?.['path']).toBe('f_lines[0].f_line_slot.start');
  });

  it('fails closed on a slot missing a member, naming the field it arrived in', () => {
    // Deliberately an invalid wire value: the reader at the evaluation boundary, not the
    // static type, is what has to refuse it.
    const truncated = { slotId: 'slot_0900' } as unknown as WireValue;
    const result = run('present(f_slot)', { values: { f_slot: truncated } });
    expect(result.kind, 'the truncated slot was accepted').toBe('failed');
    if (result.kind !== 'failed') return;
    expect(result.diagnostic.code).toBe('ENGINE_ERROR');
    expect(result.diagnostic.params?.['path']).toBe('f_slot');
  });
});

describe('refusal codes, not only prose', () => {
  // A wrong operand domain is refused while compiling, where the detail names the domain
  // wanted; a value only the runtime can see is refused while evaluating. Each is asserted
  // at its own layer: the code alone would not say which refusal happened.
  it.each([
    ['add_days(f_note, 1)', /`add_days` requires a date, got string/],
    ['is_phone(f_flag)', /`is_phone` requires a string, got boolean/],
    ['is_email(f_reading)', /`is_email` requires a string, got integer/],
    ['sum([f_note])', /`sum` requires a list of numbers, got list<string>/],
    ['money_currency(f_flag)', /`money_currency` requires a money value, got boolean/],
  ])('refuses %s with TYPE_MISMATCH and the domain it wanted', (source: string, detail: RegExp) => {
    const refusal = compileRefusal(source);
    expect(refusal.code).toBe('TYPE_MISMATCH');
    expect(refusal.detail).toMatch(detail);
  });

  it.each([
    ['a day past the four-digit ceiling', 'add_days(date "9999-12-31", 1)'],
    ['a month past the four-digit ceiling', 'add_months(date "9999-12-01", 1)'],
  ])('fails closed with ENGINE_ERROR on %s', (_label: string, source: string) => {
    const result = run(source);
    expect(result.kind, `${source} produced ${result.kind}`).toBe('failed');
    if (result.kind !== 'failed') return;
    expect(result.diagnostic.code).toBe('ENGINE_ERROR');
    // A failed rule withholds its decision: the outcome is UNKNOWN, never a PASS or a value.
    expect(result.outcome).toBe('UNKNOWN');
  });
});
