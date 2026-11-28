import { AxiomError } from '../../model/errors.js';
import { isSafeInteger } from '../../model/integer.js';
import type { DecimalString, ExprNode } from '../../model/types.js';
import { isUndetermined, UNKNOWN } from '../../model/types.js';
import {
  asDecimalString,
  divideDecimalTexts,
  divideRoundDecimal,
  multiplyDecimalTexts,
  negateDecimalText,
  roundDecimal,
  subtractDecimalTexts,
  sumDecimalTexts,
} from '../../expr/decimal.js';
import {
  compareMoney,
  moneyAdd,
  moneyFromMinor,
  moneyMinor,
  moneySub,
  toMoneyValue,
} from '../../expr/money.js';
import {
  compareQuantities,
  quantityAdd,
  quantitySub,
  toQuantityValue,
} from '../../expr/quantity.js';
import {
  compareDurations,
  durationAdd,
  durationSub,
  toDurationValue,
} from '../../model/duration.js';
import { isNumericOperand, numericText } from './compare.js';
import { valueOf } from './value.js';
import type { Evaluated, EvaluatedValue } from './value.js';

/** The evaluator operations the arithmetic operators need. */
export interface ArithmeticContext {
  evaluate(node: ExprNode): Evaluated;
  typed(node: ExprNode, evaluated: EvaluatedValue): EvaluatedValue;
}

/**
 * The arithmetic operators: numeric operands widen exactly, two strings concatenate under
 * `+`, money adds and subtracts under `+`/`-`, and a unit-less number scales money under `*`.
 *
 * The compiler refuses a static money mismatch (`EXPR-12.1.3`), so the fold here is the
 * second door: an `unknown` spelling reaches it with values whose currency or scale the
 * compiler could not see, and `moneyAdd`/`moneySub` refuse a real mismatch loudly rather
 * than adding across it.
 */
export function arithmetic(
  context: ArithmeticContext,
  op: '+' | '-' | '*' | '/' | '%' | '//',
  args: readonly ExprNode[],
): Evaluated {
  if (args.length === 0 || (op !== '-' && args.length === 1)) {
    throw new AxiomError('ENGINE_ERROR', `${op} requires its operands`);
  }
  if ((op === '/' || op === '%' || op === '//') && args.length !== 2) {
    throw new AxiomError('ENGINE_ERROR', '`/` takes two operands');
  }
  const values: EvaluatedValue[] = [];
  let deferred: EvaluatedValue | undefined;
  for (const arg of args) {
    const evaluated = context.evaluate(arg);
    if (evaluated.kind === 'absent') return valueOf(UNKNOWN);
    if (isUndetermined(evaluated.value)) {
      // `UNKNOWN` wins outright; a `DEFERRED` still loses to a later `UNKNOWN`
      // so the scan continues rather than deciding on the leftmost.
      if (evaluated.value.undetermined === 'UNKNOWN') return evaluated;
      deferred ??= evaluated;
      continue;
    }
    // An arithmetic operation on the empty value is undecided, never a substitution of
    // zero or of text, and a missing local reading decides the whole
    // operation over an operand the server withheld.
    if (evaluated.value === null) return valueOf(UNKNOWN);
    values.push(context.typed(arg, evaluated));
  }
  if (deferred !== undefined) return deferred;
  return applyArithmetic(op, values);
}

/**
 * The answer one arithmetic operator gives for already-decided operands.
 *
 * The evaluator reaches it after folding its argument nodes; the documentation example reader
 * reaches it with the literals an example wrote. Keeping one implementation is what stops a
 * documented example from teaching arithmetic the evaluator does not perform.
 */
export function applyArithmetic(
  op: '+' | '-' | '*' | '/' | '%' | '//',
  values: readonly EvaluatedValue[],
): Evaluated {
  if (op === '%' || op === '//') return integerDivision(op, values);
  if (op === '*') return multiplyMeasured(op, values);
  if (op === '/') return divideMeasured(values);
  const quantity = values.find((value) => value.domain === 'quantity');
  if (quantity !== undefined) return quantityArithmetic(op, values);
  const duration = values.find((value) => value.domain === 'duration');
  if (duration !== undefined) return durationArithmetic(op, values);
  const money = values.find((value) => value.domain === 'money');
  if (money !== undefined) return moneyArithmetic(op, values);
  if (op === '-' && values.length === 1) {
    const [only] = values;
    if (only === undefined) return valueOf(UNKNOWN);
    return negate(only);
  }
  const [first, ...rest] = values;
  if (first === undefined) return valueOf(UNKNOWN);
  if (op === '+' && first.domain === 'string') {
    let text = stringOperand(first);
    for (const value of rest) text += stringOperand(value);
    return valueOf(text, 'string');
  }
  let result = first;
  for (const value of rest) {
    result = numericOperation(op, result, value);
  }
  return result;
}

