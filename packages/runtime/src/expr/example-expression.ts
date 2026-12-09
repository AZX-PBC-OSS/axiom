import { AxiomError } from '../model/errors.js';
import { isSafeInteger } from '../model/integer.js';
import type {
  ArithmeticOperator,
  ComparisonOperator,
  LiteralDomain,
  Outcome,
  WireValue,
} from '../model/types.js';
import { DEFERRED, isUndetermined, UNKNOWN } from '../model/types.js';
import { applyArithmetic } from '../eval/expr/arithmetic.js';
import { valuesEqual } from '../eval/expr/compare.js';
import { compareValues } from '../eval/expr/operands.js';
import { valueOf } from '../eval/expr/value.js';
import type { EvaluatedValue } from '../eval/expr/value.js';
import { applyBuiltin, IMPLEMENTED_OPERATORS } from './builtins.js';
import type { ImplementedOperator, RuntimeValue } from './builtins.js';
import { asDecimalString } from './decimal.js';
import { parseInstant } from './instant.js';
import { and4, liftOutcome, not4, or4 } from './logic.js';
import { toMoneyValue } from './money.js';
import { parsePlainDate } from './plain-date.js';

/**
 * A value a documentation example may write literally. The two undetermined
 * sentinels are reachable here and nowhere else: an example states an input, so it
 * must be able to say `UNKNOWN`/`DEFERRED`, while authored and compiled expressions
 * cannot hold them (, `docs/expr/README.md`).
 */
export interface ExampleSentinel {
  readonly kind: 'sentinel';
  readonly sentinel: 'UNKNOWN' | 'DEFERRED';
}

export interface ExampleLiteral {
  readonly kind: 'literal';
  /** The literal's declared domain, exactly as the compiled AST carries it. */
  readonly domain: LiteralDomain;
  readonly value: WireValue;
}

export interface ExampleList {
  readonly kind: 'list';
  readonly items: readonly ExampleNode[];
}

export interface ExampleCall {
  readonly kind: 'call';
  readonly op: ImplementedOperator;
  readonly args: readonly ExampleNode[];
}

/**
 * One arithmetic operator. It evaluates through `applyArithmetic`, the function the compiled
 * evaluator itself uses, so an example cannot teach arithmetic the language does not perform.
 */
export interface ExampleArithmetic {
  readonly kind: 'arithmetic';
  readonly op: ArithmeticOperator;
  readonly args: readonly ExampleNode[];
}

/** One comparison, including the membership spelling `in`. */
export interface ExampleCompare {
  readonly kind: 'compare';
  readonly op: ComparisonOperator;
  readonly args: readonly ExampleNode[];
}

/** A connective or the lazy conditional, in the argument shape the closed AST uses. */
export interface ExampleOperator {
  readonly kind: 'and' | 'or' | 'not' | 'if' | 'coalesce';
  readonly args: readonly ExampleNode[];
}

/** One executable documentation example, compiled from its `expr:` line. */
export type ExampleNode =
  | ExampleSentinel
  | ExampleLiteral
  | ExampleList
  | ExampleCall
  | ExampleArithmetic
  | ExampleCompare
  | ExampleOperator;

/** An outcome as the boolean or sentinel an expression produces. */
function outcomeValue(outcome: Outcome): RuntimeValue {
  switch (outcome) {
    case 'PASS':
      return true;
    case 'FAIL':
      return false;
    case 'UNKNOWN':
      return UNKNOWN;
    case 'DEFERRED':
      return DEFERRED;
  }
}

/** The outcome an operand carries: a non-boolean has none. */
function outcomeOf(value: RuntimeValue, op: string): Outcome {
  if (isUndetermined(value)) return value.undetermined;
  if (typeof value === 'boolean') return liftOutcome(value);
  throw new AxiomError('ENGINE_ERROR', `${op} requires a boolean operand`);
}

