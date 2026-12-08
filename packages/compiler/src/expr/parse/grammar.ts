import { BUILTIN_OPERATORS, DEPRECATED_BUILTINS } from '@azx-pbc/axiom-runtime';
import type { BuiltinOperator, ComparisonOperator, ExprNode } from '@azx-pbc/axiom-runtime';
import { ExpressionCompileError } from '../diagnostics.js';
import { spellStringLiteral, spellSource } from '../print/spell.js';
import { closestNames, spreadsheetSuggestions } from '../suggest.js';
import { boundedDiagnosticLabel } from '../values/code-points.js';
import type { Token } from '../lexer.js';
import {
  COMPREHENSION_AGGREGATES,
  PROJECTION_AGGREGATES,
  PREDICATE_AGGREGATES,
  isAggregateBuiltin,
} from './aggregates.js';
import { parseMoneyLiteral, parseMoneySpelling, typedScalarLiteral } from './literals.js';
import type { TokenStream } from './stream.js';

/** The repair a comprehension outside an aggregate's argument list is refused with. */
function comprehensionRepair(): string {
  return `a comprehension is only an argument of ${COMPREHENSION_AGGREGATES.map((name) => `\`${name}\``).join(', ')}; wrap it in one of those, or pass a plain list`;
}

const BUILTIN_NAMES: ReadonlySet<string> = new Set<string>(BUILTIN_OPERATORS);

/**
 * The names Expr v1 withdrew, and the spelling that replaced each.
 *
 * A stored document may still name one. The refusal is the migration: it names the operator or
 * function that carries the same answer, so an author repairs it without consulting a changelog.
 * `spec/release/expr-retention.json` records the same mapping as the release's retention policy.
 */
const REMOVED_BUILTINS: Readonly<Record<string, string>> = {
  div_round:
    '`round(a / b, places)` (or `round_even`, `round_up`, `round_down` for another rounding)',
  div_int: '`a // b`',
  mod_int: '`a % b`',
  sum0: '`sum(xs)`; an empty numeric list totals `0`',
};

function isBuiltinOperator(name: string): name is BuiltinOperator {
  return BUILTIN_NAMES.has(name);
}

/**
 * The closed set of host-language method names the parser reads as built-in calls.
 *
 * The receiver becomes the first operand: `s.trim()` is `trim(s)` and `s.startsWith("a")` is
 * `starts_with(s, "a")`. The map is closed on purpose: a name outside it is not a method, and a
 * record member read keeps its path spelling. Property-style `.length` (without parentheses) is
 * disambiguated at typecheck time so a record member named `length` is not shadowed by `len`.
 */
const METHOD_ALIASES: ReadonlyMap<string, BuiltinOperator> = new Map<string, BuiltinOperator>([
  ['length', 'len'],
  ['trim', 'trim'],
  ['lower', 'lower'],
  ['toLowerCase', 'lower'],
  ['upper', 'upper'],
  ['toUpperCase', 'upper'],
  ['startsWith', 'starts_with'],
  ['endsWith', 'ends_with'],
  ['includes', 'contains'],
  ['slice', 'slice'],
  ['split', 'split'],
  ['join', 'join'],
  ['replace', 'replace'],
  ['indexOf', 'index_of'],
]);

/**
 * Whether a built-in's arguments may be comprehensions, `[EXPR-3.1.2]`. The parser owns which
 * names fold a comprehension, so an emitter asks this rather than restating the set.
 */

/** The root production: one expression over the whole cursor. */
export function parseExpression(stream: TokenStream): ExprNode {
  return stream.nest(() => parseConditional(stream));
}

/** The ternary `condition ? then : else`; below `??`, and right-associative. */
function parseConditional(stream: TokenStream): ExprNode {
  const condition = parseCoalesce(stream);
  if (!stream.eatPunctuation('?')) return condition;
  const thenNode = parseExpression(stream);
  stream.expectPunctuation(':');
  const elseNode = parseExpression(stream);
  return stream.node({ kind: 'if', args: [condition, thenNode, elseNode] });
}

