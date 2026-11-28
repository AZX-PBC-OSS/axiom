import { describe, expect, it } from 'vitest';
import type { ExpressionDeclarations } from '@azx-pbc/axiom-runtime';
import { compileExpr, compile } from '@azx-pbc/axiom-compiler';
import type { CompileExprResult, ExprDiagnostic } from '@azx-pbc/axiom-compiler';

/**
 * The built-in families the static checker routes by operator name.
 *
 * Each probe compiles through the public `compileExpr` door, so it exercises the same
 * operator table, operand checks and result types a schema document reaches. A family that is
 * dropped from the router reports `UNKNOWN_IDENTIFIER`, and one whose guards are weakened
 * accepts an operand the language does not define the built-in over — both fail here.
 */

const declarations: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_name', primitive: 'string', control: 'text' },
    { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
    { fieldId: 'f_total', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
    {
      fieldId: 'f_totals',
      primitive: 'array',
      items: { primitive: 'money', currency: 'AUD', scale: 2 },
    },
    { fieldId: 'f_counts', primitive: 'array', items: { primitive: 'integer' } },
    { fieldId: 'f_photo', primitive: 'media_ref', control: 'media_capture' },
    {
      fieldId: 'f_address',
      primitive: 'record',
      fields: [{ fieldId: 'f_street', primitive: 'string', control: 'text' }],
    },
    {
      fieldId: 'f_items',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_line_total', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_quantity', primitive: 'integer', control: 'integer' },
      ],
    },
  ],
  context: {
    roots: [
      { path: 'subject.region', primitive: 'string' },
      // A context root may declare a record whose members the compiler does not know; a
      // computed read of one is the open-record case the member built-in has to refuse.
      { path: 'subject', primitive: 'record' },
    ],
  },
};

function accepted(source: string): CompileExprResult & { ok: true } {
  const result = compileExpr(source, declarations);
  if (!result.ok) {
    throw new Error(
      `expected \`${source}\` to compile, got ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`)
        .join(' | ')}`,
    );
  }
  return result;
}

function refusal(source: string): ExprDiagnostic {
  const result = compileExpr(source, declarations);
  if (result.ok) throw new Error(`expected \`${source}\` to be refused`);
  const [first] = result.diagnostics;
  if (first === undefined) throw new Error(`\`${source}\` was refused with no diagnostic`);
  return first;
}

describe('string built-ins', () => {
  it.each([
    ['trim(f_name)', 'trim'],
    ['lower(f_name)', 'lower'],
    ['upper(f_name)', 'upper'],
    ['is_email(f_name)', 'is_email'],
    ['is_phone(f_name)', 'is_phone'],
    ['is_url(f_name)', 'is_url'],
    ['parse_integer(f_name)', 'parse_integer'],
    ['parse_decimal(f_name)', 'parse_decimal'],
    ['starts_with(f_name, "A")', 'starts_with'],
    ['ends_with(f_name, "Z")', 'ends_with'],
    ['contains(f_name, "mid")', 'contains'],
  ])('compiles %s as the call it names', (source, op) => {
    // A built-in the closed source grammar admits but the checker's string family does not
    // route is reported as an unknown identifier, which sends an author to spell a name that
    // already exists correctly. The op assertion also catches the call being rewritten into
    // another operator with the same arity.
    expect(accepted(source).expression.expr).toMatchObject({ kind: 'call', op });
  });

  it('reads an absent-safe empty test over any operand, including a record and a list', () => {
    // `empty` decides from presence or value and takes any operand; a guard added here would
    // refuse the legal `empty(record)` form. Its operand must still be typed, so a misspelt
    // name stays an unknown identifier rather than a silent `false`.
    expect(accepted('empty(f_address)').expression.expr).toMatchObject({
      kind: 'call',
      op: 'empty',
    });
    expect(accepted('empty(f_items)').expression.expr).toMatchObject({ kind: 'call', op: 'empty' });
    expect(refusal('empty(f_missing)').code).toBe('UNKNOWN_IDENTIFIER');
  });

  it('refuses a non-string operand to each string predicate, naming the primitive it requires', () => {
    expect(refusal('trim(f_count)')).toMatchObject({
      code: 'TYPE_MISMATCH',
      detail: expect.stringContaining('a string'),
    });
    expect(refusal('is_email(f_count)').code).toBe('TYPE_MISMATCH');
    expect(refusal('parse_integer(f_amount)').code).toBe('TYPE_MISMATCH');
    expect(refusal('starts_with(f_count, f_name)').code).toBe('TYPE_MISMATCH');
    expect(refusal('contains(f_name, f_count)')).toMatchObject({
      code: 'TYPE_MISMATCH',
      detail: expect.stringContaining('got integer'),
    });
  });

  it('renders every scalar domain as text and refuses the two composite ones', () => {
    // `to_string` covers money, which is not a JSON scalar; a renderable set that forgot it
    // would refuse a legal use. A record or list has no single text form.
    for (const source of ['to_string(f_name)', 'to_string(f_count)', 'to_string(f_flag)']) {
      expect(accepted(source).expression.expr).toMatchObject({ kind: 'call', op: 'to_string' });
    }
    expect(accepted('to_string(f_total)').expression.expr).toMatchObject({
      kind: 'call',
      op: 'to_string',
    });
    expect(refusal('to_string(f_address)')).toMatchObject({
      code: 'TYPE_MISMATCH',
      detail: expect.stringContaining('got record'),
    });
    expect(refusal('to_string(f_items)').code).toBe('TYPE_MISMATCH');
  });

  it('returns integer from len over either a string or a list', () => {
    // `len` has two admitted operands; returning a non-integer would let `len(x) + 0.5`
    // through as if a count could be fractional.
    expect(accepted('len(f_name) == 1').expression.expr.kind).toBe('compare');
    expect(accepted('len(f_items) == 1').expression.expr.kind).toBe('compare');
    expect(refusal('len(f_name) == "1"').code).toBe('TYPE_MISMATCH');
  });
});

