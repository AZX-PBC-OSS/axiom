import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { evaluateExpr } from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { LookupTableDocument } from '@azx-pbc/axiom-runtime/lookup';
import type {
  EvaluationEnv,
  EvaluationInput,
  ExprEvaluation,
  ExprNode,
  ExpressionDeclarations,
  LookupPort,
  Outcome,
} from '@azx-pbc/axiom-runtime';

const declarations: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_name', primitive: 'string', control: 'text' },
    { fieldId: 'f_pattern', primitive: 'string', control: 'text' },
    { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
    { fieldId: 'f_other', primitive: 'boolean', control: 'checkbox' },
    { fieldId: 'f_today', primitive: 'date', control: 'date' },
    { fieldId: 'f_at', primitive: 'instant', control: 'datetime' },
    { fieldId: 'f_total', primitive: 'money', control: 'money' },
    { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_items',
      primitive: 'array',
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_line_total', primitive: 'decimal', control: 'decimal' },
      ],
    },
    {
      fieldId: 'f_address',
      primitive: 'record',
      fields: [{ fieldId: 'f_street', primitive: 'string', control: 'text' }],
    },
  ],
  context: { roots: [{ path: 'subject.region', primitive: 'string' }] },
};

function compile(source: string) {
  const result = compileExpr(source, declarations);
  if (!result.ok) {
    throw new Error(
      `\`${source}\` did not compile: ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`)
        .join(' | ')}`,
    );
  }
  return result.expression;
}

function evaluate(
  source: string,
  input: EvaluationInput = { values: {} },
  env: EvaluationEnv = {},
): ExprEvaluation {
  return evaluateExpr(compile(source), input, env);
}

/** The value a compiled expression produced, failing loudly when it refused instead. */
function value(source: string, input: EvaluationInput = { values: {} }, env: EvaluationEnv = {}) {
  const result = evaluate(source, input, env);
  if (result.kind === 'failed') {
    throw new Error(
      `\`${source}\` failed: ${result.diagnostic.code} ${result.diagnostic.messageKey}`,
    );
  }
  return result.value;
}

describe('the guard door', () => {
  it('folds a partial lookup port refusal into failed, naming the member', () => {
    // `evaluateExpr` takes the environment directly and does not construct the schema
    // evaluator, so it reads the port itself. A missing method folds into `failed` instead of
    // throwing or surviving to the first dataset call inside the expression.
    const lookup = {
      contains: () => ({ outcome: 'STALE', reason: 'missing_table', tableId: 't_any' }),
    } as unknown as LookupPort;
    const result = evaluate('1 > 0', { values: {} }, { lookup });
    expect(result.kind).toBe('failed');
    if (result.kind !== 'failed') throw new Error('expected a failed evaluation');
    expect(result.outcome).toBe('UNKNOWN');
    expect(result.diagnostic.code).toBe('ENGINE_ERROR');
    expect(result.diagnostic.params?.['path']).toBe('$.lookup.resolve');
    expect(String(result.diagnostic.params?.['detail'])).toContain('must implement resolve()');
    expect(result.diagnostics).toEqual([result.diagnostic]);

    // A complete port leaves the guard's answer untouched.
    expect(value('1 > 0', { values: {} }, { lookup: new MemoryLookupStore([]) })).toBe(true);
  });
});

function failure(
  source: string,
  input: EvaluationInput = { values: {} },
): ExprEvaluation & {
  kind: 'failed';
} {
  const result = evaluate(source, input);
  if (result.kind !== 'failed') throw new Error(`expected \`${source}\` to fail`);
  return result;
}

const MONEY_AUD = (minor: string) => ({ minor, currency: 'AUD', scale: 2 });

describe('a guard compiled without a form', () => {
  const contextOnly: ExpressionDeclarations = {
    context: {
      roots: [
        { path: 'count', primitive: 'integer' },
        { path: 'region', primitive: 'string' },
        { path: 'on_hold', primitive: 'boolean' },
      ],
    },
  };

  it('evaluates a guard over context roots alone', () => {
    const compiled = compileExpr('context.count > 1 and context.region == "METRO"', contextOnly);
    if (!compiled.ok) throw new Error('the guard did not compile');
    const result = evaluateExpr(
      compiled.expression,
      { values: {}, context: { count: 2, region: 'METRO' } },
      {},
    );
    expect(result).toMatchObject({ kind: 'outcome', outcome: 'PASS', value: true });
  });

  it('reads a missing required root as UNKNOWN, never as absent', () => {
    const compiled = compileExpr('not context.on_hold', contextOnly);
    if (!compiled.ok) throw new Error('the guard did not compile');
    const result = evaluateExpr(compiled.expression, { values: {} }, {});
    expect(result).toMatchObject({ kind: 'outcome', outcome: 'UNKNOWN' });
  });
});

describe('scalar and string operators', () => {
  it.each([
    ['len("😀")', 1],
    ['len("abc")', 3],
    ['len("")', 0],
    ['lower("ÄBC")', 'Äbc'],
    ['upper("äbc")', 'äBC'],
    ['starts_with("ABC-1", "ABC")', true],
    ['starts_with("abc-1", "ABC")', false],
    ['ends_with("a.csv", ".csv")', true],
    ['contains("hello", "ell")', true],
    ['contains("hello", "ELL")', false],
    ['"😀" > "\uFFFF"', true],
  ])('%s produces %j', (source, expected) => {
    expect(value(source)).toEqual(expected);
  });

  it('counts code points rather than UTF-16 code units', () => {
    // an astral character is one character, though two code units.
    expect(value('len("a😀b")')).toBe(3);
  });
});

