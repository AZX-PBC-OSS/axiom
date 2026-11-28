import { DECIMAL_TEXT_PATTERN, assertNever, isRecord, toMoneyValue } from '@azx-pbc/axiom-runtime';
import type {
  ArithmeticOperator,
  CallNode,
  CompareNode,
  ComprehensionNode,
  ExprNode,
  IfNode,
  ListNode,
  LiteralNode,
  NotNode,
  PathNode,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { EXPR_RESERVED_WORDS } from '../lexer.js';
import { isAggregateBuiltin } from '../parse/aggregates.js';
import { MAX_AST_NODES } from '../parse/budget.js';

/**
 * The one AST-to-source authority of Expr v1.
 *
 * The printer is the parser's inverse, not a formatter: it emits the canonical spelling of the
 * tree so that re-reading the text yields *the same AST*, never merely an equivalent one.
 * Operand order and nesting are preserved (`and(and(a, b), c)` keeps its inner connective),
 * every form below the operand's precedence is parenthesised, and a one-argument `-` call stays
 * `-(1)` instead of folding into the negative literal `-1`.
 *
 * The printer does not enumerate what it can write. It spells the tree, re-parses its own output
 * and compares the two structurally, so representability is derived from the parser: a node with
 * no source form — a comprehension outside an aggregate's argument list, a `media_ref` literal, a
 * path segment that is a reserved word, a tree the writer can spell but the parser reads
 * differently — comes back as a tagged refusal with a code and a detail, and never as lossy source.
 *
 * The walk recurses, so it is entered only after two iterative passes: a shape pass that refuses
 * a malformed hand-built node — a hole, a missing operand list, an unknown kind — before any walk
 * dereferences a member, and the expression budget that keeps the recursion inside the host stack.
 * A tree no parser produced is therefore a tagged refusal at either pass, never a `TypeError` or a
 * stack overflow. The emitted *text* has its own budget, so the printer also measures what it
 * wrote. A decimal is two tokens in its canonical typed form (`decimal "1.5"`) and one in the
 * untyped form the lexer also reads (`1.5`), so a text past the source budget is retried with the
 * shorter spelling where it reads back as the same value; a text still past the budget is refused
 * as `printed_budget_exceeded`, never reported as a parser failure.
 */

/** Why an AST has no source the parser reads back as the same tree. */
export type PrintRefusal =
  | 'root_comprehension'
  | 'singleton_connective'
  | 'unsupported_literal_domain'
  | 'reserved_path_segment'
  | 'printed_budget_exceeded'
  | 'self_check_failed';

/** The canonical source of an AST, or the refusal that stopped the printer. */
export type PrintResult =
  | { readonly ok: true; readonly source: string }
  | { readonly ok: false; readonly reason: PrintRefusal; readonly detail: string };

export type Failure = Extract<PrintResult, { readonly ok: false }>;

/** The source one node spells. Verification happens once, in `printExpr`. */
export type Spelling =
  | {
      readonly source: string;
    }
  | Failure;

/**
 * How a decimal literal is spelled. The typed form is canonical; the untyped form is the
 * one-token spelling the lexer also accepts for the same value, and is used only on the retry
 * that an over-budget canonical text forces.
 */
export type DecimalSpelling = 'typed' | 'untyped';

const CONNECTIVE_LEVEL = {
  and: 'conjunction',
  or: 'disjunction',
  coalesce: 'coalesce',
} as const satisfies Record<'and' | 'or' | 'coalesce', Precedence>;

const CONNECTIVE_TEXT = {
  and: 'and',
  or: 'or',
  coalesce: '??',
} as const satisfies Record<'and' | 'or' | 'coalesce', string>;

/**
 * The ladder of `[EXPR-4.1.1]`, lowest first, as the numbers an operand check compares. It is
 * the parser's descent read backwards: the root production is the lowest rung.
 */
type Precedence =
  | 'coalesce'
  | 'disjunction'
  | 'conjunction'
  | 'comparison'
  | 'additive'
  | 'multiplicative'
  | 'unary'
  | 'primary';

const PRECEDENCE = {
  coalesce: 1,
  disjunction: 2,
  conjunction: 3,
  comparison: 4,
  additive: 5,
  multiplicative: 6,
  unary: 7,
  primary: 8,
} as const satisfies Record<Precedence, number>;

/**
 * The source one parsed node spells, without the self-check `printExpr` runs.
 *
 * A refusal is building a sentence about the tree it already parsed, so the tree is known to have
 * a source form: this is the spelling walk alone, and `undefined` means only that the node has no
 * canonical source (a comprehension outside an aggregate, a reserved path segment). A caller that
 * has no source to offer must then keep its plain refusal rather than invent a wrong repair.
 */
export function spellSource(node: ExprNode): string | undefined {
  const malformed = shapeRefusal(node);
  if (malformed !== undefined) return undefined;
  const spelled = spell(node, 'typed');
  return 'source' in spelled ? spelled.source : undefined;
}

/** One string literal in the language's own canonical spelling, for a repair sentence. */
export function spellStringLiteral(text: string): string {
  return spellString(text);
}

/** Every node kind the closed AST declares; a new kind fails typecheck until it is listed. */
const EXPRESSION_KIND_TABLE = {
  literal: true,
  path: true,
  list: true,
  and: true,
  or: true,
  not: true,
  compare: true,
  if: true,
  coalesce: true,
  call: true,
  comprehension: true,
} as const satisfies Record<ExprNode['kind'], true>;

const EXPRESSION_KINDS: ReadonlySet<string> = new Set(Object.keys(EXPRESSION_KIND_TABLE));

/** Every literal domain `spellLiteral` has an arm for; a new domain fails typecheck until listed. */
const LITERAL_DOMAIN_TABLE = {
  string: true,
  boolean: true,
  integer: true,
  decimal: true,
  money: true,
  date: true,
  instant: true,
  time: true,
  media_ref: true,
  signature_ref: true,
  timeslot: true,
  quantity: true,
  duration: true,
  address: true,
  coordinate: true,
  record: true,
  array: true,
  null: true,
} as const satisfies Record<LiteralNode['domain'], true>;

const LITERAL_DOMAINS: ReadonlySet<string> = new Set(Object.keys(LITERAL_DOMAIN_TABLE));

/** Whether `value` is an object whose `kind` is one of the closed AST's node kinds. */
function hasExpressionKind(value: unknown): boolean {
  return (
    isRecord(value) && typeof value['kind'] === 'string' && EXPRESSION_KINDS.has(value['kind'])
  );
}

/**
 * The iterative state of the shape walk: the nodes still to inspect and how many have been
 * inspected. The count lives here so the walk enforces the same node bound the budget walk does,
 * which is also what stops a cyclic hand-built tree from spinning.
 */
interface ShapeState {
  readonly pending: unknown[];
  inspected: number;
}

/**
 * The refusal for the first node whose shallow shape cannot be spelled, or `undefined` when every
 * node in the tree can. The walk is iterative and validates only what the spelling walk will
 * dereference: an object, a known node kind, a literal's known domain, a path's text, a call's
 * operator, a comprehension's binder and source, and — for every operand list — a dense array of
 * expression nodes. A hole or a missing member is refused here, before `checkExpressionBudget`
 * reads `undefined.kind` or `join` reads a hole.
 *
 * It runs before the budget walk because that walk also dereferences every child, and before the
 * spelling walk because that walk recurses; a shape refusal is therefore a tagged outcome rather
 * than a `TypeError` escaping a function documented never to raise.
 */
export function shapeRefusal(root: unknown): Failure | undefined {
  const state: ShapeState = { pending: [root], inspected: 0 };
  while (state.pending.length > 0) {
    state.inspected += 1;
    if (state.inspected > MAX_AST_NODES) return nodeBudgetRefusal();
    const refusal = inspectNode(state.pending.pop(), state);
    if (refusal !== undefined) return refusal;
  }
  return undefined;
}

function nodeBudgetRefusal(): Failure {
  return unreproducible(`the expression exceeds the ${String(MAX_AST_NODES)}-node AST budget`);
}

function inspectNode(node: unknown, state: ShapeState): Failure | undefined {
  if (!isRecord(node)) return unreproducible('an expression node must be an object');
  const kind = node['kind'];
  if (typeof kind !== 'string') {
    return unreproducible('an expression node must declare a string kind');
  }
  switch (kind) {
    case 'literal': {
      const domain = node['domain'];
      return typeof domain === 'string' && LITERAL_DOMAINS.has(domain)
        ? undefined
        : unreproducible(`\`${String(domain)}\` is not a literal domain`);
    }
    case 'path':
      return typeof node['path'] === 'string'
        ? undefined
        : unreproducible('a path node must declare its text');
    case 'list':
      return collectChildren(node['items'], 'items', 'a list', state);
    case 'and':
    case 'or':
    case 'coalesce':
      // The count stays `spellConnective`'s answer, so a one-operand fold keeps its own refusal.
      return collectChildren(node['args'], 'args', `\`${kind}\``, state);
    case 'compare':
      if (typeof node['op'] !== 'string') {
        return unreproducible('a comparison node must declare a string operator');
      }
      return collectFixed(node, 'compare', 2, state);
    case 'not':
      return collectFixed(node, 'not', 1, state);
    case 'if':
      return collectFixed(node, 'if', 3, state);
    case 'call':
      if (typeof node['op'] !== 'string') {
        return unreproducible('a call node must declare a string operator');
      }
      return collectChildren(node['args'], 'args', `\`${node['op']}\``, state);
    case 'comprehension':
      return collectComprehension(node, state);
    default:
      return unreproducible(`\`${kind}\` is not an expression node kind`);
  }
}

function collectChildren(
  value: unknown,
  member: string,
  owner: string,
  state: ShapeState,
): Failure | undefined {
  if (!Array.isArray(value)) {
    return unreproducible(`${owner} must declare an \`${member}\` array`);
  }
  const entries: readonly unknown[] = value;
  return collectEntries(entries, member, owner, state);
}

function collectFixed(
  node: Record<string, unknown>,
  kind: 'compare' | 'not' | 'if',
  expected: number,
  state: ShapeState,
): Failure | undefined {
  const value = node['args'];
  if (!Array.isArray(value)) {
    return unreproducible(`\`${kind}\` must declare an \`args\` array`);
  }
  if (value.length !== expected) return malformedArity(kind, value.length, expected);
  const entries: readonly unknown[] = value;
  return collectEntries(entries, 'args', `\`${kind}\``, state);
}

function collectEntries(
  entries: readonly unknown[],
  member: string,
  owner: string,
  state: ShapeState,
): Failure | undefined {
  // Inspected plus queued plus this batch may not exceed the node budget. Checking before pushing
  // keeps a hostile fan-out from growing the queue, and the same count decides the same bound the
  // budget walk would report.
  if (state.inspected + state.pending.length + entries.length > MAX_AST_NODES) {
    return nodeBudgetRefusal();
  }
  // A sparse array's holes are skipped by `map` and `every`; counting up and testing each index
  // refuses a hole and a present `undefined` before either walk can read them.
  for (let index = 0; index < entries.length; index += 1) {
    const child = entries[index];
    if (!hasExpressionKind(child)) {
      return unreproducible(`${owner} \`${member}\`[${String(index)}] is not an expression node`);
    }
    state.pending.push(child);
  }
  return undefined;
}

function collectComprehension(
  node: Record<string, unknown>,
  state: ShapeState,
): Failure | undefined {
  const binder = node['binder'];
  if (!isRecord(binder) || typeof binder['name'] !== 'string') {
    return unreproducible('a comprehension must declare a binder with a string name');
  }
  const source = node['source'];
  if (!hasExpressionKind(source)) {
    return unreproducible('a comprehension must declare a source expression');
  }
  const value = node['valueExpr'];
  if (value !== undefined && !hasExpressionKind(value)) {
    return unreproducible('a comprehension `valueExpr` must be an expression node');
  }
  const predicate = node['predicate'];
  if (predicate !== undefined && !hasExpressionKind(predicate)) {
    return unreproducible('a comprehension `predicate` must be an expression node');
  }
  const children: unknown[] = [source];
  if (value !== undefined) children.push(value);
  if (predicate !== undefined) children.push(predicate);
  if (state.inspected + state.pending.length + children.length > MAX_AST_NODES) {
    return nodeBudgetRefusal();
  }
  state.pending.push(...children);
  return undefined;
}

/** Spells one node, or reports why the walk cannot continue. */
export function spell(node: ExprNode, decimals: DecimalSpelling): Spelling {
  switch (node.kind) {
    case 'literal':
      return spellLiteral(node, decimals);
    case 'path':
      return spellPath(node);
    case 'list':
      return spellList(node, decimals);
    case 'not':
      return spellNot(node, decimals);
    case 'and':
    case 'or':
    case 'coalesce':
      return spellConnective(node.kind, node.args, decimals);
    case 'compare':
      return spellCompare(node, decimals);
    case 'if':
      return spellIf(node, decimals);
    case 'call':
      return spellCall(node, decimals);
    case 'comprehension':
      // `[EXPR-3.1.2]` places a comprehension only in an aggregate's argument list, which
      // `spellCall` handles; every other position has no production to spell it with.
      return refusal(
        'root_comprehension',
        'a comprehension is only an argument of an aggregate built-in, so it has no source form here',
      );
    default:
      return assertNever(node);
  }
}

function precedenceOf(node: ExprNode): Precedence {
  switch (node.kind) {
    case 'coalesce':
      return 'coalesce';
    case 'or':
      return 'disjunction';
    case 'and':
      return 'conjunction';
    case 'compare':
      return 'comparison';
    case 'not':
      return 'unary';
    case 'call':
      switch (node.op) {
        case '+':
        case '-':
          return node.op === '-' && node.args.length === 1 ? 'unary' : 'additive';
        case '*':
        case '/':
        case '%':
        case '//':
          return 'multiplicative';
        default:
          return 'primary';
      }
    case 'literal':
    case 'path':
    case 'list':
    case 'if':
    case 'comprehension':
      return 'primary';
    default:
      return assertNever(node);
  }
}

/**
 * Spells an operand of a form at `level`. `tieNeedsParens` states the form's associativity: a
 * left-associative chain and a non-associative comparison both re-read an equal-precedence child
 * as part of themselves, so only a strictly higher child may be written bare.
 */
function spellOperand(
  node: ExprNode,
  level: Precedence,
  tieNeedsParens: boolean,
  decimals: DecimalSpelling,
): Spelling {
  const inner = spell(node, decimals);
  if (!('source' in inner)) return inner;
  const own = PRECEDENCE[precedenceOf(node)];
  const outer = PRECEDENCE[level];
  if (own > outer || (own === outer && !tieNeedsParens)) return inner;
  return spelled(`(${inner.source})`);
}

/** Spells every part and joins the sources with `separator`, or reports the first failure. */
function join(parts: readonly Spelling[], separator: string): Spelling {
  const sources: string[] = [];
  for (const part of parts) {
    if (!('source' in part)) return part;
    sources.push(part.source);
  }
  return spelled(sources.join(separator));
}

function spellChain(
  args: readonly ExprNode[],
  level: Precedence,
  separator: string,
  decimals: DecimalSpelling,
): Spelling {
  return join(
    args.map((arg) => spellOperand(arg, level, true, decimals)),
    separator,
  );
}

function spellConnective(
  kind: 'and' | 'or' | 'coalesce',
  args: readonly ExprNode[],
  decimals: DecimalSpelling,
): Spelling {
  if (args.length < 2) {
    return refusal(
      'singleton_connective',
      `\`${kind}\` folds ${String(args.length)} operand(s), and the grammar has no form below two`,
    );
  }
  return spellChain(args, CONNECTIVE_LEVEL[kind], ` ${CONNECTIVE_TEXT[kind]} `, decimals);
}

function spellCompare(node: CompareNode, decimals: DecimalSpelling): Spelling {
  const [left, right] = node.args;
  return join(
    [
      spellOperand(left, 'comparison', true, decimals),
      spellOperand(right, 'comparison', true, decimals),
    ],
    ` ${node.op} `,
  );
}

function spellNot(node: NotNode, decimals: DecimalSpelling): Spelling {
  const [operand] = node.args;
  const inner = spellOperand(operand, 'unary', false, decimals);
  if (!('source' in inner)) return inner;
  return spelled(`not ${inner.source}`);
}

function spellIf(node: IfNode, decimals: DecimalSpelling): Spelling {
  // `if`'s operands are whole expressions up to the comma, so none of them needs parentheses.
  const [condition, thenExpr, elseExpr] = node.args;
  const operands = join(
    [spell(condition, decimals), spell(thenExpr, decimals), spell(elseExpr, decimals)],
    ', ',
  );
  if (!('source' in operands)) return operands;
  return spelled(`if(${operands.source})`);
}

function spellList(node: ListNode, decimals: DecimalSpelling): Spelling {
  const items = join(
    node.items.map((item) => spell(item, decimals)),
    ', ',
  );
  if (!('source' in items)) return items;
  return spelled(`[${items.source}]`);
}

function spellCall(node: CallNode, decimals: DecimalSpelling): Spelling {
  const { op, args } = node;
  if (op === '+' || op === '-' || op === '*' || op === '/' || op === '%' || op === '//') {
    return spellArithmetic(op, args, decimals);
  }
  if (op === 'member') return spellMember(args, decimals);
  const operands = join(
    args.map((arg) =>
      arg.kind === 'comprehension' && isAggregateBuiltin(op)
        ? spellComprehension(arg, decimals)
        : spell(arg, decimals),
    ),
    ', ',
  );
  if (!('source' in operands)) return operands;
  return spelled(`${op}(${operands.source})`);
}

/**
 * `member(base, "name")` back to `base.name`, the form an author wrote.
 *
 * The sugar is printed only where it re-reads as the same call: a call or conditional base
 * is a primary, and the name is an identifier. A path or any other base keeps the call form,
 * because `f_x.name` would parse as one path rather than a member read.
 */
function spellMember(args: readonly ExprNode[], decimals: DecimalSpelling): Spelling {
  const [base, name] = args;
  if (
    base === undefined ||
    name === undefined ||
    name.kind !== 'literal' ||
    typeof name.value !== 'string' ||
    !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name.value) ||
    !(
      base.kind === 'if' ||
      (base.kind === 'call' &&
        base.op !== '+' &&
        base.op !== '-' &&
        base.op !== '*' &&
        base.op !== '/' &&
        base.op !== '%' &&
        base.op !== '//')
    )
  ) {
    return spellCallArguments('member', args, decimals);
  }
  const inner = spell(base, decimals);
  return 'source' in inner ? spelled(`${inner.source}.${name.value}`) : inner;
}