/**
 * Evaluates one documentation example to the value it produces or the `AxiomError`
 * it raises. The dispatch mirrors the closed-AST evaluator in `eval/evaluate.ts`
 * (`evalNode`) — same lattice functions, same laziness, same builtin dispatch — and
 * differs only in accepting the two sentinel literals an example may write and in
 * having no record or context to read.
 */
export function evaluateExample(node: ExampleNode): RuntimeValue {
  switch (node.kind) {
    case 'sentinel':
      return node.sentinel === 'UNKNOWN' ? UNKNOWN : DEFERRED;
    case 'literal':
      return node.value;
    case 'list':
      return node.items.map(evaluateExample);
    case 'call': {
      const values = node.args.map(evaluateExample);
      assertArgumentDomains(node.op, node.args, values);
      // The example notation knows the domain of every literal it writes, so the value-only
      // door can apply the language's order and equality rather than a spelling's:
      // `between(decimal "10", decimal "9", decimal "20")` is `true` here as it is compiled.
      const first = node.args[0];
      const elementDomains = first === undefined ? undefined : elementDomainsOfExample(first);
      return applyBuiltin(node.op, values, '', {
        domains: node.args.map(exampleDomain),
        ...(elementDomains === undefined ? {} : { elementDomains }),
      });
    }
    case 'arithmetic':
      return arithmeticExample(node);
    case 'compare':
      return compareExample(node);
    case 'and': {
      let outcome: Outcome = 'PASS';
      for (const arg of node.args) {
        outcome = and4(outcome, outcomeOf(evaluateExample(arg), node.kind));
        if (outcome === 'FAIL') break;
      }
      return outcomeValue(outcome);
    }
    case 'or': {
      let outcome: Outcome = 'FAIL';
      for (const arg of node.args) {
        outcome = or4(outcome, outcomeOf(evaluateExample(arg), node.kind));
        if (outcome === 'PASS') break;
      }
      return outcomeValue(outcome);
    }
    case 'not': {
      const [arg] = node.args;
      if (arg === undefined || node.args.length !== 1) {
        throw new AxiomError('ENGINE_ERROR', 'not requires exactly one operand');
      }
      return outcomeValue(not4(outcomeOf(evaluateExample(arg), node.kind)));
    }
    case 'if': {
      if (node.args.length !== 3) {
        throw new AxiomError('ENGINE_ERROR', 'if requires exactly three operands');
      }
      const [condition, thenNode, elseNode] = node.args;
      if (condition === undefined || thenNode === undefined || elseNode === undefined) {
        throw new AxiomError('ENGINE_ERROR', 'if requires exactly three operands');
      }
      const outcome = outcomeOf(evaluateExample(condition), node.kind);
      if (outcome === 'UNKNOWN') return UNKNOWN;
      if (outcome === 'DEFERRED') return DEFERRED;
      return evaluateExample(outcome === 'PASS' ? thenNode : elseNode);
    }
    case 'coalesce': {
      let last: RuntimeValue = null;
      for (const arg of node.args) {
        last = evaluateExample(arg);
        if (isUndetermined(last) || last !== null) return last;
      }
      return last;
    }
    default: {
      const malformed: { readonly kind?: unknown } = node;
      throw new AxiomError(
        'ENGINE_ERROR',
        `example node kind ${JSON.stringify(malformed.kind)} is not part of an example`,
      );
    }
  }
}

/**
 * The parameter domains a walking-skeleton built-in declares. The compiled
 * evaluator receives domains only at the seams it inspects; the example notation declares
 * them on every literal, so a documented example can be held to the signature it claims to
 * demonstrate. A string where a `decimal` or a `date` belongs is the mistake an author is
 * most likely to copy, and it must fail here rather than in a reader's schema.
 */
type ParameterDomain =
  | 'decimal'
  | 'integer'
  | 'date'
  | 'instant'
  | 'money'
  | 'string'
  | 'numeric'
  | 'numeric-list';