describe('bounded ASCII patterns', () => {
  it.each([
    ['ABC-123', '[A-Z]+-[0-9]{2,3}', true],
    ['abc-123', '[A-Z]+-[0-9]{2,3}', false],
    ['xABC', 'ABC', false],
    ['ABC', '^ABC$', true],
    ['aXb', 'a[^0-9]b', true],
    ['abab', '(ab)+', true],
    ['aa', 'a{2,3}', true],
    ['aaaa', 'a{2,3}', false],
    ['a.b', 'a\\.b', true],
  ])('ascii_match(%j, %j) is %j', (subject, pattern, expected) => {
    expect(value(`ascii_match(${JSON.stringify(subject)}, ${JSON.stringify(pattern)})`)).toBe(
      expected,
    );
  });

  it('matches a hostile alternation at the subject cap in bounded time', () => {
    // Both patterns are inside the subset and both are hostile at the 4096-code-point
    // subject cap: `(a|aa)*b` defeats a backtracking engine, and a level-by-level walk of
    // reachable positions re-walks the subject once per level on `(a|aa)*(a|aa)*`. The
    // matcher decides each in one pass over the subject.
    const subject = 'a'.repeat(4096);
    expect(value(`ascii_match(${JSON.stringify(subject)}, "(a|aa)*b")`)).toBe(false);
    expect(value(`ascii_match(${JSON.stringify(subject)}, "(a|aa)*(a|aa)*")`)).toBe(true);
  });

  it('refuses a legal pattern whose work exceeds the matcher budget', () => {
    // The caps bound the pattern's shape, not the work a shape can ask for; this pattern is
    // inside the subset and 120 code points, so the cost has to fail closed rather than
    // spend the request.
    const source = `ascii_match("${'a'.repeat(4096)}", "${'(a|aa){0,1024}'.repeat(8)}")`;
    const result = failure(source);
    expect(result.diagnostic.code).toBe('ENGINE_ERROR');
    // The operator is not a path: a diagnostic names the location it can resolve, and
    // `ascii_match` is not one. `detail` states the cause and `operation` the door that ran it.
    expect(result.diagnostic.params?.['path']).toBeUndefined();
    expect(result.diagnostic.params?.['operation']).toBe('expression');
    expect(String(result.diagnostic.params?.['detail'])).toContain('work budget');
  });

  it('refuses a subject over the length cap', () => {
    const result = failure(`ascii_match("${'a'.repeat(4097)}", "a*")`);
    expect(result.diagnostic.code).toBe('ENGINE_ERROR');
    expect(result.diagnostic.params?.['path']).toBeUndefined();
    expect(result.diagnostic.params?.['operation']).toBe('expression');
    expect(String(result.diagnostic.params?.['detail'])).toContain('4096 code points');
  });

  it('validates a computed pattern before matching it', () => {
    const result = failure('ascii_match(f_name, f_pattern)', {
      values: { f_name: 'x', f_pattern: '(?=x)' },
    });
    expect(result.diagnostic.code).toBe('ENGINE_ERROR');
    expect(result.diagnostic.params?.['path']).toBeUndefined();
    expect(result.diagnostic.params?.['operation']).toBe('expression');
    expect(String(result.diagnostic.params?.['detail'])).toContain('outside the supported subset');
  });
});

