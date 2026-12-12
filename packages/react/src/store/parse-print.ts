import {
  AxiomError,
  DECIMAL_TEXT_PATTERN,
  formatPlainDate,
  isE164PhoneNumber,
  isRecord,
  moneyFromMinor,
  parsePlainDate,
  tryDecimalString,
} from '@azx-pbc/axiom-runtime';
import type { CompiledField, MoneyValue, WireValue } from '@azx-pbc/axiom-runtime';
import { resolveCopyLocale, type CopyLocale } from '../shared-copy/locales.js';

/**
 * The one text↔value contract a buffered input is bound to.
 *
 * A control's text passes through states the wire cannot hold — `12.`, `-`, `+`, `2026-0` —
 * so the text is never the value. A parse answers with one of three states: a wire value the
 * session can take, a partial entry that is still being typed, or an entry the format refuses
 * with a stable reason key the host translates. Only the first is ever written.
 */
export type BufferedFormat =
  | { readonly kind: 'decimal' }
  | { readonly kind: 'integer' }
  | { readonly kind: 'money' }
  /**
   * An exact amount and the unit its field is measured in. The unit is the one the control's
   * picker currently shows, so one text entry writes both members of the wire value.
   */
  | { readonly kind: 'quantity'; readonly unit: string }
  | { readonly kind: 'phone' }
  | { readonly kind: 'date' };

/**
 * Why one text entry cannot be a value.
 *
 * These are stable keys, not prose: the layer is headless and has no locale, so a host renders
 * them through its own catalogue (`parseError` plus `parseErrorParams`). A key is also what a
 * test can pin, while an English sentence would change with the wording.
 */
export type BufferRefusalReason =
  | 'buffer.decimal.one_point'
  | 'buffer.decimal.digits'
  | 'buffer.decimal.fraction_digits'
  | 'buffer.decimal.not_canonical'
  | 'buffer.integer.digits'
  | 'buffer.integer.no_point'
  | 'buffer.integer.not_safe'
  | 'buffer.money.not_amount'
  | 'buffer.money.scale_exceeded'
  | 'buffer.phone.e164'
  | 'buffer.date.nonexistent_day'
  | 'buffer.date.format';

/** One refusal, with the values its message interpolates. */
export interface BufferRefusal {
  readonly reason: BufferRefusalReason;
  readonly params?: Readonly<Record<string, string | number>>;
}

/** The locale's punctuation for one decimal number, as an input expects to read it. */
export interface NumericSeparators {
  /** The mark between the whole part and the fraction (`125,50` in `es`). */
  readonly decimal: string;
  /** The mark between digit groups (`1.234` in `es`). */
  readonly group: string;
  /**
   * CLDR's `minimumGroupingDigits`: how many digits beyond three must appear before a group mark
   * is printed (`1` groups from four digits; `2` leaves four-digit integers ungrouped and starts
   * at five, matching Spanish and Italian). Defaults to `1`.
   */
  readonly minimumGroupingDigits?: 1 | 2 | undefined;
}

/** The separators a contract without a locale reads: the canonical `125.50` and `1,234`. */
const DEFAULT_SEPARATORS: NumericSeparators = Object.freeze({
  decimal: '.',
  group: ',',
});

/**
 * The decimal and grouping marks this layer reads for one language.
 *
 * It is a vendored table, not the host's locale database: the package must render the same entry
 * on Node, in a browser and on a device, exactly as it reads plural rules from its own registry.
 * The marks cover every locale the reference host ships (en, es, fr, de, ru, it, zh, ar, pt);
 * Chinese and Arabic are listed explicitly so neither depends on the canonical fallback. Arabic
 * uses the ASCII decimal and group marks to match the display layer and Western digit policy, so
 * an entry prints and accepts the same spelling the page displays. A language outside this table
 * keeps the canonical `.` decimal and `,` group, and a host with another convention may pass
 * `separators` explicitly. An entry the chosen marks cannot parse is refused rather than guessed
 * at.
 */
