import type { HostCopy } from '@azx-pbc/axiom-web';
import { formCopy, rangeLabel, slotOf } from '@azx-pbc/axiom-web';
import {
  dateTimeGlue,
  formatCivilDate,
  formatInstant,
  isInstantString,
  resolveLocale,
} from '@azx-pbc/axiom-web/format';
import type { Locale } from '@azx-pbc/axiom-web/format';
import { resolveSchemaLocale } from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledMessageEntry, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { cardinalCategory, formatCatalogueMessage } from '@azx-pbc/axiom-runtime/messages';
import type { PluralCategory } from '@azx-pbc/axiom-runtime/messages';
import type { ValueDisplay } from '@azx-pbc/axiom-react';
import { isServiceDay, serviceClockMinutes } from './service-zone';

/**
 * The host's words and value formatting for the demo's nine locales.
 *
 * The artifact carries the field and rule messages; the host carries the chrome a document cannot
 * know (readiness, Submit, the tab names). Every value starts at the shipped `formCopy` display, so
 * money, dates, booleans and lists paint the release's own bytes; the host overlays only what that
 * port leaves undefined, an option code and a host timeslot. The wire is untouched.
 */

export interface HostChrome {
  readonly readinessLabel: string;
  readonly ready: string;
  readonly blocked: string;
  readonly undetermined: string;
  readonly submit: string;
  readonly submitted: string;
  readonly saveDraft: string;
  readonly readyShort: string;
  readonly blockedShort: string;
  readonly undeterminedShort: string;
  /** The compact chip's third arm: no failure, but a question the device cannot decide. */
  readonly checking: string;
  /** One count of visible issues, for the chip and the per-page badge. */
  readonly issues: (count: number) => string;
  /** The floating action's own name, before the count. */
  readonly issuesLabel: string;
  /** The hidden sentence the disabled Next is described by. */
  readonly stepBlocked: (count: number) => string;
  /** The hidden sentence the final step's disabled Submit is described by. */
  readonly submitBlocked: (count: number) => string;
  /** The hidden sentence the disabled Submit is described by while a signature is being saved. */
  readonly submitApplyingSignature: string;
  readonly tabs: Readonly<Record<string, string>>;
  /** The word a summary card or the record rail uses for an array's length. */
  readonly items: (count: number) => string;
  readonly onThisPage: string;
  readonly recordSummary: string;
  readonly widthLabel: string;
  readonly widthNarrow: string;
  readonly widthMeasure: string;
  readonly widthFill: string;
  readonly widthColumns: (count: number) => string;
  readonly widthSingleColumn: string;
  readonly attachedPhotos: string;
  readonly canonicalReport: string;
  readonly moreViews: string;
  readonly formPages: string;
  readonly formProgress: string;
  readonly backToForms: string;
  readonly stepStateCurrent: string;
  readonly stepStateComplete: string;
  readonly stepStateUnvisited: string;
  /** The settled chip for a verdict the device could not decide: not a spinner, a state. */
  readonly pending: (count: number) => string;
  readonly allFixtures: string;
  readonly settings: string;
  readonly fixture: string;
  readonly principal: string;
  readonly language: string;
  readonly simulateOffline: string;
  readonly resetRecord: string;
  readonly offlineNote: string;
  readonly draftLocal: string;
  readonly draftRestored: (version: number) => string;
  readonly draftSaved: (version: number) => string;
  readonly draftFailed: string;
  readonly receiptTitle: string;
  /** The receipt's first line when the server accepted the submission. */
  readonly receiptSent: string;
  /** The receipt's first line when the record was sealed locally and never reached a server. */
  readonly receiptSavedLocal: string;
  /** The label in front of the receipt's reference (the report hash). */
  readonly receiptRecordId: string;
  readonly receiptRecordedAt: string;
  /** The disclosure that opens the report's machine evidence: the status, actions and body. */
  readonly receiptProof: string;
  /** The reader-facing outcome of an accepted record. */
  readonly receiptAccepted: string;
  /** The reader-facing outcome of a record sealed on this device and waiting to send. */
  readonly receiptDeferred: string;
  /** The reader-facing outcome when saved on this device while browser queueing is unavailable. */
  readonly receiptLocalOnly: string;
  /** The reader-facing outcome of a deliberate simulated offline evaluation. */
  readonly receiptSimulatedOffline: string;
  /** The reader-facing outcome when the checks refused the record. */
  readonly receiptNotAccepted: string;
  readonly receiptServer: string;
  readonly receiptOffline: string;
  /** The handoff a record left: the values and checks the server settled. */
  readonly receiptSettled: string;
  readonly receiptHash: string;
  readonly startAnother: string;
  readonly verify: string;
  readonly verifyMatch: string;
  readonly verifyMismatch: string;
  readonly download: string;
  readonly print: string;
  readonly tryIt: string;
  readonly coverageBlocked: string;
  readonly blockingLead: (count: number) => string;
  readonly blockingTail: string;
  readonly deferred: string;
  readonly optionsSettled: string;
  readonly noReport: string;
  readonly dateHint: string;
  readonly back: string;
  readonly next: string;
  readonly stepProgress: (position: number, total: number, title: string) => string;
  readonly stepOf: (position: number, total: number) => string;
  /** File count text in the context rail's record summary. */
  readonly files: (count: number) => string;
  /** Signed timestamp readout in the context rail's record summary. */
  readonly signedAt: (formatted: string) => string;
  /** Workspace loading and failure chrome. */
  readonly loadingRecord: string;
  readonly loadFailedTitle: string;
  readonly loadFailedHint: string;
  readonly openBundledOffline: string;
  readonly recordMismatchTitle: string;
  readonly recordMismatchHint: string;
  /** Server-owned lists the host could not read, and the action that asks again. */
  readonly principalsFailed: string;
  readonly recordsFailed: string;
  /** Record detail and access matrix failure copy, chosen per cause when painted. */
  readonly recordDetailMissing: string;
  readonly recordDetailRefused: string;
  readonly recordDetailUnavailable: string;
  readonly recordDetailMalformed: string;
  readonly accessRefused: string;
  readonly accessUnavailable: string;
  readonly accessMalformed: string;
  readonly retry: string;
  readonly retrying: string;
  readonly submitRefused: string;
  readonly submitFailedFallback: string;
  /** Served signature capture error copy, mapped from transport and HTTP outcomes. */
  readonly signatureUnreachable: string;
  readonly signatureUnavailable: string;
  readonly signatureNotAllowed: string;
  readonly signatureRefused: string;
  readonly signatureMissing: string;
  readonly signatureMissingReference: string;
  readonly signatureStaleRecord: string;
  readonly signatureUndeclaredField: string;
  readonly signatureWriteRefused: string;
  readonly signatureInvalidPayload: string;
  /** The refusal when the reader asks to sign while a submission is already in flight. */
  readonly signatureWhileSubmitting: string;
  /** The refusal when a submission starts or seals while a signature capture is under way. */
  readonly signatureSubmissionStarted: string;
  /** Stale and refused artifact admission chrome. */
  readonly staleTitle: string;
  readonly staleArtifactHash: (expected: string, actual: string) => string;
  /** The terminal screen a history entry naming an accepted record's retired receipt shows. */
  readonly receiptRetiredAcceptedTitle: string;
  readonly receiptRetiredAccepted: string;
  /** The terminal screen for a history entry naming a receipt this device cannot show. */
  readonly receiptRetiredUnavailableTitle: string;
  readonly receiptRetiredUnavailable: string;
  readonly staleNoRecordDate: (tables: string) => string;
  readonly staleTableDigestMissing: (tables: string) => string;
  readonly staleTableDigestMismatch: (
    tableId: string,
    version: number,
    expected: string,
    actual: string,
  ) => string;
  readonly staleTableMissing: (missing: string) => string;
  readonly staleTableStale: (stale: string) => string;
  /** Version panel chrome. */
  readonly versionTitle: string;
  readonly versionRecordedNote: (version: number) => string;
  readonly versionAdoptLabel: (version: number) => string;
  readonly versionLoadButton: (version: number) => string;
  readonly versionNotRetained: (version: number) => string;
  readonly versionAdoptedNote: (recorded: number, adopted: number) => string;
  readonly versionPinnedNote: (recorded: number) => string;
  readonly versionUpcastRefused: (version: number) => string;
  readonly versionPreviewHeading: (version: number) => string;
  /** Offline status line and receipt queue chrome. */
  readonly statusConnecting: string;
  readonly statusOffline: string;
  readonly statusAllSent: string;
  readonly statusSendingUnavailable: string;
  readonly statusOnlineOnly: string;
  readonly statusOfflineCopyUnavailable: string;
  readonly statusWaitingToSend: (count: number) => string;
  readonly statusFailedToSend: (count: number) => string;
  readonly statusSendingOf: (index: number, total: number) => string;
  readonly statusUnreadable: (count: number) => string;
  readonly statusRemoveFromDevice: string;
  readonly statusRemoveFailedAndUnreadableLabel: string;
  readonly statusRemoveFailedLabel: string;
  readonly queueNotSent: string;
  readonly queueSendingNow: string;
  readonly queueSendingToServer: string;
  readonly queueWaitingForConnection: string;
  readonly queueWillRetryOnline: string;
  readonly queueWillRetryOffline: string;
  readonly queueWillSendOffline: string;
  readonly queueSentToServer: string;
  readonly queueStorageRefused: string;
  readonly queueUnreadableReceipt: string;
  readonly queueRefused: string;
  readonly queueNoSealedReport: string;
  readonly queueNoSignature: string;
  readonly verdictAcceptedWord: string;
  readonly verdictRefusedWord: string;
  readonly verdictUndeterminedWord: string;
  readonly verdictReadyWord: string;
  readonly verdictAcceptedSentence: string;
  readonly verdictRefusedSentence: string;
  readonly verdictUndeterminedSentence: string;
  readonly verdictReadySentence: string;
}

/**
 * Count text for the host chrome, with the branch chosen by the vendored CLDR registry.
 *
 * These helpers answer the same question the artifact's own messages answer through
 * `formatCatalogueMessage`: which plural form a count takes in this locale. The registry is
 * the only source, so a host OS upgrade cannot move a branch, and no host locale database is
 * read. Every helper switches over all six CLDR categories, so a locale that selects `zero`,
 * `two`, `few` or `many` renders its own form there instead of reusing the two-branch choice
 * a bare `count === 1` test would make. Counts reach the registry as plain numbers and are
 * spelled with `String`, which carries no locale data.
 */

function englishIssues(count: number): string {
  const countText = String(count);
  switch (cardinalCategory('en', count)) {
    case 'one':
      return `${countText} issue`;
    case 'zero':
    case 'two':
    case 'few':
    case 'many':
    case 'other':
      return `${countText} issues`;
  }
}

function englishItems(count: number): string {
  const countText = String(count);
  switch (cardinalCategory('en', count)) {
    case 'one':
      return `${countText} item`;
    case 'zero':
    case 'two':
    case 'few':
    case 'many':
    case 'other':
      return `${countText} items`;
  }
}

function englishPending(count: number): string {
  const countText = String(count);
  switch (cardinalCategory('en', count)) {
    case 'one':
      return `Waiting for the server · ${countText} check`;
    case 'zero':
    case 'two':
    case 'few':
    case 'many':
    case 'other':
      return `Waiting for the server · ${countText} checks`;
  }
}

function englishBlockingLead(count: number): string {
  const countText = String(count);
  switch (cardinalCategory('en', count)) {
    case 'one':
      return `${countText} blocking reason`;
    case 'zero':
    case 'two':
    case 'few':
    case 'many':
    case 'other':
      return `${countText} blocking reasons`;
  }
}

function spanishIssues(count: number): string {
  const countText = String(count);
  switch (cardinalCategory('es', count)) {
    case 'one':
      return `${countText} problema`;
    case 'zero':
    case 'two':
    case 'few':
    case 'many':
    case 'other':
      return `${countText} problemas`;
  }
}

function spanishItems(count: number): string {
  const countText = String(count);
  switch (cardinalCategory('es', count)) {
    case 'one':
      return `${countText} elemento`;
    case 'zero':
    case 'two':
    case 'few':
    case 'many':
    case 'other':
      return `${countText} elementos`;
  }
}

function spanishPending(count: number): string {
  const countText = String(count);
  switch (cardinalCategory('es', count)) {
    case 'one':
      return `Esperando al servidor · ${countText} comprobación`;
    case 'zero':
    case 'two':
    case 'few':
    case 'many':
    case 'other':
      return `Esperando al servidor · ${countText} comprobaciones`;
  }
}

function spanishBlockingLead(count: number): string {
  const countText = String(count);
  switch (cardinalCategory('es', count)) {
    case 'one':
      return `${countText} motivo de bloqueo`;
    case 'zero':
    case 'two':
    case 'few':
    case 'many':
    case 'other':
      return `${countText} motivos de bloqueo`;
  }
}

function portugueseIssues(count: number): string {
  const countText = String(count);
  switch (cardinalCategory('pt', count)) {
    case 'one':
      return `${countText} problema`;
    case 'zero':
    case 'two':
    case 'few':
    case 'many':
    case 'other':
      return `${countText} problemas`;
  }
}

function portugueseItems(count: number): string {
  const countText = String(count);
  switch (cardinalCategory('pt', count)) {
    case 'one':
      return `${countText} item`;
    case 'zero':
    case 'two':
    case 'few':
    case 'many':
    case 'other':
      return `${countText} itens`;
  }
}

function portuguesePending(count: number): string {
  const countText = String(count);
  switch (cardinalCategory('pt', count)) {
    case 'one':
      return `A aguardar o servidor · ${countText} verificação`;
    case 'zero':
    case 'two':
    case 'few':
    case 'many':
    case 'other':
      return `A aguardar o servidor · ${countText} verificações`;
  }
}

function portugueseBlockingLead(count: number): string {
  const countText = String(count);
  switch (cardinalCategory('pt', count)) {
    case 'one':
      return `${countText} motivo de bloqueio`;
    case 'zero':
    case 'two':
    case 'few':
    case 'many':
    case 'other':
      return `${countText} motivos de bloqueio`;
  }
}

function frenchIssues(count: number): string {
  const countText = String(count);
  switch (cardinalCategory('fr', count)) {
    case 'one':
      return `${countText} problème`;
    case 'zero':
    case 'two':
    case 'few':
    case 'many':
    case 'other':
      return `${countText} problèmes`;
  }
}

function frenchItems(count: number): string {
  const countText = String(count);
  switch (cardinalCategory('fr', count)) {
    case 'one':
      return `${countText} élément`;
    case 'zero':
    case 'two':
    case 'few':
    case 'many':
    case 'other':
      return `${countText} éléments`;
  }
}

function frenchPending(count: number): string {
  const countText = String(count);
  switch (cardinalCategory('fr', count)) {
    case 'one':
      return `En attente du serveur · ${countText} vérification`;
    case 'zero':
    case 'two':
    case 'few':
    case 'many':
    case 'other':
      return `En attente du serveur · ${countText} vérifications`;
  }
}

function frenchBlockingLead(count: number): string {
  const countText = String(count);
  switch (cardinalCategory('fr', count)) {
    case 'one':
      return `${countText} raison de blocage`;
    case 'zero':
    case 'two':
    case 'few':
    case 'many':
    case 'other':
      return `${countText} raisons de blocage`;
  }
}

function arabicIssues(count: number): string {
  const countText = String(count);
  switch (cardinalCategory('ar', count)) {
    case 'zero':
      return 'لا مشكلات';
    case 'one':
      return 'مشكلة واحدة';
    case 'two':
      return 'مشكلتان';
    case 'few':
      return `${countText} مشكلات`;
    case 'many':
    case 'other':
      return `${countText} مشكلة`;
  }
}

function arabicItems(count: number): string {
  const countText = String(count);
  switch (cardinalCategory('ar', count)) {
    case 'zero':
      return 'لا عناصر';
    case 'one':
      return 'عنصر واحد';
    case 'two':
      return 'عنصران';
    case 'few':
      return `${countText} عناصر`;
    case 'many':
    case 'other':
      return `${countText} عنصر`;
  }
}

function arabicPending(count: number): string {
  const countText = String(count);
  switch (cardinalCategory('ar', count)) {
    case 'zero':
      return 'بانتظار الخادم · لا فحوص';
    case 'one':
      return 'بانتظار الخادم · فحص واحد';
    case 'two':
      return 'بانتظار الخادم · فحصان';
    case 'few':
      return `بانتظار الخادم · ${countText} فحوص`;
    case 'many':
    case 'other':
      return `بانتظار الخادم · ${countText} فحص`;
  }
}

function arabicBlockingLead(count: number): string {
  const countText = String(count);
  switch (cardinalCategory('ar', count)) {
    case 'zero':
      return 'لا أسباب حجب';
    case 'one':
      return `${countText} سبب حجب`;
    case 'two':
      return 'سببا حجب';
    case 'few':
      return `${countText} أسباب حجب`;
    case 'many':
    case 'other':
      return `${countText} سبب حجب`;
  }
}

/** A count's forms, keyed by the CLDR category the vendored registry selects. */
type PluralForms = Readonly<Partial<Record<PluralCategory, string>>> & {
  readonly other: string;
};

/** The form a count selects in one locale, from the runtime's vendored CLDR registry. */
function countForm(locale: string, count: number, forms: PluralForms): string {
  return forms[cardinalCategory(locale, count)] ?? forms.other;
}

function germanIssues(count: number): string {
  const countText = String(count);
  return countForm('de', count, {
    one: `${countText} Problem`,
    other: `${countText} Probleme`,
  });
}

function germanItems(count: number): string {
  const countText = String(count);
  return countForm('de', count, {
    one: `${countText} Element`,
    other: `${countText} Elemente`,
  });
}

function germanPending(count: number): string {
  const countText = String(count);
  return countForm('de', count, {
    one: `Warten auf den Server · ${countText} Prüfung`,
    other: `Warten auf den Server · ${countText} Prüfungen`,
  });
}

function germanBlockingLead(count: number): string {
  const countText = String(count);
  return countForm('de', count, {
    one: `${countText} blockierender Grund`,
    other: `${countText} blockierende Gründe`,
  });
}

function italianIssues(count: number): string {
  const countText = String(count);
  return countForm('it', count, {
    one: `${countText} problema`,
    other: `${countText} problemi`,
  });
}

function italianItems(count: number): string {
  const countText = String(count);
  return countForm('it', count, {
    one: `${countText} elemento`,
    other: `${countText} elementi`,
  });
}

function italianPending(count: number): string {
  const countText = String(count);
  return countForm('it', count, {
    one: `In attesa del server · ${countText} verifica`,
    other: `In attesa del server · ${countText} verifiche`,
  });
}