describe('numeric operators', () => {
  it.each([
    ['round_up(decimal "2.5", 0)', '3'],
    ['round_down(decimal "2.5", 0)', '2'],
    ['round_up(decimal "-2.5", 0)', '-3'],
    ['round_down(decimal "-2.5", 0)', '-2'],
    ['round(decimal "2.5", 0)', '3'],
    ['round_even(decimal "2.5", 0)', '2'],
    ['round_even(decimal "-2.5", 0)', '-2'],
    ['round(decimal "1.005", 2)', '1.01'],
    ['round(1 / 3, 2)', '0.33'],
    ['round_up(decimal "-1" / 3, 2)', '-0.34'],
    ['pow(decimal "2", decimal "10")', '1024'],
    ['pow(decimal "2", 100)', '1267650600228229401496703205376'],
    ['round(pow(decimal "2", decimal "0.5"), 2)', '1.41'],
    ['-7 // 2', -4],
    ['-7 % 2', 1],
    ['7 // -2', -4],
    ['7 % -2', -1],
    ['1 + 2 * 3', 7],
    ['(1 + 2) * 3', 9],
    ['10 - 2 - 3', 5],
    ['-f_count', -4],
    ['-(-f_count)', 4],
    ['f_amount + 1.5', '2.5'],
    ['f_count * 2', 8],
  ])('%s produces %j', (source, expected) => {
    expect(value(source, { values: { f_count: 4, f_amount: '1' } })).toEqual(expected);
  });

  it('refuses a zero divisor instead of answering null or a sentinel', () => {
    // A literal zero is refused at compile time as `INVALID_CONSTANT_EXPRESSION`; the runtime
    // operator still owns a zero that only arrives with the record, and must refuse it there
    // rather than answer null or a sentinel.
    for (const source of ['round(1 / f_count, 2)', '1 // f_count', '1 % f_count']) {
      expect(failure(source, { values: { f_count: 0 } }).diagnostic.code, source).toBe(
        'ENGINE_ERROR',
      );
    }
  });

  it('refuses a pow with no exact decimal result', () => {
    // A negative base with a fractional exponent has no value in the real numbers, and is only
    // knowable at evaluation when the operand arrives with the record.
    expect(failure('pow(decimal "-2", decimal "0.5")').diagnostic.code).toBe('ENGINE_ERROR');
    expect(
      failure('pow(f_amount, decimal "0.5")', {
        values: { f_amount: '-2' },
      }).diagnostic.code,
    ).toBe('ENGINE_ERROR');
  });

  it('refuses a decimal magnitude the canonical text cannot carry', () => {
    // `2` raised to a large integer exponent is finite in decimal.js, but its canonical text
    // would be astronomically long. The bound refuses it before the text is built, so a small
    // expression cannot exhaust memory.
    expect(failure('pow(decimal "2", 1000000)').diagnostic.code).toBe('ENGINE_ERROR');
    expect(failure('pow(decimal "10", 5000)').diagnostic.code).toBe('ENGINE_ERROR');
  });

  it('refuses an oversized decimal literal at compile, before any arithmetic', () => {
    // The literal reader holds the same exponent budget as the arithmetic, so an oversized
    // spelling never reaches `sumDecimalTexts` to make it compute `10n ** 200000`.
    const huge = `1${'0'.repeat(4100)}`;
    const product = compileExpr(`decimal "${huge}" * decimal "${huge}"`, declarations);
    expect(product.ok).toBe(false);
    if (product.ok) return;
    expect(product.diagnostics[0]?.code).toBe('EXPR_PARSE_ERROR');
    expect(product.diagnostics[0]?.detail).toContain('4096 digits');
  });

  it('refuses a fraction longer than the exponent budget at compile', () => {
    // One significant digit, so the precision check would admit it; the exponent budget is what
    // refuses it, and it does so at the literal.
    const padding = `0.${'0'.repeat(4096)}1`;
    const sum = compileExpr(`decimal "${padding}" + decimal "1"`, declarations);
    expect(sum.ok).toBe(false);
    if (sum.ok) return;
    expect(sum.diagnostics[0]?.code).toBe('EXPR_PARSE_ERROR');
    expect(sum.diagnostics[0]?.detail).toContain('4096 digits');
  });

  it('refuses an integer result outside the canonical range', () => {
    expect(
      failure('f_count * f_count', { values: { f_count: 9007199254740991 } }).diagnostic.code,
    ).toBe('ENGINE_ERROR');
  });

  it('keeps floor division and remainder consistent for every sign combination', () => {
    for (const a of [7, -7]) {
      for (const b of [2, -2]) {
        const quotient = Number(value(`${String(a)} // ${String(b)}`));
        const remainder = Number(value(`${String(a)} % ${String(b)}`));
        expect(quotient * b + remainder, `${String(a)} / ${String(b)}`).toBe(a);
      }
    }
  });
});

describe('money', () => {
  it('converts, adds and subtracts in minor units', () => {
    expect(value('money_minor(money { "minor": "1050", "currency": "AUD", "scale": 2 })')).toBe(
      '1050',
    );
    expect(value('money_from_minor(decimal "13.5", "AUD", 2, "half_up")')).toEqual(MONEY_AUD('14'));
    expect(
      value(
        'money { "minor": "1050", "currency": "AUD", "scale": 2 } + money { "minor": "250", "currency": "AUD", "scale": 2 }',
      ),
    ).toEqual(MONEY_AUD('1300'));
    expect(
      value(
        'money { "minor": "1050", "currency": "AUD", "scale": 2 } - money { "minor": "250", "currency": "AUD", "scale": 2 }',
      ),
    ).toEqual(MONEY_AUD('800'));
  });

  it('refuses a currency or scale mismatch at compile time', () => {
    // Two known spellings are one type error (`EXPR-12.1.3`); the runtime `ENGINE_ERROR` is
    // reached through an unpinned spelling, and `expr.money_plus.mixed-currency` pins it.
    const compiled = compileExpr(
      'money { "minor": "100", "currency": "AUD", "scale": 2 } + money { "minor": "100", "currency": "NZD", "scale": 2 }',
      declarations,
    );
    expect(compiled.ok ? 'compiled' : compiled.diagnostics[0]?.code).toBe('TYPE_MISMATCH');
  });

  it('compares money through the same currency and scale', () => {
    expect(
      value(
        'money { "minor": "100", "currency": "AUD", "scale": 2 } < money { "minor": "250", "currency": "AUD", "scale": 2 }',
      ),
    ).toBe(true);
    const compiled = compileExpr(
      'money { "minor": "100", "currency": "AUD", "scale": 2 } < money { "minor": "100", "currency": "NZD", "scale": 2 }',
      declarations,
    );
    expect(compiled.ok ? 'compiled' : compiled.diagnostics[0]?.code).toBe('TYPE_MISMATCH');
  });
});

