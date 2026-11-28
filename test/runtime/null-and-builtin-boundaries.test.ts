import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { evaluateExpr, UNKNOWN } from '@azx-pbc/axiom-runtime';
import {
  WALKING_SKELETON_BUILTINS,
  containsSentinel,
  parseExampleExpression,
} from '@azx-pbc/axiom-runtime/docs';
import type { RuntimeValue } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  EvaluationInput,
  ExprEvaluation,
  ExpressionDeclarations,
  FieldAccess,
  FieldRef,
  Outcome,
} from '@azx-pbc/axiom-runtime';

/**
 * Adversarial probes for the pinned contracts: `empty` must never be confirmed from an
 * access decision, a withheld element must decide a `sum` over money before any
 * currency disagreement, and the `empty` forms the
 * reference used to document are not expressions the language admits.
 */

const fields: readonly CompiledField[] = [
  { fieldId: 'f_note', primitive: 'string', control: 'text' },
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_reading', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_total_a', primitive: 'money', control: 'money' },
  { fieldId: 'f_total_b', primitive: 'money', control: 'money' },
  { fieldId: 'f_total_c', primitive: 'money', control: 'money' },
  {
    fieldId: 'f_address',
    primitive: 'record',
    fields: [{ fieldId: 'f_city', primitive: 'string', control: 'text' }],
  },
  {
    fieldId: 'f_lines',
    primitive: 'array',
    fields: [{ fieldId: 'f_line_note', primitive: 'string', control: 'text' }],
  },
];

const declarations: ExpressionDeclarations = { fields };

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
  if (result.kind !== 'outcome') {
    throw new Error(`\`${source}\` produced ${String(result.kind)}, not an outcome`);
  }
  return result.outcome;
}

/** The diagnostic codes one evaluation carried, whatever shape its result took. */
function diagnosticCodes(result: ExprEvaluation): readonly string[] {
  return result.kind === 'failed'
    ? [result.diagnostic.code]
    : result.diagnostics.map((diagnostic) => diagnostic.code);
}

/** The access projection that makes one field unreadable for this device. */
function deny(fieldId: string, access: FieldAccess): FieldRef & { readonly access: FieldAccess } {
  return { fieldId, access };
}

const AUD = 'money { "minor": "%s", "currency": "AUD", "scale": 2 }';
const NZD = 'money { "minor": "%s", "currency": "NZD", "scale": 2 }';
const aud = (minor: string): string => AUD.replace('%s', minor);
const nzd = (minor: string): string => NZD.replace('%s', minor);

