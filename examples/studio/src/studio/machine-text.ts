import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import type { InspectorChange } from '@azx-pbc/axiom-form-builder';

/**
 * Machine-written catalogue text, as evidence rather than as a green tick.
 *
 * A studio has no translator. The only text it can put under a missing locale tag is the default
 * locale's own words, and that is not a translation: it is the English sentence wearing an `es`
 * label. The old surface wrote it, zeroed the outstanding count and let the Messages gate pass —
 * a gate that calls copy nobody wrote complete is the same class of lie as an invented translator.
 *
 * This module makes the write a debt. Every copied `(messageKey, locale)` is recorded with who
 * wrote it and when, and it stays a *gap* until one of two things happens: a person replaces the
 * text with a real translation (the recorded text no longer matches the document), or the host
 * records a waiver covering that row. The waiver is the host's decision: the studio reads which
 * rows it covers and states the count, but records no approver or instant of its own, because an
 * approval is a workflow fact and this surface is a form author's.
 */

/** How a machine-written entry arrived in the draft. */
export type MachineTextSource = 'copied-from-default' | 'inspector-copy';

/** One `(messageKey, locale)` the studio wrote from the default locale's text. */
export interface MachineTextRecord {
  readonly messageKey: string;
  readonly locale: string;
  /** The default locale's text at the moment it was copied, which is what a human replaces. */
  readonly text: string;
  readonly recordedBy: string;
  /** An ISO instant, so the evidence states when the decision was made. */
  readonly recordedAt: string;
  readonly source: MachineTextSource;
}

/** One machine-written entry as the publish evidence states it. */
export interface MachineTextRow extends MachineTextRecord {
  /** The text the draft currently holds for the row; a human replacement is not this record. */
  readonly currentText: string;
  /** Whether the host's own waiver record covers this `(messageKey, locale)`. */
  readonly waived: boolean;
}

/** The machine-text evidence: every live row, split by whether it was waived. */
export interface MachineTextEvidence {
  readonly rows: readonly MachineTextRow[];
  readonly unwaived: readonly MachineTextRow[];
  readonly waived: readonly MachineTextRow[];
}

/** The key one `(messageKey, locale)` is recorded under. */
export function machineTextKey(messageKey: string, locale: string): string {
  return `${messageKey}\u0000${locale}`;
}

/** The default a build would copy from, which is what makes a row machine-written. */
function defaultLocaleOf(document: AuthoringDocument): string {
  return document.defaultLocale ?? document.locales?.[0] ?? 'en';
}

/** The default locale's text for one key, or `undefined` when it states none. */
export function defaultTextOf(document: AuthoringDocument, messageKey: string): string | undefined {
  const entry = document.messages[messageKey];
  if (entry === undefined) return undefined;
  const text = entry[defaultLocaleOf(document)];
  return text === undefined || text === '' ? undefined : text;
}

/** One record for a copy, or `undefined` when the default states no text to copy. */
export function machineRecordFor(input: {
  readonly document: AuthoringDocument;
  readonly messageKey: string;
  readonly locale: string;
  readonly recordedBy: string;
  readonly recordedAt: string;
  readonly source: MachineTextSource;
}): MachineTextRecord | undefined {
  if (input.locale === defaultLocaleOf(input.document)) return undefined;
  const text = defaultTextOf(input.document, input.messageKey);
  if (text === undefined) return undefined;
  return {
    messageKey: input.messageKey,
    locale: input.locale,
    text,
    recordedBy: input.recordedBy,
    recordedAt: input.recordedAt,
    source: input.source,
  };
}

/** Records for the host's explicit "copy the missing text from English" action. */
export function copiedRecords(input: {
  readonly document: AuthoringDocument;
  readonly entries: readonly { readonly messageKey: string; readonly locale: string }[];
  readonly recordedBy: string;
  readonly recordedAt: string;
}): readonly MachineTextRecord[] {
  return input.entries.flatMap((entry) => {
    const record = machineRecordFor({
      document: input.document,
      messageKey: entry.messageKey,
      locale: entry.locale,
      recordedBy: input.recordedBy,
      recordedAt: input.recordedAt,
      source: 'copied-from-default',
    });
    return record === undefined ? [] : [record];
  });
}

/**
 * Records for the package inspector's own copy control.
 *
 * The inspector writes one locale's text from the default and reports it as an ordinary
 * declaration change. The studio cannot see the button, only the result — a change whose text is
 * exactly the default's for a locale that is not the default. Treating that as machine-written is
 * deliberately conservative: a person who types the default's text verbatim into another locale
 * leaves a row the host must waive, which costs one decision; the alternative is a silent pass on
 * text nobody translated, which is the defect this module exists to prevent. Only bulk changes (`translations`
 * and `message`) are read: a single `text` change is a direct edit, not a copy control.
 */
export function inspectorCopiedRecords(input: {
  readonly document: AuthoringDocument;
  readonly change: InspectorChange;
  readonly recordedBy: string;
  readonly recordedAt: string;
}): readonly MachineTextRecord[] {
  const { document, change, recordedBy, recordedAt } = input;
  const bare: { messageKey: string; locale: string }[] = [];
  if (change.kind === 'translations') {
    for (const entry of change.entries)
      bare.push({ messageKey: entry.messageKey, locale: entry.locale });
  } else if (change.kind === 'message') {
    bare.push({ messageKey: change.messageKey, locale: change.locale });
  }
  return bare.flatMap((entry) => {
    if (entry.locale === defaultLocaleOf(document)) return [];
    if (defaultTextOf(document, entry.messageKey) === undefined) return [];
    // The caller's change is not yet in the document. The inspector only copies a *missing* row,
    // so the received text must equal the default; a change that states different text is a
    // translation a person wrote, however similar.
    const received =
      change.kind === 'translations'
        ? change.entries.find(
            (candidate) =>
              candidate.messageKey === entry.messageKey && candidate.locale === entry.locale,
          )?.text
        : change.kind === 'message' && change.messageKey === entry.messageKey
          ? change.text
          : undefined;
    if (received === undefined || received !== defaultTextOf(document, entry.messageKey)) return [];
    const record = machineRecordFor({
      document,
      ...entry,
      recordedBy,
      recordedAt,
      source: 'inspector-copy',
    });
    return record === undefined ? [] : [record];
  });
}

/**
 * The live machine-text evidence for one draft.
 *
 * A record whose text no longer matches the document was replaced by a person: the row is gone,
 * waiver or no waiver. A record that still matches is machine-written, and is a gap unless the
 * host's waiver set names it. Rows are ordered by locale then key so the panel is stable between
 * edits.
 */
export function machineTextEvidence(
  document: AuthoringDocument,
  records: Iterable<MachineTextRecord>,
  waivedRows: ReadonlySet<string>,
): MachineTextEvidence {
  const rows: MachineTextRow[] = [];
  for (const record of records) {
    const currentText = document.messages[record.messageKey]?.[record.locale] ?? '';
    if (currentText !== record.text) continue;
    rows.push({
      ...record,
      currentText,
      waived: waivedRows.has(machineTextKey(record.messageKey, record.locale)),
    });
  }
  rows.sort(
    (left, right) =>
      left.locale.localeCompare(right.locale) || left.messageKey.localeCompare(right.messageKey),
  );
  return {
    rows,
    unwaived: rows.filter((row) => !row.waived),
    waived: rows.filter((row) => row.waived),
  };
}

/** Whether any live machine-written row still has no recorded decision. */
export function machineTextBlocks(evidence: MachineTextEvidence): boolean {
  return evidence.unwaived.length > 0;
}