function parseCoalesce(stream: TokenStream): ExprNode {
  const args: ExprNode[] = [parseDisjunction(stream)];
  while (stream.eatPunctuation('??')) args.push(parseDisjunction(stream));
  return args.length === 1 && args[0] !== undefined
    ? args[0]
    : stream.node({ kind: 'coalesce', args });
}

function parseDisjunction(stream: TokenStream): ExprNode {
  const args: ExprNode[] = [parseConjunction(stream)];
  for (;;) {
    if (stream.eatKeyword('or') || stream.eatPunctuation('||')) {
      args.push(parseConjunction(stream));
      continue;
    }
    return args.length === 1 && args[0] !== undefined ? args[0] : stream.node({ kind: 'or', args });
  }
}

function parseConjunction(stream: TokenStream): ExprNode {
  const args: ExprNode[] = [parseComparison(stream)];
  for (;;) {
    if (stream.eatKeyword('and') || stream.eatPunctuation('&&')) {
      args.push(parseComparison(stream));
      continue;
    }
    return args.length === 1 && args[0] !== undefined
      ? args[0]
      : stream.node({ kind: 'and', args });
  }
}

function parseComparison(stream: TokenStream): ExprNode {
  const operands: ExprNode[] = [parseAdditive(stream)];
  const ops: ComparisonOperator[] = [];
  const offsets: number[] = [];
  for (;;) {
    const op = comparisonOperator(stream.peek());
    if (op === undefined) break;
    offsets.push(stream.peek().offset);
    ops.push(op);
    stream.next();
    operands.push(parseAdditive(stream));
  }
  const first = ops[0];
  if (first === undefined) {
    const only = operands[0];
    if (only === undefined)
      throw new ExpressionCompileError('EXPR_PARSE_ERROR', 0, 'a comparison requires an operand');
    return only;
  }
  if (ops.length > 1) {
    // `1 < x < 5` states one relation per adjacent pair, exactly as `1 < x and x < 5` does.
    // The operands are pure and total, so writing the middle one once in source and twice in
    // the tree is unobservable. `in` states a membership, and a chain of memberships states
    // nothing, so it is refused with the explicit conjunction as the repair.
    if (ops.includes('in')) {
      const repair = chainedComparisonRepair(operands, ops);
      throw new ExpressionCompileError(
        'EXPR_PARSE_ERROR',
        offsets[1] ?? offsets[0] ?? 0,
        repair === undefined
          ? '`in` does not chain; join the adjacent comparisons with `and`'
          : `\`in\` does not chain; write \`${repair}\``,
      );
    }
    const args: ExprNode[] = [];
    for (const [index, op] of ops.entries()) {
      const left = operands[index];
      const right = operands[index + 1];
      if (left === undefined || right === undefined) {
        throw new ExpressionCompileError(
          'EXPR_PARSE_ERROR',
          0,
          'a comparison requires two operands',
        );
      }
      args.push(stream.node({ kind: 'compare', op, args: [left, right] }, offsets[index]));
    }
    return stream.node({ kind: 'and', args }, offsets[0]);
  }
  const [left, right] = operands;
  if (left === undefined || right === undefined) {
    throw new ExpressionCompileError('EXPR_PARSE_ERROR', 0, 'a comparison requires two operands');
  }
  return stream.node({ kind: 'compare', op: first, args: [left, right] });
}

/** The conjunction a chained comparison means: `a < b and b < c`. */
function chainedComparisonRepair(
  operands: readonly ExprNode[],
  ops: readonly ComparisonOperator[],
): string | undefined {
  const sources: string[] = [];
  for (const operand of operands) {
    const source = spellSource(operand);
    if (source === undefined) return undefined;
    sources.push(source);
  }
  const terms: string[] = [];
  for (const [index, op] of ops.entries()) {
    const left = sources[index];
    const right = sources[index + 1];
    if (left === undefined || right === undefined) return undefined;
    terms.push(`${left} ${op} ${right}`);
  }
  return terms.join(' and ');
}