describe('empty never confirms emptiness from an access decision', () => {
  const unreadable: readonly (readonly [string, string, EvaluationInput])[] = [
    [
      'a masked field this device may not read',
      'empty(f_note)',
      { values: { f_note: 'x' }, access: [deny('f_note', 'masked')] },
    ],
    [
      'a hidden field this device may not read',
      'empty(f_note)',
      { values: { f_note: 'x' }, access: [deny('f_note', 'hidden')] },
    ],
    [
      'a hidden field the local record does not hold',
      'empty(f_note)',
      { values: {}, access: [deny('f_note', 'hidden')] },
    ],
    [
      'a stored write_only field written elsewhere',
      'empty(f_note)',
      { values: { f_note: 'x' }, access: [deny('f_note', 'write_only')] },
    ],
    [
      'a container holding a member this device may not read',
      'empty(f_address)',
      { values: { f_address: { f_city: 'x' } }, access: [deny('f_city', 'masked')] },
    ],
  ];

  it.each(unreadable)('answers UNKNOWN for %s', (_label, source, input) => {
    const result = run(source, input);
    expect(result.kind === 'failed' ? result.diagnostic.code : result.value).toBe(UNKNOWN);
    // The refusal reaches the report once per refused field, so an undecided guard names the
    // access decision behind it and a second presence walk cannot duplicate the diagnostic.
    expect(diagnosticCodes(result)).toEqual(['ACCESS_DENIED']);
  });

  it('answers UNKNOWN for a container whose member it may not read', () => {
    const result = run('empty(f_address)', {
      values: { f_address: { f_city: 'x' } },
      access: [deny('f_city', 'hidden')],
    });
    expect(result.kind === 'failed' ? result.diagnostic.code : result.value).toBe(UNKNOWN);
    // The refusal still reaches the report, so an undecided guard is traceable to the access
    // decision that caused it rather than reading as an unexplained `UNKNOWN`.
    expect(diagnosticCodes(result)).toEqual(['ACCESS_DENIED']);
  });

  it('keeps a binder-scoped path decided from the element it holds', () => {
    // The binder's element was already delivered, so access to its member is not the question
    // `empty` asks here; answering from the host would consult a path that names no field.
    expect(
      outcome('all(line in f_lines: not empty(line.f_line_note))', {
        values: { f_lines: [{ f_line_note: 'x' }, { f_line_note: 'y' }] },
      }),
    ).toBe('PASS');
    // Blank text and `null` both have no content, so either row makes the fold fail.
    expect(
      outcome('all(line in f_lines: not empty(line.f_line_note))', {
        values: { f_lines: [{ f_line_note: 'x' }, { f_line_note: '' }] },
      }),
    ).toBe('FAIL');
    expect(
      outcome('all(line in f_lines: not empty(line.f_line_note))', {
        values: { f_lines: [{ f_line_note: 'x' }, { f_line_note: null }] },
      }),
    ).toBe('FAIL');
  });

  it('still decides every state it may read', () => {
    expect(value('empty(f_note)', { values: {} })).toBe(true);
    expect(value('empty(f_note)', { values: { f_note: null } })).toBe(true);
    // Blank text has no content, which is the sealed reading (`expr.empty.blank-text-is-empty`).
    expect(value('empty(f_note)', { values: { f_note: '' } })).toBe(true);
    expect(value('empty(f_note)', { values: { f_note: 'x' } })).toBe(false);
    expect(value('empty(f_reading)', { values: { f_reading: 0 } })).toBe(false);
    expect(
      outcome('empty(f_note)', { values: { f_note: 'x' }, redacted: [{ fieldId: 'f_note' }] }),
    ).toBe('DEFERRED');
  });

  it('decides a write_only field this session wrote', () => {
    expect(
      value('empty(f_note)', {
        values: { f_note: 'x' },
        access: [deny('f_note', 'write_only')],
        sessionWrites: [{ fieldId: 'f_note' }],
      }),
    ).toBe(false);
  });
});

describe('a sum over money element this device cannot read decides before the currency check', () => {
  it('answers DEFERRED when a withheld element also disagrees on currency', () => {
    const result = run('sum([f_total_a, f_total_b, f_total_c])', {
      values: {
        f_total_a: { minor: '100', currency: 'AUD', scale: 2 },
        f_total_b: { minor: '100', currency: 'AUD', scale: 2 },
        f_total_c: { minor: '100', currency: 'NZD', scale: 2 },
      },
      redacted: [{ fieldId: 'f_total_b' }],
    });
    expect(result.kind === 'outcome' ? result.outcome : result.kind).toBe('DEFERRED');
  });

  it('answers UNKNOWN when a missing element also disagrees on currency', () => {
    const result = run('sum([f_total_a, f_total_b])', {
      values: { f_total_a: { minor: '100', currency: 'AUD', scale: 2 } },
    });
    expect(result.kind === 'failed' ? result.diagnostic.code : result.value).toBe(UNKNOWN);
    // Two known spellings in one literal are a compile refusal (`EXPR-12.1.3`); the
    // undecided-element rule is proved by the unpinned fields above.
    const mixed = compileExpr(`sum([${aud('100')}, ${nzd('100')}, f_total_c])`, declarations);
    expect(mixed.ok ? 'compiled' : mixed.diagnostics[0]?.code).toBe('TYPE_MISMATCH');
  });

  it('refuses a mixed list whose every element it reads at compile time', () => {
    // One money expression is one spelling (`EXPR-12.1.3`): a list literal of two known
    // spellings has no element type. The runtime `ENGINE_ERROR` remains reachable through an
    // unpinned spelling, and `expr.money_plus.mixed-currency` pins that path end to end.
    for (const source of [
      `sum([${aud('100')}, ${nzd('100')}])`,
      `sum([${aud('100')}, money { "minor": "1", "currency": "AUD", "scale": 0 }])`,
    ]) {
      const compiled = compileExpr(source, declarations);
      expect(compiled.ok ? 'compiled' : compiled.diagnostics[0]?.code).toBe('TYPE_MISMATCH');
    }
  });
});

