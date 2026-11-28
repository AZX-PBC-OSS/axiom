import { describe, expect, it } from 'vitest';
import { compileExpr, parseExpr, printExpr } from '@azx-pbc/axiom-compiler';
import type {
  CallOperator,
  ComparisonOperator,
  ExprNode,
  ExpressionDeclarations,
} from '@azx-pbc/axiom-runtime';
import { EXPR_SPELLING_ROWS } from '../../../../tools/llms-txt.js';

/**
 * The accepted spellings of Expr v1 are sugar: each one produces a node the language already
 * had, so the evaluator, the folder, the interval analysis, the type checker and the printer
 * are untouched. Almost all of them are rewritten at parse time; membership over text is
 * rewritten at check time, when the right operand's domain is known. `%` and `//` are not
 * spellings at all: they are the canonical operators. These cases pin the tree, not merely the
 * text.
 */

function ast(source: string): ExprNode {
  const parsed = parseExpr(source);
  if (!parsed.ok) {
    throw new Error(
      `\`${source}\` did not parse: ${parsed.diagnostics.map((entry) => entry.detail).join(' | ')}`,
    );
  }
  return parsed.node;
}

function printed(source: string): string {
  const result = printExpr(ast(source));
  if (!result.ok) throw new Error(`the printer refused \`${source}\`: ${result.reason}`);
  return result.source;
}

function refusal(source: string): { readonly code: string; readonly detail: string } {
  const parsed = parseExpr(source);
  if (parsed.ok) throw new Error(`expected \`${source}\` to be refused`);
  const [diagnostic] = parsed.diagnostics;
  if (diagnostic === undefined) throw new Error('the refusal carries no diagnostic');
  return { code: diagnostic.code, detail: diagnostic.detail };
}

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const truth = (value: boolean): ExprNode => ({ kind: 'literal', domain: 'boolean', value });
const compare = (op: ComparisonOperator, left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op,
  args: [left, right],
});
const call = (op: CallOperator, args: readonly ExprNode[]): ExprNode => ({
  kind: 'call',
  op,
  args,
});

describe('comparison spellings', () => {
  it('reads `<>` in both directions as inequality', () => {
    expect(ast('x <> 2')).toEqual(compare('!=', path('x'), integer(2)));
    expect(ast('2 <> x')).toEqual(compare('!=', integer(2), path('x')));
  });

  it('reads `=` as equality', () => {
    expect(ast('f_a = 2')).toEqual(compare('==', path('f_a'), integer(2)));
  });

  it('reads `===` and `!==` as equality and inequality', () => {
    // The language has no coercion, so the extra `=` distinguishes nothing: the lexer reads the
    // strict forms as the canonical token and the tree never holds a spelling it cannot print.
    expect(ast('f_a === 2')).toEqual(compare('==', path('f_a'), integer(2)));
    expect(ast('f_a !== 2')).toEqual(compare('!=', path('f_a'), integer(2)));
  });

  it('refuses `:=` by name', () => {
    expect(refusal('f_a := 2').detail).toContain('`:=`');
    expect(refusal('f_a := 2').detail).toContain('==');
  });
});

describe('comparison chains', () => {
  it('desugars a two-link chain to adjacent comparisons joined by and', () => {
    expect(ast('1 < f_x < 5')).toEqual({
      kind: 'and',
      args: [compare('<', integer(1), path('f_x')), compare('<', path('f_x'), integer(5))],
    });
  });

  it('desugars a three-link chain to adjacent comparisons joined by and', () => {
    expect(ast('a < b <= c > d')).toEqual({
      kind: 'and',
      args: [
        compare('<', path('a'), path('b')),
        compare('<=', path('b'), path('c')),
        compare('>', path('c'), path('d')),
      ],
    });
  });

  it('desugars a chain that mixes the comparison operators', () => {
    expect(ast('f_a <= f_b == f_c != f_d')).toEqual({
      kind: 'and',
      args: [
        compare('<=', path('f_a'), path('f_b')),
        compare('==', path('f_b'), path('f_c')),
        compare('!=', path('f_c'), path('f_d')),
      ],
    });
  });

  it('chains field paths', () => {
    expect(ast('f_low < f_mid < f_high')).toEqual({
      kind: 'and',
      args: [
        compare('<', path('f_low'), path('f_mid')),
        compare('<', path('f_mid'), path('f_high')),
      ],
    });
  });

  it('refuses `in` in a chain and names the conjunction', () => {
    const diagnostic = refusal('x in ys in zs');
    expect(diagnostic.code).toBe('EXPR_PARSE_ERROR');
    expect(diagnostic.detail).toContain('`in` does not chain');
    expect(diagnostic.detail).toContain('x in ys and ys in zs');
  });

  it('accepts the explicit conjunction an `in` chain means', () => {
    expect(ast('x in ys and ys in zs').kind).toBe('and');
  });

  it('prints a chain as the and form, and re-parses to the same tree', () => {
    expect(printed('a < b < c')).toBe('a < b and b < c');
    expect(ast(printed('a < b < c'))).toEqual(ast('a < b and b < c'));
  });
});

