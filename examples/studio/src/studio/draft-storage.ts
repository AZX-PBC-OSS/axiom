import { readDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, PublishedBaseline } from '@azx-pbc/axiom-builder';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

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
 * and is never deleted on the author's behalf.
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

/** Everything one reload restores. */
export interface StoredDraft {
  /** When the last write happened, as the host's clock stated it. */
  readonly savedAt: string;
  readonly surface: DraftSurface;
  readonly document: AuthoringDocument;
  readonly locale: string;
  readonly tab: EditorTab;
  /** Whether the document differed from its clean baseline when it was written. */
  readonly dirty: boolean;
  readonly published: StoredPublished | undefined;
}

/** Why an entry was set aside rather than opened. */
export type DraftRejection = 'unknown-version' | 'malformed' | 'unknown-surface';

/** What one refused entry still holds, so the page can offer it instead of deleting it. */
export interface DraftRecovery {
  readonly reason: DraftRejection;
  /** The key the bytes were found under. Kept until the author discards or recovers them. */
  readonly sourceKey: string;
  /** Where the bytes were copied. Also kept until the author decides. */
  readonly quarantineKey: string;
  readonly surface: DraftSurface | undefined;
  readonly savedAt: string | undefined;
}

/** What reading the entry found. `unreadable` means the bytes were not a draft this build owns. */
export type DraftLoad =
  | { readonly kind: 'empty' }
  | { readonly kind: 'restored'; readonly draft: StoredDraft }
  | { readonly kind: 'unreadable'; readonly recovery: DraftRecovery };

/** Why a write did not land. The page says one sentence for all three. */
export type SaveFailure = 'quota' | 'unavailable' | 'serialise';

/** The outcome of one write. */
export type SaveResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: SaveFailure };

/** The visible state of the autosave writer. */
export interface DraftSaveState {
  readonly failure: SaveFailure | undefined;
}

/** The payload as it is serialised: the restored members plus the version that names the shape. */
interface PersistedDraft extends StoredDraft {
  readonly version: typeof PAYLOAD_VERSION;
}

/** The write's own shape, with the clock supplied by the caller. */
type DraftWrite = Omit<StoredDraft, 'savedAt'>;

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

/** Narrows one whole entry's members, ignoring the version that says which shape it is. */
function readDraftBody(value: unknown): StoredDraft | undefined {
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
  return { savedAt, surface, document: document.document, locale, tab, dirty, published };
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
  const draft = readDraftBody(value);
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
    return (
      cause.name === 'QuotaExceededError' ||
      cause.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      cause.code === 22 ||
      cause.code === 1014
    );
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

function pointerSurface(storage: Storage): DraftSurface | undefined {
  let text: string | null;
  try {
    text = storage.getItem(LAST_OPENED_KEY);
  } catch {
    return undefined;
  }
  if (text === null) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed)) return undefined;
    return readSurface(parsed['surface']);
  } catch {
    return undefined;
  }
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

/** Copies the bytes aside and describes what the page can offer. The source is left in place. */
function quarantine(
  storage: Storage,
  sourceKey: string,
  text: string,
  reason: DraftRejection,
  fallbackSurface: DraftSurface | undefined,
): DraftRecovery {
  const quarantineKey = `${DRAFT_QUARANTINE_PREFIX}${String(Date.now())}.${Math.random()
    .toString(36)
    .slice(2, 8)}`;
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
  if (read.kind === 'readable') return { kind: 'restored', draft: read.draft };
  return {
    kind: 'unreadable',
    recovery: quarantine(storage, key, text, read.kind, undefined),
  };
}

/** Reads the persisted draft once, at boot: the pointer's document, the legacy entry, or the newest. */
export function loadDraft(storage: Storage | undefined = defaultStorage()): DraftLoad {
  if (storage === undefined) return { kind: 'empty' };
  const pointed = pointerSurface(storage);
  if (pointed !== undefined) {
    const loaded = readAt(storage, draftKeyFor(pointed));
    if (loaded.kind !== 'empty') return loaded;
  }
  const legacy = readAt(storage, DRAFT_STORAGE_KEY);
  if (legacy.kind !== 'empty') return legacy;
  const newest = newestSurfaceKey(storage);
  return newest === undefined ? { kind: 'empty' } : readAt(storage, newest);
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
  const candidates = [draftKeyFor(surface), DRAFT_STORAGE_KEY];
  for (const key of candidates) {
    let text: string | null;
    try {
      text = storage.getItem(key);
    } catch {
      continue;
    }
    if (text === null) continue;
    return quarantine(storage, key, text, 'unknown-surface', surface);
  }
  return undefined;
}