const PARAMETER_DOMAINS: Partial<Record<ImplementedOperator, readonly ParameterDomain[]>> = {
  sum: ['numeric-list'],
  avg: ['numeric-list'],
  median: ['numeric-list'],
  ceil: ['numeric'],
  floor: ['numeric'],
  money_minor: ['money'],
  // The rounding mode is carried as text on the surface, as spells it.
  money_from_minor: ['decimal', 'string', 'integer', 'string'],
  add_days: ['date', 'integer'],
  add_months: ['date', 'integer'],
  add_years: ['date', 'integer'],
  days_between: ['date', 'date'],
  months_between: ['date', 'date'],
  start_of_day: ['instant'],
  civil_date: ['instant'],
  replace: ['string', 'string', 'string'],
  split: ['string', 'string'],
  substring: ['string', 'integer', 'integer'],
  index_of: ['string', 'string'],
  join: ['string', 'string'],
  matches: ['string', 'string', 'string'],
  year: ['date'],
  month: ['date'],
  day: ['date'],
  weekday: ['date'],
  parse_date: ['string'],
  parse_instant: ['string'],
};

/** The declared domain one example node states, where it states one. */
/**
 * One arithmetic operator over the example's operands.
 *
 * `UNKNOWN` wins over `DEFERRED` wherever it appears, exactly as the compiled evaluator
 * folds the same operands, and the answer is the shared `applyArithmetic`.
 */
function arithmeticExample(node: ExampleArithmetic): RuntimeValue {
  const values: EvaluatedValue[] = [];
  let deferred: RuntimeValue | undefined;
  for (const arg of node.args) {
    const value = evaluateExample(arg);
    if (isUndetermined(value)) {
      if (value.undetermined === 'UNKNOWN') return value;
      deferred ??= value;
      continue;
    }
    if (value === null) return UNKNOWN;
    values.push(valueOf(value, exampleDomain(arg)));
  }
  if (deferred !== undefined) return deferred;
  const answer = applyArithmetic(node.op, values);
  if (answer.kind !== 'value') {
    throw new AxiomError('ENGINE_ERROR', `${node.op} produced no value`);
  }
  return answer.value;
}

/** One comparison over the example's operands, with the null rules the evaluator states. */
function compareExample(node: ExampleCompare): RuntimeValue {
  const [leftNode, rightNode] = node.args;
  if (leftNode === undefined || rightNode === undefined || node.args.length !== 2) {
    throw new AxiomError('ENGINE_ERROR', `${node.op} requires two operands`);
  }
  if (node.op === 'in') return membershipExample(leftNode, rightNode);
  const left = evaluateExample(leftNode);
  const right = evaluateExample(rightNode);
  for (const value of [left, right]) {
    if (isUndetermined(value) && value.undetermined === 'UNKNOWN') return value;
  }
  if (isUndetermined(left)) return left;
  if (isUndetermined(right)) return right;
  if (left === null || right === null) {
    if (node.op === '==') return left === right;
    if (node.op === '!=') return left !== right;
    return UNKNOWN;
  }
  const typedLeft = valueOf(left, exampleDomain(leftNode));
  const typedRight = valueOf(right, exampleDomain(rightNode));
  return compareValues(node.op, typedLeft, typedRight, '');
}

/** `x in ys`: a substring test over text, a member test over a list. */
function membershipExample(leftNode: ExampleNode, rightNode: ExampleNode): RuntimeValue {
  const left = evaluateExample(leftNode);
  const right = evaluateExample(rightNode);
  for (const value of [left, right]) {
    if (isUndetermined(value) && value.undetermined === 'UNKNOWN') return value;
  }
  if (isUndetermined(left)) return left;
  if (isUndetermined(right)) return right;
  if (left === null || right === null) return UNKNOWN;
  if (typeof right === 'string') {
    if (typeof left !== 'string') {
      throw new AxiomError('ENGINE_ERROR', '`in` requires text on its left when its right is text');
    }
    return right.includes(left);
  }
  if (isRuntimeList(right)) {
    const typedLeft = valueOf(left, exampleDomain(leftNode));
    return right.some((item) => !isUndetermined(item) && valuesEqual(typedLeft, valueOf(item), ''));
  }
  throw new AxiomError('ENGINE_ERROR', '`in` requires text or a list on its right');
}

