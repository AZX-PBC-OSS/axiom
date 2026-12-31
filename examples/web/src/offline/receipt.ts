import { assertNever } from '@azx-pbc/axiom-runtime';
import type { CompiledField } from '@azx-pbc/axiom-runtime';
import { admitFixture, FIXTURES } from '@azx-pbc/example-shared/fixtures';
import { clearDraft, clearReceipt, readDraft, readReceipt, writeReceipt } from '../draft';
import { chromeFor } from '../host-copy';
import { replaceQuery } from '../query';
import { retryDelayMs } from './queue';
import type { SubmissionQueue } from './queue';
import { NO_SEALED_REPORT_REASON, NO_SIGNATURE_REASON, REFUSAL_REASON } from './sender';
import type { QueuedSubmission } from './types';

/**
 * The bridge between the receipt the workspace paints and the queue beside it.
 *
 * The workspace owns the receipt and is another lane's file, so this module is deliberately
 * outside it: it observes the receipt as rendered, queues the submission when the device is
 * offline, and upgrades the receipt when the server later accepts the record. It never pretends
 * a refusal was a send, and it writes the server's report back to the device's own receipt store
 * so a reload keeps the attested copy rather than the offline one.
 *
 * The values are the draft the device already keeps. A draft is the runtime's own submission
 * projection (`form.exportSubmission()`), recorded on every input, so the queue sends exactly
 * what the form would have sent. When there is no draft the form was never edited: the record is
 * the fixture's bundled seed, and that is what is queued.
 */

const OFFLINE_ORIGIN = 'offline';
const SERVER_ORIGIN = 'server';
const OFFLINE_MODE = 'data-offline-mode';
const SIMULATED_MODE = 'simulated';
const LOCAL_ONLY_MODE = 'local-only';
const RECEIPT_PRINCIPAL = 'data-receipt-principal';
const RECEIPT_CLIENT_ID = 'data-receipt-client-id';
const DRAFT_PERSISTED = 'data-draft-persisted';
const QUEUE_LINE = 'data-queue-receipt';
const OBSERVED = 'data-offline-observed';
const DELIVERED_PREFIX = 'axiom.example.web.delivered.';

/** Lets a workspace re-read a named receipt after its server answer settles. */
export const RECEIPT_UPGRADED_EVENT = 'axiom:receipt-upgraded';

/** In-memory submission values carried from the workspace submit handler to the queue bridge. */
export interface RememberedSubmission {
  readonly schemaId: string;
  readonly schemaVersion: number;
  readonly values: Readonly<Record<string, unknown>>;
}

const rememberedSubmissions = new Map<string, RememberedSubmission>();

function rememberedKey(fixture: string, reportHash: string): string {
  return `${fixture}\0${reportHash}`;
}

/**
 * Records exported submission values for an offline receipt so storage refusals never substitute
 * the seed. Sealing this report is deliberate new intent, so it also releases any delivered
 * marker inherited from an earlier identical record.
 */
export function rememberOfflineSubmission(
  fixture: string,
  reportHash: string,
  submission: RememberedSubmission,
): void {
  clearDeliveredMarker(fixture, reportHash);
  rememberedSubmissions.set(rememberedKey(fixture, reportHash), submission);
}

/** Clears remembered in-memory submission values for one receipt or for an entire fixture. */
export function forgetOfflineSubmission(fixture: string, reportHash?: string): void {
  if (reportHash !== undefined) {
    rememberedSubmissions.delete(rememberedKey(fixture, reportHash));
    return;
  }
  const prefix = `${fixture}\0`;
  for (const key of [...rememberedSubmissions.keys()]) {
    if (key.startsWith(prefix)) rememberedSubmissions.delete(key);
  }
}

function documentLocale(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const lang = document.documentElement.getAttribute('lang');
  return lang === null || lang === '' ? undefined : lang;
}

/** The language a receipt section names, or the document's when the section names none. */
function sectionLocale(section: HTMLElement): string | undefined {
  const lang = section.getAttribute('lang');
  return lang === null || lang === '' ? documentLocale() : lang;
}

function deliveredKey(fixture: string, reportHash: string): string {
  return `${DELIVERED_PREFIX}${fixture}.${reportHash}`;
}

/** Allows a deliberate new submission without weakening reload protection before it is sealed. */
function clearDeliveredMarker(fixture: string, reportHash: string): void {
  const key = deliveredKey(fixture, reportHash);
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    try {
      window[name].removeItem(key);
    } catch {
      // Storage unavailable.
    }
  }
}

/**
 * Records that an offline receipt hash has already been accepted by the server so a later offline
 * load cannot re-enqueue it under a fresh `clientId` if the attested receipt could not be stored.
 */
function markDelivered(fixture: string, reportHash: string): void {
  const key = deliveredKey(fixture, reportHash);
  try {
    window.localStorage.setItem(key, '1');
    return;
  } catch {
    // Fall back to sessionStorage when localStorage is full or refusing writes.
  }
  try {
    window.sessionStorage.setItem(key, '1');
  } catch {
    // Both browser storage areas refused; in-memory tracking still guards this page.
  }
}

/**
 * Whether an offline receipt hash is already recorded as accepted by the server.
 *
 * A history entry or reload naming a hash the device no longer holds reads this to state the
 * record's accepted end rather than mounting a live form over a retired receipt.
 */
export function isReceiptDelivered(fixture: string, reportHash: string): boolean {
  return isDelivered(fixture, reportHash);
}

