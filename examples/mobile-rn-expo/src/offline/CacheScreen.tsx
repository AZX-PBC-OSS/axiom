import {
  FormProvider,
  seededIdFactory,
  useForm,
  useFormatMessage,
  useLocaleAttributes,
} from '@azx-pbc/axiom-react';
import type { OptionLoader } from '@azx-pbc/axiom-react';
import { assertNever, directionOf, evaluate, toEvaluationRecord } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { admitOfflineArtifact } from '@azx-pbc/axiom-runtime/cache';
import type {
  EnqueueOutcome,
  OfflineRefusal,
  OfflineStore,
  PublishRefusal,
  StoredDraft,
} from '@azx-pbc/axiom-runtime/cache';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { ReactElement, ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  ErrorSummary,
  FormFocusProvider,
  HostActionsContext,
  HostCopyContext,
  RenderedForm,
  hostCopy,
  useNativeTheme,
} from '@azx-pbc/axiom-native';
import type { HostActions, HostCopy, NativeTheme } from '@azx-pbc/axiom-native';
import { FIXTURES } from '../artifacts';
import { sharedFormProps } from '../form-config';
import { readArtifact, readArtifactPin, readTables, readVector } from '../schema';
import type { VectorDocument } from '../schema';
import { openDeviceStore, UnreadableDraftError } from './store';
import type { ClosableOfflineStore } from './store';
import { commitSubmission } from './submit';
import {
  draftIdOf,
  draftRowKeysOf,
  isUsableDraft,
  resumableRowManifest,
  rowIdScope,
  sessionRowManifest,
} from './drafts';
import type { ResumedDraft } from './drafts';

/**
 * A form opened from the device's SQLite cache, not from the bundle it was installed with.
 *
 * The screen publishes the committed fixture into the store on mount (idempotently, so a second
 * visit finds the rows already there), reads the artifact and its datasets back, admits them
 * through `admitOfflineArtifact`, and evaluates the record from the admitted documents. The
 * submit path then seals the report into the same store and queues the submission, which is the
 * three facts an offline host owes: the form opens, the decision is reproducible, and the work
 * survives until a network appears.
 *
 * Saved answers are offered before the form mounts, and the two ways they can fail are answered
 * differently: a store that cannot say whether a draft exists stops the screen with a retry,
 * because opening an empty form would overwrite answers nobody has read, while a draft that was
 * read and cannot seed this version of the form is discarded and reported to the host.
 *
 * A store the host replaces mid-visit is the one case that never costs the reader their work: the
 * mounted provider is the only owner of the answers being typed, so a replacement that cannot
 * open keeps the session, its record and the handle it already serves, and says so in place.
 */

/**
 * A failure the screen reports to its host, never into the reader's copy.
 *
 * A failure that changes what the reader can do paints its localized sentence. Every cause also
 * reaches the host: a store's own error, a close that did not release, or why a draft was passed
 * over.
 */
export interface CacheDiagnostic {
  readonly event:
    | 'open-failed'
    | 'draft-read-failed'
    | 'draft-discarded'
    | 'draft-discard-failed'
    | 'submit-failed'
    | 'close-failed';
  readonly cause: unknown;
}

export interface CacheScreenProps {
  /**
   * Opens the offline store. Defaults to `openDeviceStore` (`expo-sqlite`); tests may supply a
   * boundary double to assert open/close parity and alert rendering without native SQLite.
   */
  readonly openStore?: () => Promise<ClosableOfflineStore>;
  /**
   * Principal authority recorded on every queued `SubmissionEnvelope`, and the scope of the
   * saved answers this screen reads and writes. Defaults to the local device authority when no
   * signed-in principal is supplied by the host.
   */
  readonly principal?: string;
  /**
   * Preferred host locale for loading, failure, draft-choice, and form chrome; falls back to the
   * artifact's `defaultLocale` when omitted.
   */
  readonly locale?: string;
  /** The host's loaders for the option sources its artifacts name, as the bundled form uses. */
  readonly optionSources?: Readonly<Record<string, OptionLoader>>;
  /** The capabilities the host brings, as the bundled form uses them. */
  readonly actions?: HostActions;
  /** Where the screen reports what it could not use, for the host's own diagnostics. */
  readonly onDiagnostic?: (diagnostic: CacheDiagnostic) => void;
}

const DEFAULT_CACHE_PRINCIPAL = 'device:local';

/** No capabilities, for the mounts that supply none: one identity, so no control re-renders. */
const NO_HOST_ACTIONS: HostActions = {};