const LOCALE_SEPARATORS: Readonly<Record<CopyLocale, NumericSeparators>> = Object.freeze({
  en: DEFAULT_SEPARATORS,
  es: Object.freeze({ decimal: ',', group: '.', minimumGroupingDigits: 2 as const }),
  de: Object.freeze({ decimal: ',', group: '.' }),
  it: Object.freeze({ decimal: ',', group: '.', minimumGroupingDigits: 2 as const }),
  pt: Object.freeze({ decimal: ',', group: '.' }),
  fr: Object.freeze({ decimal: ',', group: ' ' }),
  ru: Object.freeze({ decimal: ',', group: ' ' }),
  zh: DEFAULT_SEPARATORS,
  ar: DEFAULT_SEPARATORS,
});

/**
 * The marks one requested locale resolves to, through the package's single locale authority.
 *
 * `resolveCopyLocale` trims, lowercases, and splits the tag, so `ES-MX`, `es_MX`, and `' fr '`
 * read their language's marks; an unknown, blank, or omitted tag reads the canonical marks. The
 * resolved locale indexes an exhaustively typed table, so no caller tag ever becomes a property
 * lookup on this object.
 */
function separatorsOf(locale: string | undefined): NumericSeparators {
  const resolved = resolveCopyLocale(locale);
  return resolved === undefined ? DEFAULT_SEPARATORS : LOCALE_SEPARATORS[resolved];
}

/** What one text entry means to the session. */
export type ParseOutcome =
  | { readonly kind: 'value'; readonly value: WireValue }
  | { readonly kind: 'partial' }
  | ({ readonly kind: 'invalid' } & BufferRefusal);

/**
 * The resolved format: the kind the control asks for, and the money domain when it is money.
 *
 * `currency` and `scale` are the field declaration's, never the host's: a money field's
 * declaration is mandatory, so two fields with different currencies cannot share a parser and
 * no host needs per-field format configuration.
 */
export interface FormatContract {
  readonly format: BufferedFormat;
  readonly currency?: string;
  /**
   * The declared fractional-digit bound. A money amount uses it to place the minor units; a
   * quantity uses it to refuse an amount the declaration cannot hold. A quantity with no stated
   * scale reads `0`, the integer quantity.
   */
  readonly scale?: number;
  /** The marks the entry may use. Absent reads the canonical `.` decimal and `,` group. */
  readonly separators?: NumericSeparators;
}

/**
 * The contract one field is buffered against.
 *
 * A `money` format with no declared `(currency, scale)` is a programmer error rather than a
 * default: guessing a currency would print an amount the record never held. `locale` is the
 * host's request for that control's punctuation; it changes which marks parse and print, never
 * the value the record holds.
 */
export function formatContractOf(
  field: CompiledField,
  format: BufferedFormat,
  locale?: string,
  separators?: NumericSeparators,
): FormatContract {
  const marks = separators ?? separatorsOf(locale);
  if (format.kind === 'quantity') {
    if (field.units === undefined) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `a quantity buffer needs the declared units of ${field.fieldId}; its declaration states none`,
        field.fieldId,
      );
    }
    if (!field.units.includes(format.unit)) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `the unit ${format.unit} is not one ${field.fieldId} declares`,
        field.fieldId,
      );
    }
    return { format, scale: field.scale ?? 0, separators: marks };
  }
  if (format.kind !== 'money') return { format, separators: marks };
  if (field.currency === undefined || field.scale === undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `a money buffer needs the declared (currency, scale) of ${field.fieldId}; its declaration states none`,
      field.fieldId,
    );
  }
  return { format, currency: field.currency, scale: field.scale, separators: marks };
}

/**
 * The identity of a contract's text, compared by value.
 *
 * `formatContractOf` builds a fresh object on every render, so a buffer cannot compare the
 * contract its text was entered under with the object the control now holds. This spelling names
 * every member that changes how text is read or written, so two renders of the same format agree
 * and a locale or declaration change does not.
 */
export function contractSignature(contract: FormatContract): string {
  const format = contract.format;
  const unit = format.kind === 'quantity' ? format.unit : '';
  const marks = contract.separators ?? DEFAULT_SEPARATORS;
  return [
    format.kind,
    unit,
    contract.currency ?? '',
    contract.scale === undefined ? '' : String(contract.scale),
    marks.decimal,
    marks.group,
    String(marks.minimumGroupingDigits ?? 1),
  ].join('\u0000');
}

