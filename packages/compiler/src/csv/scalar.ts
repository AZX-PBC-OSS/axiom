import {
  AxiomError,
  DECIMAL_TEXT_PATTERN,
  INTEGER_TEXT_PATTERN,
  asDecimalString,
  assertNever,
  isWireValue,
  parseInstant,
  parsePlainDate,
} from '@azx-pbc/axiom-runtime';
import type { ScalarPrimitive, WireValue } from '@azx-pbc/axiom-runtime';

/**
 * The one admission path for a flat CSV cell's canonical scalar.
 *
 * Two CSV front-ends read cells — the dataset compiler and the scenario-matrix adapter — and
 * both must refuse the same spellings: a decimal with a trailing zero, an integer with a
 * leading zero or a leading `+`, `-0`, an unsafe integer, an impossible civil date. This
 * module is that rule, defined once beside the runtime pattern and parser each primitive
 * already owns.
 *
 * What a cell's *text* may say before it reaches here is the caller's dialect and stays in the
 * caller: a dataset reads the cell raw, while a scenario matrix requires a JSON string literal
 * for a text value and decodes it first. That difference is one line per caller; the numeric
 * and date admission below never has a second copy.
 */

/** The scalar a dataset column or scenario value states without a second dimension. */
export type CsvScalarPrimitive = Exclude<ScalarPrimitive, 'money'>;

/** One cell as the canonical value its primitive declares, or the reason it is not one. */
export type CellResult =
  | { readonly ok: true; readonly value: WireValue }
  | { readonly ok: false; readonly detail: string };

function refused(detail: string): CellResult {
  return { ok: false, detail };
}

/**
 * Reads a cell's text as the canonical spelling of `primitive`.
 *
 * The text is the value's own spelling, never a trimmed or repaired reading: a cell that is
 * not exactly canonical is refused with the sentence that names the repair.
 */
export function parseCanonicalScalarCell(text: string, primitive: CsvScalarPrimitive): CellResult {
  switch (primitive) {
    case 'string':
      // A string outside the wire profile (an unpaired surrogate) has no UTF-8 encoding and would
      // fail the dataset wire reader after metaschema validation; refuse it at the cell itself.
      if (!isWireValue(text)) {
        return refused(
          'string cell carries an unpaired surrogate; pair the surrogate or remove it, since strings admit only paired surrogates',
        );
      }
      // The caller's dialect decided what a text cell may spell; this is the text it decoded.
      return { ok: true, value: text };
    case 'boolean':
      if (text === 'true') return { ok: true, value: true };
      if (text === 'false') return { ok: true, value: false };
      return refused('boolean cells are written `true` or `false`');
    case 'integer': {
      // The runtime's canonical-integer pattern is the one rule: no leading `+`, no leading
      // zeros beyond `0` and never `-0`, exactly as an expression literal or a wire value is
      // read. A cell has no second spelling for an integer, so it is that text as it stands.
      if (!INTEGER_TEXT_PATTERN.test(text)) {
        return refused(
          'integer cells are canonical base-10 text with no fraction, exponent or leading zero',
        );
      }
      const value = Number(text);
      if (!Number.isSafeInteger(value)) return refused('integer cells stay inside the safe range');
      return { ok: true, value };
    }
    case 'decimal':
      if (!DECIMAL_TEXT_PATTERN.test(text)) {
        return refused(
          'decimal cells are canonical decimal text with no exponent or trailing zero',
        );
      }
      try {
        return { ok: true, value: asDecimalString(text) };
      } catch (cause) {
        if (!(cause instanceof AxiomError)) throw cause;
        return refused(cause.message);
      }
    case 'date':
      try {
        parsePlainDate(text);
        return { ok: true, value: text };
      } catch (cause) {
        if (!(cause instanceof AxiomError)) throw cause;
        return refused(cause.message);
      }
    case 'instant':
      try {
        parseInstant(text);
        return { ok: true, value: text };
      } catch (cause) {
        if (!(cause instanceof AxiomError)) throw cause;
        return refused(cause.message);
      }
    case 'quantity':
      return refused('a quantity names a unit, not a flat cell; write a JSON table row');
    default:
      return assertNever(primitive);
  }
}