describe('civil dates and instants', () => {
  it.each([
    ['add_days(date "2026-01-31", 1)', '2026-02-01'],
    ['add_days(date "2024-02-28", 1)', '2024-02-29'],
    ['add_months(date "2026-01-31", 1)', '2026-02-28'],
    ['add_months(date "2024-01-31", 1)', '2024-02-29'],
    ['add_months(date "2026-03-31", -1)', '2026-02-28'],
    ['days_between(date "2026-01-31", date "2026-03-01")', 29],
    ['days_between(date "2026-03-01", date "2026-01-31")', -29],
    ['months_between(date "2026-01-31", date "2026-04-30")', 3],
    ['minutes_between(instant "2026-01-01T00:00:00.000Z", instant "2026-01-01T01:30:00.000Z")', 90],
    ['minutes_between(instant "2026-01-01T00:00:00.000Z", instant "2026-01-01T00:00:30.000Z")', 0],
    ['minutes_between(instant "2026-01-01T00:01:30.000Z", instant "2026-01-01T00:00:00.000Z")', -1],
  ])('%s produces %j', (source, expected) => {
    expect(value(source)).toEqual(expected);
  });

  it('refuses a stored value that is not canonical for its declaration', () => {
    expect(failure('present(f_today)', { values: { f_today: '2026-02-30' } }).diagnostic.code).toBe(
      'ENGINE_ERROR',
    );
    expect(
      failure('present(f_at)', { values: { f_at: '2026-01-01T00:00:00Z' } }).diagnostic.code,
    ).toBe('ENGINE_ERROR');
  });
});

describe('presence, relevance and capabilities', () => {
  it('keeps present, null and absent as three distinct states', () => {
    expect(value('present(f_name)', { values: { f_name: '' } })).toBe(true);
    expect(value('present(f_name)', { values: { f_name: null } })).toBe(false);
    expect(value('absent(f_name)', { values: { f_name: null } })).toBe(false);
    expect(value('absent(f_name)', { values: {} })).toBe(true);
    expect(value('present(f_name)', { values: {} })).toBe(false);
  });

  it('never reports absence for a redacted path', () => {
    // presence is merely unknown, so neither question is true.
    expect(
      value('present(f_secret)', {
        values: { f_secret: 'x' },
        redacted: [{ fieldId: 'f_secret' }],
      }),
    ).toBe(false);
    expect(
      value('absent(f_secret)', { values: { f_secret: 'x' }, redacted: [{ fieldId: 'f_secret' }] }),
    ).toBe(false);
    expect(
      value('is_relevant(f_secret)', { values: {}, redacted: [{ fieldId: 'f_secret' }] }),
    ).toBe(true);
  });

  it('reports a masked or hidden path as irrelevant but still present', () => {
    for (const access of ['masked', 'hidden'] as const) {
      const input: EvaluationInput = {
        values: { f_secret: 'x' },
        access: [{ fieldId: 'f_secret', access }],
      };
      expect(value('is_relevant(f_secret)', input), access).toBe(false);
      // presence is metadata. A rule must not conclude "nothing was
      // recorded" from an access decision, so present stays true while the read is denied.
      expect(value('present(f_secret)', input), access).toBe(true);
      expect(value('absent(f_secret)', input), access).toBe(false);
      const read = evaluate('f_secret == "x"', input);
      if (read.kind !== 'outcome') throw new Error(`${access} read did not produce an outcome`);
      expect(read.outcome).toBe('UNKNOWN');
      expect(read.diagnostics.map((diagnostic) => diagnostic.code)).toContain('ACCESS_DENIED');
    }
  });

  it('reads a write_only value only after a session write', () => {
    const access = [{ fieldId: 'f_secret', access: 'write_only' as const }];
    expect(evaluate('f_secret == "x"', { values: { f_secret: 'x' }, access }).kind).toBe('outcome');
    expect(
      value('f_secret == "x"', {
        values: { f_secret: 'x' },
        access,
        sessionWrites: [{ fieldId: 'f_secret' }],
      }),
    ).toBe(true);
  });

  it('answers has_cap from the environment, never from access state', () => {
    expect(value('has_cap("export")', { values: {} }, { capabilities: ['export'] })).toBe(true);
    expect(value('has_cap("sign")', { values: {} }, { capabilities: ['export'] })).toBe(false);
    expect(value('has_cap("export")')).toBe(false);
  });
});