function italianBlockingLead(count: number): string {
  const countText = String(count);
  return countForm('it', count, {
    one: `${countText} motivo di blocco`,
    other: `${countText} motivi di blocco`,
  });
}

function russianIssues(count: number): string {
  const countText = String(count);
  return countForm('ru', count, {
    one: `${countText} проблема`,
    few: `${countText} проблемы`,
    many: `${countText} проблем`,
    other: `${countText} проблем`,
  });
}

function russianItems(count: number): string {
  const countText = String(count);
  return countForm('ru', count, {
    one: `${countText} элемент`,
    few: `${countText} элемента`,
    many: `${countText} элементов`,
    other: `${countText} элементов`,
  });
}

function russianPending(count: number): string {
  const countText = String(count);
  return countForm('ru', count, {
    one: `Ждём сервер · ${countText} проверка`,
    few: `Ждём сервер · ${countText} проверки`,
    many: `Ждём сервер · ${countText} проверок`,
    other: `Ждём сервер · ${countText} проверок`,
  });
}

function russianBlockingLead(count: number): string {
  const countText = String(count);
  return countForm('ru', count, {
    one: `${countText} причина блока`,
    few: `${countText} причины блока`,
    many: `${countText} причин блока`,
    other: `${countText} причин блока`,
  });
}

function chineseIssues(count: number): string {
  return `${String(count)} 个问题`;
}

function chineseItems(count: number): string {
  return `${String(count)} 项`;
}

function chinesePending(count: number): string {
  return `正在等待服务器 · ${String(count)} 项校验`;
}

function chineseBlockingLead(count: number): string {
  return `${String(count)} 个阻断原因`;
}

function filesCount(locale: Locale, count: number): string {
  const n = String(count);
  switch (locale) {
    case 'en':
      return countForm('en', count, { one: `${n} file`, other: `${n} files` });
    case 'es':
      return countForm('es', count, { one: `${n} archivo`, other: `${n} archivos` });
    case 'pt':
      return countForm('pt', count, { one: `${n} ficheiro`, other: `${n} ficheiros` });
    case 'fr':
      return countForm('fr', count, { one: `${n} fichier`, other: `${n} fichiers` });
    case 'ar':
      return countForm('ar', count, {
        zero: 'لا ملفات',
        one: 'ملف واحد',
        two: 'ملفان',
        few: `${n} ملفات`,
        many: `${n} ملف`,
        other: `${n} ملف`,
      });
    case 'de':
      return countForm('de', count, { one: `${n} Datei`, other: `${n} Dateien` });
    case 'it':
      return countForm('it', count, { one: `${n} file`, other: `${n} file` });
    case 'ru':
      return countForm('ru', count, {
        one: `${n} файл`,
        few: `${n} файла`,
        many: `${n} файлов`,
        other: `${n} файлов`,
      });
    case 'zh':
      return `${n} 个文件`;
  }
}

function unreadableCount(locale: Locale, count: number): string {
  const n = String(count);
  switch (locale) {
    case 'en':
      return countForm('en', count, {
        one: '1 entry could not be read',
        other: `${n} entries could not be read`,
      });
    case 'es':
      return countForm('es', count, {
        one: '1 registro no se pudo leer',
        other: `${n} registros no se pudieron leer`,
      });
    case 'pt':
      return countForm('pt', count, {
        one: `${n} registo não pôde ser lido`,
        other: `${n} registos não puderam ser lidos`,
      });
    case 'fr':
      return countForm('fr', count, {
        one: `${n} entrée n’a pas pu être lue`,
        other: `${n} entrées n’ont pas pu être lues`,
      });
    case 'ar':
      return countForm('ar', count, {
        zero: 'لا إدخالات غير مقروءة',
        one: 'تعذرت قراءة إدخال واحد',
        two: 'تعذرت قراءة إدخالين',
        few: `تعذرت قراءة ${n} إدخالات`,
        many: `تعذرت قراءة ${n} إدخال`,
        other: `تعذرت قراءة ${n} إدخال`,
      });
    case 'de':
      return countForm('de', count, {
        one: '1 Eintrag konnte nicht gelesen werden',
        other: `${n} Einträge konnten nicht gelesen werden`,
      });
    case 'it':
      return countForm('it', count, {
        one: '1 voce non è stata letta',
        other: `${n} voci non sono state lette`,
      });
    case 'ru':
      return countForm('ru', count, {
        one: `${n} запись не удалось прочитать`,
        few: `${n} записи не удалось прочитать`,
        many: `${n} записей не удалось прочитать`,
        other: `${n} записей не удалось прочитать`,
      });
    case 'zh':
      return `${n} 条记录无法读取`;
  }
}

const EN: HostChrome = {
  readinessLabel: 'Readiness',
  ready: 'Ready to submit',
  blocked: 'Blocked — this record cannot be submitted yet',
  undetermined: 'Undetermined — a check could not be decided',
  submit: 'Submit',
  submitted: 'Submitted',
  saveDraft: 'Save draft',
  readyShort: 'Ready',
  blockedShort: 'Blocked',
  undeterminedShort: 'Undetermined',
  checking: 'Checking…',
  issues: (count) => englishIssues(count),
  issuesLabel: 'Issues',
  stepBlocked: (count) => `${englishIssues(count)} on this page; resolve them to continue.`,
  submitBlocked: (count) => `${englishIssues(count)} in this record; resolve them to submit.`,
  submitApplyingSignature:
    'The signature is still being saved. Wait for it to finish before submitting.',
  tabs: {
    form: 'Form',
    capabilities: 'Capabilities',
    schema: 'Schema',
    rules: 'Rules',
    validation: 'Validation',
    report: 'Report',
    access: 'Access',
    builder: 'Builder',
    records: 'Records',
  },
  items: (count) => englishItems(count),
  onThisPage: 'On this page',
  recordSummary: 'Record',
  widthLabel: 'Form width',
  widthNarrow: 'Narrow',
  widthMeasure: 'Column',
  widthFill: 'Fill',
  widthColumns: (count) => `${String(count)} columns in an authored section`,
  widthSingleColumn: 'No two-column section in this form',
  attachedPhotos: 'Attached photos',
  canonicalReport: 'Canonical report',
  moreViews: 'More views',
  formPages: 'Form pages',
  formProgress: 'Form progress',
  backToForms: 'Back to forms',
  stepStateCurrent: 'current page',
  stepStateComplete: 'complete',
  stepStateUnvisited: 'not visited yet',
  pending: (count) => englishPending(count),
  allFixtures: 'All fixtures',
  settings: 'Settings',
  fixture: 'Fixture',
  principal: 'Principal',
  language: 'Language',
  simulateOffline: 'Simulate offline',
  resetRecord: 'Reset record',
  offlineNote:
    'Offline: the record is the bundled seed and reports are evaluated on this device. The API is not used.',
  draftLocal: 'Drafts are stored only in this browser, on this device.',
  draftRestored: (version) =>
    `Reopened the draft saved on this device under version ${String(version)}.`,
  draftSaved: (version) => `Draft saved on this device under version ${String(version)}.`,
  draftFailed: 'The browser refused to store this draft.',
  receiptTitle: 'Submitted',
  receiptSent: 'Your form was sent',
  receiptSavedLocal: 'Saved on this device',
  receiptRecordId: 'Record id',
  receiptRecordedAt: 'Recorded',
  receiptProof: 'Show the full record',
  receiptAccepted: 'Your answers have been recorded.',
  receiptDeferred: 'Saved on this device. It will be sent when the connection returns.',
  receiptLocalOnly:
    'Saved on this device. This browser cannot queue automatic sending, so nothing will be sent automatically.',
  receiptSimulatedOffline: 'Evaluated on this device. Nothing was sent to a server.',
  receiptNotAccepted: 'The checks did not pass, so nothing was sent.',
  receiptServer: 'The server sealed this record.',
  receiptOffline: 'Offline evaluation — this device computed and sealed it; no server attested it.',
  receiptSettled:
    'The server settled the values and the checks it holds before this record was saved.',
  receiptHash: 'Report hash',
  startAnother: 'Start another',
  verify: 'Verify',
  verifyMatch: 'Hash matches — this body is the one that was sealed.',
  verifyMismatch: 'Hash mismatch — this body was changed after it was sealed.',
  download: 'Download JSON',
  print: 'Print',
  tryIt: 'Try it',
  coverageBlocked:
    'This record cannot be submitted: the signature covers a value this record leaves out.',
  blockingLead: (count) => englishBlockingLead(count),
  blockingTail: '— see the summary above the form.',
  deferred: 'Some checks are settled by the server when this record is submitted.',
  optionsSettled: 'Some checks are settled by the server when this record is submitted.',
  noReport: 'No report has been sealed for this record yet.',
  dateHint: 'Day month year',
  back: 'Back',
  next: 'Next',
  stepProgress: (position, total, title) =>
    `Step ${String(position)} of ${String(total)}: ${title}`,
  stepOf: (position, total) => `Step ${String(position)} of ${String(total)}`,
  files: (count) => filesCount('en', count),
  signedAt: (formatted) => `Signed · ${formatted}`,
  loadingRecord: 'Loading the record…',
  loadFailedTitle: 'The form could not be opened',
  loadFailedHint: 'Check the connection, then open it again.',
  openBundledOffline: 'Open the bundled record offline',
  recordMismatchTitle: 'The saved answers do not fit this form',
  recordMismatchHint: 'Open the newest version and fill in what it asks for.',
  principalsFailed: 'The principal list could not be read.',
  recordsFailed: 'The record list could not be read.',
  recordDetailMissing: 'That record is not available to this principal.',
  recordDetailRefused: 'The server refused to share that record.',
  recordDetailUnavailable:
    'That record could not be read while the server was unavailable. Check the connection, then try again.',
  recordDetailMalformed: 'The server answered with a record this page could not read.',
  accessRefused: 'The server refused to share the access answer for this principal.',
  accessUnavailable:
    'The access answer could not be read while the server was unavailable. Check the connection, then try again.',
  accessMalformed: 'The server answered with an access decision this page could not read.',
  retry: 'Try again',
  retrying: 'Trying again…',
  submitRefused:
    'The server refused the submission, so nothing was sent. Check your answers and submit again.',
  submitFailedFallback: 'The form could not be submitted.',
  signatureUnreachable:
    'The signature service could not be reached. Check your connection and try again.',
  signatureUnavailable: 'The signature service is temporarily unavailable. Try again in a moment.',
  signatureNotAllowed: 'You do not have permission to sign this record.',
  signatureRefused:
    'The signature service could not accept this signature. Check your answers and try again.',
  signatureMissing: 'The signature service answered without a signature. Try again.',
  signatureMissingReference: 'The host stored the signature without a reference.',
  signatureStaleRecord: 'The answers changed while the signature was being captured. Try again.',
  signatureUndeclaredField: 'This page does not declare the field the signature belongs to.',
  signatureWriteRefused: 'The form did not accept this signature.',
  signatureInvalidPayload: 'The host returned something that is not a signature.',
  signatureWhileSubmitting: 'The record is being submitted. Wait for it to finish before signing.',
  signatureSubmissionStarted:
    'The record was submitted while the signature was being captured. No signature was added.',
  staleTitle: 'This form cannot be opened offline',
  staleArtifactHash: (expected, actual) =>
    `The artifact is not the one this build was pinned to (expected ${expected}, found ${actual}).`,
  staleNoRecordDate: (tables) =>
    `The artifact pins ${tables} and this device holds no record date to check them against.`,
  staleTableDigestMissing: (tables) =>
    `The artifact pins ${tables} without a digest, so this device cannot verify the table it holds.`,
  staleTableDigestMismatch: (tableId, version, expected, actual) =>
    `${tableId} v${String(version)} (expected ${expected}, found ${actual})`,
  staleTableMissing: (missing) => `This device is missing ${missing}.`,
  staleTableStale: (stale) => `${stale} does not cover this record's date.`,
  receiptRetiredAcceptedTitle: 'This record was already accepted',
  receiptRetiredAccepted:
    'The server accepted this submission, and its receipt was retired with it. Starting another record begins a fresh submission.',
  receiptRetiredUnavailableTitle: 'This receipt is no longer available',
  receiptRetiredUnavailable:
    'This device no longer holds the receipt this page names; it may have expired or been cleared. Starting another record begins a fresh submission.',
  versionTitle: 'Artifact versions',
  versionRecordedNote: (version) => `This draft was recorded under version ${String(version)}.`,
  versionAdoptLabel: (version) => `Adopt the in-flight draft onto version ${String(version)}`,
  versionLoadButton: (version) => `Load version ${String(version)}`,
  versionNotRetained: (version) =>
    `This device no longer holds version ${String(version)}, so the record cannot be shown at that version. Open the newest version to continue.`,
  versionAdoptedNote: (recorded, adopted) =>
    `Recorded version ${String(recorded)}; version ${String(adopted)} is adopted for this in-flight draft.`,
  versionPinnedNote: (recorded) =>
    `Recorded version ${String(recorded)}; no newer version is applied.`,
  versionUpcastRefused: (version) =>
    `The saved answers do not fit version ${String(version)}. Open the newest version and fill in what it asks for.`,
  versionPreviewHeading: (version) => `Version ${String(version)} record`,
  statusConnecting: 'Connecting…',
  statusOffline: 'Offline',
  statusAllSent: 'All sent',
  statusSendingUnavailable: 'Sending is unavailable',
  statusOnlineOnly: 'Online only',
  statusOfflineCopyUnavailable: 'Online only · offline copy unavailable',
  statusWaitingToSend: (count) => `${String(count)} waiting to send`,
  statusFailedToSend: (count) => `${String(count)} failed to send`,
  statusSendingOf: (index, total) => `Sending ${String(index)} of ${String(total)}`,
  statusUnreadable: (count) => unreadableCount('en', count),
  statusRemoveFromDevice: 'Remove from this device',
  statusRemoveFailedAndUnreadableLabel:
    'Remove the failed and unreadable submissions from this device',
  statusRemoveFailedLabel: 'Remove the failed submissions from this device',
  queueNotSent: 'The submission was not sent.',
  queueSendingNow: 'Sending the submission now.',
  queueSendingToServer: 'Sending the submission to the server…',
  queueWaitingForConnection: 'The submission is waiting for the connection.',
  queueWillRetryOnline: 'The connection was interrupted. The submission will be retried.',
  queueWillRetryOffline: 'The submission will be retried when the connection returns.',
  queueWillSendOffline: 'The submission will be sent when the connection returns.',
  queueSentToServer: 'Sent to the server.',
  queueStorageRefused: 'This browser refused to keep the submission.',
  queueUnreadableReceipt: "Sent, but the server's receipt could not be read on this device.",
  queueRefused: 'The server refused this submission. One of the answers was not accepted.',
  queueNoSealedReport: 'The server answered without a sealed report.',
  queueNoSignature: 'The signer answered without a signature. The submission was not sent.',
  verdictAcceptedWord: 'Accepted',
  verdictRefusedWord: 'Refused',
  verdictUndeterminedWord: 'Not decided',
  verdictReadyWord: 'Report ready',
  verdictAcceptedSentence: 'The server accepted this submission.',
  verdictRefusedSentence: 'The server refused this submission.',
  verdictUndeterminedSentence: 'The server could not decide this submission.',
  verdictReadySentence: 'The server returned a report for this submission.',
};