describe('the value form of empty never turns a lifted reading into emptiness', () => {
  it('propagates the sentinel a blank operand was lifted to', () => {
    // A path asks presence and answers `true`; an operand that already lifted its blank
    // reading to `UNKNOWN` must stay undecided. A later simplification of the value route
    // to `value == null || absent` would make `not empty(f_reading + 1)` pass on a blank
    // reading — the defect these cases exist to close.
    expect(outcome('empty(f_reading + 1)', { values: { f_reading: null } })).toBe('UNKNOWN');
    expect(outcome('empty(f_reading + 1)', { values: {} })).toBe('UNKNOWN');
    expect(outcome('not empty(f_reading + 1)', { values: { f_reading: null } })).toBe('UNKNOWN');
    expect(outcome('not empty(f_reading + 1)', { values: {} })).toBe('UNKNOWN');
    expect(outcome('empty(trim(f_note))', { values: { f_note: null } })).toBe('UNKNOWN');
    // The same reading asked as a path is the decided answer the contract states.
    expect(value('empty(f_reading)', { values: { f_reading: null } })).toBe(true);
  });

  it('propagates a withheld operand as deferred', () => {
    expect(
      outcome('empty(f_note ?? f_note)', {
        values: { f_note: 'x' },
        redacted: [{ fieldId: 'f_note' }],
      }),
    ).toBe('DEFERRED');
  });

  it('treats an absence that reached it through `if` as no value at all', () => {
    const source = 'empty(if(f_flag, f_note, "fell back"))';
    expect(value(source, { values: { f_flag: true } })).toBe(true);
    expect(value(source, { values: { f_flag: true, f_note: '' } })).toBe(true);
    expect(value(source, { values: { f_flag: false } })).toBe(false);
    // A condition nobody decided means neither branch ran, so there is no value to ask about.
    expect(outcome(source, { values: {} })).toBe('UNKNOWN');
    expect(outcome(source, { values: { f_note: 'x' } })).toBe('UNKNOWN');
  });

  it('treats a list with no rows as empty, and a list the record omits as empty too', () => {
    // `empty` asks whether there is content: a list with no rows has none, and a list the
    // record never captured has none either (`EXPR-7.2.2`).
    expect(value('empty(f_lines)', { values: { f_lines: [] } })).toBe(true);
    expect(value('empty(f_lines)', { values: { f_lines: [{ f_line_note: '' }] } })).toBe(false);
    expect(value('empty(f_lines)', { values: {} })).toBe(true);
  });
});

describe('the money accessors feed the cross-source check describes', () => {
  const values = {
    f_total_a: { minor: '105', currency: 'AUD', scale: 2 },
    f_total_b: { minor: '105', currency: 'JPY', scale: 0 },
    f_total_c: { minor: '105', currency: 'AUD', scale: 2 },
  };

  it('lets a rule compare two scales and two currencies before trusting a total', () => {
    const input: EvaluationInput = { values };
    expect(outcome('money_scale(f_total_a) == money_scale(f_total_c)', input)).toBe('PASS');
    expect(outcome('money_scale(f_total_a) == money_scale(f_total_b)', input)).toBe('FAIL');
    expect(outcome('money_currency(f_total_a) == money_currency(f_total_c)', input)).toBe('PASS');
    expect(outcome('money_currency(f_total_a) == money_currency(f_total_b)', input)).toBe('FAIL');
  });

  it('stays undetermined when the money operand is blank or missing', () => {
    expect(outcome('money_scale(f_total_a) == 2', { values: { f_total_a: null } })).toBe('UNKNOWN');
    expect(outcome('money_scale(f_total_a) == 2', { values: {} })).toBe('UNKNOWN');
    expect(outcome('money_currency(f_total_a) == "AUD"', { values: { f_total_a: null } })).toBe(
      'UNKNOWN',
    );
  });
});

describe('a failed parse is a decided null and never a coerced zero', () => {
  it('separates "this text spelled no number" from "the number was zero"', () => {
    expect(outcome('parse_integer(f_note) == null', { values: { f_note: 'nope' } })).toBe('PASS');
    expect(outcome('parse_integer(f_note) == null', { values: { f_note: '0' } })).toBe('FAIL');
    expect(outcome('parse_integer(f_note) == 0', { values: { f_note: '0' } })).toBe('PASS');
    expect(outcome('parse_integer(f_note) == 0', { values: { f_note: 'nope' } })).toBe('FAIL');
    expect(outcome('parse_decimal(f_note) == null', { values: { f_note: '1.50' } })).toBe('PASS');
  });

  it('keeps an unheld reading UNKNOWN rather than a decided null', () => {
    // `null` as the parse of blank text would read as `PASS` here and let a rule act on a
    // reading nobody made; `parse_integer` propagates the missing operand instead.
    expect(outcome('parse_integer(f_note) == null', { values: { f_note: null } })).toBe('UNKNOWN');
    expect(outcome('parse_integer(f_note) == null', { values: {} })).toBe('UNKNOWN');
  });
});