describe('the four-outcome lattice end to end', () => {
  const OUTCOMES: readonly Outcome[] = ['PASS', 'DEFERRED', 'UNKNOWN', 'FAIL'];

  /**
   * An input where `f_flag` produces the left outcome and `f_other` the right: a supplied
   * boolean decides, a missing reading is UNKNOWN and a redacted one is DEFERRED.
   */
  function pairInput(left: Outcome, right: Outcome): EvaluationInput {
    const values: Record<string, unknown> = {};
    if (left === 'PASS') values['f_flag'] = true;
    if (left === 'FAIL') values['f_flag'] = false;
    if (right === 'PASS') values['f_other'] = true;
    if (right === 'FAIL') values['f_other'] = false;
    const redacted = [
      ...(left === 'DEFERRED' ? [{ fieldId: 'f_flag' }] : []),
      ...(right === 'DEFERRED' ? [{ fieldId: 'f_other' }] : []),
    ];
    return { values, ...(redacted.length === 0 ? {} : { redacted }) };
  }

  function outcomeOf(source: string, input: EvaluationInput): Outcome {
    const result = evaluate(source, input);
    if (result.kind !== 'outcome') throw new Error(`\`${source}\` produced no outcome`);
    return result.outcome;
  }

  function expectedAnd(left: Outcome, right: Outcome): Outcome {
    if (left === 'FAIL' || right === 'FAIL') return 'FAIL';
    if (left === 'UNKNOWN' || right === 'UNKNOWN') return 'UNKNOWN';
    if (left === 'DEFERRED' || right === 'DEFERRED') return 'DEFERRED';
    return 'PASS';
  }

  function expectedOr(left: Outcome, right: Outcome): Outcome {
    if (left === 'PASS' || right === 'PASS') return 'PASS';
    if (left === 'UNKNOWN' || right === 'UNKNOWN') return 'UNKNOWN';
    if (left === 'DEFERRED' || right === 'DEFERRED') return 'DEFERRED';
    return 'FAIL';
  }

  it('computes and, or and not for all sixteen pairs', () => {
    for (const left of OUTCOMES) {
      for (const right of OUTCOMES) {
        const input = pairInput(left, right);
        expect(outcomeOf('f_flag and f_other', input), `${left} and ${right}`).toBe(
          expectedAnd(left, right),
        );
        expect(outcomeOf('f_flag or f_other', input), `${left} or ${right}`).toBe(
          expectedOr(left, right),
        );
        expect(outcomeOf('not f_flag', input), `not ${left}`).toBe(
          left === 'PASS' ? 'FAIL' : left === 'FAIL' ? 'PASS' : left,
        );
        // both De Morgan laws hold for every pair.
        expect(outcomeOf('not (f_flag and f_other)', input)).toBe(
          outcomeOf('(not f_flag) or (not f_other)', input),
        );
        expect(outcomeOf('not (f_flag or f_other)', input)).toBe(
          outcomeOf('(not f_flag) and (not f_other)', input),
        );
      }
    }
  });

  it('holds De Morgan for a randomly chosen pair', () => {
    fc.assert(
      fc.property(fc.constantFrom(...OUTCOMES), fc.constantFrom(...OUTCOMES), (left, right) => {
        const input = pairInput(left, right);
        expect(outcomeOf('not (f_flag and f_other)', input)).toBe(
          outcomeOf('(not f_flag) or (not f_other)', input),
        );
        expect(outcomeOf('not (f_flag or f_other)', input)).toBe(
          outcomeOf('(not f_flag) and (not f_other)', input),
        );
      }),
      { numRuns: 64 },
    );
  });

  it('never hides a missing local reading behind a deferred server check', () => {
    const input: EvaluationInput = { values: {}, redacted: [{ fieldId: 'f_other' }] };
    expect(outcomeOf('f_flag and f_other', input)).toBe('UNKNOWN');
    expect(outcomeOf('f_flag or f_other', input)).toBe('UNKNOWN');
  });
});

describe('laziness of if and the limits of ??', () => {
  it('evaluates only the selected branch', () => {
    // The zero arrives with the record: a literal zero would be refused before the branch is
    // ever selected, which would make this case prove the compiler rather than the laziness.
    expect(value('if(f_flag, 1, 1 // f_count)', { values: { f_flag: true, f_count: 0 } })).toBe(1);
    expect(value('if(f_flag, 1 // f_count, 2)', { values: { f_flag: false, f_count: 0 } })).toBe(2);
  });

  it('propagates an undetermined condition without evaluating either branch', () => {
    const result = evaluate('if(f_flag, 1 // f_count, 1 // f_count)', {
      values: { f_count: 0 },
    });
    expect(result.kind).toBe('outcome');
    expect(result.kind === 'outcome' ? result.outcome : undefined).toBe('UNKNOWN');
  });

  it('replaces null and absence only', () => {
    expect(value('f_name ?? "fallback"', { values: {} })).toBe('fallback');
    expect(value('f_name ?? "fallback"', { values: { f_name: null } })).toBe('fallback');
    expect(value('f_name ?? "fallback"', { values: { f_name: '' } })).toBe('');
    expect(value('f_count ?? 3', { values: { f_count: 0 } })).toBe(0);
    expect(value('f_flag ?? true', { values: { f_flag: false } })).toBe(false);
  });

  it('never coalesces an undetermined or redacted value', () => {
    const redacted = evaluate('f_secret ?? "fallback"', {
      values: {},
      redacted: [{ fieldId: 'f_secret' }],
    });
    expect(redacted.kind).toBe('outcome');
    expect(redacted.kind === 'outcome' ? redacted.outcome : undefined).toBe('DEFERRED');

    const unknown = evaluate('context.subject.region ?? "fallback"', { values: {} });
    expect(unknown.kind).toBe('outcome');
    expect(unknown.kind === 'outcome' ? unknown.outcome : undefined).toBe('UNKNOWN');
  });
});