const ES: HostChrome = {
  readinessLabel: 'Preparación',
  ready: 'Listo para enviar',
  blocked: 'Bloqueado: este registro aún no se puede enviar',
  undetermined: 'Indeterminado: no se pudo decidir una comprobación',
  submit: 'Enviar',
  submitted: 'Enviado',
  saveDraft: 'Guardar borrador',
  readyShort: 'Listo',
  blockedShort: 'Bloqueado',
  undeterminedShort: 'Indeterminado',
  checking: 'Comprobando…',
  issues: (count) => spanishIssues(count),
  issuesLabel: 'Problemas',
  stepBlocked: (count) => `${spanishIssues(count)} en esta página; resuélvelos para continuar.`,
  submitBlocked: (count) => `${spanishIssues(count)} en este registro; resuélvelos para enviar.`,
  submitApplyingSignature: 'La firma aún se está guardando. Espera a que termine antes de enviar.',
  tabs: {
    form: 'Formulario',
    capabilities: 'Capacidades',
    schema: 'Esquema',
    rules: 'Reglas',
    validation: 'Validación',
    report: 'Informe',
    access: 'Acceso',
    builder: 'Constructor',
    records: 'Registros',
  },
  items: (count) => spanishItems(count),
  onThisPage: 'En esta página',
  recordSummary: 'Registro',
  widthLabel: 'Ancho del formulario',
  widthNarrow: 'Estrecho',
  widthMeasure: 'Columna',
  widthFill: 'Completo',
  widthColumns: (count) => `${String(count)} columnas en una sección del documento`,
  widthSingleColumn: 'Ninguna sección a dos columnas en este formulario',
  attachedPhotos: 'Fotos adjuntas',
  canonicalReport: 'Informe canónico',
  moreViews: 'Más vistas',
  formPages: 'Páginas del formulario',
  formProgress: 'Progreso del formulario',
  backToForms: 'Volver a los formularios',
  stepStateCurrent: 'página actual',
  stepStateComplete: 'completada',
  stepStateUnvisited: 'aún no visitada',
  pending: (count) => spanishPending(count),
  draftRestored: (version) =>
    `Se reabrió el borrador guardado en este dispositivo con la versión ${String(version)}.`,
  draftSaved: (version) =>
    `Borrador guardado en este dispositivo con la versión ${String(version)}.`,
  draftFailed: 'El navegador rechazó guardar este borrador.',
  allFixtures: 'Todos los formularios',
  settings: 'Ajustes',
  fixture: 'Formulario',
  principal: 'Principal',
  language: 'Idioma',
  simulateOffline: 'Simular sin conexión',
  resetRecord: 'Restablecer registro',
  offlineNote:
    'Sin conexión: el registro es el inicial incluido y los informes se evalúan en este dispositivo. No se usa la API.',
  draftLocal: 'Los borradores se guardan solo en este navegador, en este dispositivo.',
  receiptTitle: 'Enviado',
  receiptSent: 'Tu formulario se ha enviado',
  receiptSavedLocal: 'Guardado en este dispositivo',
  receiptRecordId: 'Id. del registro',
  receiptRecordedAt: 'Registrado',
  receiptProof: 'Mostrar el registro completo',
  receiptAccepted: 'Tus respuestas se han registrado.',
  receiptDeferred: 'Guardado en este dispositivo. Se enviará cuando vuelva la conexión.',
  receiptLocalOnly:
    'Guardado en este dispositivo. Este navegador no puede poner en cola el envío automático, así que no se enviará automáticamente.',
  receiptSimulatedOffline: 'Evaluado en este dispositivo. No se envió nada a ningún servidor.',
  receiptNotAccepted: 'Las comprobaciones no se superaron, así que no se envió nada.',
  receiptServer: 'El servidor selló este registro.',
  receiptSettled:
    'El servidor resolvió los valores y las comprobaciones que guarda antes de guardar este registro.',
  receiptOffline:
    'Evaluación sin conexión: este dispositivo la calculó y selló; ningún servidor la certificó.',
  receiptHash: 'Hash del informe',
  startAnother: 'Empezar otro',
  verify: 'Verificar',
  verifyMatch: 'El hash coincide: este cuerpo es el que se selló.',
  verifyMismatch: 'El hash no coincide: este cuerpo cambió después de sellarse.',
  download: 'Descargar JSON',
  print: 'Imprimir',
  tryIt: 'Pruébalo',
  coverageBlocked:
    'Este registro no se puede enviar: la firma cubre un valor que este registro deja fuera.',
  blockingLead: (count) => spanishBlockingLead(count),
  blockingTail: '— consulta el resumen encima del formulario.',
  deferred: 'El servidor decide algunas comprobaciones al enviar este registro.',
  optionsSettled: 'El servidor decide algunas comprobaciones al enviar este registro.',
  noReport: 'Aún no se ha sellado ningún informe para este registro.',
  dateHint: 'Día mes año',
  back: 'Atrás',
  next: 'Siguiente',
  stepProgress: (position, total, title) =>
    `Paso ${String(position)} de ${String(total)}: ${title}`,
  stepOf: (position, total) => `Paso ${String(position)} de ${String(total)}`,
  files: (count) => filesCount('es', count),
  signedAt: (formatted) => `Firmado · ${formatted}`,
  loadingRecord: 'Cargando el registro…',
  loadFailedTitle: 'No se pudo abrir el formulario',
  loadFailedHint: 'Comprueba la conexión y vuelve a abrirlo.',
  openBundledOffline: 'Abrir el registro incluido sin conexión',
  recordMismatchTitle: 'Las respuestas guardadas no encajan con este formulario',
  recordMismatchHint: 'Abre la versión más reciente y completa lo que solicita.',
  principalsFailed: 'No se pudo leer la lista de principales.',
  recordsFailed: 'No se pudo leer la lista de registros.',
  recordDetailMissing: 'Ese registro no está disponible para este principal.',
  recordDetailRefused: 'El servidor se negó a compartir ese registro.',
  recordDetailUnavailable:
    'No se pudo leer ese registro mientras el servidor no estaba disponible. Comprueba la conexión e inténtalo de nuevo.',
  recordDetailMalformed: 'El servidor respondió con un registro que esta página no pudo leer.',
  accessRefused: 'El servidor se negó a compartir la respuesta de acceso de este principal.',
  accessUnavailable:
    'No se pudo leer la respuesta de acceso mientras el servidor no estaba disponible. Comprueba la conexión e inténtalo de nuevo.',
  accessMalformed: 'El servidor respondió con una decisión de acceso que esta página no pudo leer.',
  retry: 'Inténtalo de nuevo',
  retrying: 'Reintentando…',
  submitRefused:
    'El servidor rechazó el envío, así que no se envió nada. Revisa tus respuestas y vuelve a enviarlo.',
  submitFailedFallback: 'No se pudo enviar el formulario.',
  signatureUnreachable:
    'No se pudo contactar con el servicio de firma. Comprueba la conexión e inténtalo de nuevo.',
  signatureUnavailable:
    'El servicio de firma no está disponible temporalmente. Inténtalo de nuevo en unos momentos.',
  signatureNotAllowed: 'No tienes permiso para firmar este registro.',
  signatureRefused:
    'El servicio de firma no pudo aceptar esta firma. Revisa tus respuestas e inténtalo de nuevo.',
  signatureMissing: 'El servicio de firma respondió sin una firma. Inténtalo de nuevo.',
  signatureMissingReference: 'El anfitrión guardó la firma sin una referencia.',
  signatureStaleRecord:
    'Las respuestas cambiaron mientras se capturaba la firma. Inténtalo de nuevo.',
  signatureUndeclaredField: 'Esta página no declara el campo al que pertenece la firma.',
  signatureWriteRefused: 'El formulario no aceptó esta firma.',
  signatureInvalidPayload: 'El anfitrión devolvió un valor que no es una firma.',
  signatureWhileSubmitting: 'El registro se está enviando. Espera a que termine antes de firmar.',
  signatureSubmissionStarted:
    'El registro se envió mientras se capturaba la firma. No se añadió ninguna firma.',
  staleTitle: 'Este formulario no se puede abrir sin conexión',
  staleArtifactHash: (expected, actual) =>
    `El artefacto no corresponde al fijado en esta compilación (se esperaba ${expected}, se encontró ${actual}).`,
  staleNoRecordDate: (tables) =>
    `El artefacto fija ${tables} y este dispositivo no tiene una fecha de registro con la que comprobarlas.`,
  staleTableDigestMissing: (tables) =>
    `El artefacto fija ${tables} sin resumen de verificación, por lo que este dispositivo no puede comprobar la tabla que guarda.`,
  staleTableDigestMismatch: (tableId, version, expected, actual) =>
    `${tableId} v${String(version)} (se esperaba ${expected}, se encontró ${actual})`,
  staleTableMissing: (missing) => `A este dispositivo le falta ${missing}.`,
  staleTableStale: (stale) => `${stale} no cubre la fecha de este registro.`,
  receiptRetiredAcceptedTitle: 'Este registro ya fue aceptado',
  receiptRetiredAccepted:
    'El servidor aceptó este envío y su recibo se retiró con él. Iniciar otro registro comienza uno nuevo.',
  receiptRetiredUnavailableTitle: 'Este recibo ya no está disponible',
  receiptRetiredUnavailable:
    'Este dispositivo ya no conserva el recibo que nombra esta página; puede haber caducado o haberse borrado. Iniciar otro registro comienza uno nuevo.',
  versionTitle: 'Versiones del artefacto',
  versionRecordedNote: (version) => `Este borrador se registró con la versión ${String(version)}.`,
  versionAdoptLabel: (version) => `Adoptar el borrador en curso a la versión ${String(version)}`,
  versionLoadButton: (version) => `Cargar la versión ${String(version)}`,
  versionNotRetained: (version) =>
    `Este dispositivo ya no conserva la versión ${String(version)}, por lo que no se puede mostrar el registro en esa versión. Abre la versión más reciente para continuar.`,
  versionAdoptedNote: (recorded, adopted) =>
    `Versión registrada ${String(recorded)}; se adoptó la versión ${String(adopted)} para este borrador en curso.`,
  versionPinnedNote: (recorded) =>
    `Versión registrada ${String(recorded)}; no se aplica ninguna versión más reciente.`,
  versionUpcastRefused: (version) =>
    `Las respuestas guardadas no encajan con la versión ${String(version)}. Abre la versión más reciente y completa lo que solicita.`,
  versionPreviewHeading: (version) => `Registro de la versión ${String(version)}`,
  statusConnecting: 'Conectando…',
  statusOffline: 'Sin conexión',
  statusAllSent: 'Todo enviado',
  statusSendingUnavailable: 'El envío no está disponible',
  statusOnlineOnly: 'Solo con conexión',
  statusOfflineCopyUnavailable: 'Solo con conexión · copia sin conexión no disponible',
  statusWaitingToSend: (count) => `${String(count)} pendiente de envío`,
  statusFailedToSend: (count) => `${String(count)} sin poder enviar`,
  statusSendingOf: (index, total) => `Enviando ${String(index)} de ${String(total)}`,
  statusUnreadable: (count) => unreadableCount('es', count),
  statusRemoveFromDevice: 'Eliminar de este dispositivo',
  statusRemoveFailedAndUnreadableLabel:
    'Eliminar de este dispositivo los envíos fallidos e ilegibles',
  statusRemoveFailedLabel: 'Eliminar de este dispositivo los envíos fallidos',
  queueNotSent: 'El envío no se realizó.',
  queueSendingNow: 'Enviando ahora.',
  queueSendingToServer: 'Enviando al servidor…',
  queueWaitingForConnection: 'El envío espera a que vuelva la conexión.',
  queueWillRetryOnline: 'Se interrumpió la conexión. Se volverá a intentar el envío.',
  queueWillRetryOffline: 'Se volverá a intentar el envío cuando vuelva la conexión.',
  queueWillSendOffline: 'El envío se realizará cuando vuelva la conexión.',
  queueSentToServer: 'Enviado al servidor.',
  queueStorageRefused: 'Este navegador rechazó conservar el envío.',
  queueUnreadableReceipt:
    'Enviado, pero no se pudo leer el comprobante del servidor en este dispositivo.',
  queueRefused: 'El servidor rechazó este envío. Una de las respuestas no fue aceptada.',
  queueNoSealedReport: 'El servidor respondió sin un informe sellado.',
  queueNoSignature: 'El servicio de firma respondió sin una firma. El envío no se realizó.',
  verdictAcceptedWord: 'Aceptado',
  verdictRefusedWord: 'Rechazado',
  verdictUndeterminedWord: 'Sin decidir',
  verdictReadyWord: 'Informe listo',
  verdictAcceptedSentence: 'El servidor aceptó este envío.',
  verdictRefusedSentence: 'El servidor rechazó este envío.',
  verdictUndeterminedSentence: 'El servidor no pudo decidir este envío.',
  verdictReadySentence: 'El servidor devolvió un informe para este envío.',
};

const PT: HostChrome = {
  readinessLabel: 'Preparação',
  ready: 'Pronto para enviar',
  blocked: 'Bloqueado: este registo ainda não pode ser enviado',
  undetermined: 'Indeterminado: não foi possível decidir uma verificação',
  submit: 'Enviar',
  submitted: 'Enviado',
  saveDraft: 'Guardar rascunho',
  readyShort: 'Pronto',
  blockedShort: 'Bloqueado',
  undeterminedShort: 'Indeterminado',
  checking: 'A verificar…',
  issues: (count) => portugueseIssues(count),
  issuesLabel: 'Problemas',
  stepBlocked: (count) => `${portugueseIssues(count)} nesta página; resolve-os para continuar.`,
  submitBlocked: (count) => `${portugueseIssues(count)} neste registo; resolve-os para enviar.`,
  submitApplyingSignature:
    'A assinatura ainda está a ser guardada. Aguarde até terminar antes de enviar.',
  tabs: {
    form: 'Formulário',
    capabilities: 'Capacidades',
    schema: 'Esquema',
    rules: 'Regras',
    validation: 'Validação',
    report: 'Relatório',
    access: 'Acesso',
    builder: 'Construtor',
    records: 'Registos',
  },
  items: (count) => portugueseItems(count),
  onThisPage: 'Nesta página',
  recordSummary: 'Registo',
  widthLabel: 'Largura do formulário',
  widthNarrow: 'Estreito',
  widthMeasure: 'Coluna',
  widthFill: 'Completo',
  widthColumns: (count) => `${String(count)} colunas numa secção do documento`,
  widthSingleColumn: 'Nenhuma secção a duas colunas neste formulário',
  attachedPhotos: 'Fotografias anexadas',
  canonicalReport: 'Relatório canónico',
  moreViews: 'Mais vistas',
  formPages: 'Páginas do formulário',
  formProgress: 'Progresso do formulário',
  backToForms: 'Voltar aos formulários',
  stepStateCurrent: 'página atual',
  stepStateComplete: 'concluída',
  stepStateUnvisited: 'ainda não visitada',
  pending: (count) => portuguesePending(count),
  draftRestored: (version) =>
    `Reaberto o rascunho guardado neste dispositivo com a versão ${String(version)}.`,
  draftSaved: (version) => `Rascunho guardado neste dispositivo com a versão ${String(version)}.`,
  draftFailed: 'O navegador recusou guardar este rascunho.',
  receiptOffline:
    'Avaliação sem ligação — este dispositivo calculou e selou o registo; nenhum servidor o atestou.',
  allFixtures: 'Todos os formulários',
  settings: 'Definições',
  fixture: 'Formulário',
  principal: 'Principal',
  language: 'Idioma',
  simulateOffline: 'Simular sem ligação',
  resetRecord: 'Reiniciar registo',
  offlineNote:
    'Sem ligação: o registo é o inicial incluído e os relatórios são avaliados neste dispositivo. A API não é usada.',
  draftLocal: 'Os rascunhos são guardados apenas neste navegador, neste dispositivo.',
  receiptTitle: 'Enviado',
  receiptSent: 'O seu formulário foi enviado',
  receiptSavedLocal: 'Guardado neste dispositivo',
  receiptRecordId: 'Id. do registo',
  receiptRecordedAt: 'Registado',
  receiptProof: 'Mostrar o registo completo',
  receiptAccepted: 'As suas respostas foram registadas.',
  receiptDeferred: 'Guardado neste dispositivo. Será enviado quando a ligação voltar.',
  receiptLocalOnly:
    'Guardado neste dispositivo. Este navegador não pode colocar o envio automático em fila, pelo que nada será enviado automaticamente.',
  receiptSimulatedOffline: 'Avaliado neste dispositivo. Nada foi enviado para um servidor.',
  receiptNotAccepted: 'As verificações não passaram, por isso nada foi enviado.',
  receiptServer: 'O servidor selou este registo.',
  receiptSettled:
    'O servidor resolveu os valores e as verificações que guarda antes de guardar este registo.',
  receiptHash: 'Hash do relatório',
  startAnother: 'Começar outro',
  verify: 'Verificar',
  verifyMatch: 'O hash coincide: este corpo é o que foi selado.',
  verifyMismatch: 'O hash não coincide: este corpo mudou depois de selado.',
  download: 'Transferir JSON',
  print: 'Imprimir',
  tryIt: 'Experimentar',
  coverageBlocked:
    'Este registo não pode ser enviado: a assinatura cobre um valor que este registo deixa de fora.',
  blockingLead: (count) => portugueseBlockingLead(count),
  blockingTail: '— consulta o resumo acima do formulário.',
  deferred: 'O servidor decide algumas verificações ao enviar este registo.',
  optionsSettled: 'O servidor decide algumas verificações ao enviar este registo.',
  noReport: 'Ainda não foi selado nenhum relatório para este registo.',
  dateHint: 'Dia mês ano',
  back: 'Voltar',
  next: 'Seguinte',
  stepProgress: (position, total, title) =>
    `Passo ${String(position)} de ${String(total)}: ${title}`,
  stepOf: (position, total) => `Passo ${String(position)} de ${String(total)}`,
  files: (count) => filesCount('pt', count),
  signedAt: (formatted) => `Assinado · ${formatted}`,
  loadingRecord: 'A carregar o registo…',
  loadFailedTitle: 'Não foi possível abrir o formulário',
  loadFailedHint: 'Verifique a ligação e abra-o novamente.',
  openBundledOffline: 'Abrir o registo incluído sem ligação',
  recordMismatchTitle: 'As respostas guardadas não correspondem a este formulário',
  recordMismatchHint: 'Abra a versão mais recente e preencha o que é pedido.',
  principalsFailed: 'Não foi possível ler a lista de principais.',
  recordsFailed: 'Não foi possível ler a lista de registos.',
  recordDetailMissing: 'Esse registo não está disponível para este principal.',
  recordDetailRefused: 'O servidor recusou partilhar esse registo.',
  recordDetailUnavailable:
    'Não foi possível ler esse registo enquanto o servidor estava indisponível. Verifique a ligação e tente novamente.',
  recordDetailMalformed: 'O servidor respondeu com um registo que esta página não conseguiu ler.',
  accessRefused: 'O servidor recusou partilhar a resposta de acesso deste principal.',
  accessUnavailable:
    'Não foi possível ler a resposta de acesso enquanto o servidor estava indisponível. Verifique a ligação e tente novamente.',
  accessMalformed:
    'O servidor respondeu com uma decisão de acesso que esta página não conseguiu ler.',
  retry: 'Tentar novamente',
  retrying: 'A tentar novamente…',
  submitRefused:
    'O servidor recusou o envio, por isso nada foi enviado. Verifique as suas respostas e envie novamente.',
  submitFailedFallback: 'Não foi possível enviar o formulário.',
  signatureUnreachable:
    'Não foi possível contactar o serviço de assinatura. Verifique a ligação e tente novamente.',
  signatureUnavailable:
    'O serviço de assinatura está temporariamente indisponível. Tente novamente dentro de momentos.',
  signatureNotAllowed: 'Não tem permissão para assinar este registo.',
  signatureRefused:
    'O serviço de assinatura não pôde aceitar esta assinatura. Verifique as suas respostas e tente novamente.',
  signatureMissing: 'O serviço de assinatura respondeu sem uma assinatura. Tente novamente.',
  signatureMissingReference: 'O anfitrião guardou a assinatura sem uma referência.',
  signatureStaleRecord:
    'As respostas mudaram enquanto a assinatura estava a ser capturada. Tente novamente.',
  signatureUndeclaredField: 'Esta página não declara o campo ao qual a assinatura pertence.',
  signatureWriteRefused: 'O formulário não aceitou esta assinatura.',
  signatureInvalidPayload: 'O anfitrião devolveu um valor que não é uma assinatura.',
  signatureWhileSubmitting: 'O registo está a ser enviado. Espera que termine antes de assinar.',
  signatureSubmissionStarted:
    'O registo foi enviado enquanto a assinatura era capturada. Nenhuma assinatura foi adicionada.',
  staleTitle: 'Este formulário não pode ser aberto sem ligação',
  staleArtifactHash: (expected, actual) =>
    `O artefacto não é o fixado nesta compilação (esperado ${expected}, encontrado ${actual}).`,
  staleNoRecordDate: (tables) =>
    `O artefacto fixa ${tables} e este dispositivo não tem data de registo para as verificar.`,
  staleTableDigestMissing: (tables) =>
    `O artefacto fixa ${tables} sem resumo de verificação, pelo que este dispositivo não pode confirmar a tabela que guarda.`,
  staleTableDigestMismatch: (tableId, version, expected, actual) =>
    `${tableId} v${String(version)} (esperado ${expected}, encontrado ${actual})`,
  staleTableMissing: (missing) => `Falta neste dispositivo: ${missing}.`,
  staleTableStale: (stale) => `${stale} não cobre a data deste registo.`,
  receiptRetiredAcceptedTitle: 'Este registo já foi aceite',
  receiptRetiredAccepted:
    'O servidor aceitou este envio e o seu recibo foi retirado com ele. Iniciar outro registo começa um novo.',
  receiptRetiredUnavailableTitle: 'Este recibo já não está disponível',
  receiptRetiredUnavailable:
    'Este dispositivo já não guarda o recibo que esta página indica; pode ter expirado ou sido apagado. Iniciar outro registo começa um novo.',
  versionTitle: 'Versões do artefacto',
  versionRecordedNote: (version) => `Este rascunho foi registado na versão ${String(version)}.`,
  versionAdoptLabel: (version) => `Adotar o rascunho em curso na versão ${String(version)}`,
  versionLoadButton: (version) => `Carregar versão ${String(version)}`,
  versionNotRetained: (version) =>
    `Este dispositivo já não mantém a versão ${String(version)}, pelo que o registo não pode ser mostrado nessa versão. Abra a versão mais recente para continuar.`,
  versionAdoptedNote: (recorded, adopted) =>
    `Versão registada ${String(recorded)}; a versão ${String(adopted)} foi adotada para este rascunho em curso.`,
  versionPinnedNote: (recorded) =>
    `Versão registada ${String(recorded)}; nenhuma versão mais recente foi aplicada.`,
  versionUpcastRefused: (version) =>
    `As respostas guardadas não correspondem à versão ${String(version)}. Abra a versão mais recente e preencha o que é pedido.`,
  versionPreviewHeading: (version) => `Registo da versão ${String(version)}`,
  statusConnecting: 'A ligar…',
  statusOffline: 'Sem ligação',
  statusAllSent: 'Tudo enviado',
  statusSendingUnavailable: 'Envio indisponível',
  statusOnlineOnly: 'Apenas com ligação',
  statusOfflineCopyUnavailable: 'Apenas com ligação · cópia sem ligação indisponível',
  statusWaitingToSend: (count) => `${String(count)} a aguardar envio`,
  statusFailedToSend: (count) => `${String(count)} falharam ao enviar`,
  statusSendingOf: (index, total) => `A enviar ${String(index)} de ${String(total)}`,
  statusUnreadable: (count) => unreadableCount('pt', count),
  statusRemoveFromDevice: 'Remover deste dispositivo',
  statusRemoveFailedAndUnreadableLabel: 'Remover deste dispositivo os envios falhados e ilegíveis',
  statusRemoveFailedLabel: 'Remover deste dispositivo os envios falhados',
  queueNotSent: 'O envio não foi efetuado.',
  queueSendingNow: 'A enviar agora.',
  queueSendingToServer: 'A enviar para o servidor…',
  queueWaitingForConnection: 'O envio aguarda a ligação.',
  queueWillRetryOnline: 'A ligação foi interrompida. O envio será tentado novamente.',
  queueWillRetryOffline: 'O envio será tentado novamente quando a ligação voltar.',
  queueWillSendOffline: 'O envio será efetuado quando a ligação voltar.',
  queueSentToServer: 'Enviado para o servidor.',
  queueStorageRefused: 'Este navegador recusou guardar o envio.',
  queueUnreadableReceipt: 'Enviado, mas o recibo do servidor não pôde ser lido neste dispositivo.',
  queueRefused: 'O servidor recusou este envio. Uma das respostas não foi aceite.',
  queueNoSealedReport: 'O servidor respondeu sem um relatório selado.',
  queueNoSignature:
    'O serviço de assinatura respondeu sem uma assinatura. O envio não foi efetuado.',
  verdictAcceptedWord: 'Aceite',
  verdictRefusedWord: 'Recusado',
  verdictUndeterminedWord: 'Indeterminado',
  verdictReadyWord: 'Relatório pronto',
  verdictAcceptedSentence: 'O servidor aceitou este envio.',
  verdictRefusedSentence: 'O servidor recusou este envio.',
  verdictUndeterminedSentence: 'O servidor não pôde decidir este envio.',
  verdictReadySentence: 'O servidor devolveu um relatório para este envio.',
};

