import { FormProvider, seededIdFactory, useForm, useFormatMessage } from '@azx-pbc/axiom-react';
import { evaluate, toWireValue, wireDeclarationOf } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, CompiledField, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { admitOfflineArtifact } from '@azx-pbc/axiom-runtime/cache';
import type {
  EnqueueOutcome,
  OfflineRefusal,
  OfflineStore,
  PublishRefusal,
} from '@azx-pbc/axiom-runtime/cache';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { ReactElement, ReactNode } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { HostCopyContext, RenderedForm, hostCopy, useNativeTheme } from '@azx-pbc/axiom-native';
import type { NativeTheme } from '@azx-pbc/axiom-native';
import { FIXTURES } from '../artifacts';
import { readArtifact, readArtifactPin, readTables, readVector } from '../schema';
import type { VectorDocument } from '../schema';
import { openDeviceStore } from './store';
import { commitSubmission } from './submit';
import { draftIdOf, draftRowKeysOf, isUsableDraft } from './drafts';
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
 */

/** An offline store handle with explicit release, satisfied by `SqliteDeviceStore`. */
export interface ClosableOfflineStore extends OfflineStore {
  close(): Promise<void>;
}

export interface CacheScreenProps {
  /**
   * Opens the offline store. Defaults to `openDeviceStore` (`expo-sqlite`); tests may supply a
   * boundary double to assert open/close parity and alert rendering without native SQLite.
   */
  readonly openStore?: () => Promise<ClosableOfflineStore>;
  /**
   * Principal authority recorded on every queued `SubmissionEnvelope`. Defaults to the local
   * device authority when no signed-in principal is supplied by the host.
   */
  readonly principal?: string;
  /** Locale used for loading and fallback copy before an artifact states `defaultLocale`. */
  readonly locale?: string;
}

const DEFAULT_CACHE_PRINCIPAL = 'device:local';

function resolvePrincipal(principal: string | undefined): string {
  if (principal === undefined) return DEFAULT_CACHE_PRINCIPAL;
  const trimmed = principal.trim();
  return trimmed === '' ? DEFAULT_CACHE_PRINCIPAL : trimmed;
}

