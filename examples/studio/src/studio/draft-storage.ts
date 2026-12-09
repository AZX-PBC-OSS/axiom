import { readDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, PublishedBaseline } from '@azx-pbc/axiom-builder';
import { canonicalHash } from '@azx-pbc/axiom-runtime';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MachineTextRecord } from './machine-text.js';

/**
 * The studio's persisted entries: one working document per surface, plus a pointer to the last
 * one opened.
 *
 * The Admin Studio has no server, so a reload is the only durability a host can offer without
 * asking the author to sign in. This module is that durability: a versioned `localStorage` entry
 * per document, written after the last change settles and read once when the page boots. It
 * stores the document, the surface that offered it (a template, a fixture or a blank form), the
 * page locale, the editor tab, whether the work is unsaved, and the published baseline the
 * publish badge is measured against.
 *
 * The entry is untrusted the moment it is read: another tab, an older build or a corrupted write
 * can leave any bytes behind. `loadDraft` narrows the value member by member and then hands the
 * document to the builder's own `readDocument` door, so a stored document is the same
 * `AuthoringDocument` a template supplies or it is refused. A refusal moves the bytes to a
 * quarantine key and the page offers to start from them; a malformed entry never reaches React
 * and is never deleted on the author's behalf. That copy's key is derived from the source key, so
 * a payload read on every boot replaces one copy instead of adding another.
 *
 * The entry also carries the machine-text ledger, the copied sentences the publish gate reads as
 * translation debt. A reload that dropped the ledger would show that debt as settled, so it is
 * written beside the document and narrowed back the same way.
 *
 * Two sessions on one entry are coordinated by the work each holds: the document, the copied-text
 * ledger and the publish record. A write lands while the entry still holds that work, and different
 * work is a conflict the page states, so the author chooses which draft wins instead of one being
 * lost silently. Each session's own clock and open tab are not part of that identity: two windows
 * saving one draft state different values for those and neither replaced the other's work.
 *
 * A reload opens a fresh store over the restored document, so the draft survives and the history
 * does not. The builder's `history()` exposes `HistoryStep` (`kind`, `summary`, `actor` and `at`)
 * and no member that seeds a cursor or reopens a past document, so `dirty` keeps the badge honest
 * about that difference.
 */

/** The legacy single key earlier releases wrote. Kept so its value can be quarantined, never lost. */
export const DRAFT_STORAGE_KEY = 'axiom.studio.draft.v1';

/** Every entry this build owns begins here. One key per surface follows it. */
export const DRAFT_STORAGE_PREFIX = 'axiom.studio.draft.v2';

/** The last surface the author opened, so a reload returns to the document they left. */
export const LAST_OPENED_KEY = `${DRAFT_STORAGE_PREFIX}.last-opened`;

/** Where an entry this build cannot read is copied before the page offers recovery. */
export const DRAFT_QUARANTINE_PREFIX = `${DRAFT_STORAGE_PREFIX}.quarantine.`;

/** The payload version this build writes. Version 1 is migrated; anything else is quarantined. */
const PAYLOAD_VERSION = 2;

/** How long the editor waits after the last change before it writes. */
export const DRAFT_AUTOSAVE_DELAY_MS = 400;

/** The document surface a session was opened from. */
export type DraftSurface =
  | { readonly kind: 'fixture'; readonly id: string }
  | { readonly kind: 'template'; readonly id: string }
  | { readonly kind: 'blank' };

/** The seven tabs a session can leave open: the tab strip is the editor's navigation. */
export type EditorTab =
  | 'fields'
  | 'rules'
  | 'translations'
  | 'scenarios'
  | 'source'
  | 'preview'
  | 'publish';

/** The published identity the publish panel compares a draft against. */
export interface StoredPublishState {
  readonly draftHash: string;
  readonly edition: number;
  readonly behaviorHash: string;
}

/** The revision the host published, kept so the badge and the diff survive a reload. */
export interface StoredPublished {
  readonly document: AuthoringDocument;
  readonly baseline: PublishedBaseline;
  readonly state: StoredPublishState;
}

/** Everything one write stores: the document, the surface that offered it, and the session's shape. */
export interface DraftSnapshot {
  readonly surface: DraftSurface;
  readonly document: AuthoringDocument;
  readonly locale: string;
  readonly tab: EditorTab;
  /** Whether the document differed from its clean baseline when it was written. */
  readonly dirty: boolean;
  readonly published: StoredPublished | undefined;
  /** The copied-text ledger, so a reload keeps the translation debt the publish gate reads. */
  readonly machineRecords: readonly MachineTextRecord[];
}

/** Everything one reload restores. */
export interface StoredDraft extends DraftSnapshot {
  /** When the last write happened, as the host's clock stated it. */
  readonly savedAt: string;
}

/** One write's input: the persisted shape, plus the identity of the work it holds. */
export interface AutosaveSnapshot extends DraftSnapshot {
  /**
   * The identity `draftIdentity` derives; not persisted, because a stored entry rebuilds it.
   *
   * It covers the document, the copied-text ledger and the publish record: all are durable work,
   * so a session that wrote one of them over another's is not writing over its own work.
   */
  readonly draftIdentity: string;
}