const FR: HostChrome = {
  readinessLabel: 'Préparation',
  ready: 'Prêt à envoyer',
  blocked: 'Bloqué : cet enregistrement ne peut pas encore être envoyé',
  undetermined: 'Indéterminé : une vérification n’a pas pu être décidée',
  submit: 'Envoyer',
  submitted: 'Envoyé',
  saveDraft: 'Enregistrer le brouillon',
  readyShort: 'Prêt',
  blockedShort: 'Bloqué',
  undeterminedShort: 'Indéterminé',
  checking: 'Vérification…',
  issues: (count) => frenchIssues(count),
  issuesLabel: 'Problèmes',
  stepBlocked: (count) => `${frenchIssues(count)} sur cette page ; corrigez-les pour continuer.`,
  submitBlocked: (count) =>
    `${frenchIssues(count)} dans cet enregistrement ; corrigez-les pour envoyer.`,
  submitApplyingSignature:
    'La signature est encore en cours d’enregistrement. Attendez la fin avant d’envoyer.',
  tabs: {
    form: 'Formulaire',
    capabilities: 'Capacités',
    schema: 'Schéma',
    rules: 'Règles',
    validation: 'Validation',
    report: 'Rapport',
    access: 'Accès',
    builder: 'Constructeur',
    records: 'Enregistrements',
  },
  items: (count) => frenchItems(count),
  onThisPage: 'Sur cette page',
  recordSummary: 'Enregistrement',
  widthLabel: 'Largeur du formulaire',
  widthNarrow: 'Étroit',
  widthMeasure: 'Colonne',
  widthFill: 'Pleine largeur',
  widthColumns: (count) => `${String(count)} colonnes dans une section du document`,
  widthSingleColumn: 'Aucune section à deux colonnes dans ce formulaire',
  attachedPhotos: 'Photos jointes',
  canonicalReport: 'Rapport canonique',
  moreViews: 'Autres vues',
  formPages: 'Pages du formulaire',
  formProgress: 'Progression du formulaire',
  backToForms: 'Retour aux formulaires',
  stepStateCurrent: 'page actuelle',
  stepStateComplete: 'terminée',
  stepStateUnvisited: 'pas encore visitée',
  pending: (count) => frenchPending(count),
  draftRestored: (version) =>
    `Brouillon rouvert depuis cet appareil, enregistré sous la version ${String(version)}.`,
  draftSaved: (version) =>
    `Brouillon enregistré sur cet appareil sous la version ${String(version)}.`,
  draftFailed: "Le navigateur a refusé d'enregistrer ce brouillon.",
  receiptOffline:
    "Évaluation hors ligne — cet appareil l'a calculée et scellée ; aucun serveur ne l'a attestée.",
  allFixtures: 'Tous les formulaires',
  settings: 'Réglages',
  fixture: 'Formulaire',
  principal: 'Principal',
  language: 'Langue',
  simulateOffline: 'Simuler hors ligne',
  resetRecord: 'Réinitialiser',
  offlineNote:
    'Hors ligne : l’enregistrement est l’état initial inclus et les rapports sont évalués sur cet appareil. L’API n’est pas utilisée.',
  draftLocal: 'Les brouillons sont enregistrés uniquement dans ce navigateur, sur cet appareil.',
  receiptTitle: 'Envoyé',
  receiptSent: 'Votre formulaire a été envoyé',
  receiptSavedLocal: 'Enregistré sur cet appareil',
  receiptRecordId: "Identifiant de l'enregistrement",
  receiptRecordedAt: 'Enregistré',
  receiptProof: "Afficher l'enregistrement complet",
  receiptAccepted: 'Vos réponses ont été enregistrées.',
  receiptDeferred: 'Enregistré sur cet appareil. Il sera envoyé dès le retour de la connexion.',
  receiptLocalOnly:
    'Enregistré sur cet appareil. Ce navigateur ne peut pas mettre en file l’envoi automatique ; rien ne sera donc envoyé automatiquement.',
  receiptSimulatedOffline: 'Évalué sur cet appareil. Rien n’a été envoyé à un serveur.',
  receiptNotAccepted: "Les vérifications n'ont pas été satisfaites ; rien n'a été envoyé.",
  receiptServer: 'Le serveur a scellé cet enregistrement.',
  receiptSettled:
    'Le serveur a tranché les valeurs et les vérifications qu’il détient avant de consigner cet enregistrement.',
  receiptHash: 'Empreinte du rapport',
  startAnother: 'Commencer un autre',
  verify: 'Vérifier',
  verifyMatch: "L'empreinte correspond : ce corps est celui qui a été scellé.",
  verifyMismatch: "L'empreinte ne correspond pas : ce corps a changé après le scellement.",
  download: 'Télécharger le JSON',
  print: 'Imprimer',
  tryIt: 'Essayez',
  coverageBlocked:
    'Cet enregistrement ne peut pas être envoyé : la signature couvre une valeur que cet enregistrement omet.',
  blockingLead: (count) => frenchBlockingLead(count),
  blockingTail: '— voir le résumé au-dessus du formulaire.',
  deferred: 'Le serveur décide certaines vérifications lors de l’envoi.',
  optionsSettled: 'Le serveur décide certaines vérifications lors de l’envoi.',
  noReport: 'Aucun rapport n’a encore été scellé pour cet enregistrement.',
  dateHint: 'Jour mois année',
  back: 'Retour',
  next: 'Suivant',
  stepProgress: (position, total, title) =>
    `Étape ${String(position)} sur ${String(total)} : ${title}`,
  stepOf: (position, total) => `Étape ${String(position)} sur ${String(total)}`,
  files: (count) => filesCount('fr', count),
  signedAt: (formatted) => `Signé · ${formatted}`,
  loadingRecord: 'Chargement de l’enregistrement…',
  loadFailedTitle: 'Impossible d’ouvrir le formulaire',
  loadFailedHint: 'Vérifiez la connexion, puis rouvrez-le.',
  openBundledOffline: 'Ouvrir l’enregistrement inclus hors ligne',
  recordMismatchTitle: 'Les réponses enregistrées ne correspondent pas à ce formulaire',
  recordMismatchHint: 'Ouvrez la dernière version et renseignez ce qu’elle demande.',
  principalsFailed: 'La liste des profils n’a pas pu être lue.',
  recordsFailed: 'La liste des enregistrements n’a pas pu être lue.',
  recordDetailMissing: 'Cet enregistrement n’est pas disponible pour ce profil.',
  recordDetailRefused: 'Le serveur a refusé de communiquer cet enregistrement.',
  recordDetailUnavailable:
    'Cet enregistrement n’a pas pu être lu pendant que le serveur était indisponible. Vérifiez la connexion et réessayez.',
  recordDetailMalformed:
    'Le serveur a répondu avec un enregistrement que cette page n’a pas pu lire.',
  accessRefused: 'Le serveur a refusé de communiquer la réponse d’accès de ce profil.',
  accessUnavailable:
    'La réponse d’accès n’a pas pu être lue pendant que le serveur était indisponible. Vérifiez la connexion et réessayez.',
  accessMalformed: 'Le serveur a répondu avec une décision d’accès que cette page n’a pas pu lire.',
  retry: 'Réessayer',
  retrying: 'Nouvelle tentative…',
  submitRefused:
    'Le serveur a refusé l’envoi, rien n’a donc été transmis. Vérifiez vos réponses et réessayez.',
  submitFailedFallback: 'Le formulaire n’a pas pu être envoyé.',
  signatureUnreachable:
    'Le service de signature est injoignable. Vérifiez votre connexion et réessayez.',
  signatureUnavailable:
    'Le service de signature est temporairement indisponible. Réessayez dans un instant.',
  signatureNotAllowed: 'Vous n’avez pas l’autorisation de signer cet enregistrement.',
  signatureRefused:
    'Le service de signature n’a pas pu accepter cette signature. Vérifiez vos réponses et réessayez.',
  signatureMissing: 'Le service de signature a répondu sans signature. Réessayez.',
  signatureMissingReference: 'L’hôte a enregistré la signature sans référence.',
  signatureStaleRecord: 'Les réponses ont changé pendant la capture de la signature. Réessayez.',
  signatureUndeclaredField: 'Cette page ne déclare pas le champ auquel appartient la signature.',
  signatureWriteRefused: 'Le formulaire n’a pas accepté cette signature.',
  signatureInvalidPayload: 'L’hôte a renvoyé une valeur qui n’est pas une signature.',
  signatureWhileSubmitting:
    'L’enregistrement est en cours d’envoi. Attendez la fin avant de signer.',
  signatureSubmissionStarted:
    'L’enregistrement a été envoyé pendant la capture de la signature. Aucune signature n’a été ajoutée.',
  staleTitle: 'Ce formulaire ne peut pas être ouvert hors ligne',
  staleArtifactHash: (expected, actual) =>
    `L’artefact ne correspond pas à celui épinglé par cette version (attendu ${expected}, trouvé ${actual}).`,
  staleNoRecordDate: (tables) =>
    `L’artefact épingle ${tables} et cet appareil ne dispose d’aucune date d’enregistrement pour les vérifier.`,
  staleTableDigestMissing: (tables) =>
    `L’artefact épingle ${tables} sans empreinte, cet appareil ne peut donc pas vérifier la table qu’il détient.`,
  staleTableDigestMismatch: (tableId, version, expected, actual) =>
    `${tableId} v${String(version)} (attendu ${expected}, trouvé ${actual})`,
  staleTableMissing: (missing) => `Il manque sur cet appareil : ${missing}.`,
  staleTableStale: (stale) => `${stale} ne couvre pas la date de cet enregistrement.`,
  receiptRetiredAcceptedTitle: 'Cet enregistrement a déjà été accepté',
  receiptRetiredAccepted:
    'Le serveur a accepté cet envoi et son reçu a été retiré avec lui. Commencer un autre enregistrement lance une nouvelle soumission.',
  receiptRetiredUnavailableTitle: 'Ce reçu n’est plus disponible',
  receiptRetiredUnavailable:
    'Cet appareil ne conserve plus le reçu que cette page désigne ; il a peut-être expiré ou été effacé. Commencer un autre enregistrement lance une nouvelle soumission.',
  versionTitle: 'Versions de l’artefact',
  versionRecordedNote: (version) =>
    `Ce brouillon a été enregistré sous la version ${String(version)}.`,
  versionAdoptLabel: (version) =>
    `Adopter le brouillon en cours vers la version ${String(version)}`,
  versionLoadButton: (version) => `Charger la version ${String(version)}`,
  versionNotRetained: (version) =>
    `Cet appareil ne conserve plus la version ${String(version)}, l’enregistrement ne peut donc pas être affiché dans cette version. Ouvrez la version la plus récente pour continuer.`,
  versionAdoptedNote: (recorded, adopted) =>
    `Version enregistrée ${String(recorded)} ; la version ${String(adopted)} est adoptée pour ce brouillon en cours.`,
  versionPinnedNote: (recorded) =>
    `Version enregistrée ${String(recorded)} ; aucune version plus récente n’est appliquée.`,
  versionUpcastRefused: (version) =>
    `Les réponses enregistrées ne correspondent pas à la version ${String(version)}. Ouvrez la version la plus récente et renseignez ce qu’elle demande.`,
  versionPreviewHeading: (version) => `Enregistrement version ${String(version)}`,
  statusConnecting: 'Connexion…',
  statusOffline: 'Hors ligne',
  statusAllSent: 'Tout envoyé',
  statusSendingUnavailable: 'Envoi indisponible',
  statusOnlineOnly: 'En ligne uniquement',
  statusOfflineCopyUnavailable: 'En ligne uniquement · copie hors ligne indisponible',
  statusWaitingToSend: (count) => `${String(count)} en attente d’envoi`,
  statusFailedToSend: (count) => `${String(count)} en échec d’envoi`,
  statusSendingOf: (index, total) => `Envoi ${String(index)} sur ${String(total)}`,
  statusUnreadable: (count) => unreadableCount('fr', count),
  statusRemoveFromDevice: 'Supprimer de cet appareil',
  statusRemoveFailedAndUnreadableLabel:
    'Supprimer de cet appareil les envois en échec et illisibles',
  statusRemoveFailedLabel: 'Supprimer de cet appareil les envois en échec',
  queueNotSent: 'L’envoi n’a pas été effectué.',
  queueSendingNow: 'Envoi en cours.',
  queueSendingToServer: 'Envoi vers le serveur…',
  queueWaitingForConnection: 'L’envoi attend le retour de la connexion.',
  queueWillRetryOnline: 'La connexion a été interrompue. L’envoi sera retenté.',
  queueWillRetryOffline: 'L’envoi sera retenté dès le retour de la connexion.',
  queueWillSendOffline: 'L’envoi partira dès le retour de la connexion.',
  queueSentToServer: 'Envoyé au serveur.',
  queueStorageRefused: 'Ce navigateur a refusé de conserver l’envoi.',
  queueUnreadableReceipt: 'Envoyé, mais le reçu du serveur n’a pas pu être lu sur cet appareil.',
  queueRefused: 'Le serveur a refusé cet envoi. Une des réponses n’a pas été acceptée.',
  queueNoSealedReport: 'Le serveur a répondu sans rapport scellé.',
  queueNoSignature:
    'Le service de signature a répondu sans signature. L’envoi n’a pas été effectué.',
  verdictAcceptedWord: 'Accepté',
  verdictRefusedWord: 'Refusé',
  verdictUndeterminedWord: 'Indéterminé',
  verdictReadyWord: 'Rapport prêt',
  verdictAcceptedSentence: 'Le serveur a accepté cet envoi.',
  verdictRefusedSentence: 'Le serveur a refusé cet envoi.',
  verdictUndeterminedSentence: 'Le serveur n’a pas pu décider cet envoi.',
  verdictReadySentence: 'Le serveur a renvoyé un rapport pour cet envoi.',
};