function spellCallArguments(
  op: string,
  args: readonly ExprNode[],
  decimals: DecimalSpelling,
): Spelling {
  const operands = join(
    args.map((arg) =>
      arg.kind === 'comprehension' && isAggregateBuiltin(op)
        ? spellComprehension(arg, decimals)
        : spell(arg, decimals),
    ),
    ', ',
  );
  return 'source' in operands ? spelled(`${op}(${operands.source})`) : operands;
}

function spellArithmetic(
  op: ArithmeticOperator,
  args: readonly ExprNode[],
  decimals: DecimalSpelling,
): Spelling {
  const [left, right] = args;
  if (left === undefined) return unreproducible(`\`${op}\` carries no operand`);
  if (op === '-' && args.length === 1) return spellNegation(left, decimals);
  if ((op === '/' || op === '%' || op === '//') && right !== undefined && args.length === 2) {
    // Division is binary and left-associative: a tie on the left is the chain itself
    // (`a / b / c` *is* `(a / b) / c`), while a tie on the right needs its parentheses.
    return join(
      [
        spellOperand(left, 'multiplicative', false, decimals),
        spellOperand(right, 'multiplicative', true, decimals),
      ],
      ` ${op} `,
    );
  }
  if (op === '-' && right !== undefined && args.length === 2) {
    // Subtraction is binary and left-associative, so a tie on the left is the chain itself
    // (`a - b - c` *is* `(a - b) - c`) while a tie on the right needs its parentheses.
    return join(
      [
        spellOperand(left, 'additive', false, decimals),
        spellOperand(right, 'additive', true, decimals),
      ],
      ' - ',
    );
  }
  return spellChain(args, op === '*' ? 'multiplicative' : 'additive', ` ${op} `, decimals);
}