/**
 * The work a session holds: the identity `draftIdentity` derives, or `undefined` when the surface
 * had no entry when this session read it. A write states which of the two it holds, so the first
 * write of a fresh surface can create the entry while a session that read a document cannot
 * replace another's.
 */
export type HeldDraft = string | undefined;

/** Why an entry was set aside rather than opened. */
export type DraftRejection = 'unknown-version' | 'malformed' | 'unknown-surface';

/** What one refused entry still holds, so the page can offer it instead of deleting it. */
export interface DraftRecovery {
  readonly reason: DraftRejection;
  /** The key the bytes were found under. Kept until the author discards or recovers them. */
  readonly sourceKey: string;
  /** Where the bytes were copied. Also kept until the author decides. */
  readonly quarantineKey: string;
  /** The refused bytes' identity, so a later write under the source key is not discarded with them. */
  readonly sourceHash?: string | undefined;
  readonly surface: DraftSurface | undefined;
  readonly savedAt: string | undefined;
}

/** What reading the entry found. `unreadable` means the bytes were not a draft this build owns. */
export type DraftLoad =
  | { readonly kind: 'empty' }
  | {
      readonly kind: 'restored';
      readonly draft: StoredDraft;
      /** False when a readable legacy draft's promotion was refused and no current entry exists. */
      readonly entryExisted: boolean;
    }
  | { readonly kind: 'unreadable'; readonly recovery: DraftRecovery };

/** Why a write did not land. */
export type SaveFailure = 'conflict' | 'quota' | 'unavailable' | 'serialise';

/** The outcome of one write. */
export type SaveResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: SaveFailure };

/** What the autosave writer last observed about this session's entry. */
export type DraftSaveState =
  | { readonly kind: 'saved' }
  | { readonly kind: 'unsaved'; readonly reason: Exclude<SaveFailure, 'conflict'> }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'foreign-gone' };

/** The autosave writer: what it observed, and the decisions only the author can make. */
export interface DraftAutosave {
  readonly state: DraftSaveState;
  /** Writes this session's draft over the entry's current document, because the author chose it. */
  readonly overwrite: () => void;
  /** Records that the conflicting entry another session wrote is no longer present in storage. */
  readonly markForeignGone: () => void;
}

/** The payload as it is serialised: the restored members plus the version that names the shape. */
interface PersistedDraft extends StoredDraft {
  readonly version: typeof PAYLOAD_VERSION;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry: unknown) => typeof entry === 'string');
}

/**
 * The editor tab a stored value names, or `undefined` for one this build does not paint.
 *
 * The first persisted version wrote `visual` and `source`; a saved draft from that build is still
 * a draft an author should reopen, so the two legacy values map onto the two tabs that replaced
 * them rather than deleting the entry.
 */
function readEditorTab(value: unknown): EditorTab | undefined {
  switch (value) {
    case 'visual':
    case 'fields':
      return 'fields';
    case 'source':
      return 'source';
    case 'rules':
    case 'translations':
    case 'scenarios':
    case 'preview':
    case 'publish':
      return value;
    default:
      return undefined;
  }
}

/** Narrows a stored surface. The id is checked against the gallery by the caller. */
function readSurface(value: unknown): DraftSurface | undefined {
  if (!isRecord(value)) return undefined;
  const kind = value['kind'];
  if (kind === 'blank') return { kind: 'blank' };
  const id = value['id'];
  if (!isNonEmptyString(id)) return undefined;
  if (kind === 'fixture') return { kind: 'fixture', id };
  if (kind === 'template') return { kind: 'template', id };
  return undefined;
}

/** Narrows the published baseline the store reads. */
function readBaseline(value: unknown): PublishedBaseline | undefined {
  if (!isRecord(value)) return undefined;
  const schemaVersion = value['schemaVersion'];
  const fields = value['fields'];
  const rules = value['rules'];
  if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion) || schemaVersion < 0) {
    return undefined;
  }
  if (!isStringArray(fields)) return undefined;
  if (rules !== undefined && !isStringArray(rules)) return undefined;
  return { schemaVersion, fields, ...(rules === undefined ? {} : { rules }) };
}

function readPublishState(value: unknown): StoredPublishState | undefined {
  if (!isRecord(value)) return undefined;
  const draftHash = value['draftHash'];
  const edition = value['edition'];
  const behaviorHash = value['behaviorHash'];
  if (!isNonEmptyString(draftHash) || !isNonEmptyString(behaviorHash)) return undefined;
  if (typeof edition !== 'number' || !Number.isInteger(edition) || edition < 0) return undefined;
  return { draftHash, edition, behaviorHash };
}

function readPublished(value: unknown): StoredPublished | undefined {
  if (!isRecord(value)) return undefined;
  const document = readDocument(value['document']);
  if (!document.ok) return undefined;
  const baseline = readBaseline(value['baseline']);
  const state = readPublishState(value['state']);
  if (baseline === undefined || state === undefined) return undefined;
  return { document: document.document, baseline, state };
}