describe('logical spellings', () => {
  it('reads `&&`, `||` and `!` as and, or and not', () => {
    expect(ast('f_a && f_b')).toEqual({ kind: 'and', args: [path('f_a'), path('f_b')] });
    expect(ast('f_a || f_b')).toEqual({ kind: 'or', args: [path('f_a'), path('f_b')] });
    expect(ast('!f_ok')).toEqual({ kind: 'not', args: [path('f_ok')] });
  });

  it('does not let `!` swallow `!=`', () => {
    expect(ast('!f_ok != true')).toEqual(
      compare('!=', { kind: 'not', args: [path('f_ok')] }, truth(true)),
    );
  });

  it('reads AND, OR and NOT in any casing as the connectives', () => {
    expect(ast('AND(f_a, f_b)')).toEqual({ kind: 'and', args: [path('f_a'), path('f_b')] });
    expect(ast('Or(f_a, f_b)')).toEqual({ kind: 'or', args: [path('f_a'), path('f_b')] });
    expect(ast('not(f_ok)')).toEqual({ kind: 'not', args: [path('f_ok')] });
    expect(ast('NOT(f_ok)')).toEqual({ kind: 'not', args: [path('f_ok')] });
  });

  it('names the real arity of a captured connective call', () => {
    expect(refusal('AND(f_a)').detail).toContain('2 arguments');
    expect(refusal('NOT(f_a, f_b)').detail).toContain('1 argument');
  });

  it('does not capture a different name that merely ends in NOT', () => {
    expect(refusal('NOTHING(f_a)').code).toBe('UNKNOWN_IDENTIFIER');
  });
});

describe('multiplicative spellings', () => {
  it('reads `%` and `//` as the floor remainder and the floor quotient', () => {
    expect(ast('f_a % 2')).toEqual(call('%', [path('f_a'), integer(2)]));
    expect(ast('f_n // f_m')).toEqual(call('//', [path('f_n'), path('f_m')]));
  });

  it('binds `%` and `//` with `*`', () => {
    expect(ast('f_a + f_b % f_c')).toEqual(
      call('+', [path('f_a'), call('%', [path('f_b'), path('f_c')])]),
    );
    expect(ast('f_a * f_b // f_c')).toEqual(
      call('//', [call('*', [path('f_a'), path('f_b')]), path('f_c')]),
    );
  });

  it('reads `^` and `**` as pow and refuses `\\` by naming `//`', () => {
    expect(ast('f_a ^ 2')).toEqual(call('pow', [path('f_a'), integer(2)]));
    expect(ast('f_a ** 2')).toEqual(call('pow', [path('f_a'), integer(2)]));
    expect(refusal('f_a \\ 2').detail).toContain('a // b');
  });
});

describe('method spellings', () => {
  it('reads a closed-set method call as the function with the receiver as its first operand', () => {
    expect(ast('f_s.trim()')).toEqual(call('trim', [path('f_s')]));
    expect(ast('f_s.toUpperCase()')).toEqual(call('upper', [path('f_s')]));
    expect(ast('f_s.startsWith("a")')).toEqual(
      call('starts_with', [path('f_s'), { kind: 'literal', domain: 'string', value: 'a' }]),
    );
    expect(ast('f_s.trim().toUpperCase()')).toEqual(call('upper', [call('trim', [path('f_s')])]));
  });

  it('reads the length property as len on strings and lists at check time', () => {
    const listAndString: ExpressionDeclarations = {
      fields: [
        { fieldId: 'f_s', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_items',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'integer' },
        },
      ],
    };
    expect(compiledNode('f_s.length', listAndString)).toEqual(call('len', [path('f_s')]));
    expect(compiledNode('f_items.length', listAndString)).toEqual(call('len', [path('f_items')]));
    expect(ast('f_s.length()')).toEqual(call('len', [path('f_s')]));
  });

  it('leaves a record member read unchanged, including one named length', () => {
    expect(ast('f_record.name')).toEqual(path('f_record.name'));
    expect(ast('f_record.length')).toEqual(path('f_record.length'));
  });

  it('refuses a method outside the closed map, naming the method', () => {
    const diagnostic = refusal('f_s.padStart("x")');
    expect(diagnostic.code).toBe('UNKNOWN_IDENTIFIER');
    expect(diagnostic.detail).toContain('padStart');
  });

  it('lowers a short method call to the call the checker then measures', () => {
    expect(ast('f_s.startsWith()')).toEqual(call('starts_with', [path('f_s')]));
  });
});