describe('UNKNOWN wins over DEFERRED across operands', () => {
  const redactedCount = (source: string): Outcome => {
    const result = evaluate(source, {
      values: {},
      redacted: [{ fieldId: 'f_count' }],
    });
    if (result.kind !== 'outcome') throw new Error(`\`${source}\` produced no outcome`);
    return result.outcome;
  };

  it.each([
    // A redacted operand is DEFERRED and a missing one is UNKNOWN; whichever side they
    // fall on, the missing local reading wins — it is never a value computed elsewhere.
    'f_count == f_amount',
    'f_amount == f_count',
    'f_count + f_amount',
    'not(f_count in [f_amount])',
    'f_count in [f_amount]',
    'f_count in [f_amount]',
  ])('%s reports UNKNOWN, not DEFERRED', (source) => {
    expect(redactedCount(source)).toBe('UNKNOWN');
  });

  it('reports UNKNOWN for contains over a redacted container and a missing value', () => {
    const result = evaluate('contains(f_secret, f_name)', {
      values: {},
      redacted: [{ fieldId: 'f_secret' }],
    });
    expect(result.kind).toBe('outcome');
    expect(result.kind === 'outcome' ? result.outcome : undefined).toBe('UNKNOWN');
  });

  it('reports UNKNOWN for membership against a missing computed list', () => {
    // A hand-built artifact reaches the computed-list membership path no authored guard
    // can spell: a redacted left against an absent list right.
    const expression: ExprNode = {
      kind: 'compare',
      op: 'in',
      args: [
        { kind: 'path', path: 'f_count' },
        { kind: 'path', path: 'f_items' },
      ],
    };
    const result = evaluateExpr(
      { exprVersion: 1, expr: expression, declarations },
      { values: {}, redacted: [{ fieldId: 'f_count' }] },
      {},
    );
    expect(result).toMatchObject({ kind: 'outcome', outcome: 'UNKNOWN' });
  });

  it('still reports DEFERRED when no operand is genuinely undetermined locally', () => {
    const result = evaluate('f_count == 1', {
      values: {},
      redacted: [{ fieldId: 'f_count' }],
    });
    expect(result).toMatchObject({ kind: 'outcome', outcome: 'DEFERRED' });
  });
});

describe('membership', () => {
  it('uses the equality rule across integer and decimal members', () => {
    expect(value('f_count in [1, 2, 3]', { values: { f_count: 2 } })).toBe(true);
    expect(value('f_amount in [1, decimal "2.5"]', { values: { f_amount: '2.5' } })).toBe(true);
    expect(value('f_count in [1, 2, 3]', { values: { f_count: 3 } })).toBe(true);
  });

  it('uses that same equality over a list an expression computed', () => {
    // names one equality rule for `in` and `contains`: the computed list a
    // `if` produces carries no per-member domains, so the integer is widened against the
    // decimal member the artifact's own typing already widened it against.
    const input = { values: { f_flag: true, f_count: 2 } };
    expect(value('f_count in if(f_flag, [decimal "2", decimal "3"], [decimal "4"])', input)).toBe(
      true,
    );
    expect(value('2 in if(f_flag, [decimal "2"], [decimal "4"])', input)).toBe(true);
    expect(value('f_count in if(f_flag, [decimal "3"], [decimal "4"])', input)).toBe(false);
    // The normative example, including the empty-list branch the artifact types as decimals.
    expect(value('1 in if(f_flag, [decimal "1"], [])', input)).toBe(true);
  });

  it('propagates an unreadable member when no member matched', () => {
    const result = evaluate('f_count in [1, 2]', { values: {}, access: [] });
    expect(result.kind).toBe('outcome');
    expect(result.kind === 'outcome' ? result.outcome : undefined).toBe('UNKNOWN');
  });

  it('answers UNKNOWN for a null operand on either side of `in`', () => {
    // A null value was never examined, so membership is undecided: answering false let
    // `not (x in xs)` pass on a value the rule had not looked at, and a null container was an
    // engine error while `contains` answered UNKNOWN for the same input.
    const notMembership = evaluate('not (if(f_flag, null, 1) in [1, 2])', {
      values: { f_flag: true },
    });
    expect(notMembership.kind).toBe('outcome');
    expect(notMembership.kind === 'outcome' ? notMembership.outcome : undefined).toBe('UNKNOWN');
    const nullContainer = evaluate('f_count in if(f_flag, null, [1])', {
      values: { f_count: 1, f_flag: true },
    });
    expect(nullContainer.kind).toBe('outcome');
    expect(nullContainer.kind === 'outcome' ? nullContainer.outcome : undefined).toBe('UNKNOWN');
  });
});

describe('element access', () => {
  it('refuses a path that descends into a list outside a comprehension', () => {
    // there is no index node, and an element read belongs to a
    // comprehension binder, so the compiler refuses it before it can reach the reader, which
    // would otherwise refuse the same path at evaluation (`EXPR-3.1.3`, `EXPR-10.1.2`).
    const result = compileExpr('f_items.f_code == "A"', declarations);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('TYPE_MISMATCH');
    expect(result.diagnostics[0]?.detail).toContain('f_items.f_code');
    expect(result.diagnostics[0]?.detail).toContain('binder');
    // The form that does reach the same member is a comprehension over the list.
    expect(value('all(r in f_items: r.f_code != "A")', { values: { f_items: [] } })).toBe(true);
  });
});

describe('operators owned by later work', () => {
  it.each(['rule_ok("r_check")', 'no_blocking("validate")'])(
    'refuses %s explicitly rather than answering a plausible default',
    (source) => {
      // An expression handed to `evaluateExpr` has no gate to fold, so the compiler refuses
      // the name rather than emitting a call its evaluator can only answer with a default.
      const result = compileExpr(source, declarations);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.diagnostics[0]?.code).toBe('RULE_REFERENCE');
      expect(result.diagnostics[0]?.detail).toContain('gate fold');
    },
  );
});