function spellNegation(operand: ExprNode, decimals: DecimalSpelling): Spelling {
  const inner = spellOperand(operand, 'unary', false, decimals);
  if (!('source' in inner)) return inner;
  // `-1` and `-1.5` fold into a negative literal, so a numeric literal operand keeps its
  // parentheses and the call stays a call of arity one.
  const folds =
    operand.kind === 'literal' && (operand.domain === 'integer' || operand.domain === 'decimal');
  return spelled(folds ? `-(${inner.source})` : `-${inner.source}`);
}

function spellComprehension(node: ComprehensionNode, decimals: DecimalSpelling): Spelling {
  const source = spell(node.source, decimals);
  if (!('source' in source)) return source;
  const value = node.valueExpr === undefined ? undefined : spell(node.valueExpr, decimals);
  if (value !== undefined && !('source' in value)) return value;
  const predicate = node.predicate === undefined ? undefined : spell(node.predicate, decimals);
  if (predicate !== undefined && !('source' in predicate)) return predicate;

  const valueSource = sourceOf(value);
  const predicateSource = sourceOf(predicate);
  const body = valueSource ?? predicateSource;
  if (body === undefined) {
    return unreproducible(
      `binder \`${node.binder.name}\` declares neither a value nor a predicate, so it has no body`,
    );
  }
  // A value projection's filter follows its body; a predicate aggregate has one body that is
  // already the predicate, so only a `valueExpr` carries the `if` clause.
  const filter =
    valueSource === undefined || predicateSource === undefined ? '' : ` if ${predicateSource}`;
  return spelled(`${node.binder.name} in ${source.source}: ${body}${filter}`);
}

