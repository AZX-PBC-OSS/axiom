import { describe, expect, it } from 'vitest';
import type { DatasetDeclaration, ExpressionDeclarations } from '@azx-pbc/axiom-runtime';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import type { CompileExprResult, ExprDiagnosticCode } from '@azx-pbc/axiom-compiler';
import { parseExpression } from '../expr/parser.js';
import { checkExpression } from '../expr/typecheck.js';
import { typeName } from '../expr/typecheck/types.js';

/**
 * The DSL forms that close the remaining expressiveness gaps: a composite uniqueness key, a
 * distinct count, the stable `$row` binder, and member access on a lookup result.
 *
 * Each refusal names the repair rather than the token, because these are forms an author
 * reaches for before reading the whole reference.
 */

const TABLE: DatasetDeclaration = {
  tableId: 't_rate',
  kind: 'lookup',
  binding: 'data',
  hitPolicy: 'UNIQUE',
  columns: [
    { columnId: 'asset_id', primitive: 'string', role: 'key' },
    { columnId: 'max_rate', primitive: 'decimal', role: 'output' },
  ],
};

const COLLECT: DatasetDeclaration = { ...TABLE, tableId: 't_rows', hitPolicy: 'COLLECT' };

const declarations: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_name', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_nums',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'integer' },
    },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_limit', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
      ],
    },
  ],
  datasets: [TABLE, COLLECT],
};

function refusal(source: string): { code: ExprDiagnosticCode; detail: string } {
  const result = compileExpr(source, declarations);
  if (result.ok) throw new Error(`expected \`${source}\` to be refused`);
  const [diagnostic] = result.diagnostics;
  if (diagnostic === undefined) throw new Error('the refusal carries no diagnostic');
  return { code: diagnostic.code, detail: diagnostic.detail };
}