const AR: HostChrome = {
  readinessLabel: 'الجاهزية',
  ready: 'جاهز للإرسال',
  blocked: 'محجوب — لا يمكن إرسال هذا السجل بعد',
  undetermined: 'غير محدد — لم يمكن البت في أحد الفحوص',
  submit: 'إرسال',
  submitted: 'تم الإرسال',
  saveDraft: 'حفظ المسودة',
  readyShort: 'جاهز',
  blockedShort: 'محجوب',
  undeterminedShort: 'غير محدد',
  checking: 'جارٍ التحقق…',
  issues: (count) => arabicIssues(count),
  issuesLabel: 'المشكلات',
  stepBlocked: (count) => `${arabicIssues(count)} في هذه الصفحة؛ عالجها للمتابعة.`,
  submitBlocked: (count) => `${arabicIssues(count)} في هذا السجل؛ عالجها للإرسال.`,
  submitApplyingSignature: 'لم يكتمل حفظ التوقيع بعد. انتظر انتهاءه قبل الإرسال.',
  tabs: {
    form: 'النموذج',
    capabilities: 'الإمكانات',
    schema: 'المخطط',
    rules: 'القواعد',
    validation: 'التحقق',
    report: 'التقرير',
    access: 'الوصول',
    builder: 'المنشئ',
    records: 'السجلات',
  },
  items: (count) => arabicItems(count),
  onThisPage: 'في هذه الصفحة',
  recordSummary: 'السجل',
  widthLabel: 'عرض النموذج',
  widthNarrow: 'ضيّق',
  widthMeasure: 'عمود',
  widthFill: 'كامل العرض',
  widthColumns: (count) => `${String(count)} أعمدة في قسم من المستند`,
  widthSingleColumn: 'لا يوجد قسم بعمودين في هذا النموذج',
  attachedPhotos: 'الصور المرفقة',
  canonicalReport: 'التقرير القانوني',
  moreViews: 'عروض أخرى',
  formPages: 'صفحات النموذج',
  formProgress: 'تقدّم النموذج',
  backToForms: 'العودة إلى النماذج',
  stepStateCurrent: 'الصفحة الحالية',
  stepStateComplete: 'مكتملة',
  stepStateUnvisited: 'لم تُزر بعد',
  pending: (count) => arabicPending(count),
  draftRestored: (version) =>
    `أُعيد فتح المسودة المحفوظة على هذا الجهاز بالإصدار ${String(version)}.`,
  draftSaved: (version) => `حُفظت المسودة على هذا الجهاز بالإصدار ${String(version)}.`,
  draftFailed: 'رفض المتصفح حفظ هذه المسودة.',
  allFixtures: 'كل النماذج',
  settings: 'الإعدادات',
  fixture: 'النموذج',
  principal: 'الجهة',
  language: 'اللغة',
  simulateOffline: 'محاكاة عدم الاتصال',
  resetRecord: 'إعادة تعيين السجل',
  offlineNote:
    'دون اتصال: السجل هو البداية المضمنة والتقارير تُحسب على هذا الجهاز. لا تُستخدم الواجهة.',
  draftLocal: 'تُحفظ المسودات في هذا المتصفح فقط، على هذا الجهاز.',
  receiptTitle: 'تم الإرسال',
  receiptSent: 'تم إرسال نموذجك',
  receiptSavedLocal: 'محفوظ على هذا الجهاز',
  receiptRecordId: 'معرّف السجل',
  receiptRecordedAt: 'وقت التسجيل',
  receiptProof: 'عرض السجل الكامل',
  receiptAccepted: 'تم تسجيل إجاباتك.',
  receiptDeferred: 'حُفظ على هذا الجهاز. سيُرسل عند عودة الاتصال.',
  receiptLocalOnly:
    'حُفظ على هذا الجهاز. لا يستطيع هذا المتصفح جدولة الإرسال التلقائي، لذلك لن يُرسل شيء تلقائياً.',
  receiptSimulatedOffline: 'تم التقييم على هذا الجهاز. لم يُرسل شيء إلى أي خادم.',
  receiptNotAccepted: 'لم تنجح الفحوصات، لذلك لم يُرسل شيء.',
  receiptServer: 'ختم الخادم هذا السجل.',
  receiptOffline: 'تقييم دون اتصال: حسب هذا الجهاز السجل وختمه، ولم يصدّق عليه أي خادم.',
  receiptSettled: 'حسم الخادم القيم والفحوص التي يحتفظ بها قبل حفظ هذا السجل.',
  receiptHash: 'تجزئة التقرير',
  startAnother: 'بدء سجل آخر',
  verify: 'تحقق',
  verifyMatch: 'التجزئة مطابقة: هذا هو النص الذي خُتم.',
  verifyMismatch: 'التجزئة غير مطابقة: تغيّر هذا النص بعد ختمه.',
  download: 'تنزيل JSON',
  print: 'طباعة',
  tryIt: 'جرّب',
  coverageBlocked: 'لا يمكن إرسال هذا السجل: يغطي التوقيع قيمة يستبعدها هذا السجل.',
  blockingLead: (count) => arabicBlockingLead(count),
  blockingTail: '— راجع الملخص فوق النموذج.',
  deferred: 'يحسم الخادم بعض الفحوص عند إرسال هذا السجل.',
  optionsSettled: 'يحسم الخادم بعض الفحوص عند إرسال هذا السجل.',
  noReport: 'لم يُختم أي تقرير لهذا السجل بعد.',
  dateHint: 'يوم شهر سنة',
  back: 'السابق',
  next: 'التالي',
  stepProgress: (position, total, title) =>
    `الخطوة ${String(position)} من ${String(total)}: ${title}`,
  stepOf: (position, total) => `الخطوة ${String(position)} من ${String(total)}`,
  files: (count) => filesCount('ar', count),
  signedAt: (formatted) => `موقّع · ${formatted}`,
  loadingRecord: 'جارٍ تحميل السجل…',
  loadFailedTitle: 'تعذر فتح النموذج',
  loadFailedHint: 'تحقق من الاتصال ثم افتحه مرة أخرى.',
  openBundledOffline: 'فتح السجل المضمّن دون اتصال',
  recordMismatchTitle: 'لا تتوافق الإجابات المحفوظة مع هذا النموذج',
  recordMismatchHint: 'افتح أحدث إصدار وأكمل ما يطلبه.',
  principalsFailed: 'تعذرت قراءة قائمة المسؤولين.',
  recordsFailed: 'تعذرت قراءة قائمة السجلات.',
  recordDetailMissing: 'هذا السجل غير متاح لهذا المسؤول.',
  recordDetailRefused: 'رفض الخادم مشاركة هذا السجل.',
  recordDetailUnavailable:
    'تعذرت قراءة هذا السجل لأن الخادم غير متاح. تحقق من الاتصال ثم حاول مجدداً.',
  recordDetailMalformed: 'أجاب الخادم بسجل تعذر على هذه الصفحة قراءته.',
  accessRefused: 'رفض الخادم مشاركة إجابة الوصول لهذا المسؤول.',
  accessUnavailable: 'تعذرت قراءة إجابة الوصول لأن الخادم غير متاح. تحقق من الاتصال ثم حاول مجدداً.',
  accessMalformed: 'أجاب الخادم بقرار وصول تعذر على هذه الصفحة قراءته.',
  retry: 'إعادة المحاولة',
  retrying: 'جارٍ إعادة المحاولة…',
  submitRefused: 'رفض الخادم الإرسال، لذلك لم يُرسل شيء. راجع إجاباتك وأرسل مجدداً.',
  submitFailedFallback: 'تعذر إرسال النموذج.',
  signatureUnreachable: 'تعذر الوصول إلى خدمة التوقيع. تحقق من الاتصال وحاول مرة أخرى.',
  signatureUnavailable: 'خدمة التوقيع غير متاحة مؤقتاً. حاول مرة أخرى بعد قليل.',
  signatureNotAllowed: 'ليست لديك صلاحية لتوقيع هذا السجل.',
  signatureRefused: 'تعذر على خدمة التوقيع قبول هذا التوقيع. راجع إجاباتك وحاول مرة أخرى.',
  signatureMissing: 'أعادت خدمة التوقيع رداً من دون توقيع. حاول مرة أخرى.',
  signatureMissingReference: 'حفظ المضيف التوقيع من دون مرجع.',
  signatureStaleRecord: 'تغيّرت الإجابات أثناء التقاط التوقيع. حاول مرة أخرى.',
  signatureUndeclaredField: 'لا تعلن هذه الصفحة عن الحقل الذي ينتمي إليه التوقيع.',
  signatureWriteRefused: 'لم يقبل النموذج هذا التوقيع.',
  signatureInvalidPayload: 'أعاد المضيف قيمة لا تمثّل توقيعاً.',
  signatureWhileSubmitting: 'جارٍ إرسال السجل. انتظر انتهاء الإرسال قبل التوقيع.',
  signatureSubmissionStarted: 'أُرسل السجل أثناء التقاط التوقيع، لذلك لم يُضَف أي توقيع.',
  staleTitle: 'لا يمكن فتح هذا النموذج دون اتصال',
  staleArtifactHash: (expected, actual) =>
    `الملف المترجم لا يطابق النسخة المثبّتة في هذا البناء (المتوقع ${expected}، والموجود ${actual}).`,
  staleNoRecordDate: (tables) =>
    `يثبّت الملف ${tables} ولا يحتفظ هذا الجهاز بتاريخ سجل للتحقق منها.`,
  staleTableDigestMissing: (tables) =>
    `يثبّت الملف ${tables} دون بصمة تحقق، لذلك لا يستطيع هذا الجهاز التحقق من الجدول الذي يحتفظ به.`,
  staleTableDigestMismatch: (tableId, version, expected, actual) =>
    `${tableId} v${String(version)} (المتوقع ${expected}، والموجود ${actual})`,
  staleTableMissing: (missing) => `ينقص هذا الجهاز: ${missing}.`,
  staleTableStale: (stale) => `${stale} لا يغطي تاريخ هذا السجل.`,
  receiptRetiredAcceptedTitle: 'تم قبول هذا السجل مسبقًا',
  receiptRetiredAccepted: 'قبل الخادم هذا الإرسال وسُحب إيصاله معه. بدء سجل آخر يبدأ إرسالًا جديدًا.',
  receiptRetiredUnavailableTitle: 'هذا الإيصال لم يعد متوفرًا',
  receiptRetiredUnavailable:
    'لم يعد هذا الجهاز يحتفظ بالإيصال الذي تسميه هذه الصفحة؛ فقد انتهت صلاحيته أو حُذف. بدء سجل آخر يبدأ إرسالًا جديدًا.',
  versionTitle: 'إصدارات المخطط',
  versionRecordedNote: (version) => `سُجّلت هذه المسودة على الإصدار ${String(version)}.`,
  versionAdoptLabel: (version) => `ترقية المسودة الحالية إلى الإصدار ${String(version)}`,
  versionLoadButton: (version) => `تحميل الإصدار ${String(version)}`,
  versionNotRetained: (version) =>
    `لم يعد هذا الجهاز يحتفظ بالإصدار ${String(version)}، لذا لا يمكن عرض السجل بذلك الإصدار. افتح أحدث إصدار للمتابعة.`,
  versionAdoptedNote: (recorded, adopted) =>
    `الإصدار المسجّل ${String(recorded)}؛ تم اعتماد الإصدار ${String(adopted)} لهذه المسودة الحالية.`,
  versionPinnedNote: (recorded) => `الإصدار المسجّل ${String(recorded)}؛ لم يُطبّق أي إصدار أحدث.`,
  versionUpcastRefused: (version) =>
    `لا تتوافق الإجابات المحفوظة مع الإصدار ${String(version)}. افتح أحدث إصدار وأكمل ما يطلبه.`,
  versionPreviewHeading: (version) => `سجل الإصدار ${String(version)}`,
  statusConnecting: 'جارٍ الاتصال…',
  statusOffline: 'دون اتصال',
  statusAllSent: 'تم إرسال الكل',
  statusSendingUnavailable: 'الإرسال غير متاح',
  statusOnlineOnly: 'متصل فقط',
  statusOfflineCopyUnavailable: 'متصل فقط · النسخة دون اتصال غير متاحة',
  statusWaitingToSend: (count) => `${String(count)} بانتظار الإرسال`,
  statusFailedToSend: (count) => `تعذر إرسال ${String(count)}`,
  statusSendingOf: (index, total) => `جارٍ إرسال ${String(index)} من ${String(total)}`,
  statusUnreadable: (count) => unreadableCount('ar', count),
  statusRemoveFromDevice: 'إزالة من هذا الجهاز',
  statusRemoveFailedAndUnreadableLabel: 'إزالة الإرسالات الفاشلة وغير المقروءة من هذا الجهاز',
  statusRemoveFailedLabel: 'إزالة الإرسالات الفاشلة من هذا الجهاز',
  queueNotSent: 'لم يتم إرسال النموذج.',
  queueSendingNow: 'جارٍ الإرسال الآن.',
  queueSendingToServer: 'جارٍ إرسال النموذج إلى الخادم…',
  queueWaitingForConnection: 'الإرسال بانتظار الاتصال.',
  queueWillRetryOnline: 'انقطع الاتصال. ستتم إعادة محاولة الإرسال.',
  queueWillRetryOffline: 'ستتم إعادة محاولة الإرسال عند عودة الاتصال.',
  queueWillSendOffline: 'سيُرسل النموذج عند عودة الاتصال.',
  queueSentToServer: 'تم الإرسال إلى الخادم.',
  queueStorageRefused: 'رفض هذا المتصفح حفظ الإرسال.',
  queueUnreadableReceipt: 'تم الإرسال، لكن تعذرت قراءة إيصال الخادم على هذا الجهاز.',
  queueRefused: 'رفض الخادم هذا الإرسال. لم تُقبل إحدى الإجابات.',
  queueNoSealedReport: 'أجاب الخادم دون تقرير مختوم.',
  queueNoSignature: 'أعادت خدمة التوقيع رداً من دون توقيع. لم يتم إرسال النموذج.',
  verdictAcceptedWord: 'مقبول',
  verdictRefusedWord: 'مرفوض',
  verdictUndeterminedWord: 'غير محسوم',
  verdictReadyWord: 'التقرير جاهز',
  verdictAcceptedSentence: 'قبل الخادم هذا الإرسال.',
  verdictRefusedSentence: 'رفض الخادم هذا الإرسال.',
  verdictUndeterminedSentence: 'لم يتمكن الخادم من حسم هذا الإرسال.',
  verdictReadySentence: 'أعاد الخادم تقريراً لهذا الإرسال.',
};