function spellPath(node: PathNode): Spelling {
  const body = node.path.startsWith('$') ? node.path.slice(1) : node.path;
  const reserved = body.split('.').find((segment) => EXPR_RESERVED_WORDS.has(segment));
  if (reserved !== undefined) {
    return refusal(
      'reserved_path_segment',
      `\`${reserved}\` is a reserved word, so \`${node.path}\` has no source spelling`,
    );
  }
  return spelled(node.path);
}

function spellLiteral(node: LiteralNode, decimals: DecimalSpelling): Spelling {
  const { domain, value } = node;
  switch (domain) {
    case 'integer':
      return typeof value === 'number' && Number.isSafeInteger(value)
        ? spelled(String(value))
        : unreproducible('an integer literal must hold a canonical integer');
    case 'decimal':
      return typeof value === 'string'
        ? spellDecimal(value, decimals)
        : unreproducible('a decimal literal must hold its canonical text');
    case 'string':
      return typeof value === 'string'
        ? spelled(spellString(value))
        : unreproducible('a string literal must hold text');
    case 'boolean':
      return typeof value === 'boolean'
        ? spelled(value ? 'true' : 'false')
        : unreproducible('a boolean literal must hold a boolean');
    case 'null':
      return value === null ? spelled('null') : unreproducible('a null literal must hold null');
    case 'date':
      return typeof value === 'string'
        ? spelled(`date ${spellString(value)}`)
        : unreproducible('a date literal must hold its canonical text');
    case 'instant':
      return typeof value === 'string'
        ? spelled(`instant ${spellString(value)}`)
        : unreproducible('an instant literal must hold its canonical text');
    case 'money':
      return spellMoney(value);
    case 'media_ref':
    case 'signature_ref':
    case 'timeslot':
    case 'quantity':
    case 'time':
    case 'duration':
    case 'address':
    case 'coordinate':
    case 'record':
    case 'array':
      return refusal('unsupported_literal_domain', `\`${domain}\` has no Expr v1 literal syntax`);
    default:
      return assertNever(domain);
  }
}