/**
 * `%` and `//`: Python's floor pair. `//` rounds toward negative infinity rather than truncating
 * toward zero, and `%` carries the divisor's sign, so `a == (a // b) * b + a % b` holds for every
 * signed pair. Both operands are integers by the static rule, and a zero divisor is refused.
 */
function integerDivision(op: '%' | '//', values: readonly EvaluatedValue[]): Evaluated {
  const [left, right] = values;
  if (left === undefined || right === undefined) return valueOf(UNKNOWN);
  if (
    left.domain !== 'integer' ||
    right.domain !== 'integer' ||
    typeof left.value !== 'number' ||
    typeof right.value !== 'number'
  ) {
    throw new AxiomError('ENGINE_ERROR', `\`${op}\` requires integer operands`);
  }
  if (right.value === 0) {
    throw new AxiomError('ENGINE_ERROR', `${op} divisor is zero`);
  }
  const a = BigInt(left.value);
  const b = BigInt(right.value);
  const remainder = a % b;
  const quotient = remainder !== 0n && remainder < 0n !== b < 0n ? a / b - 1n : a / b;
  const result =
    op === '//'
      ? quotient
      : remainder !== 0n && remainder < 0n !== b < 0n
        ? remainder + b
        : remainder;
  return valueOf(Number(result), 'integer');
}

/** Whether one evaluated operand is the unit-less numeric pair `integer`/`decimal`. */
function isNumericValue(value: EvaluatedValue): boolean {
  return value.domain === 'integer' || value.domain === 'decimal';
}

/** The one sentence a squared or unnamed unit is refused with. */
function unitError(op: '*' | '/', left: string, right: string): never {
  throw new AxiomError(
    'ENGINE_ERROR',
    op === '*'
      ? `\`*\` cannot name the unit of ${left} × ${right}; multiply by a unit-less number (a quantity's q.value is one), or divide two values of one unit to get a plain ratio`
      : `\`/\` cannot name the unit of ${left} ÷ ${right}; divide a measured value by a unit-less number to scale it (a quantity's q.value is one), or divide two values of one unit to get a plain ratio`,
  );
}

function domainName(value: EvaluatedValue): string {
  return value.domain ?? 'undeclared';
}

/**
 * `*` with a measured operand: a unit-less number scales the value and the unit travels with
 * the result. Two measured operands would name a squared unit, which has no spelling here.
 */
function multiplyMeasured(op: '*', values: readonly EvaluatedValue[]): Evaluated {
  const measured = values.filter(
    (value) =>
      value.domain === 'money' || value.domain === 'quantity' || value.domain === 'duration',
  );
  if (measured.length === 0) {
    const [first, ...rest] = values;
    if (first === undefined) return valueOf(UNKNOWN);
    let result = first;
    for (const value of rest) result = numericOperation(op, result, value);
    return result;
  }
  const [only] = measured;
  if (measured.length !== 1 || only === undefined || values.length < 2) {
    const left = measured[0] ?? values[0];
    const right = measured[1] ?? values[1] ?? left;
    if (left === undefined) return valueOf(UNKNOWN);
    return unitError(
      op,
      domainName(left),
      right === undefined ? domainName(left) : domainName(right),
    );
  }
  for (const value of values) {
    if (value === only) continue;
    if (!isNumericValue(value)) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `\`*\` requires a unit-less number beside ${domainName(only)}, got ${domainName(value)}`,
      );
    }
  }
  const factors = values
    .filter((value) => value !== only)
    .map((value) => numericText(value.value, ''));
  if (only.domain === 'money') {
    let minor = moneyMinor(toMoneyValue(only.value, ''));
    for (const factor of factors) minor = multiplyDecimalTexts(minor, factor);
    const rounded = roundDecimal(minor, 0, 'half_up');
    const money = toMoneyValue(only.value, '');
    return valueOf(moneyFromMinor(rounded, money.currency, money.scale, 'half_up'), 'money');
  }
  if (only.domain === 'quantity') {
    let quantity = toQuantityValue(only.value, '');
    for (const factor of factors) {
      quantity = {
        value: multiplyDecimalTexts(quantity.value, factor),
        unit: quantity.unit,
      };
    }
    return valueOf(quantity, 'quantity');
  }
  let amount = asDecimalString(String(toDurationValue(only.value, '').amount));
  for (const factor of factors) amount = multiplyDecimalTexts(amount, factor);
  const rounded = Number(roundDecimal(amount, 0, 'half_up'));
  if (!isSafeInteger(rounded) || rounded < 0) {
    throw new AxiomError('ENGINE_ERROR', 'a duration result must be a non-negative whole number');
  }
  return valueOf({ amount: rounded, unit: toDurationValue(only.value, '').unit }, 'duration');
}