/** The comparison operator at `token`, or `undefined`; `in` is infix-only. */
function comparisonOperator(token: Token): ComparisonOperator | undefined {
  if (token.kind === 'punctuation') {
    switch (token.text) {
      case '==':
      case '=':
        return '==';
      case '!=':
      case '<>':
        return '!=';
      case '<':
      case '<=':
      case '>':
      case '>=':
        return token.text;
      default:
        return undefined;
    }
  }
  if (token.kind === 'keyword' && token.text === 'in') return 'in';
  return undefined;
}

function parseAdditive(stream: TokenStream): ExprNode {
  let left = parseMultiplicative(stream);
  for (;;) {
    if (stream.eatPunctuation('+')) {
      const args: ExprNode[] = [left, parseMultiplicative(stream)];
      while (stream.eatPunctuation('+')) args.push(parseMultiplicative(stream));
      left = stream.node({ kind: 'call', op: '+', args });
      continue;
    }
    if (stream.eatPunctuation('-')) {
      left = stream.node({
        kind: 'call',
        op: '-',
        args: [left, parseMultiplicative(stream)],
      });
      continue;
    }
    if (stream.atPunctuation('&')) throw ampersandRefusal(stream, left);
    return left;
  }
}

/**
 * The refusal for `&`, which BASIC and Excel spell as string concatenation.
 *
 * `concat` takes text, so the function is named only when one operand is a string literal: that
 * is the shape the author almost certainly wrote (`f_name & " Ltd"`). Two names or two numbers
 * are not certain enough to recommend a call that would then be refused for its operand types.
 */
function ampersandRefusal(stream: TokenStream, left: ExprNode): ExpressionCompileError {
  const token = stream.next();
  const right = parseCandidateOperand(stream, parseMultiplicative);
  const leftSource = right === undefined ? undefined : spellSource(left);
  const rightSource = right === undefined ? undefined : spellSource(right);
  const textOperand =
    right !== undefined &&
    ((left.kind === 'literal' && left.domain === 'string') ||
      (right.kind === 'literal' && right.domain === 'string'));
  if (leftSource === undefined || rightSource === undefined || !textOperand) {
    return new ExpressionCompileError(
      'EXPR_PARSE_ERROR',
      token.offset,
      '`&` is not an Expr v1 operator; string concatenation is written `concat(a, b)`',
      ['concat'],
    );
  }
  return new ExpressionCompileError(
    'EXPR_PARSE_ERROR',
    token.offset,
    `\`&\` is not an Expr v1 operator; write \`concat(${leftSource}, ${rightSource})\``,
    ['concat'],
  );
}

function parseMultiplicative(stream: TokenStream): ExprNode {
  let left = parsePower(stream);
  for (;;) {
    if (stream.eatPunctuation('%')) {
      left = stream.node({ kind: 'call', op: '%', args: [left, parsePower(stream)] });
      continue;
    }
    if (stream.eatPunctuation('//')) {
      left = stream.node({ kind: 'call', op: '//', args: [left, parsePower(stream)] });
      continue;
    }
    if (stream.eatPunctuation('/')) {
      // `/` is binary and left-associative: `a / b / c` is `(a / b) / c`. It never folds a run
      // into one n-ary node, because division is not associative.
      left = stream.node({ kind: 'call', op: '/', args: [left, parsePower(stream)] });
      continue;
    }
    if (!stream.eatPunctuation('*')) return left;
    const args: ExprNode[] = [left, parsePower(stream)];
    while (stream.eatPunctuation('*')) args.push(parsePower(stream));
    left = stream.node({ kind: 'call', op: '*', args });
  }
}

/**
 * `**` and `^` are power, written `pow(a, b)`. The production is right-associative:
 * `2 ** 3 ** 2` is `2 ** (3 ** 2)`, as in Python, Ruby and ordinary mathematical notation.
 * `pow` is the canonical name, so the AST never carries the operator spelling.
 */