type CachedState =
  | { readonly kind: 'loading' }
  | {
      readonly kind: 'refused';
      readonly refusal: OfflineRefusal;
      readonly locale: string | undefined;
    }
  | {
      readonly kind: 'failed';
      readonly publish?: PublishRefusal;
      readonly locale: string | undefined;
    }
  | {
      readonly kind: 'ready';
      readonly artifact: CompiledSchema;
      readonly artifactSha256: string;
      readonly store: ClosableOfflineStore;
      readonly lookup: MemoryLookupStore;
      readonly recordDate: string | undefined;
      readonly locale: string | undefined;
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

/** Every field this example's host grants `read_write`; an unmentioned one resolves read-only. */
function editableAccess(artifact: CompiledSchema): readonly AccessEntry[] {
  const entries: AccessEntry[] = [];
  const visit = (fields: readonly CompiledField[]): void => {
    for (const field of fields) {
      entries.push({ fieldId: field.fieldId, access: 'read_write' });
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(artifact.fields);
  return entries;
}

/** The committed fixture this screen caches; it resolves one table, so the dataset path runs. */
const CACHED_FIXTURE = 'scheduling';

export default function CacheScreen({
  openStore = openDeviceStore,
  principal,
  locale: hostLocale,
}: CacheScreenProps = {}): ReactElement {
  const [attempt, setAttempt] = useState(0);
  const resolvedPrincipal = resolvePrincipal(principal);
  const retry = (): void => {
    setAttempt((current) => current + 1);
  };
  return (
    <CacheSession
      key={attempt}
      openStore={openStore}
      principal={resolvedPrincipal}
      locale={hostLocale}
      onRetry={retry}
    />
  );
}

/** One open attempt against the device store; remounting via `key` restarts cleanly on retry. */
function CacheSession({
  openStore,
  principal,
  locale: hostLocale,
  onRetry,
}: {
  readonly openStore: () => Promise<ClosableOfflineStore>;
  readonly principal: string;
  readonly locale: string | undefined;
  readonly onRetry: () => void;
}): ReactElement {
  const [state, setState] = useState<CachedState>({ kind: 'loading' });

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
      void handle.close().catch(() => undefined);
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
            publish: published,
            locale: artifact.defaultLocale ?? hostLocale,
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
            locale: stored.document.defaultLocale ?? hostLocale,
          });
          return;
        }
        // A corrupt draft must not block the form: it is treated as absent and the next
        // submit overwrites it, so the person always reaches a usable record.
        const draftId = draftIdOf(stored.document.schemaId);
        let draft: ResumedDraft | undefined;
        try {
          const saved = await store.readDraft(draftId);
          if (
            saved !== undefined &&
            isUsableDraft(saved, stored.document.schemaId, stored.document.schemaVersion)
          ) {
            draft = {
              values: initialValuesOf(stored.document, saved.values),
              rowKeys: saved.rowKeys,
              updatedAt: saved.updatedAt,
            };
          }
        } catch {
          draft = undefined;
        }
        if (cancelled) {
          closeOnce();
          return;
        }
        setState({
          kind: 'ready',
          artifact: stored.document,
          artifactSha256: stored.sha256,
          store,
          lookup: new MemoryLookupStore(datasets.map((dataset) => dataset.document)),
          recordDate: vector.env.recordDate,
          locale: stored.document.defaultLocale ?? hostLocale,
          initialValues: initialValuesOf(stored.document, vector.input.values),
          draft,
          choice: draft === undefined ? 'fresh' : 'pending',
          draftId,
          vector,
        });
      } catch {
        closeOnce();
        if (!cancelled) setState({ kind: 'failed', locale: hostLocale });
      }
    })();

    return () => {
      cancelled = true;
      closeOnce();
    };
  }, [openStore, hostLocale]);

  if (state.kind === 'loading') {
    const copy = hostCopy(hostLocale);
    return <ThemedText>{copy.cacheLoading()}</ThemedText>;
  }
  if (state.kind === 'failed') {
    const copy = hostCopy(state.locale);
    const body =
      state.publish === undefined
        ? copy.cacheOpenFailedDetail()
        : copy.cachePublishRefusal(state.publish);
    return (
      <View
        accessibilityRole="alert"
        testID={
          state.publish === undefined ? 'cache-failure' : `cache-failure:${state.publish.reason}`
        }
      >
        <ThemedText>{copy.cacheOpenFailed()}</ThemedText>
        <ThemedText>{body}</ThemedText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copy.cacheRetry()}
          onPress={onRetry}
        >
          <ThemedText>{copy.cacheRetry()}</ThemedText>
        </Pressable>
      </View>
    );
  }
  if (state.kind === 'refused') {
    const copy = hostCopy(state.locale);
    return (
      <View accessibilityRole="alert" testID={`cache-refusal:${state.refusal.reason}`}>
        <ThemedText>{copy.cacheOffline()}</ThemedText>
        <ThemedText>{copy.cacheRefusal(state.refusal)}</ThemedText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copy.cacheRetry()}
          onPress={onRetry}
        >
          <ThemedText>{copy.cacheRetry()}</ThemedText>
        </Pressable>
      </View>
    );
  }
  if (state.choice === 'pending' && state.draft !== undefined) {
    const draft = state.draft;
    const store = state.store;
    const draftId = state.draftId;
    const locale = state.locale;
    return (
      <DraftChoice
        draft={draft}
        locale={locale}
        onResume={() => {
          setState((previous) =>
            previous.kind === 'ready' ? { ...previous, choice: 'draft' } : previous,
          );
        }}
        onDiscard={() => {
          void store
            .deleteDraft(draftId)
            .catch(() => false)
            .then(() => {
              setState((previous) =>
                previous.kind === 'ready'
                  ? { ...previous, draft: undefined, choice: 'fresh' }
                  : previous,
              );
            });
        }}
      />
    );
  }
  return <CachedForm state={state} principal={principal} />;
}

/**
 * The saved-answers choice, offered before the provider mounts so resuming never discards
 * input the person already typed: the form opens exactly once, with the chosen record.
 */
function DraftChoice({
  draft,
  locale,
  onResume,
  onDiscard,
}: {
  readonly draft: ResumedDraft;
  readonly locale: string | undefined;
  readonly onResume: () => void;
  readonly onDiscard: () => void;
}): ReactElement {
  const copy = hostCopy(locale);
  const [discarding, setDiscarding] = useState(false);
  return (
    <View accessibilityRole="alert">
      <ThemedText>{copy.cacheDraftTitle()}</ThemedText>
      <ThemedText>{copy.cacheDraftBody(draft.updatedAt)}</ThemedText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={copy.cacheDraftResume()}
        onPress={onResume}
      >
        <ThemedText>{copy.cacheDraftResume()}</ThemedText>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={copy.cacheDraftDiscard()}
        disabled={discarding}
        onPress={() => {
          if (discarding) return;
          setDiscarding(true);
          onDiscard();
        }}
      >
        <ThemedText>{copy.cacheDraftDiscard()}</ThemedText>
      </Pressable>
    </View>
  );
}

