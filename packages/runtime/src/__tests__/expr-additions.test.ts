import { describe, expect, it } from 'vitest';
import {
  applyBuiltin,
  asDecimalString,
  DEFERRED,
  evaluate,
  REGEX_SUBJECT_LIMIT,
  UNKNOWN,
} from '@azx-pbc/axiom-runtime';
import type { RuntimeValue, WireValue } from '@azx-pbc/axiom-runtime';

/**
 * The operators the 0.0.2 slice added, at the boundaries each one's clause states.
 *
 * The comprehension forms of `avg`, `median`, `mode`, `first`, `last`, `map` and `filter` are
 * proven end to end by the executed documentation examples and the corpus witnesses; this file
 * covers the value forms and every refusal the evaluator answers.
 */

const money = (minor: string): WireValue => ({ minor, currency: 'AUD', scale: 2 });

describe('abs', () => {
  it('keeps the domain of its operand', () => {
    expect(applyBuiltin('abs', [-7])).toBe(7);
    expect(applyBuiltin('abs', [asDecimalString('-2.5')])).toBe('2.5');
    expect(applyBuiltin('abs', [money('-1050')])).toEqual(money('1050'));
  });

  it('never emits a negative zero and refuses a non-numeric operand', () => {
    expect(applyBuiltin('abs', [0])).toBe(0);
    expect(applyBuiltin('abs', [asDecimalString('0')])).toBe('0');
    expect(() => applyBuiltin('abs', [true])).toThrow(/abs requires/);
  });

  it('propagates an undetermined operand', () => {
    expect(applyBuiltin('abs', [UNKNOWN])).toBe(UNKNOWN);
    expect(applyBuiltin('abs', [DEFERRED])).toBe(DEFERRED);
  });
});

describe('ceil and floor', () => {
  it('rounds toward positive and negative infinity over negative values', () => {
    expect(applyBuiltin('ceil', [asDecimalString('2.1')])).toBe(3);
    expect(applyBuiltin('ceil', [asDecimalString('-2.9')])).toBe(-2);
    expect(applyBuiltin('ceil', [asDecimalString('-0.5')])).toBe(0);
    expect(applyBuiltin('floor', [asDecimalString('2.9')])).toBe(2);
    expect(applyBuiltin('floor', [asDecimalString('-2.1')])).toBe(-3);
    expect(applyBuiltin('floor', [asDecimalString('-0.5')])).toBe(-1);
  });

  it('refuses a result outside the canonical integer range', () => {
    expect(() => applyBuiltin('ceil', [asDecimalString('100000000000000000000')])).toThrow(
      /outside the canonical integer range/,
    );
  });
});

describe('avg', () => {
  it('answers an exact mean or UNKNOWN, never a rounded one', () => {
    expect(
      applyBuiltin('avg', [[asDecimalString('1'), asDecimalString('2'), asDecimalString('3')]]),
    ).toBe('2');
    expect(applyBuiltin('avg', [[asDecimalString('0'), asDecimalString('1')]])).toBe('0.5');
    expect(
      applyBuiltin('avg', [[asDecimalString('1'), asDecimalString('2'), asDecimalString('2')]]),
    ).toBe(UNKNOWN);
    expect(applyBuiltin('avg', [[]])).toBe(UNKNOWN);
    expect(applyBuiltin('avg', [UNKNOWN])).toBe(UNKNOWN);
  });

  it('refuses money with the domain named', () => {
    expect(() => applyBuiltin('avg', [[money('100')]])).toThrow(/numeric elements, got money/);
  });
});

describe('median', () => {
  it('takes the middle value, or the exact midpoint for an even count', () => {
    expect(applyBuiltin('median', [[asDecimalString('1'), asDecimalString('2')]])).toBe('1.5');
    expect(
      applyBuiltin('median', [[asDecimalString('3'), asDecimalString('1'), asDecimalString('2')]]),
    ).toBe('2');
    expect(
      applyBuiltin('median', [[asDecimalString('1'), asDecimalString('1'), asDecimalString('2')]]),
    ).toBe('1');
  });

  it('is UNKNOWN on an empty list and refuses money', () => {
    expect(applyBuiltin('median', [[]])).toBe(UNKNOWN);
    expect(() => applyBuiltin('median', [[money('100'), money('101')]])).toThrow(/got money/);
  });
});