describe('numeric built-ins', () => {
  it('states a power’s scale by rounding, not by a pow argument', () => {
    // `pow` answers at the language's 34 significant digits, whatever the exponent, so a stated
    // scale is a composition with the named rounding function. The four-argument spelling is
    // gone: it is refused as a pow arity error rather than read as a scale and a mode.
    expect(accepted('pow(f_amount, decimal "0.5")').expression.expr).toMatchObject({
      kind: 'call',
      op: 'pow',
    });
    expect(accepted('round(pow(f_amount, decimal "0.5"), 6)').expression.expr.kind).toBe('call');
    expect(refusal('pow(f_amount, decimal "0.5", 6, "half_up")')).toMatchObject({
      code: 'TYPE_MISMATCH',
      detail: expect.stringContaining('takes 2 arguments, found 4'),
    });
  });

  it('names the pow form a short call left out', () => {
    expect(refusal('pow(f_amount)')).toMatchObject({
      code: 'TYPE_MISMATCH',
      detail: expect.stringContaining('write `pow(x, y)`'),
    });
  });

  it('refuses a decimal operand to the integer-only floor pair', () => {
    // `//` and `%` are the floor pair, and their operands are integers: admitting a decimal
    // silently discards the fraction the author wrote.
    expect(refusal('f_amount // 2')).toMatchObject({
      code: 'TYPE_MISMATCH',
      detail: expect.stringContaining('`//` requires integer operands, got decimal'),
    });
    expect(refusal('2 % f_amount').code).toBe('TYPE_MISMATCH');
  });

  it('converts a numeric operand to decimal and keeps the other forms numeric', () => {
    expect(accepted('to_decimal(f_count) == f_amount').expression.expr.kind).toBe('compare');
    expect(accepted('round(f_count, 2)').expression.expr.kind).toBe('call');
    expect(accepted('round(f_count / 2, 2) == f_amount').expression.expr.kind).toBe('compare');
  });
});

describe('money built-ins', () => {
  it('reads the currency and scale accessors from money and nowhere else', () => {
    // The accessors answer for a money value; reading them on a decimal would produce the
    // empty currency of a value that has none.
    expect(accepted('money_currency(f_total) == "AUD"').expression.expr.kind).toBe('compare');
    expect(accepted('money_scale(f_total) == 2').expression.expr.kind).toBe('compare');
    expect(refusal('money_currency(f_count)')).toMatchObject({
      code: 'TYPE_MISMATCH',
      detail: expect.stringContaining('a money value'),
    });
    expect(refusal('money_scale(f_count)').code).toBe('TYPE_MISMATCH');
    expect(refusal('money_minor(f_count)').code).toBe('TYPE_MISMATCH');
  });

  it('carries the literal currency and scale from money_from_minor into the comparison', () => {
    // The two literal arguments are a declaration the caller wrote, so a construction of USD
    // compared with an AUD field is a compile error rather than a runtime surprise. If the
    // domain stopped being carried, this comparison would compile and fail only on the device.
    expect(
      accepted('money_from_minor(100, "AUD", 2, "half_up") == f_total').expression.expr.kind,
    ).toBe('compare');
    expect(refusal('money_from_minor(100, "USD", 2, "half_up") == f_total')).toMatchObject({
      code: 'TYPE_MISMATCH',
      detail: expect.stringContaining('money<USD, 2>'),
    });
  });

  it('leaves the domain open when the currency argument is computed', () => {
    // A currency read from a field states no spelling at compile time, so the comparison is
    // left to the runtime. Requiring a literal currency would refuse a legal document.
    expect(
      accepted('money_from_minor(100, f_name, 2, "half_up") == f_total').expression.expr.kind,
    ).toBe('compare');
  });

  it('refuses a construction whose scale is outside the six the spelling admits', () => {
    expect(refusal('money_from_minor(100, "AUD", 7, "half_up")')).toMatchObject({
      code: 'TYPE_MISMATCH',
      detail: expect.stringContaining('scale'),
    });
  });
});