describe('a null list entry is an entry for len and a missing reading for the sum', () => {
  it('counts a null entry but refuses to sum it', () => {
    // The contract states both halves: `len` counts the entries the list holds, while the
    // value aggregates treat a `null` element as a missing reading rather than a zero.
    expect(value('len([null, 1])')).toBe(2);
    expect(value('sum([null, 1])')).toBe(UNKNOWN);
    expect(value('min([null, 1])')).toBe(UNKNOWN);
    expect(value('sum([null, f_total_a])', { values: { f_total_a: null } })).toBe(UNKNOWN);
  });
});

describe('the URL port bound is counted in characters', () => {
  it('refuses a six-character port even when its value is in range', () => {
    // The contract states "at most five ASCII digits whose value is 1–65535", which is the bound
    // the scan implements; the range alone would let a six-digit spelling through.
    expect(value('is_url("https://example.com:65535")')).toBe(true);
    expect(value('is_url("https://example.com:00080")')).toBe(true);
    expect(value('is_url("https://example.com:065535")')).toBe(false);
    expect(value('is_url("https://example.com:000000")')).toBe(false);
  });
});

describe('an aggregate over a blank array field is undecided, never zero', () => {
  it('does not let an unheld list read as an empty one', () => {
    // absent and `null` are `UNKNOWN`, and only a present `[]` is empty. A
    // regression that counted a blank list as zero would make `len(f_lines) == 0` PASS on a
    // reading nobody made.
    expect(outcome('len(f_lines)', { values: { f_lines: null } })).toBe('UNKNOWN');
    expect(outcome('len(f_lines)', { values: {} })).toBe('UNKNOWN');
    expect(value('len(f_lines)', { values: { f_lines: [] } })).toBe(0);
    expect(outcome('len(f_lines) == 0', { values: { f_lines: null } })).toBe('UNKNOWN');
  });

  it('never reports uniqueness as provable for a list it does not hold', () => {
    expect(outcome('is_unique(f_lines, f_line_note)', { values: { f_lines: null } })).toBe(
      'UNKNOWN',
    );
    expect(outcome('is_unique(f_lines, f_line_note)', { values: {} })).toBe('UNKNOWN');
    expect(outcome('is_unique(f_lines, f_line_note)', { values: { f_lines: [] } })).toBe('PASS');
    // Two `null` keys are a decided duplicate pair, so uniqueness is refuted rather than
    // left unprovable, and a `null` beside a value stays distinct.
    expect(
      outcome('is_unique(f_lines, f_line_note)', {
        values: { f_lines: [{ f_line_note: null }, { f_line_note: null }] },
      }),
    ).toBe('FAIL');
    expect(
      outcome('is_unique(f_lines, f_line_note)', {
        values: { f_lines: [{ f_line_note: null }, { f_line_note: 'a' }] },
      }),
    ).toBe('PASS');
  });
});

describe('the reference page documents forms the language admits', () => {
  // `empty(x)` accepts any operand, so every documented vector must be an
  // expression the compiler accepts. The docs gate cannot catch a drift here: the corpus runs
  // the example evaluator, never the compiler, so a vector only that notation admits would
  // stay green while teaching an author a `TYPE_MISMATCH`.
  it('documents only `empty` examples the compiler accepts', () => {
    const registered = WALKING_SKELETON_BUILTINS.find((builtin) => builtin.name === 'empty');
    expect(registered).toBeDefined();
    const unwritable = (registered?.examples ?? [])
      .filter((example) => !containsSentinel(parseExampleExpression(example.expr)))
      .flatMap((example) => {
        const compiled = compileExpr(example.expr, { fields });
        if (compiled.ok) return [];
        const codes = compiled.diagnostics.map((diagnostic) => diagnostic.code).join(', ');
        return [`${example.expr} -> ${codes}`];
      });
    expect(unwritable).toEqual([]);
  });
});