describe('datasets the artifact does not declare', () => {
  it.each([
    'in_set(t_codes, f_name)',
    'lookup(t_codes, [f_name])',
    'decide_keys(t_codes, [f_address])',
  ])('refuses %s at compile time rather than at evaluation', (source) => {
    // a table name must resolve to a declared dataset, which is a check
    // the compiler can make and the artifact cannot recover from at run time.
    const result = compileExpr(source, declarations);
    expect(result.ok ? [] : result.diagnostics[0]).toMatchObject({
      code: 'TABLE_NOT_DECLARED',
    });
  });
});

describe('datasets with no store installed', () => {
  /** The artifact the expressions below evaluate: a declared table and a handler for each. */
  const artifact = (node: ExprNode) => ({ exprVersion: 1 as const, expr: node, declarations });
  const table = (tableId: string): ExprNode => ({ kind: 'path', path: tableId });

  it.each<{ readonly name: string; readonly expr: ExprNode }>([
    {
      name: 'in_set',
      expr: {
        kind: 'call',
        op: 'in_set',
        args: [table('t_codes'), { kind: 'path', path: 'f_name' }],
      },
    },
    {
      name: 'lookup',
      expr: {
        kind: 'call',
        op: 'lookup',
        args: [
          table('t_codes'),
          { kind: 'list', items: [{ kind: 'literal', domain: 'string', value: 'a' }] },
        ],
      },
    },
    {
      name: 'decide_keys',
      expr: {
        kind: 'call',
        op: 'decide_keys',
        args: [
          table('t_codes'),
          { kind: 'list', items: [{ kind: 'literal', domain: 'string', value: 'a' }] },
        ],
      },
    },
  ])('answers $name with UNKNOWN and STALE_DATA rather than an empty answer', ({ expr }) => {
    // a required table the call cannot resolve is stale data, never a
    // silent miss that would read as a decided absence.
    const result = evaluateExpr(artifact(expr), { values: { f_name: 'a', f_address: {} } }, {});
    if (result.kind === 'failed') {
      throw new Error(`the call failed with ${result.diagnostic.code} instead of answering`);
    }
    expect(result).toMatchObject({ kind: 'outcome', outcome: 'UNKNOWN' });
    expect(result.diagnostics).toEqual([
      {
        code: 'STALE_DATA',
        severity: 'block',
        messageKey: 'runtime.stale_data',
        params: { tableId: 't_codes', reason: 'missing_table' },
      },
    ]);
  });

  it('reports an operand the engine cannot decide before blaming a missing table', () => {
    // A missing table and a broken operand are both failures, and the operand is the one an
    // author can fix: it is reported as the engine error it is.
    const expr: ExprNode = {
      kind: 'call',
      op: 'in_set',
      args: [
        table('t_codes'),
        {
          kind: 'call',
          op: '//',
          args: [
            { kind: 'literal', domain: 'integer', value: 1 },
            { kind: 'literal', domain: 'integer', value: 0 },
          ],
        },
      ],
    };
    const result = evaluateExpr(artifact(expr), { values: {} }, {});
    expect(result.kind === 'failed' ? result.diagnostic.code : 'decided').toBe('ENGINE_ERROR');
  });

  it('keeps the diagnostics it recorded before it raised', () => {
    // The missing table is recorded while the left operand is decided; the right operand
    // then raises. A caller that received only the cause would lose the one fact it can fix.
    const expr: ExprNode = {
      kind: 'and',
      args: [
        {
          kind: 'call',
          op: 'in_set',
          args: [table('t_codes'), { kind: 'path', path: 'f_name' }],
        },
        {
          kind: 'call',
          op: '//',
          args: [
            { kind: 'literal', domain: 'integer', value: 1 },
            { kind: 'literal', domain: 'integer', value: 0 },
          ],
        },
      ],
    };
    const result = evaluateExpr(artifact(expr), { values: { f_name: 'a' } }, {});
    expect(result.kind).toBe('failed');
    if (result.kind !== 'failed') return;
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'STALE_DATA',
      'ENGINE_ERROR',
    ]);
  });
});