/** Narrows one machine-text record, `(messageKey, locale)` of copied text and its evidence. */
function readMachineRecord(value: unknown): MachineTextRecord | undefined {
  if (!isRecord(value)) return undefined;
  const messageKey = value['messageKey'];
  const locale = value['locale'];
  const text = value['text'];
  const recordedBy = value['recordedBy'];
  const recordedAt = value['recordedAt'];
  const source = value['source'];
  if (!isNonEmptyString(messageKey) || !isNonEmptyString(locale)) return undefined;
  if (typeof text !== 'string' || !isNonEmptyString(recordedBy)) return undefined;
  if (!isNonEmptyString(recordedAt) || !Number.isFinite(Date.parse(recordedAt))) return undefined;
  if (source !== 'copied-from-default' && source !== 'inspector-copy') return undefined;
  return { messageKey, locale, text, recordedBy, recordedAt, source };
}

/**
 * The ledger a stored entry carries, or `undefined` when a ledger is present but unreadable.
 *
 * An entry written before the ledger existed states none, and that is a readable draft with no
 * recorded debt rather than a corrupt one: the member was added to the version this build already
 * reads, and a draft saved by an older build must still open.
 */
function readMachineRecords(value: unknown): readonly MachineTextRecord[] | undefined {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return undefined;
  const records: MachineTextRecord[] = [];
  for (const entry of value) {
    const record = readMachineRecord(entry);
    if (record === undefined) return undefined;
    records.push(record);
  }
  return records;
}

/** Recovery keeps every readable debt while setting aside rows from a shape it does not know. */
function readableMachineRecords(value: unknown): readonly MachineTextRecord[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const record = readMachineRecord(entry);
    return record === undefined ? [] : [record];
  });
}

/** Narrows one whole entry around a ledger the caller has already narrowed. */
function readDraftBody(
  value: unknown,
  machineRecords: readonly MachineTextRecord[],
): StoredDraft | undefined {
  if (!isRecord(value)) return undefined;
  const savedAt = value['savedAt'];
  const locale = value['locale'];
  const tab = readEditorTab(value['tab']);
  const dirty = value['dirty'];
  if (!isNonEmptyString(savedAt) || !Number.isFinite(Date.parse(savedAt))) return undefined;
  if (!isNonEmptyString(locale) || tab === undefined || typeof dirty !== 'boolean') {
    return undefined;
  }
  const surface = readSurface(value['surface']);
  if (surface === undefined) return undefined;
  const document = readDocument(value['document']);
  if (!document.ok) return undefined;
  const storedPublished = value['published'];
  const published = storedPublished === undefined ? undefined : readPublished(storedPublished);
  if (storedPublished !== undefined && published === undefined) return undefined;
  return {
    savedAt,
    surface,
    document: document.document,
    locale,
    tab,
    dirty,
    published,
    machineRecords,
  };
}

/** What one payload's version says about how to read it. */
function readDraftPayload(
  value: unknown,
):
  | { readonly kind: 'readable'; readonly draft: StoredDraft }
  | { readonly kind: 'unknown-version' }
  | { readonly kind: 'malformed' } {
  if (!isRecord(value)) return { kind: 'malformed' };
  const version = value['version'];
  // Version 1 carried the same members this build reads; the migration is the version gate.
  if (version !== 1 && version !== PAYLOAD_VERSION) return { kind: 'unknown-version' };
  const ledger = readMachineRecords(value['machineRecords']);
  // A ledger this build cannot read would state the copied-text debt as settled. The entry is set
  // aside for the recovery offer instead of opening with its evidence missing and the gate green.
  if (ledger === undefined) return { kind: 'malformed' };
  const draft = readDraftBody(value, ledger);
  return draft === undefined ? { kind: 'malformed' } : { kind: 'readable', draft };
}

/**
 * The browser's storage, or `undefined` when even reading the property is refused.
 *
 * A sandboxed iframe and a browser in a strict privacy mode both throw on the property read
 * rather than on the write, so the accessor is guarded once here instead of at every call site.
 */
function defaultStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

function isQuotaError(cause: unknown): boolean {
  if (typeof DOMException !== 'undefined' && cause instanceof DOMException) {
    // `DOMException.code` is deprecated, and the two numbers it carried (22, 1014) are the legacy
    // aliases of exactly these two names, so the name is the whole answer.
    return cause.name === 'QuotaExceededError' || cause.name === 'NS_ERROR_DOM_QUOTA_REACHED';
  }
  return cause instanceof Error && cause.name === 'QuotaExceededError';
}

/** The key one surface's working document lives under. */
export function draftKeyFor(surface: DraftSurface): string {
  switch (surface.kind) {
    case 'blank':
      return `${DRAFT_STORAGE_PREFIX}.blank`;
    case 'fixture':
      return `${DRAFT_STORAGE_PREFIX}.fixture.${surface.id}`;
    case 'template':
      return `${DRAFT_STORAGE_PREFIX}.template.${surface.id}`;
    default:
      return assertNever(surface);
  }
}