function resolvePrincipal(principal: string | undefined): string {
  if (principal === undefined) return DEFAULT_CACHE_PRINCIPAL;
  const trimmed = principal.trim();
  return trimmed === '' ? DEFAULT_CACHE_PRINCIPAL : trimmed;
}

/** Why the screen carries no form, or no replacement for the one it carries. */
type CacheFailure =
  | { readonly kind: 'open' }
  | { readonly kind: 'draft-read' }
  | { readonly kind: 'publish'; readonly refusal: PublishRefusal }
  | { readonly kind: 'admission'; readonly refusal: OfflineRefusal };

type CachedState =
  | { readonly kind: 'loading' }
  | {
      readonly kind: 'failed';
      readonly failure: CacheFailure;
      readonly artifactLocale: string | undefined;
    }
  | {
      readonly kind: 'ready';
      readonly artifact: CompiledSchema;
      readonly artifactSha256: string;
      readonly store: ClosableOfflineStore;
      /** The opener this handle belongs to; a changed prop makes the old handle unwritable. */
      readonly openStore: () => Promise<ClosableOfflineStore>;
      readonly lookup: MemoryLookupStore;
      readonly initialValues: Readonly<Record<string, WireValue>>;
      readonly draft: ResumedDraft | undefined;
      readonly choice: 'pending' | 'draft' | 'fresh';
      readonly draftId: string;
      readonly vector: VectorDocument;
      /**
       * The replacement store that did not get as far as taking over, while this session keeps
       * serving the handle it opened. The reader is told, and `openStore` still names the opener
       * that does not match this session until an attempt succeeds.
       */
      readonly replacement: CacheFailure | undefined;
    };

/** The record an artifact starts from, read through the runtime's own wire boundary. */
function initialValuesOf(
  artifact: CompiledSchema,
  values: Readonly<Record<string, unknown>>,
): Readonly<Record<string, WireValue>> {
  return toEvaluationRecord(artifact, values);
}

/**
 * What the device's saved answers offered, and whether the screen may open without them.
 *
 * `unreadable` is the store failing to answer: the answers may well be there, so the screen says
 * so and offers a retry rather than opening a form that would overwrite them. `unusable` is a
 * draft that was read and cannot seed this form, which is the one case where starting fresh is
 * the safe answer and the host is told what was dropped.
 */
type DraftRead =
  | { readonly kind: 'absent' }
  | { readonly kind: 'resumed'; readonly draft: ResumedDraft }
  | { readonly kind: 'unusable'; readonly cause: unknown }
  | { readonly kind: 'unreadable'; readonly cause: unknown };

async function readSavedDraft(
  store: OfflineStore,
  artifact: CompiledSchema,
  draftId: string,
): Promise<DraftRead> {
  let saved: StoredDraft | undefined;
  try {
    saved = await store.readDraft(draftId);
  } catch (error) {
    // A draft whose bytes this build cannot read was still read: retrying the same row can only
    // find the same bytes. Every other rejection is a store that could not answer, and that one
    // may be holding a person's work behind a lock or a broken connection.
    return error instanceof UnreadableDraftError
      ? { kind: 'unusable', cause: error }
      : { kind: 'unreadable', cause: error };
  }
  if (saved === undefined) return { kind: 'absent' };
  if (!isUsableDraft(saved, artifact.schemaId, artifact.schemaVersion)) {
    // The diagnostic an operator reads names which of the two reasons it was, because they call
    // for different answers: a stale record is a build that moved on, an empty one is nothing
    // lost.
    return {
      kind: 'unusable',
      cause:
        saved.schemaId === artifact.schemaId && saved.schemaVersion === artifact.schemaVersion
          ? 'the saved answers hold no value to resume'
          : `the saved answers are recorded for schema ${saved.schemaId} version ${String(saved.schemaVersion)} and this form is schema ${artifact.schemaId} version ${String(artifact.schemaVersion)}`,
    };
  }
  try {
    const values = initialValuesOf(artifact, saved.values);
    return {
      kind: 'resumed',
      draft: { values, rowKeys: saved.rowKeys, updatedAt: saved.updatedAt },
    };
  } catch (error) {
    return { kind: 'unusable', cause: error };
  }
}

/** The committed fixture this screen caches; it resolves one table, so the dataset path runs. */
const CACHED_FIXTURE = 'scheduling';