function parsePower(stream: TokenStream): ExprNode {
  const left = parseUnary(stream);
  if (!stream.atPunctuation('**') && !stream.atPunctuation('^')) return left;
  const token = stream.next();
  const node = stream.node(
    { kind: 'call', op: 'pow', args: [left, parsePower(stream)] },
    token.offset,
  );
  stream.powerOperators.add(node);
  return node;
}

/**
 * Parses the operand after a refused infix spelling, or `undefined` when one does not parse.
 *
 * The operator is already the author's first problem: `15%` is a percentage reflex with no right
 * operand at all, and reporting the missing operand instead would bury the sentence that names
 * the operator. A defect still escapes; only the language's own refusal is absorbed.
 */
function parseCandidateOperand(
  stream: TokenStream,
  parse: (stream: TokenStream) => ExprNode,
): ExprNode | undefined {
  try {
    return parse(stream);
  } catch (error) {
    if (error instanceof ExpressionCompileError) return undefined;
    throw error;
  }
}

function parseUnary(stream: TokenStream): ExprNode {
  if (stream.eatKeyword('not') || stream.eatPunctuation('!')) {
    return stream.node({ kind: 'not', args: [stream.nest(() => parseUnary(stream))] });
  }
  if (stream.atPunctuation('-')) {
    const minus = stream.next();
    const token = stream.peek();
    if (token.kind === 'integer') {
      stream.next();
      const value = -token.value;
      if (value === 0) {
        throw new ExpressionCompileError(
          'EXPR_PARSE_ERROR',
          minus.offset,
          '`-0` is not a canonical numeric literal; write `0`',
        );
      }
      if (!Number.isSafeInteger(value)) {
        throw new ExpressionCompileError(
          'EXPR_PARSE_ERROR',
          minus.offset,
          `integer -${token.text} is outside the canonical range`,
        );
      }
      refuseNumericMember(stream);
      return stream.node({ kind: 'literal', domain: 'integer', value });
    }
    if (token.kind === 'decimal') {
      stream.next();
      if (token.value === '0') {
        throw new ExpressionCompileError(
          'EXPR_PARSE_ERROR',
          minus.offset,
          '`-0` is not a canonical decimal literal; write `0`',
        );
      }
      refuseNumericMember(stream);
      return stream.node({ kind: 'literal', domain: 'decimal', value: `-${token.value}` });
    }
    return stream.node({ kind: 'call', op: '-', args: [stream.nest(() => parseUnary(stream))] });
  }
  return parsePrimary(stream);
}

/** Refuses `.name` immediately after an integer or decimal literal with an accurate diagnostic. */
function refuseNumericMember(stream: TokenStream): void {
  if (!stream.atPunctuation('.')) return;
  const segment = stream.peek(1);
  if (segment.kind !== 'identifier') return;
  throw new ExpressionCompileError(
    'EXPR_PARSE_ERROR',
    stream.peek().offset,
    `a numeric literal has no member or method \`${segment.text}\`; numbers are not records, strings or lists`,
  );
}

function parsePrimary(stream: TokenStream): ExprNode {
  const token = stream.peek();
  switch (token.kind) {
    case 'integer':
      stream.next();
      refuseNumericMember(stream);
      return stream.node({ kind: 'literal', domain: 'integer', value: token.value });
    case 'decimal':
      stream.next();
      refuseNumericMember(stream);
      return stream.node({ kind: 'literal', domain: 'decimal', value: token.value });
    case 'string':
      stream.next();
      return parseTrailingMembers(
        stream,
        stream.node({ kind: 'literal', domain: 'string', value: token.value }),
      );
    case 'punctuation':
      if (token.text === '(') {
        stream.next();
        const inner = parseExpression(stream);
        stream.expectPunctuation(')');
        return parseTrailingMembers(stream, inner);
      }
      if (token.text === '[') {
        stream.next();
        return parseTrailingMembers(
          stream,
          stream.node({ kind: 'list', items: parseListItems(stream) }),
        );
      }
      if (token.text === '$') {
        stream.next();
        const first = stream.expectIdentifier('an implicit binder name');
        const path = stream.node({ kind: 'path', path: `$${first}` }, token.offset);
        return parseTrailingMembers(stream, path, token.offset);
      }
      if (token.text === '=') {
        throw new ExpressionCompileError(
          'EXPR_PARSE_ERROR',
          token.offset,
          stream.isAtStart()
            ? 'a leading `=` is a spreadsheet formula marker, not Expr v1; delete it, because Expr takes the expression itself'
            : '`=` is equality between two operands; write `f_a = 2`',
          stream.isAtStart() ? [] : ['=='],
        );
      }
      throw stream.unexpected('expected an expression');
    case 'keyword':
      return parseTrailingMembers(stream, parseKeywordPrimary(stream, token.text));
    case 'identifier':
      stream.next();
      if (stream.atPunctuation('(')) {
        return parseTrailingMembers(stream, parseCall(stream, token));
      }
      return parseTrailingMembers(
        stream,
        stream.node({ kind: 'path', path: token.text }, token.offset),
        token.offset,
      );
    default:
      throw stream.unexpected('expected an expression');
  }
}