function CachedForm({
  state,
  principal,
}: {
  readonly state: Extract<CachedState, { kind: 'ready' }>;
  readonly principal: string;
}): ReactElement {
  const chosenValues =
    state.choice === 'draft' && state.draft !== undefined
      ? state.draft.values
      : state.initialValues;
  const chosenRowKeys =
    state.choice === 'draft' && state.draft !== undefined ? state.draft.rowKeys : undefined;
  const copy = hostCopy(state.locale);
  const styles = useCacheStyles();
  return (
    <HostCopyContext.Provider value={copy}>
      <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
        <FormProvider
          compiled={state.artifact}
          initialValues={chosenValues}
          idFactory={seededIdFactory(`${state.artifact.schemaId}-cache`)}
          env={{ ...state.vector.env, lookup: state.lookup }}
          access={editableAccess(state.artifact)}
          valueDisplay={copy.display}
          {...(state.vector.input.context === undefined
            ? {}
            : { context: state.vector.input.context })}
        >
          <CachedBody state={state} principal={principal} initialRowKeys={chosenRowKeys} />
        </FormProvider>
      </ScrollView>
    </HostCopyContext.Provider>
  );
}

/**
 * The provider's child, so the message hook reads the session's compiled document rather than a
 * provider it has not reached yet.
 */
function CachedBody({
  state,
  principal,
  initialRowKeys,
}: {
  readonly state: Extract<CachedState, { kind: 'ready' }>;
  readonly principal: string;
  readonly initialRowKeys: Readonly<Record<string, readonly (string | number)[]>> | undefined;
}): ReactElement {
  const translate = useFormatMessage(state.artifact.defaultLocale ?? undefined);
  const styles = useCacheStyles();
  return (
    <>
      <Text style={styles.heading}>
        {translate(state.artifact.titleKey ?? state.artifact.schemaId)}
      </Text>
      <CachedSubmit
        state={state}
        principal={principal}
        translate={translate}
        initialRowKeys={initialRowKeys}
      />
    </>
  );
}

function CachedSubmit({
  state,
  principal,
  translate,
  initialRowKeys,
}: {
  readonly state: Extract<CachedState, { kind: 'ready' }>;
  readonly principal: string;
  readonly translate: (key: string) => string;
  readonly initialRowKeys: Readonly<Record<string, readonly (string | number)[]>> | undefined;
}): ReactElement {
  const copy = hostCopy(state.locale);
  const form = useForm();
  const styles = useCacheStyles();
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const [status, setStatus] = useState<
    { readonly outcome: EnqueueOutcome; readonly hash: string } | undefined
  >(undefined);
  const [failure, setFailure] = useState<'invalid' | 'write' | undefined>(undefined);
  return (
    <View>
      <RenderedForm fields={state.artifact.fields} translate={translate} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={copy.cacheSubmit()}
        accessibilityState={{ disabled: submitting }}
        disabled={submitting}
        onPress={() => {
          if (inFlight.current) return;
          inFlight.current = true;
          setSubmitting(true);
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
                // The row keys travel beside the values: without them a restored draft names
                // every row by position instead of by the identity the record states.
                const rowKeys = draftRowKeysOf(state.artifact, values, initialRowKeys);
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
                setStatus({ outcome: queued, hash: report.reportHash });
              },
              () => {
                setFailure('invalid');
              },
            )
            .catch(() => {
              setFailure('write');
            })
            .finally(() => {
              inFlight.current = false;
              setSubmitting(false);
            });
        }}
        style={styles.submit}
      >
        <Text style={styles.submitText}>{copy.cacheSubmit()}</Text>
      </Pressable>
      {failure === undefined ? null : (
        <View
          accessibilityRole="alert"
          testID={failure === 'write' ? 'cache-submit-failure' : 'cache-submit-invalid'}
        >
          <ThemedText>
            {failure === 'write' ? copy.cacheSubmitWriteFailed() : copy.cacheSubmitInvalid()}
          </ThemedText>
        </View>
      )}
      {status === undefined ? null : (
        <Text testID={`cache-status:${status.hash}`} style={styles.text}>
          {status.outcome === 'queued' ? copy.cacheSavedQueued() : copy.cacheSavedExisting()}
        </Text>
      )}
    </View>
  );
}

/**
 * The screen's stylesheet for the active palette.
 *
 * These numbers were literals before — `padding: 24`, a heading with no ink at all, a submit
 * button with no surface — and a literal palette is invisible on the other scheme: unstyled text
 * is black, which is black-on-black in dark mode. Every value below is the provider's token, so a
 * scheme switch repaints the screen.
 */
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

/** The screen's stylesheet for the active palette, recomputed only when the palette changes. */
function useCacheStyles() {
  const active = useNativeTheme();
  return useMemo(() => createStyles(active), [active]);
}

/** One sentence of body text in the active palette, which is what every leaf node here is. */
function ThemedText({ children }: { readonly children: ReactNode }): ReactElement {
  const styles = useCacheStyles();
  return <Text style={styles.text}>{children}</Text>;
}