/**
 * `/` over measured values: one unit divided by the same unit is a plain decimal ratio, and a
 * measured value divided by a unit-less number keeps its unit. `number / measured` names no
 * unit and is refused.
 */
function divideMeasured(values: readonly EvaluatedValue[]): Evaluated {
  const [left, right] = values;
  if (left === undefined || right === undefined) return valueOf(UNKNOWN);
  const leftMeasured =
    left.domain === 'money' || left.domain === 'quantity' || left.domain === 'duration';
  const rightMeasured =
    right.domain === 'money' || right.domain === 'quantity' || right.domain === 'duration';
  if (leftMeasured && rightMeasured) {
    if (left.domain !== right.domain) return unitError('/', domainName(left), domainName(right));
    if (left.domain === 'money') {
      const dividend = toMoneyValue(left.value, '');
      const divisor = toMoneyValue(right.value, '');
      compareMoney(dividend, divisor, '');
      return valueOf(divideDecimalTexts(moneyMinor(dividend), moneyMinor(divisor)), 'decimal');
    }
    if (left.domain === 'quantity') {
      compareQuantities(left.value, right.value, '');
      return valueOf(
        divideDecimalTexts(toQuantityValue(left.value).value, toQuantityValue(right.value).value),
        'decimal',
      );
    }
    compareDurations(left.value, right.value, '');
    return valueOf(
      divideDecimalTexts(
        asDecimalString(String(toDurationValue(left.value).amount)),
        asDecimalString(String(toDurationValue(right.value).amount)),
      ),
      'decimal',
    );
  }
  if (leftMeasured) {
    if (!isNumericValue(right)) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `\`/\` requires a unit-less number beside ${domainName(left)}, got ${domainName(right)}`,
      );
    }
    const divisor = numericText(right.value, '');
    if (left.domain === 'money') {
      const money = toMoneyValue(left.value, '');
      const rounded = divideRoundDecimal(moneyMinor(money), divisor, 0, 'half_up');
      return valueOf(moneyFromMinor(rounded, money.currency, money.scale, 'half_up'), 'money');
    }
    if (left.domain === 'quantity') {
      const quantity = toQuantityValue(left.value, '');
      return valueOf(
        { value: divideDecimalTexts(quantity.value, divisor), unit: quantity.unit },
        'quantity',
      );
    }
    const duration = toDurationValue(left.value, '');
    // One rounding from the exact rational: dividing at the 34-digit precision and then
    // rounding that quotient to a whole unit rounded twice, so a quotient just below one half
    // answered one unit. The money path already had the single-rounding form.
    const rounded = Number(
      divideRoundDecimal(asDecimalString(String(duration.amount)), divisor, 0, 'half_up'),
    );
    if (!isSafeInteger(rounded) || rounded < 0) {
      throw new AxiomError('ENGINE_ERROR', 'a duration result must be a non-negative whole number');
    }
    return valueOf({ amount: rounded, unit: duration.unit }, 'duration');
  }
  if (rightMeasured) return unitError('/', 'number', domainName(right));
  return numericOperation('/', left, right);
}

/**
 * `+` and `-` over money: exactly minor units once `moneyAdd`/`moneySub` has checked that the
 * currency and scale agree. A `*` with a money operand is the scaling form and is decided in
 * `multiplyMeasured`; unary `-` is not a money form an author can write (`EXPR-12.1.4`).
 */
function moneyArithmetic(op: '+' | '-', values: readonly EvaluatedValue[]): EvaluatedValue {
  if (values.length === 1) {
    throw new AxiomError('ENGINE_ERROR', 'unary `-` is not defined on money');
  }
  const [first, ...rest] = values;
  if (first === undefined) return valueOf(UNKNOWN);
  let total = toMoneyValue(first.value, '');
  for (const value of rest) {
    if (value.domain !== 'money') {
      throw new AxiomError('ENGINE_ERROR', `\`${op}\` requires operands of one domain`);
    }
    total =
      op === '+'
        ? moneyAdd(total, toMoneyValue(value.value, ''), '')
        : moneySub(total, toMoneyValue(value.value, ''), '');
  }
  return valueOf(total, 'money');
}

/**
 * `+` and `-` over quantities: exact decimal arithmetic once `quantityAdd`/`quantitySub` has
 * checked that every operand names the same unit. `*` and unary `-` are not quantity forms, and
 * a mixed unit raises rather than being converted, because v1 defines no conversion.
 */