/**
 * Trailing `.name` segments of an expression.
 *
 * `lookup(t, [k]).col` reads a member of a record an expression produced. The closed AST has
 * no member node, so the form lowers to `member(<expr>, "col")`, which is the same record read
 * a path performs and the type checker can prove against the declared output columns.
 *
 * A closed-set method name with `(` is a call with the receiver as its first operand: `s.trim()`
 * is `trim(s)`. Every bare `.name` (including `.length`) stays a path segment on a path and a
 * `member` read on any other expression; postfix `.length` is lowered to `len` at typecheck time
 * when the receiver is a string or list, so a genuine record member named `length` is never
 * shadowed.
 */
function parseTrailingMembers(stream: TokenStream, base: ExprNode, pathOffset?: number): ExprNode {
  let node = base;
  for (;;) {
    if (!stream.atPunctuation('.')) return node;
    const segment = stream.peek(1);
    if (segment.kind !== 'identifier') return node;
    const builtin = METHOD_ALIASES.get(segment.text);
    const atCall = stream.peek(2).kind === 'punctuation' && stream.peek(2).text === '(';
    if (builtin !== undefined && atCall) {
      const dot = stream.next();
      stream.next();
      const args = parseArguments(stream, segment.text);
      node = stream.node({ kind: 'call', op: builtin, args: [node, ...args] }, dot.offset);
      continue;
    }
    if (atCall) {
      throw new ExpressionCompileError(
        'UNKNOWN_IDENTIFIER',
        segment.offset,
        `\`${segment.text}\` is not a method in Expr v1; read a member with a dot, as \`f_record.f_name\``,
        closestNames(segment.text, [...METHOD_ALIASES.keys()]),
      );
    }
    const dot = stream.next();
    stream.next();
    if (node.kind === 'path') {
      node = stream.node(
        { kind: 'path', path: `${node.path}.${segment.text}` },
        pathOffset ?? dot.offset,
      );
      continue;
    }
    const memberNode = stream.node(
      {
        kind: 'call',
        op: 'member',
        args: [node, stream.node({ kind: 'literal', domain: 'string', value: segment.text })],
      },
      dot.offset,
    );
    if (segment.text === 'length') stream.lengthProperties.add(memberNode);
    node = memberNode;
  }
}