function exampleDomain(node: ExampleNode): LiteralDomain | undefined {
  return node.kind === 'literal' ? node.domain : undefined;
}

/**
 * Whether an example value is a list.
 *
 * `evaluateExample` returns a list of `RuntimeValue`s, so an element may be either sentinel; the
 * refinement keeps that union rather than claiming each element is a wire value.
 */
function isRuntimeList(value: RuntimeValue): value is readonly RuntimeValue[] {
  return Array.isArray(value);
}

/** The declared domain of each member of an example list literal, or none. */
function elementDomainsOfExample(
  node: ExampleNode,
): readonly (LiteralDomain | undefined)[] | undefined {
  return node.kind === 'list'
    ? node.items.map((item) => (item.kind === 'literal' ? item.domain : undefined))
    : undefined;
}

function assertArgumentDomains(
  op: ImplementedOperator,
  args: readonly ExampleNode[],
  values: readonly RuntimeValue[],
): void {
  const expected = PARAMETER_DOMAINS[op];
  if (expected === undefined) return;
  for (const [index, want] of expected.entries()) {
    const node = args[index];
    const value = values[index];
    // A sentinel, or any expression whose value this device does not hold, decides the
    // result by propagation; it has no domain to check.
    if (node === undefined || value === undefined || isUndetermined(value)) continue;
    if (want === 'numeric-list') {
      if (node.kind !== 'list') continue;
      for (const item of node.items) assertDomain(op, index, item, 'numeric');
      continue;
    }
    assertDomain(op, index, node, want);
  }
}

function assertDomain(
  op: ImplementedOperator,
  index: number,
  node: ExampleNode,
  want: Exclude<ParameterDomain, 'numeric-list'>,
): void {
  // Only a literal states a domain at this layer. A nested call's static type is the
  // compiler's to check; guessing it here would refuse a valid example.
  if (node.kind !== 'literal') return;
  const actual = node.domain;
  if (want === 'numeric') {
    if (actual !== 'integer' && actual !== 'decimal') {
      throw new AxiomError(
        'ENGINE_ERROR',
        `${op} argument ${String(index + 1)} requires a decimal or integer operand, but received ${actual}`,
      );
    }
    return;
  }
  if (want === 'string') {
    if (actual !== 'string') {
      throw new AxiomError(
        'ENGINE_ERROR',
        `${op} argument ${String(index + 1)} requires a text operand, but received ${actual}`,
      );
    }
    return;
  }
  if (actual !== want) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `${op} argument ${String(index + 1)} requires a ${want} operand, but received ${actual}`,
    );
  }
}

function isWordCharacter(character: string): boolean {
  return /[A-Za-z0-9_]/.test(character);
}

/**
 * The operator names a documentation example may call: the evaluator's own list, so the
 * example reader and the reference pages cannot disagree about which built-ins exist.
 * `builtins.test.ts` compares the documentation registry with this list, which is how a
 * documented name the reader cannot parse is caught. The documentation data itself is not
 * reachable from this module: both ride on `@azx-pbc/axiom-runtime/docs` for the docs tools.
 */
const EXAMPLE_VOCABULARY: ReadonlySet<string> = new Set(IMPLEMENTED_OPERATORS);

/**
 * A recursive-descent reader for the expression subset a documentation example may use:
 * literals, money objects, list literals, the built-ins, `if`, `??`, `and`, `or` and
 * `not`. Precedence follows: `??` binds loosest, then `or`, then `and`,
 * then `not`, so the example notation parses the operator levels an author reads.
 */
class ExpressionParser {
  private readonly source: string;
  private index = 0;

  constructor(source: string) {
    this.source = source;
  }

  parse(): ExampleNode {
    const node = this.parseExpression();
    this.skipSpace();
    if (this.index !== this.source.length) this.fail('unexpected trailing input');
    return node;
  }