describe('mode', () => {
  it('answers the most frequent value and breaks ties by the canonical order', () => {
    expect(
      applyBuiltin('mode', [[asDecimalString('1'), asDecimalString('2'), asDecimalString('2')]]),
    ).toBe('2');
    expect(applyBuiltin('mode', [[asDecimalString('3'), asDecimalString('2')]])).toBe('2');
    expect(applyBuiltin('mode', [['b', 'a', 'a']])).toBe('a');
    expect(applyBuiltin('mode', [[]])).toBe(null);
  });

  it('is UNKNOWN when an element cannot be read', () => {
    expect(applyBuiltin('mode', [[asDecimalString('1'), UNKNOWN]])).toBe(UNKNOWN);
  });
});

describe('first and last', () => {
  it('answers the element, and null for an empty list', () => {
    expect(applyBuiltin('first', [[asDecimalString('1'), asDecimalString('2')]])).toBe('1');
    expect(applyBuiltin('last', [[asDecimalString('1'), asDecimalString('2')]])).toBe('2');
    expect(applyBuiltin('first', [[]])).toBe(null);
    expect(applyBuiltin('last', [[]])).toBe(null);
    expect(applyBuiltin('first', [UNKNOWN])).toBe(UNKNOWN);
  });

  it('returns an explicit null element as a value', () => {
    expect(applyBuiltin('first', [[null, asDecimalString('2')]])).toBe(null);
  });
});

describe('string operators', () => {
  it('replaces every literal occurrence', () => {
    expect(applyBuiltin('replace', ['a-b-a', '-', '+'])).toBe('a+b+a');
    expect(applyBuiltin('replace', ['banana', 'na', 'NA'])).toBe('baNANA');
  });

  it('refuses an empty needle at evaluation', () => {
    expect(() => applyBuiltin('replace', ['abc', '', 'x'])).toThrow(/non-empty find/);
    expect(() => applyBuiltin('split', ['abc', ''])).toThrow(/non-empty separator/);
  });

  it('splits and joins, with an empty list joining to text', () => {
    expect(applyBuiltin('split', ['a,b,c', ','])).toEqual(['a', 'b', 'c']);
    expect(applyBuiltin('split', ['', ','])).toEqual(['']);
    expect(applyBuiltin('join', [['a', 'b'], '-'])).toBe('a-b');
    expect(applyBuiltin('join', [[], '-'])).toBe('');
    expect(() => applyBuiltin('join', [[1], '-'])).toThrow(/list of text/);
  });

  it('counts code points in substring and index_of, never UTF-16 units', () => {
    // U+1F600 is one code point and two UTF-16 units.
    expect(applyBuiltin('substring', ['a\u{1F600}b', 1, 1])).toBe('\u{1F600}');
    expect(applyBuiltin('substring', ['abcdef', 2, 3])).toBe('cde');
    // Clamped: a start past the end is empty, and a window past the end stops there.
    expect(applyBuiltin('substring', ['abc', 9, 2])).toBe('');
    expect(applyBuiltin('substring', ['abc', 2, 5])).toBe('c');
    expect(() => applyBuiltin('substring', ['abc', -1, 2])).toThrow(/non-negative/);
    expect(applyBuiltin('index_of', ['a\u{1F600}b', 'b'])).toBe(2);
    expect(applyBuiltin('index_of', ['banana', 'na'])).toBe(2);
    expect(applyBuiltin('index_of', ['abc', 'z'])).toBe(-1);
    expect(applyBuiltin('index_of', ['abc', ''])).toBe(0);
    expect(applyBuiltin('replace', ['a\u{1F600}b', '\u{1F600}', 'x'])).toBe('axb');
  });
});

