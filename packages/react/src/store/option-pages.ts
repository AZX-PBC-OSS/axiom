import type {
  CancellationPort,
  CancellationSignal,
  HostAbortSignal,
  OptionDomain,
  OptionDomains,
  OptionItem,
  OptionPage,
  OptionPageMeta,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { canonicalizeRestricted, isRecord, isWireValue } from '@azx-pbc/axiom-runtime';
import { bindingKey } from './bindings.js';

/**
 * Provider-level page size for host-loaded option sources.
 *
 * A number sets the default page size for every host option source; a record maps `sourceId` to
 * its page size (omitted sources fall back to `DEFAULT_OPTION_PAGE_SIZE`). Every configured size
 * must be a positive safe integer.
 */
export type OptionPageSize = number | Readonly<Record<string, number>>;

/** Validates one option page size, throwing `RangeError` unless it is a positive safe integer. */
function assertValidPageSize(pageSize: number, label = 'option page size'): number {
  if (typeof pageSize !== 'number' || !Number.isSafeInteger(pageSize) || pageSize <= 0) {
    throw new RangeError(
      `@azx-pbc/axiom-react: ${label} must be a positive safe integer, received ${String(pageSize)}`,
    );
  }
  return pageSize;
}

/** Validates a provider `optionPageSize` prop at the boundary before any option source loads. */
export function assertValidOptionPageSize(optionPageSize: OptionPageSize | undefined): void {
  if (optionPageSize === undefined) return;
  if (typeof optionPageSize === 'number') {
    assertValidPageSize(optionPageSize, 'optionPageSize');
    return;
  }
  if (!isRecord(optionPageSize)) {
    throw new RangeError(
      '@azx-pbc/axiom-react: optionPageSize must be a positive safe integer or a record of positive safe integers',
    );
  }
  for (const [sourceId, size] of Object.entries(optionPageSize)) {
    assertValidPageSize(size, `optionPageSize[${JSON.stringify(sourceId)}]`);
  }
}

/** Resolves the effective page size for one option source with explicit hook/control override. */
export function resolveOptionPageSize(
  explicit: number | undefined,
  provider: OptionPageSize | undefined,
  sourceId: string,
  fallback: number,
): number {
  if (explicit !== undefined) return assertValidPageSize(explicit, 'pageSize');
  if (provider === undefined) return fallback;
  if (typeof provider === 'number') return assertValidPageSize(provider, 'optionPageSize');
  if (Object.hasOwn(provider, sourceId)) {
    const configured = provider[sourceId];
    if (configured !== undefined) {
      return assertValidPageSize(configured, `optionPageSize[${JSON.stringify(sourceId)}]`);
    }
  }
  return fallback;
}

/** What a host's option loader is asked for: one bounded page for one binding,
 * `[MODEL-3.1.8]`.
 *
 * The row key is addressing metadata, not an undeclared dependency: a source declared inside
 * an array receives the row it belongs to so one row's page can be loaded and cancelled
 * without touching its siblings. `dependsOn` carries the current value of every declared
 * dependency and `context` carries the session's declared context roots, so the loader sees the
 * basis the page was keyed by.
 *
 * `query` is the reader's search text, trimmed and capped, and empty while they have typed
 * nothing. It is request metadata rather than a record answer: it never enters `values`, no
 * rule reads it, and it appears in no report, submission or candidate delta.
 */
export interface OptionRequest {
  readonly sourceId: string;
  readonly fieldId: string;
  readonly rowKey?: string | number | undefined;
  readonly dependsOn: Readonly<Record<string, WireValue | undefined>>;
  /**
   * The session's canonical declared context roots, keyed without the `context.` prefix; the
   * shared frozen empty record when no context is supplied.
   */
  readonly context: Readonly<Record<string, WireValue>>;
  readonly query: string;
  readonly cursor: string | null;
  readonly pageSize: number;
  readonly signal: CancellationSignal;
  /**
   * The host platform's real `AbortSignal` backing `signal` when available; omitted on bare hosts
   * without `AbortController` or custom cancellation ports that provide none.
   *
   * @deprecated Use `signal` and, when present, `signal.abortSignal`. Kept as an alias for one release.
   */
  readonly abortSignal?: HostAbortSignal | undefined;
}

/**
 * How long a settled search waits before the loader is asked for a page.
 *
 * Only the request is debounced: the renderer publishes each edit immediately, the machine
 * drops the pages that answered the previous query and aborts the request in flight, and the
 * loader is invoked once the reader has stopped typing for this long. The wait itself is the
 * host's (`QueryDefer`): these bindings read no clock, and the same code renders on a server, in
 * a browser and on a device.
 */
const OPTION_QUERY_DEBOUNCE_MS = 250;

/** The most code points a query may carry; text past this is truncated before a loader sees it. */
const OPTION_QUERY_MAX_CODE_POINTS = 200;

/**
 * The reader's text as a loader receives it: trimmed, and truncated to the code-point bound.
 *
 * A code point is not a UTF-16 unit, so an astral character costs one: slicing the string at
 * 200 units would cut a surrogate pair in half and hand the loader a lone surrogate.
 */
function normaliseOptionQuery(text: string): string {
  const trimmed = text.trim();
  const points = Array.from(trimmed);
  return points.length <= OPTION_QUERY_MAX_CODE_POINTS
    ? trimmed
    : points.slice(0, OPTION_QUERY_MAX_CODE_POINTS).join('');
}

/**
 * The host's timer for a search that waits for the reader to stop typing.
 *
 * The bindings are compiled with no ambient host types and read no clock, so the one thing a
 * debounced search needs that ECMAScript does not provide is the host's: it runs the callback
 * after the delay and the release it returns cancels a wait a newer edit superseded. A search
 * attempted without one is refused before the pages move or a loader is called; a host whose
 * controls never search needs none.
 */
export type QueryDefer = (callback: () => void, delayMs: number) => () => void;

/** The host code that answers one page. A rejected promise and a thrown error are one failure. */
export type OptionLoader<V extends WireValue = WireValue> = (
  request: OptionRequest,
) => Promise<OptionPage<V>>;

/**
 * The basis one page list is keyed by.
 *
 * A change to any member invalidates the loaded pages and starts a load through the same path
 * a manual `reload` takes, so "reload only when asked" is not a rule the machine has: the
 * declared dependencies, the session's context roots, the record date and the access version are
 * the rule. The reader's search text is the one key that is not here: `search` publishes it,
 * drops the pages it narrows and owns the request that answers it, so a render that follows an
 * edit never asks the loader for a second page of the same text.
 */
export interface OptionBasis {
  readonly fieldId: string;
  readonly rowKey?: string | number;
  readonly sourceId: string;
  readonly dependsOn: Readonly<Record<string, WireValue | undefined>>;
  /**
   * The session's canonical declared context roots, keyed without the `context.` prefix; the
   * shared frozen empty record when no context is supplied.
   */
  readonly context: Readonly<Record<string, WireValue>>;
  /** Whether every dependency may be read; a withheld one never reaches the loader. */
  readonly readable: boolean;
  readonly signature: string;
}

/** One retained binding and its stored basis, inspected during pure filtering or reconciliation. */
export interface OptionEntryBasis {
  readonly key: string;
  readonly fieldId: string;
  readonly rowKey?: string | number;
  readonly basis: OptionBasis;
}

/** What one binding's page machine currently states. */
export interface OptionPageState {
  /** The items the current query's pages hold, in the order the source offered them. */
  readonly items: readonly OptionItem[];
  /**
   * Every item this basis has offered, painted or not.
   *
   * A page is one window on the domain, so a held value a later query no longer paints is
   * still offered: this list is the domain the session judges eligibility by, and it is where
   * a control finds the label of a value the reader is not searching for.
   */
  readonly offered: readonly OptionItem[];
  /** Whether a page for the current query is requested, including while the loader waits. */
  readonly loading: boolean;
  /** Whether a page for the current query has resolved, including one whose items are empty. */
  readonly resolved: boolean;
  readonly error: Error | undefined;
  readonly hasMore: boolean;
  /** The cursor the next page is requested with, or `null` on the last page. */
  readonly cursor: string | null;
  /**
   * Whether `offered` is known to exhaust the binding's option domain for this basis.
   *
   * False while completeness is unproved: before an unfiltered terminal page answers, while
   * further pages remain, when only filtered pages without an explicit completeness declaration
   * have loaded, or when a mid-pagination error or an explicit `domainComplete: false` leaves the
   * domain unproved. Once true it stays true across later pages, searches and errors until the
   * basis resets through a manual reload, a changed basis or page size, a new session, or release
   * of the binding. `hasMore` remains the cursor flag for the current query.
   */
  readonly domainComplete: boolean;
  /**
   * The metadata the resolved page stated, or `undefined` while no page answers.
   *
   * Clears whenever the pages clear (basis move, search reset, reload, release). Across
   * `loadMore()`, an omitted `meta` keeps the prior page's metadata, a non-empty `meta` replaces
   * it, and an empty `{}` explicitly clears it to `undefined`.
   */
  readonly meta?: OptionPageMeta | undefined;
}

/** The stable controls one binding's consumer is handed. */
export interface OptionControls {
  readonly loadMore: () => void;
  readonly reload: () => void;
  /**
   * Publishes the reader's search text for this binding.
   *
   * The edit takes effect immediately: the pages that answered the previous query are dropped
   * and the request in flight is aborted, so a response for a superseded query paints nothing.
   * The loader itself is asked once the text has settled, and two edits that trim to one query
   * are one search.
   */
  readonly search: (query: string) => void;
}

const EMPTY_ITEMS: readonly OptionItem[] = Object.freeze([]);
const EMPTY_DOMAINS: OptionDomains = new Map();

const EMPTY_STATE: OptionPageState = Object.freeze({
  items: EMPTY_ITEMS,
  offered: EMPTY_ITEMS,
  loading: false,
  resolved: false,
  error: undefined,
  hasMore: false,
  cursor: null,
  domainComplete: false,
});

interface Entry {
  readonly key: string;
  readonly fieldId: string;
  readonly rowKey?: string | number;
  readonly port: CancellationPort;
  basis: OptionBasis | undefined;
  pageSize: number;
  /** The reader's search text this binding's pages answer, already normalised. */
  query: string;
  items: readonly OptionItem[];
  /** Everything this basis has offered, including items a later query no longer paints. */
  evidence: readonly OptionItem[];
  /** The canonical text of every value in `evidence`, so a page's codes are matched once. */
  offeredKeys: Set<string>;
  /** Whether a page of this basis has resolved; a loaded empty page is a domain offering none. */
  loaded: boolean;
  /**
   * Whether the source has answered for this basis at all.
   *
   * It survives a query, because a query narrows the window onto a domain the source has already
   * answered: a search in flight must not turn an answered "this source offers nothing" into an
   * unanswered question, which would let a refused value look eligible for as long as the reader
   * types.
   */
  answered: boolean;
  /** Whether `evidence` is known to exhaust this basis's domain; monotonic until the basis resets. */
  complete: boolean;
  /** The frozen domain derivation reads; rebuilt when evidence or completeness moves. */
  domain: OptionDomain | undefined;
  loading: boolean;
  error: Error | undefined;
  nextCursor: string | null;
  /** The metadata the last resolved page stated; cleared with the pages it answered for. */
  meta: OptionPageMeta | undefined;
  signal: CancellationSignal | undefined;
  /** Releases the wait; `undefined` once the wait has ended or been cancelled. */
  stopWaiting: (() => void) | undefined;
  subscribers: number;
  state: OptionPageState | undefined;
  controls: OptionControls | undefined;
}

/**
 * The page machine: one bounded, cancellable page list per array row or top-level field.
 *
 * The engine stores no option state, so everything a loaded domain needs lives here: the pages,
 * the cursor, the error and the one signal that decides staleness. `begin()` on the binding's
 * cancellation port cancels the previous request before returning, so a response that arrives
 * after a newer request began — or after unmount — commits nothing on either arm.
 */
export class OptionPages {
  private readonly loaders: Readonly<Record<string, OptionLoader>>;
  private readonly createPort: () => CancellationPort;
  private readonly defer: QueryDefer | undefined;
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<() => void>();
  private domainsCache: OptionDomains | undefined;
  private unmounted = false;

  constructor(
    loaders: Readonly<Record<string, OptionLoader>>,
    createPort: () => CancellationPort,
    defer?: QueryDefer,
  ) {
    this.loaders = { ...loaders };
    this.createPort = createPort;
    this.defer = defer;
  }

  /** One binding's current page state; the same object until a fact it states changes. */
  stateOf(key: string): OptionPageState {
    const entry = this.entries.get(key);
    if (entry === undefined) return EMPTY_STATE;
    entry.state ??= Object.freeze({
      items: entry.items,
      offered: entry.evidence,
      loading: entry.loading,
      resolved: entry.loaded,
      error: entry.error,
      hasMore: entry.nextCursor !== null,
      cursor: entry.nextCursor,
      domainComplete: entry.complete,
      ...(entry.meta === undefined ? {} : { meta: entry.meta }),
    });
    return entry.state;
  }

  /** Registers a listener for every page-list change; the returned release is idempotent. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  /** Registers a consumer of one binding; the release cancels and evicts when it was the last. */
  retain(key: string, fieldId: string, rowKey: string | number | undefined): () => void {
    const entry = this.entryFor(key, fieldId, rowKey);
    entry.subscribers += 1;
    return (): void => {
      entry.subscribers -= 1;
      if (entry.subscribers > 0) return;
      this.cancelWaiting(entry);
      entry.signal?.abort();
      this.entries.delete(key);
      this.domainsCache = undefined;
      this.notify();
    };
  }

  /**
   * Keys one binding's pages by the basis they were loaded for, starting a load when it moved.
   *
   * A dependency the access answer withholds makes the basis unreadable: the pages are dropped
   * and no request is made, because a stale domain must never stand in for a value this device
   * may not read.
   *
   * A query edit is not this door's work: `search` has already dropped the pages that answered
   * the previous text and scheduled the one request for the new text, so a render that follows
   * an edit only records the basis it will be asked with. Every other member still starts its
   * load at once.
   */
  ensure(key: string, basis: OptionBasis, pageSize: number): void {
    assertValidPageSize(pageSize, 'pageSize');
    const entry = this.entryFor(key, basis.fieldId, basis.rowKey);
    if (
      entry.basis?.signature === basis.signature &&
      entry.basis.readable === basis.readable &&
      entry.pageSize === pageSize
    ) {
      return;
    }
    entry.basis = basis;
    entry.pageSize = pageSize;
    // A basis-driven retry keeps the previous failure on screen until this request settles, so a
    // keystroke cannot unmount and re-insert the same alert. A basis that is not readable starts
    // no request, so no failure survives it.
    this.resetBasis(entry, basis.readable);
    this.notify();
    // StrictMode can replay a child's effect before the provider's remount effect. Record the
    // basis now; `mount()` starts that pending list as soon as the session is live again.
    if (!basis.readable || this.unmounted) return;
    this.load(entry, null);
  }

  /**
   * Publishes the reader's search text, dropping the pages that answered the previous query.
   *
   * The edit lands at once and only the request waits: the aborted signal is what keeps a page
   * that resolves after the edit from painting, and the pages are cleared so nothing states a
   * match for text the reader has already changed. Two edits that trim to one query are one
   * search, so surrounding whitespace never reaches a loader twice.
   */
  search(key: string, text: string): void {
    const entry = this.entries.get(key);
    if (entry === undefined) return;
    const query = normaliseOptionQuery(text);
    if (entry.query === query) return;
    const answers = !this.unmounted && entry.basis !== undefined && entry.basis.readable;
    const defer = this.defer;
    if (defer === undefined) {
      // Searching without the clock would issue one request per edit rather than one per settled
      // query. Refuse the missing host capability before moving the pages or asking the loader.
      throw new Error(
        "option search requires FormProvider's `defer` timer so the loader call can wait 250 ms",
      );
    }
    entry.query = query;
    this.clearPages(entry, true);
    this.cancelWaiting(entry);
    if (answers && defer !== undefined) {
      // The pages are gone and this binding is loading from the edit, which is the state the
      // control paints as busy: the request that answers the text is scheduled, not yet started.
      entry.loading = true;
      entry.stopWaiting = defer(() => {
        entry.stopWaiting = undefined;
        if (this.unmounted || entry.basis === undefined || !entry.basis.readable) {
          entry.loading = false;
          this.invalidate(entry);
          this.notify();
          return;
        }
        this.load(entry, null);
      }, OPTION_QUERY_DEBOUNCE_MS);
    }
    this.invalidate(entry);
    this.notify();
  }

  /** The stable controls one binding's consumers receive. */
  controls(key: string): OptionControls {
    const entry = this.entries.get(key);
    if (entry?.controls !== undefined) return entry.controls;
    const controls: OptionControls = Object.freeze({
      loadMore: (): void => this.loadMore(key),
      reload: (): void => this.reload(key),
      search: (query: string): void => this.search(key, query),
    });
    if (entry !== undefined) entry.controls = controls;
    return controls;
  }

  /** Whether any binding currently has a retained or loaded entry in the page machine. */
  hasEntries(): boolean {
    return this.entries.size > 0;
  }

  /** The domain every offered binding states, keyed by binding key; eligibility reads this. */
  domains(): OptionDomains {
    this.domainsCache ??= new Map(
      [...this.entries].flatMap(([key, entry]) => {
        // A page is one window on the source, so the domain is everything the pages for this
        // basis have offered together with whether that evidence exhausts the domain. A query
        // narrows what is painted, never what is offered, and a reader's search cannot make the
        // value they hold ineligible. A resolved empty page is an answer like any other, while a
        // binding the source has not answered yet decides nothing.
        return entry.domain === undefined ? [] : [[key, entry.domain] as const];
      }),
    );
    return this.domainsCache;
  }

  /**
   * Pure projection of currently loaded domains whose stored basis satisfies `basisMatches`.
   *
   * Mutates no entries, aborts no requests, and writes no caches, so render-phase `preview()` and
   * side-effect-free `propose()` stay safe under React Concurrent rendering and StrictMode.
   */
  domainsFor(basisMatches: (entry: OptionEntryBasis) => boolean): OptionDomains {
    if (this.entries.size === 0) return this.domainsCache ?? EMPTY_DOMAINS;
    if (this.domainsCache !== undefined && this.domainsCache.size === 0) return this.domainsCache;
    let allMatch = true;
    const kept: (readonly [string, OptionDomain])[] = [];
    for (const [key, entry] of this.entries) {
      const domain = entry.domain;
      if (domain === undefined) continue;
      if (entry.basis !== undefined && basisMatches(this.entryBasisOf(entry, entry.basis))) {
        kept.push([key, domain] as const);
      } else {
        allMatch = false;
      }
    }
    if (allMatch && this.domainsCache !== undefined) return this.domainsCache;
    return kept.length === 0 ? EMPTY_DOMAINS : new Map(kept);
  }

  /**
   * Resets every retained entry whose stored basis no longer satisfies `basisMatches` in place.
   *
   * Preserves live `retain()` registrations, ports, and stable controls while aborting stale
   * in-flight requests and dropping superseded evidence. Clears `domainsCache` when any entry was
   * reset and returns the surviving domains without notifying listeners synchronously.
   */
  reconcile(basisMatches: (entry: OptionEntryBasis) => boolean): OptionDomains {
    let changed = false;
    for (const entry of this.entries.values()) {
      if (entry.basis === undefined) continue;
      if (basisMatches(this.entryBasisOf(entry, entry.basis))) continue;
      // Preserve `entry.query` and `entry.error` across in-session basis moves so the reader's
      // search text survives and an already-displayed failure stays mounted while the retry loads
      // rather than unmounting and re-announcing on every keystroke; `ensure()` clears the failure
      // if the next basis is unreadable, and `resetSession()` clears both for a new session.
      this.resetEntryInPlace(entry, 'basis');
      changed = true;
    }
    if (changed) {
      this.domainsCache = undefined;
    }
    return this.domains();
  }

  /**
   * Retires every loaded domain, cancels debounce timers, and aborts in-flight requests in place.
   *
   * Preserves live `retain()` registrations, cancellation ports, and control identities so mounted
   * pickers reload cleanly once the caller publishes the reset session and calls `notifyAll()`.
   * Does not notify listeners synchronously so callers never re-enter `optionDomainChanged()`
   * while opening the new session engine.
   */
  resetSession(): boolean {
    if (this.entries.size === 0) {
      this.domainsCache = undefined;
      return false;
    }
    for (const entry of this.entries.values()) {
      this.resetEntryInPlace(entry, 'session');
    }
    this.domainsCache = undefined;
    return true;
  }

  /** Notifies all page listeners after the store has finished publishing a session transition. */
  notifyAll(): void {
    this.notify();
  }

  /** Resumes after a remount, including a child effect that recorded its basis while unmounted. */
  mount(): void {
    this.unmounted = false;
    for (const entry of this.entries.values()) {
      if (entry.basis?.readable === true && !entry.loaded && !entry.loading) {
        this.load(entry, null);
      }
    }
  }

  /** Cancels every in-flight request; the page lists stay readable for a remount. */
  cancelAll(): void {
    for (const entry of this.entries.values()) {
      this.cancelWaiting(entry);
      entry.signal?.abort();
    }
  }

  /** Drops every entry; a provider that unmounts publishes nothing afterwards. */
  unmount(): void {
    this.unmounted = true;
    this.cancelAll();
    this.entries.clear();
    // Listeners stay registered: a StrictMode remount resumes the same session, and the store's
    // own domain observer must survive it.
    this.domainsCache = undefined;
  }

  private entryFor(keyValue: string, fieldId: string, rowKey: string | number | undefined): Entry {
    const existing = this.entries.get(keyValue);
    if (existing !== undefined) return existing;
    const entry: Entry = {
      key: keyValue,
      fieldId,
      ...(rowKey === undefined ? {} : { rowKey }),
      port: this.createPort(),
      basis: undefined,
      pageSize: 0,
      query: '',
      items: EMPTY_ITEMS,
      evidence: EMPTY_ITEMS,
      offeredKeys: new Set(),
      loaded: false,
      answered: false,
      complete: false,
      domain: undefined,
      loading: false,
      error: undefined,
      nextCursor: null,
      meta: undefined,
      signal: undefined,
      stopWaiting: undefined,
      subscribers: 0,
      state: undefined,
      controls: undefined,
    };
    this.entries.set(keyValue, entry);
    return entry;
  }

  private loadMore(keyValue: string): void {
    const entry = this.entries.get(keyValue);
    if (entry === undefined || entry.loading || entry.nextCursor === null) return;
    if (entry.basis === undefined || !entry.basis.readable) return;
    this.load(entry, entry.nextCursor);
  }

  private reload(keyValue: string): void {
    const entry = this.entries.get(keyValue);
    if (entry?.basis === undefined || !entry.basis.readable) return;
    // A manual reload is a new request the user asked for; its failure is a new announcement.
    this.resetBasis(entry, false);
    this.notify();
    this.load(entry, null);
  }

  /**
   * Drops this binding's pages and everything the pages prove about the domain.
   *
   * The domain evidence is only as good as the basis it was gathered under: a moved dependency,
   * context root, record date or access version makes it a statement about a superseded question,
   * so it goes with the pages.
   */
  private resetBasis(entry: Entry, keepError: boolean): void {
    this.cancelWaiting(entry);
    this.clearPages(entry, keepError);
    const hadDomain = entry.evidence.length > 0 || entry.answered;
    entry.evidence = EMPTY_ITEMS;
    entry.offeredKeys.clear();
    entry.answered = false;
    entry.complete = false;
    entry.domain = undefined;
    // Only invalidate the cached domain map when this entry actually contributed to it; an
    // already-empty entry starting a fresh load after reset or reconcile changes no domain.
    if (hadDomain) this.domainsCache = undefined;
  }

  /**
   * Resets one entry's session-bound state in place while preserving its registration and controls.
   *
   * `retain()` closes over the `Entry` object and its subscriber count, so replacing or deleting
   * map entries during reset or reconciliation would corrupt refcounts and control identities.
   */
  private resetEntryInPlace(entry: Entry, scope: 'basis' | 'session'): void {
    this.resetBasis(entry, scope === 'basis');
    entry.basis = undefined;
    if (scope === 'session') entry.query = '';
  }

  private entryBasisOf(entry: Entry, basis: OptionBasis): OptionEntryBasis {
    return {
      key: entry.key,
      fieldId: entry.fieldId,
      ...(entry.rowKey === undefined ? {} : { rowKey: entry.rowKey }),
      basis,
    };
  }

  /** Drops the painted pages and aborts the request that would replace them, evidence excepted. */
  private clearPages(entry: Entry, keepError: boolean): void {
    entry.signal?.abort();
    entry.signal = undefined;
    entry.items = EMPTY_ITEMS;
    entry.loaded = false;
    entry.loading = false;
    if (!keepError) entry.error = undefined;
    entry.nextCursor = null;
    // The metadata answered for the dropped pages, so it is dropped with them: an unreadable
    // basis, a moved basis, a search reset or a reload states nothing until a page answers.
    entry.meta = undefined;
    this.invalidate(entry);
  }

  /** Stops a query waiting out the debounce; the text itself stays published. */
  private cancelWaiting(entry: Entry): void {
    entry.stopWaiting?.();
    entry.stopWaiting = undefined;
  }

  private load(entry: Entry, cursor: string | null): void {
    if (this.unmounted || entry.basis === undefined) return;
    const loader = Object.hasOwn(this.loaders, entry.basis.sourceId)
      ? this.loaders[entry.basis.sourceId]
      : undefined;
    if (loader === undefined) {
      entry.loading = false;
      entry.error = new Error(
        `no option loader is registered for source ${JSON.stringify(entry.basis.sourceId)}`,
      );
      this.invalidate(entry);
      this.notify();
      return;
    }
    // `begin()` cancels the previous request for this binding before it hands out the next
    // signal, so the signal alone answers "is this response stale?".
    const signal = entry.port.begin();
    entry.signal = signal;
    entry.loading = true;
    // The previous failure stays stated until this request settles: unmounting the alert and
    // re-inserting the same text announces it again on a keystroke that changed no failure.
    this.invalidate(entry);
    this.notify();
    const request: OptionRequest = {
      sourceId: entry.basis.sourceId,
      fieldId: entry.fieldId,
      ...(entry.rowKey === undefined ? {} : { rowKey: entry.rowKey }),
      dependsOn: entry.basis.dependsOn,
      context: entry.basis.context,
      query: entry.query,
      cursor,
      pageSize: entry.pageSize,
      signal,
      // Kept as the deprecated alias for one release so existing loaders still find the
      // platform signal beside the portable cancellation channel.
      // oxlint-disable-next-line typescript/no-deprecated -- deprecated alias is populated for one release
      ...(signal.abortSignal === undefined ? {} : { abortSignal: signal.abortSignal }),
    };
    // A loader that throws synchronously is a failure too, so it is started through the promise
    // chain rather than beside it.
    void Promise.resolve()
      .then(() => (signal.aborted ? undefined : loader(request)))
      .then(
        (page) => {
          if (signal.aborted || page === undefined) return;
          const checked = pageOf(page, entry.pageSize);
          if (checked.kind === 'refused') {
            entry.loading = false;
            entry.error = new Error(checked.detail);
            entry.nextCursor = null;
            entry.signal = undefined;
            this.invalidate(entry);
            this.notify();
            return;
          }
          entry.loading = false;
          entry.error = undefined;
          const previousComplete = entry.complete;
          const previousEvidence = entry.evidence;
          entry.items =
            cursor === null
              ? checked.page.items
              : Object.freeze([...entry.items, ...checked.page.items]);
          entry.loaded = true;
          entry.answered = true;
          entry.nextCursor = checked.page.nextCursor;
          // Completeness is monotonic for one basis: once true it survives later searches and
          // explicit false pages until the basis or evidence resets. Only an unfiltered page
          // promotes by inference, and a filtered page promotes only when the host states it.
          if (
            (entry.query === '' &&
              (checked.page.domainComplete ?? checked.page.nextCursor === null)) ||
            (entry.query !== '' && checked.page.domainComplete === true)
          ) {
            entry.complete = true;
          }
          // Metadata is sticky across `loadMore()` within one basis/query: an omitted `meta` on
          // an appended page preserves the prior response's metadata, a non-empty `meta` replaces
          // it, and `{}` clears it. On an initial page (`cursor === null`), absent or `{}` means
          // no metadata.
          if (cursor === null) {
            entry.meta =
              checked.page.meta === undefined || Object.keys(checked.page.meta).length === 0
                ? undefined
                : checked.page.meta;
          } else if (checked.page.meta !== undefined) {
            entry.meta =
              Object.keys(checked.page.meta).length === 0 ? undefined : checked.page.meta;
          }
          entry.signal = undefined;
          this.offer(entry, checked.page.items);
          if (
            entry.domain === undefined ||
            entry.evidence !== previousEvidence ||
            entry.complete !== previousComplete
          ) {
            entry.domain = Object.freeze({ items: entry.evidence, complete: entry.complete });
          }
          // A page answers for the domain even when it offers nothing, and a resolved empty page
          // is that answer: the map is rebuilt whether or not an item joined the evidence.
          this.domainsCache = undefined;
          this.invalidate(entry);
          this.notify();
        },
        (cause: unknown) => {
          // A rejected request on an aborted signal is the cancellation succeeding, not a
          // failure the host must show or the console must report.
          if (signal.aborted) return;
          entry.loading = false;
          entry.error =
            cause instanceof Error
              ? cause
              : new Error('the option source rejected without an error', { cause });
          entry.nextCursor = null;
          entry.signal = undefined;
          this.invalidate(entry);
          this.notify();
        },
      );
  }

  /**
   * Adds what a page offered to the domain this basis states, a repeated code taking the answer
   * the newest page gives.
   *
   * A page is a window on the source rather than the whole of it, so an item the reader has
   * already seen keeps answering eligibility after a query stops painting it. Each value keeps
   * the position it was first offered at, so the domain a control reads does not reorder itself
   * as pages arrive.
   */
  private offer(entry: Entry, items: readonly OptionItem[]): void {
    if (items.length === 0) return;
    const added: OptionItem[] = [];
    const addedIndex = new Map<string, number>();
    const repeated = new Map<string, OptionItem>();
    for (const item of items) {
      const key = canonicalizeRestricted(item.value);
      const addedAt = addedIndex.get(key);
      if (addedAt !== undefined) {
        // A later duplicate in the same page replaces the newly added entry at its first-seen
        // position so `offered` exposes the latest item data.
        added[addedAt] = item;
        continue;
      }
      // A code a later page repeats takes the newest answer; the domain keeps the position the
      // value was first offered at.
      if (entry.offeredKeys.has(key)) {
        repeated.set(key, item);
      } else {
        addedIndex.set(key, added.length);
        added.push(item);
        entry.offeredKeys.add(key);
      }
    }
    if (repeated.size === 0) {
      entry.evidence = Object.freeze([...entry.evidence, ...added]);
      return;
    }
    const replaced = entry.evidence.map((item) => {
      const key = canonicalizeRestricted(item.value);
      return repeated.get(key) ?? item;
    });
    entry.evidence = Object.freeze([...replaced, ...added]);
  }

  private invalidate(entry: Entry): void {
    entry.state = undefined;
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

/** A page the host returned, validated at the boundary so a malformed one fails loudly. */
type CheckedPage =
  | { readonly kind: 'ok'; readonly page: OptionPage }
  | { readonly kind: 'refused'; readonly detail: string };

function pageOf(value: unknown, pageSize: number): CheckedPage {
  if (!isRecord(value)) {
    return { kind: 'refused', detail: 'an option loader must resolve to an option page' };
  }
  const items = value['items'];
  const nextCursor = value['nextCursor'];
  if (!Array.isArray(items)) {
    return { kind: 'refused', detail: 'an option page must carry an items array' };
  }
  if (items.length > pageSize) {
    return {
      kind: 'refused',
      detail: `an option page carries more items than the requested page size of ${String(pageSize)}`,
    };
  }
  if (nextCursor !== null && typeof nextCursor !== 'string') {
    return {
      kind: 'refused',
      detail: 'an option page states `nextCursor` as a string or null',
    };
  }
  const domainComplete = value['domainComplete'];
  if (domainComplete !== undefined && typeof domainComplete !== 'boolean') {
    return {
      kind: 'refused',
      detail: 'an option page states `domainComplete` as a boolean when it states it',
    };
  }
  if (domainComplete === true && nextCursor !== null) {
    return {
      kind: 'refused',
      detail: 'an option page cannot state `domainComplete: true` with a non-null `nextCursor`',
    };
  }
  const checked = optionItemsOf(items);
  if (checked.kind === 'refused') return checked;
  const meta = pageMetaOf(value['meta']);
  if (meta.kind === 'refused') {
    return {
      kind: 'refused',
      detail: 'an option page states `meta` as a record of wire values when it states it',
    };
  }
  return {
    kind: 'ok',
    page: {
      items: checked.items,
      nextCursor,
      ...(domainComplete === undefined ? {} : { domainComplete }),
      ...(meta.kind === 'absent' ? {} : { meta: meta.meta }),
    },
  };
}

/** One page's metadata: absent, a private canonical copy, or a shape the page may not carry. */
type PageMetaReadout =
  | { readonly kind: 'absent' }
  | { readonly kind: 'refused' }
  | { readonly kind: 'meta'; readonly meta: OptionPageMeta };

/**
 * Reads one page's metadata, or refuses a value that is not a canonical wire record.
 *
 * The values are the host's own per-response payload and are only carried, not interpreted, so
 * the whole guarantee is that the stored metadata is a deep, frozen copy: the store outlives
 * the response, and a later mutation of the host's record must not change what a snapshot
 * states. The wire guard also refuses a custom prototype, an own accessor, a cycle, a sparse
 * list and any non-wire leaf before a member is read, so a hostile getter is never invoked.
 */
function pageMetaOf(raw: unknown): PageMetaReadout {
  if (raw === undefined) return { kind: 'absent' };
  if (!isRecord(raw) || !isWireValue(raw)) return { kind: 'refused' };
  const copy: Record<string, WireValue> = {};
  for (const [key, member] of Object.entries(raw)) {
    const copied = copyOptionValue(member);
    if (copied === undefined) return { kind: 'refused' };
    setOwn(copy, key, copied);
  }
  return { kind: 'meta', meta: Object.freeze(copy) };
}

/**
 * The page's items, as the host's loader typed them.
 *
 * The loader runs host code compiled against `OptionLoader`, so an item's `value` is already
 * the field's wire type; what a JavaScript host can still get wrong is the page's shape, which
 * the caller checks. The label key is checked here because a renderer would otherwise show
 * `undefined` where a message key belongs.
 */
function optionItemsOf(items: readonly unknown[]):
  | { readonly kind: 'ok'; readonly items: readonly OptionItem[] }
  | {
      readonly kind: 'refused';
      readonly detail: string;
    } {
  const checked: OptionItem[] = [];
  for (const raw of items) {
    if (!isRecord(raw) || typeof raw['labelKey'] !== 'string' || !Object.hasOwn(raw, 'value')) {
      return {
        kind: 'refused',
        detail: 'an option page item carries a `value` and a string `labelKey`',
      };
    }
    const deprecated = raw['deprecated'];
    if (deprecated !== undefined && typeof deprecated !== 'boolean') {
      return {
        kind: 'refused',
        detail: 'an option item states `deprecated` as a boolean when it states it',
      };
    }
    // A page answers availability for the codes it holds, `RULES-7.1.5`, so its answer and the
    // sentence that explains it are part of the item rather than decoration: dropping them here
    // would make the domain offer a code the host just said this record may not use.
    const available = raw['available'];
    if (available !== undefined && typeof available !== 'boolean') {
      return {
        kind: 'refused',
        detail: 'an option item states `available` as a boolean when it states it',
      };
    }
    const unavailableMessageKey = raw['unavailableMessageKey'];
    if (unavailableMessageKey !== undefined && typeof unavailableMessageKey !== 'string') {
      return {
        kind: 'refused',
        detail: 'an option item states `unavailableMessageKey` as a string when it states it',
      };
    }
    const unavailableParams = optionParamsOf(raw['unavailableParams']);
    if (unavailableParams.kind === 'refused') {
      return {
        kind: 'refused',
        detail: 'an option item states `unavailableParams` as a record of wire values',
      };
    }
    const value = copyOptionValue(raw['value']);
    if (value === undefined) {
      return {
        kind: 'refused',
        detail: 'an option item’s `value` is a wire value',
      };
    }
    checked.push(
      Object.freeze({
        value,
        labelKey: raw['labelKey'],
        ...(deprecated === true ? { deprecated: true } : {}),
        ...(available === undefined ? {} : { available }),
        ...(unavailableMessageKey === undefined ? {} : { unavailableMessageKey }),
        ...(unavailableParams.kind === 'absent'
          ? {}
          : { unavailableParams: unavailableParams.params }),
      }),
    );
  }
  return { kind: 'ok', items: Object.freeze(checked) };
}

/** One option item's message arguments: absent, a copy, or a shape the page may not carry. */
type OptionParamsReadout =
  | { readonly kind: 'absent' }
  | { readonly kind: 'refused' }
  | { readonly kind: 'params'; readonly params: Readonly<Record<string, WireValue>> };

/** Reads one option item's message arguments, or refuses a value that is not message payload. */
function optionParamsOf(raw: unknown): OptionParamsReadout {
  if (raw === undefined) return { kind: 'absent' };
  if (!isRecord(raw)) return { kind: 'refused' };
  const params: Record<string, WireValue> = {};
  for (const [name, value] of Object.entries(raw)) {
    const copied = copyOptionValue(value);
    if (copied === undefined) return { kind: 'refused' };
    setOwn(params, name, copied);
  }
  return { kind: 'params', params: Object.freeze(params) };
}

/** Stores a member without invoking the legacy `__proto__` setter on a plain object. */
function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

/**
 * A private copy of one option value, or `undefined` when it is not a wire value.
 *
 * The loader is host code and the store outlives the page it was handed, so keeping the
 * caller's object would let a later mutation of their item change a domain the session has
 * already derived. Every other host input crosses the wire reader; this copy is the same
 * guarantee for a value whose field declaration the page machine does not receive. The copy
 * is frozen, so the domain the store publishes cannot be edited in place either.
 */
function copyOptionValue(value: unknown): WireValue | undefined {
  // The loader's answer is untrusted data. Share the runtime's profile walk so a cycle, a sparse
  // list, an accessor or excessive depth is a page refusal rather than a recursive host failure.
  if (!isWireValue(value)) return undefined;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && !Object.is(value, -0) ? value : undefined;
  }
  if (Array.isArray(value)) {
    const items: WireValue[] = [];
    for (const item of value) {
      const copied = copyOptionValue(item);
      if (copied === undefined) return undefined;
      items.push(copied);
    }
    return Object.freeze(items);
  }
  if (isRecord(value)) {
    const copy: Record<string, WireValue> = {};
    for (const [key, member] of Object.entries(value)) {
      const copied = copyOptionValue(member);
      if (copied === undefined) return undefined;
      setOwn(copy, key, copied);
    }
    return Object.freeze(copy);
  }
  return undefined;
}

/**
 * The object one `useAsyncOptions` consumer renders: the page state plus the callbacks.
 *
 * Memoised by the state identity, so the snapshot a subscriber compares is the same object
 * until a page fact, the basis or its readability actually moves.
 */
export interface AsyncOptionList extends OptionPageState, OptionControls {
  /** Whether every declared dependency may be read; false means no page was requested. */
  readonly readable: boolean;
  /**
   * The basis the list is keyed by. It is part of the published value so a dependency, context
   * root, record date or access version moving re-renders the picker even before a page arrives.
   */
  readonly basisSignature: string;
  /**
   * Frozen map of every declared `dependsOn` field's current value for this basis.
   *
   * Preserves referential identity for as long as `basisSignature` holds, even as pages load or
   * append, so a picker effect or memoised child keying on it does not churn.
   */
  readonly dependsOn: Readonly<Record<string, WireValue | undefined>>;
}

const EMPTY_DEPENDS_ON: Readonly<Record<string, WireValue | undefined>> = Object.freeze({});

const COMPOSITE = new WeakMap<OptionPageState, WeakMap<OptionControls, AsyncOptionList>>();
const DEPENDS_ON_BY_CONTROLS = new WeakMap<
  OptionControls,
  {
    readonly basisSignature: string;
    readonly dependsOn: Readonly<Record<string, WireValue | undefined>>;
  }
>();

export function asyncOptionListOf(
  state: OptionPageState,
  controls: OptionControls,
  basisSignature: string,
  readable: boolean,
  dependsOn: Readonly<Record<string, WireValue | undefined>> = EMPTY_DEPENDS_ON,
): AsyncOptionList {
  const prevDeps = DEPENDS_ON_BY_CONTROLS.get(controls);
  let stableDependsOn: Readonly<Record<string, WireValue | undefined>>;
  if (prevDeps !== undefined && prevDeps.basisSignature === basisSignature) {
    stableDependsOn = prevDeps.dependsOn;
  } else {
    stableDependsOn = Object.isFrozen(dependsOn) ? dependsOn : Object.freeze({ ...dependsOn });
    DEPENDS_ON_BY_CONTROLS.set(controls, { basisSignature, dependsOn: stableDependsOn });
  }
  const byControls = COMPOSITE.get(state) ?? new WeakMap<OptionControls, AsyncOptionList>();
  const cached = byControls.get(controls);
  if (
    cached !== undefined &&
    cached.basisSignature === basisSignature &&
    cached.readable === readable &&
    cached.dependsOn === stableDependsOn
  ) {
    return cached;
  }
  const list: AsyncOptionList = Object.freeze({
    ...state,
    ...controls,
    basisSignature,
    readable,
    dependsOn: stableDependsOn,
  });
  byControls.set(controls, list);
  COMPOSITE.set(state, byControls);
  return list;
}

/** The binding key a page list is filed under; one row's pages never answer another's. */
export function optionPageKey(fieldId: string, rowKey: string | number | undefined): string {
  return bindingKey(fieldId, rowKey);
}