export default function CacheScreen({
  openStore = openDeviceStore,
  principal,
  locale: hostLocale,
  optionSources,
  actions = NO_HOST_ACTIONS,
  onDiagnostic,
}: CacheScreenProps = {}): ReactElement {
  const [attempt, setAttempt] = useState(0);
  const resolvedPrincipal = resolvePrincipal(principal);
  const retry = useCallback((): void => {
    setAttempt((current) => current + 1);
  }, []);
  return (
    <CacheSession
      // A principal change is a new trust context, not a live prop of the old form: remount so
      // the previous principal's answers cannot stay visible or submittable while this one opens.
      key={`${attempt}:${resolvedPrincipal}`}
      openStore={openStore}
      principal={resolvedPrincipal}
      locale={hostLocale}
      optionSources={optionSources}
      actions={actions}
      onDiagnostic={onDiagnostic}
      onRetry={retry}
    />
  );
}

/** One open attempt's cancellation flag, set when the attempt that supersedes it starts. */
interface OpenAttempt {
  cancelled: boolean;
}

/** The cached session; a full-screen retry remounts it, while a replacement retries in place. */
function CacheSession({
  openStore,
  principal,
  locale: hostLocale,
  optionSources,
  actions,
  onDiagnostic,
  onRetry,
}: {
  readonly openStore: () => Promise<ClosableOfflineStore>;
  readonly principal: string;
  readonly locale: string | undefined;
  readonly optionSources: Readonly<Record<string, OptionLoader>> | undefined;
  readonly actions: HostActions;
  readonly onDiagnostic: ((diagnostic: CacheDiagnostic) => void) | undefined;
  readonly onRetry: () => void;
}): ReactElement {
  const [state, setState] = useState<CachedState>({ kind: 'loading' });
  // The store this session serves, and the only place its handle is released. It is a ref rather
  // than only a member of `state` because the opener's continuations and the unmount cleanup read
  // it, and it stays put until a replacement is ready: the mounted provider is the only owner of
  // the answers being typed, so a replacement that fails must not close the handle behind them.
  const served = useRef<
    { readonly store: ClosableOfflineStore; readonly artifactSha256: string } | undefined
  >(undefined);
  // The attempt in flight. A retry supersedes it, and the effect's cleanup ends it on unmount or a
  // changed opener, so only the latest attempt may take over the session.
  const inFlight = useRef<OpenAttempt | undefined>(undefined);
  // The sink is reported to, never compared: a host that passes a fresh closure each render must
  // not make this screen reopen its store for it.
  const diagnostic = useRef(onDiagnostic);
  useEffect(() => {
    diagnostic.current = onDiagnostic;
  }, [onDiagnostic]);
  const report = useCallback((event: CacheDiagnostic): void => {
    diagnostic.current?.(event);
  }, []);
  // Opener cancellation and session teardown can converge on one shared handle. Release is
  // idempotent by identity, so either owner can finish first without closing the handle twice.
  const released = useRef(new WeakSet<ClosableOfflineStore>());
  const release = useCallback(
    (store: ClosableOfflineStore): void => {
      if (released.current.has(store)) return;
      released.current.add(store);
      void store.close().catch((error: unknown) => {
        report({ event: 'close-failed', cause: error });
      });
    },
    [report],
  );
  // What this session served goes when the session itself does: a retry remounts by key, and a
  // principal change is a new trust context rather than a live prop of the old form.
  useEffect(
    () => () => {
      const handle = served.current;
      served.current = undefined;
      if (handle !== undefined) release(handle.store);
    },
    [release],
  );

  const openIntoSession = useCallback(async (): Promise<void> => {
    const attempt: OpenAttempt = { cancelled: false };
    const superseded = inFlight.current;
    inFlight.current = attempt;
    if (superseded !== undefined) superseded.cancelled = true;
    // The handle this attempt opened, until this session serves it.
    let pending: ClosableOfflineStore | undefined;
    // Releases the handle this attempt opened, unless it returned the handle already served. That
    // one remains the session's handle on failure and is released only when the session releases it.
    const abandon = (): void => {
      const handle = pending;
      pending = undefined;
      if (handle !== undefined && handle !== served.current?.store) release(handle);
    };
    // States the failure; the caller has already told the host its cause. A session that is
    // already serving keeps its form, its record and its store: only the replacement failed, so
    // the reader is told in place and can try again without losing what they typed.
    const fail = (failure: CacheFailure, artifactLocale: string | undefined): void => {
      abandon();
      setState((previous) =>
        previous.kind === 'ready'
          ? { ...previous, replacement: failure }
          : { kind: 'failed', failure, artifactLocale },
      );
    };

    try {
      const source = FIXTURES.find((fixture) => fixture.name === CACHED_FIXTURE);
      if (source === undefined) throw new Error(`no ${CACHED_FIXTURE} fixture is bundled`);
      const artifact = readArtifact(source.artifact, `${source.name}/artifact.json`);
      const expectedSha256 = readArtifactPin(source.pin, `${source.name}/fixture.json`);
      const tables = readTables(source.tables, `${source.name}/dataset.json`);
      const vector = readVector(source.vector, `${source.name}/vector.json`);
      const store = await openStore();
      pending = store;
      if (attempt.cancelled) {
        abandon();
        return;
      }

      // Idempotent on the bytes: a second visit finds the rows and writes nothing.
      const published = await store.publish({
        artifact,
        expectedSha256,
        datasets: tables,
      });
      if (attempt.cancelled) {
        abandon();
        return;
      }
      if (published.kind === 'refused') {
        fail({ kind: 'publish', refusal: published }, artifact.defaultLocale);
        return;
      }

      const pin = {
        artifactId: artifact.schemaId,
        artifactVersion: artifact.schemaVersion,
        sha256: expectedSha256,
      };
      const stored = await store.readArtifact(pin);
      if (attempt.cancelled) {
        abandon();
        return;
      }
      if (stored === undefined) throw new Error('the artifact was published but not found');
      const datasets = await store.readDatasets(
        (stored.document.datasets ?? []).map((ref) => ({
          tableId: ref.tableId,
          tableVersion: ref.tableVersion,
          sha256: ref.sha256,
        })),
      );
      if (attempt.cancelled) {
        abandon();
        return;
      }
      const admission = admitOfflineArtifact({
        artifact: stored.document,
        expectedSha256: stored.sha256,
        tables: datasets.map((dataset) => dataset.document),
        recordDate: vector.env.recordDate,
      });
      if (admission.kind === 'refused') {
        fail({ kind: 'admission', refusal: admission }, stored.document.defaultLocale);
        return;
      }
      const draftId = draftIdOf(stored.document.schemaId, principal);
      // A replacement for the same bytes has nothing to ask: the provider already holds the
      // record being edited, and a startup read could only offer to replace it.
      const read =
        served.current?.artifactSha256 === stored.sha256
          ? undefined
          : await readSavedDraft(store, stored.document, draftId);
      if (attempt.cancelled) {
        abandon();
        return;
      }
      if (read?.kind === 'unreadable') {
        report({ event: 'draft-read-failed', cause: read.cause });
        fail({ kind: 'draft-read' }, stored.document.defaultLocale);
        return;
      }
      if (read?.kind === 'unusable') {
        report({ event: 'draft-discarded', cause: read.cause });
      }
      const draft = read?.kind === 'resumed' ? read.draft : undefined;
      const lookup = new MemoryLookupStore(datasets.map((dataset) => dataset.document));
      // This attempt's store takes over, and the one it supersedes is released only now that
      // its replacement holds everything the session needs. An opener that hands back the same
      // handle twice supersedes nothing.
      const servedUntilNow = served.current;
      served.current = { store, artifactSha256: stored.sha256 };
      pending = undefined;
      if (servedUntilNow !== undefined && servedUntilNow.store !== store) {
        release(servedUntilNow.store);
      }
      setState((previous) => {
        if (previous.kind === 'ready' && previous.artifactSha256 === stored.sha256) {
          // A replacement store returns a fresh object for the same bytes. Keep the live
          // session's artifact and choice: a provider cannot exchange its compiled object, and
          // a fresh draft prompt would discard the record being edited.
          return { ...previous, store, openStore, lookup, vector, replacement: undefined };
        }
        return {
          kind: 'ready',
          artifact: stored.document,
          artifactSha256: stored.sha256,
          store,
          openStore,
          lookup,
          initialValues: initialValuesOf(stored.document, vector.input.values),
          draft,
          choice: draft === undefined ? 'fresh' : 'pending',
          draftId,
          vector,
          replacement: undefined,
        };
      });
    } catch (error) {
      if (attempt.cancelled) {
        abandon();
        return;
      }
      report({ event: 'open-failed', cause: error });
      fail({ kind: 'open' }, undefined);
    }
  }, [openStore, principal, report, release]);

  // The effect starts the attempt and the cleanup ends whichever one is still in flight. The async
  // wrapper is what keeps `react/set-state-in-effect` from reading the attempt's `setState` calls as
  // state written during the effect pass.
  useEffect(() => {
    void (async () => {
      await openIntoSession();
    })();
    return () => {
      const attempt = inFlight.current;
      inFlight.current = undefined;
      if (attempt !== undefined) attempt.cancelled = true;
    };
  }, [openIntoSession]);

  // A replacement that failed gets another attempt without remounting the form: the same opener
  // runs again into the session that is already holding the reader's answers.
  const retryOpen = useCallback((): void => {
    void openIntoSession();
  }, [openIntoSession]);

  // Resolve host chrome consistently with host-first precedence across every screen branch so
  // loading, failure, draft-choice, and ready chrome never flip language mid-visit.
  const chromeLocale =
    state.kind === 'loading'
      ? hostLocale
      : state.kind === 'failed'
        ? (hostLocale ?? state.artifactLocale)
        : (hostLocale ?? state.artifact.defaultLocale);
  const lang = (chromeLocale ?? 'en').replaceAll('_', '-');
  const dir = directionOf(lang);
  const localeProps = { lang, dir };
  const frame = (content: ReactElement): ReactElement => (
    <View {...localeProps} accessibilityLanguage={lang} style={{ direction: dir }}>
      {content}
    </View>
  );

  if (state.kind === 'loading') {
    const copy = hostCopy(chromeLocale);
    return frame(<ThemedText>{copy.cacheLoading()}</ThemedText>);
  }
  if (state.kind === 'failed') {
    const copy = hostCopy(chromeLocale);
    const notice = failureNoticeOf(state.failure, copy);
    return frame(
      <FailureNotice
        testID={notice.testID}
        headline={notice.headline}
        {...(notice.body === undefined ? {} : { body: notice.body })}
        retry={copy.cacheRetry()}
        onRetry={onRetry}
      />,
    );
  }
  const locale = chromeLocale;
  const copy = hostCopy(locale);
  // Derive this from the opener rather than waiting for the effect: a session that has not taken
  // over from the opener it was built with must not write through the handle it holds.
  const storeOpening = state.openStore !== openStore;
  // The form stays mounted under this notice, so the headline says the store could not be
  // reopened rather than that the form could not be opened; the reason the attempt failed is the
  // detail the full-screen failure would have stated.
  const replacement = state.replacement;
  const replacementReason =
    replacement === undefined ? undefined : failureNoticeOf(replacement, copy).body;
  const replacementNotice =
    replacement === undefined ? null : (
      <FailureNotice
        testID="cache-replacement-failure"
        headline={copy.cacheReopenFailed()}
        {...(replacementReason === undefined ? {} : { body: replacementReason })}
        retry={copy.cacheRetry()}
        onRetry={retryOpen}
      />
    );
  if (state.choice === 'pending' && state.draft !== undefined) {
    const draft = state.draft;
    const store = state.store;
    const draftId = state.draftId;
    return frame(
      <>
        {replacementNotice}
        <DraftChoice
          draft={draft}
          locale={locale}
          store={state.store}
          storeOpening={storeOpening}
          onResume={() => {
            setState((previous) =>
              previous.kind === 'ready' ? { ...previous, choice: 'draft' } : previous,
            );
          }}
          onDiscard={async () => {
            let removed: boolean;
            try {
              removed = await store.deleteDraft(draftId);
            } catch (error) {
              report({ event: 'draft-discard-failed', cause: error });
              return false;
            }
            if (!removed) {
              report({
                event: 'draft-discard-failed',
                cause: 'the store held no saved answers under this draft id',
              });
              return false;
            }
            setState((previous) =>
              previous.kind === 'ready' &&
              previous.store === store &&
              previous.openStore === openStore
                ? { ...previous, draft: undefined, choice: 'fresh' }
                : previous,
            );
            return true;
          }}
        />
      </>,
    );
  }
  return frame(
    <>
      {replacementNotice}
      <CachedForm
        state={state}
        principal={principal}
        locale={locale}
        storeOpening={storeOpening}
        optionSources={optionSources}
        actions={actions}
        onDiagnostic={report}
      />
    </>,
  );
}

