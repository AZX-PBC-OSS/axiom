import {
  AxiomDecimal,
  TIME_PATTERN,
  asDecimalString,
  canonicalDecimal,
  compareDecimalTexts,
  formatClockTime,
  parseClockTime,
  parseInstant,
  tryParsePlainDate,
} from '@azx-pbc/axiom-runtime';

/** Outcome of parsing one manual latitude or longitude draft against exact decimal bounds. */
export type CoordinateMemberParse =
  | { readonly kind: 'empty' }
  | { readonly kind: 'partial' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'range' }
  | { readonly kind: 'value'; readonly value: string };

const LENIENT_DECIMAL_INPUT = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/u;

/**
 * Reads one manual latitude or longitude entry against its exact decimal-degree bounds.
 *
 * Signs, bare decimal points, trailing points, and `-0` stay partial while typing so
 * character-by-character entry never erases or accuses the user mid-keystroke; complete decimal
 * spellings (`51.50`, `.5`, `-.5`, `+12.5`) are canonicalised through `AxiomDecimal` and
 * range-checked with `compareDecimalTexts`.
 */
export function parseCoordinateMember(
  raw: string,
  low: string,
  high: string,
): CoordinateMemberParse {
  const text = raw.trim();
  if (text === '') return { kind: 'empty' };
  if (
    text === '-' ||
    text === '+' ||
    text === '.' ||
    text === '-.' ||
    text === '+.' ||
    text === '-0' ||
    /^[+-]?\d+\.$/u.test(text)
  ) {
    return { kind: 'partial' };
  }
  if (!LENIENT_DECIMAL_INPUT.test(text)) return { kind: 'invalid' };
  let canonical: string;
  try {
    canonical = canonicalDecimal(new AxiomDecimal(text));
  } catch {
    return { kind: 'invalid' };
  }
  const value = asDecimalString(canonical);
  if (compareDecimalTexts(value, asDecimalString(low)) < 0) return { kind: 'range' };
  if (compareDecimalTexts(value, asDecimalString(high)) > 0) return { kind: 'range' };
  return { kind: 'value', value };
}

/** Outcome of parsing one buffered local time or UTC instant draft. */
export type TemporalParse =
  | { readonly kind: 'empty' }
  | { readonly kind: 'partial' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'value'; readonly value: string };

/** Whether `text` is a valid non-empty prefix of `HH:MM` or `HH:MM:SS`. */
export function isTimePrefix(text: string): boolean {
  switch (text.length) {
    case 1:
      return /^[0-2]$/u.test(text);
    case 2:
      return /^(?:[01][0-9]|2[0-3])$/u.test(text);
    case 3:
      return /^(?:[01][0-9]|2[0-3]):$/u.test(text);
    case 4:
      return /^(?:[01][0-9]|2[0-3]):[0-5]$/u.test(text);
    case 5:
      return /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/u.test(text);
    case 6:
      return /^(?:[01][0-9]|2[0-3]):[0-5][0-9]:$/u.test(text);
    case 7:
      return /^(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5]$/u.test(text);
    default:
      return false;
  }
}

/** Parses a local time draft without throwing on intermediate keystrokes. */
export function parseTimeDraft(raw: string): TemporalParse {
  const trimmed = raw.trim();
  if (trimmed === '') return { kind: 'empty' };
  if (TIME_PATTERN.test(trimmed)) {
    const parts = trimmed.split(':');
    const canonical = formatClockTime({
      hours: Number(parts[0]),
      minutes: Number(parts[1]),
      seconds: parts[2] === undefined ? 0 : Number(parts[2]),
    });
    try {
      parseClockTime(canonical);
      return { kind: 'value', value: canonical };
    } catch {
      return { kind: 'invalid' };
    }
  }
  return isTimePrefix(trimmed) ? { kind: 'partial' } : { kind: 'invalid' };
}

/** Whether `text` is a valid non-empty prefix of `YYYY-MM-DDTHH:mm:ss.sssZ`. */
export function isInstantPrefix(text: string): boolean {
  if (text.length === 0 || text.length > 24) return false;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index] ?? '';
    if (index === 4 || index === 7) {
      if (ch !== '-') return false;
    } else if (index === 10) {
      if (ch !== 'T') return false;
    } else if (index === 13 || index === 16) {
      if (ch !== ':') return false;
    } else if (index === 19) {
      if (ch !== '.' && ch !== 'Z') return false;
      if (ch === 'Z' && text.length > 20) return false;
    } else if (index === 23) {
      if (ch !== 'Z') return false;
    } else if (!/^[0-9]$/u.test(ch)) {
      return false;
    }
  }
  if (text.length >= 6 && !/^[01]$/u.test(text[5] ?? '')) return false;
  if (text.length >= 7) {
    const month = Number(text.slice(5, 7));
    if (month < 1 || month > 12) return false;
  }
  if (text.length >= 9 && !/^[0-3]$/u.test(text[8] ?? '')) return false;
  if (text.length >= 10 && tryParsePlainDate(text.slice(0, 10)) === undefined) return false;
  if (text.length >= 12 && !/^[0-2]$/u.test(text[11] ?? '')) return false;
  if (text.length >= 13) {
    const hour = Number(text.slice(11, 13));
    if (hour > 23) return false;
  }
  if (text.length >= 15 && !/^[0-5]$/u.test(text[14] ?? '')) return false;
  if (text.length >= 18 && !/^[0-5]$/u.test(text[17] ?? '')) return false;
  return true;
}

const WHOLE_SECOND_INSTANT = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\dZ$/u;

/** Parses a UTC instant draft without throwing on intermediate keystrokes. */
export function parseInstantDraft(raw: string): TemporalParse {
  const trimmed = raw.trim();
  if (trimmed === '') return { kind: 'empty' };
  const candidate = WHOLE_SECOND_INSTANT.test(trimmed) ? `${trimmed.slice(0, -1)}.000Z` : trimmed;
  try {
    return { kind: 'value', value: parseInstant(candidate) };
  } catch {
    return isInstantPrefix(trimmed) ? { kind: 'partial' } : { kind: 'invalid' };
  }
}