// Native review, from the pending translation draft: `Prüfstatus` with `Blockiert` and
// `Unbestimmt` is a guess at the product's verdict voice; `addressRegion` (`Bundesland`) is wrong
// for Switzerland; `blockingTail` starts
// with punctuation because the English one starts with a dash, and the join site is not visible
// from this catalogue. No variant is invented here.
const DE: HostChrome = {
  readinessLabel: 'Prüfstatus',
  ready: 'Bereit zum Absenden',
  blocked: 'Blockiert: Dieser Datensatz kann noch nicht abgesendet werden.',
  undetermined: 'Unbestimmt: Eine Prüfung ließ sich nicht entscheiden.',
  submit: 'Absenden',
  submitted: 'Abgesendet',
  saveDraft: 'Entwurf speichern',
  readyShort: 'Bereit',
  blockedShort: 'Blockiert',
  undeterminedShort: 'Unbestimmt',
  checking: 'Wird geprüft…',
  issues: (count) => germanIssues(count),
  issuesLabel: 'Probleme',
  stepBlocked: (count) =>
    countForm('de', count, {
      one: '1 Problem auf dieser Seite. Beheben Sie es, um fortzufahren.',
      other: `${String(count)} Probleme auf dieser Seite. Beheben Sie sie, um fortzufahren.`,
    }),
  submitBlocked: (count) =>
    countForm('de', count, {
      one: '1 Problem in diesem Datensatz. Beheben Sie es, um abzusenden.',
      other: `${String(count)} Probleme in diesem Datensatz. Beheben Sie sie, um abzusenden.`,
    }),
  submitApplyingSignature:
    'Die Unterschrift wird noch gespeichert. Warten Sie, bis sie fertig ist, bevor Sie senden.',
  tabs: {
    form: 'Formular',
    capabilities: 'Funktionen',
    schema: 'Schema',
    rules: 'Regeln',
    validation: 'Validierung',
    report: 'Bericht',
    access: 'Zugriff',
    builder: 'Editor',
    records: 'Datensätze',
  },
  items: (count) => germanItems(count),
  onThisPage: 'Auf dieser Seite',
  recordSummary: 'Datensatz',
  widthLabel: 'Formularbreite',
  widthNarrow: 'Schmal',
  widthMeasure: 'Spalte',
  widthFill: 'Voll',
  widthColumns: (count) =>
    countForm('de', count, {
      one: '1 Spalte in einem selbst angelegten Abschnitt',
      other: `${String(count)} Spalten in einem selbst angelegten Abschnitt`,
    }),
  widthSingleColumn: 'Kein zweispaltiger Abschnitt in diesem Formular',
  attachedPhotos: 'Angehängte Fotos',
  canonicalReport: 'Kanonischer Bericht',
  moreViews: 'Weitere Ansichten',
  formPages: 'Formularseiten',
  formProgress: 'Formularfortschritt',
  backToForms: 'Zurück zu den Formularen',
  stepStateCurrent: 'aktuelle Seite',
  stepStateComplete: 'abgeschlossen',
  stepStateUnvisited: 'noch nicht geöffnet',
  pending: (count) => germanPending(count),
  allFixtures: 'Alle Beispiele',
  settings: 'Einstellungen',
  fixture: 'Beispiel',
  principal: 'Identität',
  language: 'Sprache',
  simulateOffline: 'Offline testen',
  resetRecord: 'Datensatz zurücksetzen',
  offlineNote:
    'Offline: Der Datensatz ist der mitgelieferte Ausgangsstand, und die Berichte werden auf diesem Gerät berechnet. Die API wird nicht verwendet.',
  draftLocal: 'Entwürfe werden nur in diesem Browser auf diesem Gerät gespeichert.',
  draftRestored: (version) =>
    `Der auf diesem Gerät gespeicherte Entwurf wurde in Version ${String(version)} wieder geöffnet.`,
  draftSaved: (version) => `Entwurf auf diesem Gerät gespeichert, Version ${String(version)}.`,
  draftFailed: 'Der Browser hat das Speichern dieses Entwurfs abgelehnt.',
  receiptTitle: 'Abgesendet',
  receiptSent: 'Ihr Formular wurde gesendet',
  receiptSavedLocal: 'Auf diesem Gerät gespeichert',
  receiptRecordId: 'Datensatz-ID',
  receiptRecordedAt: 'Erfasst am',
  receiptProof: 'Vollständigen Datensatz anzeigen',
  receiptAccepted: 'Ihre Antworten wurden festgehalten.',
  receiptDeferred:
    'Auf diesem Gerät gespeichert. Der Versand erfolgt, sobald die Verbindung wieder da ist.',
  receiptLocalOnly:
    'Auf diesem Gerät gespeichert. Dieser Browser kann den automatischen Versand nicht in die Warteschlange stellen, daher wird nichts automatisch gesendet.',
  receiptSimulatedOffline: 'Auf diesem Gerät geprüft. Es wurde nichts an einen Server gesendet.',
  receiptNotAccepted: 'Die Prüfungen waren nicht erfolgreich, deshalb wurde nichts gesendet.',
  receiptServer: 'Der Server hat diesen Datensatz versiegelt.',
  receiptSettled:
    'Der Server hat die Werte und Prüfungen, die er hält, vor dem Speichern dieses Datensatzes entschieden.',
  receiptOffline:
    'Offline berechnet: Dieses Gerät hat den Datensatz berechnet und versiegelt. Eine Bestätigung durch einen Server liegt nicht vor.',
  receiptHash: 'Prüfsumme des Berichts',
  startAnother: 'Weiteren Datensatz beginnen',
  verify: 'Prüfen',
  verifyMatch: 'Prüfsumme stimmt: Dieser Inhalt ist der versiegelte.',
  verifyMismatch: 'Prüfsumme stimmt nicht: Dieser Inhalt wurde nach dem Versiegeln geändert.',
  download: 'JSON herunterladen',
  print: 'Drucken',
  tryIt: 'Ausprobieren',
  coverageBlocked:
    'Dieser Datensatz kann nicht abgesendet werden: Die Unterschrift umfasst einen Wert, der in diesem Datensatz fehlt.',
  blockingLead: (count) => germanBlockingLead(count),
  blockingTail: ', siehe die Zusammenfassung über dem Formular.',
  deferred: 'Einige Prüfungen entscheidet der Server beim Absenden dieses Datensatzes.',
  optionsSettled: 'Einige Prüfungen entscheidet der Server beim Absenden dieses Datensatzes.',
  noReport: 'Für diesen Datensatz wurde noch kein Bericht versiegelt.',
  dateHint: 'Tag Monat Jahr',
  back: 'Zurück',
  next: 'Weiter',
  stepProgress: (position, total, title) =>
    `Schritt ${String(position)} von ${String(total)}: ${title}`,
  stepOf: (position, total) => `Schritt ${String(position)} von ${String(total)}`,
  files: (count) => filesCount('de', count),
  signedAt: (formatted) => `Unterschrieben · ${formatted}`,
  loadingRecord: 'Datensatz wird geladen…',
  loadFailedTitle: 'Das Formular konnte nicht geöffnet werden',
  loadFailedHint: 'Prüfen Sie die Verbindung und öffnen Sie es erneut.',
  openBundledOffline: 'Mitgelieferten Datensatz offline öffnen',
  recordMismatchTitle: 'Die gespeicherten Antworten passen nicht zu diesem Formular',
  recordMismatchHint: 'Öffnen Sie die neueste Version und füllen Sie sie aus.',
  principalsFailed: 'Die Liste der Prinzipale konnte nicht gelesen werden.',
  recordsFailed: 'Die Liste der Datensätze konnte nicht gelesen werden.',
  recordDetailMissing: 'Dieser Datensatz ist für den aktuellen Prinzipal nicht verfügbar.',
  recordDetailRefused: 'Der Server hat die Herausgabe dieses Datensatzes verweigert.',
  recordDetailUnavailable:
    'Dieser Datensatz konnte nicht gelesen werden, während der Server nicht verfügbar war. Prüfen Sie die Verbindung und versuchen Sie es erneut.',
  recordDetailMalformed:
    'Der Server hat mit einem Datensatz geantwortet, den diese Seite nicht lesen konnte.',
  accessRefused:
    'Der Server hat die Herausgabe der Zugriffsantwort für diesen Prinzipal verweigert.',
  accessUnavailable:
    'Die Zugriffsantwort konnte nicht gelesen werden, während der Server nicht verfügbar war. Prüfen Sie die Verbindung und versuchen Sie es erneut.',
  accessMalformed:
    'Der Server hat mit einer Zugriffsentscheidung geantwortet, die diese Seite nicht lesen konnte.',
  retry: 'Erneut versuchen',
  retrying: 'Erneuter Versuch…',
  submitRefused:
    'Der Server hat das Absenden abgelehnt, deshalb wurde nichts gesendet. Prüfen Sie Ihre Antworten und senden Sie erneut.',
  submitFailedFallback: 'Das Formular konnte nicht abgesendet werden.',
  signatureUnreachable:
    'Der Signaturdienst konnte nicht erreicht werden. Prüfen Sie Ihre Verbindung und versuchen Sie es erneut.',
  signatureUnavailable:
    'Der Signaturdienst ist vorübergehend nicht verfügbar. Versuchen Sie es gleich noch einmal.',
  signatureNotAllowed: 'Sie haben keine Berechtigung, diesen Datensatz zu unterschreiben.',
  signatureRefused:
    'Der Signaturdienst konnte diese Unterschrift nicht annehmen. Prüfen Sie Ihre Antworten und versuchen Sie es erneut.',
  signatureMissing:
    'Der Signaturdienst hat ohne Unterschrift geantwortet. Versuchen Sie es erneut.',
  signatureMissingReference: 'Der Host hat die Unterschrift ohne Referenz gespeichert.',
  signatureStaleRecord:
    'Die Antworten haben sich während der Erfassung der Unterschrift geändert. Versuchen Sie es erneut.',
  signatureUndeclaredField: 'Diese Seite deklariert das Feld für die Unterschrift nicht.',
  signatureWriteRefused: 'Das Formular hat diese Unterschrift nicht angenommen.',
  signatureInvalidPayload: 'Der Host hat einen Wert zurückgegeben, der keine Unterschrift ist.',
  signatureWhileSubmitting:
    'Der Datensatz wird gerade gesendet. Warten Sie auf das Ende, bevor Sie unterschreiben.',
  signatureSubmissionStarted:
    'Der Datensatz wurde gesendet, während die Unterschrift erfasst wurde. Es wurde keine Unterschrift hinzugefügt.',
  staleTitle: 'Dieses Formular kann offline nicht geöffnet werden',
  staleArtifactHash: (expected, actual) =>
    `Das Artefakt entspricht nicht dem für diesen Build festgelegten Stand (erwartet ${expected}, gefunden ${actual}).`,
  staleNoRecordDate: (tables) =>
    `Das Artefakt legt ${tables} fest, aber dieses Gerät hat kein Datensatzdatum zur Prüfung.`,
  staleTableDigestMissing: (tables) =>
    `Das Artefakt legt ${tables} ohne Prüfsumme fest, sodass dieses Gerät die gespeicherte Tabelle nicht prüfen kann.`,
  staleTableDigestMismatch: (tableId, version, expected, actual) =>
    `${tableId} v${String(version)} (erwartet ${expected}, gefunden ${actual})`,
  staleTableMissing: (missing) => `Auf diesem Gerät fehlt ${missing}.`,
  staleTableStale: (stale) => `${stale} deckt das Datum dieses Datensatzes nicht ab.`,
  receiptRetiredAcceptedTitle: 'Dieser Datensatz wurde bereits angenommen',
  receiptRetiredAccepted:
    'Der Server hat diese Übermittlung angenommen, und ihr Beleg wurde damit zurückgezogen. Ein neuer Datensatz beginnt eine neue Übermittlung.',
  receiptRetiredUnavailableTitle: 'Dieser Beleg ist nicht mehr verfügbar',
  receiptRetiredUnavailable:
    'Dieses Gerät bewahrt den Beleg nicht mehr auf, den diese Seite nennt; er ist vielleicht abgelaufen oder gelöscht worden. Ein neuer Datensatz beginnt eine neue Übermittlung.',
  versionTitle: 'Artefaktversionen',
  versionRecordedNote: (version) =>
    `Dieser Entwurf wurde unter Version ${String(version)} erfasst.`,
  versionAdoptLabel: (version) => `Laufenden Entwurf auf Version ${String(version)} übernehmen`,
  versionLoadButton: (version) => `Version ${String(version)} laden`,
  versionNotRetained: (version) =>
    `Dieses Gerät hält Version ${String(version)} nicht mehr vor, sodass der Datensatz nicht in dieser Version angezeigt werden kann. Öffnen Sie die neueste Version, um fortzufahren.`,
  versionAdoptedNote: (recorded, adopted) =>
    `Erfasste Version ${String(recorded)}; Version ${String(adopted)} wird für diesen laufenden Entwurf übernommen.`,
  versionPinnedNote: (recorded) =>
    `Erfasste Version ${String(recorded)}; es wird keine neuere Version angewendet.`,
  versionUpcastRefused: (version) =>
    `Die gespeicherten Antworten passen nicht zu Version ${String(version)}. Öffnen Sie die neueste Version und füllen Sie sie aus.`,
  versionPreviewHeading: (version) => `Datensatz in Version ${String(version)}`,
  statusConnecting: 'Verbindung wird hergestellt…',
  statusOffline: 'Offline',
  statusAllSent: 'Alles gesendet',
  statusSendingUnavailable: 'Versand nicht verfügbar',
  statusOnlineOnly: 'Nur online',
  statusOfflineCopyUnavailable: 'Nur online · Offline-Kopie nicht verfügbar',
  statusWaitingToSend: (count) => `${String(count)} wartet auf Versand`,
  statusFailedToSend: (count) => `${String(count)} konnte nicht gesendet werden`,
  statusSendingOf: (index, total) => `Sende ${String(index)} von ${String(total)}`,
  statusUnreadable: (count) => unreadableCount('de', count),
  statusRemoveFromDevice: 'Von diesem Gerät entfernen',
  statusRemoveFailedAndUnreadableLabel:
    'Fehlgeschlagene und unlesbare Übermittlungen von diesem Gerät entfernen',
  statusRemoveFailedLabel: 'Fehlgeschlagene Übermittlungen von diesem Gerät entfernen',
  queueNotSent: 'Die Übermittlung wurde nicht gesendet.',
  queueSendingNow: 'Übermittlung wird jetzt gesendet.',
  queueSendingToServer: 'Übermittlung wird an den Server gesendet…',
  queueWaitingForConnection: 'Die Übermittlung wartet auf eine Verbindung.',
  queueWillRetryOnline: 'Die Verbindung wurde unterbrochen. Der Versand wird erneut versucht.',
  queueWillRetryOffline: 'Der Versand wird erneut versucht, sobald die Verbindung zurückkehrt.',
  queueWillSendOffline: 'Der Versand erfolgt, sobald die Verbindung zurückkehrt.',
  queueSentToServer: 'An den Server gesendet.',
  queueStorageRefused: 'Dieser Browser hat abgelehnt, die Übermittlung zu speichern.',
  queueUnreadableReceipt:
    'Gesendet, aber die Empfangsbestätigung des Servers konnte auf diesem Gerät nicht gelesen werden.',
  queueRefused:
    'Der Server hat diese Übermittlung abgelehnt. Eine der Antworten wurde nicht angenommen.',
  queueNoSealedReport: 'Der Server hat ohne versiegelten Bericht geantwortet.',
  queueNoSignature:
    'Der Signaturdienst hat ohne Signatur geantwortet. Die Übermittlung wurde nicht gesendet.',
  verdictAcceptedWord: 'Angenommen',
  verdictRefusedWord: 'Abgelehnt',
  verdictUndeterminedWord: 'Unentschieden',
  verdictReadyWord: 'Bericht bereit',
  verdictAcceptedSentence: 'Der Server hat diese Übermittlung angenommen.',
  verdictRefusedSentence: 'Der Server hat diese Übermittlung abgelehnt.',
  verdictUndeterminedSentence: 'Der Server konnte diese Übermittlung nicht entscheiden.',
  verdictReadySentence: 'Der Server hat einen Bericht für diese Übermittlung zurückgegeben.',
};

// Native review, from the pending translation draft: `Idoneità all'invio` is formal and long, and
// `Inviato` is masculine while `registrazione` is feminine; `blockingTail` starts with
// punctuation and its join site is not visible
// here. No variant is invented here.
const IT: HostChrome = {
  readinessLabel: "Idoneità all'invio",
  ready: "Pronto per l'invio",
  blocked: 'Bloccato: questa registrazione non può ancora essere inviata.',
  undetermined: 'Indeterminato: una verifica non è stata decisa.',
  submit: 'Invia',
  submitted: 'Inviato',
  saveDraft: 'Salva bozza',
  readyShort: 'Pronto',
  blockedShort: 'Bloccato',
  undeterminedShort: 'Indeterminato',
  checking: 'Verifica in corso…',
  issues: (count) => italianIssues(count),
  issuesLabel: 'Problemi',
  stepBlocked: (count) =>
    countForm('it', count, {
      one: '1 problema in questa pagina. Correggilo per continuare.',
      other: `${String(count)} problemi in questa pagina. Correggili per continuare.`,
    }),
  submitBlocked: (count) =>
    countForm('it', count, {
      one: '1 problema in questa registrazione. Correggilo per inviare.',
      other: `${String(count)} problemi in questa registrazione. Correggili per inviare.`,
    }),
  submitApplyingSignature:
    'La firma è ancora in fase di salvataggio. Attendi che termini prima di inviare.',
  tabs: {
    form: 'Modulo',
    capabilities: 'Funzionalità',
    schema: 'Schema',
    rules: 'Regole',
    validation: 'Validazione',
    report: 'Rapporto',
    access: 'Accesso',
    builder: 'Costruttore',
    records: 'Registrazioni',
  },
  items: (count) => italianItems(count),
  onThisPage: 'In questa pagina',
  recordSummary: 'Registrazione',
  widthLabel: 'Larghezza del modulo',
  widthNarrow: 'Stretta',
  widthMeasure: 'Colonna',
  widthFill: 'Piena larghezza',
  widthColumns: (count) =>
    countForm('it', count, {
      one: '1 colonna in una sezione definita nel documento',
      other: `${String(count)} colonne in una sezione definita nel documento`,
    }),
  widthSingleColumn: 'Nessuna sezione a due colonne in questo modulo',
  attachedPhotos: 'Foto allegate',
  canonicalReport: 'Rapporto canonico',
  moreViews: 'Altre viste',
  formPages: 'Pagine del modulo',
  formProgress: 'Avanzamento del modulo',
  backToForms: 'Torna ai moduli',
  stepStateCurrent: 'pagina corrente',
  stepStateComplete: 'completata',
  stepStateUnvisited: 'non ancora aperta',
  pending: (count) => italianPending(count),
  allFixtures: 'Tutti gli esempi',
  settings: 'Impostazioni',
  fixture: 'Esempio',
  principal: 'Soggetto',
  language: 'Lingua',
  simulateOffline: "Simula l'assenza di connessione",
  resetRecord: 'Reimposta la registrazione',
  offlineNote:
    "Senza connessione: la registrazione è il dato iniziale incluso e i rapporti vengono calcolati su questo dispositivo. L'API non viene usata.",
  draftLocal: 'Le bozze sono salvate solo in questo browser, su questo dispositivo.',
  draftRestored: (version) =>
    `Bozza riaperta: era salvata su questo dispositivo con la versione ${String(version)}.`,
  draftSaved: (version) =>
    `Bozza salvata su questo dispositivo con la versione ${String(version)}.`,
  draftFailed: 'Il browser ha rifiutato di salvare questa bozza.',
  receiptTitle: 'Inviato',
  receiptSent: 'Il tuo modulo è stato inviato',
  receiptSavedLocal: 'Salvato su questo dispositivo',
  receiptRecordId: 'Identificativo della registrazione',
  receiptRecordedAt: 'Registrata il',
  receiptProof: 'Mostra la registrazione completa',
  receiptAccepted: 'Le tue risposte sono state registrate.',
  receiptDeferred: 'Salvato su questo dispositivo. Sarà inviato quando torna la connessione.',
  receiptLocalOnly:
    'Salvato su questo dispositivo. Questo browser non può mettere in coda l’invio automatico, quindi nulla verrà inviato automaticamente.',
  receiptSimulatedOffline: 'Valutato su questo dispositivo. Non è stato inviato nulla a un server.',
  receiptNotAccepted: 'Le verifiche non sono state superate, quindi non è stato inviato nulla.',
  receiptServer: 'Il server ha siglato questa registrazione.',
  receiptSettled:
    'Il server ha deciso i valori e le verifiche che detiene prima di salvare questa registrazione.',
  receiptOffline:
    "Valutazione senza connessione: questo dispositivo l'ha calcolata e siglata. L'attestazione del server manca.",
  receiptHash: 'Impronta del rapporto',
  startAnother: 'Inizia un altro',
  verify: 'Verifica',
  verifyMatch: "L'impronta corrisponde: questo corpo è quello siglato.",
  verifyMismatch: "L'impronta non corrisponde: questo corpo è cambiato dopo la sigla.",
  download: 'Scarica il JSON',
  print: 'Stampa',
  tryIt: 'Provalo',
  coverageBlocked:
    'Questa registrazione non può essere inviata: la firma copre un valore che la registrazione omette.',
  blockingLead: (count) => italianBlockingLead(count),
  blockingTail: ', vedi il riepilogo sopra il modulo.',
  deferred: "Alcune verifiche vengono decise dal server all'invio di questa registrazione.",
  optionsSettled: "Alcune verifiche vengono decise dal server all'invio di questa registrazione.",
  noReport: 'Per questa registrazione non è ancora stato siglato alcun rapporto.',
  dateHint: 'Giorno mese anno',
  back: 'Indietro',
  next: 'Avanti',
  stepProgress: (position, total, title) =>
    `Passo ${String(position)} di ${String(total)}: ${title}`,
  stepOf: (position, total) => `Passo ${String(position)} di ${String(total)}`,
  files: (count) => filesCount('it', count),
  signedAt: (formatted) => `Firmato · ${formatted}`,
  loadingRecord: 'Caricamento della registrazione…',
  loadFailedTitle: 'Impossibile aprire il modulo',
  loadFailedHint: 'Controlla la connessione e riprova ad aprirlo.',
  openBundledOffline: 'Apri la registrazione inclusa senza connessione',
  recordMismatchTitle: 'Le risposte salvate non corrispondono a questo modulo',
  recordMismatchHint: 'Apri la versione più recente e compila ciò che richiede.',
  principalsFailed: 'Non è stato possibile leggere l’elenco dei profili.',
  recordsFailed: 'Non è stato possibile leggere l’elenco dei record.',
  recordDetailMissing: 'Quel record non è disponibile per questo profilo.',
  recordDetailRefused: 'Il server ha rifiutato di condividere quel record.',
  recordDetailUnavailable:
    'Non è stato possibile leggere quel record mentre il server non era disponibile. Controlla la connessione e riprova.',
  recordDetailMalformed:
    'Il server ha risposto con un record che questa pagina non è riuscita a leggere.',
  accessRefused: 'Il server ha rifiutato di condividere la risposta di accesso per questo profilo.',
  accessUnavailable:
    'Non è stato possibile leggere la risposta di accesso mentre il server non era disponibile. Controlla la connessione e riprova.',
  accessMalformed:
    'Il server ha risposto con una decisione di accesso che questa pagina non è riuscita a leggere.',
  retry: 'Riprova',
  retrying: 'Nuovo tentativo…',
  submitRefused:
    'Il server ha rifiutato l’invio, quindi non è stato inviato nulla. Controlla le risposte e invia di nuovo.',
  submitFailedFallback: 'Impossibile inviare il modulo.',
  signatureUnreachable:
    'Impossibile raggiungere il servizio di firma. Controlla la connessione e riprova.',
  signatureUnavailable:
    'Il servizio di firma è temporaneamente non disponibile. Riprova tra un momento.',
  signatureNotAllowed: 'Non hai il permesso di firmare questa registrazione.',
  signatureRefused:
    'Il servizio di firma non ha potuto accettare questa firma. Controlla le risposte e riprova.',
  signatureMissing: 'Il servizio di firma ha risposto senza una firma. Riprova.',
  signatureMissingReference: 'L’host ha salvato la firma senza un riferimento.',
  signatureStaleRecord: 'Le risposte sono cambiate mentre veniva acquisita la firma. Riprova.',
  signatureUndeclaredField: 'Questa pagina non dichiara il campo a cui appartiene la firma.',
  signatureWriteRefused: 'Il modulo non ha accettato questa firma.',
  signatureInvalidPayload: 'L’host ha restituito un valore che non è una firma.',
  signatureWhileSubmitting: 'Il record è in corso di invio. Attendi che termini prima di firmare.',
  signatureSubmissionStarted:
    'Il record è stato inviato durante l’acquisizione della firma. Non è stata aggiunta nessuna firma.',
  staleTitle: 'Questo modulo non può essere aperto senza connessione',
  staleArtifactHash: (expected, actual) =>
    `L’artefatto non corrisponde a quello fissato in questa build (atteso ${expected}, trovato ${actual}).`,
  staleNoRecordDate: (tables) =>
    `L’artefatto fissa ${tables} e questo dispositivo non ha una data di registrazione per verificarle.`,
  staleTableDigestMissing: (tables) =>
    `L’artefatto fissa ${tables} senza impronta, quindi questo dispositivo non può verificare la tabella che conserva.`,
  staleTableDigestMismatch: (tableId, version, expected, actual) =>
    `${tableId} v${String(version)} (atteso ${expected}, trovato ${actual})`,
  staleTableMissing: (missing) => `Su questo dispositivo manca ${missing}.`,
  staleTableStale: (stale) => `${stale} non copre la data di questa registrazione.`,
  receiptRetiredAcceptedTitle: 'Questo record è già stato accettato',
  receiptRetiredAccepted:
    'Il server ha accettato questo invio e la sua ricevuta è stata ritirata con esso. Iniziare un altro record avvia un nuovo invio.',
  receiptRetiredUnavailableTitle: 'Questa ricevuta non è più disponibile',
  receiptRetiredUnavailable:
    'Questo dispositivo non conserva più la ricevuta che questa pagina nomina; potrebbe essere scaduta o essere stata cancellata. Iniziare un altro record avvia un nuovo invio.',
  versionTitle: 'Versioni dell’artefatto',
  versionRecordedNote: (version) =>
    `Questa bozza è stata registrata con la versione ${String(version)}.`,
  versionAdoptLabel: (version) => `Adotta la bozza in corso nella versione ${String(version)}`,
  versionLoadButton: (version) => `Carica versione ${String(version)}`,
  versionNotRetained: (version) =>
    `Questo dispositivo non conserva più la versione ${String(version)}, quindi la registrazione non può essere mostrata in quella versione. Apri la versione più recente per continuare.`,
  versionAdoptedNote: (recorded, adopted) =>
    `Versione registrata ${String(recorded)}; la versione ${String(adopted)} è adottata per questa bozza in corso.`,
  versionPinnedNote: (recorded) =>
    `Versione registrata ${String(recorded)}; non è applicata alcuna versione più recente.`,
  versionUpcastRefused: (version) =>
    `Le risposte salvate non corrispondono alla versione ${String(version)}. Apri la versione più recente e compila ciò che richiede.`,
  versionPreviewHeading: (version) => `Registrazione versione ${String(version)}`,
  statusConnecting: 'Connessione in corso…',
  statusOffline: 'Senza connessione',
  statusAllSent: 'Tutto inviato',
  statusSendingUnavailable: 'Invio non disponibile',
  statusOnlineOnly: 'Solo online',
  statusOfflineCopyUnavailable: 'Solo online · copia senza connessione non disponibile',
  statusWaitingToSend: (count) => `${String(count)} in attesa di invio`,
  statusFailedToSend: (count) => `${String(count)} invii non riusciti`,
  statusSendingOf: (index, total) => `Invio ${String(index)} di ${String(total)}`,
  statusUnreadable: (count) => unreadableCount('it', count),
  statusRemoveFromDevice: 'Rimuovi da questo dispositivo',
  statusRemoveFailedAndUnreadableLabel:
    'Rimuovi da questo dispositivo gli invii non riusciti e illeggibili',
  statusRemoveFailedLabel: 'Rimuovi da questo dispositivo gli invii non riusciti',
  queueNotSent: 'L’invio non è stato effettuato.',
  queueSendingNow: 'Invio in corso.',
  queueSendingToServer: 'Invio al server in corso…',
  queueWaitingForConnection: 'L’invio è in attesa della connessione.',
  queueWillRetryOnline: 'La connessione è stata interrotta. L’invio sarà ritentato.',
  queueWillRetryOffline: 'L’invio sarà ritentato quando torna la connessione.',
  queueWillSendOffline: 'L’invio avverrà quando torna la connessione.',
  queueSentToServer: 'Inviato al server.',
  queueStorageRefused: 'Questo browser ha rifiutato di conservare l’invio.',
  queueUnreadableReceipt:
    'Inviato, ma la ricevuta del server non può essere letta su questo dispositivo.',
  queueRefused: 'Il server ha rifiutato questo invio. Una delle risposte non è stata accettata.',
  queueNoSealedReport: 'Il server ha risposto senza un rapporto siglato.',
  queueNoSignature:
    'Il servizio di firma ha risposto senza una firma. L’invio non è stato effettuato.',
  verdictAcceptedWord: 'Accettato',
  verdictRefusedWord: 'Rifiutato',
  verdictUndeterminedWord: 'Indeterminato',
  verdictReadyWord: 'Rapporto pronto',
  verdictAcceptedSentence: 'Il server ha accettato questo invio.',
  verdictRefusedSentence: 'Il server ha rifiutato questo invio.',
  verdictUndeterminedSentence: 'Il server non ha potuto decidere questo invio.',
  verdictReadySentence: 'Il server ha restituito un rapporto per questo invio.',
};