/** The words one failure states, under the test id its own case is pinned by. */
function failureNoticeOf(
  failure: CacheFailure,
  copy: HostCopy,
): { readonly testID: string; readonly headline: string; readonly body: string | undefined } {
  switch (failure.kind) {
    case 'open':
      return {
        testID: 'cache-failure',
        headline: copy.cacheOpenFailed(),
        body: copy.cacheOpenFailedDetail(),
      };
    case 'draft-read':
      return {
        testID: 'cache-failure:draft-read',
        headline: copy.cacheDraftReadFailed(),
        body: undefined,
      };
    case 'publish':
      return {
        testID: `cache-failure:${failure.refusal.reason}`,
        headline: copy.cacheOpenFailed(),
        body: copy.cachePublishRefusal(failure.refusal),
      };
    case 'admission':
      return {
        testID: `cache-refusal:${failure.refusal.reason}`,
        headline: copy.cacheOffline(),
        body: copy.cacheRefusal(failure.refusal),
      };
    default:
      return assertNever(failure);
  }
}

/**
 * One failure sentence and the way back, wherever the screen states it: over the whole screen
 * when there is nothing left to keep, and above a live form when only its store failed.
 */
function FailureNotice({
  testID,
  headline,
  body,
  retry,
  onRetry,
}: {
  readonly testID: string;
  readonly headline: string;
  /** What the reader can do about it, when the headline does not already say the whole of it. */
  readonly body?: string;
  readonly retry: string;
  readonly onRetry: () => void;
}): ReactElement {
  return (
    <View accessibilityRole="alert" testID={testID}>
      <ThemedText>{headline}</ThemedText>
      {body === undefined ? null : <ThemedText>{body}</ThemedText>}
      <Pressable accessibilityRole="button" accessibilityLabel={retry} onPress={onRetry}>
        <ThemedText>{retry}</ThemedText>
      </Pressable>
    </View>
  );
}