/** The text a committed value shows, or empty text for the authored empty value. */
export function printEntry(value: WireValue | undefined, contract: FormatContract): string {
  if (value === undefined || value === null) return '';
  switch (contract.format.kind) {
    case 'decimal':
      return typeof value === 'string' || typeof value === 'number'
        ? printDecimalText(String(value), contract)
        : '';
    case 'integer':
    case 'phone':
    case 'date':
      return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
    case 'money':
      return isMoney(value) ? printMoney(value, contract) : '';
    case 'quantity':
      return printQuantity(value, contract);
  }
}

/** The wire value one text entry names, or why it names none yet. */
export function parseEntry(text: string, contract: FormatContract): ParseOutcome {
  if (text.trim() === '') return { kind: 'value', value: null };
  const separators = contract.separators ?? DEFAULT_SEPARATORS;
  switch (contract.format.kind) {
    case 'decimal':
      return parseDecimalText(text.trim(), false, separators);
    case 'integer':
      return parseIntegerText(text.trim(), separators);
    case 'money':
      return parseMoneyText(text.trim(), contract, separators);
    case 'quantity':
      return parseQuantityText(text.trim(), contract, separators);
    case 'phone':
      return parsePhoneText(text.trim());
    case 'date':
      return parseDateText(text.trim());
  }
}

/** Canonical digit text with no leading zeros; the amount zero loses its sign too. */
function stripLeadingZeros(digits: string): string {
  const without = digits.replace(/^0+(?=[0-9])/, '');
  return without === '0' ? '0' : without;
}

/**
 * One digit run with the locale's grouping removed, or `undefined` when the groups are malformed.
 *
 * A group mark is accepted only between groups: the first group is one to three digits and every
 * later one is exactly three, so `1,20` is refused rather than read as `120`.
 */
function ungroupDigits(whole: string, group: string): string | undefined {
  const negative = whole.startsWith('-');
  const body = negative ? whole.slice(1) : whole;
  if (body === '') return negative ? '-' : '';
  if (!body.includes(group)) {
    return /^[0-9]*$/.test(body) ? `${negative ? '-' : ''}${body}` : undefined;
  }
  const groups = body.split(group);
  const [first = '', ...rest] = groups;
  if (!/^[0-9]{1,3}$/.test(first)) return undefined;
  if (rest.some((entry) => !/^[0-9]{3}$/.test(entry))) return undefined;
  return `${negative ? '-' : ''}${groups.join('')}`;
}

/** The spaces a spreadsheet export may carry where a person saw the group mark. */
const PASTED_SPACE = /[\u00A0\u202F]/g;

/**
 * Pasted grouping spaces as the mark the entry reads.
 *
 * A no-break space and a narrow no-break space become the group mark when the entry reads a
 * space-like group (`fr`, `ru`, or a host override in the same family), and the plain space
 * otherwise. Under any other marks the plain space is still no group mark, so the entry keeps
 * its refusal, and a host override that names a non-breaking group keeps reading it.
 */
function normalizePastedSpaces(body: string, group: string): string {
  const target = group === ' ' || group === '\u00A0' || group === '\u202F' ? group : ' ';
  return body.replace(PASTED_SPACE, target);
}

/**
 * One leading plus as no sign, so a pasted `+12.50` reads as the amount it names.
 *
 * A bare `+` is a half-typed entry, like `-`. A plus followed by another sign (`+-12`) is no
 * sign at all and stays refused.
 */
function withoutLeadingPlus(body: string): string | undefined {
  if (!body.startsWith('+')) return body;
  const rest = body.slice(1);
  if (rest.startsWith('-') || rest.startsWith('+')) return undefined;
  return rest;
}

/**
 * One decimal entry, in the locale's punctuation, as canonical wire text.
 *
 * The decimal mark is taken before the group mark: `1.234,56` under `de` is a grouped thousand
 * and a fraction, while `1,234.56` under `en` is the same amount. A mark used twice as a decimal
 * is refused (`12,3,4`), and a group mark inside the fraction is refused rather than stripped, so
 * an ambiguous entry never becomes a number the user did not type. Pasted text is normalised
 * first: the two spreadsheet spaces become the group mark where that mark is itself a space,
 * else the plain space, and one leading plus is dropped, while anything else keeps its refusal.
 */