// Native review, from the pending translation draft: `seal` is `заверить` (attest), and
// `verifyMatch` depends on that metaphor; `blockingTail` starts with punctuation and its join
// site is not visible here. No variant is
// invented here.
const RU: HostChrome = {
  readinessLabel: 'Готовность',
  ready: 'Можно отправлять',
  blocked: 'Заблокировано: запись пока нельзя отправить.',
  undetermined: 'Не определено: исход одной проверки неизвестен.',
  submit: 'Отправить',
  submitted: 'Отправлено',
  saveDraft: 'Сохранить черновик',
  readyShort: 'Готово',
  blockedShort: 'Заблокировано',
  undeterminedShort: 'Не определено',
  checking: 'Проверяем…',
  issues: (count) => russianIssues(count),
  issuesLabel: 'Проблемы',
  stepBlocked: (count) =>
    countForm('ru', count, {
      one: 'На этой странице 1 проблема. Исправьте её, чтобы продолжить.',
      few: `На этой странице ${String(count)} проблемы. Исправьте их, чтобы продолжить.`,
      many: `На этой странице ${String(count)} проблем. Исправьте их, чтобы продолжить.`,
      other: `На этой странице ${String(count)} проблем. Исправьте их, чтобы продолжить.`,
    }),
  submitBlocked: (count) =>
    countForm('ru', count, {
      one: 'В этой записи 1 проблема. Исправьте её, чтобы отправить.',
      few: `В этой записи ${String(count)} проблемы. Исправьте их, чтобы отправить.`,
      many: `В этой записи ${String(count)} проблем. Исправьте их, чтобы отправить.`,
      other: `В этой записи ${String(count)} проблем. Исправьте их, чтобы отправить.`,
    }),
  submitApplyingSignature: 'Подпись ещё сохраняется. Дождитесь завершения, прежде чем отправлять.',
  tabs: {
    form: 'Форма',
    capabilities: 'Возможности',
    schema: 'Схема',
    rules: 'Правила',
    validation: 'Проверка',
    report: 'Отчёт',
    access: 'Доступ',
    builder: 'Конструктор',
    records: 'Записи',
  },
  items: (count) => russianItems(count),
  onThisPage: 'На этой странице',
  recordSummary: 'Запись',
  widthLabel: 'Ширина формы',
  widthNarrow: 'Узкая',
  widthMeasure: 'Колонка',
  widthFill: 'Во всю ширину',
  widthColumns: (count) =>
    countForm('ru', count, {
      one: 'в авторском разделе 1 колонка',
      few: `в авторском разделе ${String(count)} колонки`,
      many: `в авторском разделе ${String(count)} колонок`,
      other: `в авторском разделе ${String(count)} колонок`,
    }),
  widthSingleColumn: 'В этой форме нет раздела с двумя колонками',
  attachedPhotos: 'Прикреплённые фото',
  canonicalReport: 'Канонический отчёт',
  moreViews: 'Другие представления',
  formPages: 'Страницы формы',
  formProgress: 'Ход заполнения',
  backToForms: 'К списку форм',
  stepStateCurrent: 'текущая страница',
  stepStateComplete: 'завершена',
  stepStateUnvisited: 'ещё не открыта',
  pending: (count) => russianPending(count),
  allFixtures: 'Все примеры',
  settings: 'Настройки',
  fixture: 'Пример',
  principal: 'Субъект',
  language: 'Язык',
  simulateOffline: 'Имитировать отсутствие сети',
  resetRecord: 'Сбросить запись',
  offlineNote:
    'Без сети: запись берётся из встроенного образца, отчёты считаются на этом устройстве. API не используется.',
  draftLocal: 'Черновики хранятся только в этом браузере на этом устройстве.',
  draftRestored: (version) =>
    `Черновик, сохранённый на этом устройстве, открыт заново: версия ${String(version)}.`,
  draftSaved: (version) => `Черновик сохранён на этом устройстве: версия ${String(version)}.`,
  draftFailed: 'Браузер отказался сохранять этот черновик.',
  receiptTitle: 'Отправлено',
  receiptSent: 'Ваша форма отправлена',
  receiptSavedLocal: 'Сохранено на этом устройстве',
  receiptRecordId: 'Идентификатор записи',
  receiptRecordedAt: 'Когда записано',
  receiptProof: 'Показать запись целиком',
  receiptAccepted: 'Ваши ответы сохранены.',
  receiptDeferred: 'Сохранено на этом устройстве. Отправим, когда появится связь.',
  receiptLocalOnly:
    'Сохранено на этом устройстве. Этот браузер не поддерживает очередь автоматической отправки, поэтому данные не отправятся автоматически.',
  receiptSimulatedOffline: 'Проверено на этом устройстве. На сервер ничего не отправлялось.',
  receiptNotAccepted: 'Проверки не прошли, поэтому ничего не отправлено.',
  receiptServer: 'Сервер заверил эту запись.',
  receiptSettled: 'Сервер учёл значения и проверки, которые хранит, до сохранения этой записи.',
  receiptOffline:
    'Расчёт без сети: запись вычислена и заверена на этом устройстве. Подтверждение от сервера отсутствует.',
  receiptHash: 'Хеш отчёта',
  startAnother: 'Начать ещё один',
  verify: 'Проверить',
  verifyMatch: 'Хеш совпадает: это тот текст, который был заверен.',
  verifyMismatch: 'Хеш не совпадает: текст изменился после заверения.',
  download: 'Скачать JSON',
  print: 'Печать',
  tryIt: 'Попробовать',
  coverageBlocked:
    'Эту запись нельзя отправить: подпись охватывает значение, которого в записи нет.',
  blockingLead: (count) => russianBlockingLead(count),
  blockingTail: ', см. сводку над формой.',
  deferred: 'Некоторые проверки выполняет сервер при отправке этой записи.',
  optionsSettled: 'Некоторые проверки выполняет сервер при отправке этой записи.',
  noReport: 'Для этой записи ещё нет заверенного отчёта.',
  dateHint: 'День месяц год',
  back: 'Назад',
  next: 'Далее',
  stepProgress: (position, total, title) => `Шаг ${String(position)} из ${String(total)}: ${title}`,
  stepOf: (position, total) => `Шаг ${String(position)} из ${String(total)}`,
  files: (count) => filesCount('ru', count),
  signedAt: (formatted) => `Подписано · ${formatted}`,
  loadingRecord: 'Загружаем запись…',
  loadFailedTitle: 'Не удалось открыть форму',
  loadFailedHint: 'Проверьте подключение и откройте её снова.',
  openBundledOffline: 'Открыть встроенную запись без сети',
  recordMismatchTitle: 'Сохранённые ответы не подходят к этой форме',
  recordMismatchHint: 'Откройте последнюю версию и заполните нужные поля.',
  principalsFailed: 'Не удалось прочитать список субъектов.',
  recordsFailed: 'Не удалось прочитать список записей.',
  recordDetailMissing: 'Эта запись недоступна для этого субъекта.',
  recordDetailRefused: 'Сервер отказался предоставить эту запись.',
  recordDetailUnavailable:
    'Не удалось прочитать эту запись, пока сервер был недоступен. Проверьте соединение и повторите попытку.',
  recordDetailMalformed: 'Сервер ответил записью, которую эта страница не смогла прочитать.',
  accessRefused: 'Сервер отказался предоставить ответ доступа для этого субъекта.',
  accessUnavailable:
    'Не удалось прочитать ответ доступа, пока сервер был недоступен. Проверьте соединение и повторите попытку.',
  accessMalformed: 'Сервер ответил решением о доступе, которое эта страница не смогла прочитать.',
  retry: 'Повторить',
  retrying: 'Повторная попытка…',
  submitRefused:
    'Сервер отклонил отправку, поэтому ничего не отправлено. Проверьте ответы и отправьте снова.',
  submitFailedFallback: 'Не удалось отправить форму.',
  signatureUnreachable:
    'Не удалось связаться со службой подписи. Проверьте подключение и попробуйте снова.',
  signatureUnavailable: 'Служба подписи временно недоступна. Попробуйте снова чуть позже.',
  signatureNotAllowed: 'У вас нет прав для подписания этой записи.',
  signatureRefused:
    'Служба подписи не смогла принять эту подпись. Проверьте ответы и попробуйте снова.',
  signatureMissing: 'Служба подписи ответила без подписи. Попробуйте снова.',
  signatureMissingReference: 'Хост сохранил подпись без ссылки.',
  signatureStaleRecord: 'Ответы изменились во время создания подписи. Попробуйте снова.',
  signatureUndeclaredField: 'На этой странице не объявлено поле, к которому относится подпись.',
  signatureWriteRefused: 'Форма не приняла эту подпись.',
  signatureInvalidPayload: 'Хост вернул значение, которое не является подписью.',
  signatureWhileSubmitting: 'Запись отправляется. Подождите завершения, прежде чем подписывать.',
  signatureSubmissionStarted:
    'Запись была отправлена во время создания подписи, поэтому подпись не добавлена.',
  staleTitle: 'Эту форму нельзя открыть без сети',
  staleArtifactHash: (expected, actual) =>
    `Артефакт не совпадает с закреплённым в этой сборке (ожидалось ${expected}, получено ${actual}).`,
  staleNoRecordDate: (tables) =>
    `Артефакт закрепляет ${tables}, а у устройства нет даты записи для их проверки.`,
  staleTableDigestMissing: (tables) =>
    `Артефакт закрепляет ${tables} без контрольной суммы, поэтому устройство не может проверить хранимую таблицу.`,
  staleTableDigestMismatch: (tableId, version, expected, actual) =>
    `${tableId} v${String(version)} (ожидалось ${expected}, получено ${actual})`,
  staleTableMissing: (missing) => `На этом устройстве отсутствует ${missing}.`,
  staleTableStale: (stale) => `${stale} не покрывает дату этой записи.`,
  receiptRetiredAcceptedTitle: 'Эта запись уже принята',
  receiptRetiredAccepted:
    'Сервер принял эту отправку, и её квитанция отозвана вместе с ней. Начать новую запись значит начать новую отправку.',
  receiptRetiredUnavailableTitle: 'Эта квитанция больше недоступна',
  receiptRetiredUnavailable:
    'Это устройство больше не хранит квитанцию, которую называет эта страница; возможно, её срок истёк или она была удалена. Начать новую запись значит начать новую отправку.',
  versionTitle: 'Версии артефакта',
  versionRecordedNote: (version) => `Этот черновик записан в версии ${String(version)}.`,
  versionAdoptLabel: (version) => `Перенести текущий черновик на версию ${String(version)}`,
  versionLoadButton: (version) => `Загрузить версию ${String(version)}`,
  versionNotRetained: (version) =>
    `На этом устройстве больше нет версии ${String(version)}, поэтому запись нельзя показать в этой версии. Откройте последнюю версию, чтобы продолжить.`,
  versionAdoptedNote: (recorded, adopted) =>
    `Записана версия ${String(recorded)}; для текущего черновика применена версия ${String(adopted)}.`,
  versionPinnedNote: (recorded) =>
    `Записана версия ${String(recorded)}; более новая версия не применяется.`,
  versionUpcastRefused: (version) =>
    `Сохранённые ответы не подходят к версии ${String(version)}. Откройте последнюю версию и заполните нужные поля.`,
  versionPreviewHeading: (version) => `Запись версии ${String(version)}`,
  statusConnecting: 'Подключение…',
  statusOffline: 'Без сети',
  statusAllSent: 'Всё отправлено',
  statusSendingUnavailable: 'Отправка недоступна',
  statusOnlineOnly: 'Только в сети',
  statusOfflineCopyUnavailable: 'Только в сети · офлайн-копия недоступна',
  statusWaitingToSend: (count) => `ожидает отправки: ${String(count)}`,
  statusFailedToSend: (count) => `не отправлено: ${String(count)}`,
  statusSendingOf: (index, total) => `Отправка ${String(index)} из ${String(total)}`,
  statusUnreadable: (count) => unreadableCount('ru', count),
  statusRemoveFromDevice: 'Удалить с этого устройства',
  statusRemoveFailedAndUnreadableLabel:
    'Удалить с этого устройства неотправленные и нечитаемые записи',
  statusRemoveFailedLabel: 'Удалить с этого устройства неотправленные записи',
  queueNotSent: 'Запись не отправлена.',
  queueSendingNow: 'Отправляем сейчас.',
  queueSendingToServer: 'Отправляем запись на сервер…',
  queueWaitingForConnection: 'Запись ждёт подключения к сети.',
  queueWillRetryOnline: 'Соединение прервалось. Отправка повторится автоматически.',
  queueWillRetryOffline: 'Отправка повторится, когда появится связь.',
  queueWillSendOffline: 'Запись отправится, когда появится связь.',
  queueSentToServer: 'Отправлено на сервер.',
  queueStorageRefused: 'Этот браузер отказался сохранить отправку.',
  queueUnreadableReceipt: 'Отправлено, но ответ сервера не удалось прочитать на этом устройстве.',
  queueRefused: 'Сервер отклонил эту отправку. Один из ответов не был принят.',
  queueNoSealedReport: 'Сервер ответил без заверенного отчёта.',
  queueNoSignature: 'Служба подписи ответила без подписи. Запись не отправлена.',
  verdictAcceptedWord: 'Принято',
  verdictRefusedWord: 'Отклонено',
  verdictUndeterminedWord: 'Не определено',
  verdictReadyWord: 'Отчёт готов',
  verdictAcceptedSentence: 'Сервер принял эту отправку.',
  verdictRefusedSentence: 'Сервер отклонил эту отправку.',
  verdictUndeterminedSentence: 'Сервер не смог вынести решение по этой отправке.',
  verdictReadySentence: 'Сервер вернул отчёт по этой отправке.',
};