function accepted(source: string): Extract<CompileExprResult, { ok: true }> {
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

describe('a composite uniqueness key', () => {
  it('compiles the list of rows with a list of member paths', () => {
    // The key is relative to each element, so the list itself is the first argument. Wrapping
    // it in `[f_rows]` makes a list of lists, which the runtime can only answer `UNKNOWN` for.
    expect(accepted('is_unique(f_rows, [f_code, f_amount])').expression.expr.kind).toBe('call');
  });

  it('refuses the wrapped list and names the list itself', () => {
    expect(refusal('is_unique([f_rows], [f_code, f_amount])')).toEqual({
      code: 'TYPE_MISMATCH',
      detail:
        '`is_unique` compares members of one list of rows, but `[f_rows]` wraps that list in another; write `is_unique(f_rows, [f_code, f_amount])`, or project the key with `is_unique(r in xs: r.key)`',
    });
  });

  it('refuses an entry that is not a member path, naming the form', () => {
    expect(refusal('is_unique(f_rows, [f_code, 1])')).toEqual({
      code: 'TYPE_MISMATCH',
      detail:
        '`is_unique` compares member paths, so its second argument is a path or a list of paths relative to each element',
    });
  });

  it('refuses a member the element does not declare', () => {
    expect(refusal('is_unique(f_rows, [f_code, f_missing])').code).toBe('UNKNOWN_IDENTIFIER');
  });

  it('refuses an empty key', () => {
    expect(refusal('is_unique(f_rows, [])').detail).toBe(
      '`is_unique` requires at least one member path in a composite key',
    );
  });
});

describe('count_distinct', () => {
  it('counts distinct primitive elements', () => {
    const { node, offsets } = parseExpression('count_distinct([f_name, f_name])');
    expect(typeName(checkExpression(declarations, node, offsets))).toBe('integer');
  });

  it('refuses a record element, naming the comprehension that projects a value', () => {
    expect(refusal('count_distinct(f_rows)')).toEqual({
      code: 'TYPE_MISMATCH',
      detail:
        '`count_distinct` compares the elements themselves, and a record has no domain to compare in; project a primitive value, such as `count_distinct(r in xs: r.code)`',
    });
  });
});

describe('member access on a lookup result', () => {
  it('types the declared output column', () => {
    const { node, offsets } = parseExpression(
      'lookup(t_rate, [f_name], date "2026-01-01").max_rate',
    );
    expect(typeName(checkExpression(declarations, node, offsets))).toBe('decimal');
  });

  it('lowers the postfix form to the member call the AST carries', () => {
    expect(
      accepted('lookup(t_rate, [f_name], date "2026-01-01").max_rate').expression.expr,
    ).toEqual({
      kind: 'call',
      op: 'member',
      args: [
        {
          kind: 'call',
          op: 'lookup',
          args: [
            { kind: 'path', path: 't_rate' },
            { kind: 'list', items: [{ kind: 'path', path: 'f_name' }] },
            { kind: 'literal', domain: 'date', value: '2026-01-01' },
          ],
        },
        { kind: 'literal', domain: 'string', value: 'max_rate' },
      ],
    });
  });

  it('refuses a column the table does not declare', () => {
    expect(refusal('lookup(t_rate, [f_name], date "2026-01-01").max_rat').code).toBe(
      'UNKNOWN_IDENTIFIER',
    );
  });

  it('refuses a member of a COLLECT list, naming the comprehension repair', () => {
    expect(refusal('lookup(t_rows, [f_name], date "2026-01-01").max_rate')).toEqual({
      code: 'TYPE_MISMATCH',
      detail:
        '`member` reads one record, but this expression is a list<record>; read the member inside a comprehension, such as `max(r in lookup(t, [k]): r.max_rate)`',
    });
  });
});

describe('$row inside an item rule', () => {
  function itemType(source: string): string {
    const { node, offsets } = parseExpression(source);
    return typeName(checkExpression(declarations, node, offsets, { itemFieldId: 'f_rows' }));
  }

  it('names the row at the rule’s top level', () => {
    expect(itemType('$row.f_code')).toBe('string');
    expect(itemType('$it.f_code')).toBe('string');
  });

  it('stays the row inside a nested comprehension that rebinds $it', () => {
    // `$it` is the nested integer inside the comprehension; `$row` is still the row.
    expect(itemType('all(v in f_nums: $row.f_amount >= v)')).toBe('boolean');
  });

  it('is refused outside an item rule, naming where it lives', () => {
    const { node, offsets } = parseExpression('$row.f_code');
    expect(() => checkExpression(declarations, node, offsets)).toThrow(/\$row.*item rule/);
  });
});

describe('a comprehension fed to a non-aggregate', () => {
  it('names the aggregates that accept one', () => {
    const refusal = compileExpr('len(r in f_rows: r.f_code)', declarations);
    expect(refusal.ok).toBe(false);
    if (refusal.ok) return;
    expect(refusal.diagnostics[0]?.code).toBe('EXPR_PARSE_ERROR');
    expect(refusal.diagnostics[0]?.detail).toMatch(/`sum`.*`is_unique`.*`count_where`/);
  });
});

describe('the step folds', () => {
  it('refuses a literal step id outside a gate, naming the fold', () => {
    // The standalone expression door has no rule set and no gate, so a step fold has nothing
    // to answer from there; it names the gate fold rather than compiling a call.
    for (const op of ['rule_ok_in', 'no_blocking_in', 'required_in']) {
      const result = refusal(`${op}("s_details")`);
      expect(result.code, op).toBe('RULE_REFERENCE');
      expect(result.detail, op).toContain(`\`${op}\``);
      expect(result.detail, op).toContain('gate fold');
    }
  });

  it('refuses a computed step id, naming the quoted form', () => {
    expect(refusal('rule_ok_in(f_name)')).toEqual({
      code: 'TYPE_MISMATCH',
      detail: '`rule_ok_in` requires a quoted step id, such as `rule_ok_in("s_details")`',
    });
  });
});

describe('the first-row guard compiles', () => {
  it('admits empty($prev) and $prev == null', () => {
    const { node, offsets } = parseExpression('empty($prev) or $prev == null');
    expect(checkExpression(declarations, node, offsets, { itemFieldId: 'f_rows' }).kind).toBe(
      'primitive',
    );
  });
});

describe('the inclusive range and the instant shift', () => {
  const fields: ExpressionDeclarations = {
    fields: [
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_low', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_at', primitive: 'instant', control: 'datetime' },
      { fieldId: 'f_fee', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
    ],
  };
  const type = (source: string): string => {
    const { node, offsets } = parseExpression(source);
    return typeName(checkExpression(fields, node, offsets));
  };
  const refused = (source: string): string | undefined => {
    const result = compileExpr(source, fields);
    return result.ok ? undefined : result.diagnostics[0]?.code;
  };

  it('types between as boolean across one orderable domain', () => {
    expect(type('between(f_amount, 1, decimal "2.5")')).toBe('boolean');
    expect(refused('between(f_amount, f_low, f_at)')).toBe('TYPE_MISMATCH');
    expect(refused('between(f_fee, f_fee, f_at)')).toBe('TYPE_MISMATCH');
  });

  it('renders money with to_string and advances an instant with add_minutes', () => {
    expect(type('to_string(f_fee)')).toBe('string');
    expect(type('add_minutes(f_at, 45)')).toBe('instant');
    expect(refused('add_minutes(f_amount, 45)')).toBe('TYPE_MISMATCH');
    expect(refused('add_minutes(f_at, decimal "1")')).toBe('TYPE_MISMATCH');
  });
});
