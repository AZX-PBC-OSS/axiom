import { assertNever } from '@azx-pbc/axiom-runtime';

/**
 * The order a locale writes the three date parts in a numeric signature line.
 *
 * The month names a formatted date would use are not available in this short reading, so each
 * language states its own numeric order: the slash is day-first for the Latin, Arabic and
 * Portuguese catalogues, a full stop separates the German and Russian parts, and Chinese writes
 * the year first. No `Intl` call decides this: the locale's stated order is the contract, as it
 * is for every other locale mechanic in this package.
 */
export type SignedDateOrder = 'day-first' | 'year-first' | 'day-dot';

/**
 * A captured instant as the short civil reading a signature line states: `02/09/2026 11:00 UTC`,
 * `02.09.2026 11:00 UTC` or `2026/09/02 11:00 UTC`, by the order the caller states.
 *
 * Each locale module binds its own order once, so a signature line and a position capture line
 * read one instant the same way without either naming the other language's table.
 */
export function signedTimeTextWithOrder(iso: string, order: SignedDateOrder): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/u.exec(iso);
  if (match === null) return iso;
  const year = match[1] ?? '';
  const month = match[2] ?? '';
  const day = match[3] ?? '';
  let date: string;
  switch (order) {
    case 'year-first':
      date = `${year}/${month}/${day}`;
      break;
    case 'day-dot':
      date = `${day}.${month}.${year}`;
      break;
    case 'day-first':
      date = `${day}/${month}/${year}`;
      break;
    default:
      return assertNever(order);
  }
  return `${date} ${match[4] ?? ''}:${match[5] ?? ''} UTC`;
}