/**
 * The alias table states one canonical language. Every row is parse-time sugar except
 * membership over text (`"a" in f_s`) and property `.length` (`f_s.length`), whose rewrites need
 * the operand's domain so record members named `length` and list membership stay unambiguous: the
 * table states the document's normal form, so those rows are compared after the checker has
 * rewritten them.
 */
const CHECK_TIME_ROW = { written: '"a" in f_s', canonical: 'contains(f_s, "a")' } as const;
const LENGTH_CHECK_TIME_ROW = { written: 'f_s.length', canonical: 'len(f_s)' } as const;
const CHECK_TIME_WRITTEN = new Set<string>([CHECK_TIME_ROW.written, LENGTH_CHECK_TIME_ROW.written]);

const memberships: ExpressionDeclarations = {
  fields: [{ fieldId: 'f_s', primitive: 'string', control: 'text' }],
};

function compiledNode(source: string, declarations: ExpressionDeclarations): ExprNode {
  const result = compileExpr(source, declarations);
  if (!result.ok) {
    throw new Error(
      `\`${source}\` did not compile: ${result.diagnostics
        .map((entry) => entry.detail)
        .join(' | ')}`,
    );
  }
  return result.expression.expr;
}

describe('the alias table states one canonical language', () => {
  it.each(EXPR_SPELLING_ROWS.filter(({ written }) => !CHECK_TIME_WRITTEN.has(written)))(
    '$written prints as $canonical',
    ({ written, canonical }) => {
      expect(ast(written)).toEqual(ast(canonical));
      expect(printed(written)).toBe(printed(canonical));
    },
  );

  it('states membership over text as the contains call the checker rewrites it to', () => {
    expect(ast(CHECK_TIME_ROW.written)).toEqual(
      compare('in', { kind: 'literal', domain: 'string', value: 'a' }, path('f_s')),
    );
    const document = compiledNode(CHECK_TIME_ROW.written, memberships);
    expect(document).toEqual(ast(CHECK_TIME_ROW.canonical));
    const printedDocument = printExpr(document);
    expect(printedDocument.ok).toBe(true);
    if (printedDocument.ok) {
      expect(printedDocument.source).toBe(printed(CHECK_TIME_ROW.canonical));
    }
  });

  it('states `.length` on text as the len call the checker rewrites it to', () => {
    expect(ast(LENGTH_CHECK_TIME_ROW.written)).toEqual(path('f_s.length'));
    const document = compiledNode(LENGTH_CHECK_TIME_ROW.written, memberships);
    expect(document).toEqual(ast(LENGTH_CHECK_TIME_ROW.canonical));
    const printedDocument = printExpr(document);
    expect(printedDocument.ok).toBe(true);
    if (printedDocument.ok) {
      expect(printedDocument.source).toBe(printed(LENGTH_CHECK_TIME_ROW.canonical));
    }
  });
});

describe('each accepted spelling prints its canonical form', () => {
  it.each([
    ['f_a <> 2', 'f_a != 2'],
    ['f_a = 2', 'f_a == 2'],
    ['1 < f_x < 5', '1 < f_x and f_x < 5'],
    ['f_a && f_b', 'f_a and f_b'],
    ['f_a || f_b', 'f_a or f_b'],
    ['!f_ok', 'not f_ok'],
    ['AND(f_a, f_b)', 'f_a and f_b'],
    ['OR(f_a, f_b)', 'f_a or f_b'],
    ['NOT(f_ok)', 'not f_ok'],
    ['f_s.trim()', 'trim(f_s)'],
    ['f_s.toUpperCase()', 'upper(f_s)'],
    ['f_s.startsWith("a")', 'starts_with(f_s, "a")'],
    ['f_s.length()', 'len(f_s)'],
  ])('%s prints %s', (source, canonical) => {
    expect(printed(source)).toBe(canonical);
  });

  it('prints `%` and `//` as the operators, never as a call', () => {
    // They are the canonical operators, not aliases: the printer keeps the infix form and there
    // is no `mod_int`/`div_int` call for it to fall back to.
    expect(printed('f_a % 2')).toBe('f_a % 2');
    expect(printed('dec_total // f_n')).toBe('dec_total // f_n');
  });
});

describe('refused host spellings keep their repairs', () => {
  it.each([
    ['f_a & "x"', '`&`'],
    ['f_s.padStart("x")', 'padStart'],
  ])('%s is refused', (source, needle) => {
    expect(refusal(source).detail).toContain(needle);
  });

  it('reads a ternary as the conditional, so it is not refused', () => {
    expect(ast('f_ok ? 1 : 2')).toEqual({
      kind: 'if',
      args: [path('f_ok'), integer(1), integer(2)],
    });
    expect(printed('f_ok ? 1 : 2')).toBe('if(f_ok, 1, 2)');
  });
});
