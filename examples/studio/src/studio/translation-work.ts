import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import {
  exportMissingTranslations,
  fieldCards,
  messageCardFieldIds,
  translationGaps,
} from '@azx-pbc/axiom-builder';
import type { FieldCard } from '@azx-pbc/axiom-builder';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import type { MachineTextEvidence } from './machine-text.js';
import { documentLocales } from './translations.js';

/**
 * The translation work one draft states, and the build findings that are that work.
 *
 * A missing catalogue entry is a publishing fact: the strict artifact genuinely has no text for a
 * declared language, so a compile refuses it. It is not a malformed question, and painting it on
 * a card tells an author their field is broken when the only thing outstanding is a sentence a
 * translator has not written yet. This module separates the two vocabularies so the Studio can
 * keep the build refusal and still show the work where translation happens:
 *
 *  - `translationWork` is the list of sentences waiting for a translator, with the question that
 *    owns each one, the text to start from and the catalogue path. It also carries the copied
 *    rows the machine-text ledger tracks, so "missing" and "copied" are two states of one count.
 *  - `classifyBuildDiagnostics` sorts a compile's findings into the errors a card may paint and
 *    the translation notes that belong to the Languages panel.
 *
 * Both read `translationGaps`, the compiler's own completeness walk, so the panel, the checklist
 * and the publish gate cannot disagree about which sentences are outstanding.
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

/** A compile's findings, split into card errors and translation notes. */
export interface ClassifiedDiagnostics {
  /** Findings about the document's shape, its references or its expressions. */
  readonly errors: readonly SchemaDiagnostic[];
  /** The completeness findings the Languages panel renders as translator work. */
  readonly notes: readonly SchemaDiagnostic[];
}

/**
 * Sorts a compile's findings by what an author can do about them.
 *
 * The completeness walk reports one `MESSAGE_LOCALE` per entry that lacks a declared locale; those
 * findings name a message key and no single locale, which is what distinguishes them from an
 * invalid tag or a `defaultLocale` outside the set. The split is cross-checked against the work
 * list as well, so only a sentence the panel actually lists becomes a note. The strict build and
 * the source door's inspection run the same walk, so both read their answer from here.
 */
export function classifyBuildDiagnostics(
  document: AuthoringDocument,
  diagnostics: readonly SchemaDiagnostic[],
): ClassifiedDiagnostics {
  const workKeys = new Set(translationGaps(document).map((gap) => gap.messageKey));
  const notes = diagnostics.filter(
    (diagnostic) =>
      diagnostic.code === 'MESSAGE_LOCALE' &&
      diagnostic.messageKey !== undefined &&
      diagnostic.locale === undefined &&
      workKeys.has(diagnostic.messageKey),
  );
  const isNote = new Set(notes);
  return {
    errors: diagnostics.filter((diagnostic) => !isNote.has(diagnostic)),
    notes,
  };
}
