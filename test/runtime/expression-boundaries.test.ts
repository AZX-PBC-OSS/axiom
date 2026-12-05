import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import {
  AxiomError,
  asDecimalString,
  asWireDecimalString,
  compilePattern,
  evaluate,
  evaluateExpr,
  matchCompiledPattern,
  parseDecimal,
  tryDecimalString,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExpressionDeclarations,
} from '@azx-pbc/axiom-runtime';

/**
 * Boundary tests for the standalone Expr v1 frontend: the seams where a compiled artifact and the
 * runtime that evaluates it must agree, the static checks that keep a provably wrong
 * expression out of an artifact, and the semantics of the hand-written
 * pattern matcher.
 */

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_name', primitive: 'string', control: 'text' },
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_total', primitive: 'money', control: 'money' },
];

function compile(source: string, declarations: ExpressionDeclarations = { fields: FIELDS }) {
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

/**
 * A document may spell a context root with the `context.` prefix the authored fixtures use
 * (`spec/metaschema/fixtures/schema.rich.json`, `docs/expr/cookbook.md`) or without it
 * (`basic.schema.json`); the compiler resolves `context.<path>` against the bare path either
 * way, so the runtime reader has to key the declaration the same way or the guard compiles
 * and then cannot run.
 */
describe('a context root declared with its `context.` prefix', () => {
  const prefixed: ExpressionDeclarations = {
    context: {
      roots: [
        { path: 'context.subject', primitive: 'record', nullability: 'required' },
        { path: 'context.subject.region', primitive: 'string', nullability: 'required' },
      ],
    },
  };

  it('evaluates a standalone guard against the declared root', () => {
    const compiled = compile('context.subject.region == "METRO"', prefixed);
    const evaluated = evaluateExpr(
      compiled,
      { values: {}, context: { 'subject.region': 'METRO' } },
      {},
    );
    expect(evaluated).toMatchObject({ kind: 'outcome', outcome: 'PASS', value: true });
  });

  it('evaluates a rule reading the declared root through the rule engine', () => {
    const rule: CompiledRule = {
      ruleId: 'r_check',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_name',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.check',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'context.subject.region' },
          { kind: 'literal', domain: 'string', value: 'METRO' },
        ],
      },
    };
    const schema: CompiledSchema = {
      schemaId: 'expression_boundaries',
      schemaVersion: 1,
      exprVersion: 1,
      context: { roots: prefixed.context?.roots ?? [] },
      fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text' }],
      rules: [rule],
    };
    const report = evaluate(schema, { values: {}, context: { 'subject.region': 'METRO' } }, {});
    expect(report.diagnostics).toEqual([]);
    expect(report.rules[0]?.status).toBe('PASS');
  });
});

/**
 * holds a numeric literal to the bounds of, and
 * fixes the internal precision at 34 significant digits: a literal the
 * engine cannot carry must not reach an artifact as a value no comparison, rounding or
 * arithmetic will accept.
 */
describe('a decimal literal over the 34-significant-digit bound', () => {
  const TOO_MANY_DIGITS = `1.${'1234567890'.repeat(3)}12345`;

  it('refuses an untyped decimal literal that carries 36 significant digits', () => {
    const result = compileExpr(`round(${TOO_MANY_DIGITS}, 0) == 0`, {});
    expect(result.ok ? 'compiled' : result.diagnostics[0]?.code).toBe('EXPR_PARSE_ERROR');
  });

  it('refuses a typed decimal literal that carries 36 significant digits', () => {
    const result = compileExpr(`round(decimal "${TOO_MANY_DIGITS}", 0) == 0`, {});
    expect(result.ok ? 'compiled' : result.diagnostics[0]?.code).toBe('EXPR_PARSE_ERROR');
  });
});

/**
 * A decimal refusal has two readers with opposite needs. The author who typed a literal needs
 * the spelling echoed back — `not canonical decimal text: 500.00` is the whole diagnostic. The
 * wire door reads a value someone *submitted*, possibly for a field the artifact hides, and its
 * refusal becomes the `detail` of the data `evaluateSubmission` returns, which a backend handler
 * may relay. There the path names the seat and the text would disclose it.
 */