function parseDecimalText(
  body: string,
  integerOnly: boolean,
  separators: NumericSeparators,
): ParseOutcome {
  const { decimal, group } = usableSeparators(separators);
  const unsigned = withoutLeadingPlus(normalizePastedSpaces(body, group));
  if (unsigned === undefined) {
    return {
      kind: 'invalid',
      reason: integerOnly ? 'buffer.integer.digits' : 'buffer.decimal.digits',
    };
  }
  const parts = unsigned.split(decimal);
  if (parts.length > 2) {
    return { kind: 'invalid', reason: 'buffer.decimal.one_point' };
  }
  const wholeRaw = parts[0] ?? '';
  const fraction = parts[1];
  const plainWhole = ungroupDigits(wholeRaw, group);
  if (plainWhole === undefined) {
    return {
      kind: 'invalid',
      reason: integerOnly ? 'buffer.integer.digits' : 'buffer.decimal.digits',
    };
  }
  if (fraction !== undefined && !/^[0-9]*$/.test(fraction)) {
    // A group mark in the fraction is one of these characters; it is refused with the fraction
    // message rather than silently removed.
    return { kind: 'invalid', reason: 'buffer.decimal.fraction_digits' };
  }
  if (integerOnly && fraction !== undefined) {
    return { kind: 'invalid', reason: 'buffer.integer.no_point' };
  }
  const negative = plainWhole.startsWith('-');
  const digits = stripLeadingZeros(negative ? plainWhole.slice(1) : plainWhole);
  // The integer part alone, or the point with no digit after it, is an entry still being typed.
  if (digits === '' || fraction === '') return { kind: 'partial' };
  const trimmed = fraction === undefined ? '' : fraction.replace(/0+$/, '');
  const text =
    trimmed === ''
      ? `${negative && digits !== '0' ? '-' : ''}${digits}`
      : `${negative ? '-' : ''}${digits}.${trimmed}`;
  if (!DECIMAL_TEXT_PATTERN.test(text)) {
    return { kind: 'invalid', reason: 'buffer.decimal.not_canonical' };
  }
  return { kind: 'value', value: text };
}

/** The marks a parse may use; a table whose marks collide falls back to the canonical pair. */
function usableSeparators(separators: NumericSeparators): NumericSeparators {
  if (
    separators.decimal === '' ||
    separators.group === '' ||
    separators.decimal === separators.group
  ) {
    return DEFAULT_SEPARATORS;
  }
  return separators;
}

function parseIntegerText(text: string, separators: NumericSeparators): ParseOutcome {
  const parsed = parseDecimalText(text, true, separators);
  if (parsed.kind !== 'value') return parsed;
  const value = Number(parsed.value);
  if (!Number.isSafeInteger(value) || Object.is(value, -0)) {
    return { kind: 'invalid', reason: 'buffer.integer.not_safe' };
  }
  return { kind: 'value', value };
}

/** Matches a single Unicode currency symbol code point (BMP or astral). */
const CURRENCY_SYMBOL = /^\p{Sc}$/u;

/**
 * The UTF-16 width (1 for BMP, 2 for astral) of a currency symbol at the start or end of `text`,
 * or `0` if absent.
 */
function edgeCurrencyWidth(text: string, edge: 'start' | 'end'): number {
  if (text.length === 0) return 0;
  let start: number;
  let width: number;
  if (edge === 'start') {
    const codePoint = text.codePointAt(0);
    if (codePoint === undefined) return 0;
    start = 0;
    width = codePoint > 0xffff ? 2 : 1;
  } else {
    const lastUnit = text.charCodeAt(text.length - 1);
    // A low surrogate preceded by a high surrogate forms one astral code point of width 2.
    const isSurrogatePair =
      lastUnit >= 0xdc00 &&
      lastUnit <= 0xdfff &&
      text.length >= 2 &&
      text.charCodeAt(text.length - 2) >= 0xd800 &&
      text.charCodeAt(text.length - 2) <= 0xdbff;
    width = isSurrogatePair ? 2 : 1;
    start = text.length - width;
  }
  return CURRENCY_SYMBOL.test(text.slice(start, start + width)) ? width : 0;
}