describe('concat', () => {
  it('joins two to 32 operands left to right', () => {
    expect(applyBuiltin('concat', ['a', 'b'])).toBe('ab');
    expect(applyBuiltin('concat', ['a', ' ', 'b'])).toBe('a b');
    expect(applyBuiltin('concat', ['a', '-', 'b', '-', 'c'])).toBe('a-b-c');
    const wide = Array.from({ length: 32 }, () => 'x');
    expect(applyBuiltin('concat', wide)).toBe('x'.repeat(32));
  });

  it('refuses a count outside the signature and names a non-text position', () => {
    expect(() => applyBuiltin('concat', ['a'])).toThrow(/2 to 32 arguments/);
    const tooMany = Array.from({ length: 33 }, () => 'x');
    expect(() => applyBuiltin('concat', tooMany)).toThrow(/2 to 32 arguments but received 33/);
    expect(() => applyBuiltin('concat', ['a', 2])).toThrow(/argument 2 requires a text operand/);
  });

  it('propagates an undetermined operand, UNKNOWN winning over DEFERRED', () => {
    expect(applyBuiltin('concat', [DEFERRED, UNKNOWN])).toBe(UNKNOWN);
    expect(applyBuiltin('concat', ['a', DEFERRED])).toBe(DEFERRED);
    expect(applyBuiltin('concat', ['a', null])).toBe(UNKNOWN);
  });
});

describe('dates', () => {
  it('adds years clamping 29 February to 28 in a non-leap target', () => {
    expect(applyBuiltin('add_years', ['2024-02-29', 1])).toBe('2025-02-28');
    expect(applyBuiltin('add_years', ['2024-02-29', 4])).toBe('2028-02-29');
    expect(applyBuiltin('add_years', ['2026-01-31', 1])).toBe('2027-01-31');
    expect(() => applyBuiltin('add_years', ['2026-02-30', 1])).toThrow(/civil date/);
  });

  it('truncates an instant to UTC midnight', () => {
    expect(applyBuiltin('start_of_day', ['2026-03-01T13:45:12.345Z'])).toBe(
      '2026-03-01T00:00:00.000Z',
    );
    expect(applyBuiltin('start_of_day', ['2026-03-01T00:00:00.000Z'])).toBe(
      '2026-03-01T00:00:00.000Z',
    );
  });

  it('reads the UTC civil date of an instant', () => {
    expect(applyBuiltin('civil_date', ['2026-03-01T13:45:12.345Z'])).toBe('2026-03-01');
    expect(applyBuiltin('civil_date', ['2026-03-01T00:00:00.000Z'])).toBe('2026-03-01');
    expect(applyBuiltin('civil_date', [UNKNOWN])).toBe(UNKNOWN);
    expect(() => applyBuiltin('civil_date', ['2026-02-30T00:00:00.000Z'])).toThrow(/civil date/);
  });
});