/**
 * A canonical decimal the lexer reads back as the same value *without* the `decimal` keyword and
 * with fewer tokens: a positive value with a fractional part. The runtime's pattern rules out a
 * leading zero, an exponent and a trailing fractional zero; a whole value (`0`, `1`) is excluded
 * because the untyped token is then an integer, a different value, and a negative value (`-1.5`)
 * costs the same two tokens with or without its suffix, so it keeps the canonical typed spelling.
 * A decimal that cannot take the shorter form is refused when the typed text does not fit the
 * source budget.
 */
function isUntypedDecimal(value: string): boolean {
  return !value.startsWith('-') && DECIMAL_TEXT_PATTERN.test(value) && value.includes('.');
}

function spellDecimal(value: string, decimals: DecimalSpelling): Spelling {
  if (decimals === 'untyped' && isUntypedDecimal(value)) return spelled(value);
  return spelled(`decimal ${spellString(value)}`);
}

/** A node whose operand count has no production, which no spelling can repair. */
function malformedArity(kind: 'if' | 'compare' | 'not', arity: number, expected: number): Failure {
  return unreproducible(
    `\`${kind}\` carries ${String(arity)} operand(s) where the grammar has ${String(expected)}`,
  );
}

function spellMoney(value: WireValue): Spelling {
  if (!isRecord(value)) return unreproducible('a money literal must hold a money record');
  try {
    const money = toMoneyValue(value);
    return spelled(
      `money { "minor": ${spellString(money.minor)}, "currency": ${spellString(money.currency)}, "scale": ${String(money.scale)} }`,
    );
  } catch (error) {
    return unreproducible(`a money literal must hold a money record: ${messageOf(error)}`);
  }
}

