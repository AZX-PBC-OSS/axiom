import {
  asDecimalString,
  parseDecimal,
  parseInstant,
  parsePlainDate,
  toMoneyValue,
  tryDecimalString,
} from '@azx-pbc/axiom-runtime';
import type { ExprNode, LiteralNode, WireValue } from '@azx-pbc/axiom-runtime';
import { ExpressionCompileError } from '../diagnostics.js';
import type { TokenStream } from './stream.js';

/**
 * The canonical spelling a non-canonical typed decimal most likely means.
 *
 * A typed literal states a value, not a wire spelling, so the same repair the untyped lexer
 * applies to `1.50` — drop trailing fractional zeros, and write a whole value without its
 * point — names what the author should have typed. Only a repair that is itself canonical
 * text is offered: a leading zero, an exponent or a second point has no repair here, and the
 * refusal keeps its original message. `-0` is repaired to `0` because the canonical-text
 * contract forbids the signed zero.
 */
function repairedDecimal(value: string): string | undefined {
  const sign = value.startsWith('-') ? '-' : '';
  const unsigned = value.slice(sign.length);
  const dot = unsigned.indexOf('.');
  if (dot === -1) {
    const canonical = sign === '-' && unsigned === '0' ? '0' : undefined;
    return canonical !== undefined && canonical !== value ? canonical : undefined;
  }
  const whole = unsigned.slice(0, dot);
  const fraction = unsigned.slice(dot + 1).replace(/0+$/, '');
  const text = fraction === '' ? `${sign}${whole}` : `${sign}${whole}.${fraction}`;
  const canonical = text === '-0' ? '0' : text;
  if (canonical === value) return undefined;
  return tryDecimalString(canonical) === undefined ? undefined : canonical;
}

/** A typed scalar literal: the spelling must already be canonical. */
export function typedScalarLiteral(
  keyword: 'decimal' | 'date' | 'instant',
  value: string,
  offset: number,
): LiteralNode {
  try {
    // A typed decimal literal is held to the same 34-significant-digit bound as an untyped
    // one: a literal the engine cannot carry must not
    // reach an artifact as a value no comparison, rounding or arithmetic will accept.
    if (keyword === 'decimal') {
      const canonical = asDecimalString(value);
      parseDecimal(canonical);
      return { kind: 'literal', domain: 'decimal', value: canonical };
    }
    if (keyword === 'date') {
      parsePlainDate(value);
      return { kind: 'literal', domain: 'date', value };
    }
    parseInstant(value);
    return { kind: 'literal', domain: 'instant', value };
  } catch (error) {
    const refused =
      error instanceof Error ? error.message : `\`${keyword}\` literal is not canonical`;
    const repair = keyword === 'decimal' ? repairedDecimal(value) : undefined;
    throw new ExpressionCompileError(
      'EXPR_PARSE_ERROR',
      offset,
      repair === undefined ? refused : `${refused}; write \`${repair}\``,
      [],
      repair,
    );
  }
}

/** The `money { "minor": ..., "currency": ..., "scale": ... }` literal. */
/**
 * `money "5000.00" "AUD"`: an amount and a currency, the scale taken from the amount's own
 * fraction digits.
 *
 * This is the literal form for a threshold an author writes by hand. The alternative — taking
 * the scale from the value it is compared with — is unsound: the other side of a comparison is
 * not always a declared field (it may be a literal, a computed `money_from_minor`, or a table
 * column with no domain at all), and a literal whose type depended on its context would not be
 * a literal. So the amount states the scale by its spelling, exactly as a money value states
 * it on the wire: `"5000.00"` is `AUD/2` and `"5000"` is `AUD/0`. The trailing zeros are
 * meaningful here, unlike canonical `decimal` text, because they are the declaration.
 */
export function parseMoneySpelling(stream: TokenStream): ExprNode {
  const amount = stream.next();
  if (amount.kind !== 'string') {
    throw new ExpressionCompileError(
      'EXPR_PARSE_ERROR',
      amount.offset,
      'money requires a quoted amount, such as `money "5000.00" "AUD"`',
    );
  }
  const currency = stream.next();
  if (currency.kind !== 'string') {
    throw new ExpressionCompileError(
      'EXPR_PARSE_ERROR',
      currency.offset,
      'money requires a quoted currency code after the amount, such as `money "5000.00" "AUD"`',
    );
  }
  const match = /^(-?)(0|[1-9][0-9]*)(?:\.([0-9]{1,6}))?$/.exec(amount.value);
  if (match === null) {
    throw new ExpressionCompileError(
      'EXPR_PARSE_ERROR',
      amount.offset,
      'money amount must be decimal text with at most six fraction digits, such as `"5000.00"`',
    );
  }
  if (!/^[A-Z]{3}$/.test(currency.value)) {
    throw new ExpressionCompileError(
      'EXPR_PARSE_ERROR',
      currency.offset,
      'money currency must be three upper-case ASCII letters',
    );
  }
  const [, sign = '', whole = '0', fraction = ''] = match;
  const minor = BigInt(`${whole}${fraction}`).toString();
  return stream.node({
    kind: 'literal',
    domain: 'money',
    value: {
      minor: sign === '-' && minor !== '0' ? `-${minor}` : minor,
      currency: currency.value,
      scale: fraction.length,
    },
  });
}

export function parseMoneyLiteral(stream: TokenStream): ExprNode {
  stream.expectPunctuation('{');
  const members: Record<string, WireValue> = {};
  const expectKey = (key: string): void => {
    const token = stream.next();
    if (token.kind !== 'string' || token.value !== key) {
      throw new ExpressionCompileError(
        'EXPR_PARSE_ERROR',
        token.offset,
        `a money literal declares \`"${key}"\` here`,
      );
    }
    stream.expectPunctuation(':');
  };
  const readString = (what: string): string => {
    const token = stream.next();
    if (token.kind !== 'string') {
      throw new ExpressionCompileError(
        'EXPR_PARSE_ERROR',
        token.offset,
        `money ${what} must be a quoted string`,
      );
    }
    return token.value;
  };
  expectKey('minor');
  members['minor'] = readString('minor');
  stream.expectPunctuation(',');
  expectKey('currency');
  members['currency'] = readString('currency');
  stream.expectPunctuation(',');
  expectKey('scale');
  const scale = stream.next();
  if (scale.kind !== 'integer' || scale.value < 0) {
    throw new ExpressionCompileError(
      'EXPR_PARSE_ERROR',
      scale.offset,
      'money scale must be a non-negative integer literal',
    );
  }
  members['scale'] = scale.value;
  stream.expectPunctuation('}');
  try {
    const money = toMoneyValue(members);
    return stream.node({ kind: 'literal', domain: 'money', value: money });
  } catch (error) {
    throw new ExpressionCompileError(
      'EXPR_PARSE_ERROR',
      stream.peek().offset,
      error instanceof Error ? error.message : 'money literal is not canonical',
    );
  }
}
