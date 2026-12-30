/**
 * A draft a device keeps between visits: the values it holds, and the version they were
 * recorded under.
 *
 * A draft is a record, not a session: it carries no verdict, no access answer and no report,
 * because every one of those is the server's to decide again on reopen (`[ACCESS-7.1.1]`). The
 * recorded `schemaVersion` travels with the values because `[EVOL-5.1.1]` judges a reopened
 * draft against the version it was completed under before a host may adopt a later one.
 *
 * The row keys are kept beside the values even though a natural row key is already a value: an
 * assigned row's identity is minted, not recorded, so the keys are the only statement of which
 * row is which after the page has been reloaded.
 */
export interface SavedDraft {
  readonly schemaId: string;
  readonly schemaVersion: number;
  readonly values: Readonly<Record<string, unknown>>;
  readonly rowKeys: Readonly<Record<string, readonly (string | number)[]>>;
  /** When the host last wrote it. A draft older than the retention window is forgotten. */
  readonly savedAt?: string;
}

/**
 * How long a draft or a receipt stays on this device.
 *
 * A partly filled record is personal data even before it is submitted. A kiosk or a shared
 * laptop must not accumulate every visitor's draft forever, so a value the host wrote longer ago
 * than this is removed on the next read. A legacy value with no recorded time is kept: deleting
 * a record on a clock it never carried would be a guess.
 */
export const DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** The prefix every sealed receipt key carries, so the device can sweep them as one set. */
const RECEIPT_PREFIX = 'axiom.example.web.receipt.';

/** Where one draft lives. The fixture name is the record's own name, not the session's. */
function storageKey(name: string): string {
  return `axiom.example.web.draft.${name}`;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRowKey(value: unknown): value is string | number {
  return typeof value === 'string' || typeof value === 'number';
}

/** Whether a stored instant is older than the retention window. A value with no clock is kept. */
function isExpired(savedAt: unknown, now: number): boolean {
  if (typeof savedAt !== 'string') return false;
  const written = Date.parse(savedAt);
  return Number.isFinite(written) && now - written > DRAFT_TTL_MS;
}

/** The stored row-key lists, narrowed entry by entry; a malformed list is not a draft. */
function rowKeysOf(
  value: unknown,
): Readonly<Record<string, readonly (string | number)[]>> | undefined {
  if (value === undefined) return {};
  if (!isRecord(value)) return undefined;
  const keys: Record<string, readonly (string | number)[]> = {};
  for (const [fieldId, entries] of Object.entries(value)) {
    if (!Array.isArray(entries) || !entries.every(isRowKey)) return undefined;
    keys[fieldId] = Object.freeze([...entries]);
  }
  return keys;
}

/**
 * The draft this device stored for one fixture, if it holds one this build can read.
 *
 * Everything crossing `localStorage` is untrusted: another page on the origin, an older build,
 * or a hand-edited value may have written it. A draft whose shape this module does not recognise
 * is answered as absent, because reopening half a record under a version it never recorded is
 * worse than opening the fixture's own starting record. The values themselves are narrowed
 * again by the session's wire boundary at mount.
 */
export function readDraft(name: string, now: number = Date.now()): SavedDraft | undefined {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(storageKey(name));
  } catch {
    // A storage policy that refuses reads is an environment fact, not a draft.
    return undefined;
  }
  if (raw === null) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;
  if (isExpired(parsed['savedAt'], now)) {
    clearDraft(name);
    return undefined;
  }
  const schemaId = parsed['schemaId'];
  const schemaVersion = parsed['schemaVersion'];
  const values = parsed['values'];
  const rowKeys = rowKeysOf(parsed['rowKeys']);
  if (typeof schemaId !== 'string' || typeof schemaVersion !== 'number' || !isRecord(values)) {
    return undefined;
  }
  if (rowKeys === undefined) return undefined;
  const savedAt = parsed['savedAt'];
  return {
    schemaId,
    schemaVersion,
    values,
    rowKeys,
    ...(typeof savedAt === 'string' ? { savedAt } : {}),
  };
}

/** Keeps one draft for the next visit, or reports that this browser refused to store it. */
export function writeDraft(name: string, draft: SavedDraft): boolean {
  try {
    window.localStorage.setItem(
      storageKey(name),
      JSON.stringify({ ...draft, savedAt: new Date().toISOString() }),
    );
    return true;
  } catch {
    return false;
  }
}

/** Forgets one draft, so a test or a user can start from the fixture's own record again. */
export function clearDraft(name: string): void {
  try {
    window.localStorage.removeItem(storageKey(name));
  } catch {
    // Nothing to forget when the browser will not let this page reach its storage.
  }
}

/** Where one sealed receipt lives: the fixture and the report hash the URL names. */
function receiptKey(name: string, receiptId: string): string {
  return `${RECEIPT_PREFIX}${name}.${receiptId}`;
}