function parseKeywordPrimary(stream: TokenStream, keyword: string): ExprNode {
  if (keyword === 'true' || keyword === 'false') {
    stream.next();
    return stream.node({ kind: 'literal', domain: 'boolean', value: keyword === 'true' });
  }
  if (keyword === 'null' || keyword === 'None' || keyword === 'nil') {
    stream.next();
    return stream.node({ kind: 'literal', domain: 'null', value: null });
  }
  if (keyword === 'decimal' || keyword === 'date' || keyword === 'instant') {
    stream.next();
    const token = stream.next();
    if (token.kind !== 'string') {
      const repair = typedLiteralRepair(stream, keyword, token);
      throw new ExpressionCompileError(
        'EXPR_PARSE_ERROR',
        token.offset,
        `\`${keyword}\` requires a quoted canonical spelling${repair === undefined ? '' : `; write \`${repair}\``}`,
        [],
        repair,
      );
    }
    return stream.node(typedScalarLiteral(keyword, token.value, token.offset));
  }
  if (keyword === 'money') {
    stream.next();
    // A parenthesised call is the spelling a host language's helper function has: name the two
    // literal forms rather than the `{` production the parser expected, because the author's
    // mistake is the whole shape, not the character here.
    if (stream.atPunctuation('(')) {
      const paren = stream.next();
      throw new ExpressionCompileError(
        'EXPR_PARSE_ERROR',
        paren.offset,
        'a money literal is `money "35.00" "AUD"`, or `money {"minor": "3500", "currency": "AUD", "scale": 2}`',
      );
    }
    // `money "5000.00" "AUD"` is the literal form; `money { ... }` is the wire object. The
    // first token after the keyword decides which production applies.
    return stream.peek().kind === 'string' ? parseMoneySpelling(stream) : parseMoneyLiteral(stream);
  }
  if (keyword === 'if') {
    const keywordToken = stream.next();
    // A bare `if` ends a comprehension's value projection and introduces its filter
    // so it is only the conditional form when a call follows.
    if (!stream.atPunctuation('(')) {
      throw new ExpressionCompileError(
        'EXPR_PARSE_ERROR',
        keywordToken.offset,
        '`if` is the conditional form `if(condition, then, else)`',
      );
    }
    const args = parseArguments(stream, 'if');
    if (args.length !== 3) {
      throw new ExpressionCompileError(
        'EXPR_PARSE_ERROR',
        keywordToken.offset,
        `\`if\` takes exactly three arguments, found ${String(args.length)}`,
      );
    }
    const [condition, thenNode, elseNode] = args;
    if (condition === undefined || thenNode === undefined || elseNode === undefined) {
      throw new ExpressionCompileError(
        'EXPR_PARSE_ERROR',
        keywordToken.offset,
        '`if` takes exactly three arguments',
      );
    }
    return stream.node({ kind: 'if', args: [condition, thenNode, elseNode] });
  }
  if (keyword === 'in' && stream.peek(1).kind === 'punctuation' && stream.peek(1).text === '(') {
    throw new ExpressionCompileError(
      'UNKNOWN_IDENTIFIER',
      stream.peek().offset,
      '`in` is an infix operator; write `x in xs`',
      [],
    );
  }
  throw stream.unexpected('expected an expression');
}

/**
 * The canonical spelling a typed literal most likely meant, when the shape is certain.
 *
 * `decimal 1.5` states the value without the quotes the grammar requires; `date("2026-01-01")`
 * borrows a host language's call syntax. Both are repaired from tokens the parser already read,
 * so the sentence names the exact text to write rather than the shape alone. Any other following
 * token keeps the original refusal, because a wrong example is worse than none.
 */
function typedLiteralRepair(
  stream: TokenStream,
  keyword: string,
  token: Token,
): string | undefined {
  if (keyword === 'decimal') {
    if (token.kind === 'integer') return `decimal "${token.text}"`;
    if (token.kind === 'decimal') return `decimal "${token.value}"`;
  }
  if (token.kind === 'punctuation' && token.text === '(') {
    const value = stream.peek();
    const close = stream.peek(1);
    if (value.kind === 'string' && close.kind === 'punctuation' && close.text === ')') {
      return `${keyword} ${spellStringLiteral(value.value)}`;
    }
  }
  return undefined;
}

function parseArguments(stream: TokenStream, name: string): readonly ExprNode[] {
  stream.expectPunctuation('(');
  if (stream.eatPunctuation(')')) return [];
  const args: ExprNode[] = [];
  for (;;) {
    args.push(parseExpression(stream));
    if (stream.eatPunctuation(')')) return args;
    if (stream.atPunctuation(':')) {
      // A comprehension fed to a name outside the aggregate set would otherwise surface as
      // "expected )", which names the token rather than the form. Name both instead.
      const token = stream.peek();
      throw new ExpressionCompileError(
        'EXPR_PARSE_ERROR',
        token.offset,
        `\`${name}\` takes no comprehension; ${comprehensionRepair()}`,
      );
    }
    stream.expectPunctuation(',');
    if (name === 'if' && args.length >= 3) {
      throw stream.unexpected('`if` takes exactly three arguments');
    }
  }
}