  private fail(message: string): never {
    throw new AxiomError(
      'ENGINE_ERROR',
      `${message} at offset ${String(this.index)} of \`${this.source}\``,
    );
  }

  private skipSpace(): void {
    while (this.index < this.source.length && /\s/.test(this.source[this.index] ?? '')) {
      this.index += 1;
    }
  }

  private peek(): string {
    return this.source[this.index] ?? '';
  }

  /** Consumes `text` when it is next, ignoring leading whitespace. */
  private eat(text: string): boolean {
    this.skipSpace();
    if (!this.source.startsWith(text, this.index)) return false;
    this.index += text.length;
    return true;
  }

  /** Consumes a bare word, which must not be the prefix of a longer identifier. */
  private eatWord(word: string): boolean {
    this.skipSpace();
    if (!this.source.startsWith(word, this.index)) return false;
    const after = this.source[this.index + word.length] ?? '';
    if (isWordCharacter(after)) return false;
    this.index += word.length;
    return true;
  }

  private expect(char: string): void {
    if (!this.eat(char)) this.fail(`expected \`${char}\``);
  }

  private parseExpression(): ExampleNode {
    return this.parseConditional();
  }

  /** `c ? a : b`, right-associative, stored as the lazy `if`. */
  private parseConditional(): ExampleNode {
    const condition = this.parseCoalesce();
    if (!this.eat('?')) return condition;
    const thenNode = this.parseExpression();
    this.expect(':');
    const elseNode = this.parseExpression();
    return { kind: 'if', args: [condition, thenNode, elseNode] };
  }

  private parseCoalesce(): ExampleNode {
    let left = this.parseOr();
    while (this.eat('??')) left = { kind: 'coalesce', args: [left, this.parseOr()] };
    return left;
  }

  private parseOr(): ExampleNode {
    let left = this.parseAnd();
    while (this.eatWord('or') || this.eat('||')) {
      left = { kind: 'or', args: [left, this.parseAnd()] };
    }
    return left;
  }

  private parseAnd(): ExampleNode {
    let left = this.parseComparison();
    while (this.eatWord('and') || this.eat('&&')) {
      left = { kind: 'and', args: [left, this.parseComparison()] };
    }
    return left;
  }

  /**
   * Comparisons, including a chain. `a < b <= c` is the conjunction of its adjacent pairs,
   * exactly as the compiled grammar states; `in` does not chain.
   */
  private parseComparison(): ExampleNode {
    const operands: ExampleNode[] = [this.parseAdditive()];
    const operators: ComparisonOperator[] = [];
    for (;;) {
      const operator = this.eatComparison();
      if (operator === undefined) break;
      operators.push(operator);
      operands.push(this.parseAdditive());
    }
    const [first] = operands;
    if (first === undefined) this.fail('expected an operand');
    if (operators.length === 0) return first;
    if (operators.length > 1 && operators.includes('in')) {
      this.fail('`in` does not chain; join the adjacent comparisons with `and`');
    }
    const comparisons = operators.map((operator, index) => {
      const left = operands[index];
      const right = operands[index + 1];
      if (left === undefined || right === undefined) this.fail('expected an operand');
      return { kind: 'compare' as const, op: operator, args: [left, right] };
    });
    if (comparisons.length === 1) {
      const [only] = comparisons;
      if (only === undefined) this.fail('expected a comparison');
      return only;
    }
    return { kind: 'and', args: comparisons };
  }

  private eatComparison(): ComparisonOperator | undefined {
    for (const operator of ['==', '!=', '<=', '>=', '<>', '=', '<', '>'] as const) {
      if (this.eat(operator)) return operator === '=' ? '==' : operator === '<>' ? '!=' : operator;
    }
    if (this.eatWord('in')) return 'in';
    return undefined;
  }

  private parseAdditive(): ExampleNode {
    let left = this.parseMultiplicative();
    for (;;) {
      if (this.eat('+'))
        left = { kind: 'arithmetic', op: '+', args: [left, this.parseMultiplicative()] };
      else if (this.eat('-'))
        left = { kind: 'arithmetic', op: '-', args: [left, this.parseMultiplicative()] };
      else return left;
    }
  }