function assertNever(value: never): never {
  throw new Error(`unreachable draft surface: ${JSON.stringify(value)}`);
}

function isSurfaceKey(key: string): boolean {
  return (
    key.startsWith(`${DRAFT_STORAGE_PREFIX}.`) &&
    key !== LAST_OPENED_KEY &&
    !key.startsWith(DRAFT_QUARANTINE_PREFIX)
  );
}

function storageKeys(storage: Storage): readonly string[] {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key !== null) keys.push(key);
  }
  return keys;
}

/** The instant an entry records, for choosing the newest of several documents. */
function savedAtOf(text: string): number {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed)) return 0;
    const savedAt = parsed['savedAt'];
    return typeof savedAt === 'string' ? Date.parse(savedAt) || 0 : 0;
  } catch {
    return 0;
  }
}

function surfaceOfPayload(text: string | null): DraftSurface | undefined {
  if (text === null) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed)) return undefined;
    return readSurface(parsed['surface']);
  } catch {
    return undefined;
  }
}

function pointerSurface(storage: Storage): DraftSurface | undefined {
  let text: string | null;
  try {
    text = storage.getItem(LAST_OPENED_KEY);
  } catch {
    return undefined;
  }
  return surfaceOfPayload(text);
}

/** Remembers the surface a reload should return to. The draft write is the durability. */
export function rememberSurface(
  surface: DraftSurface,
  storage: Storage | undefined = defaultStorage(),
): void {
  if (storage === undefined) return;
  try {
    storage.setItem(LAST_OPENED_KEY, JSON.stringify({ surface }));
  } catch {
    // The pointer is convenience: `loadDraft` falls back to the newest owned entry.
  }
}

/** The newest surface entry, used when the pointer is missing or names a removed document. */
function newestSurfaceKey(storage: Storage): string | undefined {
  let newest: { readonly key: string; readonly at: number } | undefined;
  for (const key of storageKeys(storage)) {
    if (!isSurfaceKey(key)) continue;
    let text: string | null;
    try {
      text = storage.getItem(key);
    } catch {
      continue;
    }
    if (text === null) continue;
    const at = savedAtOf(text);
    if (newest === undefined || at > newest.at) newest = { key, at };
  }
  return newest?.key;
}