/**
 * The saved-answers choice, offered before the provider mounts so resuming never discards
 * input the person already typed: the form opens exactly once, with the chosen record.
 *
 * A discard the store refused leaves the choice on screen with the reason in the reader's
 * language, because the answers it names are still on the device and the next submit would
 * overwrite them.
 */
function DraftChoice({
  draft,
  locale,
  store,
  storeOpening,
  onResume,
  onDiscard,
}: {
  readonly draft: ResumedDraft;
  readonly locale: string | undefined;
  /** The handle whose saved answers this choice reads and deletes. */
  readonly store: ClosableOfflineStore;
  /** The handle that owns this draft is not writable while its replacement opens. */
  readonly storeOpening: boolean;
  readonly onResume: () => void;
  /** Forgets the saved answers, answering whether they are gone. */
  readonly onDiscard: () => Promise<boolean>;
}): ReactElement {
  const copy = hostCopy(locale);
  // As with submit, an old handle's completion neither locks nor paints its replacement.
  const [discardingStore, setDiscardingStore] = useState<ClosableOfflineStore | undefined>(
    undefined,
  );
  const [discardFailedStore, setDiscardFailedStore] = useState<ClosableOfflineStore | undefined>(
    undefined,
  );
  const unavailable = discardingStore === store || storeOpening;
  const discardFailed = discardFailedStore === store && !storeOpening;
  return (
    <View accessibilityRole="alert">
      <ThemedText>{copy.cacheDraftTitle()}</ThemedText>
      <ThemedText>{copy.cacheDraftBody(draft.updatedAt)}</ThemedText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={copy.cacheDraftResume()}
        accessibilityState={{ disabled: unavailable }}
        disabled={unavailable}
        onPress={() => {
          // The same stale-press guard the discard states: a platform can dispatch a press it
          // painted disabled, and resuming a record whose deletion is in flight is the one answer
          // this choice must not give.
          if (unavailable) return;
          onResume();
        }}
      >
        <ThemedText>{copy.cacheDraftResume()}</ThemedText>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={copy.cacheDraftDiscard()}
        accessibilityState={{ disabled: unavailable }}
        disabled={unavailable}
        onPress={() => {
          if (unavailable) return;
          const discardStore = store;
          setDiscardingStore(discardStore);
          setDiscardFailedStore(undefined);
          void onDiscard().then((removed) => {
            // A discarded draft replaces this choice with the fresh record, so only a failure
            // has an answer to paint here.
            if (removed) return;
            setDiscardingStore((current) => (current === discardStore ? undefined : current));
            setDiscardFailedStore(discardStore);
          });
        }}
      >
        <ThemedText>{copy.cacheDraftDiscard()}</ThemedText>
      </Pressable>
      {discardFailed ? (
        <View accessibilityRole="alert" testID="cache-draft-discard-failure">
          <ThemedText>{copy.cacheDraftDiscardFailed()}</ThemedText>
        </View>
      ) : null}
    </View>
  );
}

