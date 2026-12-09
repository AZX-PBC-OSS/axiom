import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import {
  exportMissingTranslations,
  fieldCards,
  messageCardFieldIds,
  translationGaps,
} from '@azx-pbc/axiom-builder';
import type { FieldCard } from '@azx-pbc/axiom-builder';
import type { MachineTextEvidence } from './machine-text.js';
import { documentLocales } from './translations.js';

/**
 * The translation work one draft states.
 *
 * A missing catalogue entry is a publishing fact: the strict artifact genuinely has no text for a
 * declared language, so a compile refuses it. It is not a malformed question, and painting it on
 * a card tells an author their field is broken when the only thing outstanding is a sentence a
 * translator has not written yet. Diagnostic partitioning itself lives in `@azx-pbc/axiom-builder`
 * (`partitionDiagnostics` / `isTranslationGapDiagnostic`), branching structurally on the compiler's
 * `localeReason`; this module projects the translator's work list (`translationWork`) and already-
 * translated rows (`translatedRows`) from `translationGaps`, the compiler's own completeness walk,
 * so the panel, the checklist and the publish gate cannot disagree about which sentences are
 * outstanding.
 */

/** One sentence as the translation work list states it. */
export interface TranslationRow {
  /** The catalogue entry the sentence is filed under. */
  readonly messageKey: string;
  /** The declared locale that has no translator's text. */
  readonly locale: string;
  /** The sentence a translator starts from: the default text, or the copied text. */
  readonly sentence: string;
  /** The question that owns the sentence, in the default language, when one does. */
  readonly question: string | undefined;
  /** The catalogue location, so a jump can open the sentence rather than a whole panel. */
  readonly path: string;
  /** Whether the row has no text at all, or carries the default language's text under the tag. */
  readonly state: 'missing' | 'copied';
}

/** Every sentence a draft still owes a translator, missing and copied. */
export interface TranslationWork {
  readonly rows: readonly TranslationRow[];
  /** Sentences with no text in a declared locale. This is what the strict build refuses. */
  readonly missingCount: number;
  /** Copied rows the host's waiver does not cover; they still block a publish. */
  readonly copiedCount: number;
  /** Copied rows the host's own waiver record covers. */
  readonly acceptedCount: number;
  /** Missing plus unaccepted copied rows: the count the two panels share. */
  readonly outstandingCount: number;
  /** Every `(messageKey, declared locale)` slot the catalogue should fill. */
  readonly totalCount: number;
  /** Slots that already carry text, copied text included. Missing is the only state that is not. */
  readonly translatedCount: number;
}

/** The empty machine-text evidence a caller without a ledger reads. */
const NO_MACHINE_TEXT: MachineTextEvidence = { rows: [], unwaived: [], waived: [] };

/** The default language the work list quotes. */
function defaultLocaleOf(document: AuthoringDocument): string {
  return document.defaultLocale ?? documentLocales(document)[0] ?? 'en';
}

/** The catalogue location of one entry, as the compiler spells the same member. */
function cataloguePath(messageKey: string): string {
  return `$.messages[${JSON.stringify(messageKey)}]`;
}

/**
 * The question each message key belongs to, read from the builder's card projection.
 *
 * A card owns a key when the key is one of its declaration's messages, including the sentence a
 * required check raises. A key no card owns — a form title, or a gate message with no target
 * question — keeps `undefined`, and the panel names the form itself rather than inventing a
 * question.
 */
function questionNames(
  document: AuthoringDocument,
  cards: readonly FieldCard[],
  owners: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  const defaultLocale = defaultLocaleOf(document);
  const byId = new Map(cards.map((card) => [card.fieldId, card]));
  for (const [messageKey, owner] of owners) {
    const card = byId.get(owner);
    if (card?.labelKey === undefined || names.has(messageKey)) continue;
    const question = document.messages[card.labelKey]?.[defaultLocale];
    if (question !== undefined && question !== '') names.set(messageKey, question);
  }
  return names;
}