function parseListItems(stream: TokenStream): readonly ExprNode[] {
  if (stream.eatPunctuation(']')) return [];
  const items: ExprNode[] = [];
  for (;;) {
    items.push(parseExpression(stream));
    if (stream.eatPunctuation(']')) return items;
    stream.expectPunctuation(',');
  }
}

function parseCall(stream: TokenStream, token: Token & { kind: 'identifier' }): ExprNode {
  const name = token.text;
  const connective = CONNECTIVE_CALLS.get(name.toUpperCase());
  if (connective !== undefined) {
    const args = parseArguments(stream, name);
    const expected = connective === 'not' ? 1 : 2;
    if (args.length !== expected) {
      throw new ExpressionCompileError(
        'EXPR_PARSE_ERROR',
        token.offset,
        `\`${name}\` takes ${String(expected)} argument${expected === 1 ? '' : 's'}, found ${String(args.length)}`,
      );
    }
    if (connective === 'not') {
      const [only] = args;
      if (only === undefined) {
        throw new ExpressionCompileError(
          'EXPR_PARSE_ERROR',
          token.offset,
          '`NOT` requires one operand',
        );
      }
      return stream.node({ kind: 'not', args: [only] }, token.offset);
    }
    const [left, right] = args;
    if (left === undefined || right === undefined) {
      throw new ExpressionCompileError(
        'EXPR_PARSE_ERROR',
        token.offset,
        `\`${name}\` takes two operands`,
      );
    }
    return stream.node({ kind: connective, args: [left, right] }, token.offset);
  }

  if (!isBuiltinOperator(name)) {
    const removed = REMOVED_BUILTINS[name];
    if (removed !== undefined) {
      throw new ExpressionCompileError(
        'UNKNOWN_IDENTIFIER',
        token.offset,
        `\`${name}\` was removed from Expr v1; write ${removed}`,
      );
    }
    const familiar = familiarCallRefusal(stream, token);
    if (familiar !== undefined) throw familiar;
    throw new ExpressionCompileError(
      'UNKNOWN_IDENTIFIER',
      token.offset,
      `\`${boundedDiagnosticLabel(name)}\` is not a built-in of Expr v1`,
      [...new Set([...closestNames(name, [...BUILTIN_NAMES]), ...spreadsheetSuggestions(name)])],
    );
  }
  // Only an authored call is recorded: `x.y` and `lookup(t, [k]).col` lower to the same AST op
  // without passing here, and those are the source forms the deprecation recommends.
  if (DEPRECATED_BUILTINS.some((entry) => entry.name === name)) {
    stream.noteDeprecated(name, token.offset);
  }
  if (isAggregateBuiltin(name)) {
    return stream.node(
      { kind: 'call', op: name, args: parseAggregateArguments(stream, name) },
      token.offset,
    );
  }
  return stream.node({ kind: 'call', op: name, args: parseArguments(stream, name) }, token.offset);
}

/** The spreadsheet connective calls and the node each one produces. */
const CONNECTIVE_CALLS: ReadonlyMap<string, 'and' | 'or' | 'not'> = new Map([
  ['AND', 'and'],
  ['OR', 'or'],
  ['NOT', 'not'],
]);

/**
 * The refusal for a call spelled the way Excel or Visual Basic spells an emptiness test.
 *
 * `AND`, `OR` and `NOT` are accepted as their connectives, so only `is_empty` remains: it names
 * `empty` and `absent`, because "no content" and "was never captured" are two different readings
 * and the author may mean either. `len(...) == 0` agrees with `empty` on text and lists.
 */