/**
 * Removes every expired receipt this device holds, whatever fixture it belongs to.
 *
 * A receipt is kept so `?receipt=<id>` survives a reload, but every submission mints a new key
 * and the old one becomes unreachable. Expiring a key only when that key is read would leave
 * the rest on the device past the documented window, so the device sweeps the whole store when
 * it opens or writes a new receipt. A value with no recorded time is kept, exactly as the
 * per-key reader keeps it.
 */
export function sweepExpiredReceipts(now: number = Date.now()): number {
  let removed = 0;
  try {
    const expired: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key === null || !key.startsWith(RECEIPT_PREFIX)) continue;
      const raw = window.localStorage.getItem(key);
      if (raw === null) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        continue;
      }
      if (isRecord(parsed) && isExpired(parsed['savedAt'], now)) expired.push(key);
    }
    for (const key of expired) {
      window.localStorage.removeItem(key);
      removed += 1;
    }
  } catch {
    // A storage policy that refuses reads or writes costs the sweep, not the page.
  }
  return removed;
}

/**
 * Keeps the sealed report so `?receipt=<id>` survives a reload.
 *
 * The draft is cleared when a record is sealed, so without this the receipt would exist only in
 * the tab that produced it. The body is canonical JSON and is stored verbatim; the origin travels
 * beside it so a reloaded receipt still says whether a server attested it.
 */
export function writeReceipt(
  name: string,
  receiptId: string,
  report: {
    readonly origin: 'server' | 'offline';
    readonly offlineMode?: 'queued' | 'local-only' | 'simulated';
    readonly draftPersisted?: boolean;
    readonly principal?: string;
    readonly clientId?: string;
    readonly text: string;
    readonly recordedAt: string;
    readonly recordId: string;
  },
): boolean {
  try {
    sweepExpiredReceipts();
    window.localStorage.setItem(
      receiptKey(name, receiptId),
      JSON.stringify({ ...report, savedAt: new Date().toISOString() }),
    );
    return true;
  } catch {
    return false;
  }
}

/** The report's own digest, for a receipt stored before the record id was kept beside it. */
function reportHashOf(text: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed)) return undefined;
    const digest = parsed['reportHash'];
    return typeof digest === 'string' ? digest : undefined;
  } catch {
    return undefined;
  }
}

/** The sealed report one receipt id names, or `undefined` when this device holds none it can read. */
export function readReceipt(
  name: string,
  receiptId: string,
  now: number = Date.now(),
):
  | {
      readonly origin: 'server' | 'offline';
      readonly offlineMode?: 'queued' | 'local-only' | 'simulated';
      readonly draftPersisted?: boolean;
      readonly principal?: string;
      readonly clientId?: string;
      readonly text: string;
      readonly recordedAt: string;
      readonly recordId: string;
    }
  | undefined {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(receiptKey(name, receiptId));
  } catch {
    return undefined;
  }
  if (raw === null) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;
  const savedAt = parsed['savedAt'];
  if (isExpired(savedAt, now)) {
    clearReceipt(name, receiptId);
    return undefined;
  }
  const origin = parsed['origin'];
  const text = parsed['text'];
  if ((origin !== 'server' && origin !== 'offline') || typeof text !== 'string') return undefined;
  const rawMode = parsed['offlineMode'];
  const offlineMode =
    rawMode === 'queued' || rawMode === 'local-only' || rawMode === 'simulated'
      ? rawMode
      : undefined;
  const draftPersisted =
    typeof parsed['draftPersisted'] === 'boolean' ? parsed['draftPersisted'] : undefined;
  const principal =
    typeof parsed['principal'] === 'string' && parsed['principal'].length > 0
      ? parsed['principal']
      : undefined;
  const clientId =
    typeof parsed['clientId'] === 'string' && parsed['clientId'].length > 0
      ? parsed['clientId']
      : undefined;
  // A receipt written before the record id and time were part of the stored shape still has the
  // report and the moment this device stored it. The digest's prefix is the id it can quote.
  const recordedAt =
    typeof parsed['recordedAt'] === 'string'
      ? parsed['recordedAt']
      : typeof savedAt === 'string'
        ? savedAt
        : new Date(now).toISOString();
  const recordId =
    typeof parsed['recordId'] === 'string'
      ? parsed['recordId']
      : (reportHashOf(text)?.slice(0, 8) ?? 'unknown');
  return {
    origin,
    ...(offlineMode === undefined ? {} : { offlineMode }),
    ...(draftPersisted === undefined ? {} : { draftPersisted }),
    ...(principal === undefined ? {} : { principal }),
    ...(clientId === undefined ? {} : { clientId }),
    text,
    recordedAt,
    recordId,
  };
}

/** Forgets one sealed receipt; starting another record discards the one before it. */
export function clearReceipt(name: string, receiptId: string): void {
  try {
    window.localStorage.removeItem(receiptKey(name, receiptId));
  } catch {
    // See `clearDraft`: storage is a convenience, not the record.
  }
}