describe('the member built-in', () => {
  it('refuses a member read from an expression that is not a record', () => {
    // The postfix form lowers any call to `member`. Reading a member off a string would
    // otherwise reach the runtime as a record read of a primitive.
    expect(refusal('money_currency(f_total).x')).toMatchObject({
      code: 'TYPE_MISMATCH',
      detail: expect.stringContaining('requires a record, got string'),
    });
  });

  it('refuses a member read from a record whose members are not declared', () => {
    // A context root of primitive record declares no members, so a computed read cannot be
    // proved; refusing keeps a typo from being admitted as an unknown member that answers
    // absent at evaluation.
    expect(refusal('(context.subject ?? context.subject).x')).toMatchObject({
      code: 'TYPE_MISMATCH',
      detail: expect.stringContaining('declares none'),
    });
  });

  it('refuses a member name that is not a quoted literal in a compiled tree', () => {
    // The source grammar only lowers `expr.name`, whose name is always literal. A compiled
    // expression tree can still spell `member(x, name)` with a path; the checker refuses it
    // rather than reading a member whose name is decided at evaluation.
    const compiled = compile(
      JSON.stringify({
        schemaId: 's_member',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          { fieldId: 'f_x', primitive: 'string', control: 'text' },
          { fieldId: 'f_name', primitive: 'string', control: 'text' },
        ],
        messages: { m: { en: 'Member.' } },
        rules: [
          {
            ruleId: 'r_member',
            kind: 'validate',
            scope: 'record',
            evaluateOn: 'client',
            severity: 'block',
            messageKey: 'm',
            expr: {
              kind: 'call',
              op: 'member',
              args: [
                { kind: 'path', path: 'f_x' },
                { kind: 'path', path: 'f_name' },
              ],
            },
          },
        ],
      }),
    );
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'TYPE_MISMATCH',
        detail: expect.stringContaining('quoted member name'),
      }),
    );
  });

  it('answers a one-argument member with the arity refusal, not a missing operand', () => {
    // `member` is a two-argument form, so the arity check answers before the operand guard.
    // This is why the body's undefined-operand branch is unreachable from either door.
    const compiled = compile(
      JSON.stringify({
        schemaId: 's_member_arity',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_x', primitive: 'string', control: 'text' }],
        messages: { m: { en: 'Member.' } },
        rules: [
          {
            ruleId: 'r_member',
            kind: 'validate',
            scope: 'record',
            evaluateOn: 'client',
            severity: 'block',
            messageKey: 'm',
            expr: { kind: 'call', op: 'member', args: [{ kind: 'path', path: 'f_x' }] },
          },
        ],
      }),
    );
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    // A compiled-form document is narrowed at the boundary, which shares the operator's arity
    // table with the checker: the malformed call node is refused there, with the same count.
    expect(compiled.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'EXPR_PARSE_ERROR',
        detail: expect.stringContaining('takes 2 arguments, found 1'),
      }),
    );
  });
});

describe('arity', () => {
  it('states the range for a built-in whose arity is not fixed', () => {
    // `is_unique` admits one or two arguments, so its refusal has to state the range rather
    // than a fixed count. A range rendered as a fixed number sends the author to delete an
    // argument that was the only problem in a different spelling.
    expect(refusal('is_unique(f_items, f_code, f_name)')).toMatchObject({
      code: 'TYPE_MISMATCH',
      detail: expect.stringContaining('takes 1 to 2 arguments, found 3'),
    });
    expect(refusal('lookup(t_price, ["AUD"], f_today, 1)').detail).toContain(
      'takes 2 to 3 arguments, found 4',
    );
  });
});