  private parseMultiplicative(): ExampleNode {
    let left = this.parsePower();
    for (;;) {
      if (this.eat('//')) left = { kind: 'arithmetic', op: '//', args: [left, this.parsePower()] };
      else if (this.eat('*'))
        left = { kind: 'arithmetic', op: '*', args: [left, this.parsePower()] };
      else if (this.eat('/'))
        left = { kind: 'arithmetic', op: '/', args: [left, this.parsePower()] };
      else if (this.eat('%'))
        left = { kind: 'arithmetic', op: '%', args: [left, this.parsePower()] };
      else return left;
    }
  }

  /** `**` and `^` are the power spelling, right-associative, stored as `pow(a, b)`. */
  private parsePower(): ExampleNode {
    const base = this.parseUnary();
    if (this.eat('**') || this.eat('^')) {
      return { kind: 'call', op: 'pow', args: [base, this.parsePower()] };
    }
    return base;
  }

  /**
   * `not`, `!` and unary `-`, tightest of the operator rungs, exactly as the grammar states.
   * A `-` written directly before a digit stays part of the integer literal, so `-0` is
   * refused as the canonical integer it is not rather than becoming a negation of zero.
   */
  private parseUnary(): ExampleNode {
    this.skipSpace();
    if (this.peek() === '-' && /[0-9]/.test(this.source[this.index + 1] ?? '')) {
      return this.parsePrimary();
    }
    if (this.eatWord('not') || this.eat('!')) {
      return { kind: 'not', args: [this.parseUnary()] };
    }
    if (this.eat('-')) return { kind: 'arithmetic', op: '-', args: [this.parseUnary()] };
    return this.parsePrimary();
  }

  private parsePrimary(): ExampleNode {
    this.skipSpace();
    const char = this.peek();
    if (char === '') this.fail('unexpected end of expression');
    if (char === '(') {
      this.index += 1;
      const inner = this.parseExpression();
      this.expect(')');
      return inner;
    }
    if (char === '[') return { kind: 'list', items: this.parseList() };

    if (char === '"' || char === "'") return exampleLiteral('string', this.parseString());
    if (/[0-9-]/.test(char)) return exampleLiteral('integer', this.parseInteger());
    if (!/[A-Za-z_]/.test(char)) this.fail(`unexpected character \`${char}\``);

    const name = this.parseIdentifier();
    if (name === 'true' || name === 'false') return exampleLiteral('boolean', name === 'true');
    if (name === 'null') return exampleLiteral('null', null);
    if (name === 'UNKNOWN' || name === 'DEFERRED') return { kind: 'sentinel', sentinel: name };
    if (name === 'decimal' || name === 'date' || name === 'instant') {
      return this.parseScalarLiteral(name);
    }
    if (name === 'money') return this.parseMoneyLiteral();
    if (name === 'if') return { kind: 'if', args: this.parseArguments(name) };
    if (!EXAMPLE_VOCABULARY.has(name)) {
      this.fail(`\`${name}\` is not in the walking-skeleton vocabulary`);
    }
    return { kind: 'call', op: name as ImplementedOperator, args: this.parseArguments(name) };
  }

  /**
   * A typed scalar literal: `decimal "1.5"`, `date "2026-01-31"` or
   * `instant "2026-01-31T00:00:00.000Z"`. The domain is declared rather than inferred,
   * so the text `"1.5"` and the decimal `1.5` never become the same value.
   */
  private parseScalarLiteral(domain: 'decimal' | 'date' | 'instant'): ExampleNode {
    const text = this.parseString();
    if (domain === 'decimal') asDecimalString(text, 'example');
    else if (domain === 'date') parsePlainDate(text, 'example');
    else parseInstant(text, 'example');
    return exampleLiteral(domain, text);
  }