function CachedForm({
  state,
  principal,
  locale,
  storeOpening,
  optionSources,
  actions,
  onDiagnostic,
}: {
  readonly state: Extract<CachedState, { kind: 'ready' }>;
  readonly principal: string;
  readonly locale: string | undefined;
  readonly storeOpening: boolean;
  readonly optionSources: Readonly<Record<string, OptionLoader>> | undefined;
  readonly actions: HostActions;
  readonly onDiagnostic: (diagnostic: CacheDiagnostic) => void;
}): ReactElement {
  const resumed = state.choice === 'draft' ? state.draft : undefined;
  const chosenValues = resumed?.values ?? state.initialValues;
  // The saved ids are replayed only where they still reconcile with the resumed record; a
  // manifest the session would refuse is worse than fresh identities.
  const rowManifest =
    resumed === undefined
      ? undefined
      : resumableRowManifest(state.artifact, resumed.values, resumed.rowKeys);
  // Two visits mint under different scopes, so a row added after a resume never takes an id the
  // replayed record already holds.
  const idScope = useMemo(() => rowIdScope(state.artifact.schemaId), [state.artifact.schemaId]);
  const copy = hostCopy(locale);
  const styles = useCacheStyles();
  return (
    <HostActionsContext.Provider value={actions}>
      <HostCopyContext.Provider value={copy}>
        <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
          <FormProvider
            compiled={state.artifact}
            initialValues={chosenValues}
            idFactory={seededIdFactory(idScope)}
            env={{ ...state.vector.env, lookup: state.lookup }}
            {...(rowManifest === undefined ? {} : { rowManifest })}
            {...sharedFormProps({
              artifact: state.artifact,
              vector: state.vector,
              copy,
              ...(optionSources === undefined ? {} : { optionSources }),
            })}
          >
            <CachedBody
              state={state}
              principal={principal}
              locale={locale}
              storeOpening={storeOpening}
              onDiagnostic={onDiagnostic}
            />
          </FormProvider>
        </ScrollView>
      </HostCopyContext.Provider>
    </HostActionsContext.Provider>
  );
}

