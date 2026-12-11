import { assertNever } from '@azx-pbc/axiom-runtime';
import type { CopyLocale } from './locales.js';
import { countForm, countedText } from './plural.js';

/**
 * The order a locale writes the three date parts in a numeric signature line.
 *
 * The month names a formatted date would use are not available in this short reading, so each
 * language states its own numeric order: the slash is day-first for the Latin, Arabic and
 * Portuguese catalogues, a full stop separates the German and Russian parts, and Chinese writes
 * the year first. No `Intl` call decides this: the table is the contract, as it is for every
 * other locale mechanic in this package.
 */
type SignedDateOrder = 'day-first' | 'year-first' | 'day-dot';

const SIGNED_DATE_ORDER: Readonly<Record<CopyLocale, SignedDateOrder>> = {
  en: 'day-first',
  es: 'day-first',
  pt: 'day-first',
  fr: 'day-first',
  ar: 'day-first',
  de: 'day-dot',
  it: 'day-first',
  ru: 'day-dot',
  zh: 'year-first',
};

/**
 * A captured instant as the short civil reading a signature line states: `02/09/2026 11:00 UTC`,
 * `02.09.2026 11:00 UTC` or `2026/09/02 11:00 UTC`, by the locale's own order.
 */
export function signedTimeText(iso: string, locale: CopyLocale): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/u.exec(iso);
  if (match === null) return iso;
  const year = match[1] ?? '';
  const month = match[2] ?? '';
  const day = match[3] ?? '';
  const order = SIGNED_DATE_ORDER[locale];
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

/** One locale's attestation formatter for a captured signature. */
type SignedFormatter = (at: string | undefined, covered: number | undefined) => string;

/**
 * Per-locale signature attestation lines, read by every signature control, read-only readout and
 * summary card, so the three state one localized sentence and never the wire `id`.
 */
export const SIGNED_COPY: Readonly<Record<CopyLocale, SignedFormatter>> = {
  en: (at, covered) => {
    const parts = ['Signed'];
    if (at !== undefined) parts.push(signedTimeText(at, 'en'));
    if (covered !== undefined) {
      parts.push(
        countForm('en', covered, {
          one: `${String(covered)} field covered`,
          other: `${String(covered)} fields covered`,
        }),
      );
    }
    return parts.join(' · ');
  },
  es: (at, covered) => {
    const parts = ['Firmado'];
    if (at !== undefined) parts.push(signedTimeText(at, 'es'));
    if (covered !== undefined) {
      parts.push(
        countForm('es', covered, {
          one: `${String(covered)} campo cubierto`,
          other: `${String(covered)} campos cubiertos`,
        }),
      );
    }
    return parts.join(' · ');
  },
  pt: (at, covered) => {
    const parts = ['Assinado'];
    if (at !== undefined) parts.push(signedTimeText(at, 'pt'));
    if (covered !== undefined) {
      parts.push(
        countForm('pt', covered, {
          one: `${String(covered)} campo coberto`,
          other: `${String(covered)} campos cobertos`,
        }),
      );
    }
    return parts.join(' · ');
  },
  ar: (at, covered) => {
    const parts = ['موقّع'];
    if (at !== undefined) parts.push(signedTimeText(at, 'ar'));
    if (covered !== undefined) {
      // The phrase is a nominative subject, so the dual is `حقلان` with the dual adjective and
      // no numeral; every other category keeps its count.
      parts.push(
        countedText('ar', covered, {
          zero: 'حقول مغطاة',
          one: 'حقل مغطى',
          two: 'حقلان مغطيان',
          few: 'حقول مغطاة',
          many: 'حقلًا مغطى',
          other: 'حقل مغطى',
        }),
      );
    }
    return parts.join(' · ');
  },
  fr: (at, covered) => {
    const parts = ['Signé'];
    if (at !== undefined) parts.push(signedTimeText(at, 'fr'));
    if (covered !== undefined) {
      parts.push(
        countForm('fr', covered, {
          one: `${String(covered)} champ couvert`,
          other: `${String(covered)} champs couverts`,
        }),
      );
    }
    return parts.join(' · ');
  },
  de: (at, covered) => {
    const parts = ['Unterschrieben'];
    if (at !== undefined) parts.push(signedTimeText(at, 'de'));
    if (covered !== undefined) {
      parts.push(
        countForm('de', covered, {
          one: `${String(covered)} Feld umfasst`,
          other: `${String(covered)} Felder umfasst`,
        }),
      );
    }
    return parts.join(' · ');
  },
  it: (at, covered) => {
    const parts = ['Firmato'];
    if (at !== undefined) parts.push(signedTimeText(at, 'it'));
    if (covered !== undefined) {
      parts.push(
        countForm('it', covered, {
          one: `${String(covered)} campo coperto`,
          other: `${String(covered)} campi coperti`,
        }),
      );
    }
    return parts.join(' · ');
  },
  ru: (at, covered) => {
    const parts = ['Подписано'];
    if (at !== undefined) parts.push(signedTimeText(at, 'ru'));
    if (covered !== undefined) {
      parts.push(
        countForm('ru', covered, {
          one: `охвачено ${String(covered)} поле`,
          few: `охвачено ${String(covered)} поля`,
          many: `охвачено ${String(covered)} полей`,
          other: `охвачено ${String(covered)} полей`,
        }),
      );
    }
    return parts.join(' · ');
  },
  zh: (at, covered) => {
    const parts = ['已签名'];
    if (at !== undefined) parts.push(signedTimeText(at, 'zh'));
    if (covered !== undefined) {
      parts.push(countForm('zh', covered, { other: `覆盖 ${String(covered)} 个字段` }));
    }
    return parts.join(' · ');
  },
};