/** The exact bytes one key holds now, or `null` when it holds none or refuses the read. */
function entryText(storage: Storage, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

/** Whether a key is present, treating a refused read as present so discard deletes no other draft. */
function entryExists(storage: Storage, key: string): boolean {
  try {
    return storage.getItem(key) !== null;
  } catch {
    return true;
  }
}

/** Where a refused entry's bytes are copied: one key per source, so a reload cannot multiply it. */
function quarantineKeyFor(sourceKey: string): string {
  return `${DRAFT_QUARANTINE_PREFIX}${sourceKey}`;
}

/**
 * The copied text a ledger states, as one sorted row per `(messageKey, locale)`.
 *
 * Sorted, because the order two sessions recorded the same copies in is each session's own; the
 * rows are the debt. Each row is JSON so a key or a sentence cannot run into the next field.
 */
function ledgerDebt(records: readonly MachineTextRecord[]): readonly string[] {
  return records
    .map((record) => JSON.stringify([record.messageKey, record.locale, record.text]))
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

/**
 * The durable publish facts both sides can reproduce without depending on compiler output.
 *
 * `baseline` inside `StoredPublished` is a compiler-derived projection recomputed on hydration,
 * so hashing it would make a restored published draft self-conflict across a compiler or
 * baseline-format upgrade. Only the published document's own canonical hash, the edition number
 * and the behaviour hash belong to the durable work identity.
 */
function durablePublishedIdentity(published: StoredPublished | undefined): {
  readonly documentHash: string;
  readonly edition: number;
  readonly behaviorHash: string;
} | null {
  if (published === undefined) return null;
  return {
    documentHash: canonicalHash(published.document),
    edition: published.state.edition,
    behaviorHash: published.state.behaviorHash,
  };
}

/**
 * The identity two sessions share when they hold the same work.
 *
 * The document, copied-text ledger and durable publish record are the durable work. An entry that
 * keeps the document but drops ledger rows would reopen a gate nobody proved, and one that drops
 * the publish record would forget a revision another session created. What the identity
 * deliberately leaves out is each session's clock, open tab, ledger provenance (`recordedBy`,
 * `recordedAt`, `source`) and the compiler-derived `baseline` inside `StoredPublished`, so two
 * windows saving one draft or restoring across a compiler upgrade never self-conflict. The row's
 * text *is* in the identity, because a row stating other text is other evidence.
 */
export function draftIdentity(
  documentHash: string,
  records: readonly MachineTextRecord[],
  published: StoredPublished | undefined,
): string {
  return canonicalHash({
    documentHash,
    debt: ledgerDebt(records),
    published: durablePublishedIdentity(published),
  });
}

/** The identity of the work one draft states, which is what a write is compared on. */
function draftWorkIdentity(draft: DraftSnapshot): string {
  return draftIdentity(canonicalHash(draft.document), draft.machineRecords, draft.published);
}

/**
 * The identity of a stored entry's work, or `undefined` when the entry does not read.
 *
 * Two sessions saving one draft write different bytes: each entry states its own clock and open
 * tab. The document, copied-text ledger and publish record are what they actually share, so those
 * are what decide whether one of them overwrote the other's work.
 */
function storedDraftIdentity(text: string | null): string | undefined {
  if (text === null) return undefined;
  try {
    const read = readDraftPayload(JSON.parse(text));
    return read.kind === 'readable' ? draftWorkIdentity(read.draft) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Copies the bytes aside and describes what the page can offer. The source is left in place.
 *
 * The copy owns one key, derived from the source key, so reading the same refused entry on every
 * boot replaces one copy instead of adding another. A corrupt payload then cannot multiply until
 * the quota that protects every other entry is gone.
 */
function quarantine(
  storage: Storage,
  sourceKey: string,
  text: string,
  reason: DraftRejection,
  fallbackSurface: DraftSurface | undefined,
): DraftRecovery {
  const quarantineKey = quarantineKeyFor(sourceKey);
  let stored = false;
  try {
    storage.setItem(quarantineKey, text);
    stored = true;
  } catch {
    // A storage that refuses the copy still holds the source; the source is the recovery.
  }
  let surface = fallbackSurface;
  let savedAt: string | undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    if (isRecord(parsed)) {
      surface = readSurface(parsed['surface']) ?? surface;
      const at = parsed['savedAt'];
      if (typeof at === 'string') savedAt = at;
    }
  } catch {
    // Not JSON: the bytes are kept, and the page states that they could not be read.
  }
  return {
    reason,
    sourceKey,
    quarantineKey: stored ? quarantineKey : sourceKey,
    sourceHash: canonicalHash(text),
    surface,
    savedAt,
  };
}

/** Reads one known key, quarantining rather than deleting any payload this build cannot open. */
function readAt(storage: Storage, key: string): DraftLoad {
  let text: string | null;
  try {
    text = storage.getItem(key);
  } catch {
    return {
      kind: 'unreadable',
      recovery: {
        reason: 'malformed',
        sourceKey: key,
        quarantineKey: key,
        surface: undefined,
        savedAt: undefined,
      },
    };
  }
  if (text === null) return { kind: 'empty' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      kind: 'unreadable',
      recovery: quarantine(storage, key, text, 'malformed', undefined),
    };
  }
  const read = readDraftPayload(parsed);
  if (read.kind === 'readable') {
    return { kind: 'restored', draft: read.draft, entryExisted: true };
  }
  return {
    kind: 'unreadable',
    recovery: quarantine(storage, key, text, read.kind, undefined),
  };
}

/**
 * Reads the legacy single-key entry, promoting a readable one onto its surface's own key.
 *
 * The promotion keeps the entry's own `savedAt`, so the restored banner still states when the work
 * was written, and removes the legacy key so no later boot can read it again. It writes only onto
 * an absent key: a current entry for that surface is the newer work, and the legacy copy must
 * never replace it.
 */
function readLegacy(storage: Storage): DraftLoad {
  const legacy = readAt(storage, DRAFT_STORAGE_KEY);
  if (legacy.kind !== 'restored') return legacy;
  const key = draftKeyFor(legacy.draft.surface);
  if (entryText(storage, key) !== null) return { kind: 'empty' };
  const payload: PersistedDraft = { version: PAYLOAD_VERSION, ...legacy.draft };
  try {
    storage.setItem(key, JSON.stringify(payload));
  } catch {
    // The bytes stay under the legacy key, so a later boot promotes them; this session can open
    // the draft it just read, and its first write creates the surface entry itself.
    return { kind: 'restored', draft: legacy.draft, entryExisted: false };
  }
  rememberSurface(legacy.draft.surface, storage);
  removeKey(storage, DRAFT_STORAGE_KEY);
  return { kind: 'restored', draft: legacy.draft, entryExisted: true };
}

/**
 * Reads the persisted draft once, at boot: the pointer's document, the newest entry, then legacy.
 *
 * Current entries always come first, so a legacy draft cannot shadow or overwrite newer work. The
 * legacy key is consulted last and only when this build holds nothing else, which is what makes
 * its migration a one-time promotion rather than a second source of truth.
 */
export function loadDraft(storage: Storage | undefined = defaultStorage()): DraftLoad {
  if (storage === undefined) return { kind: 'empty' };
  const pointed = pointerSurface(storage);
  if (pointed !== undefined) {
    const loaded = readAt(storage, draftKeyFor(pointed));
    if (loaded.kind !== 'empty') return loaded;
  }
  const newest = newestSurfaceKey(storage);
  if (newest !== undefined) {
    const loaded = readAt(storage, newest);
    if (loaded.kind !== 'empty') return loaded;
  }
  return readLegacy(storage);
}

/**
 * The language this device last ran the page in, for a boundary that mounts above the page state.
 *
 * The root boundary wraps the application, so the application cannot answer this: it reads the
 * language the saved work records, which is the one the author was working in. A device with
 * nothing saved has not chosen a language, so the page's own default is the honest answer.
 */
export function storedLocale(storage: Storage | undefined = defaultStorage()): string {
  const loaded = loadDraft(storage);
  return loaded.kind === 'restored' ? loaded.draft.locale : 'en';
}

/** Reads the draft stored for one surface, so opening it again restores that document's work. */
export function loadDraftFor(
  surface: DraftSurface,
  storage: Storage | undefined = defaultStorage(),
): DraftLoad {
  if (storage === undefined) return { kind: 'empty' };
  return readAt(storage, draftKeyFor(surface));
}

/**
 * Copies a readable entry aside because this build no longer ships the surface it names.
 *
 * A renamed template must not restore into an editor whose title copy has no entry, but the
 * author's bytes are still theirs: the same quarantine and recovery offer applies.
 */
export function quarantineSurface(
  surface: DraftSurface,
  storage: Storage | undefined = defaultStorage(),
): DraftRecovery | undefined {
  if (storage === undefined) return undefined;
  for (const key of [draftKeyFor(surface), DRAFT_STORAGE_KEY]) {
    const text = entryText(storage, key);
    if (text === null) continue;
    return quarantine(storage, key, text, 'unknown-surface', surface);
  }
  return undefined;
}

/**
 * Reads a refused entry through the same member checks but without the version gate.
 *
 * The author asked for these bytes. Recovering a version this build does not know is safer than
 * deleting it: the members are still validated, and a document that does not read is refused. An
 * evidence row this build cannot narrow is dropped here rather than refusing the entry outright:
 * the author asked for the document, and the page has already stated that the payload comes from
 * another release.
 */
export function recoverDraft(
  recovery: DraftRecovery,
  storage: Storage | undefined = defaultStorage(),
): StoredDraft | undefined {
  if (storage === undefined) return undefined;
  for (const key of [recovery.sourceKey, recovery.quarantineKey]) {
    const text = entryText(storage, key);
    if (text === null) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      continue;
    }
    if (!isRecord(parsed)) continue;
    const ledger = readableMachineRecords(parsed['machineRecords']);
    const draft = readDraftBody(parsed, ledger);
    if (draft !== undefined) return draft;
  }
  return undefined;
}

/** Forgets one refused entry, after the author has seen it and chosen to discard it. */
export function discardRecovery(
  recovery: DraftRecovery,
  storage: Storage | undefined = defaultStorage(),
): void {
  if (storage === undefined) return;
  const source = entryText(storage, recovery.sourceKey);
  // The offer belongs to the refused bytes, not to whatever another tab later wrote under their
  // key. If that payload moved on, discard only the quarantine copy and leave the new work and its
  // pointer alone. Without a hash (a read that itself was refused), preserving is the safe answer.
  const preserveSource =
    source !== null &&
    (recovery.sourceHash === undefined || canonicalHash(source) !== recovery.sourceHash);
  const keys = new Set([
    ...(preserveSource ? [] : [recovery.sourceKey]),
    ...(recovery.quarantineKey === recovery.sourceKey ? [] : [recovery.quarantineKey]),
    quarantineKeyFor(recovery.sourceKey),
  ]);
  for (const key of keys) removeKey(storage, key);
  const pointed = pointerSurface(storage);
  if (
    !preserveSource &&
    recovery.surface !== undefined &&
    pointed !== undefined &&
    draftKeyFor(pointed) === recovery.sourceKey
  ) {
    removeKey(storage, LAST_OPENED_KEY);
  }
}

/**
 * Forgets one session's draft, or the draft a reload would restore when no session is named.
 *
 * Discard is the page's one destructive action, so it removes the entry, its recovery copy and
 * the pointer that names it. A legacy single-key entry goes only when it names the same surface:
 * another document's entry is that document's own work and is left alone.
 */
export function clearDraft(
  surface?: DraftSurface,
  storage: Storage | undefined = defaultStorage(),
): void {
  if (storage === undefined) return;
  const pointed = pointerSurface(storage);
  const pointedKey = pointed === undefined ? undefined : draftKeyFor(pointed);
  // A session discards its own surface, not whichever surface another tab opened last. The root
  // recovery page has no session, so its fallback remains the entry a reload would open.
  const key =
    surface !== undefined
      ? draftKeyFor(surface)
      : pointedKey !== undefined && entryExists(storage, pointedKey)
        ? pointedKey
        : newestSurfaceKey(storage);
  const legacySurface = surfaceOfPayload(entryText(storage, DRAFT_STORAGE_KEY));
  const discardLegacy =
    key === undefined || (legacySurface !== undefined && draftKeyFor(legacySurface) === key);
  const discarded = [
    ...(key === undefined ? [] : [key]),
    ...(discardLegacy ? [DRAFT_STORAGE_KEY] : []),
  ];
  for (const sourceKey of discarded) {
    removeKey(storage, sourceKey);
    removeKey(storage, quarantineKeyFor(sourceKey));
  }
  // The fallback discards the entry a reload would open, but a stale pointer can still own a
  // quarantine copy. Remove that copy without removing a pointed entry another tab may recreate.
  if (surface === undefined && pointedKey !== undefined && pointedKey !== key) {
    removeKey(storage, quarantineKeyFor(pointedKey));
  }
  if (surface === undefined || pointedKey === key) removeKey(storage, LAST_OPENED_KEY);
}

function removeKey(storage: Storage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // A storage that refuses a remove refuses every write too; the in-memory session is intact.
  }
}