/**
 * The provider's child, so the message hook reads the session's compiled document rather than a
 * provider it has not reached yet.
 */
function CachedBody({
  state,
  principal,
  locale,
  storeOpening,
  onDiagnostic,
}: {
  readonly state: Extract<CachedState, { kind: 'ready' }>;
  readonly principal: string;
  readonly locale: string | undefined;
  readonly storeOpening: boolean;
  readonly onDiagnostic: (diagnostic: CacheDiagnostic) => void;
}): ReactElement {
  const translate = useFormatMessage(locale);
  const artifactLocale = useLocaleAttributes(locale);
  const styles = useCacheStyles();
  const artifactLocaleProps = { lang: artifactLocale.lang, dir: artifactLocale.dir };
  return (
    <>
      <View
        {...artifactLocaleProps}
        accessibilityLanguage={artifactLocale.lang}
        style={{ direction: artifactLocale.dir }}
      >
        <Text style={styles.heading}>
          {translate(state.artifact.titleKey ?? state.artifact.schemaId)}
        </Text>
      </View>
      <CachedSubmit
        state={state}
        principal={principal}
        locale={locale}
        storeOpening={storeOpening}
        translate={translate}
        onDiagnostic={onDiagnostic}
      />
    </>
  );
}

function CachedSubmit({
  state,
  principal,
  locale,
  storeOpening,
  translate,
  onDiagnostic,
}: {
  readonly state: Extract<CachedState, { kind: 'ready' }>;
  readonly principal: string;
  readonly locale: string | undefined;
  readonly storeOpening: boolean;
  readonly translate: (key: string) => string;
  readonly onDiagnostic: (diagnostic: CacheDiagnostic) => void;
}): ReactElement {
  const copy = hostCopy(locale);
  const form = useForm();
  const styles = useCacheStyles();
  // Submit state belongs to the handle being written. A replacement neither inherits an old
  // operation's lock or outcome, nor lets that operation's settlement clear a newer submit.
  const [submittingStore, setSubmittingStore] = useState<ClosableOfflineStore | undefined>(
    undefined,
  );
  const inFlight = useRef<ClosableOfflineStore | undefined>(undefined);
  const [status, setStatus] = useState<
    | {
        readonly store: ClosableOfflineStore;
        readonly outcome: EnqueueOutcome;
        readonly hash: string;
      }
    | undefined
  >(undefined);
  const [failure, setFailure] = useState<
    { readonly store: ClosableOfflineStore; readonly kind: 'invalid' | 'write' } | undefined
  >(undefined);
  const unavailable = submittingStore === state.store || storeOpening;
  const visibleFailure = failure?.store === state.store && !storeOpening ? failure.kind : undefined;
  const visibleStatus = status?.store === state.store && !storeOpening ? status : undefined;
  return (
    <FormFocusProvider>
      <View>
        <ErrorSummary fields={state.artifact.fields} translate={translate} />
        <RenderedForm
          fields={state.artifact.fields}
          translate={translate}
          {...(locale === undefined ? {} : { locale })}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copy.cacheSubmit()}
          accessibilityState={{ disabled: unavailable }}
          disabled={unavailable}
          onPress={() => {
            const submissionStore = state.store;
            if (inFlight.current === submissionStore || storeOpening) return;
            inFlight.current = submissionStore;
            setSubmittingStore(submissionStore);
            setStatus(undefined);
            setFailure(undefined);
            void form
              .handleSubmit(
                async (values) => {
                  const report = evaluate(
                    state.artifact,
                    { values },
                    { ...state.vector.env, lookup: state.lookup },
                  );
                  const now = new Date().toISOString();
                  // Content-addressed by `reportHash` so resuming and resubmitting identical answers
                  // reconciles against the existing sealed report and queue row instead of minting a
                  // duplicate entry per wall-clock millisecond.
                  const reportId = `report_${state.artifact.schemaId}_${report.reportHash}`;
                  const submissionId = `submission_${encodeURIComponent(state.artifact.schemaId)}_${encodeURIComponent(principal)}_${report.reportHash}`;
                  // The keys travel beside the values: the session's live identity is the only
                  // statement of which row is which, so a row that survived a removal keeps its id
                  // and a row added since carries the id the session minted for it.
                  const rowKeys = draftRowKeysOf(
                    state.artifact,
                    values,
                    sessionRowManifest(
                      state.artifact,
                      (fieldId) => form.getField(fieldId).addressableRows,
                    ),
                  );
                  const queued = await commitSubmission(state.store, {
                    report: {
                      reportId,
                      schemaId: state.artifact.schemaId,
                      schemaVersion: state.artifact.schemaVersion,
                      reportHash: report.reportHash,
                      report,
                      sealedAt: now,
                    },
                    draft: {
                      draftId: state.draftId,
                      schemaId: state.artifact.schemaId,
                      schemaVersion: state.artifact.schemaVersion,
                      values,
                      rowKeys,
                      updatedAt: now,
                    },
                    submission: {
                      submissionId,
                      schemaId: state.artifact.schemaId,
                      schemaVersion: state.artifact.schemaVersion,
                      artifactSha256: state.artifactSha256,
                      reportId,
                      reportHash: report.reportHash,
                      payload: values,
                      queuedAt: now,
                      principal,
                    },
                  });
                  setStatus({
                    store: submissionStore,
                    outcome: queued,
                    hash: report.reportHash,
                  });
                },
                () => {
                  setFailure({ store: submissionStore, kind: 'invalid' });
                },
              )
              .catch((error: unknown) => {
                // The reader sees the localized sentence; the cause reaches the host's diagnostics.
                onDiagnostic({ event: 'submit-failed', cause: error });
                setFailure({ store: submissionStore, kind: 'write' });
              })
              .finally(() => {
                if (inFlight.current === submissionStore) inFlight.current = undefined;
                setSubmittingStore((current) =>
                  current === submissionStore ? undefined : current,
                );
              });
          }}
          style={styles.submit}
        >
          <Text style={styles.submitText}>{copy.cacheSubmit()}</Text>
        </Pressable>
        {visibleFailure === undefined ? null : (
          <View
            accessibilityRole="alert"
            testID={visibleFailure === 'write' ? 'cache-submit-failure' : 'cache-submit-invalid'}
          >
            <ThemedText>
              {visibleFailure === 'write'
                ? copy.cacheSubmitWriteFailed()
                : copy.cacheSubmitInvalid()}
            </ThemedText>
          </View>
        )}
        {visibleStatus === undefined ? null : (
          <Text testID={`cache-status:${visibleStatus.hash}`} style={styles.text}>
            {visibleStatus.outcome === 'queued'
              ? copy.cacheSavedQueued()
              : copy.cacheSavedExisting()}
          </Text>
        )}
      </View>
    </FormFocusProvider>
  );
}

function createStyles(active: NativeTheme) {
  return StyleSheet.create({
    screen: { padding: active.space.section, gap: active.space.small },
    text: { fontSize: active.text.body, color: active.color.ink },
    heading: {
      fontSize: active.text.title,
      fontWeight: active.weight.bold,
      color: active.color.ink,
    },
    submit: {
      marginTop: active.space.medium,
      minHeight: active.size.target,
      paddingVertical: active.space.small,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: active.color.accent,
      backgroundColor: active.color.accent,
      borderRadius: active.radius.chip,
    },
    submitText: {
      fontSize: active.text.body,
      fontWeight: active.weight.semibold,
      color: active.color.onAccent,
    },
  });
}

function useCacheStyles() {
  const active = useNativeTheme();
  return useMemo(() => createStyles(active), [active]);
}

function ThemedText({ children }: { readonly children: ReactNode }): ReactElement {
  const styles = useCacheStyles();
  return <Text style={styles.text}>{children}</Text>;
}
