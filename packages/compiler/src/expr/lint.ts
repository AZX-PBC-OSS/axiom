import {
  absDecimalText,
  asDecimalString,
  ceilDecimal,
  compareCodePoints,
  compareDecimalTexts,
  compareDurations,
  compareMoney,
  compareQuantities,
  divideDecimalTexts,
  floorDecimal,
  multiplyDecimalTexts,
  numericPower,
  parsePlainDate,
  roundDecimal,
  sameWireValue,
  subtractDecimalTexts,
  sumDecimalTexts,
  toMoneyValue,
  tryDecimalString,
} from '@azx-pbc/axiom-runtime';
import type {
  CallNode,
  CompareNode,
  ExprNode,
  ExpressionDeclarations,
  LiteralDomain,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { ExpressionCompileError } from './diagnostics.js';
import type { CheckContext } from './typecheck/context.js';
import { analyzeExpression } from './values/interval.js';
import { codePointLength } from './values/code-points.js';

/**
 * The static analysis that pays for itself: literal constant folding, a small range algebra and
 * the contradictions those two can prove.
 *
 * No solver and no fixpoint engine. The folder evaluates a closed expression over literals; the
 * range table states the bounds of a handful of built-ins whose result cannot leave them; the
 * contradiction walk reads conjunction and disjunction atoms over one path. Everything else is
 * deliberately left to the type checker or to evaluation.
 */

/** One literal value and the domain its node or operator states. */
export interface Constant {
  readonly domain: LiteralDomain;
  readonly value: WireValue;
}

/** The warnings this pass can add beside a compiled slot. */
type LintWarningCode = 'CONSTANT_COMPARISON' | 'UNSATISFIABLE_CONDITION' | 'REDUNDANT_CONDITION';

export interface LintFinding {
  readonly code: LintWarningCode;
  readonly offset: number;
  readonly detail: string;
}

/** The declared field a path names, resolved through the same index the type checker uses. */
export type LintContext = Pick<CheckContext, 'offsetOf' | 'fields' | 'isInlinedNode'>;

const MAX_INTEGER = Number.MAX_SAFE_INTEGER;

/** The declarations the interval pass reads: the checker's own field map. */
function declarationsOf(ctx: LintContext): ExpressionDeclarations {
  return { fields: [...ctx.fields.values()] };
}

/**
 * A comparison the literal folder cannot decide, but the interval domain can: a declared
 * `minimum`/`maximum`, literal arithmetic, an aggregate over a literal list, or a temporal
 * accessor's value. The sentence names the fact, never the internal lattice.
 */
function intervalComparison(node: CompareNode, ctx: LintContext): string | undefined {
  const analysis = analyzeExpression(declarationsOf(ctx), node);
  if (!analysis.derived || analysis.truth === 'unknown') return undefined;
  return `this comparison is always ${analysis.truth} from the values its operands can take; remove it or compare against a bound a value can reach`;
}

/** Whether any operand of a same-kind connector is an inlined node that already forces the same verdict. */
function inlinedOperandDecidesConnector(
  node: Extract<ExprNode, { kind: 'and' | 'or' }>,
  truth: 'true' | 'false',
  declarations: ExpressionDeclarations,
  ctx: LintContext,
): boolean {
  const stack: ExprNode[] = [...node.args];
  while (stack.length > 0) {
    const arg = stack.pop();
    if (arg === undefined) continue;
    if (ctx.isInlinedNode(arg)) {
      const inner = analyzeExpression(declarations, arg);
      if (inner.truth === truth) return true;
      continue;
    }
    if (arg.kind === node.kind) {
      for (const nested of arg.args) stack.push(nested);
    }
  }
  return false;
}

/** A connector whose interval is decided even when no two atoms share one bound spelling. */
function intervalConnector(
  node: Extract<ExprNode, { kind: 'and' | 'or' }>,
  ctx: LintContext,
): { readonly code: LintWarningCode; readonly detail: string } | undefined {
  const declarations = declarationsOf(ctx);
  const analysis = analyzeExpression(declarations, node);
  if (!analysis.derived || analysis.truth === 'unknown') return undefined;
  const decisiveTruth = node.kind === 'and' ? 'false' : 'true';
  if (
    analysis.truth === decisiveTruth &&
    inlinedOperandDecidesConnector(node, decisiveTruth, declarations, ctx)
  ) {
    return undefined;
  }
  return analysis.truth === 'false'
    ? {
        code: 'UNSATISFIABLE_CONDITION',
        detail: 'the operands cannot both hold for any value the fields can take',
      }
    : {
        code: 'CONSTANT_COMPARISON',
        detail: 'the operands hold for every value the fields can take',
      };
}

/** A numeric constant: an integer number, or canonical decimal text. */
interface NumericConstant {
  readonly domain: 'integer' | 'decimal';
  readonly value: number | string;
}

function isNumericConstant(constant: Constant): constant is NumericConstant {
  return (
    (constant.domain === 'integer' && typeof constant.value === 'number') ||
    (constant.domain === 'decimal' && typeof constant.value === 'string')
  );
}

function numericText(constant: NumericConstant): string {
  return typeof constant.value === 'number' ? String(constant.value) : constant.value;
}

function isZero(constant: Constant): boolean {
  if (!isNumericConstant(constant)) return false;
  return numericText(constant) === '0' || numericText(constant) === '-0';
}

function sameDomain(left: Constant, right: Constant): boolean {
  return left.domain === right.domain;
}

/** The language's order over two constants, or `undefined` when the two domains share none. */
function compareConstants(left: Constant, right: Constant): number | undefined {
  if (isNumericConstant(left) && isNumericConstant(right)) {
    if (typeof left.value === 'number' && typeof right.value === 'number') {
      return left.value < right.value ? -1 : left.value > right.value ? 1 : 0;
    }
    return compareDecimalTexts(
      asDecimalString(numericText(left)),
      asDecimalString(numericText(right)),
    );
  }
  if (!sameDomain(left, right)) return undefined;
  switch (left.domain) {
    case 'string':
    case 'date':
    case 'instant':
    case 'time':
      return typeof left.value === 'string' && typeof right.value === 'string'
        ? compareCodePoints(left.value, right.value)
        : undefined;
    case 'money':
      return compareMoney(toMoneyValue(left.value), toMoneyValue(right.value));
    case 'quantity':
      return compareQuantities(left.value, right.value);
    case 'duration':
      return compareDurations(left.value, right.value);
    default:
      return undefined;
  }
}

/** Equality under the language's rule, including numeric widening across integer and decimal. */
function equalConstants(left: Constant, right: Constant): boolean {
  if (isNumericConstant(left) && isNumericConstant(right)) {
    return compareConstants(left, right) === 0;
  }
  if (!sameDomain(left, right)) return false;
  return sameWireValue(left.value, right.value);
}

function booleanConstant(value: boolean): Constant {
  return { domain: 'boolean', value };
}

function integerConstant(value: number): Constant | undefined {
  return Number.isSafeInteger(value) ? { domain: 'integer', value } : undefined;
}

/**
 * Folds an expression whose every leaf is a literal, or answers `undefined` when any leaf is not
 * a literal or an operation is outside the folder's small vocabulary.
 */
export function constantOf(node: ExprNode): Constant | undefined {
  try {
    return fold(node);
  } catch {
    // `constantOf` is an analysis, not a reader: a runtime refusal over a value means the folder
    // found no constant, and the refusal belongs to evaluation or to the explicit literal checks.
    return undefined;
  }
}

function fold(node: ExprNode): Constant | undefined {
  switch (node.kind) {
    case 'literal':
      return { domain: node.domain, value: node.value };
    case 'list': {
      const items = node.items.map(fold);
      if (items.some((item) => item === undefined)) return undefined;
      return { domain: 'array', value: items.map((item) => item?.value ?? null) };
    }
    case 'compare':
      return foldCompare(node);
    case 'and':
    case 'or':
      return foldLogical(node);
    case 'not': {
      const only = node.args[0] === undefined ? undefined : fold(node.args[0]);
      return only?.domain === 'boolean' && typeof only.value === 'boolean'
        ? booleanConstant(!only.value)
        : undefined;
    }
    case 'if': {
      const [condition, thenNode, elseNode] = node.args;
      if (condition === undefined || thenNode === undefined || elseNode === undefined) {
        return undefined;
      }
      const folded = fold(condition);
      if (folded?.domain !== 'boolean' || typeof folded.value !== 'boolean') return undefined;
      return fold(folded.value ? thenNode : elseNode);
    }
    case 'coalesce': {
      for (const arg of node.args) {
        const folded = fold(arg);
        if (folded === undefined) return undefined;
        if (folded.domain !== 'null') return folded;
      }
      return { domain: 'null', value: null };
    }
    case 'call':
      return foldCall(node);
    case 'path':
    case 'comprehension':
      return undefined;
  }
}

function foldCompare(node: CompareNode): Constant | undefined {
  const [leftNode, rightNode] = node.args;
  if (leftNode === undefined || rightNode === undefined) return undefined;
  const left = fold(leftNode);
  const right = fold(rightNode);
  if (left === undefined || right === undefined) return undefined;
  if (node.op === 'in') {
    // Membership needs each element's declared domain to compare numerically across integer and
    // decimal; a bare list constant carries no such domains, so the folder leaves it to
    // evaluation rather than guessing.
    return undefined;
  }
  if (node.op === '==' || node.op === '!=') {
    const equal = equalConstants(left, right);
    return booleanConstant(node.op === '==' ? equal : !equal);
  }
  const order = compareConstants(left, right);
  if (order === undefined) return undefined;
  switch (node.op) {
    case '<':
      return booleanConstant(order < 0);
    case '<=':
      return booleanConstant(order <= 0);
    case '>':
      return booleanConstant(order > 0);
    case '>=':
      return booleanConstant(order >= 0);
  }
}

function foldLogical(node: Extract<ExprNode, { kind: 'and' | 'or' }>): Constant | undefined {
  const decisive = node.kind === 'and' ? false : true;
  let sawUnknown = false;
  for (const arg of node.args) {
    const folded = fold(arg);
    if (folded === undefined || folded.domain !== 'boolean' || typeof folded.value !== 'boolean') {
      sawUnknown = true;
      continue;
    }
    if (folded.value === decisive) return booleanConstant(decisive);
  }
  return sawUnknown ? undefined : booleanConstant(!decisive);
}

function foldCall(node: CallNode): Constant | undefined {
  const args = node.args.map(fold);
  if (args.some((arg) => arg === undefined)) return undefined;
  const constants = args as readonly Constant[];
  switch (node.op) {
    case '+':
    case '-':
    case '*':
      return foldArithmetic(node.op, constants);
    case '/': {
      const [left, right] = constants;
      if (!left || !right || !isNumericConstant(left) || !isNumericConstant(right))
        return undefined;
      if (isZero(right)) return undefined;
      return {
        domain: 'decimal',
        value: divideDecimalTexts(
          asDecimalString(numericText(left)),
          asDecimalString(numericText(right)),
        ),
      };
    }
    case 'between': {
      const [value, low, high] = constants;
      if (value === undefined || low === undefined || high === undefined) return undefined;
      const lower = compareConstants(low, value);
      const upper = compareConstants(value, high);
      return lower === undefined || upper === undefined
        ? undefined
        : booleanConstant(lower <= 0 && upper <= 0);
    }
    case 'len': {
      const [operand] = constants;
      if (operand?.domain === 'string' && typeof operand.value === 'string') {
        return integerConstant(codePointLength(operand.value));
      }
      if (operand?.domain === 'array' && Array.isArray(operand.value)) {
        return integerConstant(operand.value.length);
      }
      return undefined;
    }
    case 'starts_with':
    case 'ends_with':
    case 'contains': {
      const [text, part] = constants;
      if (
        text?.domain !== 'string' ||
        typeof text.value !== 'string' ||
        part?.domain !== 'string' ||
        typeof part.value !== 'string'
      ) {
        return undefined;
      }
      return booleanConstant(
        node.op === 'starts_with'
          ? text.value.startsWith(part.value)
          : node.op === 'ends_with'
            ? text.value.endsWith(part.value)
            : text.value.includes(part.value),
      );
    }
    case 'to_decimal': {
      const [operand] = constants;
      if (!operand || !isNumericConstant(operand)) return undefined;
      return { domain: 'decimal', value: asDecimalString(numericText(operand)) };
    }
    case 'to_string': {
      const [operand] = constants;
      if (operand === undefined) return undefined;
      if (operand.value === null) return undefined;
      if (typeof operand.value === 'string') return { domain: 'string', value: operand.value };
      if (typeof operand.value === 'number') {
        return { domain: 'string', value: String(operand.value) };
      }
      if (typeof operand.value === 'boolean') {
        return { domain: 'string', value: operand.value ? 'true' : 'false' };
      }
      return undefined;
    }
    case 'parse_integer': {
      const [operand] = constants;
      if (operand?.domain !== 'string' || typeof operand.value !== 'string') return undefined;
      const text = operand.value;
      if (!/^-?(?:0|[1-9][0-9]*)$/u.test(text)) return { domain: 'null', value: null };
      const value = Number(text);
      return Number.isSafeInteger(value)
        ? { domain: 'integer', value }
        : { domain: 'null', value: null };
    }
    case 'parse_decimal': {
      const [operand] = constants;
      if (operand?.domain !== 'string' || typeof operand.value !== 'string') return undefined;
      const canonical = tryDecimalString(operand.value);
      return canonical === undefined
        ? { domain: 'null', value: null }
        : { domain: 'decimal', value: canonical };
    }
    case '%':
    case '//': {
      const [left, right] = constants;
      if (!left || !right || !isIntegerConstant(left) || !isIntegerConstant(right)) {
        return undefined;
      }
      if (isZero(right)) return undefined;
      const dividend = BigInt(left.value);
      const divisor = BigInt(right.value);
      const remainder = dividend % divisor;
      const quotient =
        remainder !== 0n && remainder < 0n !== divisor < 0n
          ? dividend / divisor - 1n
          : dividend / divisor;
      const result =
        node.op === '//'
          ? quotient
          : remainder !== 0n && remainder < 0n !== divisor < 0n
            ? remainder + divisor
            : remainder;
      return withinIntegerRange(result) ? integerConstant(Number(result)) : undefined;
    }
    case 'round':
    case 'round_up':
    case 'round_down':
    case 'round_even': {
      const [operand, places] = constants;
      if (
        !operand ||
        !isNumericConstant(operand) ||
        places?.domain !== 'integer' ||
        typeof places.value !== 'number'
      ) {
        return undefined;
      }
      const mode =
        node.op === 'round'
          ? 'half_up'
          : node.op === 'round_up'
            ? 'up'
            : node.op === 'round_down'
              ? 'down'
              : 'half_even';
      return {
        domain: 'decimal',
        value: roundDecimal(asDecimalString(numericText(operand)), places.value, mode),
      };
    }
    case 'pow': {
      const [base, exponent] = constants;
      if (
        !base ||
        !exponent ||
        !isNumericConstant(base) ||
        exponent.domain !== 'integer' ||
        typeof exponent.value !== 'number'
      ) {
        return undefined;
      }
      const value = numericPower(numericText(base), exponent.value);
      return typeof value === 'number'
        ? { domain: 'integer', value }
        : { domain: 'decimal', value };
    }
    case 'abs': {
      const [operand] = constants;
      if (!operand || !isNumericConstant(operand)) return undefined;
      if (typeof operand.value === 'number') {
        return integerConstant(Math.abs(operand.value));
      }
      return { domain: 'decimal', value: absDecimalText(asDecimalString(operand.value)) };
    }
    case 'ceil':
    case 'floor': {
      const [operand] = constants;
      if (operand?.domain !== 'decimal' || typeof operand.value !== 'string') return undefined;
      const rounded =
        node.op === 'ceil'
          ? ceilDecimal(asDecimalString(operand.value))
          : floorDecimal(asDecimalString(operand.value));
      return integerConstant(rounded);
    }
    case 'year':
    case 'month':
    case 'day': {
      const [operand] = constants;
      if (operand?.domain !== 'date' || typeof operand.value !== 'string') return undefined;
      const date = parsePlainDate(operand.value);
      return integerConstant(
        node.op === 'year' ? date.year : node.op === 'month' ? date.month : date.day,
      );
    }
    default:
      return undefined;
  }
}

function isIntegerConstant(
  constant: Constant,
): constant is { readonly domain: 'integer'; readonly value: number } {
  return constant.domain === 'integer' && typeof constant.value === 'number';
}

/** The text operands of one `+`, or `undefined` when an operand is not a text constant. */
function textOperands(constants: readonly Constant[]): readonly string[] | undefined {
  const texts: string[] = [];
  for (const constant of constants) {
    if (constant.domain !== 'string' || typeof constant.value !== 'string') return undefined;
    texts.push(constant.value);
  }
  return texts;
}

function foldArithmetic(op: '+' | '-' | '*', constants: readonly Constant[]): Constant | undefined {
  if (op === '-' && constants.length === 1) {
    const [only] = constants;
    if (!only || !isNumericConstant(only)) return undefined;
    if (typeof only.value === 'number') {
      return withinIntegerRange(BigInt(-only.value))
        ? { domain: 'integer', value: -only.value }
        : undefined;
    }
    return {
      domain: 'decimal',
      value: subtractDecimalTexts(asDecimalString('0'), asDecimalString(only.value)),
    };
  }
  if (op === '+') {
    const texts = textOperands(constants);
    if (texts !== undefined) return { domain: 'string', value: texts.join('') };
  }
  if (!constants.every(isNumericConstant)) return undefined;
  const numeric = constants as readonly NumericConstant[];
  if (numeric.every((c) => typeof c.value === 'number')) {
    const values = numeric.map((c) => BigInt(c.value as number));
    let total = values[0] ?? 0n;
    for (const value of values.slice(1)) {
      total = op === '+' ? total + value : op === '-' ? total - value : total * value;
    }
    return withinIntegerRange(total) ? { domain: 'integer', value: Number(total) } : undefined;
  }
  const texts = numeric.map((c) => asDecimalString(numericText(c)));
  if (texts.length === 0) return undefined;
  const [first, ...rest] = texts;
  if (first === undefined) return undefined;
  let total = first;
  for (const text of rest) {
    total =
      op === '+'
        ? sumDecimalTexts([total, text])
        : op === '-'
          ? subtractDecimalTexts(total, text)
          : multiplyDecimalTexts(total, text);
  }
  return { domain: 'decimal', value: total };
}

function withinIntegerRange(value: bigint): boolean {
  return value >= -BigInt(MAX_INTEGER) && value <= BigInt(MAX_INTEGER);
}

/**
 * The exact integer an integer-typed expression has, even when it leaves the canonical range.
 *
 * It deliberately answers a value outside the range instead of `undefined`: the lint needs to
 * see the overflow, and a parent expression must keep folding so the first overflow is the one
 * the author is told about.
 */
function exactInteger(node: ExprNode): bigint | undefined {
  switch (node.kind) {
    case 'literal':
      return node.domain === 'integer' && typeof node.value === 'number'
        ? BigInt(node.value)
        : undefined;
    case 'call': {
      const args = node.args.map(exactInteger);
      if (args.some((arg) => arg === undefined)) return undefined;
      const values = args as readonly bigint[];
      switch (node.op) {
        case '+':
          return values.reduce((left, right) => left + right, 0n);
        case '-':
          return values.length === 1
            ? -(values[0] ?? 0n)
            : values.reduce((left, right) => left - right);
        case '*':
          return values.reduce((left, right) => left * right, 1n);
        case '//': {
          const divisor = values[1];
          if (divisor === undefined || divisor === 0n) return undefined;
          const remainder = (values[0] ?? 0n) % divisor;
          return remainder !== 0n && remainder < 0n !== divisor < 0n
            ? (values[0] ?? 0n) / divisor - 1n
            : (values[0] ?? 0n) / divisor;
        }
        case '%': {
          const divisor = values[1];
          if (divisor === undefined || divisor === 0n) return undefined;
          const remainder = (values[0] ?? 0n) % divisor;
          return remainder !== 0n && remainder < 0n !== divisor < 0n
            ? remainder + divisor
            : remainder;
        }
        case 'pow': {
          const exponent = values[1];
          if (exponent === undefined || exponent < 0n || exponent > 10_000n) return undefined;
          return (values[0] ?? 0n) ** exponent;
        }
        case 'abs': {
          const only = values[0];
          return only === undefined ? undefined : only < 0n ? -only : only;
        }
        default:
          return undefined;
      }
    }
    default:
      return undefined;
  }
}

/** The inclusive integer range an expression's result cannot leave, when one is known. */
interface IntegerRange {
  readonly min: number;
  readonly max: number;
}

function integerRangeOf(node: ExprNode): IntegerRange | undefined {
  if (node.kind !== 'call') return undefined;
  switch (node.op) {
    case 'len':
    case 'count_where':
    case 'count_distinct':
      return { min: 0, max: MAX_INTEGER };
    case 'year':
      return { min: 1, max: 9999 };
    case 'month':
      return { min: 1, max: 12 };
    case 'day':
      return { min: 1, max: 31 };
    case 'weekday':
      return { min: 1, max: 7 };
    case 'money_scale':
      return { min: 0, max: 6 };
    case 'index_of':
      return { min: -1, max: MAX_INTEGER };
    case 'abs': {
      const inner = node.args[0] === undefined ? undefined : integerRangeOf(node.args[0]);
      return inner === undefined
        ? undefined
        : { min: 0, max: Math.max(Math.abs(inner.min), Math.abs(inner.max)) };
    }
    default:
      return undefined;
  }
}

/**
 * Whether a comparison against a known range is decided for every value.
 *
 * `true` means always true, `false` always false, `undefined` means the range straddles the
 * bound and the comparison still says something.
 */
function rangeVerdict(
  range: IntegerRange,
  op: CompareNode['op'],
  value: number,
): boolean | undefined {
  switch (op) {
    case '<':
      return range.max < value ? true : range.min >= value ? false : undefined;
    case '<=':
      return range.max <= value ? true : range.min > value ? false : undefined;
    case '>':
      return range.min > value ? true : range.max <= value ? false : undefined;
    case '>=':
      return range.min >= value ? true : range.max < value ? false : undefined;
    case '==':
      return value < range.min || value > range.max
        ? false
        : range.min === range.max && value === range.min
          ? true
          : undefined;
    case '!=': {
      const equal = rangeVerdict(range, '==', value);
      return equal === undefined ? undefined : !equal;
    }
    case 'in':
      return undefined;
  }
}

/** The mirror of one ordering operator when the range is on the right of the comparison. */
function mirrored(op: CompareNode['op']): CompareNode['op'] {
  switch (op) {
    case '<':
      return '>';
    case '<=':
      return '>=';
    case '>':
      return '<';
    case '>=':
      return '<=';
    default:
      return op;
  }
}

/** Whether a constant's value is a list: the wire union's other arms are never arrays. */
function isConstantList(value: WireValue): value is readonly WireValue[] {
  return Array.isArray(value);
}

function constantComparison(node: CompareNode): string | undefined {
  const [leftNode, rightNode] = node.args;
  if (leftNode === undefined || rightNode === undefined) return undefined;
  const left = constantOf(leftNode);
  const right = constantOf(rightNode);
  if (left !== undefined && right !== undefined) {
    if (node.op === 'in') {
      if (right.domain !== 'array' || !isConstantList(right.value)) return undefined;
      const holds = right.value.some((item) => sameWireValue(item, left.value));
      return `this \`in\` test is always ${holds ? 'true' : 'false'}; remove it or compare against a list that can hold the value`;
    }
    const order = node.op === '==' || node.op === '!=' ? undefined : compareConstants(left, right);
    let holds: boolean | undefined;
    if (node.op === '==' || node.op === '!=') {
      const equal = equalConstants(left, right);
      holds = node.op === '==' ? equal : !equal;
    } else if (order !== undefined) {
      holds =
        node.op === '<'
          ? order < 0
          : node.op === '<='
            ? order <= 0
            : node.op === '>'
              ? order > 0
              : order >= 0;
    }
    if (holds === undefined) return undefined;
    return `this comparison is always ${holds ? 'true' : 'false'} because both operands are literals; remove it or compare values that can vary`;
  }
  const literalLeft = left;
  const literalRight = right;
  if (literalRight !== undefined && isIntegerConstant(literalRight)) {
    const range = integerRangeOf(leftNode);
    if (range !== undefined) {
      const verdict = rangeVerdict(range, node.op, literalRight.value);
      if (verdict !== undefined) {
        return `this comparison is always ${verdict ? 'true' : 'false'} because ${describeRange(leftNode)} is ${describeRangeText(range)}; remove it or compare against a bound the value can reach`;
      }
    }
  }
  if (literalLeft !== undefined && isIntegerConstant(literalLeft)) {
    const range = integerRangeOf(rightNode);
    if (range !== undefined) {
      const verdict = rangeVerdict(range, mirrored(node.op), literalLeft.value);
      if (verdict !== undefined) {
        return `this comparison is always ${verdict ? 'true' : 'false'} because ${describeRange(rightNode)} is ${describeRangeText(range)}; remove it or compare against a bound the value can reach`;
      }
    }
  }
  return undefined;
}

function describeRange(node: ExprNode): string {
  return node.kind === 'call' ? `\`${node.op}(…)\`` : 'this operand';
}

function describeRangeText(range: IntegerRange): string {
  return range.max === MAX_INTEGER
    ? `at least ${String(range.min)}`
    : `between ${String(range.min)} and ${String(range.max)}`;
}

interface Atom {
  readonly path: string;
  readonly op: CompareNode['op'];
  readonly value: Constant;
}

function atomOf(node: CompareNode): Atom | undefined {
  const [leftNode, rightNode] = node.args;
  if (leftNode === undefined || rightNode === undefined) return undefined;
  if (leftNode.kind === 'path') {
    const constant = constantOf(rightNode);
    if (constant !== undefined) {
      return { path: leftNode.path, op: node.op, value: constant };
    }
  }
  if (rightNode.kind === 'path') {
    const constant = constantOf(leftNode);
    if (constant !== undefined) {
      return {
        path: rightNode.path,
        op: mirrored(node.op),
        value: constant,
      };
    }
  }
  return undefined;
}

interface BoundWalk {
  readonly kind: 'unsatisfiable' | 'redundant';
  readonly detail: string;
}

interface BoundAtomEntry {
  readonly atom: Atom;
  readonly inlinedRoot: ExprNode | undefined;
}

function sameInlinedOrigin(left: ExprNode | undefined, right: ExprNode | undefined): boolean {
  return left !== undefined && left === right;
}

function walkBounds(
  node: ExprNode,
  isInlined?: (node: ExprNode) => boolean,
): BoundWalk | undefined {
  if (node.kind !== 'and' && node.kind !== 'or') return undefined;
  const atoms: BoundAtomEntry[] = [];
  const literals: { readonly value: boolean; readonly inlinedRoot: ExprNode | undefined }[] = [];
  let leaves = 0;
  const visit = (current: ExprNode, inlinedRoot: ExprNode | undefined): void => {
    const nextInlinedRoot = inlinedRoot ?? (isInlined?.(current) === true ? current : undefined);
    if (current.kind === node.kind) {
      for (const arg of current.args) visit(arg, nextInlinedRoot);
      return;
    }
    leaves += 1;
    if (current.kind === 'compare') {
      const atom = atomOf(current);
      if (atom !== undefined) atoms.push({ atom, inlinedRoot: nextInlinedRoot });
      return;
    }
    const constant = constantOf(current);
    if (constant?.domain === 'boolean' && typeof constant.value === 'boolean') {
      literals.push({ value: constant.value, inlinedRoot: nextInlinedRoot });
    }
  };
  visit(node, undefined);
  if (node.kind === 'and') {
    if (literals.some((entry) => entry.value === false && entry.inlinedRoot === undefined)) {
      return { kind: 'unsatisfiable', detail: 'one operand is the literal `false`' };
    }
    return contradictory(atoms);
  }
  if (literals.some((entry) => entry.value === true)) return undefined;
  // Only a disjunction whose every operand is the literal `false` is unsatisfiable. An empty
  // observation list is not that: an `or` whose operands the walk could not reduce to a literal
  // has decided nothing, and silence is the only honest answer. The old `[].every(...)` test
  // read that empty list as "all false" and told authors to delete correct rules.
  if (
    leaves > 0 &&
    literals.length === leaves &&
    literals.every((entry) => entry.value === false)
  ) {
    const firstRoot = literals[0]?.inlinedRoot;
    const allFromOneInlined =
      firstRoot !== undefined && literals.every((entry) => entry.inlinedRoot === firstRoot);
    if (!allFromOneInlined) {
      return { kind: 'unsatisfiable', detail: 'every operand is the literal `false`' };
    }
  }
  const seen = new Map<string, ExprNode | undefined>();
  for (const { atom, inlinedRoot } of atoms) {
    const key = `${atom.path}\u0000${atom.op}\u0000${String(atom.value.domain)}\u0000${JSON.stringify(atom.value.value)}`;
    if (seen.has(key)) {
      const previousRoot = seen.get(key);
      // Two copies inside the same inlined computed definition already earned their own
      // `REDUNDANT_CONDITION` warning on that definition's slot.
      if (sameInlinedOrigin(inlinedRoot, previousRoot)) continue;
      return {
        kind: 'redundant',
        detail: `\`${atom.path}\` is compared with the same bound twice, so the repeated branch states nothing the first one did not`,
      };
    }
    seen.set(key, inlinedRoot);
  }
  return undefined;
}

function hasOwnContradiction(entries: readonly BoundAtomEntry[]): boolean {
  const byPath = new Map<string, BoundAtomEntry[]>();
  for (const entry of entries) {
    const list = byPath.get(entry.atom.path) ?? [];
    list.push({ atom: entry.atom, inlinedRoot: undefined });
    byPath.set(entry.atom.path, list);
  }
  for (const list of byPath.values()) {
    if (contradictionOf(list) !== undefined) return true;
  }
  return false;
}

function contradictory(entries: readonly BoundAtomEntry[]): BoundWalk | undefined {
  const byRoot = new Map<ExprNode, BoundAtomEntry[]>();
  for (const entry of entries) {
    if (entry.inlinedRoot === undefined) continue;
    const list = byRoot.get(entry.inlinedRoot) ?? [];
    list.push(entry);
    byRoot.set(entry.inlinedRoot, list);
  }
  for (const list of byRoot.values()) {
    // An inlined computed operand that is already self-contradictory earned
    // `UNSATISFIABLE_CONDITION` on its own slot; match `inlinedOperandDecidesConnector` so
    // consumer conjunctions emit no order-dependent duplicate warning.
    if (hasOwnContradiction(list)) return undefined;
  }
  const byPath = new Map<string, BoundAtomEntry[]>();
  for (const entry of entries) {
    const list = byPath.get(entry.atom.path) ?? [];
    list.push(entry);
    byPath.set(entry.atom.path, list);
  }
  for (const [path, list] of byPath) {
    const verdict = contradictionOf(list);
    if (verdict !== undefined) {
      return {
        kind: 'unsatisfiable',
        detail: `\`${path}\` cannot satisfy both bounds: ${verdict}`,
      };
    }
  }
  return undefined;
}

function contradictionOf(entries: readonly BoundAtomEntry[]): string | undefined {
  let lower:
    | {
        readonly value: Constant;
        readonly inclusive: boolean;
        readonly inlinedRoot: ExprNode | undefined;
      }
    | undefined;
  let upper:
    | {
        readonly value: Constant;
        readonly inclusive: boolean;
        readonly inlinedRoot: ExprNode | undefined;
      }
    | undefined;
  let equality:
    | { readonly value: Constant; readonly inlinedRoot: ExprNode | undefined }
    | undefined;
  const excluded: { readonly value: Constant; readonly inlinedRoot: ExprNode | undefined }[] = [];
  for (const { atom, inlinedRoot } of entries) {
    switch (atom.op) {
      case '==':
        if (equality !== undefined) {
          if (
            !equalConstants(equality.value, atom.value) &&
            !sameInlinedOrigin(equality.inlinedRoot, inlinedRoot)
          ) {
            return `\`==\` names two different values`;
          }
        } else {
          equality = { value: atom.value, inlinedRoot };
        }
        break;
      case '!=':
        excluded.push({ value: atom.value, inlinedRoot });
        break;
      case '>':
      case '>=': {
        const candidate = { value: atom.value, inclusive: atom.op === '>=', inlinedRoot };
        if (lower === undefined) lower = candidate;
        else {
          const order = compareConstants(candidate.value, lower.value);
          if (order === undefined) return undefined;
          if (order > 0 || (order === 0 && lower.inclusive && !candidate.inclusive)) {
            lower = candidate;
          }
        }
        break;
      }
      case '<':
      case '<=': {
        const candidate = { value: atom.value, inclusive: atom.op === '<=', inlinedRoot };
        if (upper === undefined) upper = candidate;
        else {
          const order = compareConstants(candidate.value, upper.value);
          if (order === undefined) return undefined;
          if (order < 0 || (order === 0 && upper.inclusive && !candidate.inclusive)) {
            upper = candidate;
          }
        }
        break;
      }
      case 'in':
        break;
    }
  }
  if (equality !== undefined) {
    for (const item of excluded) {
      if (
        equalConstants(equality.value, item.value) &&
        !sameInlinedOrigin(equality.inlinedRoot, item.inlinedRoot)
      ) {
        return `\`==\` and \`!=\` name the same value`;
      }
    }
    if (lower !== undefined && !sameInlinedOrigin(equality.inlinedRoot, lower.inlinedRoot)) {
      const order = compareConstants(equality.value, lower.value);
      if (order === undefined) return undefined;
      if (order < 0 || (order === 0 && !lower.inclusive)) {
        return `\`==\` states a value below \`${lower.inclusive ? '>=' : '>'}\``;
      }
    }
    if (upper !== undefined && !sameInlinedOrigin(equality.inlinedRoot, upper.inlinedRoot)) {
      const order = compareConstants(equality.value, upper.value);
      if (order === undefined) return undefined;
      if (order > 0 || (order === 0 && !upper.inclusive)) {
        return `\`==\` states a value above \`${upper.inclusive ? '<=' : '<'}\``;
      }
    }
  }
  if (lower === undefined || upper === undefined) return undefined;
  if (sameInlinedOrigin(lower.inlinedRoot, upper.inlinedRoot)) return undefined;
  const order = compareConstants(lower.value, upper.value);
  if (order === undefined) return undefined;
  if (order > 0) return 'the lower bound is above the upper bound';
  if (order === 0 && !(lower.inclusive && upper.inclusive)) {
    return 'the only shared value lies outside an exclusive bound';
  }
  return undefined;
}

/** The literal-free reason a boolean expression can never fire, when one is provable. */
export function conditionNeverFires(
  node: ExprNode,
  declarations?: ExpressionDeclarations,
): string | undefined {
  const constant = constantOf(node);
  if (constant?.domain === 'boolean' && constant.value === false) {
    return 'the condition is the literal `false`';
  }
  const walk = walkBounds(node);
  if (walk?.kind === 'unsatisfiable') return walk.detail;
  if (declarations === undefined) return undefined;
  const analysis = analyzeExpression(declarations, node);
  if (!analysis.derived || analysis.truth !== 'false') return undefined;
  return analysis.shape === 'comparison'
    ? 'the comparison is always false from the values its operands can take'
    : 'the intervals of its operands cannot overlap';
}

/**
 * The findings one expression earns, errors included.
 *
 * A literal error throws the same `ExpressionCompileError` the type checker throws, so a caller
 * sees one diagnostic shape. Warnings are returned because the document still compiles.
 */
export function analyseExpression(ctx: LintContext, node: ExprNode): readonly LintFinding[] {
  const findings: LintFinding[] = [];
  visit(ctx, node, findings);
  return findings;
}

function visit(ctx: LintContext, node: ExprNode, findings: LintFinding[]): void {
  checkLiteralRefusal(ctx, node);
  if (!ctx.isInlinedNode(node)) {
    if (node.kind === 'compare') {
      const detail = constantComparison(node) ?? intervalComparison(node, ctx);
      if (detail !== undefined) {
        findings.push({ code: 'CONSTANT_COMPARISON', offset: ctx.offsetOf(node), detail });
      }
    }
    if (node.kind === 'call' && node.op === 'matches') {
      const pattern = node.args[1] === undefined ? undefined : constantOf(node.args[1]);
      if (pattern?.domain === 'string' && pattern.value === '') {
        findings.push({
          code: 'CONSTANT_COMPARISON',
          offset: ctx.offsetOf(node),
          detail:
            'this `matches` tests an empty pattern, which every string matches; write the pattern the check meant or remove it',
        });
      }
    }
    if (node.kind === 'and' || node.kind === 'or') {
      const walk = walkBounds(node, (candidate) => ctx.isInlinedNode(candidate));
      const interval = walk === undefined ? intervalConnector(node, ctx) : undefined;
      if (walk !== undefined || interval !== undefined) {
        findings.push({
          code:
            walk?.kind === 'redundant'
              ? 'REDUNDANT_CONDITION'
              : (interval?.code ?? 'UNSATISFIABLE_CONDITION'),
          offset: ctx.offsetOf(node),
          detail: walk?.detail ?? interval?.detail ?? 'the connector can never hold',
        });
      }
    }
  }
  switch (node.kind) {
    case 'literal':
    case 'path':
      return;
    case 'list':
      for (const item of node.items) visit(ctx, item, findings);
      return;
    case 'comprehension':
      visit(ctx, node.source, findings);
      if (node.valueExpr !== undefined) visit(ctx, node.valueExpr, findings);
      if (node.predicate !== undefined) visit(ctx, node.predicate, findings);
      return;
    case 'not':
    case 'and':
    case 'or':
    case 'compare':
    case 'if':
    case 'coalesce':
    case 'call':
      for (const arg of node.args) visit(ctx, arg, findings);
  }
}

function checkLiteralRefusal(ctx: LintContext, node: ExprNode): void {
  if (node.kind === 'call') {
    if (node.op === '//' || node.op === '%' || node.op === '/') {
      const divisor = node.args[1] === undefined ? undefined : constantOf(node.args[1]);
      if (divisor !== undefined && isZero(divisor)) {
        throw new ExpressionCompileError(
          'INVALID_CONSTANT_EXPRESSION',
          ctx.offsetOf(node),
          `\`${node.op}\` divides by the literal zero, which no value can satisfy; supply a non-zero divisor or guard the call with \`f_count != 0\``,
        );
      }
    }
    if (node.op === 'between') {
      const low = node.args[1] === undefined ? undefined : constantOf(node.args[1]);
      const high = node.args[2] === undefined ? undefined : constantOf(node.args[2]);
      if (low !== undefined && high !== undefined) {
        const order = compareConstants(low, high);
        if (order !== undefined && order > 0) {
          throw new ExpressionCompileError(
            'INVALID_CONSTANT_EXPRESSION',
            ctx.offsetOf(node),
            '`between(x, low, high)` states a low bound above its high bound, so no value can be in range; swap the bounds so `low <= high`',
          );
        }
      }
    }
    if (node.op === 'ceil' || node.op === 'floor') {
      const operand = node.args[0] === undefined ? undefined : constantOf(node.args[0]);
      if (operand?.domain === 'decimal' && typeof operand.value === 'string') {
        try {
          if (node.op === 'ceil') ceilDecimal(asDecimalString(operand.value));
          else floorDecimal(asDecimalString(operand.value));
        } catch {
          throw new ExpressionCompileError(
            'INVALID_CONSTANT_EXPRESSION',
            ctx.offsetOf(node),
            `\`${node.op}\` of this literal leaves the integer range -(2^53 - 1)..(2^53 - 1); keep the result inside the range`,
          );
        }
      }
    }
    if (
      node.op === '+' ||
      node.op === '-' ||
      node.op === '*' ||
      node.op === '//' ||
      node.op === '%' ||
      node.op === 'pow' ||
      node.op === 'abs'
    ) {
      const exact = exactInteger(node);
      if (exact !== undefined && !withinIntegerRange(exact)) {
        throw new ExpressionCompileError(
          'INVALID_CONSTANT_EXPRESSION',
          ctx.offsetOf(node),
          `this integer operation evaluates to ${exact.toString()}, outside the integer range -(2^53 - 1)..(2^53 - 1); keep the result in range, or state the value as a \`decimal\` literal when it must exceed it`,
        );
      }
    }
  }
}