/** Stores one payload under its surface's key, and remembers the surface a reload opens. */
function writeEntry(draft: DraftSnapshot, storage: Storage): SaveResult {
  const payload: PersistedDraft = {
    version: PAYLOAD_VERSION,
    savedAt: new Date().toISOString(),
    surface: draft.surface,
    document: draft.document,
    locale: draft.locale,
    tab: draft.tab,
    dirty: draft.dirty,
    published: draft.published,
    machineRecords: draft.machineRecords,
  };
  let text: string;
  try {
    text = JSON.stringify(payload);
  } catch {
    return { ok: false, reason: 'serialise' };
  }
  try {
    storage.setItem(draftKeyFor(draft.surface), text);
  } catch (cause) {
    return { ok: false, reason: isQuotaError(cause) ? 'quota' : 'unavailable' };
  }
  rememberSurface(draft.surface, storage);
  return { ok: true };
}

/**
 * Writes one draft while the entry still holds the work this session last read or wrote.
 *
 * The work is the document, copied-text ledger and publish record, not the entry's bytes: another
 * session saving the same draft states its own clock and open tab, and replacing those is not a
 * lost edit. Any durable work this session has never seen is somebody else's, so the write is
 * refused and the author chooses which draft wins.
 */
export function saveDraft(
  draft: DraftSnapshot,
  held: HeldDraft,
  storage: Storage | undefined = defaultStorage(),
): SaveResult {
  if (storage === undefined) return { ok: false, reason: 'unavailable' };
  let current: string | null;
  try {
    current = storage.getItem(draftKeyFor(draft.surface));
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
  const currentIdentity = storedDraftIdentity(current);
  // An entry this session cannot read is not an empty surface: replacing bytes nobody can parse
  // would delete work the recovery offer is there to keep.
  if (current !== null && currentIdentity === undefined) return { ok: false, reason: 'conflict' };
  // A write lands while the entry holds the work this session holds. A fresh session may also
  // create an absent entry, or save the identical work another fresh session wrote before its
  // storage event arrived. Once a session has read an entry, different work is a conflict even
  // when its candidate now matches the foreign one: only the author's explicit choice resolves it.
  const freshMatch = held === undefined && currentIdentity === draftWorkIdentity(draft);
  if (currentIdentity === held || freshMatch) return writeEntry(draft, storage);
  return { ok: false, reason: 'conflict' };
}

/** Why raw storage bytes cannot be opened as a readable draft, or `undefined` when they can. */
function unreadableRejection(text: string): DraftRejection | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return 'malformed';
  }
  const read = readDraftPayload(parsed);
  return read.kind === 'readable' ? undefined : read.kind;
}