/**
 * Strips at most one edge currency symbol (leading, after a leading sign, or trailing) in linear
 * time without regex backtracking.
 *
 * The declaration names the currency, so a symbol the text carries is not part of the amount:
 * `$1,234.56` and `1.234,56 €` read as the digits they surround, and `-$12.50`, `- $12.50`, and
 * `$-12.50` keep the sign. At most one edge symbol is removed, leaving any extra symbol
 * (`$$12.50`, `$12.50 €`, `12.50 €€`), interior symbol (`12 € 34`), or sign separated from digits
 * with no symbol (`- 12.50`) intact for the decimal parser to refuse.
 */
function withoutCurrencySymbol(text: string): string {
  // `parseEntry` trims `text` and handles blank input before dispatching here.
  const first = text[0];
  if (first === '-' || first === '+') {
    const afterSign = text.slice(1).trimStart();
    const width = edgeCurrencyWidth(afterSign, 'start');
    if (width > 0) {
      return `${first}${afterSign.slice(width).trimStart()}`;
    }
  }

  const leading = edgeCurrencyWidth(text, 'start');
  if (leading > 0) {
    return text.slice(leading).trimStart();
  }

  const trailing = edgeCurrencyWidth(text, 'end');
  if (trailing > 0) {
    return text.slice(0, text.length - trailing).trimEnd();
  }

  return text;
}

function parseMoneyText(
  text: string,
  contract: FormatContract,
  separators: NumericSeparators,
): ParseOutcome {
  const currency = contract.currency;
  const scale = contract.scale;
  if (currency === undefined || scale === undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'a money buffer needs a declared (currency, scale)',
      contract.format.kind,
    );
  }
  const decimal = parseDecimalText(withoutCurrencySymbol(text), false, separators);
  if (decimal.kind !== 'value') return decimal;
  if (decimal.value === null || typeof decimal.value !== 'string') {
    return { kind: 'invalid', reason: 'buffer.money.not_amount' };
  }
  const [whole = '', fraction = ''] = decimal.value.split('.');
  if (fraction.length > scale) {
    return {
      kind: 'invalid',
      reason: 'buffer.money.scale_exceeded',
      params: { scale },
    };
  }
  const digits = `${whole.replace('-', '')}${fraction.padEnd(scale, '0')}`;
  const canonical = stripLeadingZeros(digits);
  const minor = canonical === '0' || !decimal.value.startsWith('-') ? canonical : `-${canonical}`;
  const brandedMinor = tryDecimalString(minor);
  if (brandedMinor === undefined) {
    return { kind: 'invalid', reason: 'buffer.money.not_amount' };
  }
  return {
    kind: 'value',
    value: moneyFromMinor(brandedMinor, currency, scale, 'half_up'),
  };
}

/**
 * One quantity entry as the wire record `{ value, unit }`, `MODEL-2.1.21`.
 *
 * The amount is exact decimal text at the declaration's scale; the unit is the one the
 * control's picker holds, so the text and the picker always name one measured value. A scale of
 * zero is an integer quantity and refuses a decimal point, because the declaration cannot hold
 * the fraction the user typed.
 */
function parseQuantityText(
  text: string,
  contract: FormatContract,
  separators: NumericSeparators,
): ParseOutcome {
  if (contract.format.kind !== 'quantity') {
    throw new AxiomError('ENGINE_ERROR', 'a quantity parse needs a quantity format', text);
  }
  const scale = contract.scale;
  if (scale === undefined || !Number.isInteger(scale) || scale < 0) {
    throw new AxiomError('ENGINE_ERROR', 'a quantity buffer needs a declared scale', text);
  }
  const decimal = parseDecimalText(text, scale === 0, separators);
  if (decimal.kind !== 'value') return decimal;
  if (typeof decimal.value !== 'string') {
    return { kind: 'invalid', reason: 'buffer.decimal.not_canonical' };
  }
  const fraction = decimal.value.split('.')[1] ?? '';
  if (fraction.length > scale) {
    return {
      kind: 'invalid',
      reason: 'buffer.money.scale_exceeded',
      params: { scale },
    };
  }
  return { kind: 'value', value: { value: decimal.value, unit: contract.format.unit } };
}