function isDelivered(fixture: string, reportHash: string): boolean {
  const key = deliveredKey(fixture, reportHash);
  try {
    if (window.localStorage.getItem(key) === '1') return true;
  } catch {
    // Ignore refusing localStorage on read.
  }
  try {
    if (window.sessionStorage.getItem(key) === '1') return true;
  } catch {
    // Ignore refusing sessionStorage on read.
  }
  return false;
}

/** Clears delivered markers for a fixture when the reader deliberately starts a fresh record. */
function clearDeliveredForFixture(fixture: string): void {
  const prefix = `${DELIVERED_PREFIX}${fixture}.`;
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    let storage: Storage;
    try {
      // A privacy policy can refuse the window property itself, before any Storage method runs.
      storage = window[name];
    } catch {
      continue;
    }
    try {
      const keys: string[] = [];
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key !== null && key.startsWith(prefix)) keys.push(key);
      }
      for (const key of keys) storage.removeItem(key);
    } catch {
      // Storage unavailable.
    }
  }
}

/** What a fixture-level release means for the bridge's pending sends. */
type ReceiptRelease =
  | { readonly kind: 'reset'; readonly retiredClientId: string | null }
  | { readonly kind: 'navigate' };

/** Connected bridge release hooks, so leaving or resetting a record releases its state. */
const receiptReleases = new Set<(action: ReceiptRelease) => void>();

function resetFixtureStorage(fixture: string | undefined): void {
  if (fixture === undefined) return;
  clearDeliveredForFixture(fixture);
  forgetOfflineSubmission(fixture);
}

/**
 * Releases the page-lifetime report bodies and delivered markers for a reset record.
 *
 * The receipt's Start another action, the settings reset control, a principal switch, and an
 * offline toggle all return the workspace to a fresh record. Releasing the bridge's maps here
 * keeps accepted report bodies from accumulating across repeated resets, and clears the
 * delivered markers so a deliberate new submission is not mistaken for the reset record.
 */
export function forgetReceiptReports(
  fixture: string | undefined,
  retiredClientId: string | null = null,
): void {
  resetFixtureStorage(fixture);
  for (const release of receiptReleases) release({ kind: 'reset', retiredClientId });
}

/**
 * Releases the page-lifetime receipt state when the reader leaves a fixture workspace.
 *
 * Unlike a record reset, navigation neither retires a pending send nor clears the durable
 * delivered marker that protects an accepted receipt on reload. Report bodies, in-memory
 * upgrades and remembered submission values leave with the view. Pending attachments stay so
 * a history return cannot duplicate a send, and a deliberate new submission releases the
 * delivered marker when it seals.
 */
export function releaseReceiptState(fixture: string | undefined): void {
  if (fixture !== undefined) forgetOfflineSubmission(fixture);
  for (const release of receiptReleases) release({ kind: 'navigate' });
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** One report body's identity, or `undefined` when the text is not a report this build reads. */
function reportFactsOf(text: string):
  | {
      readonly schemaId: string;
      readonly schemaVersion: number;
      readonly reportHash: string;
      readonly status: string;
    }
  | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;
  const schemaId = parsed['schemaId'];
  const schemaVersion = parsed['schemaVersion'];
  const reportHash = parsed['reportHash'];
  const status = parsed['status'];
  if (
    typeof schemaId !== 'string' ||
    typeof schemaVersion !== 'number' ||
    !Number.isInteger(schemaVersion) ||
    typeof reportHash !== 'string' ||
    typeof status !== 'string'
  ) {
    return undefined;
  }
  return { schemaId, schemaVersion, reportHash, status };
}

/** The receipt's stated hash, or `undefined` when the page has not painted one. */
function receiptHashOf(section: HTMLElement): string | undefined {
  const element = section.querySelector<HTMLElement>('[data-receipt-hash]');
  const text = element?.textContent?.trim();
  return text === undefined || text === '' || text === 'absent' ? undefined : text;
}

function originOf(section: HTMLElement): string | undefined {
  const element = section.querySelector<HTMLElement>('[data-report-origin]');
  return element?.getAttribute('data-report-origin') ?? undefined;
}

function fixtureOfLocation(): string | undefined {
  const fixture = new URLSearchParams(window.location.search).get('fixture');
  return fixture === null || fixture === '' ? undefined : fixture;
}

function principalOfLocation(): string {
  return new URLSearchParams(window.location.search).get('principal') ?? 'default';
}

function principalOf(section: HTMLElement): string {
  const fromSection = section.getAttribute(RECEIPT_PRINCIPAL)?.trim();
  if (fromSection !== undefined && fromSection !== '') return fromSection;
  return principalOfLocation();
}

function receiptClientIdOf(section: HTMLElement): string | undefined {
  const id = section.getAttribute(RECEIPT_CLIENT_ID)?.trim();
  return id === undefined || id === '' ? undefined : id;
}

function receiptIdOfLocation(): string | undefined {
  const id = new URLSearchParams(window.location.search).get('receipt');
  return id === null || id === '' ? undefined : id;
}

/** Whether the current URL addresses this queued record's offline receipt. */
function locationAddressesEntry(entry: QueuedSubmission): boolean {
  return fixtureOfLocation() === entry.fixture && receiptIdOfLocation() === entry.reportHash;
}