/**
 * Writes one draft over whatever the entry holds, for the choice an author made explicitly.
 *
 * If the slot currently holds bytes this build cannot read (corrupted bytes or a payload from
 * another release), those bytes are copied to quarantine before overwriting so choosing to keep
 * this session's changes never destroys unreadable work silently.
 */
export function replaceDraft(
  draft: DraftSnapshot,
  storage: Storage | undefined = defaultStorage(),
): SaveResult {
  if (storage === undefined) return { ok: false, reason: 'unavailable' };
  const key = draftKeyFor(draft.surface);
  let current: string | null;
  try {
    current = storage.getItem(key);
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
  if (current !== null && unreadableRejection(current) !== undefined) {
    try {
      storage.setItem(quarantineKeyFor(key), current);
    } catch (cause) {
      return { ok: false, reason: isQuotaError(cause) ? 'quota' : 'unavailable' };
    }
  }
  return writeEntry(draft, storage);
}

/** Whether `key` currently holds an entry (or refuses reads) in the default browser storage. */
function hasStoredEntry(key: string): boolean {
  const storage = defaultStorage();
  return storage !== undefined && entryExists(storage, key);
}

/**
 * Autosaves one draft, debounced, and flushes on `pagehide`.
 *
 * The debounce is the ordinary case; the `pagehide` listener is what makes a reload in the middle
 * of an edit safe. Chromium fires it for a reload and for a navigation away, and it runs before
 * the page is torn down, so the last keystroke reaches storage even when the debounce has not
 * fired. The listener reads the payload through a ref that an effect keeps current, never during
 * render, so the flush cannot observe a concurrent render's half-built state.
 *
 * Failures are state, not exceptions: a full quota or a storage the browser refuses leaves the
 * snapshot returning a reason and the page working in memory. The next successful write clears it.
 *
 * A write from another session reaches this one as a `storage` event, and it stops this session
 * writing until the author decides: the entry may hold work this session has never seen. A write
 * that carries the same document, copied text and publish record is another window saving the
 * same work, and that identity (not the entry's clock) is what says so.
 */
export function useDraftAutosave(snapshot: AutosaveSnapshot, entryExisted: boolean): DraftAutosave {
  const [state, setState] = useState<DraftSaveState>({ kind: 'saved' });
  // The work this session last read or wrote: the one it opened with, or nothing when its surface
  // had no entry yet, which is what lets its first write create that entry.
  const held = useRef<HeldDraft>(entryExisted ? snapshot.draftIdentity : undefined);
  const latest = useRef<AutosaveSnapshot>(snapshot);
  const {
    surface,
    document,
    draftIdentity: identity,
    locale,
    tab,
    dirty,
    published,
    machineRecords,
  } = snapshot;
  const key = draftKeyFor(surface);

  /** Records one write's outcome: the work this session now holds, or why it did not land. */
  const observe = useCallback((outcome: SaveResult, candidate: AutosaveSnapshot): void => {
    if (outcome.ok) {
      held.current = candidate.draftIdentity;
      setState({ kind: 'saved' });
      return;
    }
    if (outcome.reason === 'conflict') {
      // Once the author knows the conflicting entry was removed and storage is still empty, keep
      // the explicit foreign-gone state instead of reviving a dead "Load the other draft" action.
      setState((current) =>
        current.kind === 'foreign-gone' && !hasStoredEntry(draftKeyFor(candidate.surface))
          ? current
          : { kind: 'conflict' },
      );
      return;
    }
    setState({ kind: 'unsaved', reason: outcome.reason });
  }, []);

  /** Writes one snapshot, at the entry only while it still holds the work this session holds. */
  const commit = useCallback(
    (candidate: AutosaveSnapshot): void => {
      observe(saveDraft(candidate, held.current), candidate);
    },
    [observe],
  );

  // A layout effect, not a passive one: `pagehide` can run in the same frame as the commit that
  // carried a keystroke, and the flush must see that keystroke rather than the render before it.
  useLayoutEffect(() => {
    latest.current = {
      surface,
      document,
      draftIdentity: identity,
      locale,
      tab,
      dirty,
      published,
      machineRecords,
    };
  }, [surface, document, identity, locale, tab, dirty, published, machineRecords]);

  useEffect(() => {
    const timer = setTimeout(() => {
      commit({
        surface,
        document,
        draftIdentity: identity,
        locale,
        tab,
        dirty,
        published,
        machineRecords,
      });
    }, DRAFT_AUTOSAVE_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [commit, surface, document, identity, locale, tab, dirty, published, machineRecords]);

  useEffect(() => {
    const flush = (): void => commit(latest.current);
    // A reload fires `pagehide`; a tab switch or a browser-initiated navigation can hide the page
    // without it, and a same-frame reload under load can outrun the debounce. All three are the
    // same "the document may be about to go away" boundary, and the write is synchronous.
    const hidden = (): void => {
      if (globalThis.document.visibilityState === 'hidden') flush();
    };
    globalThis.addEventListener('pagehide', flush);
    globalThis.addEventListener('beforeunload', flush);
    globalThis.document.addEventListener('visibilitychange', hidden);
    return () => {
      globalThis.removeEventListener('pagehide', flush);
      globalThis.removeEventListener('beforeunload', flush);
      globalThis.document.removeEventListener('visibilitychange', hidden);
    };
  }, [commit]);

  useEffect(() => {
    const foreign = (event: StorageEvent): void => {
      // `key === null` is `localStorage.clear()`, which removes this entry with every other.
      if (event.key !== null && event.key !== key) return;
      if (event.newValue === null) {
        // Nothing foreign remains in storage to load; surface the explicit foreign-gone state.
        setState((current) =>
          current.kind === 'foreign-gone' ? current : { kind: 'foreign-gone' },
        );
        return;
      }
      // The same work saved from another window is this session's own draft written again.
      // Remember seeing it even when it is only the pending local draft: the next edit may then
      // build on it instead of conflicting with the work this session last wrote.
      const foreignIdentity = storedDraftIdentity(event.newValue);
      if (foreignIdentity === latest.current.draftIdentity) {
        held.current = foreignIdentity;
        return;
      }
      setState((current) => (current.kind === 'conflict' ? current : { kind: 'conflict' }));
    };
    globalThis.addEventListener('storage', foreign);
    return () => {
      globalThis.removeEventListener('storage', foreign);
    };
  }, [key]);

  const overwrite = useCallback((): void => {
    const candidate = latest.current;
    observe(replaceDraft(candidate), candidate);
  }, [observe]);

  const markForeignGone = useCallback((): void => {
    setState({ kind: 'foreign-gone' });
  }, []);

  return { state, overwrite, markForeignGone };
}

/**
 * A stored instant as the hour and minute a person reads.
 *
 * The saved time is the last settled write, which is what "from 19:42" claims. A 24-hour clock is
 * chosen explicitly so the sentence does not change shape with the browser's am/pm preference.
 */
export function savedAtClock(savedAt: string, locale: string): string {
  return new Date(savedAt).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}