function parsePhoneText(text: string): ParseOutcome {
  if (isE164PhoneNumber(text)) return { kind: 'value', value: text };
  const digitsOnly = /^\+?[0-9]*$/.test(text);
  if (digitsOnly && text.length <= 16 && (text.length <= 1 || text[1] !== '0')) {
    return { kind: 'partial' };
  }
  return { kind: 'invalid', reason: 'buffer.phone.e164' };
}

const PARTIAL_DATE = /^[0-9]{0,4}(?:-[0-9]{0,2}){0,2}$/;

function parseDateText(text: string): ParseOutcome {
  if (PARTIAL_DATE.test(text)) {
    // A spelling shorter than a full date is a half-typed one: no day is refused yet.
    if (text.length < 10) return { kind: 'partial' };
    try {
      return { kind: 'value', value: formatPlainDate(parsePlainDate(text)) };
    } catch (error) {
      if (error instanceof AxiomError) {
        // A complete-looking date that names no civil day is a refusal, not a half-typed entry.
        return { kind: 'invalid', reason: 'buffer.date.nonexistent_day' };
      }
      throw error;
    }
  }
  return { kind: 'invalid', reason: 'buffer.date.format' };
}

function isMoney(value: WireValue): value is MoneyValue {
  const raw: unknown = value;
  return isRecord(raw) && typeof raw['minor'] === 'string';
}

/** Canonical decimal text in the contract's grouping and decimal marks. */
function printDecimalText(raw: string, contract: FormatContract): string {
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const point = unsigned.indexOf('.');
  const whole = point === -1 ? unsigned : unsigned.slice(0, point);
  const fraction = point === -1 ? '' : unsigned.slice(point + 1);
  const marks = contract.separators ?? DEFAULT_SEPARATORS;
  const grouped = groupDigits(whole, marks.group, marks.minimumGroupingDigits ?? 1);
  return `${negative ? '-' : ''}${grouped}${fraction === '' ? '' : `${marks.decimal}${fraction}`}`;
}

/** The amount member of a committed quantity, in the locale's grouping and decimal punctuation. */
function printQuantity(value: WireValue, contract: FormatContract): string {
  const raw: unknown = value;
  if (!isRecord(raw)) return '';
  const amount = raw['value'];
  if (typeof amount !== 'string') return '';
  return printDecimalText(amount, contract);
}

/** `minor` rendered at the field's declared scale: `120000` at scale 2 is `1200.00`. */
function printMoney(value: MoneyValue, contract: FormatContract): string {
  const scale = contract.scale;
  if (scale === undefined || !Number.isInteger(scale) || scale < 0) return '';
  const negative = value.minor.startsWith('-');
  const digits = stripLeadingZeros(negative ? value.minor.slice(1) : value.minor).padStart(
    scale + 1,
    '0',
  );
  const whole = digits.slice(0, digits.length - scale);
  const marks = contract.separators ?? DEFAULT_SEPARATORS;
  const fraction = scale === 0 ? '' : `${marks.decimal}${digits.slice(digits.length - scale)}`;
  return `${negative && digits.replaceAll('0', '') !== '' ? '-' : ''}${groupDigits(whole, marks.group, marks.minimumGroupingDigits ?? 1)}${fraction}`;
}

/**
 * A digit run grouped from the right once it reaches the locale's minimum grouping width.
 *
 * The scale fixes the fraction; the group mark and minimum grouping threshold are the locale's,
 * and the value the record holds is still canonical text with no separators. Parsing removes the
 * same groups (`ungroupDigits`), so printing and reading one amount are inverses.
 */
function groupDigits(digits: string, group: string, minimumGroupingDigits: 1 | 2 = 1): string {
  if (group === '' || digits.length < 3 + minimumGroupingDigits) return digits;
  let grouped = '';
  for (let end = digits.length; end > 0; end -= 3) {
    const start = Math.max(0, end - 3);
    const part = digits.slice(start, end);
    grouped = grouped === '' ? part : `${part}${group}${grouped}`;
  }
  return grouped;
}