describe('arithmetic, comparison and the connectives', () => {
  it('returns the numeric domain of a unary negation and refuses a non-numeric operand', () => {
    // Unary `-` is a one-operand arithmetic form with its own rule; routing it through the
    // binary widening would accept `-"text"` or report the wrong arity.
    expect(accepted('-f_amount == decimal "1"').expression.expr.kind).toBe('compare');
    expect(refusal('-"text"')).toMatchObject({
      code: 'TYPE_MISMATCH',
      detail: expect.stringContaining('numeric operand'),
    });
  });

  it('concatenates two strings with + and refuses a mixed pair as numeric', () => {
    // `+` has two meanings, and the string one is decided before the numeric widening. A
    // table that dropped it would refuse a legal concatenation and suggest a conversion.
    expect(accepted('f_name + f_name').expression.expr.kind).toBe('call');
    expect(refusal('f_name + f_count')).toMatchObject({
      code: 'TYPE_MISMATCH',
      detail: expect.stringContaining('numeric operands'),
    });
  });

  it('requires one orderable domain from between and says which operands disagreed', () => {
    // A range over booleans has no order, and a range whose bounds sit in two domains is a
    // comparison that can never hold. Both are compile errors naming the domains.
    expect(refusal('between(f_flag, false, true)').detail).toContain('orderable operands');
    expect(refusal('between(f_count, 1, "2")').detail).toContain('integer and string');
  });

  it('unifies the connectives branch by branch and keeps list literals element-typed', () => {
    // `??` takes the type both sides share, and `and`/`not` take booleans. A conditional
    // whose branches carry different element types would answer with a union no operator
    // downstream can read.
    expect(accepted('f_name ?? "x"').expression.expr.kind).toBe('coalesce');
    expect(refusal('f_name ?? 1').detail).toContain('share one type');
    expect(refusal('f_flag and f_name').detail).toContain('boolean operands');
    expect(refusal('not f_count').detail).toContain('boolean operand');
    expect(accepted('if(f_flag, [1], [2])').expression.expr.kind).toBe('if');
    expect(refusal('if(f_flag, [1], ["a"])').detail).toContain('list<integer> and list<string>');
  });

  it('requires a comprehension to iterate a list and decide a boolean', () => {
    // The binder's source is a list and its predicate a truth value; each is a separate
    // refusal so an author is sent to the source or the predicate, not to the aggregate.
    expect(refusal('sum(x in f_name: x)').detail).toContain('iterates a list');
    expect(refusal('all(x in f_items: x.f_code)').detail).toContain('predicate must be boolean');
    // The bare binder carries the row record, not one member of it; a numeric aggregate over
    // it names the list<record> instead of accepting a projection the author never wrote.
    expect(refusal('sum(x in f_items: x)').detail).toContain('list<record>');
  });
});

describe('presence, capability and the step folds', () => {
  it('reads a capability name and each step fold as the literal the artifact names', () => {
    // `has_cap` takes a capability name, and a step fold names a step id the layout declares;
    // both are artifact data rather than values, so a computed operand is a compile error
    // rather than an evaluation that can only answer absent.
    expect(accepted('has_cap("approve")').expression.expr).toMatchObject({
      kind: 'call',
      op: 'has_cap',
    });
    expect(refusal('has_cap(1)')).toMatchObject({
      code: 'TYPE_MISMATCH',
      detail: expect.stringContaining('capability name'),
    });
    // A fold reads the gate that holds it, and the standalone expression door has no gate, so
    // the name is refused there rather than compiled into a call nothing can answer.
    expect(refusal('rule_ok("r_total")')).toMatchObject({
      code: 'RULE_REFERENCE',
      detail: expect.stringContaining('gate fold'),
    });
    expect(refusal('rule_ok_in("s_details")')).toMatchObject({
      code: 'RULE_REFERENCE',
      detail: expect.stringContaining('gate fold'),
    });
    expect(refusal('required_in(f_flag)')).toMatchObject({
      code: 'TYPE_MISMATCH',
      detail: expect.stringContaining('step id'),
    });
  });
});

