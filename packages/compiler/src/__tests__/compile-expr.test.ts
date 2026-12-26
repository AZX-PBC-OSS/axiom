import { describe, expect, expectTypeOf, it } from 'vitest';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { ExpressionDeclarations, WireValue } from '@azx-pbc/axiom-runtime';
import { checkSchema, compile, compileExpr } from '@azx-pbc/axiom-compiler';
import type {
  CompileExprOptions,
  CompileExprResult,
  CompileOptions,
  CompileOverlayOptions,
  CaptureOptions,
  CaptureTarget,
  DeclaredEnvironmentInput,
  ExprDiagnosticCode,
  ExpressionDeclarationsInput,
  PublishVerificationOptions,
  ScenarioSuiteOptions,
} from '@azx-pbc/axiom-compiler';

const declarations: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_name', primitive: 'string', control: 'text' },
    { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
    { fieldId: 'f_trigger', primitive: 'boolean', control: 'checkbox' },
    { fieldId: 'f_today', primitive: 'date', control: 'date' },
    { fieldId: 'f_at', primitive: 'instant', control: 'datetime' },
    { fieldId: 'f_total', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
    {
      fieldId: 'f_items',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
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
  context: {
    roots: [{ path: 'subject.region', primitive: 'string' }],
  },
};

function failureCodes(result: CompileExprResult): readonly ExprDiagnosticCode[] {
  return result.ok ? [] : result.diagnostics.map((diagnostic) => diagnostic.code);
}

function failure(source: string): CompileExprResult & { ok: false } {
  const result = compileExpr(source, declarations);
  if (result.ok) throw new Error(`expected \`${source}\` to be refused`);
  return result;
}

function expression(source: string) {
  const result = compileExpr(source, declarations);
  if (!result.ok) {
    throw new Error(
      `expected \`${source}\` to compile, got ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`)
        .join(' | ')}`,
    );
  }
  return result.expression;
}

describe('parsing Expr v1', () => {
  it('flattens a left-associative chain of n-ary operators into one node', () => {
    // makes these left-associative, and the closed AST carries them as one
    // n-ary node, so a 300-term conjunction is still two levels deep.
    const conjunction = expression('f_flag and f_trigger and present(f_name)');
    expect(conjunction.expr).toEqual({
      kind: 'and',
      args: [
        { kind: 'path', path: 'f_flag' },
        { kind: 'path', path: 'f_trigger' },
        { kind: 'call', op: 'present', args: [{ kind: 'path', path: 'f_name' }] },
      ],
    });
    const longChain = Array.from({ length: 300 }, () => 'present(f_name)').join(' and ');
    expect(expression(longChain).expr.kind).toBe('and');
  });

  it('binds unary not tighter than comparison, as requires', () => {
    const negated = expression('not f_flag == f_trigger');
    expect(negated.expr).toEqual({
      kind: 'compare',
      op: '==',
      args: [
        { kind: 'not', args: [{ kind: 'path', path: 'f_flag' }] },
        { kind: 'path', path: 'f_trigger' },
      ],
    });
  });

  it('declares each literal domain instead of inferring it from the spelling', () => {
    const text = expression('"1.5"');
    const decimal = expression('decimal "1.5"');
    expect(text.expr).toEqual({ kind: 'literal', domain: 'string', value: '1.5' });
    expect(decimal.expr).toEqual({ kind: 'literal', domain: 'decimal', value: '1.5' });
  });

  it('normalises an untyped decimal literal to canonical text', () => {
    expect(expression('1.50').expr).toEqual({
      kind: 'literal',
      domain: 'decimal',
      value: '1.5',
    });
    expect(expression('1.00').expr).toEqual({ kind: 'literal', domain: 'decimal', value: '1' });
  });

  it('keeps the sigil of an implicit binder on a compiled path', () => {
    const compiled = expression('sum(x in f_items: $it.f_line_total)');
    const comprehension = compiled.expr.kind === 'call' ? compiled.expr.args[0] : undefined;
    expect(comprehension).toMatchObject({
      kind: 'comprehension',
      valueExpr: { kind: 'path', path: '$it.f_line_total' },
    });
  });

  it('reads a money literal in the declared member order', () => {
    expect(expression('money { "minor": "1050", "currency": "AUD", "scale": 2 }').expr).toEqual({
      kind: 'literal',
      domain: 'money',
      value: { minor: '1050', currency: 'AUD', scale: 2 },
    });
  });

  it('refuses a comment and names where the note survives', () => {
    // An expression is stored as an AST and carries no comment, so a note in the source would
    // be lost at the first rewrite. The refusal names the places a note does survive.
    const diagnostic = failure('f_count # trailing\n + 1 /* and more */').diagnostics[0];
    expect(diagnostic?.code).toBe('EXPR_PARSE_ERROR');
    expect(diagnostic?.detail).toContain('not part of an expression');
    expect(diagnostic?.detail).toContain('descriptionKey');
  });

  it.each([
    ['-0', /canonical numeric literal/],
    ['01', /leading zero/],
    ['1e3', /exponent/],
    ['1.', /digit after the point/],
    ['"unterminated', /unterminated/],
    ['"\\q"', /not a supported escape/],
    ['"\\u{D800}"', /Unicode scalar value/],
    ['decimal "1.50"', /canonical decimal/],
    ['date "2026-02-30"', /civil date/],
    ['instant "2026-01-01T00:00:00Z"', /instant/],
    ['money { "minor": "1", "currency": "aud", "scale": 2 }', /currency/],
    ['f_count >', /expected an expression/],
    ['x in ys in zs', /`in` does not chain/],
  ])('refuses %s as a syntax error', (source, pattern) => {
    const result = failure(source);
    expect(result.diagnostics[0]?.code).toBe('EXPR_PARSE_ERROR');
    expect(result.diagnostics[0]?.detail).toMatch(pattern);
  });

  it('names the intended operator for a spelling Expr v1 does not have', () => {
    expect(failure('f_flag & f_trigger').diagnostics[0]?.suggestions).toEqual(['concat']);
    expect(failure('f_count \\ 2').diagnostics[0]?.suggestions).toEqual(['//']);
  });

  it('reads the strict, power and ternary spellings as the operators they mean', () => {
    // None of these coerces: `===` is `==`, `^` is `pow`, and `? :` is the conditional, so the
    // tree holds the canonical form the printer emits rather than the author's spelling.
    expect(expression('f_count === 1').expr).toEqual({
      kind: 'compare',
      op: '==',
      args: [
        { kind: 'path', path: 'f_count' },
        { kind: 'literal', domain: 'integer', value: 1 },
      ],
    });
    expect(expression('f_count ^ 2').expr).toMatchObject({ kind: 'call', op: 'pow' });
    expect(expression('f_count / 2').expr).toMatchObject({ kind: 'call', op: '/' });
    expect(expression('f_flag ? 1 : 2').expr).toEqual({
      kind: 'if',
      args: [
        { kind: 'path', path: 'f_flag' },
        { kind: 'literal', domain: 'integer', value: 1 },
        { kind: 'literal', domain: 'integer', value: 2 },
      ],
    });
  });

  it('rejects indexing and names the supported alternative', () => {
    const result = failure('f_items[0]');
    expect(result.diagnostics[0]?.detail).toMatch(/indexing is not part of Expr v1/);
    expect(result.diagnostics[0]?.suggestions).toContain('$it');
  });

  it('rejects a comprehension that is not an aggregate argument', () => {
    expect(failure('x in f_items: x.f_code').diagnostics[0]?.code).toBe('EXPR_PARSE_ERROR');
  });

  it('rejects a binder that shadows an enclosing binder', () => {
    const result = failure('sum(x in f_items: sum(x in f_items: 1))');
    expect(result.diagnostics[0]?.detail).toMatch(/shadows an enclosing binder/);
  });
});

describe('static typing', () => {
  it('rejects a type mismatch and names the operand type', () => {
    expect(failure('not "text"').diagnostics[0]).toMatchObject({
      code: 'TYPE_MISMATCH',
    });
    expect(failure('1 + "text"').diagnostics[0]?.detail).toMatch(/numeric/);
    expect(failure('if(1, 2, 3)').diagnostics[0]?.detail).toMatch(/boolean condition/);
    expect(failure('f_count > f_name').diagnostics[0]?.code).toBe('TYPE_MISMATCH');
    expect(failure('f_name in f_flag').diagnostics[0]?.detail).toMatch(/requires a list/);
    expect(failure('present(1)').diagnostics[0]?.detail).toMatch(/requires a path/);
  });

  it('refuses min and max over elements with no order', () => {
    expect(failure('min([f_flag, f_trigger])').diagnostics[0]?.code).toBe('TYPE_MISMATCH');
    expect(failure('max([f_address])').diagnostics[0]?.code).toBe('TYPE_MISMATCH');
    // An open list has no declared element type, so it is not refused at publish time.
    expect(compileExpr('min(x in f_items: x.f_line_total)', declarations).ok).toBe(true);
  });

  it('admits +, - and scaling by a unit-less number, and refuses the other money forms', () => {
    expect(expression('f_total + f_total').expr.kind).toBe('call');
    expect(expression('f_total - f_total').expr.kind).toBe('call');
    expect(expression('f_total * 2').expr).toMatchObject({ kind: 'call', op: '*' });
    expect(expression('2 * f_total').expr).toMatchObject({ kind: 'call', op: '*' });
    // Two money values would name a squared currency, and a negation is not a money form an
    // author can write; each refusal states the arithmetic the language does define.
    expect(failure('f_total * f_total').diagnostics[0]?.code).toBe('TYPE_MISMATCH');
    expect(failure('f_total * f_total').diagnostics[0]?.detail).toContain(
      'cannot name the unit of money × money',
    );
    expect(failure('-f_total').diagnostics[0]?.code).toBe('MONEY_ARITHMETIC');
    expect(failure('-f_total').diagnostics[0]?.detail).toContain('add or subtract money');
  });

  it('refuses equality across domains at compile time', () => {
    expect(failure('f_count == "1"').diagnostics[0]?.code).toBe('TYPE_MISMATCH');
    expect(failure('f_flag == 1').diagnostics[0]?.code).toBe('TYPE_MISMATCH');
    expect(failure('f_total == decimal "1"').diagnostics[0]?.code).toBe('TYPE_MISMATCH');
    expect(failure('f_today == f_at').diagnostics[0]?.code).toBe('TYPE_MISMATCH');
    expect(failure('f_total == f_today').diagnostics[0]?.code).toBe('TYPE_MISMATCH');
    // `integer` and `decimal` are the one cross-domain pair, and `null` is the empty value
    // of every domain, so both still compare.
    expect(expression('f_count == f_amount').expr.kind).toBe('compare');
    expect(expression('f_count == null').expr.kind).toBe('compare');
  });

  it('unifies the two branches of a lazy conditional', () => {
    expect(failure('if(f_flag, 1, "text")').diagnostics[0]?.code).toBe('TYPE_MISMATCH');
    expect(expression('if(f_flag, 1, decimal "2.5")').expr.kind).toBe('if');
  });

  it('rejects a wrong arity as a static error', () => {
    expect(failure('round(1)').diagnostics[0]?.detail).toMatch(/takes 2 arguments, found 1/);
    expect(failure('pow(1)').diagnostics[0]?.detail).toMatch(/takes 2 arguments, found 1/);
    // The singular, plural and open-ended spellings are each reachable.
    expect(failure('len(1, 2)').diagnostics[0]?.detail).toMatch(/1 argument\b/);
    expect(failure('starts_with(f_name)').diagnostics[0]?.detail).toMatch(/2 arguments/);
    expect(failure('sum()').diagnostics[0]?.detail).toMatch(/takes 1 argument/);
    expect(failure('f_name()').diagnostics[0]?.code).toBe('UNKNOWN_IDENTIFIER');
  });

  it('refuses a rounding mode as an argument and names the function that states it', () => {
    const diagnostic = failure('round(f_amount, 2, "half_even")').diagnostics[0];
    expect(diagnostic?.code).toBe('TYPE_MISMATCH');
    expect(diagnostic?.detail).toContain('the rounding is the function name');
    expect(diagnostic?.detail).toContain('round_even(x, 2)');
    expect(expression('round_even(f_amount, 2)').expr.kind).toBe('call');
  });

  it('refuses a date operand to minutes_between', () => {
    expect(
      failure('minutes_between(f_today, instant "2026-01-01T00:00:00.000Z")').diagnostics[0]
        ?.detail,
    ).toMatch(/instant/);
  });

  it('resolves an is_unique key against the element it belongs to', () => {
    const misspelt = failure('is_unique(f_items, f_codee)');
    expect(misspelt.diagnostics[0]?.code).toBe('UNKNOWN_IDENTIFIER');
    expect(misspelt.diagnostics[0]?.suggestions).toContain('f_code');
    expect(failure('is_unique(f_items, f_name)').diagnostics[0]?.code).toBe('UNKNOWN_IDENTIFIER');
    expect(expression('is_unique(f_items, f_code)').expr.kind).toBe('call');
  });

  it('points a misspelt path segment at the token, not at offset zero', () => {
    // A path error is the most common authoring mistake; offset 0 puts the caret on the
    // start of the whole expression, which tells an editor or a CLI nothing.
    const source = 'f_count + f_adress.f_street';
    const diagnostic = failure(source).diagnostics[0];
    expect(diagnostic?.code).toBe('UNKNOWN_IDENTIFIER');
    expect(diagnostic?.offset).toBe(source.indexOf('f_adress'));
    expect(source.slice(diagnostic?.offset, (diagnostic?.offset ?? 0) + 8)).toBe('f_adress');
  });

  it('points a misspelt member at the path token', () => {
    const source = 'f_count + f_address.f_stret';
    const diagnostic = failure(source).diagnostics[0];
    expect(diagnostic?.code).toBe('UNKNOWN_IDENTIFIER');
    expect(diagnostic?.offset).toBe(source.indexOf('f_address'));
    expect(diagnostic?.suggestions).toContain('f_street');
  });

  it('reads a digest target list as identities rather than one value type', () => {
    // The covered fields have different domains, so a value-typed list would be a type
    // error while the identity list the binding formula takes is exactly this.
    expect(expression('digest([f_name, f_count, f_total], 2)').expr.kind).toBe('call');
    expect(failure('digest([1], 2)').diagnostics[0]?.detail).toMatch(/list literal/);
    expect(failure('digest(f_name, 2)').diagnostics[0]?.detail).toMatch(/list literal/);
    expect(failure('digest([f_missing], 2)').diagnostics[0]?.code).toBe('UNKNOWN_IDENTIFIER');
    expect(failure('digest([], 2)').diagnostics[0]?.detail).toMatch(/at least one covered/);
    expect(failure('digest([context.subject.region], 2)').diagnostics[0]?.detail).toMatch(
      /context root/,
    );
    expect(failure('digest([f_name], decimal "2")').diagnostics[0]?.code).toBe('TYPE_MISMATCH');
    // A neighbour binder reads another row's value, but a covered target's identity is the
    // row its scope addresses — binding one row's value under another row's key is refused.
    expect(
      failure('all(x in f_items: digest([$prev.f_line_total], 1) == "aa")').diagnostics[0]?.code,
    ).toBe('TYPE_MISMATCH');
    expect(
      failure('all(x in f_items: digest([$next.f_line_total], 1) == "aa")').diagnostics[0]?.code,
    ).toBe('TYPE_MISMATCH');
  });

  it('resolves a nested record member and a declared context root', () => {
    expect(expression('f_address.f_street').expr).toEqual({
      kind: 'path',
      path: 'f_address.f_street',
    });
    expect(expression('context.subject.region == "METRO"').expr.kind).toBe('compare');
  });

  it('suggests the nested path a bare member name belongs to', () => {
    // A nested member is never read by its leaf alone: the suggestion is the path that
    // reaches it, scored by the leaf the author misspelt.
    const nested = failure('f_stret');
    expect(nested.diagnostics[0]?.code).toBe('UNKNOWN_IDENTIFIER');
    expect(nested.diagnostics[0]?.suggestions).toContain('f_address.f_street');
  });

  it('suggests a member two records deep by its whole path', () => {
    // A record may hold a record, and the walk that finds the deep member runs once per
    // declarations object: the suggestion is still the read that reaches the member.
    const recordsOnly: ExpressionDeclarations = {
      fields: [
        {
          fieldId: 'f_party',
          primitive: 'record',
          fields: [
            {
              fieldId: 'f_address',
              primitive: 'record',
              fields: [{ fieldId: 'f_postcode', primitive: 'string', control: 'text' }],
            },
          ],
        },
      ],
    };
    const result = compileExpr('f_postcod', recordsOnly);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('UNKNOWN_IDENTIFIER');
    expect(result.diagnostics[0]?.suggestions).toContain('f_party.f_address.f_postcode');
  });

  it('keeps row suggestions local when a nested comprehension rebinds `$it`', () => {
    const result = compile(
      JSON.stringify({
        schemaId: 'nested_row_suggestions',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_outer',
            primitive: 'array',
            rowKey: { mode: 'assigned' },
            fields: [
              { fieldId: 'f_outer_value', primitive: 'integer', control: 'integer' },
              {
                fieldId: 'f_children',
                primitive: 'array',
                rowKey: { mode: 'assigned' },
                fields: [{ fieldId: 'f_value', primitive: 'integer', control: 'integer' }],
              },
            ],
          },
        ],
        messages: { m_outer: { en: 'Outer' }, m_inner: { en: 'Inner' } },
        rules: [
          {
            ruleId: 'r_outer',
            kind: 'validate',
            scope: 'item',
            fieldId: 'f_outer',
            severity: 'warn',
            evaluateOn: 'client',
            messageKey: 'm_outer',
            expr: 'f_outer_vale > 0',
          },
          {
            ruleId: 'r_inner',
            kind: 'validate',
            scope: 'record',
            severity: 'warn',
            evaluateOn: 'client',
            messageKey: 'm_inner',
            expr: 'sum(x in f_outer: sum(y in $it.f_children: f_vale)) > 0',
          },
        ],
      }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    const outer = result.diagnostics.find(({ path }) => path === '$.rules[0].expr');
    const inner = result.diagnostics.find(({ path }) => path === '$.rules[1].expr');
    expect(outer?.suggestions).toContain('$it.f_outer_value');
    expect(inner?.suggestions).toContain('$it.f_value');
    expect(inner?.suggestions).not.toContain('$it.f_outer_value');
  });

  it('suggests the closest declared name for a misspelled identifier', () => {
    const field = failure('f_adress.f_street');
    expect(field.diagnostics[0]?.code).toBe('UNKNOWN_IDENTIFIER');
    expect(field.diagnostics[0]?.suggestions).toContain('f_address');

    const builtin = failure('presnt(f_name)');
    expect(builtin.diagnostics[0]?.code).toBe('UNKNOWN_IDENTIFIER');
    expect(builtin.diagnostics[0]?.suggestions).toContain('present');

    const member = failure('f_address.f_stret');
    expect(member.diagnostics[0]?.suggestions).toContain('f_street');

    const root = failure('context.subject.regoin == "X"');
    expect(root.diagnostics[0]?.suggestions).toContain('subject.region');
  });

  it('refuses a sentinel name as an identifier', () => {
    // `UNKNOWN` and `DEFERRED` are runtime sentinels, not source-level values.
    for (const name of ['UNKNOWN', 'DEFERRED']) {
      expect(failure(`present(${name})`).diagnostics[0]?.code).toBe('UNKNOWN_IDENTIFIER');
    }
  });

  it('refuses `in` written as a call', () => {
    const result = failure('in(f_count, [1])');
    expect(result.diagnostics[0]?.code).toBe('UNKNOWN_IDENTIFIER');
    expect(result.diagnostics[0]?.detail).toMatch(/infix/);
  });

  it('refuses a name that is not in the closed operator set', () => {
    expect(failure('sum1(f_count)').diagnostics[0]?.suggestions).toContain('sum');
  });
});

describe('patterns', () => {
  it('refuses an unsupported construct in a literal pattern at compile time', () => {
    for (const pattern of ['(a+)+', '(?=x)', '\\1', 'a{2,}', '(?:a)']) {
      const result = failure(`ascii_match(f_name, ${JSON.stringify(pattern)})`);
      expect(result.diagnostics[0]?.code, pattern).toBe('PATTERN_UNSUPPORTED');
      expect(result.diagnostics[0]?.detail, pattern).toContain('rewrite the pattern');
    }
  });

  it('accepts the bounded subset', () => {
    expect(expression('ascii_match(f_name, "^[A-Z]+-[0-9]{2,3}$")').expr.kind).toBe('call');
  });

  it('leaves a computed pattern to the runtime', () => {
    // A pattern held in a field cannot be proved at compile time; the runtime validates it
    // before matching, so the compile step must not guess one way or the other.
    expect(expression('ascii_match(f_name, f_name)').expr.kind).toBe('call');
  });
});

describe('a guard compiled without a form', () => {
  const contextOnly: ExpressionDeclarations = {
    context: {
      roots: [
        { path: 'count', primitive: 'integer' },
        { path: 'region', primitive: 'string' },
      ],
    },
  };

  it('refuses a record field when no record is declared', () => {
    const result = compileExpr('f_count > 1', contextOnly);
    if (result.ok) throw new Error('a record read must not compile without a declared record');
    expect(result.diagnostics[0]?.code).toBe('UNKNOWN_IDENTIFIER');
    expect(result.diagnostics[0]?.detail).toMatch(/may read only context roots/);
  });

  it('suggests the context root a record-looking path probably meant', () => {
    const result = compileExpr('cont > 1', {
      context: { roots: [{ path: 'count', primitive: 'integer' }] },
    });
    if (result.ok) throw new Error('the guard must not compile');
    expect(result.diagnostics[0]?.suggestions).toContain('context.count');
  });

  it('compiles context roots and literals', () => {
    for (const source of [
      'context.count > 1',
      'context.region == "METRO"',
      'len(context.region) > 0',
    ]) {
      expect(compileExpr(source, contextOnly).ok, source).toBe(true);
    }
  });
});

describe('the emitted artifact', () => {
  /** A schema document carrying one compiled expression in a rule slot. */
  function documentWith(expr: unknown): string {
    return JSON.stringify({
      schemaId: 's_expr',
      schemaVersion: 1,
      exprVersion: 1,
      fields: declarations.fields,
      context: declarations.context,
      messages: { 'validate.guard': { en: 'The guard did not pass.' } },
      rules: [
        {
          ruleId: 'r_guard',
          kind: 'validate',
          scope: 'record',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'validate.guard',
          expr,
        },
      ],
    });
  }

  it('is the closed AST a schema document accepts', () => {
    const compiled = expression(
      'f_total == money { "minor": "100", "currency": "AUD", "scale": 2 } and f_today < date "2026-12-31" and round(f_amount, 2) > decimal "1.5" and f_at < instant "2026-01-01T00:00:00.000Z"',
    );
    const check = checkSchema(documentWith(compiled.expr));
    expect(check.ok ? check : check.diagnostics).toEqual({
      ok: true,
      schemaId: 's_expr',
      schemaVersion: 1,
    });
  });

  it('represents a comprehension in the shape the contract declares', () => {
    const compiled = expression('sum(x in f_items: x.f_line_total if x.f_code == "A") > 0');
    const check = checkSchema(documentWith(compiled.expr));
    expect(check.ok).toBe(true);
  });
});

describe('cost budgets', () => {
  it('refuses a source over the token budget', () => {
    const source = Array.from({ length: 4001 }, () => 'present(f_name)').join(' and ');
    const result = compileExpr(source, declarations);
    expect(failureCodes(result)).toEqual(['COST_BUDGET_EXCEEDED']);
    expect(result.ok ? '' : result.diagnostics[0]?.detail).toContain(
      'split it into named intermediate rules',
    );
  });

  it('refuses an expression nested past the depth budget', () => {
    const source = `${'not '.repeat(40)}f_flag`;
    const result = compileExpr(source, declarations);
    expect(failureCodes(result)).toEqual(['COST_BUDGET_EXCEEDED']);
    expect(result.ok ? '' : result.diagnostics[0]?.detail).toContain(
      'split it into named intermediate rules',
    );
  });
});

describe('expectedType: boolean', () => {
  it('accepts boolean and null outcomes when expectedType is boolean', () => {
    const options: CompileExprOptions = { allowRegex: undefined, expectedType: 'boolean' };
    for (const source of [
      'true',
      'false',
      'f_count > 0',
      'null',
      'if(f_flag, true, null)',
      'present(f_name)',
    ]) {
      const result = compileExpr(source, declarations, options);
      expect(result.ok, source).toBe(true);
    }
  });

  it('refuses non-boolean outcomes with structured TYPE_MISMATCH matching schema condition slots', () => {
    for (const [source, expectedTypeName] of [
      ['42', 'integer'],
      ['f_name', 'string'],
      ['f_count + 1', 'integer'],
      ['[true, false]', 'list'],
    ] as const) {
      const result = compileExpr(source, declarations, { expectedType: 'boolean' });
      expect(result.ok, source).toBe(false);
      if (result.ok) continue;
      expect(result.diagnostics[0]).toMatchObject({
        code: 'TYPE_MISMATCH',
        expected: 'boolean',
      });
      expect(result.diagnostics[0]?.detail).toContain('must produce a boolean outcome');
      expect(result.diagnostics[0]?.detail).toContain(expectedTypeName);
    }
  });

  it('keeps non-boolean expressions accepted when expectedType is omitted or undefined', () => {
    expect(compileExpr('f_count + 1', declarations).ok).toBe(true);
    expect(compileExpr('f_count + 1', declarations, { expectedType: undefined }).ok).toBe(true);
  });
});

describe('exactOptionalPropertyTypes input normalization', () => {
  it('accepts explicit undefined optionals in ExpressionDeclarationsInput and emits canonical JSON-safe declarations', () => {
    const input: ExpressionDeclarationsInput = {
      schemaVersion: undefined,
      fields: [
        {
          fieldId: 'f_count',
          primitive: 'integer',
          control: undefined,
          currency: undefined,
          scale: undefined,
          units: undefined,
          unit: undefined,
          labelKey: undefined,
          descriptionKey: undefined,
          placeholderKey: undefined,
          options: undefined,
          optionSource: undefined,
          items: undefined,
          fields: undefined,
          rowKey: undefined,
          minItems: undefined,
          maxItems: undefined,
          maxScale: undefined,
          maxScaleMessageKey: undefined,
          rowsFrom: undefined,
          rowsFromSource: undefined,
          accept: undefined,
          minBytes: undefined,
          maxBytes: undefined,
          minimum: 0,
          maximum: undefined,
          step: undefined,
          annotations: { group: 'core' },
          onHide: undefined,
          covers: undefined,
        },
        {
          fieldId: 'f_tags',
          primitive: 'array',
          control: 'tags',
          items: {
            primitive: 'string',
            currency: undefined,
            scale: undefined,
            units: undefined,
            unit: undefined,
          },
          rowKey: { mode: 'assigned', fieldId: undefined },
        },
      ],
      context: {
        roots: [
          {
            path: 'region',
            primitive: 'string',
            nullability: undefined,
            currency: undefined,
            scale: undefined,
            units: undefined,
            unit: undefined,
            items: undefined,
          },
        ],
      },
      datasets: [
        {
          tableId: 't_rates',
          kind: 'lookup',
          binding: 'behavior',
          hitPolicy: 'UNIQUE',
          columns: [
            {
              columnId: 'k',
              primitive: 'string',
              role: 'key',
              units: undefined,
              scale: undefined,
            },
            {
              columnId: 'v',
              primitive: 'integer',
              role: 'output',
              units: undefined,
              scale: undefined,
            },
          ],
        },
      ],
    };

    const result = compileExpr('f_count >= 0 and context.region == "AU"', input, {
      expectedType: 'boolean',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // Normalized declarations carry no explicit `undefined` keys, so canonicalization succeeds.
    const canonical = canonicalizeRestricted(result.expression);
    expect(canonical).toContain('"fieldId":"f_count"');
    expect(Object.hasOwn(result.expression.declarations, 'schemaVersion')).toBe(false);
    const firstField = result.expression.declarations.fields?.[0];
    expect(firstField).toBeDefined();
    if (firstField !== undefined) {
      expect(Object.hasOwn(firstField, 'control')).toBe(false);
      expect(Object.hasOwn(firstField, 'maximum')).toBe(false);
      expect(firstField.annotations).toEqual({ group: 'core' });
    }
    const secondField = result.expression.declarations.fields?.[1];
    expect(secondField?.items).toBeDefined();
    if (secondField?.items !== undefined) {
      expect(Object.hasOwn(secondField.items, 'currency')).toBe(false);
    }
    const firstColumn = result.expression.declarations.datasets?.[0]?.columns?.[0];
    expect(firstColumn).toBeDefined();
    if (firstColumn !== undefined) {
      expect(Object.hasOwn(firstColumn, 'scale')).toBe(false);
    }
  });

  it('preserves strict WireValue values on annotations index signatures without admitting undefined', () => {
    type FieldInput = NonNullable<ExpressionDeclarationsInput['fields']>[number];
    expectTypeOf<FieldInput['annotations']>().toEqualTypeOf<
      Readonly<Record<string, WireValue>> | undefined
    >();
    const validField: FieldInput = {
      fieldId: 'f_a',
      primitive: 'string',
      annotations: { tag: 'ok' },
    };
    expect(validField.annotations).toEqual({ tag: 'ok' });
  });

  it('admits explicit undefined optional members on pure compiler options interfaces', () => {
    const compileOpts: CompileOptions = {
      target: undefined,
      producerVersion: undefined,
      datasets: undefined,
      allowRegex: undefined,
      capabilities: {
        primitives: undefined,
        controls: undefined,
        allowOptionSources: undefined,
        allowDatasets: undefined,
      },
    };
    const overlayOpts: CompileOverlayOptions = compileOpts;
    const envInput: DeclaredEnvironmentInput = {
      tier: undefined,
      recordDate: undefined,
      capabilities: undefined,
    };
    const suiteOpts: ScenarioSuiteOptions = {
      datasets: undefined,
      environment: envInput,
      behaviour: undefined,
    };
    const verifyOpts: PublishVerificationOptions = {
      suites: undefined,
      datasets: undefined,
      environment: envInput,
      declarations: undefined,
    };
    const target: CaptureTarget = { kind: 'rule', ruleId: 'r_one', rowKey: undefined };
    const captureOpts: CaptureOptions = {
      scenarioId: 'sc_one',
      description: undefined,
      targets: [target],
    };

    const compiled = compile(
      JSON.stringify({
        schemaId: 'opts_sweep',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_a', primitive: 'string', control: 'text' }],
        messages: {},
        rules: [],
      }),
      overlayOpts,
    );
    expect(compiled.ok).toBe(true);
    expect(suiteOpts.environment).toBe(envInput);
    expect(verifyOpts.environment).toBe(envInput);
    expect(captureOpts.targets).toHaveLength(1);
  });
});

describe('context root prefix handling and undeclaredContextDetail hints', () => {
  it.each(['tenant', 'context.tenant'] as const)(
    'compiles context.tenant and hints on repeated or omitted context. prefix when root is authored as %j',
    (authoredPath) => {
      const decls: ExpressionDeclarations = {
        fields: [{ fieldId: 'f_name', primitive: 'string' }],
        context: {
          roots: [
            { path: authoredPath, primitive: 'string' },
            { path: `${authoredPath}.region`, primitive: 'string' },
          ],
        },
      };

      expect(compileExpr('context.tenant == "acme"', decls).ok).toBe(true);
      expect(compileExpr('context.tenant.region == "US"', decls).ok).toBe(true);

      // Repeated `context.` prefix: `context.context.tenant`
      const doubled = compileExpr('context.context.tenant == "acme"', decls);
      expect(doubled.ok).toBe(false);
      if (!doubled.ok) {
        expect(doubled.diagnostics[0]?.code).toBe('UNKNOWN_IDENTIFIER');
        expect(doubled.diagnostics[0]?.detail).toContain('`context.tenant`');
        expect(doubled.diagnostics[0]?.detail).toContain('single `context.` prefix');
        expect(doubled.diagnostics[0]?.suggestions).toEqual(['context.tenant']);
      }

      // Unprefixed declared context root: `tenant` and `tenant.region`
      const unprefixed = compileExpr('tenant == "acme"', decls);
      expect(unprefixed.ok).toBe(false);
      if (!unprefixed.ok) {
        expect(unprefixed.diagnostics[0]?.code).toBe('UNKNOWN_IDENTIFIER');
        expect(unprefixed.diagnostics[0]?.detail).toContain('`context.tenant`');
        expect(unprefixed.diagnostics[0]?.suggestions).toEqual(['context.tenant']);
      }

      const unprefixedNested = compileExpr('tenant.region == "US"', decls);
      expect(unprefixedNested.ok).toBe(false);
      if (!unprefixedNested.ok) {
        expect(unprefixedNested.diagnostics[0]?.code).toBe('UNKNOWN_IDENTIFIER');
        expect(unprefixedNested.diagnostics[0]?.detail).toContain('`context.tenant.region`');
        expect(unprefixedNested.diagnostics[0]?.suggestions).toEqual(['context.tenant.region']);
      }
    },
  );
});