/**
 * Reads a refused entry through the same member checks but without the version gate.
 *
 * The author asked for these bytes. Recovering a version this build does not know is safer than
 * deleting it: the members are still validated, and a document that does not read is refused.
 */
export function recoverDraft(
  recovery: DraftRecovery,
  storage: Storage | undefined = defaultStorage(),
): StoredDraft | undefined {
  if (storage === undefined) return undefined;
  for (const key of [recovery.sourceKey, recovery.quarantineKey]) {
    let text: string | null;
    try {
      text = storage.getItem(key);
    } catch {
      continue;
    }
    if (text === null) continue;
    try {
      const parsed: unknown = JSON.parse(text);
      const draft = readDraftBody(parsed);
      if (draft !== undefined) return draft;
    } catch {
      continue;
    }
  }
  return undefined;
}

/** Forgets one refused entry, after the author has seen it and chosen to discard it. */
export function discardRecovery(
  recovery: DraftRecovery,
  storage: Storage | undefined = defaultStorage(),
): void {
  if (storage === undefined) return;
  const keys = new Set([recovery.sourceKey, recovery.quarantineKey]);
  for (const key of keys) removeKey(storage, key);
  const pointed = pointerSurface(storage);
  if (
    recovery.surface !== undefined &&
    pointed !== undefined &&
    draftKeyFor(pointed) === recovery.sourceKey
  ) {
    removeKey(storage, LAST_OPENED_KEY);
  }
}

/** Removes the entry a reload would restore, and the pointer that names it. */
export function clearDraft(storage: Storage | undefined = defaultStorage()): void {
  if (storage === undefined) return;
  const pointed = pointerSurface(storage);
  const key =
    pointed === undefined ? (newestSurfaceKey(storage) ?? DRAFT_STORAGE_KEY) : draftKeyFor(pointed);
  removeKey(storage, key);
  removeKey(storage, LAST_OPENED_KEY);
}

function removeKey(storage: Storage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // A storage that refuses a remove refuses every write too; the in-memory session is intact.
  }
}

/** Writes one draft, or states why the browser would not take it. */
export function saveDraft(
  draft: DraftWrite,
  storage: Storage | undefined = defaultStorage(),
): SaveResult {
  if (storage === undefined) return { ok: false, reason: 'unavailable' };
  const payload: PersistedDraft = {
    version: PAYLOAD_VERSION,
    savedAt: new Date().toISOString(),
    ...draft,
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

/** One render's worth of state, written after the last change settles and once on `pagehide`. */
export interface AutosaveSnapshot {
  readonly surface: DraftSurface;
  readonly document: AuthoringDocument;
  readonly locale: string;
  readonly tab: EditorTab;
  readonly dirty: boolean;
  readonly published: StoredPublished | undefined;
}

function writeSnapshot(snapshot: AutosaveSnapshot): SaveResult {
  return saveDraft({
    surface: snapshot.surface,
    document: snapshot.document,
    locale: snapshot.locale,
    tab: snapshot.tab,
    dirty: snapshot.dirty,
    published: snapshot.published,
  });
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
 */
export function useDraftAutosave(snapshot: AutosaveSnapshot): DraftSaveState {
  const [failure, setFailure] = useState<SaveFailure | undefined>(undefined);
  const latest = useRef<AutosaveSnapshot>(snapshot);
  const { surface, document, locale, tab, dirty, published } = snapshot;

  // A layout effect, not a passive one: `pagehide` can run in the same frame as the commit that
  // carried a keystroke, and the flush must see that keystroke rather than the render before it.
  useLayoutEffect(() => {
    latest.current = { surface, document, locale, tab, dirty, published };
  }, [surface, document, locale, tab, dirty, published]);

  useEffect(() => {
    const timer = setTimeout(() => {
      const outcome = writeSnapshot({ surface, document, locale, tab, dirty, published });
      setFailure(outcome.ok ? undefined : outcome.reason);
    }, DRAFT_AUTOSAVE_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [surface, document, locale, tab, dirty, published]);

  useEffect(() => {
    const flush = (): void => {
      const outcome = writeSnapshot(latest.current);
      if (!outcome.ok) setFailure(outcome.reason);
    };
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
  }, []);

  return { failure };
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