describe('a decimal refusal echoes an authored literal and never a submitted value', () => {
  it.each(['500.00', '1.0', '-0', '01', '1e3', '1.', '+1'])(
    'echoes %p to the author who wrote it',
    (text) => {
      expect(() => asDecimalString(text, 'line 3')).toThrow(
        `not canonical decimal text: ${text} at line 3`,
      );
      expect(() => parseDecimal(text, 'line 3')).toThrow(
        `not canonical decimal text: ${text} at line 3`,
      );
    },
  );

  it('states the path and the cause, and never repeats the submitted text', () => {
    const submitted = 'MARKER-submitted-decimal-7c1f';
    let refusal: unknown;
    try {
      asWireDecimalString(submitted, '$.values.f_hidden');
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(AxiomError);
    const error = refusal as AxiomError;
    expect(error.code).toBe('ENGINE_ERROR');
    expect(error.path).toBe('$.values.f_hidden');
    expect(error.message).toBe('not canonical decimal text at $.values.f_hidden');
    expect(error.message).not.toContain(submitted);
  });

  it('accepts exactly the text the authoring door accepts', () => {
    for (const text of ['0', '1', '-1', '0.5', '-0.5', '1234567890123456789012345678901234']) {
      expect(asWireDecimalString(text, '$.values.f')).toBe(asDecimalString(text));
    }
    for (const text of ['1.0', '-0', '01', '1e3', '.5', '1.', '']) {
      expect(() => asWireDecimalString(text, '$.values.f')).toThrow(AxiomError);
    }
  });

  it('refuses a non-text value instead of branding it', () => {
    // A JavaScript caller can hand a number where the brand is expected, and `RegExp#test` would
    // coerce `3` to `"3"` and return the *number* carrying the brand — a value every later
    // `charCodeAt` would read as text. The accept rule is total, so it refuses instead.
    expect(tryDecimalString(3 as never)).toBeUndefined();
    expect(() => asDecimalString(3 as never)).toThrow('not canonical decimal text: 3');
    expect(() => asWireDecimalString(3 as never, '$.values.f')).toThrow(
      'not canonical decimal text at $.values.f',
    );
  });
});

/**
 * A stored decimal is compared as the digits it carries. The 34-significant-digit budget
 * belongs to arithmetic results, not to a value the wire accepted and the record stores:
 * applying it to comparison made `x == x` fail closed on a value that exists.
 */
describe('decimal comparison is exact beyond the arithmetic budget', () => {
  const decimalFields: readonly CompiledField[] = [
    { fieldId: 'f_x', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_y', primitive: 'decimal', control: 'decimal' },
  ];

  function decide(source: string, values: Readonly<Record<string, unknown>>) {
    const compiled = compile(source, { fields: decimalFields });
    const evaluated = evaluateExpr(compiled, { values }, {});
    return evaluated.kind === 'value' || evaluated.kind === 'outcome' ? evaluated.value : evaluated;
  }

  // 40 significant digits: the wire accepts it, and arithmetic refuses it.
  const FORTY = '1234567890123456789012345678901234567890';
  const LONGER = `1${'0'.repeat(40)}`;

  it('holds equality for a value with more than 34 significant digits', () => {
    expect(decide('f_x == f_x', { f_x: FORTY })).toBe(true);
    expect(decide('f_x != f_y ', { f_x: FORTY, f_y: LONGER })).toBe(true);
  });

  it('orders values with more than 34 significant digits exactly', () => {
    expect(decide('f_x < f_y', { f_x: FORTY, f_y: LONGER })).toBe(true);
    expect(decide('f_x > f_y', { f_x: FORTY, f_y: LONGER })).toBe(false);
    expect(decide('f_x < f_y', { f_x: LONGER, f_y: FORTY })).toBe(false);
  });

  it('compares a long fractional run inside the exponent bound', () => {
    const one = `0.${'0'.repeat(4095)}1`;
    const two = `0.${'0'.repeat(4095)}2`;
    expect(decide('f_x == f_x', { f_x: one })).toBe(true);
    expect(decide('f_x < f_y', { f_x: one, f_y: two })).toBe(true);
    expect(decide('f_x > f_y', { f_x: one, f_y: two })).toBe(false);
  });
});

/**
 * The arithmetic result budget conditions on the exact *result*, not the operand. A stored
 * decimal the wire admitted above 34 significant digits must round and divide as the value it
 * is; only the rendered result is held to the 34-digit budget. `pow` carries no rounding of its
 * own now, so a 40-digit operand raised to the first power is a 40-digit result and is refused.
 */
describe('round and division accept a wire-valid operand above the result budget', () => {
  const fields: readonly CompiledField[] = [
    { fieldId: 'f_x', primitive: 'decimal', control: 'decimal' },
  ];
  // 40 significant digits, all meaningful at the requested scale: 0.12 rounded to 2 dp.
  const LONG_FRACTION = `0.${'1234567890'.repeat(3)}1234567891`;
  const LONG_INTEGER = '1234567890123456789012345678901234567891';

  function evaluated(
    source: string,
    values: Readonly<Record<string, unknown>>,
  ): ReturnType<typeof evaluateExpr> {
    return evaluateExpr(compile(source, { fields }), { values }, {});
  }

  function valueOf(source: string, values: Readonly<Record<string, unknown>>): unknown {
    const result = evaluated(source, values);
    return result.kind === 'value' || result.kind === 'outcome' ? result.value : result;
  }

  function failureCode(source: string, values: Readonly<Record<string, unknown>>): string {
    const result = evaluated(source, values);
    return result.kind === 'failed' ? result.diagnostic.code : 'decided';
  }

  it.each(['round(f_x, 2)', 'round(f_x / 1, 2)'])(
    'decides %s against a 40-digit stored decimal',
    (source) => {
      expect(valueOf(source, { f_x: LONG_FRACTION })).toBe('0.12');
    },
  );

  it('rounds a long value above a tie from its exact digits', () => {
    // Just above 0.125: `round_even` must see the final 1, not a 34-digit pre-rounding of the
    // operand that would make the tie exact and keep 0.12.
    expect(valueOf('round_even(f_x, 2)', { f_x: `0.125${'0'.repeat(36)}1` })).toBe('0.13');
  });

  it('still refuses a result above the 34-digit budget', () => {
    for (const source of ['round(f_x, 0)', 'pow(f_x, 1)']) {
      expect(failureCode(source, { f_x: LONG_INTEGER }), source).toBe('ENGINE_ERROR');
    }
  });
});

/**
 * `min`/`max` are type-parameterised: the runtime carries the winning operand, not a fixed
 * result domain. Concatenation has to read the value's shape, or a string aggregate result
 * is refused as a non-number.
 */
describe('string concatenation over min and max', () => {
  const nameFields: readonly CompiledField[] = [
    {
      fieldId: 'f_names',
      primitive: 'array',
      items: { primitive: 'string' },
      rowKey: { mode: 'assigned' },
    },
  ];

  function text(source: string): unknown {
    const compiled = compile(source, { fields: nameFields });
    const evaluated = evaluateExpr(compiled, { values: { f_names: ['Alice', 'Zoe'] } }, {});
    return evaluated.kind === 'value' || evaluated.kind === 'outcome' ? evaluated.value : evaluated;
  }

  it.each([
    ['"x" + min(f_names)', 'xAlice'],
    ['min(f_names) + "!"', 'Alice!'],
    ['"x" + max(f_names)', 'xZoe'],
    ['max(f_names) + "!"', 'Zoe!'],
  ])('concatenates %s to %s', (source, expected) => {
    expect(text(source)).toBe(expected);
  });
});

/**
 * indexing is a syntax error that MUST name the supported alternative,
 * wherever the indexing appears — `len(xs[0])` is the same mistake as `xs[0]` and the
 * author needs the same guidance.
 */
describe('indexing inside a call argument', () => {
  it.each(['len(f_items[0])', 'pow(f_a[0], 2)', 'sum(f_items[0])'])(
    'reports the supported alternative for %s',
    (source) => {
      const result = compileExpr(source, {
        fields: [
          {
            fieldId: 'f_items',
            primitive: 'array',
            fields: [{ fieldId: 'f_code', primitive: 'string', control: 'text' }],
          },
          { fieldId: 'f_a', primitive: 'decimal', control: 'decimal' },
        ],
      });
      if (result.ok) throw new Error(`\`${source}\` compiled`);
      expect(result.diagnostics[0]?.detail).toMatch(/indexing is not part of Expr v1/);
      expect(result.diagnostics[0]?.suggestions).toContain('$it');
    },
  );
});

/**
 * `ascii_match` is a hand-written matcher for a documented subset, not a
 * host `RegExp`, so nothing but an independent engine can say whether it decides the subset
 * the way the language says it does: a wrong `true` here silently passes a `validate` rule.
 * Each generated pattern uses only documented constructs (no nested quantifier, no empty
 * alternative, no quantified anchor), and the reference is the anchored form of the same
 * text — the oracle discipline the initiative pins for date math and the canonical form.
 */
describe('the bounded pattern subset agrees with a reference engine', () => {
  const LITERALS = ['a', 'b', 'c', '\\.', '\\-', '\\[', '\\]'];
  const CLASSES = ['[abc]', '[a-c]', '[^ab]', '[^a-c]', '[b]', '[ac]', '[a-b]'];
  const QUANTIFIERS = ['', '?', '*', '+', '{0}', '{1}', '{2}', '{1,2}', '{0,2}', '{2,3}'];
  const SUBJECT_CHARS = ['a', 'b', 'c', '.', '-', '[', ']'];

  type Atom =
    | { readonly kind: 'raw'; readonly text: string }
    | { readonly kind: 'group'; readonly alternatives: readonly (readonly string[])[] };

  const render = (atom: Atom): string =>
    atom.kind === 'raw'
      ? atom.text
      : `(${atom.alternatives.map((unit) => unit.join('')).join('|')})`;

  const quantifiable: fc.Arbitrary<string> = fc.constantFrom(...LITERALS, ...CLASSES, '.');

  /** A group whose units carry no quantifier, so it can itself be quantified. */
  const group: fc.Arbitrary<Atom> = fc
    .array(
      fc.array(fc.oneof(quantifiable, fc.constantFrom('^', '$')), { minLength: 1, maxLength: 2 }),
      { minLength: 1, maxLength: 2 },
    )
    .map((alternatives) => ({ kind: 'group', alternatives }) as Atom);

  // An anchor is only ever bare: quantifying one is "nothing to repeat" in the reference too.
  const unit: fc.Arbitrary<string> = fc.oneof(
    fc.constantFrom('^', '$'),
    fc
      .tuple(fc.oneof(quantifiable, group.map(render)), fc.constantFrom(...QUANTIFIERS))
      .map(([text, quantifier]) => `${text}${quantifier}`),
  );

  const sequence: fc.Arbitrary<string> = fc
    .array(unit, { minLength: 1, maxLength: 4 })
    .map((units) => units.join(''));

  const pattern: fc.Arbitrary<string> = fc
    .array(sequence, { minLength: 1, maxLength: 2 })
    .map((alternatives) => alternatives.join('|'));

  const subject: fc.Arbitrary<string> = fc
    .array(fc.constantFrom(...SUBJECT_CHARS), { maxLength: 6 })
    .map((chars) => chars.join(''));

  it('decides every generated in-subset pattern as the anchored reference does', () => {
    fc.assert(
      fc.property(pattern, subject, (source, text) => {
        let compiled;
        try {
          compiled = compilePattern(source);
        } catch (error) {
          throw new Error(
            `refused an in-subset pattern ${JSON.stringify(source)}: ${(error as Error).message}`,
          );
        }
        expect(
          matchCompiledPattern(compiled, text),
          `${JSON.stringify(source)} on ${JSON.stringify(text)}`,
        ).toBe(new RegExp(`^(?:${source})$`).test(text));
      }),
      { numRuns: 6000 },
    );
  });
});

/**
 * and state the source budgets exactly: 32 levels of nesting and
 * 4000 tokens are legal and the next step over is not. A budget that drifts one level tight
 * silently refuses an expression the specification calls legal, and the shipped tests only
 * overshoot the cap by a wide margin.
 */
describe('the source budgets at their boundary', () => {
  const budgetFields: readonly CompiledField[] = [
    { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
    { fieldId: 'f_name', primitive: 'string', control: 'text' },
  ];

  /** A chain of `not` whose AST is exactly `levels` deep: each `not` adds one node. */
  const nested = (levels: number): string => `${'not '.repeat(levels - 1)}f_flag`;
  /** `present(f_name) and …`: four tokens for the first term, five for each later one. */
  const conjunction = (terms: number): string =>
    Array.from({ length: terms }, () => 'present(f_name)').join(' and ');

  it('accepts the 32-level depth the contract calls legal and refuses 33', () => {
    expect(compileExpr(nested(32), { fields: budgetFields }).ok).toBe(true);
    const deeper = compileExpr(nested(33), { fields: budgetFields });
    expect(deeper.ok ? 'compiled' : deeper.diagnostics[0]?.code).toBe('COST_BUDGET_EXCEEDED');
  });

  it('accepts a 3999-token source and refuses one past the 4000-token budget', () => {
    expect(compileExpr(conjunction(800), { fields: budgetFields }).ok).toBe(true);
    const over = compileExpr(conjunction(801), { fields: budgetFields });
    expect(over.ok ? 'compiled' : over.diagnostics[0]?.code).toBe('COST_BUDGET_EXCEEDED');
  });
});

/**
 * `==` and `!=` accept operands of the same domain, or `integer` with
 * `decimal`. A comparison the checker can prove can never hold is the authoring mistake the
 * compiler exists to catch; answering `false` for ever is the silent
 * alternative. `null` unifies with every domain, so `x == null` stays legal.
 */
describe('equality across domains is refused before evaluation', () => {
  it.each([
    ['f_total == decimal "1"', 'a money field against a decimal'],
    ['f_count == "1"', 'an integer field against a string literal'],
    ['f_flag == 1', 'a boolean field against an integer'],
  ])('refuses %s (%s)', (source) => {
    const result = compileExpr(source, { fields: FIELDS });
    expect(result.ok ? 'compiled' : result.diagnostics[0]?.code).toBe('TYPE_MISMATCH');
  });
});

/**
 * the declared record fields are read roots. `context` is not one of the
 * reserved words of, the metaschema identifier pattern admits it and
 * `checkSchema()` accepts a schema that declares it, so a record may legally hold a field
 * with that name — and the compiler and the reader have to agree on how it is read.
 */
describe('a declared field named `context`', () => {
  const declarations: ExpressionDeclarations = {
    fields: [{ fieldId: 'context', primitive: 'string', control: 'text' }],
  };

  it('reads the field the declaration names', () => {
    const result = compileExpr('context == "x"', declarations);
    expect(result.ok ? 'compiled' : result.diagnostics[0]?.code).toBe('compiled');
  });

  it('evaluates the field the declaration names', () => {
    const compiled = compile('context == "x"', declarations);
    const evaluated = evaluateExpr(compiled, { values: { context: 'x' } }, {});
    expect(evaluated).toMatchObject({ kind: 'outcome', outcome: 'PASS', value: true });
  });

  it('reads a member of a record field named `context`', () => {
    // The field is a record, so the read descends into it: the checker resolves the member
    // and the reader has to fetch the same thing.
    const record: ExpressionDeclarations = {
      fields: [
        {
          fieldId: 'context',
          primitive: 'record',
          fields: [{ fieldId: 'region', primitive: 'string', control: 'text' }],
        },
      ],
    };
    const compiled = compile('context.region == "METRO"', record);
    const evaluated = evaluateExpr(compiled, { values: { context: { region: 'METRO' } } }, {});
    expect(evaluated).toMatchObject({ kind: 'outcome', outcome: 'PASS', value: true });
  });

  it('still reads a declared context root through the same prefix', () => {
    // The roots own the prefix where they claim the path, so a record may hold both.
    const both: ExpressionDeclarations = {
      fields: [{ fieldId: 'context', primitive: 'string', control: 'text' }],
      context: { roots: [{ path: 'context.subject.region', primitive: 'string' }] },
    };
    const compiled = compile('context.subject.region == "METRO"', both);
    const evaluated = evaluateExpr(
      compiled,
      { values: {}, context: { 'subject.region': 'METRO' } },
      {},
    );
    expect(evaluated).toMatchObject({ kind: 'outcome', outcome: 'PASS', value: true });
  });
});

/**
 * / bound nesting at 32 levels, and the AST-depth check runs on
 * the finished tree — so it cannot see parentheses, which build no AST node at all, and it
 * runs only after the descent has already happened. A source inside the 4000-token budget can
 * therefore nest far past what the host stack can parse, and the `RangeError` escapes the
 * `CompileExprResult` this API promises its caller.
 */
describe('a source nested past what the parser can descend', () => {
  it('reports a cost budget instead of overflowing the host stack', () => {
    // 1990 `(`, one path and 1990 `)`: 3981 tokens, inside the source budget, and the AST is
    // a single path node, so no other published budget is exceeded either.
    const levels = 1990;
    const source = `${'('.repeat(levels)}f_flag${')'.repeat(levels)}`;
    expect(levels * 2 + 1).toBeLessThanOrEqual(4000);
    const result = compileExpr(source, { fields: FIELDS });
    expect(result.ok ? 'compiled' : result.diagnostics[0]?.code).toBe('COST_BUDGET_EXCEEDED');
  });

  it('reports a cost budget for the generated nested conjunction', () => {
    // A generator that parenthesises every conjunction: four tokens per level, so 999 levels
    // (3995 tokens) is the deepest this shape reaches inside the source budget.
    let source = 'f_flag and f_flag';
    for (let level = 1; level < 999; level += 1) source = `(${source}) and f_flag`;
    const result = compileExpr(source, { fields: FIELDS });
    expect(result.ok ? 'compiled' : result.diagnostics[0]?.code).toBe('COST_BUDGET_EXCEEDED');
  });

  it('still accepts the grouping the nesting budget allows', () => {
    const source = `${'('.repeat(32)}f_flag${')'.repeat(32)}`;
    expect(compileExpr(source, { fields: FIELDS }).ok).toBe(true);
  });
});

/**
 * a rule result's `reads[]` is every path the expression read. The reader
 * resolves a `context.` prefix against the declared roots first and a declared record field
 * otherwise (`context` is not reserved by, so a record may hold that name),
 * and the derived read set has to resolve the same way or the report omits a read the
 * expression performed — while `access` still lists it, because the reader marked it.
 */
describe('a rule reading a record field named `context`', () => {
  const schema: CompiledSchema = {
    schemaId: 'schema.context_field',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'context',
        primitive: 'record',
        fields: [{ fieldId: 'region', primitive: 'string', control: 'text' }],
      },
    ],
    rules: [
      {
        ruleId: 'r_region',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.region',
        expr: {
          kind: 'compare',
          op: '==',
          args: [
            { kind: 'path', path: 'context.region' },
            { kind: 'literal', domain: 'string', value: 'METRO' },
          ],
        },
      },
    ],
  };

  it('reports the read alongside the access the reader recorded', () => {
    const report = evaluate(schema, { values: { context: { region: 'METRO' } } }, {});
    expect(report.rules[0]?.status).toBe('PASS');
    expect(report.rules[0]?.fields).toEqual([{ fieldId: 'context' }, { fieldId: 'region' }]);
    expect(report.access).toEqual([
      { fieldId: 'context', access: 'read_only' },
      { fieldId: 'region', access: 'read_only' },
    ]);
  });
});