describe('datasets resolved through the store the host installed', () => {
  const codeSet: LookupTableDocument = {
    tableId: 't_codes',
    tableVersion: 1,
    binding: 'behavior',
    kind: 'set',
    values: ['alpha', 'beta'],
  };
  const bandTable: LookupTableDocument = {
    tableId: 't_band',
    tableVersion: 2,
    binding: 'behavior',
    kind: 'lookup',
    hitPolicy: 'UNIQUE',
    columns: [
      { columnId: 'kind', primitive: 'string', role: 'key' },
      { columnId: 'points', primitive: 'decimal', role: 'output' },
    ],
    rows: [{ rowId: 'row_a', key: ['a'], output: { points: '1.5' } }],
  };
  const store = new MemoryLookupStore([codeSet, bandTable]);
  /** The declared shape of each table, as the dataset compiler emits it. */
  const withTables: ExpressionDeclarations = {
    fields: [
      { fieldId: 'f_name', primitive: 'string', control: 'text' },
      { fieldId: 'f_kind', primitive: 'string', control: 'text' },
    ],
    datasets: [
      { tableId: 't_codes', kind: 'set', binding: 'behavior' },
      {
        tableId: 't_band',
        kind: 'lookup',
        binding: 'behavior',
        hitPolicy: 'UNIQUE',
        columns: [
          { columnId: 'kind', primitive: 'string', role: 'key' },
          { columnId: 'points', primitive: 'decimal', role: 'output' },
        ],
      },
    ],
  };
  const compiled = (source: string): ExprNode => {
    const result = compileExpr(source, withTables);
    if (!result.ok) throw new Error(`${source} did not compile: ${result.diagnostics[0]?.detail}`);
    return result.expression.expr;
  };
  /** The diagnostics a resolved guard carried; a refused one carries its single cause. */
  const diagnosticsOf = (result: ExprEvaluation) =>
    result.kind === 'failed' ? [result.diagnostic] : result.diagnostics;

  it('answers a standalone guard from the store rather than always going stale', () => {
    // a guard is `compileExpr` + `evaluateExpr`, and the dataset seam is
    // `env.lookup`. Every test above passes on the stale path alone, so without this one the
    // standalone path could ignore an installed store entirely and stay green.
    const member = evaluateExpr(
      { exprVersion: 1, expr: compiled('in_set(t_codes, f_name)'), declarations: withTables },
      { values: { f_name: 'alpha' } },
      { lookup: store },
    );
    expect(member).toMatchObject({ kind: 'outcome', outcome: 'PASS', value: true });
    expect(diagnosticsOf(member)).toEqual([]);

    const absent = evaluateExpr(
      { exprVersion: 1, expr: compiled('in_set(t_codes, f_name)'), declarations: withTables },
      { values: { f_name: 'gamma' } },
      { lookup: store },
    );
    expect(absent).toMatchObject({ kind: 'outcome', outcome: 'FAIL', value: false });

    const hit = evaluateExpr(
      { exprVersion: 1, expr: compiled('lookup(t_band, [f_kind])'), declarations: withTables },
      { values: { f_kind: 'a' } },
      { lookup: store },
    );
    expect(hit.kind === 'value' ? hit.value : undefined).toEqual({ points: '1.5' });
    expect(diagnosticsOf(hit)).toEqual([]);
  });
});

describe('a data-bound set in a standalone guard', () => {
  // a `data` table resolves against the host-supplied record date, and an
  // `in_set` that names no `asOf` of its own has only
  // `env.recordDate` to answer with. Every store test above names a behavior-bound table,
  // so without these the guard seam could drop the date and go quietly stale — a `visible`
  // guard reads `UNKNOWN` as hidden — while the whole suite stayed green.
  const datedSet: LookupTableDocument = {
    tableId: 't_dated',
    tableVersion: 2,
    binding: 'data',
    kind: 'set',
    effectiveFrom: '2026-01-01',
    effectiveTo: '2027-01-01',
    values: ['alpha'],
  };
  const datedStore = new MemoryLookupStore([datedSet]);
  const datedTables: ExpressionDeclarations = {
    fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text' }],
    datasets: [{ tableId: 't_dated', kind: 'set', binding: 'data' }],
  };
  const guard = (): ExprNode => {
    const result = compileExpr('in_set(t_dated, f_name)', datedTables);
    if (!result.ok) throw new Error(`the guard did not compile: ${result.diagnostics[0]?.detail}`);
    return result.expression.expr;
  };
  const artifact = { exprVersion: 1 as const, expr: guard(), declarations: datedTables };

  it('resolves membership against the record date the environment supplies', () => {
    const result = evaluateExpr(
      artifact,
      { values: { f_name: 'alpha' } },
      { lookup: datedStore, recordDate: '2026-05-01' },
    );
    expect(result).toMatchObject({ kind: 'outcome', outcome: 'PASS', value: true });
  });

  it('stays stale for a data-bound set when no record date is supplied', () => {
    const result = evaluateExpr(artifact, { values: { f_name: 'alpha' } }, { lookup: datedStore });
    expect(result).toMatchObject({ kind: 'outcome', outcome: 'UNKNOWN' });
    expect(result.kind === 'failed' ? [result.diagnostic] : result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'STALE_DATA',
        params: { tableId: 't_dated', reason: 'missing_as_of' },
      }),
    );
  });
});

describe('evaluation cost budget', () => {
  it('refuses an evaluation that visits more than one million nodes', () => {
    // A compiled artifact is a tree, so authored source is bounded far below the node
    // budget by its token and depth budgets; this shared-node artifact is the direct way
    // to prove the guard itself refuses instead of returning a truncated result.
    const leaf: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
    let deep: ExprNode = leaf;
    for (let index = 0; index < 100; index += 1) {
      deep = { kind: 'not', args: [deep] };
    }
    const expression: ExprNode = {
      kind: 'list',
      items: Array.from({ length: 10_000 }, () => deep),
    };
    const result = evaluateExpr(
      { exprVersion: 1, expr: expression, declarations },
      { values: {} },
      {},
    );
    expect(result).toMatchObject({ kind: 'failed', outcome: 'UNKNOWN' });
    expect(result.kind === 'failed' ? result.diagnostic.code : undefined).toBe(
      'COST_BUDGET_EXCEEDED',
    );
  });
});