/** One already-translated catalogue entry that a translator can review or fix. */
export interface TranslatedRow {
  readonly messageKey: string;
  readonly locale: string;
  /** The current text stored for `locale`. */
  readonly text: string;
  /** The default-locale text this entry translates. */
  readonly sourceText: string;
  readonly question: string | undefined;
  readonly path: string;
}

/**
 * Every non-default, already-translated catalogue entry (excluding machine-copied rows, whether
 * unwaived or waived).
 */
export function translatedRows(
  document: AuthoringDocument,
  machine: MachineTextEvidence = NO_MACHINE_TEXT,
): readonly TranslatedRow[] {
  const defaultLocale = defaultLocaleOf(document);
  const locales = documentLocales(document).filter((locale) => locale !== defaultLocale);
  if (locales.length === 0) return [];
  const cards = fieldCards(document);
  const questions = questionNames(document, cards, messageCardFieldIds(document));
  const copiedKeys = new Set(machine.rows.map((row) => `${row.locale}\u0000${row.messageKey}`));
  const rows: TranslatedRow[] = [];
  for (const [messageKey, entry] of Object.entries(document.messages)) {
    const sourceText = entry[defaultLocale] ?? '';
    for (const locale of locales) {
      const text = entry[locale];
      if (text === undefined || text === '') continue;
      if (copiedKeys.has(`${locale}\u0000${messageKey}`)) continue;
      rows.push({
        messageKey,
        locale,
        text,
        sourceText,
        question: questions.get(messageKey),
        path: cataloguePath(messageKey),
      });
    }
  }
  rows.sort(
    (left, right) =>
      left.locale.localeCompare(right.locale) || left.messageKey.localeCompare(right.messageKey),
  );
  return rows;
}

/**
 * The outstanding translation work, from the document and the machine-text ledger.
 *
 * The missing rows come from `exportMissingTranslations`, which is the same completeness walk the
 * compiler refuses on. The copied rows come from the ledger, so a sentence copied from the default
 * language is still outstanding here even though it now builds; only the host's waiver or a
 * person's replacement clears it.
 */
export function translationWork(
  document: AuthoringDocument,
  machine: MachineTextEvidence = NO_MACHINE_TEXT,
): TranslationWork {
  const cards = fieldCards(document);
  const questions = questionNames(document, cards, messageCardFieldIds(document));
  const paths = new Map<string, string>();
  for (const gap of translationGaps(document)) {
    paths.set(`${gap.messageKey}\u0000${gap.locale}`, gap.path);
  }
  const missing = exportMissingTranslations(document);
  const rows: TranslationRow[] = missing.map((entry) => ({
    messageKey: entry.messageKey,
    locale: entry.locale,
    sentence: entry.sourceText,
    question: questions.get(entry.messageKey),
    path: paths.get(`${entry.messageKey}\u0000${entry.locale}`) ?? cataloguePath(entry.messageKey),
    state: 'missing',
  }));
  for (const copied of machine.unwaived) {
    rows.push({
      messageKey: copied.messageKey,
      locale: copied.locale,
      sentence: copied.currentText,
      question: questions.get(copied.messageKey),
      path: cataloguePath(copied.messageKey),
      state: 'copied',
    });
  }
  rows.sort(
    (left, right) =>
      left.locale.localeCompare(right.locale) || left.messageKey.localeCompare(right.messageKey),
  );
  const outstandingCount = missing.length + machine.unwaived.length;
  // Completeness is measured over the same catalogue and the same declared set the gaps walk
  // reads, so "translated" cannot disagree with the rows below it. Copied text is present text;
  // the ledger states separately that a person still has to replace it.
  const locales = documentLocales(document);
  const totalCount = Object.keys(document.messages).length * locales.length;
  return {
    rows,
    missingCount: missing.length,
    copiedCount: machine.unwaived.length,
    acceptedCount: machine.waived.length,
    outstandingCount,
    totalCount,
    translatedCount: totalCount - missing.length,
  };
}