  /** A money literal: `money { "minor": "1050", "currency": "AUD", "scale": 2 }`. */
  private parseMoneyLiteral(): ExampleNode {
    return exampleLiteral('money', toMoneyValue(this.parseObject(), 'example'));
  }

  private parseIdentifier(): string {
    const start = this.index;
    while (this.index < this.source.length && isWordCharacter(this.peek())) this.index += 1;
    return this.source.slice(start, this.index);
  }

  private parseArguments(name: string): readonly ExampleNode[] {
    this.expect('(');
    const args: ExampleNode[] = [];
    if (this.eat(')')) return args;
    for (;;) {
      args.push(this.parseExpression());
      if (this.eat(')')) return args;
      this.expect(',');
      if (this.eat(')')) this.fail(`${name} has a trailing comma`);
    }
  }

  private parseList(): readonly ExampleNode[] {
    this.expect('[');
    const items: ExampleNode[] = [];
    if (this.eat(']')) return items;
    for (;;) {
      items.push(this.parseExpression());
      if (this.eat(']')) return items;
      this.expect(',');
    }
  }

  private parseObject(): WireValue {
    this.expect('{');
    const record: Record<string, WireValue> = {};
    if (this.eat('}')) return record;
    for (;;) {
      this.skipSpace();
      const key = this.parseString();
      if (key === '__proto__') this.fail('`__proto__` is not a member name in an example input');
      if (Object.hasOwn(record, key)) this.fail(`\`${key}\` is declared twice in one object`);
      this.expect(':');
      this.skipSpace();
      const char = this.peek();
      const value = char === '"' || char === "'" ? this.parseString() : this.parseInteger();
      record[key] = value;
      if (this.eat('}')) return record;
      this.expect(',');
    }
  }

  private parseString(): string {
    this.skipSpace();
    const quote = this.peek();
    if (quote !== '"' && quote !== "'") this.fail('expected a quoted string');
    this.index += 1;
    let text = '';
    while (this.index < this.source.length) {
      const char = this.source[this.index] ?? '';
      this.index += 1;
      if (char === quote) return text;
      if (char !== '\\') {
        text += char;
        continue;
      }
      const escape = this.source[this.index] ?? '';
      this.index += 1;
      switch (escape) {
        case '\\':
        case '"':
        case "'":
          text += escape;
          break;
        case 'n':
          text += '\n';
          break;
        case 'r':
          text += '\r';
          break;
        case 't':
          text += '\t';
          break;
        default:
          this.index -= 1;
          this.fail(`unsupported escape \`\\${escape}\``);
      }
    }
    this.fail('unterminated string');
  }

  private parseInteger(): number {
    this.skipSpace();
    const match = /^-?(?:0|[1-9][0-9]*)/.exec(this.source.slice(this.index));
    const text = match?.[0];
    if (text === undefined) this.fail('expected an integer literal');
    this.index += text.length;
    if (this.peek() === '.' || /[0-9]/.test(this.peek())) {
      this.fail('only integer literals are written as JSON numbers; write a decimal as text');
    }
    if (text === '-0') this.fail('`-0` is not a canonical integer');
    const value = Number(text);
    if (!isSafeInteger(value)) this.fail(`integer ${text} is outside the canonical range`);
    return value;
  }
}

/** One example literal, carrying the domain its spelling declares. */
function exampleLiteral(domain: LiteralDomain, value: WireValue): ExampleNode {
  return { kind: 'literal', domain, value };
}

/** Compiles one documented `expr:` line into an executable example expression tree. */
export function parseExampleExpression(source: string): ExampleNode {
  return new ExpressionParser(source).parse();
}

/** Whether an example writes an undetermined input anywhere in its expression. */
export function containsSentinel(node: ExampleNode): boolean {
  switch (node.kind) {
    case 'sentinel':
      return true;
    case 'literal':
      return false;
    case 'list':
      return node.items.some(containsSentinel);
    case 'call':
      return node.args.some(containsSentinel);
    default:
      return node.args.some(containsSentinel);
  }
}