/** A stable id across retries, minted by the device. */
export function newClientId(): string {
  const cryptoValue = globalThis.crypto;
  if (typeof cryptoValue?.randomUUID === 'function') return cryptoValue.randomUUID();
  return `client-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** The values and artifact identity one receipt's submission carries. */
export interface SubmissionValues {
  readonly schemaId: string;
  readonly artifactVersion: number;
  readonly values: Readonly<Record<string, unknown>>;
  readonly signatureFieldId: string | null;
}

/** The field whose value the server signs, or `null` when the artifact declares none. */
function signatureFieldOf(fields: readonly CompiledField[]): string | null {
  for (const field of fields) {
    if (field.covers !== undefined && field.covers.length > 0) return field.fieldId;
    if (field.fields !== undefined) {
      const nested = signatureFieldOf(field.fields);
      if (nested !== null) return nested;
    }
  }
  return null;
}

export interface SubmissionValuesOptions {
  /** Report hash for looking up in-memory submission values recorded at submit time. */
  readonly reportHash?: string;
  /** When `false`, refuses to read draft storage or fall back to the fixture seed if in-memory values are absent. */
  readonly allowStorageFallback?: boolean;
  /** When `false`, refuses to fall back to the fixture seed when no draft exists. */
  readonly allowSeedFallback?: boolean;
}

/**
 * The record to send, taken from in-memory submitted values, the draft this device kept, or
 * (only when allowed) the fixture's bundled seed.
 *
 * A draft under another artifact version is not this record: adopting it would send values the
 * report never evaluated. When draft persistence failed and in-memory submission values are not
 * present, returns `undefined` rather than silently substituting a stale draft or the seed.
 */
export function submissionValuesOf(
  fixtureName: string,
  reportSchemaId: string,
  reportSchemaVersion: number,
  options: SubmissionValuesOptions = {},
): SubmissionValues | undefined {
  const source = FIXTURES.find((fixture) => fixture.name === fixtureName);
  if (source === undefined) return undefined;
  let admitted: ReturnType<typeof admitFixture>;
  try {
    admitted = admitFixture(source);
  } catch {
    return undefined;
  }
  if (admitted.kind !== 'ready') return undefined;
  // The seed or draft may only stand in for the record the receipt evaluated. A build whose
  // bundled document is a different version is not that record, and sending it under this
  // report's identity would be a different submission wearing the same receipt.
  if (
    admitted.artifact.schemaId !== reportSchemaId ||
    admitted.artifact.schemaVersion !== reportSchemaVersion
  ) {
    return undefined;
  }
  const signatureFieldId = signatureFieldOf(admitted.artifact.fields);
  if (options.reportHash !== undefined) {
    const remembered = rememberedSubmissions.get(rememberedKey(fixtureName, options.reportHash));
    if (
      remembered !== undefined &&
      remembered.schemaId === reportSchemaId &&
      remembered.schemaVersion === reportSchemaVersion
    ) {
      return {
        schemaId: remembered.schemaId,
        artifactVersion: remembered.schemaVersion,
        values: remembered.values,
        signatureFieldId,
      };
    }
  }
  if (options.allowStorageFallback === false) return undefined;
  const draft = readDraft(fixtureName);
  if (
    draft !== undefined &&
    draft.schemaId === reportSchemaId &&
    draft.schemaVersion === reportSchemaVersion
  ) {
    return {
      schemaId: draft.schemaId,
      artifactVersion: draft.schemaVersion,
      values: draft.values,
      signatureFieldId,
    };
  }
  if (options.allowSeedFallback === false) return undefined;
  return {
    schemaId: admitted.artifact.schemaId,
    artifactVersion: admitted.artifact.schemaVersion,
    values: admitted.vector.input.values,
    signatureFieldId,
  };
}

/** The receipt line's words for one queued record. */
export function queueLineText(entry: QueuedSubmission, online: boolean, locale?: string): string {
  const chrome = chromeFor(locale);
  if (entry.status === 'failed') {
    // The row keeps the sender's English sentence as its persisted failure; the reader sees the
    // locale's own sentence for the cause, and falls back to the neutral one for legacy rows.
    switch (entry.failure) {
      case REFUSAL_REASON:
        return chrome.queueRefused;
      case NO_SEALED_REPORT_REASON:
        return chrome.queueNoSealedReport;
      case NO_SIGNATURE_REASON:
        return chrome.queueNoSignature;
      default:
        return chrome.queueNotSent;
    }
  }
  if (entry.status === 'claimed') {
    return online ? chrome.queueSendingToServer : chrome.queueWaitingForConnection;
  }
  if (entry.nextAttemptAt !== null) {
    return online ? chrome.queueWillRetryOnline : chrome.queueWillRetryOffline;
  }
  return online ? chrome.queueSendingNow : chrome.queueWillSendOffline;
}

interface Upgrade {
  readonly entry: QueuedSubmission;
  readonly report: string;
  readonly newHash: string;
  readonly status: string;
}

type TerminalQueueMessage = 'queueStorageRefused' | 'queueUnreadableReceipt';

export interface ReceiptBridge {
  /** Repaints every receipt from the queue's current records. */
  readonly sync: () => void;
  /** Replaces one offline receipt with the server's attested copy. */
  readonly upgrade: (entry: QueuedSubmission, report: string) => void;
  /** Stops observing receipt mutations and click events. */
  readonly disconnect: () => void;
}

export interface ReceiptBridgeOptions {
  readonly queue: SubmissionQueue;
  /** The served API root, or `undefined` for a static build where a queue has nowhere to go. */
  readonly apiBase: string | undefined;
  readonly isOnline: () => boolean;
  readonly now: () => Date;
  readonly createClientId: () => string;
}

// The last queue row painted on a receipt section. A row removed from the device can leave a
// mounted receipt's line behind; remembering the row lets a language change repaint it in place.
const paintedQueueEntries = new WeakMap<HTMLElement, QueuedSubmission>();

/**
 * Writes the receipt's queue state as attributes on the receipt itself.
 *
 * The receipt is a React-managed subtree, so adding a child from outside React is not safe: a
 * later reconciliation can remove the siblings it no longer finds where it put them. The state
 * therefore travels as attributes, and the stylesheet in `status.ts` paints them through a
 * pseudo-element. The global live region announces the same fact, so the visual line is never
 * the only statement.
 */
function paintQueueLine(section: HTMLElement, entry: QueuedSubmission, online: boolean): void {
  const locale = sectionLocale(section);
  paintedQueueEntries.set(section, entry);
  section.setAttribute(QUEUE_LINE, entry.status);
  section.setAttribute('data-queue-client-id', entry.clientId);
  section.setAttribute('data-queue-report-hash', entry.reportHash);
  section.setAttribute('data-queue-message', queueLineText(entry, online, locale));
  if (entry.failure === null) section.removeAttribute('data-queue-failure');
  else section.setAttribute('data-queue-failure', entry.failure);
}

function setText(element: Element | null, text: string): void {
  if (element !== null && element.textContent !== text) element.textContent = text;
}

/** The report status as a word a person reads, for the verdict heading. */
function verdictWord(status: string, locale?: string): string {
  const chrome = chromeFor(locale);
  switch (status) {
    case 'SUBMIT':
    case 'PASS':
      return chrome.verdictAcceptedWord;
    case 'BLOCKED':
    case 'FAIL':
      return chrome.verdictRefusedWord;
    case 'UNDETERMINED':
      return chrome.verdictUndeterminedWord;
    default:
      return chrome.verdictReadyWord;
  }
}

/** The report status as a complete sentence, for the live region. */
function verdictSentence(status: string, locale?: string): string {
  const chrome = chromeFor(locale);
  switch (status) {
    case 'SUBMIT':
    case 'PASS':
      return chrome.verdictAcceptedSentence;
    case 'BLOCKED':
    case 'FAIL':
      return chrome.verdictRefusedSentence;
    case 'UNDETERMINED':
      return chrome.verdictUndeterminedSentence;
    default:
      return chrome.verdictReadySentence;
  }
}

function serverReceiptPayload(upgrade: Upgrade): Parameters<typeof writeReceipt>[2] {
  const { entry, report, newHash } = upgrade;
  return {
    origin: SERVER_ORIGIN,
    principal: entry.principal,
    clientId: entry.clientId,
    text: report,
    recordedAt: new Date().toISOString(),
    // This upgrade path has the server's report bytes but not its record summary; the digest's
    // prefix is the short id the receipt can quote.
    recordId: newHash.slice(0, 8),
  };
}

/**
 * Persists the server's attested receipt and cleans up the superseded offline copy.
 *
 * Called only when no other client holds a pending receipt under the same offline hash. When
 * `writeReceipt` fails (for example, `localStorage` quota exceeded or a refusing store), the
 * stale offline receipt is still removed and the write is retried once space is freed. If the
 * server copy still cannot be persisted, the draft is preserved rather than discarded and the
 * offline hash is marked delivered so a later offline load never re-enqueues the accepted record
 * under a fresh `clientId`. A deliberate new submission clears that marker when it seals.
 *
 * When the acceptance happened off-page, the URL still names the now-retired offline hash and no
 * view is present to rewrite it, so the retired hash is marked delivered too: a history return
 * or reload then states the record's accepted end instead of mounting a live form.
 */
function persistServerReceipt(upgrade: Upgrade): boolean {
  const { entry, newHash } = upgrade;
  const payload = serverReceiptPayload(upgrade);
  let stored = writeReceipt(entry.fixture, newHash, payload);
  if (entry.reportHash !== newHash) clearReceipt(entry.fixture, entry.reportHash);
  if (!stored) {
    stored = writeReceipt(entry.fixture, newHash, payload);
  }
  if (stored) {
    clearDraft(entry.fixture);
    forgetOfflineSubmission(entry.fixture, entry.reportHash);
    const viewed = locationAddressesEntry(entry);
    if (newHash !== entry.reportHash) {
      if (viewed) {
        replaceQuery((query) => query.set('receipt', newHash));
      } else {
        markDelivered(entry.fixture, entry.reportHash);
      }
    }
    return true;
  }
  // Storage refused the server receipt even after freeing the old offline copy; record the
  // offline hash as delivered so a reload cannot re-enqueue an already-accepted submission.
  markDelivered(entry.fixture, entry.reportHash);
  return false;
}

/**
 * Stores the server's accepted receipt without replacing another client's pending offline
 * receipt, draft, or remembered values, and without a shared-hash delivered marker.
 */
function storeConflictingServerReceipt(upgrade: Upgrade): void {
  const { entry, newHash } = upgrade;
  // Writing under the offline hash would replace the other client's receipt, so there is no safe
  // key for the server copy.
  if (newHash === entry.reportHash) return;
  writeReceipt(entry.fixture, newHash, serverReceiptPayload(upgrade));
}

function applyServerReceipt(section: HTMLElement, upgrade: Upgrade): void {
  const { entry, report, newHash, status } = upgrade;
  const locale = sectionLocale(section);
  const chrome = chromeFor(locale);
  section.setAttribute('data-receipt-upgraded', SERVER_ORIGIN);
  section.setAttribute('data-offline-from', entry.reportHash);
  section.removeAttribute(OFFLINE_MODE);
  setText(section.querySelector('#receipt-title'), chrome.receiptSent);
  const outcome = section.querySelector<HTMLElement>('[data-receipt-outcome]');
  if (outcome !== null) {
    const accepted = status === 'SUBMIT' || status === 'PASS' || status === 'UNKNOWN';
    outcome.setAttribute('data-receipt-outcome', accepted ? 'accepted' : 'refused');
    setText(outcome, accepted ? chrome.receiptAccepted : chrome.receiptNotAccepted);
  }
  const origin = section.querySelector<HTMLElement>('[data-report-origin]');
  if (origin !== null) {
    origin.setAttribute('data-report-origin', SERVER_ORIGIN);
    setText(origin, chrome.receiptServer);
  }
  setText(section.querySelector('[data-receipt-hash]'), newHash);
  const verdict = section.querySelector<HTMLElement>('[data-receipt-verdict]');
  if (verdict !== null) {
    verdict.setAttribute('data-receipt-verdict', status);
    setText(verdict.querySelector('strong'), verdictWord(status, locale));
  }
  setText(section.querySelector('[data-testid="report"]'), report);
  paintedQueueEntries.delete(section);
  section.setAttribute(QUEUE_LINE, 'sent');
  section.setAttribute('data-queue-client-id', entry.clientId);
  section.setAttribute('data-queue-report-hash', entry.reportHash);
  section.setAttribute('data-queue-message', chrome.queueSentToServer);
  section.removeAttribute('data-queue-failure');
  // The submit status lives in the form above the receipt and still names the device's verdict.
  setText(document.querySelector('[data-submit-status]'), verdictSentence(status, locale));
}

/** The queue id a receipt is associated with, before and after an upgrade. */
function associatedClientIdOf(section: HTMLElement): string | null {
  return (
    section.getAttribute('data-queue-client-id') ??
    receiptClientIdOf(section) ??
    section.querySelector<HTMLElement>(`[${QUEUE_LINE}]`)?.getAttribute('data-queue-client-id') ??
    null
  );
}

/** The offline report hash a receipt carried, including one already upgraded. */
function offlineHashOf(section: HTMLElement): string | undefined {
  return section.getAttribute('data-offline-from') ?? receiptHashOf(section);
}

/** Whether one queue entry owns this receipt, rather than an identical receipt with another id. */
function receiptMatchesEntry(section: HTMLElement, entry: QueuedSubmission): boolean {
  const clientId = associatedClientIdOf(section);
  if (clientId !== null) return clientId === entry.clientId;
  return offlineHashOf(section) === entry.reportHash;
}

/**
 * Connects the receipt to the queue. `sync` is idempotent, because a repeated scan must not
 * enqueue the same receipt twice.
 */
export function connectReceipts(options: ReceiptBridgeOptions): ReceiptBridge {
  const { queue, apiBase, isOnline, now, createClientId } = options;
  const upgrades = new Map<string, Upgrade>();
  const reportsByHash = new Map<string, string>();
  const deliveredHashes = new Set<string>();
  // Tracks which receipt DOM elements have already been enqueued (by offline hash), so removing
  // attributes or clearing the queue row after server acceptance never causes the same receipt
  // element to be enqueued a second time under a fresh `clientId`.
  const enqueuedSections = new WeakMap<HTMLElement, string>();
  // A terminal message painted by the bridge has no queue row to derive it from. Remember its
  // copy key so a language change can repaint it, and so a stale claim cannot paint over it.
  const terminalQueueMessages = new WeakMap<HTMLElement, TerminalQueueMessage>();
  const paintTerminalQueueMessage = (section: HTMLElement, key: TerminalQueueMessage): void => {
    terminalQueueMessages.set(section, key);
    paintedQueueEntries.delete(section);
    section.setAttribute(QUEUE_LINE, 'failed');
    section.setAttribute('data-queue-message', chromeFor(sectionLocale(section))[key]);
  };
  // Client ids already represented by a receipt, retained only while their queue row remains.
  // The same record submitted twice produces the same offline report hash; the hash must not
  // make the second receipt adopt the first's row.
  const represented = new Set<string>();
  // Queue rows retired by record resets. Their sends may still settle, but those answers belong
  // to the closed records and must not repopulate the released upgrade and report maps.
  const retiredClientIds = new Set<string>();
  // A reset can race the initial IndexedDB write. Keep the retirement until its row has been
  // published and then removed; an early sync with no row must not forget it.
  const visibleRetiredClientIds = new Set<string>();
  // A legacy reset can precede the queue's first non-empty snapshot. Retire its report hash until
  // the persisted row has been seen and removed, so its late answer cannot enter the fresh record.
  const retiredReportHashes = new Set<string>();
  const visibleRetiredReportHashes = new Set<string>();
  const retire = (clientId: string): void => {
    retiredClientIds.add(clientId);
    visibleRetiredClientIds.delete(clientId);
  };
  // Submissions the bridge has already attached to their queue row. Once a row has been presented
  // on a receipt, a later sync that no longer finds it must stand down instead of presenting
  // the same record again: the row was completed or removed, not lost. Persisted client ids and
  // legacy report hashes survive the Form/Schema remount that replaces the receipt element. The
  // value is the attached row's client id, which a legacy receipt cannot supply from storage.
  const attachedSubmissions = new Map<string, string>();
  const attachmentKeyOf = (section: HTMLElement, reportHash: string): string => {
    const clientId = receiptClientIdOf(section);
    return clientId === undefined ? `hash:${reportHash}` : `client:${clientId}`;
  };
  const isRetiredEntry = (entry: QueuedSubmission): boolean => {
    if (retiredClientIds.has(entry.clientId)) return true;
    if (!retiredReportHashes.has(entry.reportHash)) return false;
    // An attachment recorded after the reset is a deliberate new intent, including a fresh
    // submission of identical values. Older rows with that hash remain retired.
    return (
      attachedSubmissions.get(`client:${entry.clientId}`) !== entry.clientId &&
      attachedSubmissions.get(`hash:${entry.reportHash}`) !== entry.clientId
    );
  };
  let active = true;
  const release = (action: ReceiptRelease): void => {
    switch (action.kind) {
      case 'reset': {
        const retiredClientId = action.retiredClientId;
        if (retiredClientId !== null) {
          retire(retiredClientId);
        } else {
          // A legacy receipt has no persisted client id for the workspace to pass. The attachment
          // remembers the id its queue row acquired, including while the receipt sits on another
          // tab.
          const receiptHash = receiptIdOfLocation();
          const attached =
            receiptHash === undefined ? undefined : attachedSubmissions.get(`hash:${receiptHash}`);
          if (attached !== undefined) {
            retire(attached);
          } else if (receiptHash !== undefined) {
            retiredReportHashes.add(receiptHash);
            visibleRetiredReportHashes.delete(receiptHash);
            // A visible row can be retired immediately; an empty initial snapshot is covered by
            // the hash marker until its persisted row arrives.
            const queued = queue
              .snapshot()
              .entries.find((entry) => entry.reportHash === receiptHash);
            if (queued !== undefined) retire(queued.clientId);
          }
        }
        break;
      }
      case 'navigate':
        // A history return can restore a legacy receipt whose only queue association is this
        // map, including while IndexedDB has yet to publish its first row. Acceptance releases
        // the attachment; navigation must not.
        break;
      default:
        assertNever(action);
    }
    deliveredHashes.clear();
    upgrades.clear();
    reportsByHash.clear();
    if (action.kind === 'reset') attachedSubmissions.clear();
  };
  let scheduled = false;

  const enqueue = async (section: HTMLElement, oldHash: string): Promise<void> => {
    let pendingAttachment: { readonly key: string; readonly clientId: string } | undefined;
    terminalQueueMessages.delete(section);
    paintedQueueEntries.delete(section);
    section.setAttribute(OBSERVED, 'queued');
    enqueuedSections.set(section, oldHash);
    try {
      const text = section.querySelector('[data-testid="report"]')?.textContent;
      if (typeof text !== 'string' || text === '') {
        section.setAttribute(OBSERVED, 'unreadable');
        enqueuedSections.delete(section);
        return;
      }
      const facts = reportFactsOf(text);
      const fixture = fixtureOfLocation();
      if (facts === undefined || fixture === undefined) {
        section.setAttribute(OBSERVED, 'unreadable');
        enqueuedSections.delete(section);
        return;
      }
      const reportHash = facts.reportHash === '' ? oldHash : facts.reportHash;
      const draftPersisted = section.getAttribute(DRAFT_PERSISTED) !== 'false';
      const submitted = submissionValuesOf(fixture, facts.schemaId, facts.schemaVersion, {
        reportHash,
        allowStorageFallback: draftPersisted,
        allowSeedFallback: draftPersisted,
      });
      if (submitted === undefined) {
        section.setAttribute(OBSERVED, 'unreadable');
        if (!draftPersisted) paintTerminalQueueMessage(section, 'queueStorageRefused');
        enqueuedSections.delete(section);
        return;
      }
      const onlineNow = isOnline();
      const entry: QueuedSubmission = {
        payloadVersion: 1,
        clientId: receiptClientIdOf(section) ?? createClientId(),
        fixture,
        schemaId: submitted.schemaId,
        artifactVersion: submitted.artifactVersion,
        principal: principalOf(section),
        values: submitted.values,
        signatureFieldId: submitted.signatureFieldId,
        reportHash,
        reportText: text,
        queuedAt: now().toISOString(),
        status: 'queued',
        attempts: 0,
        nextAttemptAt: onlineNow ? new Date(now().getTime() + retryDelayMs(1)).toISOString() : null,
        claimToken: null,
        claimedAt: null,
        failure: null,
      };
      // Record the association before IndexedDB yields. A legacy reset during that write still
      // has to retire this send, even though no queue snapshot has presented the row yet.
      pendingAttachment = {
        key: attachmentKeyOf(section, reportHash),
        clientId: entry.clientId,
      };
      attachedSubmissions.set(pendingAttachment.key, pendingAttachment.clientId);
      const held = await queue.enqueue(entry);
      if (!active) return;
      represented.add(held.clientId);
      paintQueueLine(section, held, onlineNow);
      // When a submission failed while the browser still reports itself online, no future
      // `online` event will arrive to wake the queue; kicking `flush` schedules the backoff
      // timer from `nextAttemptAt`.
      if (onlineNow) void queue.flush();
    } catch {
      if (!active) return;
      if (
        pendingAttachment !== undefined &&
        attachedSubmissions.get(pendingAttachment.key) === pendingAttachment.clientId
      ) {
        attachedSubmissions.delete(pendingAttachment.key);
      }
      enqueuedSections.delete(section);
      section.setAttribute(OBSERVED, 'refused');
      paintTerminalQueueMessage(section, 'queueStorageRefused');
    }
  };

  const sync = (): void => {
    if (!active) return;
    const entries = queue.snapshot().entries;
    const liveClientIds = new Set(entries.map((entry) => entry.clientId));
    // A completed or discarded row no longer needs its association remembered. Keeping it here
    // would grow this page-lifetime set on every submission even after the queue had moved on.
    for (const clientId of represented) {
      if (!liveClientIds.has(clientId)) represented.delete(clientId);
    }
    for (const clientId of retiredClientIds) {
      if (liveClientIds.has(clientId)) {
        visibleRetiredClientIds.add(clientId);
      } else if (visibleRetiredClientIds.delete(clientId)) {
        retiredClientIds.delete(clientId);
      }
    }
    const liveRetiredHashes = new Set<string>();
    for (const entry of entries) {
      if (!retiredReportHashes.has(entry.reportHash) || !isRetiredEntry(entry)) continue;
      retire(entry.clientId);
      liveRetiredHashes.add(entry.reportHash);
    }
    for (const reportHash of liveRetiredHashes) visibleRetiredReportHashes.add(reportHash);
    for (const reportHash of retiredReportHashes) {
      if (!liveRetiredHashes.has(reportHash) && visibleRetiredReportHashes.delete(reportHash)) {
        retiredReportHashes.delete(reportHash);
      }
    }
    const fixture = fixtureOfLocation();
    // A client id on a receipt is the association between that section and one queued record.
    // Two receipts can carry the same offline report (the same record submitted twice), so the
    // hash alone must not make the second receipt adopt the first one's entry.
    const attached = new Set([
      ...represented,
      ...[...document.querySelectorAll<HTMLElement>(`[${QUEUE_LINE}][data-queue-client-id]`)]
        .map((line) => line.getAttribute('data-queue-client-id'))
        .filter((id): id is string => id !== null),
      ...[...document.querySelectorAll<HTMLElement>(`section[data-receipt][${RECEIPT_CLIENT_ID}]`)]
        .map((section) => receiptClientIdOf(section))
        .filter((id): id is string => id !== undefined),
    ]);
    for (const section of document.querySelectorAll<HTMLElement>('section[data-receipt]')) {
      const from = section.getAttribute('data-offline-from');
      const codeHash = receiptHashOf(section);
      // Before an upgrade the code holds the offline hash; after it, `data-offline-from` does.
      const upgrade = upgrades.get(from ?? codeHash ?? '');
      if (
        upgrade !== undefined &&
        originOf(section) !== SERVER_ORIGIN &&
        receiptMatchesEntry(section, upgrade.entry)
      ) {
        terminalQueueMessages.delete(section);
        applyServerReceipt(section, upgrade);
      }
      if (section.getAttribute('data-receipt-upgraded') === SERVER_ORIGIN) {
        // The queue's snapshot may still name the claim for one refresh; the receipt has already
        // been answered by the server, so the line must not fall back to "Sending".
        paintedQueueEntries.delete(section);
        const locale = sectionLocale(section);
        section.setAttribute(QUEUE_LINE, 'sent');
        section.setAttribute('data-queue-message', chromeFor(locale).queueSentToServer);
        continue;
      }
      const oldHash = from ?? codeHash;
      const ownClientId = associatedClientIdOf(section);
      const entry =
        oldHash === undefined
          ? undefined
          : entries.find(
              (held) =>
                held.reportHash === oldHash &&
                !isRetiredEntry(held) &&
                (ownClientId === null
                  ? !attached.has(held.clientId)
                  : held.clientId === ownClientId),
            );
      if (entry !== undefined) {
        represented.add(entry.clientId);
        // An enqueue can commit its row and then fail while refreshing. A visible row supersedes
        // that storage refusal; only an unreadable accepted report outranks a stale claim.
        if (terminalQueueMessages.get(section) === 'queueStorageRefused') {
          terminalQueueMessages.delete(section);
        }
        paintQueueLine(section, entry, isOnline());
        attachedSubmissions.set(attachmentKeyOf(section, entry.reportHash), entry.clientId);
      }
      const terminalMessage = terminalQueueMessages.get(section);
      if (terminalMessage !== undefined) {
        paintTerminalQueueMessage(section, terminalMessage);
      }
      if (
        entry === undefined &&
        terminalMessage === undefined &&
        originOf(section) === OFFLINE_ORIGIN
      ) {
        const paintedEntry = paintedQueueEntries.get(section);
        if (paintedEntry !== undefined) paintQueueLine(section, paintedEntry, isOnline());
      }
      if (originOf(section) === OFFLINE_ORIGIN && oldHash !== undefined) {
        const observed = section.getAttribute(OBSERVED);
        if (
          observed !== null ||
          entry !== undefined ||
          attachedSubmissions.has(attachmentKeyOf(section, oldHash))
        ) {
          continue;
        }
        if (
          enqueuedSections.get(section) === oldHash ||
          deliveredHashes.has(oldHash) ||
          (fixture !== undefined && isDelivered(fixture, oldHash))
        ) {
          continue;
        }
        if (section.getAttribute(OFFLINE_MODE) === SIMULATED_MODE) {
          // A deliberate simulated offline evaluation chosen by the reader is never queued and
          // never reconciled with a server.
          section.setAttribute(OBSERVED, 'simulated');
        } else if (section.getAttribute(OFFLINE_MODE) === LOCAL_ONLY_MODE) {
          section.setAttribute(OBSERVED, 'local-only');
        } else if (apiBase !== undefined) {
          void enqueue(section, oldHash);
        } else {
          section.setAttribute(OBSERVED, 'no-server');
        }
      }
    }
  };

  const scheduleSync = (): void => {
    if (!active || scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (!active) return;
      sync();
    });
  };

  const upgrade = (entry: QueuedSubmission, report: string): void => {
    if (!active) return;
    if (isRetiredEntry(entry)) {
      retire(entry.clientId);
      return;
    }
    const facts = reportFactsOf(report);
    const sections = [...document.querySelectorAll<HTMLElement>('section[data-receipt]')];
    const target = sections.find((section) => receiptMatchesEntry(section, entry));
    // Identical submissions have the same offline hash but different client ids. Do not replace
    // the other intent's persisted offline receipt when this entry is accepted first. The stored
    // receipt carries that identity whether or not the current URL addresses it.
    const storedClientId = readReceipt(entry.fixture, entry.reportHash)?.clientId;
    const conflictsWithKeyedReceipt =
      sections.some(
        (section) =>
          offlineHashOf(section) === entry.reportHash &&
          associatedClientIdOf(section) !== null &&
          associatedClientIdOf(section) !== entry.clientId,
      ) ||
      (storedClientId !== undefined && storedClientId !== entry.clientId);
    // A conflicting client keeps ownership of the shared offline hash, so acceptance must not
    // retain delivered or upgrade state under that hash. An off-page acceptance with no conflict
    // also keeps its maps out of this view so a deliberate repeat submission is not suppressed.
    const onViewedReceipt =
      !conflictsWithKeyedReceipt && (target !== undefined || locationAddressesEntry(entry));
    // Acceptance ends the pending association. The viewed upgrade, persisted server copy or
    // delivered marker now owns reload protection, while a conflicting identical receipt keeps
    // its own client-id association.
    for (const [key, clientId] of attachedSubmissions) {
      if (clientId === entry.clientId) attachedSubmissions.delete(key);
    }
    if (facts === undefined) {
      if (onViewedReceipt) deliveredHashes.add(entry.reportHash);
      if (!conflictsWithKeyedReceipt) markDelivered(entry.fixture, entry.reportHash);
      if (target !== undefined) paintTerminalQueueMessage(target, 'queueUnreadableReceipt');
      if (onViewedReceipt) window.dispatchEvent(new Event(RECEIPT_UPGRADED_EVENT));
      return;
    }
    const resolved: Upgrade = {
      entry,
      report,
      newHash: facts.reportHash,
      status: facts.status,
    };
    if (onViewedReceipt) {
      deliveredHashes.add(entry.reportHash);
      upgrades.set(entry.reportHash, resolved);
      reportsByHash.set(facts.reportHash, report);
    } else if (target !== undefined) {
      reportsByHash.set(facts.reportHash, report);
    }
    if (conflictsWithKeyedReceipt) {
      storeConflictingServerReceipt(resolved);
    } else {
      persistServerReceipt(resolved);
    }
    if (target !== undefined) {
      terminalQueueMessages.delete(target);
      applyServerReceipt(target, resolved);
    }
    if (onViewedReceipt) window.dispatchEvent(new Event(RECEIPT_UPGRADED_EVENT));
    scheduleSync();
  };

  const observer = new MutationObserver(scheduleSync);
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      'data-report-origin',
      'data-receipt-hash',
      'data-receipt-verdict',
      'data-receipt-principal',
      'data-receipt-client-id',
      'data-draft-persisted',
      'data-offline-observed',
      'data-offline-mode',
      'lang',
    ],
  });
  // `LocaleShell` writes the page language on the root, outside the body subtree, so the
  // receipt's localized queue line must also follow that attribute.
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['lang'],
  });

  // The receipt's Download action is a React closure over the offline report it painted. Once
  // the server's report is the one on screen, the closure would download the weaker copy; this
  // capture-phase handler answers with the attested bytes instead, before React's delegated
  // listener sees the click. Starting another record releases the page-lifetime maps and the
  // delivered markers, so a deliberate repeat submission is enqueued under its own fresh
  // clientId and can neither adopt the previous submission's upgrade nor download its bytes.
  const onDocumentClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const startAnother = target.closest('[data-start-another]');
    if (startAnother !== null) {
      const section = startAnother.closest('section[data-receipt]');
      const clientId = section instanceof HTMLElement ? associatedClientIdOf(section) : null;
      forgetReceiptReports(fixtureOfLocation(), clientId);
      return;
    }
    const button = target.closest('[data-download-report]');
    if (button === null) return;
    const section = button.closest('section[data-receipt]');
    if (!(section instanceof HTMLElement)) return;
    if (section.getAttribute('data-receipt-upgraded') !== SERVER_ORIGIN) return;
    const hash = receiptHashOf(section);
    const report = hash === undefined ? undefined : reportsByHash.get(hash);
    if (hash === undefined || report === undefined) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const blob = new Blob([report], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `axiom-server-${hash.slice(0, 12)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };
  document.addEventListener('click', onDocumentClick, true);

  const disconnect = (): void => {
    if (!active) return;
    active = false;
    observer.disconnect();
    document.removeEventListener('click', onDocumentClick, true);
    receiptReleases.delete(release);
    // The report bodies these maps hold are too large to leave reachable after the bridge has
    // stopped observing; nothing else holds them, so releasing here ends their lifetime.
    upgrades.clear();
    reportsByHash.clear();
    deliveredHashes.clear();
    represented.clear();
    attachedSubmissions.clear();
    retiredClientIds.clear();
    visibleRetiredClientIds.clear();
    retiredReportHashes.clear();
    visibleRetiredReportHashes.clear();
  };

  receiptReleases.add(release);
  return { sync, upgrade, disconnect };
}
