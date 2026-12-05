import { FormProvider, seededIdFactory, useForm, useFormatMessage } from '@azx-pbc/axiom-react';
import type { OptionLoader } from '@azx-pbc/axiom-react';
import { assertNever, evaluate, toWireValue, wireDeclarationOf } from '@azx-pbc/axiom-runtime';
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
  HostActionsContext,
  HostCopyContext,
  RenderedForm,
  hostCopy,
  useNativeTheme,
} from '@azx-pbc/axiom-native';
import type { HostActions, NativeTheme } from '@azx-pbc/axiom-native';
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
  /** Locale used for loading and fallback copy before an artifact states `defaultLocale`. */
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

/** Why the screen carries no form: the store, the held copy, or the saved answers failed. */
type CacheFailure =
  | { readonly kind: 'open' }
  | { readonly kind: 'draft-read' }
  | { readonly kind: 'publish'; readonly refusal: PublishRefusal };

type CachedState =
  | { readonly kind: 'loading' }
  | {
      readonly kind: 'refused';
      readonly refusal: OfflineRefusal;
      readonly artifactLocale: string | undefined;
    }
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
    };

/** The record an artifact starts from, read through the runtime's own wire boundary. */
function initialValuesOf(
  artifact: CompiledSchema,
  values: Readonly<Record<string, unknown>>,
): Readonly<Record<string, WireValue>> {
  const wire: Record<string, WireValue> = {};
  for (const field of artifact.fields) {
    const raw = values[field.fieldId];
    if (raw === undefined) continue;
    wire[field.fieldId] = toWireValue(raw, `$.values.${field.fieldId}`, wireDeclarationOf(field));
  }
  return wire;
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
    if (Object.keys(values).length === 0) {
      return {
        kind: 'unusable',
        cause: 'the saved answers name no field this form can resume',
      };
    }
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

/** One open attempt against the device store; remounting via `key` restarts cleanly on retry. */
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
  // The sink is reported to, never compared: a host that passes a fresh closure each render must
  // not make this screen reopen its store for it.
  const diagnostic = useRef(onDiagnostic);
  useEffect(() => {
    diagnostic.current = onDiagnostic;
  }, [onDiagnostic]);
  const report = useCallback((event: CacheDiagnostic): void => {
    diagnostic.current?.(event);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let opened: ClosableOfflineStore | undefined;
    let closed = false;
    // Guarantees every opened handle is released once across error, cancel, retry, and unmount.
    const closeOnce = (): void => {
      if (closed || opened === undefined) return;
      closed = true;
      const handle = opened;
      opened = undefined;
      void handle.close().catch((error: unknown) => {
        report({ event: 'close-failed', cause: error });
      });
    };

    void (async () => {
      try {
        const source = FIXTURES.find((fixture) => fixture.name === CACHED_FIXTURE);
        if (source === undefined) throw new Error(`no ${CACHED_FIXTURE} fixture is bundled`);
        const artifact = readArtifact(source.artifact, `${source.name}/artifact.json`);
        const expectedSha256 = readArtifactPin(source.pin, `${source.name}/fixture.json`);
        const tables = readTables(source.tables, `${source.name}/dataset.json`);
        const vector = readVector(source.vector, `${source.name}/vector.json`);
        const store = await openStore();
        opened = store;
        if (cancelled) {
          closeOnce();
          return;
        }

        // Idempotent on the bytes: a second visit finds the rows and writes nothing.
        const published = await store.publish({
          artifact,
          expectedSha256,
          datasets: tables,
        });
        if (cancelled) {
          closeOnce();
          return;
        }
        if (published.kind === 'refused') {
          closeOnce();
          setState({
            kind: 'failed',
            failure: { kind: 'publish', refusal: published },
            artifactLocale: artifact.defaultLocale,
          });
          return;
        }

        const pin = {
          artifactId: artifact.schemaId,
          artifactVersion: artifact.schemaVersion,
          sha256: expectedSha256,
        };
        const stored = await store.readArtifact(pin);
        if (cancelled) {
          closeOnce();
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
        if (cancelled) {
          closeOnce();
          return;
        }
        const admission = admitOfflineArtifact({
          artifact: stored.document,
          expectedSha256: stored.sha256,
          tables: datasets.map((dataset) => dataset.document),
          recordDate: vector.env.recordDate,
        });
        if (admission.kind === 'refused') {
          closeOnce();
          setState({
            kind: 'refused',
            refusal: admission,
            artifactLocale: stored.document.defaultLocale,
          });
          return;
        }
        const draftId = draftIdOf(stored.document.schemaId, principal);
        const read = await readSavedDraft(store, stored.document, draftId);
        if (cancelled) {
          closeOnce();
          return;
        }
        if (read.kind === 'unreadable') {
          closeOnce();
          report({ event: 'draft-read-failed', cause: read.cause });
          setState({
            kind: 'failed',
            failure: { kind: 'draft-read' },
            artifactLocale: stored.document.defaultLocale,
          });
          return;
        }
        if (read.kind === 'unusable') {
          report({ event: 'draft-discarded', cause: read.cause });
        }
        const draft = read.kind === 'resumed' ? read.draft : undefined;
        const lookup = new MemoryLookupStore(datasets.map((dataset) => dataset.document));
        setState((previous) => {
          if (previous.kind === 'ready' && previous.artifactSha256 === stored.sha256) {
            // A replacement store returns a fresh object for the same bytes. Keep the live
            // session's artifact and choice: a provider cannot exchange its compiled object, and
            // a fresh draft prompt would discard the record being edited.
            return { ...previous, store, openStore, lookup, vector };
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
          };
        });
      } catch (error) {
        closeOnce();
        if (!cancelled) {
          report({ event: 'open-failed', cause: error });
          setState({ kind: 'failed', failure: { kind: 'open' }, artifactLocale: undefined });
        }
      }
    })();

    return () => {
      cancelled = true;
      closeOnce();
    };
  }, [openStore, principal, report]);

  if (state.kind === 'loading') {
    const copy = hostCopy(hostLocale);
    return <ThemedText>{copy.cacheLoading()}</ThemedText>;
  }
  if (state.kind === 'failed') {
    const copy = hostCopy(state.artifactLocale ?? hostLocale);
    const failure = state.failure;
    switch (failure.kind) {
      case 'draft-read':
        return (
          <FailureScreen
            testID="cache-failure:draft-read"
            headline={copy.cacheDraftReadFailed()}
            retry={copy.cacheRetry()}
            onRetry={onRetry}
          />
        );
      case 'publish':
        return (
          <FailureScreen
            testID={`cache-failure:${failure.refusal.reason}`}
            headline={copy.cacheOpenFailed()}
            body={copy.cachePublishRefusal(failure.refusal)}
            retry={copy.cacheRetry()}
            onRetry={onRetry}
          />
        );
      case 'open':
        return (
          <FailureScreen
            testID="cache-failure"
            headline={copy.cacheOpenFailed()}
            body={copy.cacheOpenFailedDetail()}
            retry={copy.cacheRetry()}
            onRetry={onRetry}
          />
        );
      default:
        return assertNever(failure);
    }
  }
  if (state.kind === 'refused') {
    const copy = hostCopy(state.artifactLocale ?? hostLocale);
    return (
      <FailureScreen
        testID={`cache-refusal:${state.refusal.reason}`}
        headline={copy.cacheOffline()}
        body={copy.cacheRefusal(state.refusal)}
        retry={copy.cacheRetry()}
        onRetry={onRetry}
      />
    );
  }
  const locale = state.artifact.defaultLocale ?? hostLocale;
  // Derive this from the opener rather than waiting for the effect: the cleanup closes the old
  // handle, so no press between the prop-changing render and the replacement's ready state may
  // submit or discard through it.
  const storeOpening = state.openStore !== openStore;
  if (state.choice === 'pending' && state.draft !== undefined) {
    const draft = state.draft;
    const store = state.store;
    const draftId = state.draftId;
    return (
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
    );
  }
  return (
    <CachedForm
      state={state}
      principal={principal}
      locale={locale}
      storeOpening={storeOpening}
      optionSources={optionSources}
      actions={actions}
      onDiagnostic={report}
    />
  );
}

/** One failure the screen could not recover from in place: what happened, and the way back. */
function FailureScreen({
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
  /** The handle that owns this draft is closed while its replacement opens. */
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
  const styles = useCacheStyles();
  return (
    <>
      <Text style={styles.heading}>
        {translate(state.artifact.titleKey ?? state.artifact.schemaId)}
      </Text>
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
    <View>
      <RenderedForm fields={state.artifact.fields} translate={translate} />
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
                const reportId = `report_${state.artifact.schemaId}_${String(Date.now())}`;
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
                    submissionId: `submission_${reportId}`,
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
              setSubmittingStore((current) => (current === submissionStore ? undefined : current));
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
            {visibleFailure === 'write' ? copy.cacheSubmitWriteFailed() : copy.cacheSubmitInvalid()}
          </ThemedText>
        </View>
      )}
      {visibleStatus === undefined ? null : (
        <Text testID={`cache-status:${visibleStatus.hash}`} style={styles.text}>
          {visibleStatus.outcome === 'queued' ? copy.cacheSavedQueued() : copy.cacheSavedExisting()}
        </Text>
      )}
    </View>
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