describe('aggregates over declared lists', () => {
  it('keeps the money spelling through sum, and totals only one spelling', () => {
    // `sum` totals money within one currency and scale and answers money; an empty money list
    // names no currency to total, so the fold is undecided there rather than zero. Comparing
    // the total with a count is still a domain mismatch.
    expect(accepted('sum(f_totals) == f_total').expression.expr.kind).toBe('compare');
    expect(refusal('sum(f_totals) == f_count')).toMatchObject({
      code: 'TYPE_MISMATCH',
      detail: expect.stringContaining('money<AUD, 2> and integer'),
    });
  });

  it('answers decimal from sum over integers and over a comprehension of an optional list', () => {
    // `sum` totals zero on an empty list, so it answers decimal whatever the numeric
    // element; the comprehension form must narrow its projected element rather than its list.
    expect(accepted('sum(f_counts) == f_amount').expression.expr.kind).toBe('compare');
    expect(accepted('sum(x in f_items: x.f_line_total) == f_amount').expression.expr.kind).toBe(
      'compare',
    );
    expect(accepted('sum([1, 2]) == f_amount').expression.expr.kind).toBe('compare');
  });

  it('names the comprehension repair when distinctness is asked of records', () => {
    // Records have no domain to compare in; the refusal names the projection that would give
    // them one, rather than admitting a canonical-spelling answer.
    expect(refusal('count_distinct(f_items)')).toMatchObject({
      code: 'TYPE_MISMATCH',
      detail: expect.stringContaining('project a primitive value'),
    });
  });

  it('reads is_unique’s keyed forms and refuses the ones that name no comparable key', () => {
    // The comprehension form takes the projection as its key and nothing else; the key has to
    // be a primitive, the second argument a path, and a comprehension with no value projection
    // has no key at all. Each refusal names the form to write instead of failing at evaluation.
    expect(accepted('is_unique(x in f_items: x.f_code)').expression.expr.kind).toBe('call');
    expect(refusal('is_unique(x in f_items: x.f_code, f_code)').detail).toContain(
      'remove the second argument',
    );
    expect(refusal('is_unique(x in f_items: x)').detail).toContain('record key has no domain');
    expect(refusal('is_unique(f_items)').detail).toContain(
      'name the member with a second argument',
    );
    expect(refusal('is_unique(f_items, [])').detail).toContain('at least one member path');
    expect(refusal('is_unique(f_items, f_code + "x")').detail).toContain(
      'second argument is a path',
    );
  });

  it('refuses a predicate-only comprehension as an is_unique key through a compiled tree', () => {
    // A compiled expression tree can carry a comprehension with a predicate and no value
    // projection. `is_unique` reads the projection as its key, so this is refused at the
    // expression stage rather than evaluating a uniqueness over an absent key.
    const expr = {
      kind: 'call',
      op: 'is_unique',
      args: [
        {
          kind: 'comprehension',
          binder: { name: 'x' },
          source: { kind: 'path', path: 'f_items' },
          predicate: { kind: 'path', path: 'x.f_ok' },
        },
      ],
    };
    const compiled = compile(
      JSON.stringify({
        schemaId: 's_is_unique',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_items',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_code' },
            fields: [
              { fieldId: 'f_code', primitive: 'string', control: 'text' },
              { fieldId: 'f_ok', primitive: 'boolean', control: 'checkbox' },
            ],
          },
        ],
        messages: { m: { en: 'Unique.' } },
        rules: [
          {
            ruleId: 'r_unique',
            kind: 'validate',
            scope: 'record',
            evaluateOn: 'client',
            severity: 'block',
            messageKey: 'm',
            expr,
          },
        ],
      }),
    );
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'TYPE_MISMATCH',
        path: '$.rules[0].expr',
        detail: expect.stringContaining('requires a value projection'),
      }),
    );
  });

  it('requires all and any to fold a list of booleans', () => {
    // A fold over a string, or over a list whose element is not a boolean, is not a decision;
    // both halves of the guard are stated so the author fixes the right operand.
    expect(refusal('all(f_name)').detail).toContain('requires a list of booleans');
    expect(refusal('all(f_items)').detail).toContain('list<record>');
    expect(refusal('all([1, 2])').detail).toContain('list<integer>');
  });

  it('requires count_where to take exactly one comprehension', () => {
    // The list form is `len`; a non-comprehension or a second argument is refused with the
    // form to write, rather than typing a fold the runtime cannot infer.
    expect(refusal('count_where(f_items)').detail).toContain('use `len(xs)`');
    expect(refusal('count_where(x in f_items: x.f_ok, 1)').detail).toContain('takes 1 argument');
  });

  it('refuses an aggregate over a list that declares no element type', () => {
    // An intrinsic array member (`media_ref.tags`) declares no element, so min/max has no
    // domain to carry and is refused; the declared field is still readable as a list.
    expect(refusal('min(f_photo.tags)').detail).toContain('declared element type');
    expect(refusal('sum(f_items)').detail).toContain('requires a list of numbers');
  });
});