describe('matches', () => {
  it('searches with Unicode property escapes and the u flag always on', () => {
    expect(applyBuiltin('matches', ['张伟', '^\\p{Script=Han}{2,}$'])).toBe(true);
    expect(applyBuiltin('matches', ['مرحبا', '^\\p{Script=Arabic}+$'])).toBe(true);
    expect(applyBuiltin('matches', ['José', "^[A-Za-zÀ-ÿ' -]+$"])).toBe(true);
    expect(applyBuiltin('matches', ['😀', '^\\p{Emoji}$'])).toBe(true);
  });

  it('is an unanchored search and honours i, m and s', () => {
    expect(applyBuiltin('matches', ['abc', 'b'])).toBe(true);
    expect(applyBuiltin('matches', ['ABC', '^abc$', 'i'])).toBe(true);
    expect(applyBuiltin('matches', ['ABC', '^abc$'])).toBe(false);
  });

  it('refuses a computed pattern that does not parse, with an engine-independent message', () => {
    // Must not embed host RegExp SyntaxError wording (V8, Hermes, JSC and SpiderMonkey differ),
    // because this message enters `report.diagnostics[].params.detail` and `reportHash`.
    expect(() => applyBuiltin('matches', ['abc', '('])).toThrow(
      /^matches: the pattern is not a valid regular expression$/u,
    );
  });

  it('refuses an unsupported flag', () => {
    expect(() => applyBuiltin('matches', ['abc', 'a', 'g'])).toThrow(/is not a supported flag/);
    expect(() => applyBuiltin('matches', ['abc', 'a', 'ii'])).toThrow(/written twice/);
  });

  it('refuses a catastrophic pattern and a subject over the cap', () => {
    // Built at runtime so static regex analysers do not flag this refusal test vector as a live
    // catastrophic pattern; `matchRegex` refuses it before `new RegExp` runs.
    const catastrophicPattern = ['(a+)', '+$'].reduce((acc, part) => acc + part);
    expect(() =>
      applyBuiltin('matches', ['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', catastrophicPattern]),
    ).toThrow(/backtracks exponentially/);
    const long = 'a'.repeat(REGEX_SUBJECT_LIMIT + 1);
    expect(() => applyBuiltin('matches', [long, 'a'])).toThrow(/longer than the 4096/);
  });

  it('propagates an undetermined operand', () => {
    expect(applyBuiltin('matches', [UNKNOWN, 'a'])).toBe(UNKNOWN);
    expect(applyBuiltin('matches', ['a', DEFERRED])).toBe(DEFERRED);
  });
});

describe('concat and join agree on the same parts', () => {
  it('a variadic concat equals the list join of the same operands', () => {
    // The owner's two spellings: `concat(first, " ", last)` and `join([first, last], " ")`.
    // One artifact asks whether they are the same value, so a disagreement is a FAIL, not a
    // second expectation to keep in step.
    const path = (name: string) => ({ kind: 'path', path: name });
    const literal = (value: string) => ({ kind: 'literal', domain: 'string', value });
    const artifact = {
      schemaId: 's_concat_join',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_first', primitive: 'string', control: 'text' },
        { fieldId: 'f_last', primitive: 'string', control: 'text' },
      ],
      rules: [
        {
          ruleId: 'r_same',
          kind: 'validate',
          scope: 'record',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'm.same',
          expr: {
            kind: 'compare',
            op: '==',
            args: [
              {
                kind: 'call',
                op: 'concat',
                args: [path('f_first'), literal(' '), path('f_last')],
              },
              {
                kind: 'call',
                op: 'join',
                args: [{ kind: 'list', items: [path('f_first'), path('f_last')] }, literal(' ')],
              },
            ],
          },
        },
      ],
      messages: { 'm.same': { en: 'The two spellings disagree.' } },
    };
    const report = evaluate(
      artifact as never,
      { values: { f_first: 'Ada', f_last: 'Lovelace' } },
      {},
    );
    expect(report.rules[0]?.status).toBe('PASS');
  });
});

describe('runtime value propagation across the new operators', () => {
  const cases: readonly (readonly [Parameters<typeof applyBuiltin>[0], RuntimeValue[]])[] = [
    ['ceil', [UNKNOWN]],
    ['floor', [DEFERRED]],
    ['replace', [UNKNOWN, 'a', 'b']],
    ['split', ['a', UNKNOWN]],
    ['join', [UNKNOWN, ',']],
    ['substring', ['abc', UNKNOWN, 1]],
    ['index_of', [UNKNOWN, 'a']],
    ['add_years', [UNKNOWN, 1]],
    ['start_of_day', [UNKNOWN]],
    ['avg', [UNKNOWN]],
    ['median', [DEFERRED]],
    ['mode', [UNKNOWN]],
    ['first', [DEFERRED]],
    ['last', [UNKNOWN]],
    ['concat', [UNKNOWN, 'a']],
  ];
  it.each(cases)('%s propagates its undetermined operand', (op, args) => {
    const answer = applyBuiltin(op, args);
    expect(answer === UNKNOWN || answer === DEFERRED).toBe(true);
  });
});