// Native review, from the pending translation draft: Chinese punctuation and spacing are the
// house style this draft assumes; `blockingTail` starts with punctuation and its join site is
// not visible here. No variant is
// invented here.
const ZH: HostChrome = {
  readinessLabel: '就绪状态',
  ready: '可以提交',
  blocked: '受阻：此记录暂不能提交。',
  undetermined: '未确定：有校验项无法判定。',
  submit: '提交',
  submitted: '已提交',
  saveDraft: '保存草稿',
  readyShort: '就绪',
  blockedShort: '受阻',
  undeterminedShort: '未确定',
  checking: '正在校验……',
  issues: (count) => chineseIssues(count),
  issuesLabel: '问题',
  stepBlocked: (count) => `本页有 ${String(count)} 个问题，修正后即可继续。`,
  submitBlocked: (count) => `此记录中有 ${String(count)} 个问题，修正后即可提交。`,
  submitApplyingSignature: '签名仍在保存中。请等待完成后再提交。',
  tabs: {
    form: '表单',
    capabilities: '功能',
    schema: '架构',
    validation: '校验',
    rules: '规则',
    report: '报告',
    access: '访问',
    builder: '构建器',
    records: '记录',
  },
  items: (count) => chineseItems(count),
  onThisPage: '本页内容',
  recordSummary: '记录',
  widthLabel: '表单宽度',
  widthNarrow: '窄',
  widthMeasure: '单栏',
  widthFill: '满宽',
  widthColumns: (count) => `作者定义的区块中有 ${String(count)} 栏`,
  widthSingleColumn: '此表单中没有双栏区块',
  attachedPhotos: '已附照片',
  canonicalReport: '规范报告',
  moreViews: '更多视图',
  formPages: '表单页面',
  formProgress: '表单进度',
  backToForms: '返回表单列表',
  stepStateCurrent: '当前页',
  stepStateComplete: '已完成',
  stepStateUnvisited: '未访问',
  pending: (count) => chinesePending(count),
  allFixtures: '所有示例',
  settings: '设置',
  fixture: '示例',
  principal: '主体',
  language: '语言',
  simulateOffline: '模拟离线',
  resetRecord: '重置记录',
  offlineNote: '离线：记录使用内置初始数据，报告在本机计算，不调用 API。',
  draftLocal: '草稿仅保存在此设备的此浏览器中。',
  draftRestored: (version) => `已重新打开此设备保存的草稿，版本为 ${String(version)}。`,
  draftSaved: (version) => `草稿已保存到此设备，版本为 ${String(version)}。`,
  draftFailed: '浏览器拒绝保存此草稿。',
  receiptTitle: '已提交',
  receiptSent: '表单已发出',
  receiptSavedLocal: '已保存到此设备',
  receiptRecordId: '记录标识',
  receiptRecordedAt: '记录时间',
  receiptProof: '显示完整记录',
  receiptAccepted: '你的回答已记录。',
  receiptDeferred: '已保存到此设备，网络恢复后发送。',
  receiptLocalOnly: '已保存到此设备。此浏览器无法为自动发送排队，因此不会自动发送任何内容。',
  receiptSimulatedOffline: '已在本机计算，未向服务器发送任何内容。',
  receiptNotAccepted: '校验未通过，因此没有发送任何内容。',
  receiptServer: '服务器已封存此记录。',
  receiptOffline: '离线计算：由本机计算并封存，未经服务器确认。',
  receiptSettled: '服务器在保存此记录前已判定其持有的值和校验。',
  receiptHash: '报告哈希',
  startAnother: '再新建一个',
  verify: '验证',
  verifyMatch: '哈希一致：此内容就是被封存的内容。',
  verifyMismatch: '哈希不一致：封存后内容已改动。',
  download: '下载 JSON',
  print: '打印',
  tryIt: '试一试',
  coverageBlocked: '此记录无法提交：签名覆盖的值不在此记录中。',
  blockingLead: (count) => chineseBlockingLead(count),
  blockingTail: '，请查看表单上方的摘要。',
  deferred: '部分校验会在提交此记录时由服务器判定。',
  optionsSettled: '部分校验会在提交此记录时由服务器判定。',
  noReport: '此记录尚无已封存的报告。',
  dateHint: '日 月 年',
  back: '上一步',
  next: '下一步',
  stepProgress: (position, total, title) =>
    `第 ${String(position)} 步，共 ${String(total)} 步：${title}`,
  stepOf: (position, total) => `第 ${String(position)} 步，共 ${String(total)} 步`,
  files: (count) => filesCount('zh', count),
  signedAt: (formatted) => `已签名 · ${formatted}`,
  loadingRecord: '正在加载记录…',
  loadFailedTitle: '无法打开此表单',
  loadFailedHint: '请检查网络连接后重新打开。',
  openBundledOffline: '离线打开内置记录',
  recordMismatchTitle: '已保存的回答与此表单不匹配',
  recordMismatchHint: '请打开最新版本并按要求填写。',
  principalsFailed: '无法读取主体列表。',
  recordsFailed: '无法读取记录列表。',
  recordDetailMissing: '该主体无法使用这条记录。',
  recordDetailRefused: '服务器拒绝共享这条记录。',
  recordDetailUnavailable: '服务器不可用，无法读取这条记录。请检查连接后重试。',
  recordDetailMalformed: '服务器返回的记录无法被此页面读取。',
  accessRefused: '服务器拒绝共享该主体的访问答案。',
  accessUnavailable: '服务器不可用，无法读取访问答案。请检查连接后重试。',
  accessMalformed: '服务器返回的访问决定无法被此页面读取。',
  retry: '重试',
  retrying: '正在重试…',
  submitRefused: '服务器拒绝了此次提交，因此未发送任何内容。请检查回答后重试。',
  submitFailedFallback: '无法提交此表单。',
  signatureUnreachable: '无法连接到签名服务。请检查网络连接后重试。',
  signatureUnavailable: '签名服务暂时不可用，请稍后再试。',
  signatureNotAllowed: '你没有权限签署此记录。',
  signatureRefused: '签名服务未能接受此签名。请检查回答后重试。',
  signatureMissing: '签名服务未返回签名，请重试。',
  signatureMissingReference: '宿主保存了签名，但未提供引用。',
  signatureStaleRecord: '采集签名期间回答已更改，请重试。',
  signatureUndeclaredField: '此页面未声明该签名所属的字段。',
  signatureWriteRefused: '表单未接受此签名。',
  signatureInvalidPayload: '宿主返回的内容不是有效的签名。',
  signatureWhileSubmitting: '记录正在提交中。请等待完成后再签名。',
  signatureSubmissionStarted: '签名采集期间记录已提交，因此未添加签名。',
  staleTitle: '无法离线打开此表单',
  staleArtifactHash: (expected, actual) =>
    `该产物与当前构建固定的版本不一致（预期 ${expected}，实际 ${actual}）。`,
  staleNoRecordDate: (tables) => `该产物固定了 ${tables}，但此设备没有可用于校验的记录日期。`,
  staleTableDigestMissing: (tables) =>
    `该产物固定了 ${tables} 但缺少校验摘要，因此此设备无法验证所持数据表。`,
  staleTableDigestMismatch: (tableId, version, expected, actual) =>
    `${tableId} v${String(version)}（预期 ${expected}，实际 ${actual}）`,
  staleTableMissing: (missing) => `此设备缺少 ${missing}。`,
  staleTableStale: (stale) => `${stale} 未覆盖此记录的日期。`,
  receiptRetiredAcceptedTitle: '此记录已被接受',
  receiptRetiredAccepted: '服务器已接受此次提交，其回执也一并撤销。开始另一条记录即开始新的提交。',
  receiptRetiredUnavailableTitle: '此回执已不可用',
  receiptRetiredUnavailable:
    '此设备不再保存本页所指的回执，它可能已过期或被清除。开始另一条记录即开始新的提交。',
  versionTitle: '产物版本',
  versionRecordedNote: (version) => `此草稿是在版本 ${String(version)} 下保存的。`,
  versionAdoptLabel: (version) => `将当前草稿升级到版本 ${String(version)}`,
  versionLoadButton: (version) => `加载版本 ${String(version)}`,
  versionNotRetained: (version) =>
    `此设备不再保留版本 ${String(version)}，因此无法按该版本显示记录。请打开最新版本以继续。`,
  versionAdoptedNote: (recorded, adopted) =>
    `原记录版本 ${String(recorded)}；当前草稿已采用版本 ${String(adopted)}。`,
  versionPinnedNote: (recorded) => `原记录版本 ${String(recorded)}；未应用更新版本。`,
  versionUpcastRefused: (version) =>
    `已保存的回答不适用于版本 ${String(version)}。请打开最新版本并按要求填写。`,
  versionPreviewHeading: (version) => `版本 ${String(version)} 记录`,
  statusConnecting: '正在连接…',
  statusOffline: '离线',
  statusAllSent: '已全部发送',
  statusSendingUnavailable: '无法发送',
  statusOnlineOnly: '仅限在线',
  statusOfflineCopyUnavailable: '仅限在线 · 离线副本不可用',
  statusWaitingToSend: (count) => `${String(count)} 项等待发送`,
  statusFailedToSend: (count) => `${String(count)} 项发送失败`,
  statusSendingOf: (index, total) => `正在发送第 ${String(index)} / ${String(total)} 项`,
  statusUnreadable: (count) => unreadableCount('zh', count),
  statusRemoveFromDevice: '从此设备移除',
  statusRemoveFailedAndUnreadableLabel: '从此设备移除失败及无法读取的提交',
  statusRemoveFailedLabel: '从此设备移除失败的提交',
  queueNotSent: '此提交尚未发送。',
  queueSendingNow: '正在发送此提交。',
  queueSendingToServer: '正在将提交发送到服务器…',
  queueWaitingForConnection: '此提交正在等待网络连接。',
  queueWillRetryOnline: '连接已中断，系统将自动重试发送。',
  queueWillRetryOffline: '网络恢复后将重试发送。',
  queueWillSendOffline: '网络恢复后将发送此提交。',
  queueSentToServer: '已发送到服务器。',
  queueStorageRefused: '浏览器拒绝保存此提交。',
  queueUnreadableReceipt: '已发送，但此设备无法读取服务器的回执。',
  queueRefused: '服务器拒绝了此提交。有一个回答未被接受。',
  queueNoSealedReport: '服务器回复时未附上封存的报告。',
  queueNoSignature: '签名服务未返回签名。此提交尚未发送。',
  verdictAcceptedWord: '已接受',
  verdictRefusedWord: '已拒绝',
  verdictUndeterminedWord: '未判定',
  verdictReadyWord: '报告已就绪',
  verdictAcceptedSentence: '服务器已接受此提交。',
  verdictRefusedSentence: '服务器已拒绝此提交。',
  verdictUndeterminedSentence: '服务器未能判定此提交。',
  verdictReadySentence: '服务器已返回此提交的报告。',
};

const CHROME: Readonly<Record<Locale, HostChrome>> = {
  en: EN,
  es: ES,
  pt: PT,
  fr: FR,
  ar: AR,
  de: DE,
  it: IT,
  ru: RU,
  zh: ZH,
};

/**
 * The chrome for a host tag.
 *
 * `resolveLocale` is the shipped resolver: it trims, lowercases and splits on `-` or `_`, so
 * `pt_BR`, `PT` and ` pt_BR ` all read Portuguese. `formCopy` reads the same resolver, which
 * keeps the chrome and a value from disagreeing about the language a tag names.
 */
export function chromeFor(locale: string | undefined): HostChrome {
  return CHROME[resolveLocale(locale).language];
}

/**
 * Why a submission painted no receipt.
 *
 * A server refusal is a fact the reader can act on; a `failed` submission is a transport, wire or
 * runtime fault whose own text is an English diagnostic rather than a sentence. Keeping them as
 * two arms lets the sentence be chosen when it is painted, so switching language re-reads the
 * same fact instead of leaving the previous language on screen.
 */
export type SubmitFailure =
  { readonly kind: 'refused' } | { readonly kind: 'failed'; readonly detail?: string };

/**
 * The sentence a submission failure states, and the diagnostic that travels beside it.
 *
 * The painted text is always the locale's own sentence. The diagnostic is not painted, for the
 * same reason the failed reload and the record mismatch do not paint theirs: it is a wire or
 * runtime string in English, and `data-failure-detail` is where a developer reads it.
 */
export function submitFailureCopy(
  failure: SubmitFailure,
  chrome: HostChrome,
): { readonly text: string; readonly detail: string | undefined } {
  return failure.kind === 'refused'
    ? { text: chrome.submitRefused, detail: undefined }
    : { text: chrome.submitFailedFallback, detail: failure.detail };
}

function fieldWalk(fields: readonly CompiledField[], visit: (field: CompiledField) => void): void {
  for (const field of fields) {
    visit(field);
    if (field.fields !== undefined) fieldWalk(field.fields, visit);
  }
}

function messageSource(entry: CompiledMessageEntry | undefined): string | undefined {
  if (entry === undefined) return undefined;
  return typeof entry === 'string' ? entry : entry.source;
}

function optionLabels(
  artifact: CompiledSchema,
  locale: string | undefined,
): ReadonlyMap<string, string> {
  const labels = new Map<string, string>();
  // The catalogue key the request selects, exactly as a message render selects it: `fr-CA`
  // against an `fr` entry reads the `fr` text instead of falling back to the default, and an
  // undecipherable request falls back the way the display path always has.
  const resolution = resolveSchemaLocale(artifact, locale);
  const selected = resolution.ok ? resolution.locale : undefined;
  fieldWalk(artifact.fields, (field) => {
    for (const option of field.options ?? []) {
      const entry = artifact.messages?.[option.labelKey];
      const source =
        (selected === undefined ? undefined : messageSource(entry?.[selected])) ??
        messageSource(entry?.[artifact.defaultLocale ?? '']) ??
        messageSource(entry?.['en']);
      if (source !== undefined) labels.set(String(option.code), source);
    }
  });
  return labels;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A timeslot as the service reads it: “1. September 2026, 9:00 AM–11:00 AM”.
 *
 * The shipped display reads a value, or a record shaped as money, address or coordinate. A
 * timeslot is a host value whose date and window no shipped port owns, so this overlay answers
 * it from the host's own service clock (`service-zone.ts`): the wire's instants are UTC, and
 * their digits are not the service's wall time. The day comes from the value's `localDate`, which
 * the model defines as the service date the window belongs to, and each clock reading is the
 * instant moved onto that clock. The date table, the clock words and the punctuation between
 * them are the shipped ones, so a reader gets the same bytes from a slot card, a summary cell
 * and an instant readout, and no locale-specific formatter is consulted.
 */
export function formatTimeslotValue(
  value: unknown,
  locale: string | undefined,
): string | undefined {
  if (!isRecord(value)) return undefined;
  const localDate = value['localDate'];
  if (!isServiceDay(localDate)) return undefined;
  const slot = slotOf(value);
  if (slot === undefined) return undefined;
  const from = serviceClockMinutes(slot.value.start);
  const to = serviceClockMinutes(slot.value.end);
  if (from === undefined || to === undefined) return undefined;
  const language = resolveLocale(locale).language;
  const range = rangeLabel({ ...slot, startMinutes: from, endMinutes: to }, locale);
  return `${formatCivilDate(localDate, language)}${dateTimeGlue(language)}${range}`;
}

/**
 * The shipped display with the host's overlays.
 *
 * The shipped `display` owns every value it can read: money, booleans, row lists, addresses and
 * coordinates. The overlay answers only what that port cannot: an option label, which is an
 * artifact message key rather than a value; a bare number the declaration offered as an option
 * code; and a timeslot, whose date and window are host shapes. A civil date is not overlaid,
 * because the shipped table decides how a locale writes it and the demo must paint the same bytes
 * a reader gets from `formCopy`.
 */
function displayFor(locale: string | undefined, artifact: CompiledSchema): ValueDisplay {
  const shipped = formCopy(resolveLocale(locale).language).display;
  const options = optionLabels(artifact, locale);
  const overlay: ValueDisplay = (value) => {
    if (typeof value === 'string') return options.get(value);
    if (typeof value === 'number') return options.get(String(value)) ?? String(value);
    return formatTimeslotValue(value, locale);
  };
  return (value) => shipped(value) ?? overlay(value);
}

/**
 * Formats an ISO-8601 instant deterministically in the reader's locale without `Intl`, always
 * carrying an explicit `UTC` marker so non-UTC readers never misread the clock.
 *
 * Delegates to the shipped `formatInstant` helper so Node, browsers and Hermes produce the same
 * bytes. Falls back to the raw string when the input is not a valid timestamp.
 */
export function formatInstantValue(iso: string, locale: string | undefined): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const canonical = date.toISOString();
  if (!isInstantString(canonical)) return iso;
  return formatInstant(canonical, resolveLocale(locale).language);
}

/** The shared copy with the host's value formatting and option labels. */
export function hostCopyWithDisplay(
  locale: string | undefined,
  artifact: CompiledSchema,
): HostCopy {
  const base = formCopy(resolveLocale(locale).language);
  return { ...base, display: displayFor(locale, artifact) };
}

/**
 * The localized title of an admitted artifact, without a form session.
 *
 * The artifact's own title is shown only when the requested locale resolves to one of its
 * declared non-default locales. A default, undeclared, invalid or single-locale request, or a
 * missing catalogue entry, keeps the host's showcase title instead of throwing during render.
 */
export function artifactHeading(
  artifact: CompiledSchema,
  locale: string | undefined,
  fallback: string,
): string {
  const key = artifact.titleKey;
  if (key === undefined) return fallback;
  const resolution = resolveSchemaLocale(artifact, locale);
  if (!resolution.ok) return fallback;
  if (
    resolution.match === 'default' ||
    resolution.match === 'single' ||
    resolution.locale === artifact.defaultLocale
  ) {
    return fallback;
  }
  const entry = artifact.messages?.[key]?.[resolution.locale];
  if (entry === undefined || typeof entry === 'string') return fallback;
  return formatCatalogueMessage(artifact, key, resolution.locale);
}