function familiarCallRefusal(
  stream: TokenStream,
  token: Token & { kind: 'identifier' },
): ExpressionCompileError | undefined {
  const name = token.text;
  if (name.toLowerCase() !== 'is_empty') return undefined;
  const args = parseArguments(stream, name);
  const [arg] = args;
  const source = args.length === 1 && arg !== undefined ? spellSource(arg) : undefined;
  if (source === undefined) return undefined;
  return new ExpressionCompileError(
    'UNKNOWN_IDENTIFIER',
    token.offset,
    `\`${name}\` is not an Expr v1 built-in; write \`empty(${source})\` for "no content", or \`absent(${source})\` for "was never captured"`,
  );
}

/**
 * An aggregate's arguments are either ordinary expressions or one comprehension,
 * A comprehension is recognised by its binder and the `:` that fixes
 * its body, so `x in xs` without a body stays the comparison it looks like.
 */
function parseAggregateArguments(stream: TokenStream, name: BuiltinOperator): readonly ExprNode[] {
  stream.expectPunctuation('(');
  if (stream.eatPunctuation(')')) return [];
  const args: ExprNode[] = [];
  for (;;) {
    args.push(atComprehension(stream) ? parseComprehension(stream, name) : parseExpression(stream));
    if (stream.eatPunctuation(')')) return args;
    stream.expectPunctuation(',');
  }
}

function atComprehension(stream: TokenStream): boolean {
  const binder = stream.peek();
  if (binder.kind !== 'identifier') return false;
  if (!stream.keywordAt(1, 'in')) return false;
  return hasTopLevelColon(stream);
}

/**
 * Whether a `:` follows before the argument ends, ignoring separators inside brackets and
 * colons that close a `?` in a ternary conditional.
 */
function hasTopLevelColon(stream: TokenStream): boolean {
  let depth = 0;
  let ternaryDepth = 0;
  for (let offset = 0; ; offset += 1) {
    const token = stream.peek(offset);
    if (token.kind === 'eof') return false;
    if (token.kind === 'punctuation') {
      if (token.text === '(' || token.text === '[' || token.text === '{') depth += 1;
      else if (token.text === ')' || token.text === ']' || token.text === '}') {
        if (depth === 0) return false;
        depth -= 1;
      } else if (depth === 0) {
        if (token.text === ',') return false;
        if (token.text === '?') ternaryDepth += 1;
        else if (token.text === ':') {
          if (ternaryDepth === 0) return true;
          ternaryDepth -= 1;
        }
      }
    }
  }
}

function parseComprehension(stream: TokenStream, name: BuiltinOperator): ExprNode {
  const binderToken = stream.next();
  const binder = binderToken.text;
  if (stream.hasBinder(binder)) {
    throw new ExpressionCompileError(
      'EXPR_PARSE_ERROR',
      binderToken.offset,
      `binder \`${binder}\` shadows an enclosing binder; give this one a different name`,
    );
  }
  stream.next();
  const source = parseExpression(stream);
  stream.expectPunctuation(':');
  stream.pushBinder(binder);
  try {
    const body = parseExpression(stream);
    const predicate = stream.eatKeyword('if') ? parseExpression(stream) : undefined;
    if (PREDICATE_AGGREGATES.has(name)) {
      if (predicate !== undefined) {
        throw new ExpressionCompileError(
          'EXPR_PARSE_ERROR',
          binderToken.offset,
          `\`${name}\` already answers yes or no for each row, so its comprehension takes no \`if\` clause; write \`${name}(r in xs: condition)\``,
        );
      }
      return stream.node({
        kind: 'comprehension',
        binder: { name: binder },
        source,
        predicate: body,
      });
    }
    if (!PROJECTION_AGGREGATES.has(name)) {
      throw new ExpressionCompileError(
        'EXPR_PARSE_ERROR',
        binderToken.offset,
        `a comprehension belongs only inside an aggregate call such as \`sum(r in rows: r.amount)\``,
      );
    }
    return stream.node({
      kind: 'comprehension',
      binder: { name: binder },
      source,
      valueExpr: body,
      ...(predicate === undefined ? {} : { predicate }),
    });
  } finally {
    stream.popBinder();
  }
}