function quantityArithmetic(
  op: '+' | '-' | '*' | '/',
  values: readonly EvaluatedValue[],
): EvaluatedValue {
  if (op !== '+' && op !== '-') {
    throw new AxiomError('ENGINE_ERROR', `\`${op}\` is not defined on quantity`);
  }
  if (values.length === 1) {
    throw new AxiomError('ENGINE_ERROR', 'unary `-` is not defined on quantity');
  }
  const [first, ...rest] = values;
  if (first === undefined) return valueOf(UNKNOWN);
  let total = toQuantityValue(first.value, '');
  for (const value of rest) {
    if (value.domain !== 'quantity') {
      throw new AxiomError('ENGINE_ERROR', `\`${op}\` requires operands of one domain`);
    }
    total =
      op === '+'
        ? quantityAdd(total, toQuantityValue(value.value, ''), '')
        : quantitySub(total, toQuantityValue(value.value, ''), '');
  }
  return valueOf(total, 'quantity');
}

/**
 * `+` and `-` over durations: whole-number arithmetic once `durationAdd`/`durationSub` has
 * checked that every operand names the same unit. `*` and unary `-` are not duration forms, and a
 * mixed unit raises rather than being converted, because v1 defines no unit conversion.
 */
function durationArithmetic(
  op: '+' | '-' | '*' | '/',
  values: readonly EvaluatedValue[],
): EvaluatedValue {
  if (op !== '+' && op !== '-') {
    throw new AxiomError('ENGINE_ERROR', `\`${op}\` is not defined on duration`);
  }
  if (values.length === 1) {
    throw new AxiomError('ENGINE_ERROR', 'unary `-` is not defined on duration');
  }
  const [first, ...rest] = values;
  if (first === undefined) return valueOf(UNKNOWN);
  let total = toDurationValue(first.value, '');
  for (const value of rest) {
    if (value.domain !== 'duration') {
      throw new AxiomError('ENGINE_ERROR', `\`${op}\` requires operands of one domain`);
    }
    total =
      op === '+'
        ? durationAdd(total, toDurationValue(value.value, ''), '')
        : durationSub(total, toDurationValue(value.value, ''), '');
  }
  return valueOf(total, 'duration');
}

/** Unary `-`: exact numeric negation of one operand. */
function negate(operand: EvaluatedValue): EvaluatedValue {
  if (!isNumericOperand(operand)) {
    throw new AxiomError('ENGINE_ERROR', 'unary `-` requires a numeric operand');
  }
  if (operand.domain === 'integer' && typeof operand.value === 'number') {
    const value = -operand.value;
    if (!isSafeInteger(value)) {
      throw new AxiomError('ENGINE_ERROR', 'integer negation overflows the canonical range');
    }
    return valueOf(value === 0 ? 0 : value, 'integer');
  }
  return valueOf(negateDecimalText(numericText(operand.value, '')), 'decimal');
}

function stringOperand(operand: EvaluatedValue): string {
  if (typeof operand.value !== 'string' || operand.domain !== 'string') {
    throw new AxiomError('ENGINE_ERROR', '`+` requires two strings to concatenate');
  }
  return operand.value;
}

function numericOperation(
  op: '+' | '-' | '*' | '/',
  left: EvaluatedValue,
  right: EvaluatedValue,
): EvaluatedValue {
  if (!isNumericOperand(left) || !isNumericOperand(right)) {
    throw new AxiomError('ENGINE_ERROR', `operands of ${op} are not numeric`);
  }
  // `/` always answers a decimal, even for two integers: `7 / 2` is `3.5`, not a truncation.
  const bothIntegers = op !== '/' && left.domain === 'integer' && right.domain === 'integer';
  if (bothIntegers && typeof left.value === 'number' && typeof right.value === 'number') {
    return valueOf(safeIntegerOperation(op, left.value, right.value), 'integer');
  }
  const a = numericText(left.value, '');
  const b = numericText(right.value, '');
  return valueOf(applyDecimalOperation(op, a, b), 'decimal');
}

/** An integer operation that overflows the canonical range is `ENGINE_ERROR`. */
function safeIntegerOperation(op: '+' | '-' | '*', left: number, right: number): number {
  const a = BigInt(left);
  const b = BigInt(right);
  const result = op === '+' ? a + b : op === '-' ? a - b : a * b;
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  if (result > max || result < -max) {
    throw new AxiomError('ENGINE_ERROR', `integer ${op} overflows the canonical range`);
  }
  return Number(result);
}

/** Decimal arithmetic is exact, so a result beyond 34 significant digits fails. */
function applyDecimalOperation(
  op: '+' | '-' | '*' | '/',
  left: DecimalString,
  right: DecimalString,
): DecimalString {
  switch (op) {
    case '+':
      return sumDecimalTexts([left, right]);
    case '-':
      return subtractDecimalTexts(left, right);
    case '*':
      return multiplyDecimalTexts(left, right);
    case '/':
      return divideDecimalTexts(left, right);
  }
}