/**
 * A string literal in the language's own spelling: the quote and the backslash, the three named
 * whitespace escapes, and a `\u{...}` escape for every control code and lone surrogate so the text
 * stays readable. A surrogate that is not a Unicode scalar value survives the escape only as a
 * parser refusal, which the self-check reports rather than emitting text nobody can read back.
 */
/**
 * One string value as a double-quoted literal.
 *
 * `'…'` is an accepted alternate spelling, but the printer emits one deterministic form:
 * a canonical report compares bytes, and preserving the author's quote style would make two
 * equal expressions print differently. A `'` needs no escape inside double quotes, so the
 * canonical form is the shorter one for the case that matters.
 */
function spellString(text: string): string {
  let body = '';
  for (const character of text) body += spellCharacter(character);
  return `"${body}"`;
}

function spellCharacter(character: string): string {
  switch (character) {
    case '"':
      return '\\"';
    case '\\':
      return '\\\\';
    case '\n':
      return '\\n';
    case '\r':
      return '\\r';
    case '\t':
      return '\\t';
    default: {
      const code = character.codePointAt(0);
      if (code === undefined) return character;
      const loneSurrogate = character.length === 1 && code >= 0xd800 && code <= 0xdfff;
      if (code < 0x20 || code === 0x7f || loneSurrogate) return `\\u{${code.toString(16)}}`;
      return character;
    }
  }
}

function sourceOf(spelling: Spelling | undefined): string | undefined {
  return spelling !== undefined && 'source' in spelling ? spelling.source : undefined;
}

function spelled(source: string): Spelling {
  return { source };
}

export function refusal(reason: PrintRefusal, detail: string): Failure {
  return { ok: false, reason, detail };
}

/** A node the walk can spell text for, but no text the parser reads back as this tree. */
function unreproducible(detail: string): Failure {
  return refusal('self_check_failed', detail);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'an unrecognised failure';
}
