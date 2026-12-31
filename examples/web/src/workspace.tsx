import {
  FormProvider,
  fieldDomId,
  seededIdFactory,
  useForm,
  useFormState,
  useField,
  useFieldArray,
  useFields,
  useFormatMessage,
  useIdPrefix,
  useWizard,
} from '@azx-pbc/axiom-react';
import type { FormHandle, FormSummary, SessionWriteSnapshot } from '@azx-pbc/axiom-react';
import {
  assertNever,
  canonicalizeRestricted,
  fieldKey,
  sha256Hex,
  selectEffectiveSchema,
  upcastRecord,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessSource,
  CompiledField,
  CompiledSchema,
  EvaluationEnv,
  SchemaCatalogue,
  Upcasters,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { admitOfflineArtifact } from '@azx-pbc/axiom-runtime/cache';
import { readArtifact, readTables } from '@azx-pbc/example-shared/fixtures';
import { usStatesLoader } from './host-options';
import { admitFixture } from '@azx-pbc/example-shared/fixtures';
import {
  Configurator,
  declaresAlternatives,
  useConfirmationStage,
} from '@azx-pbc/example-shared/configurator';
import type { ConfirmationStage } from '@azx-pbc/example-shared/configurator';
import type {
  AdmittedFixture,
  FixtureAdmission,
  FixtureSource,
} from '@azx-pbc/example-shared/fixtures';
import {
  ErrorSummary,
  HostActionsContext,
  FormCopyContext,
  LocaleContext,
  RenderedForm,
  browserDefer,
  useHostCopy,
  useIssueList,
} from '@azx-pbc/axiom-web';
import type { HostActions, HostCopy, SignatureCaptureRequest } from '@azx-pbc/axiom-web';
import { AppBar, AppFooter, STUDIO_URL, useMediaQuery } from './app-bar';
import { captureBrowserPosition } from './browser-position';
import { useCaptureHost } from './capture-host';
import { isMediaRecord, mediaUrlOf } from './media-store';
import type { FormWidth } from './app-bar';
import type { KeyboardEvent, ReactElement, ReactNode, RefObject } from 'react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  clearDraft,
  clearReceipt,
  readDraft,
  readReceipt,
  sweepExpiredReceipts,
  writeDraft,
  writeReceipt,
} from './draft';
import type { SavedDraft } from './draft';
import {
  declarationIn,
  draftSignature,
  editableAccess,
  initialValuesOf,
  labelKeysOf,
  maskedDisplayOf,
  offlineReportOf,
  rowManifestOf,
  savedDraftOf,
  signatureCaptureWith,
  trySavedDraftOf,
  visitFields,
  withPreviewLayout,
} from './form-support';
import type { EvaluationBase, SavedSnapshot } from './form-support';
import { CapabilitiesPanel } from './capabilities';
import {
  artifactHeading,
  chromeFor,
  formatInstantValue,
  hostCopyWithDisplay,
  submitFailureCopy,
} from './host-copy';
import type { SubmitFailure } from './host-copy';
import { readReportView } from './inspect';
import { LocaleShell } from './locale-shell';
import { replaceQuery } from './query';
import { showcaseOf } from './showcase';
import { BranchTryIt, branchDemoOf } from './try-it';
import type { Theme } from './theme';
import {
  loadPrincipals,
  loadServedRecord,
  queueApiBase,
  servedApiBase,
  servedOptionLoader,
  submitServed,
} from './served';
import type {
  PrincipalsLoad,
  RecordDetail,
  RecordSummary,
  ServedLoad,
  ServedRecord,
} from './served';
import {
  AccessPanel,
  BuilderPanel,
  RecordsPanel,
  ReportPanel,
  RulesPanel,
  SchemaPanel,
  ValidationPanel,
} from './panels';
import { TAB_LABELS, TAB_ORDER } from './view-types';
import type { OfflineReceiptMode, SessionFacts, ShownReport, TabId } from './view-types';
import {
  forgetReceiptReports,
  isReceiptDelivered,
  newClientId,
  RECEIPT_UPGRADED_EVENT,
  rememberOfflineSubmission,
} from './offline/receipt';

/**
 * One fixture, opened as a workspace: the form plus the artifact, the rules, the decision, the
 * report, the server's access answer, the authoring path and the records this process holds.
 *
 * The admission gate is the outer component so the hooks below it are mounted only for a
 * fixture this device may evaluate. Every hook in the ready half runs unconditionally; the
 * loading, failure and stale screens are values the page renders, not branches around hooks.
 */

/** The largest authored column count in a layout, so the width control can state it honestly. */
function maxAuthoredColumns(layout: unknown): number {
  let max = 0;
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry);
      return;
    }
    if (!isRecord(value)) return;
    const columns = value['columns'];
    if (typeof columns === 'number' && columns > max) max = columns;
    visit(value['children']);
  };
  visit(layout);
  return max;
}

/**
 * Aligns the inert form with a published receipt.
 *
 * `publish` runs before reconciliation, so a reset failure here must not travel back through the
 * submit handler and paint a submission-failure alert beside the receipt that is already stated.
 */
function resetPublishedSnapshot(
  form: FormHandle,
  fixture: AdmittedFixture,
  draft: SavedSnapshot,
  sessionWrites: SessionWriteSnapshot,
): void {
  try {
    form.reset(draft.values, rowManifestOf(fixture.artifact, draft), sessionWrites);
  } catch {
    // The published receipt is the authority; reconciliation is best-effort alignment.
  }
}

export function Workspace({
  source,
  initialTab,
  principal,
  fixtureNames,
  theme,
  onTheme,
  width,
  onWidth,
  onBack,
  onSwitchFixture,
}: {
  readonly source: FixtureSource;
  readonly initialTab: TabId;
  readonly principal: string | undefined;
  readonly fixtureNames: readonly string[];
  readonly theme: Theme;
  readonly onTheme: (theme: Theme) => void;
  readonly width: FormWidth;
  readonly onWidth: (width: FormWidth) => void;
  readonly onBack: () => void;
  readonly onSwitchFixture: (name: string) => void;
}): ReactElement {
  // One admission per fixture. The source never changes under this mount: the application
  // re-keys the workspace by name, so a stale session cannot be reused for another document.
  const admission = useMemo(() => admitFixture(source), [source]);
  // A long-lived device keeps one receipt key per submission, and only the named key is read
  // when the page opens. The documented retention window is real only if the workspace also
  // sweeps the rest, including when this document is refused before it paints a form.
  useEffect(() => {
    sweepExpiredReceipts();
  }, []);
  // A later re-render (width, theme, principal) must never unmount a live receipt the reader
  // just sealed but storage refused to hold. Only the named receipt's server answer re-reads it.
  const [retiredReceipt, setRetiredReceipt] = useState(() => retiredReceiptOf(admission));
  useEffect(() => {
    const reopen = (): void => {
      if (retiredReceipt === undefined) return;
      const next = retiredReceiptOf(admission);
      // The viewed answer is itself delivered evidence when both storage areas refuse the marker.
      setRetiredReceipt(next === 'unavailable' ? 'accepted' : next);
    };
    window.addEventListener(RECEIPT_UPGRADED_EVENT, reopen);
    return () => {
      window.removeEventListener(RECEIPT_UPGRADED_EVENT, reopen);
    };
  }, [admission, retiredReceipt]);
  if (admission.kind === 'refused') {
    return <StaleScreen admission={admission} onBack={onBack} />;
  }
  if (retiredReceipt !== undefined) {
    return <RetiredReceiptScreen fixture={admission} outcome={retiredReceipt} onBack={onBack} />;
  }
  return (
    <ReadyWorkspace
      source={source}
      fixture={admission}
      initialTab={initialTab}
      principal={principal}
      fixtureNames={fixtureNames}
      theme={theme}
      onTheme={onTheme}
      width={width}
      onWidth={onWidth}
      onBack={onBack}
      onSwitchFixture={onSwitchFixture}
    />
  );
}

/** A later published version of the same document, admitted beside the primary one. */
function admitSuccessor(
  source: FixtureSource,
  primary: AdmittedFixture,
): AdmittedFixture | undefined {
  const successor = source.successor;
  if (successor === undefined) return undefined;
  try {
    const artifact = readArtifact(successor.artifact, `${source.name}/successor/artifact.json`);
    const tables = readTables(source.tables, `${source.name}/dataset.json`);
    const admission = admitOfflineArtifact({
      artifact,
      expectedSha256: successor.expectedSha256,
      tables,
      recordDate: primary.vector.env.recordDate,
    });
    if (admission.kind === 'refused') return undefined;
    return {
      kind: 'ready',
      name: primary.name,
      artifact,
      store: primary.store,
      vector: primary.vector,
    };
  } catch {
    // A retained document this build cannot read is not a version it may offer.
    return undefined;
  }
}

/** A draft this page reopened, and whether it was stored earlier or saved in this visit. */
interface DraftState {
  readonly draft: SavedDraft;
  readonly origin: 'saved' | 'restored' | 'save-failed';
}

/** The record the server serves this principal, or the offline answer when there is no API. */
function useServedRecord(
  name: string,
  principal: string,
  offline: boolean,
  online: boolean,
): ServedLoad {
  const key = `${name}|${principal}|${offline ? 'offline' : 'served'}`;
  const [state, setState] = useState<{ readonly key: string; readonly load: ServedLoad }>(() => ({
    key,
    load: online && !offline ? { kind: 'loading' } : { kind: 'offline' },
  }));
  useEffect(() => {
    if (!online || offline) return;
    let cancelled = false;
    void loadServedRecord(name, principal).then((load) => {
      if (!cancelled) setState({ key, load });
    });
    return () => {
      cancelled = true;
    };
  }, [name, principal, offline, online, key]);
  if (!online || offline) return { kind: 'offline' };
  return state.key === key ? state.load : { kind: 'loading' };
}

/** The principals list's answer, including the frame before the server has answered. */
type PrincipalsView = PrincipalsLoad | { readonly kind: 'loading' };

/**
 * The principals the server names, and one retry when it could not answer.
 *
 * A failed read is its own answer: an empty list here would paint the server's fault as a page
 * with one principal. The key is the attempt as well as the connection, so a retry re-runs the
 * load and a response for an older attempt cannot land on the newer one; a frame between the
 * retry and its answer derives its loading state from that key rather than rendering state.
 */
function usePrincipals(
  offline: boolean,
  online: boolean,
): { readonly load: PrincipalsView; readonly retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const enabled = online && !offline;
  const key = `${enabled ? 'online' : 'static'}|${String(attempt)}`;
  const [state, setState] = useState<{ readonly key: string; readonly load: PrincipalsView }>(
    () => ({
      key,
      load: enabled ? { kind: 'loading' } : { kind: 'static' },
    }),
  );
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void loadPrincipals().then((load) => {
      if (!cancelled) setState({ key, load });
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, key]);
  return {
    load: !enabled ? { kind: 'static' } : state.key === key ? state.load : { kind: 'loading' },
    retry: () => {
      setAttempt((value) => value + 1);
    },
  };
}

/**
 * Publishes the measured sticky chrome as custom properties.
 *
 * The app bar and the tab strip stack above the content, and the action bar is fixed over the
 * bottom on narrow screens. Their heights depend on wrapping, on the locale and on which tabs
 * the viewport shows, so a stylesheet constant is only right until the first reflow. The two
 * numbers a scrolled or focused element needs — the top offset it must clear and the bottom
 * offset a floating action must sit above — are measured here and read from CSS.
 */
function useChromeMetrics(phase: ServedLoad['kind']): void {
  useEffect(() => {
    // The loading frame has no tab strip; measuring the ready view is what the margins need.
    if (phase === 'loading') return;
    const root = document.documentElement;
    const measure = (): void => {
      const bar = document.querySelector<HTMLElement>('.app-bar');
      const tabs = document.querySelector<HTMLElement>('.tabs');
      const action = document.querySelector<HTMLElement>('.action-bar');
      const sticky = (bar?.offsetHeight ?? 0) + (tabs?.offsetHeight ?? 0);
      root.style.setProperty('--ax-sticky-top', `${String(sticky)}px`);
      root.style.setProperty('--ax-action-bar-height', `${String(action?.offsetHeight ?? 0)}px`);
    };
    measure();
    const observed = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : undefined;
    for (const selector of ['.app-bar', '.tabs', '.action-bar']) {
      const element = document.querySelector(selector);
      if (element !== null) observed?.observe(element);
    }
    window.addEventListener('resize', measure);
    const frame = window.requestAnimationFrame(measure);
    return () => {
      observed?.disconnect();
      window.removeEventListener('resize', measure);
      window.cancelAnimationFrame(frame);
    };
    // The loading frame has no tab strip, so the first measurement would publish a bar height
    // and nothing else. Measuring again when the record arrives is what gives the focus
    // margins and the floating action the numbers the ready view actually has. The observer
    // covers later reflows, so the tab id is not a dependency.
  }, [phase]);
}

function readQueueUnavailable(): boolean {
  if (typeof document === 'undefined') return false;
  return (
    document.querySelector('[data-offline-status]')?.getAttribute('data-queue') === 'unavailable'
  );
}

/** Tracks whether the offline status line reports that browser submission queueing is unavailable. */
function useQueueUnavailable(): boolean {
  const [unavailable, setUnavailable] = useState<boolean>(readQueueUnavailable);
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver !== 'function') return;
    const sync = (): void => {
      setUnavailable(readQueueUnavailable());
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-queue'],
    });
    return () => {
      observer.disconnect();
    };
  }, []);
  return unavailable;
}

/** How the workspace is running offline: not offline, fallback after load failure, or simulated. */
type OfflineMode = 'none' | 'fallback' | 'simulated';

/** The principal the address bar names, so a reopened workspace keeps its session. */
function principalFromLocation(): string | undefined {
  const name = new URLSearchParams(window.location.search).get('principal');
  return name === null || name === '' ? undefined : name;
}

function documentLocale(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const lang = document.documentElement.getAttribute('lang');
  return lang === null || lang === '' ? undefined : lang;
}

function ReadyWorkspace({
  source,
  fixture,
  initialTab,
  principal: principalProp,
  fixtureNames,
  theme,
  onTheme,
  width,
  onWidth,
  onBack,
  onSwitchFixture,
}: {
  readonly source: FixtureSource;
  readonly fixture: AdmittedFixture;
  readonly initialTab: TabId;
  readonly principal: string | undefined;
  readonly fixtureNames: readonly string[];
  readonly theme: Theme;
  readonly onTheme: (theme: Theme) => void;
  readonly width: FormWidth;
  readonly onWidth: (width: FormWidth) => void;
  readonly onBack: () => void;
  readonly onSwitchFixture: (name: string) => void;
}): ReactElement {
  const artifact = fixture.artifact;
  const online = servedApiBase() !== undefined;
  const queueable = queueApiBase() !== undefined;
  const [tab, setTab] = useState<TabId>(initialTab);
  const [principal, setPrincipal] = useState(principalFromLocation() ?? principalProp ?? 'default');
  const [offlineMode, setOfflineMode] = useState<OfflineMode>('none');
  const offline = offlineMode !== 'none';
  const [resetNonce, setResetNonce] = useState(0);
  const [localeRequest, setLocaleRequest] = useState<string | undefined>(undefined);
  const [report, setReport] = useState<ShownReport | undefined>(() => reopenedReceipt(fixture));
  const [selected, setSelected] = useState<RecordDetail | undefined>(undefined);
  const [stored, setStored] = useState<DraftState | undefined>(() => reopenedDraft(fixture));
  const wide = useMediaQuery('(min-width: 68.75rem)');
  const phone = useMediaQuery('(max-width: 47.999rem)');
  const served = useServedRecord(fixture.name, principal, offline, online);
  const { load: principalsLoad, retry: retryPrincipals } = usePrincipals(offline, online);
  const principals = principalsLoad.kind === 'loaded' ? principalsLoad.principals : [];
  useChromeMetrics(served.kind);
  // A route change focuses the view it opened. When the record is still loading the first
  // frame has no `#main-content` yet, so the focus lands here once the real view commits —
  // but only if nothing else is focused, so a reload never steals a reader's place.
  useEffect(() => {
    // The loading frame's main is not the view the reader ends on; wait for the record.
    if (served.kind === 'loading') return;
    const main = document.getElementById('main-content');
    if (main === null) return;
    const focus = (): void => {
      const active = document.activeElement;
      // Focus the view that just opened, unless something is already focused inside it. The
      // previous view's node may still be `activeElement` for a frame after it was removed, so
      // "inside this main" is the question, not "is it the body".
      if (active instanceof Node && main.contains(active)) return;
      main.focus({ preventScroll: true });
    };
    focus();
    // A click that opened this view can leave focus on the card for one more frame; the retry
    // lands the reader in the view rather than on the body when that node disappears.
    const frame = window.requestAnimationFrame(() => {
      if (document.activeElement === document.body) focus();
    });
    return () => window.cancelAnimationFrame(frame);
    // The first render of this component can be the loading frame, whose `main` is replaced
    // when the record arrives. Re-running on that change focuses the view the reader ends on.
  }, [served.kind]);

  const locales =
    artifact.locales ?? (artifact.defaultLocale === undefined ? [] : [artifact.defaultLocale]);
  const locale = localeRequest ?? artifact.defaultLocale ?? locales[0];
  const copy = useMemo(() => hostCopyWithDisplay(locale, artifact), [locale, artifact]);
  const chrome = chromeFor(locale);
  const maskedDisplay = useMemo(() => maskedDisplayOf(artifact), [artifact]);
  const successor = useMemo(() => admitSuccessor(source, fixture), [source, fixture]);

  const record = served.kind === 'served' ? served.record : undefined;
  const env = useMemo<EvaluationEnv>(
    () => ({
      ...(record === undefined ? fixture.vector.env : record.env),
      lookup: fixture.store,
    }),
    [record, fixture],
  );
  const context = record === undefined ? (fixture.vector.input.context ?? {}) : record.context;
  const access = useMemo<AccessSource>(() => accessOf(record, fixture), [record, fixture]);
  // A value the server did not deliver is a handoff, not the respondent's gap: the provider is
  // told which bindings those are so their controls state the deferral instead of an empty box.
  // A value the overlay itself withholds is redacted to this device too, and the overlay keeps
  // the access state that says how to paint it.
  const redacted = useMemo(() => {
    const refs =
      record === undefined
        ? (fixture.vector.input.redacted ?? [])
        : [
            ...record.redacted.map((fieldId) => ({ fieldId })),
            ...record.withheld.map((entry) => ({ fieldId: entry.fieldId })),
          ];
    return refs.length === 0 ? undefined : refs;
  }, [record, fixture]);
  // The host's own domains are answered on both paths: a state list belongs to this host, not
  // to the record, so a static build offers it exactly as a served one does.
  const optionSources = useMemo(
    () =>
      record === undefined
        ? { us_states: usStatesLoader }
        : {
            s_availability: servedOptionLoader('s_availability', artifact, fixture.name),
            us_states: usStatesLoader,
          },
    [record, artifact, fixture.name],
  );
  const stage = useConfirmationStage();
  const onSave = useCallback(
    (draft: SavedDraft): boolean => {
      const kept = writeDraft(fixture.name, draft);
      const origin = kept ? 'saved' : 'save-failed';
      setStored((previous) => (previous?.origin === origin ? previous : { draft, origin }));
      return kept;
    },
    [fixture.name],
  );

  const terminalTitle = artifactHeading(artifact, locale, showcaseOf(fixture.name).title);
  if (served.kind === 'loading') {
    return (
      <Frame title={terminalTitle} chrome={chrome} locale={locale} onBack={onBack}>
        <p data-served="loading">{chrome.loadingRecord}</p>
      </Frame>
    );
  }
  if (served.kind === 'failed') {
    return (
      <Frame title={terminalTitle} chrome={chrome} locale={locale} onBack={onBack}>
        <section role="alert" data-served="failed" data-failure-detail={served.detail}>
          <h2>{chrome.loadFailedTitle}</h2>
          <p>{chrome.loadFailedHint}</p>
          <button
            type="button"
            data-open-offline=""
            onClick={() => {
              setOfflineMode('fallback');
              setStored(undefined);
              setReport(undefined);
              setSelected(undefined);
              setResetNonce((value) => value + 1);
            }}
          >
            {chrome.openBundledOffline}
          </button>
        </section>
      </Frame>
    );
  }
  const starting = initialValuesOf(
    artifact,
    stored?.draft.values ?? (record === undefined ? fixture.vector.input.values : record.values),
  );
  if (starting.kind === 'refused') {
    return (
      <Frame title={terminalTitle} chrome={chrome} locale={locale} onBack={onBack}>
        <section role="alert" data-served="failed" data-failure-detail={starting.detail}>
          <h2>{chrome.recordMismatchTitle}</h2>
          <p>{chrome.recordMismatchHint}</p>
        </section>
      </Frame>
    );
  }
  const evaluationBase: EvaluationBase = {
    artifact,
    env,
    context,
    access,
    ...(redacted === undefined ? {} : { redacted }),
  };
  const facts: SessionFacts = {
    ...evaluationBase,
    fixture,
    locale,
    principal,
    online,
  };
  const rowManifest = stored === undefined ? undefined : rowManifestOf(artifact, stored.draft);
  const showcase = showcaseOf(fixture.name);
  /** The one place a tab change is written: state, and the address bar reload returns to. */
  const selectTab = (next: TabId): void => {
    setTab(next);
    replaceQuery((query) => {
      query.set('tab', next);
    });
  };
  /** Shows a sealed report (or none) and keeps its id in the URL, so a reload returns to it. */
  const showReport = (next: ShownReport | undefined, receiptId?: string): void => {
    setSelected(undefined);
    setReport(next);
    replaceQuery((query) => {
      if (next === undefined) query.delete('receipt');
      else if (receiptId !== undefined) query.set('receipt', receiptId);
    });
  };
  const forgetReceipt = (): void => {
    const id = new URLSearchParams(window.location.search).get('receipt');
    if (id !== null) clearReceipt(fixture.name, id);
  };
  const resetRecord = (): void => {
    forgetReceipt();
    clearDraft(fixture.name);
    forgetReceiptReports(fixture.name, report?.clientId ?? null);
    setStored(undefined);
    setReport(undefined);
    setSelected(undefined);
    setResetNonce((value) => value + 1);
    replaceQuery((query) => query.delete('receipt'));
  };
  const changePrincipal = (name: string): void => {
    resetRecord();
    setPrincipal(name);
    replaceQuery((query) => {
      query.set('principal', name);
    });
  };
  const changeOffline = (next: boolean): void => {
    resetRecord();
    setOfflineMode(next ? 'simulated' : 'none');
  };
  const startAnother = (): void => {
    resetRecord();
  };
  const branchDemo = branchDemoOf(fixture.name);
  return (
    <FormCopyContext.Provider value={copy}>
      <AppBar
        title={showcase.title}
        width={width}
        onWidth={onWidth}
        theme={theme}
        onTheme={onTheme}
        studioHref={`${STUDIO_URL}/?fixture=${encodeURIComponent(fixture.name)}`}
        columns={maxAuthoredColumns(fixture.artifact.layout)}
        onForms={onBack}
        chrome={chrome}
        locale={locale}
        settings={
          <ControlBar
            chrome={chrome}
            fixtureName={fixture.name}
            fixtureNames={fixtureNames}
            onSwitchFixture={onSwitchFixture}
            principal={principal}
            principals={principalsLoad}
            onPrincipal={changePrincipal}
            onRetryPrincipals={retryPrincipals}
            locales={locales}
            locale={locale}
            onLocale={setLocaleRequest}
            offline={offline}
            online={online}
            onOffline={changeOffline}
            onReset={resetRecord}
          />
        }
      />
      <FormProvider
        key={`${principal}:${offline ? 'offline' : 'served'}:${String(resetNonce)}`}
        compiled={artifact}
        initialValues={starting.values}
        idFactory={seededIdFactory(artifact.schemaId)}
        env={env}
        {...(rowManifest === undefined ? {} : { rowManifest })}
        {...access}
        {...(redacted === undefined ? {} : { redacted })}
        context={context}
        valueDisplay={copy.display}
        maskedDisplay={maskedDisplay}
        optionSources={optionSources}
        defer={browserDefer}
        onWriteProposed={stage.onWriteProposed}
        showErrors="touched"
      >
        <SubmissionLifecycleScope
          fixture={fixture}
          onSave={onSave}
          submitted={report !== undefined}
        >
          <main
            className="workspace"
            id="main-content"
            tabIndex={-1}
            data-offline={offline}
            data-fixture={fixture.name}
            data-width={width}
          >
            <header className="workspace__header">
              <p className="eyebrow">
                {chrome.fixture} <code>{fixture.name}</code>
              </p>
              <div className="workspace__title-row">
                <WorkspaceHeading artifact={artifact} locale={locale} fallback={showcase.title} />
                {/* A sealed record is no longer "Ready": the receipt states the outcome, and a
                  readiness chip beside the title would contradict it. */}
                {report === undefined ? <FormStatus fixture={fixture} locale={locale} /> : null}
              </div>
              <p className="lede">{showcase.summary}</p>
              {/* On a phone the draft notice belongs after the form, not between the reader and
                the first question. It is the same sentence, rendered once. */}
              {phone ? null : <DraftNotice chrome={chrome} stored={stored} />}
              {tab === 'form' && !wide ? (
                <WorkspaceIssues fixture={fixture} locale={locale} />
              ) : null}
            </header>
            <TabList active={tab} onSelect={selectTab} chrome={chrome} locale={locale} />
            <div className="workspace__body">
              <section className="workspace__main" aria-label={chrome.settings}>
                <div
                  role="tabpanel"
                  id={`panel-${tab}`}
                  aria-labelledby={`tab-${tab}`}
                  className="tab-panel"
                >
                  {tab === 'form' ? (
                    <LocaleShell locale={locale}>
                      <FormPanel
                        stage={stage}
                        fixture={fixture}
                        successor={successor}
                        record={record}
                        offlineMode={offlineMode}
                        queueable={queueable}
                        principal={principal}
                        locale={locale}
                        width={width}
                        stored={stored}
                        env={env}
                        context={context}
                        report={report}
                        onReport={showReport}
                        onStartAnother={startAnother}
                      />
                    </LocaleShell>
                  ) : null}
                  {tab === 'capabilities' ? <CapabilitiesPanel locale={locale} /> : null}
                  {tab === 'schema' ? <SchemaPanel facts={facts} /> : null}
                  {tab === 'rules' ? (
                    <>
                      <RulesPanel facts={facts} />
                      {branchDemo === undefined ? null : (
                        <BranchTryIt fixture={fixture} locale={locale} demo={branchDemo} />
                      )}
                    </>
                  ) : null}
                  {tab === 'validation' ? <ValidationPanel facts={facts} /> : null}
                  {tab === 'report' ? (
                    <ReportPanel facts={facts} sessionReport={report} selected={selected} />
                  ) : null}
                  {tab === 'access' ? (
                    <AccessPanel key={principal} facts={facts} principals={principals} />
                  ) : null}
                  {tab === 'builder' ? <BuilderPanel facts={facts} /> : null}
                  {tab === 'records' ? (
                    <RecordsPanel
                      key={principal}
                      facts={facts}
                      onOpen={(detail) => {
                        setSelected(detail);
                        selectTab('report');
                      }}
                    />
                  ) : null}
                </div>
                {phone ? <DraftNotice chrome={chrome} stored={stored} /> : null}
              </section>
              {tab === 'form' ? (
                <ContextRail fixture={fixture} locale={locale} wide={wide} />
              ) : null}
            </div>
            {tab === 'form' ? <IssuesButton fixture={fixture} locale={locale} /> : null}
          </main>
          <AppFooter />
        </SubmissionLifecycleScope>
      </FormProvider>
    </FormCopyContext.Provider>
  );
}

/** The draft notice: where a draft lives, and whether this visit reopened or stored one. */
/**
 * The page heading: the artifact's own localised title when the reader has chosen a declared
 * non-default language, and the showcase's host copy otherwise. It sits under the form provider
 * because the message formatter is the session's, not a second catalogue lookup.
 */
function WorkspaceHeading({
  artifact,
  locale,
  fallback,
}: {
  readonly artifact: CompiledSchema;
  readonly locale: string | undefined;
  readonly fallback: string;
}): ReactElement {
  const translate = useFormatMessage(locale);
  if (
    artifact.titleKey === undefined ||
    locale === undefined ||
    locale === artifact.defaultLocale
  ) {
    return <h1>{fallback}</h1>;
  }
  const translated = translate(artifact.titleKey);
  return <h1>{translated === artifact.titleKey ? fallback : translated}</h1>;
}

function DraftNotice({
  chrome,
  stored,
}: {
  readonly chrome: ReturnType<typeof chromeFor>;
  readonly stored: DraftState | undefined;
}): ReactElement {
  return (
    <>
      <p className="draft-note" data-draft-local="">
        {chrome.draftLocal}
      </p>
      {stored === undefined ? null : (
        <p data-draft={stored.origin}>
          {stored.origin === 'restored'
            ? chrome.draftRestored(stored.draft.schemaVersion)
            : stored.origin === 'saved'
              ? chrome.draftSaved(stored.draft.schemaVersion)
              : chrome.draftFailed}
        </p>
      )}
    </>
  );
}

/** The heading and the back action the loading and failure screens keep. */
function Frame({
  title,
  chrome,
  locale,
  onBack,
  children,
}: {
  readonly title: string;
  readonly chrome: ReturnType<typeof chromeFor>;
  readonly locale: string | undefined;
  readonly onBack: () => void;
  readonly children: ReactElement;
}): ReactElement {
  return (
    <main className="workspace" id="main-content" tabIndex={-1} lang={locale}>
      <header className="workspace__header">
        <button type="button" className="back" data-back-to-fixtures="" onClick={onBack}>
          {`← ${chrome.allFixtures}`}
        </button>
        <h1>{title}</h1>
      </header>
      {children}
    </main>
  );
}

/**
 * Whether this record left work for the server, which the receipt states.
 *
 * A value the server held and did not deliver is a handoff, and a rule the artifact evaluates at
 * the server tier is a check this device did not settle. Both answers come from the record and
 * the compiled artifact, so the receipt never prints a claim the document cannot back.
 */
function serverSettledIn(fixture: AdmittedFixture, record: ServedRecord | undefined): boolean {
  if (record === undefined) return false;
  if (record.redacted.length > 0 || record.withheld.length > 0) return true;
  return (fixture.artifact.rules ?? []).some((rule) => rule.evaluateOn === 'server');
}

/** The access answer the session starts from: the server's, the vector's, or the host's grant. */
function accessOf(record: ServedRecord | undefined, fixture: AdmittedFixture): AccessSource {
  if (record !== undefined) return { overlay: record.overlay };
  const input = fixture.vector.input;
  if (input.overlay !== undefined) return { overlay: input.overlay };
  return { access: input.access ?? editableAccess(fixture.artifact) };
}

/**
 * The signature coverage the submission projection actually carries.
 *
 * A signature binds the targets its artifact declares. If the record leaves one of them out —
 * a hidden branch that is excluded from the projection — the server refuses the submission. The
 * host checks the same fact before offering Submit, so the local verdict and the server's answer
 * cannot disagree. A signature that has not been captured yet states no coverage.
 */
function coverageIssueOf(
  form: FormHandle,
  fixture: AdmittedFixture,
  locale: string | undefined,
  // The session's publish is the derivation's input, not an incidental read: a memo that saw
  // only the stable handle would cache the answer against a record the user has since edited.
  _published: ReturnType<typeof useFormState>,
): CoverageIssue | undefined {
  let projection: Readonly<Record<string, unknown>> | undefined;
  try {
    projection = { ...form.exportSubmission() };
  } catch {
    // The runtime refuses a projection whose signature covers an omitted target. That refusal is
    // the coverage issue this hook reports; falling back to the bindings lets the host name the
    // missing fields rather than throwing out of render.
    projection = undefined;
  }
  const labels = labelKeysOf(fixture.artifact.fields);
  const labelOf = (fieldId: string): string => {
    const key = labels.get(fieldId);
    return key === undefined ? fieldId : messageTextOf(fixture.artifact, key, locale);
  };
  let issue: CoverageIssue | undefined;
  visitFields(fixture.artifact.fields, (field) => {
    if (issue !== undefined || field.covers === undefined) return;
    const signature = form.getField(field.fieldId);
    if (!signature.visible) return;
    // Coverage is a property of the declaration, not of a captured value: the signer is the
    // server, and it binds every target the field covers when the record is submitted. So a
    // covered target that this record would leave out blocks here, before the first signature
    // is taken, rather than after it on refusal.

    const missing = field.covers.filter((target) => {
      if (projection !== undefined) {
        const value = projection[target];
        return value === undefined || value === null;
      }
      const state = form.getField(target);
      return !state.visible || state.value.kind !== 'value' || state.value.value === null;
    });
    if (missing.length === 0) return;
    issue = {
      message: `${chromeFor(locale).coverageBlocked} ${missing.map(labelOf).join(', ')}.`,
      // The remedy is on the signature control, so the summary line can send the reader there.
      fieldId: field.fieldId,
    };
  });
  return issue;
}

function messageTextOf(
  artifact: AdmittedFixture['artifact'],
  key: string,
  locale: string | undefined,
): string {
  const entry = artifact.messages?.[key];
  const selected = entry?.[locale ?? ''] ?? entry?.[artifact.defaultLocale ?? ''] ?? entry?.['en'];
  if (selected === undefined) return key;
  return typeof selected === 'string' ? selected : selected.source;
}

/** The coverage issue for the current record, re-read whenever the session publishes. */
interface CoverageIssue {
  /** The sentence the summary and the status region state. */
  readonly message: string;
  /** The signature field whose control is the remedy. */
  readonly fieldId: string;
}

function useCoverageIssue(
  fixture: AdmittedFixture,
  locale: string | undefined,
): CoverageIssue | undefined {
  const form = useForm();
  const summary = useFormState();
  // Derive during render. The handle is stable, so the published summary is passed in as the
  // derivation's own input: a memo (manual or the compiler's own) that saw only the handle would
  // answer from the record the session held before the edit, because the summary is the fact
  // that moved. Identity, not a content key, is the signal — a publish that changes no summary
  // fact does not render this hook at all.
  return useMemo(
    () => coverageIssueOf(form, fixture, locale, summary),
    [form, fixture, locale, summary],
  );
}

/** The draft this fixture stored, when it was recorded under the version the artifact carries. */
function reopenedDraft(fixture: AdmittedFixture): DraftState | undefined {
  const draft = readDraft(fixture.name);
  if (
    draft === undefined ||
    draft.schemaId !== fixture.artifact.schemaId ||
    draft.schemaVersion !== fixture.artifact.schemaVersion
  ) {
    return undefined;
  }
  return { draft, origin: 'restored' };
}

/**
 * The sealed report the address bar names, restored from this device's own store.
 *
 * The id is the report hash, so a reload lands on the same receipt rather than on the seed
 * record: the record is finished, and the receipt is what the page owes the reader.
 */
function reopenedReceipt(fixture: AdmittedFixture): ShownReport | undefined {
  const id = new URLSearchParams(window.location.search).get('receipt');
  if (id === null || id === '') return undefined;
  return readReceipt(fixture.name, id);
}

/** Why the receipt the address bar names cannot be shown. */
type RetiredReceipt = 'accepted' | 'unavailable';

/**
 * Why the receipt the address bar names is gone, or `undefined` when it can still be shown.
 *
 * An accepted record retires its offline receipt hash, so a history entry or reload that names
 * it finds no stored receipt. The delivered marker says the record was accepted; its absence
 * says the receipt was swept, expired, or never belonged to this device. A receipt this device
 * still holds is never retired, so a pending receipt under another client's id still opens.
 */
function retiredReceiptOf(admission: FixtureAdmission): RetiredReceipt | undefined {
  if (admission.kind === 'refused') return undefined;
  const id = new URLSearchParams(window.location.search).get('receipt');
  if (id === null || id === '') return undefined;
  if (readReceipt(admission.name, id) !== undefined) return undefined;
  return isReceiptDelivered(admission.name, id) ? 'accepted' : 'unavailable';
}

/**
 * A sealed report with the facts a receipt quotes.
 *
 * The server's record is the authority when it exists: its own id and its submission time. A
 * device-sealed report has neither, so the first eight characters of its digest are the short id
 * and the moment the device sealed it is the recorded time. The full digest stays in the report
 * behind the proof disclosure; it is not the reference a person reads.
 */
function shownReportOf(
  origin: 'server' | 'offline',
  text: string,
  record?: RecordSummary,
  offlineMode?: OfflineReceiptMode,
  draftPersisted?: boolean,
  clientId?: string,
): ShownReport {
  const view = readReportView(text);
  const digest = view?.reportHash ?? sha256Hex(text);
  return {
    origin,
    ...(offlineMode === undefined ? {} : { offlineMode }),
    ...(draftPersisted === undefined ? {} : { draftPersisted }),
    ...(clientId === undefined ? {} : { clientId }),
    text,
    recordedAt: record?.submittedAt ?? new Date().toISOString(),
    recordId: record?.id ?? digest.slice(0, 8),
  };
}

/* -------------------------------------------------------------------- control bar */

/** The principal picker's choices and the failure it reports, one arm per list answer. */
function principalPicker(
  state: PrincipalsView,
  current: string,
): { readonly choices: readonly string[]; readonly failure: string | undefined } {
  switch (state.kind) {
    case 'loaded':
      return {
        choices: state.principals.includes(current)
          ? state.principals
          : [current, ...state.principals],
        failure: undefined,
      };
    case 'loading':
    case 'static':
      return { choices: [current], failure: undefined };
    case 'failed':
      return { choices: [current], failure: state.detail };
    default:
      return assertNever(state);
  }
}

function ControlBar({
  chrome,
  fixtureName,
  fixtureNames,
  onSwitchFixture,
  principal,
  principals,
  onPrincipal,
  onRetryPrincipals,
  locales,
  locale,
  onLocale,
  offline,
  online,
  onOffline,
  onReset,
}: {
  readonly chrome: ReturnType<typeof chromeFor>;
  readonly fixtureName: string;
  readonly fixtureNames: readonly string[];
  readonly onSwitchFixture: (name: string) => void;
  readonly principal: string;
  readonly principals: PrincipalsView;
  readonly onPrincipal: (name: string) => void;
  readonly onRetryPrincipals: () => void;
  readonly locales: readonly string[];
  readonly locale: string | undefined;
  readonly onLocale: (locale: string) => void;
  readonly offline: boolean;
  readonly online: boolean;
  readonly onOffline: (offline: boolean) => void;
  readonly onReset: () => void;
}): ReactElement {
  const { choices: principalChoices, failure: principalsFailure } = principalPicker(
    principals,
    principal,
  );
  return (
    <section
      className="controls"
      aria-label="Session controls"
      lang={locale}
      data-developer-surface=""
    >
      <div className="control">
        <label htmlFor="fixture-select">{chrome.fixture}</label>
        <select
          id="fixture-select"
          value={fixtureName}
          onChange={(event) => {
            onSwitchFixture(event.target.value);
          }}
        >
          {fixtureNames.map((name) => (
            <option key={name} value={name}>
              {showcaseOf(name).title}
            </option>
          ))}
        </select>
      </div>
      <div className="control">
        <label htmlFor="principal-select">{chrome.principal}</label>
        <select
          id="principal-select"
          value={principal}
          disabled={!online || offline || principals.kind !== 'loaded'}
          onChange={(event) => {
            onPrincipal(event.target.value);
          }}
        >
          {principalChoices.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        {principalsFailure === undefined ? null : (
          <div
            role="alert"
            className="notice notice--danger"
            data-principals-failure=""
            data-failure-detail={principalsFailure}
          >
            <p>{chrome.principalsFailed}</p>
            <button type="button" data-principals-retry="" onClick={onRetryPrincipals}>
              {chrome.retry}
            </button>
          </div>
        )}
      </div>
      <div className="control">
        <span className="control__label" id="locale-label">
          {chrome.language}
        </span>
        <nav aria-labelledby="locale-label">
          {locales.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={option === locale}
              onClick={() => {
                onLocale(option);
              }}
            >
              {option}
            </button>
          ))}
        </nav>
      </div>
      <label className="control control--toggle">
        <input
          type="checkbox"
          checked={offline}
          onChange={(event) => {
            onOffline(event.target.checked);
          }}
        />
        {chrome.simulateOffline}
      </label>
      <button type="button" className="control control--action" onClick={onReset}>
        {chrome.resetRecord}
      </button>
      {offline ? (
        <p className="notice notice--warning" data-offline-note="">
          {chrome.offlineNote}
        </p>
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------------ tabs */

function TabList({
  active,
  onSelect,
  chrome,
  locale,
}: {
  readonly active: TabId;
  readonly onSelect: (tab: TabId) => void;
  readonly chrome: ReturnType<typeof chromeFor>;
  readonly locale: string | undefined;
}): ReactElement {
  // Nine tabs in three rows is a third of a phone viewport spent on the inspector. Below the tab
  // breakpoint the form keeps its own tab and every other view moves into one menu, so the
  // respondent's first screen holds the form rather than the navigation.
  const narrow = useMediaQuery('(max-width: 47.999rem)');
  const tab = (id: TabId): ReactElement => (
    <button
      key={id}
      type="button"
      role="tab"
      id={`tab-${id}`}
      aria-selected={id === active}
      aria-controls={`panel-${id}`}
      {...(id === active ? { 'aria-current': 'page' } : {})}
      tabIndex={id === active ? 0 : -1}
      data-tab={id}
      onClick={(event) => {
        onSelect(id);
        // An activation inside the menu is a choice made: close it so the panel is visible.
        event.currentTarget.closest('details')?.removeAttribute('open');
      }}
    >
      {chrome.tabs[id] ?? TAB_LABELS[id]}
    </button>
  );
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    // The tabs in *this* list, in DOM order: the narrow layout splits them across two lists.
    const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')];
    const current = tabs.findIndex((entry) => entry.id === `tab-${active}`);
    if (current < 0) return;
    let next = current;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (current + 1) % tabs.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp')
      next = (current - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    const target = tabs[next];
    const nextId = target?.getAttribute('data-tab');
    if (nextId === undefined) return;
    target?.focus();
    onSelect(nextId as TabId);
  };
  if (narrow) {
    const others = TAB_ORDER.filter((id) => id !== 'form');
    return (
      <div className="tabs tabs--narrow" lang={locale} data-developer-surface="">
        <div
          role="tablist"
          aria-label={chrome.settings}
          className="tabs__list"
          onKeyDown={onKeyDown}
        >
          {tab('form')}
        </div>
        <details className="tabs__more">
          <summary>
            {chrome.moreViews}
            {` (${String(others.length)})`}
          </summary>
          <div
            role="tablist"
            aria-label={chrome.moreViews}
            className="tabs__list tabs__list--more"
            onKeyDown={onKeyDown}
          >
            {others.map((id) => tab(id))}
          </div>
        </details>
      </div>
    );
  }
  return (
    <div
      role="tablist"
      aria-label={chrome.settings}
      className="tabs"
      lang={locale}
      data-developer-surface=""
      onKeyDown={onKeyDown}
    >
      {TAB_ORDER.map((id) => tab(id))}
    </div>
  );
}

/* --------------------------------------------------------------------- form panel */

function FormPanel({
  stage,
  fixture,
  successor,
  record,
  offlineMode,
  queueable,
  principal,
  locale,
  width,
  stored,
  env,
  context,
  report,
  onReport,
  onStartAnother,
}: {
  readonly stage: ConfirmationStage;
  readonly fixture: AdmittedFixture;
  readonly successor: AdmittedFixture | undefined;
  readonly record: ServedRecord | undefined;
  readonly offlineMode: OfflineMode;
  readonly queueable: boolean;
  readonly principal: string;
  readonly locale: string | undefined;
  readonly width: FormWidth;
  readonly stored: DraftState | undefined;
  readonly env: EvaluationEnv;
  readonly context: Readonly<Record<string, unknown>>;
  readonly report: ShownReport | undefined;
  readonly onReport: (report: ShownReport | undefined, receiptId?: string) => void;
  readonly onStartAnother: () => void;
}): ReactElement {
  return (
    <>
      <SubmitPanelBody
        stage={stage}
        fixture={fixture}
        record={record}
        offlineMode={offlineMode}
        queueable={queueable}
        principal={principal}
        locale={locale}
        width={width}
        report={report}
        onReport={onReport}
        onStartAnother={onStartAnother}
      >
        <MediaPreviewPanel online={record !== undefined} locale={locale} />
        {successor === undefined || stored === undefined ? null : (
          <VersionPanel
            fixture={fixture}
            successor={successor}
            draft={stored.draft}
            locale={locale}
            env={env}
            context={context}
          />
        )}
      </SubmitPanelBody>
    </>
  );
}

/**
 * The one action bar: Back, the forward action (Next or Submit), and Save draft.
 *
 * It sits at the end of the form content and nowhere else. On the last page Submit replaces
 * Next. Next is enabled even on a page that is not clean: the press is user intent, so the
 * refusal is spoken rather than prevented — the reason appears as visible text in a live region,
 * focus moves to the summary (or the first invalid control), and the checkpoint bar keeps the
 * count. A disabled Next with only a visually hidden description would refuse in silence to a
 * sighted reader, which is why the enabled-and-announce shape is the one here.
 */
function ActionBar({
  chrome,
  wizard,
  fixture,
  locale,
  form,
  onSave,
  submitted,
  signaturePending,
  onNext,
  onPrevious,
}: {
  readonly chrome: ReturnType<typeof chromeFor>;
  readonly wizard: ReturnType<typeof useWizard>;
  readonly fixture: AdmittedFixture;
  readonly locale: string | undefined;
  readonly form: FormHandle;
  readonly onSave: (draft: SavedDraft) => void;
  readonly submitted: boolean;
  readonly signaturePending: boolean;
  /** Moves the cursor. The caller has already established `canAdvance`. */
  readonly onNext: () => void;
  readonly onPrevious: () => void;
}): ReactElement {
  const summary = useFormState();
  const coverageIssue = useCoverageIssue(fixture, locale);
  const translate = useFormatMessage(locale);
  const issues = useIssueList(fixture.artifact.fields, translate);
  const idPrefix = useIdPrefix();
  const [refusals, setRefusals] = useState(0);
  const verdict = coverageIssue === undefined ? summary.verdict : 'BLOCKED';
  const canSubmit =
    verdict === 'SUBMIT' && !summary.isSubmitting && !submitted && !signaturePending;
  const hasWizard = wizard.stepIds.length > 0;
  const index = wizard.stepId === undefined ? -1 : wizard.visibleStepIds.indexOf(wizard.stepId);
  const last = hasWizard && index === wizard.visibleStepIds.length - 1;
  const issueCount = issues.count + (coverageIssue === undefined ? 0 : 1);
  const checkpoint = wizard.steps.find((step) => step.stepId === wizard.stepId);
  const problemCount = checkpoint?.problemCount ?? wizard.blockedBy.length;
  const refused = hasWizard && !last && refusals > 0 && !wizard.canAdvance;
  const refuse = (): void => {
    setRefusals((count) => count + 1);
    // The summary is the page's own announcement and the element the issue list already made
    // focusable; without one, the first control the browser reports invalid is the answer. A
    // reason that names a field but paints no summary is the last resort, so a refusal is never
    // a click that did nothing.
    const summaryElement = document.querySelector<HTMLElement>('[data-error-summary]');
    if (summaryElement !== null) {
      summaryElement.focus();
      return;
    }
    const invalid = document.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (invalid !== null) {
      invalid.focus();
      return;
    }
    const firstField = wizard.blockedBy.find((problem) => problem.kind === 'field');
    if (firstField?.kind !== 'field') return;
    const { fieldId } = firstField.blocker;
    const rowKey = 'rowKey' in firstField.blocker ? firstField.blocker.rowKey : undefined;
    const binding = rowKey === undefined ? fieldKey({ fieldId }) : fieldKey({ fieldId, rowKey });
    document.getElementById(fieldDomId(idPrefix, binding))?.focus();
  };
  return (
    <div className="action-bar" data-action-bar="">
      <div className="action-bar__actions">
        {/* There is no page before the first one, and a single-page form has no pages at all:
            a permanently disabled Back is a control that can never work. */}
        {hasWizard && index > 0 ? (
          <button
            type="button"
            data-wizard-back=""
            onClick={() => {
              setRefusals(0);
              onPrevious();
            }}
          >
            {chrome.back}
          </button>
        ) : null}
        {hasWizard && !last ? (
          // A distinct element from the Submit it becomes on the last page: reusing the node
          // would let a Next click's default action run after React has changed `type` to
          // `submit`, which submits a form the reader only asked to advance.
          <button
            key="next"
            type="button"
            data-wizard-next=""
            data-step-can-advance={String(wizard.canAdvance)}
            className="action-bar__forward"
            {...(refused ? { 'aria-describedby': 'step-next-reason' } : {})}
            onClick={() => {
              if (!wizard.canAdvance) {
                refuse();
                return;
              }
              setRefusals(0);
              onNext();
            }}
          >
            {chrome.next}
          </button>
        ) : (
          <button
            key="submit"
            type="submit"
            data-wizard-submit=""
            data-submit-verdict={verdict}
            className="action-bar__forward"
            disabled={!canSubmit}
            {...(signaturePending ? { 'aria-busy': true } : {})}
            {...(canSubmit ? {} : { 'aria-describedby': 'step-submit-reason' })}
          >
            {submitted ? chrome.submitted : chrome.submit}
          </button>
        )}
        <button
          type="button"
          data-save-draft=""
          onClick={() => {
            const draft = trySavedDraftOf(form, fixture);
            if (draft !== undefined) onSave(draft);
          }}
        >
          {chrome.saveDraft}
        </button>
      </div>
      {refused ? (
        <p id="step-next-reason" className="action-bar__reason" role="status">
          {chrome.stepBlocked(problemCount)}
        </p>
      ) : null}
      {(!hasWizard || last) && !canSubmit ? (
        <p id="step-submit-reason" className="ax-visually-hidden">
          {signaturePending ? chrome.submitApplyingSignature : chrome.submitBlocked(issueCount)}
        </p>
      ) : null}
    </div>
  );
}

/** Where the submission lifecycle stands, read synchronously by the capture and submit guards. */
type SubmissionPhase = 'editing' | 'submitting' | 'sealed';

/** Follows the shared session's submission slot without subscribing the whole workspace panel. */
function SubmissionPhaseSync({
  submitted,
  submissionPhaseRef,
  autosaveTimer,
  resumeAutosave,
}: {
  readonly submitted: boolean;
  readonly submissionPhaseRef: RefObject<SubmissionPhase>;
  readonly autosaveTimer: RefObject<number | undefined>;
  readonly resumeAutosave: () => void;
}): null {
  const summary = useFormState();
  useLayoutEffect(() => {
    // A refusal can settle while a different panel instance is mounted after a tab round-trip.
    // Only the submitting arm reopens here: the session's final false publish may arrive before
    // the receipt render, and must not undo publish's synchronous seal in that gap.
    if (submitted) return;
    if (summary.isSubmitting) {
      submissionPhaseRef.current = 'submitting';
      return;
    }
    if (submissionPhaseRef.current === 'submitting') {
      submissionPhaseRef.current = 'editing';
    }
    // The lifecycle scope owns the autosave timer above the Form/Schema tab remount boundary,
    // so this effect resumes any autosave deferred by the submitting phase once the session
    // returns to editing. A sealed receipt returns above and never admits that write.
    if (autosaveTimer.current !== undefined) resumeAutosave();
  }, [summary.isSubmitting, submitted, submissionPhaseRef, autosaveTimer, resumeAutosave]);
  return null;
}

/** The submission lifecycle owned above the Form/Schema tab remount boundary. */
interface SubmissionLifecycleState {
  readonly submissionError: SubmitFailure | undefined;
  readonly setSubmissionError: (error: SubmitFailure | undefined) => void;
  readonly isEditingSubmission: () => boolean;
  readonly isLifecycleActive: () => boolean;
  readonly beginSubmission: () => void;
  readonly sealSubmission: () => void;
  readonly settleSubmission: () => void;
  readonly signaturePending: boolean;
  readonly hasPendingSignature: () => boolean;
  readonly beginSignatureCapture: () => void;
  readonly finishSignatureCapture: () => void;
  readonly scheduleAutosave: () => void;
  readonly cancelAutosave: () => void;
  readonly persist: (draft: SavedDraft) => boolean;
}

interface SubmissionLifecycle {
  readonly state: SubmissionLifecycleState;
  readonly submissionPhase: RefObject<SubmissionPhase>;
  readonly saveTimer: RefObject<number | undefined>;
}

const SubmissionLifecycleContext = createContext<SubmissionLifecycleState | undefined>(undefined);

function useSubmissionLifecycle({
  fixture,
  onSave,
  submitted,
}: {
  readonly fixture: AdmittedFixture;
  readonly onSave: (draft: SavedDraft) => boolean;
  readonly submitted: boolean;
}): SubmissionLifecycle {
  const form = useForm();
  const [submissionError, setSubmissionError] = useState<SubmitFailure | undefined>(undefined);
  const submissionPhase = useRef<SubmissionPhase>(submitted ? 'sealed' : 'editing');
  useLayoutEffect(() => {
    // publish seals synchronously; this keeps the ref honest for every other route into and out
    // of the receipt (reopening one, or starting another record).
    if (submitted) {
      submissionPhase.current = 'sealed';
    } else if (submissionPhase.current === 'sealed') {
      submissionPhase.current = 'editing';
    }
  }, [submitted]);
  const isEditingSubmission = useCallback((): boolean => submissionPhase.current === 'editing', []);
  const active = useRef(true);
  const isLifecycleActive = useCallback((): boolean => active.current, []);
  // How many host signature captures are still committing, held above the Form/Schema remount
  // boundary so a tab round-trip cannot show Submit as ready while a capture is in flight.
  const [pendingSignatures, setPendingSignatures] = useState(0);
  const pendingSignatureCount = useRef(0);
  const hasPendingSignature = useCallback((): boolean => pendingSignatureCount.current > 0, []);
  const beginSignatureCapture = useCallback((): void => {
    pendingSignatureCount.current += 1;
    setPendingSignatures((count) => count + 1);
  }, []);
  const finishSignatureCapture = useCallback((): void => {
    if (!active.current) return;
    pendingSignatureCount.current -= 1;
    setPendingSignatures((count) => count - 1);
  }, []);
  const beginSubmission = useCallback((): void => {
    submissionPhase.current = 'submitting';
  }, []);
  const sealSubmission = useCallback((): void => {
    submissionPhase.current = 'sealed';
  }, []);
  const settleSubmission = useCallback((): void => {
    if (submissionPhase.current === 'submitting') submissionPhase.current = 'editing';
  }, []);
  const saveTimer = useRef<number | undefined>(undefined);
  /**
   * The committed record this page last persisted, so a repaint is not mistaken for an edit.
   *
   * The DOM events that drive autosave fire for every control interaction, including one the
   * session staged for confirmation: a selection of an unavailable option commits nothing, and
   * a draft written on that event would claim a change the record never took. The signature is
   * read from committed state, so the write happens exactly when that state moved.
   */
  const [autosaveBaseline] = useState<string | undefined>(() => {
    const draft = trySavedDraftOf(form, fixture);
    return draft === undefined ? undefined : draftSignature(draft);
  });
  const autosaved = useRef(autosaveBaseline);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      if (saveTimer.current !== undefined) {
        window.clearTimeout(saveTimer.current);
        saveTimer.current = undefined;
      }
    };
  }, []);
  /** Stores one draft and records the baseline only when storage accepted it. */
  const persist = useCallback(
    (draft: SavedDraft): boolean => {
      const kept = onSave(draft);
      if (kept) autosaved.current = draftSignature(draft);
      return kept;
    },
    [onSave],
  );
  const cancelAutosave = useCallback((): void => {
    if (saveTimer.current !== undefined) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = undefined;
    }
  }, []);
  const scheduleAutosave = useCallback((): void => {
    // A sealed record is finished: nothing typed afterwards is a draft of it.
    if (submitted) return;
    if (saveTimer.current !== undefined) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      // The event that scheduled this timer may precede a submit, a tab switch, or the
      // receipt's synchronous seal. Re-read the phase so none of those admits a late write.
      if (submissionPhase.current !== 'editing') return;
      // A settled timer is no deferred work; only the submitting-phase return keeps the
      // marker so the phase sync resumes this autosave.
      saveTimer.current = undefined;
      const draft = trySavedDraftOf(form, fixture);
      if (draft === undefined) return;
      if (draftSignature(draft) === autosaved.current) return;
      // The explicit Save button and the autosave share one path, so a refused write paints the
      // same note in both places and the next successful write takes it away.
      persist(draft);
    }, 0);
  }, [submitted, form, fixture, persist]);
  return {
    state: {
      submissionError,
      setSubmissionError,
      isEditingSubmission,
      isLifecycleActive,
      beginSubmission,
      sealSubmission,
      settleSubmission,
      signaturePending: pendingSignatures > 0,
      hasPendingSignature,
      beginSignatureCapture,
      finishSignatureCapture,
      scheduleAutosave,
      cancelAutosave,
      persist,
    },
    submissionPhase,
    saveTimer,
  };
}

function SubmissionLifecycleScope({
  fixture,
  onSave,
  submitted,
  children,
}: {
  readonly fixture: AdmittedFixture;
  readonly onSave: (draft: SavedDraft) => boolean;
  readonly submitted: boolean;
  readonly children: ReactNode;
}): ReactElement {
  const { state, submissionPhase, saveTimer } = useSubmissionLifecycle({
    fixture,
    onSave,
    submitted,
  });
  return (
    <SubmissionLifecycleContext.Provider value={state}>
      <SubmissionPhaseSync
        submitted={submitted}
        submissionPhaseRef={submissionPhase}
        autosaveTimer={saveTimer}
        resumeAutosave={state.scheduleAutosave}
      />
      {children}
    </SubmissionLifecycleContext.Provider>
  );
}

function useSubmissionLifecycleState(): SubmissionLifecycleState {
  const lifecycle = useContext(SubmissionLifecycleContext);
  if (lifecycle === undefined) {
    throw new Error('SubmitPanel requires a submission lifecycle scope');
  }
  return lifecycle;
}

interface SubmitPanelBodyProps {
  readonly stage: ConfirmationStage;
  readonly fixture: AdmittedFixture;
  readonly record: ServedRecord | undefined;
  readonly offlineMode: OfflineMode;
  readonly queueable: boolean;
  readonly principal: string;
  readonly locale: string | undefined;
  readonly width: FormWidth;
  readonly report: ShownReport | undefined;
  readonly onReport: (report: ShownReport | undefined, receiptId?: string) => void;
  readonly onStartAnother: () => void;
  readonly children?: ReactNode;
}

interface SubmitPanelProps extends SubmitPanelBodyProps {
  readonly onSave: (draft: SavedDraft) => boolean;
}

/** The form body, the submit action and the receipt it produces, with a lifecycle of its own. */
export function SubmitPanel({ onSave, ...body }: SubmitPanelProps): ReactElement {
  return (
    <SubmissionLifecycleScope
      fixture={body.fixture}
      onSave={onSave}
      submitted={body.report !== undefined}
    >
      <SubmitPanelBody {...body} />
    </SubmissionLifecycleScope>
  );
}

function SubmitPanelBody({
  stage,
  fixture,
  record,
  offlineMode,
  queueable,
  principal,
  locale,
  width,
  report,
  onReport,
  onStartAnother,
  children,
}: SubmitPanelBodyProps): ReactElement {
  const translate = useFormatMessage(locale);
  const chrome = chromeFor(locale);
  const copy = useHostCopy();
  const form = useForm();
  // The capture panels are host UI, not renderer controls: the actions below ask this bridge
  // for bytes and it mounts one dialog beside the form for the lifetime of the record.
  const {
    media: captureMedia,
    signature: captureSignature,
    barcode: scanBarcode,
    dialog: captureDialog,
  } = useCaptureHost();
  // One cursor for the whole surface: the renderer's step buttons move this object and the
  // footer reads the same id, so the host never mirrors the renderer's private state.
  const wizard = useWizard();
  // A phone is a device column whatever the chosen measure: the shared renderer's mobile grid
  // collapse is only reliable when the form states `narrow`, so the viewport decides there.
  const phoneWidth = useMediaQuery('(max-width: 34rem)');
  const formWidth: FormWidth = phoneWidth ? 'narrow' : width;
  // The checkpoint bar is the renderer's, and the cursor it reads is this one. Its visited
  // history comes from the wizard's own effect on the cursor, so a page is complete because the
  // reader left it clean — not because the host kept a second mirror of the same fact.
  const nextStep = (): void => {
    wizard.next();
  };
  const previousStep = (): void => {
    wizard.previous();
  };
  const {
    submissionError,
    setSubmissionError,
    isEditingSubmission,
    isLifecycleActive,
    beginSubmission,
    sealSubmission,
    settleSubmission,
    signaturePending,
    hasPendingSignature,
    beginSignatureCapture,
    finishSignatureCapture,
    cancelAutosave,
    scheduleAutosave,
    persist,
  } = useSubmissionLifecycleState();
  const submitted = report !== undefined;
  const submitFailure =
    submissionError === undefined ? undefined : submitFailureCopy(submissionError, chrome);
  const queueUnavailable = useQueueUnavailable();
  const effectiveReport: ShownReport | undefined =
    report !== undefined && report.offlineMode === 'queued' && queueUnavailable
      ? { ...report, offlineMode: 'local-only' }
      : report;
  const reportView =
    effectiveReport !== undefined ? readReportView(effectiveReport.text) : undefined;
  /**
   * Stores and announces one sealed report.
   *
   * The receipt id is the report hash, so the same record has one id wherever it is read, and
   * `?receipt=<id>` addresses it after a reload. The draft is cleared on success, so the stored
   * receipt is the only thing that can bring the page back to the same record.
   */
  const publish = (next: ShownReport): void => {
    // Sealing is synchronous so a capture admitted in the same turn reads the new phase at once.
    sealSubmission();
    const view = readReportView(next.text);
    const receiptId = view?.reportHash ?? sha256Hex(next.text);
    const persisted: ShownReport = next.principal === undefined ? { ...next, principal } : next;
    writeReceipt(fixture.name, receiptId, persisted);
    onReport(persisted, receiptId);
  };
  /** Aligns the inert form with the snapshot sealed by the receipt without changing row ids. */
  const reconcileSnapshot = (draft: SavedSnapshot, sessionWrites: SessionWriteSnapshot): void => {
    const current = trySavedDraftOf(form, fixture);
    if (current !== undefined && draftSignature(current) === draftSignature(draft)) return;
    resetPublishedSnapshot(form, fixture, draft, sessionWrites);
  };
  // The capture checkpoints read the same synchronous phase the submission guard writes: a
  // signature is admitted while the record is being edited and refused the moment it is not.
  const canSign = useCallback(
    () => isLifecycleActive() && isEditingSubmission(),
    [isLifecycleActive, isEditingSubmission],
  );
  const captureSignatureAction = useCallback(
    async (fieldId: string, request?: SignatureCaptureRequest): Promise<string | undefined> => {
      // A served submission seals the record between this turn's check and the next render, so
      // the refusal here reads the same synchronous phase the submission guard writes.
      if (!isEditingSubmission()) {
        return chromeFor(locale).signatureWhileSubmitting;
      }
      const captureAction = signatureCaptureWith(
        form,
        fixture,
        principal,
        captureSignature,
        locale,
        canSign,
      );
      beginSignatureCapture();
      // The release rides the capture promise itself: `finally` settles the count on resolution
      // and rejection alike, and hands a rejection on to the control that reports it. A producer
      // that throws before returning its promise is released before the throw is rethrown. The
      // compiler cannot lower a `try/finally` here, so the count must not be settled in one.
      let capture: Promise<string | undefined>;
      try {
        capture = captureAction(fieldId, request);
      } catch (error) {
        finishSignatureCapture();
        throw error;
      }
      return capture.finally(finishSignatureCapture);
    },
    [
      form,
      fixture,
      principal,
      captureSignature,
      locale,
      canSign,
      isEditingSubmission,
      beginSignatureCapture,
      finishSignatureCapture,
    ],
  );
  const actions = useMemo<HostActions>(() => {
    const base: HostActions = {
      scanBarcode: (fieldId, request) => scanBarcode(fieldId, request),
      capturePosition: (_fieldId, request) => captureBrowserPosition(request),
    };
    if (record === undefined) return base;
    return {
      ...base,
      captureSignature: captureSignatureAction,
      captureMedia: (fieldId, request) => captureMedia(fieldId, request),
      mediaSrc: mediaUrlOf,
    };
  }, [record, captureMedia, scanBarcode, captureSignatureAction]);
  return (
    <form
      onInput={scheduleAutosave}
      onChange={scheduleAutosave}
      onBlur={scheduleAutosave}
      onSubmit={(event) => {
        event.preventDefault();
        // The phase ref, not the `submitted` state, is the gate: a capture and a submission can
        // fire in one turn, and the state would not have landed yet for either guard.
        if (!isEditingSubmission() || hasPendingSignature()) return;
        beginSubmission();
        onReport(undefined);
        setSubmissionError(undefined);
        void form
          .handleSubmit(async (values) => {
            if (record === undefined) {
              const outcome = offlineReportOf(fixture, values);
              const mode: OfflineReceiptMode | undefined =
                offlineMode === 'simulated'
                  ? 'simulated'
                  : queueable
                    ? readQueueUnavailable()
                      ? 'local-only'
                      : 'queued'
                    : undefined;
              if (outcome.kind === 'text') {
                const draft = savedDraftOf(form, fixture);
                const draftPersisted = mode === 'queued' ? writeDraft(fixture.name, draft) : false;
                const clientId = mode === 'queued' ? newClientId() : undefined;
                const shown = shownReportOf(
                  'offline',
                  outcome.text,
                  undefined,
                  mode,
                  draftPersisted,
                  clientId,
                );
                const receiptId = readReportView(shown.text)?.reportHash ?? sha256Hex(shown.text);
                rememberOfflineSubmission(fixture.name, receiptId, {
                  schemaId: fixture.artifact.schemaId,
                  schemaVersion: fixture.artifact.schemaVersion,
                  values,
                });
                publish(shown);
              } else {
                setSubmissionError({ kind: 'failed', detail: outcome.detail });
              }
              return;
            }
            // The full snapshot is captured before the request leaves: it includes readable
            // read-only values and every row identity, so a local seal and its receipt agree even
            // if the form moves while the transport is in flight. The exported `values` stay
            // writable-only for the wire body and the queued record.
            const submittedDraft = savedDraftOf(form, fixture);
            const submittedSessionWrites = form.getSessionWrites();
            const clientId = newClientId();
            const answer = await submitServed(
              fixture.name,
              values,
              clientId,
              fixture.artifact.schemaVersion,
              principal,
            );
            // Resetting or closing the workspace retires this scope. The old record's answer
            // must not write storage or publish a receipt into its replacement.
            if (!isLifecycleActive()) return;
            if (answer.kind === 'accepted') {
              publish(shownReportOf('server', answer.report, answer.record));
              clearDraft(fixture.name);
              reconcileSnapshot(submittedDraft, submittedSessionWrites);
            } else if (answer.kind === 'refused') {
              setSubmissionError({ kind: 'refused' });
            } else {
              // The record is served, but the network did not carry the submission (or the
              // server could not answer). Seal the same record on this device and queue it when
              // browser queueing is available, using the submit-start snapshot and the same
              // idempotency key so a retry cannot seal a second record. Remember the writable
              // values in memory too so a refused draft write never causes the queue to
              // substitute the fixture seed.
              // An edit admitted while the request was in flight may already have an autosave
              // queued. It must not replace the submitted snapshot persisted for this receipt.
              cancelAutosave();
              const draftPersisted = writeDraft(fixture.name, submittedDraft);
              const offline = offlineReportOf(fixture, submittedDraft.values);
              if (offline.kind === 'text') {
                const mode: OfflineReceiptMode = readQueueUnavailable() ? 'local-only' : 'queued';
                const shown = shownReportOf(
                  'offline',
                  offline.text,
                  undefined,
                  mode,
                  draftPersisted,
                  mode === 'queued' ? clientId : undefined,
                );
                const receiptId = readReportView(shown.text)?.reportHash ?? sha256Hex(shown.text);
                rememberOfflineSubmission(fixture.name, receiptId, {
                  schemaId: fixture.artifact.schemaId,
                  schemaVersion: fixture.artifact.schemaVersion,
                  values,
                });
                publish(shown);
                reconcileSnapshot(submittedDraft, submittedSessionWrites);
              } else {
                setSubmissionError({ kind: 'failed', detail: answer.detail });
              }
            }
          })
          .catch((error: unknown) => {
            setSubmissionError(
              error instanceof Error
                ? { kind: 'failed', detail: error.message }
                : { kind: 'failed' },
            );
          })
          .finally(() => {
            // Every path that published a receipt sealed the phase in `publish`; a submission
            // that exits without one (served refusal, transport failure, failed evaluation)
            // reopens the record for editing and for signing.
            settleSubmission();
          });
      }}
    >
      <HostActionsContext.Provider value={actions}>
        {/* A sealed record is finished: the receipt owns the page, and the form below it is
            inert so a stray click cannot edit a record the server has already closed. */}
        <div {...(submitted ? { inert: true } : {})} data-sealed={submitted ? '' : undefined}>
          <SharedChromeLanguage>
            <FieldHints fixture={fixture}>
              <RenderedForm
                // A buffered number's text is printed when the control mounts and the binding
                // keeps it until the value changes. The locale decides how that text is read,
                // so a switch has to reprint it: remounting the tree is the host's way to do
                // that without touching the wire. Committed values live in the provider, not
                // here, so nothing a user saved is lost; only uncommitted buffer text is.
                key={locale ?? 'canonical'}
                width={formWidth}
                fields={fixture.artifact.fields}
                translate={translate}
                {...(locale === undefined ? {} : { locale })}
              />
            </FieldHints>
          </SharedChromeLanguage>
          {/* A document that declares an alternative or a condition on an option is the one the
              confirmation journey is for; every other form keeps the summary it already had. The
              same declaration is what makes a write stage at all: a store stages a change set
              only when it adds a blocker that offers alternatives, so a form without the panel
              has nothing that could wait for one. */}
          {declaresAlternatives(fixture.artifact) ? (
            <Configurator
              stage={stage}
              fields={fixture.artifact.fields}
              display={copy.display}
              onApplied={scheduleAutosave}
              {...(locale === undefined ? {} : { locale })}
            />
          ) : null}
          {children}
          <p role="status" aria-live="polite" data-submit-status="">
            {effectiveReport === undefined || reportView === undefined
              ? ''
              : receiptOutcomeText(
                  reportView,
                  chrome,
                  effectiveReport.origin,
                  effectiveReport.offlineMode,
                )}
          </p>
          {submitFailure === undefined ? null : (
            <p role="alert" id="submission-error" data-failure-detail={submitFailure.detail}>
              {submitFailure.text}
            </p>
          )}
          <ActionBar
            chrome={chrome}
            wizard={wizard}
            fixture={fixture}
            locale={locale}
            form={form}
            onSave={persist}
            submitted={submitted}
            signaturePending={signaturePending}
            onNext={nextStep}
            onPrevious={previousStep}
          />
        </div>
        {/* The capture panels and the scan dialog are host UI in the page's language, so they
            read the locale the form was opened in rather than the renderer's default. */}
        <LocaleContext.Provider value={locale}>{captureDialog}</LocaleContext.Provider>
      </HostActionsContext.Provider>
      {effectiveReport === undefined ? null : (
        <Receipt
          report={effectiveReport}
          view={reportView}
          chrome={chrome}
          principal={principal}
          onStartAnother={onStartAnother}
          locale={locale}
          settledByServer={serverSettledIn(fixture, record)}
          title={
            fixture.artifact.titleKey === undefined
              ? fixture.name
              : translate(fixture.artifact.titleKey)
          }
        />
      )}
    </form>
  );
}

/** Whether a report body still hashes to the hash it states. */
function verifyReportText(text: string): 'match' | 'mismatch' {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed)) return 'mismatch';
    const stated = parsed['reportHash'];
    if (typeof stated !== 'string') return 'mismatch';
    const { reportHash: _stated, ...body } = parsed;
    return sha256Hex(canonicalizeRestricted(body)) === stated ? 'match' : 'mismatch';
  } catch {
    return 'mismatch';
  }
}

/** The file name a downloaded report carries: its own hash, or the record's origin. */
function reportFileName(report: ShownReport, view: ReturnType<typeof readReportView>): string {
  const hash = view?.reportHash;
  return `axiom-${report.origin}-${hash === undefined ? 'report' : hash.slice(0, 12)}.json`;
}

/** The recorded time in the reader's locale, with the machine spelling kept in `dateTime`. */
function recordedAtText(recordedAt: string, locale: string | undefined): string {
  return formatInstantValue(recordedAt, locale);
}

/** A receipt for a sealed or offline report; the canonical JSON stays behind a disclosure. */
function Receipt({
  report,
  view,
  chrome,
  principal,
  onStartAnother,
  locale,
  settledByServer,
  title,
}: {
  readonly report: ShownReport;
  readonly view: ReturnType<typeof readReportView>;
  readonly chrome: ReturnType<typeof chromeFor>;
  readonly principal: string;
  readonly onStartAnother: () => void;
  readonly locale: string | undefined;
  /** Whether this record left a value or a check for the server to settle. */
  readonly settledByServer: boolean;
  readonly title: string;
}): ReactElement {
  const heading = useRef<HTMLHeadingElement | null>(null);
  const body = useRef<HTMLPreElement | null>(null);
  const [verification, setVerification] = useState<'match' | 'mismatch' | undefined>(undefined);
  // The receipt replaces a live form, so focus follows the outcome: a screen-reader user is
  // told the record left and where it went, rather than being left on a disabled Submit.
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const download = (): void => {
    const blob = new Blob([report.text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = reportFileName(report, view);
    anchor.click();
    URL.revokeObjectURL(url);
  };
  return (
    <section
      className="receipt"
      data-receipt=""
      data-receipt-principal={report.principal ?? principal}
      {...(report.clientId === undefined ? {} : { 'data-receipt-client-id': report.clientId })}
      {...(report.draftPersisted === false ? { 'data-draft-persisted': 'false' } : {})}
      {...(report.offlineMode === undefined ? {} : { 'data-offline-mode': report.offlineMode })}
      aria-labelledby="receipt-title"
      lang={locale}
    >
      {/* Plain words first: what happened, when it was recorded, and the short id a person can
          quote. The machine evidence (the report digest, the status token and the canonical
          body) is not part of the confirmation; it lives behind the proof disclosure below,
          because a person quoting a receipt needs a sentence and a short id, not a digest. */}
      <div data-receipt-confirmation="">
        <h2 id="receipt-title" ref={heading} tabIndex={-1}>
          {report.origin === 'server' ? chrome.receiptSent : chrome.receiptSavedLocal}
        </h2>
        <p className="receipt__subject" data-receipt-subject="">
          {title}
        </p>
        <p className="receipt__outcome" data-receipt-outcome={receiptOutcome(view, report.origin)}>
          {receiptOutcomeText(view, chrome, report.origin, report.offlineMode)}
        </p>
        <p data-receipt-recorded="">
          {chrome.receiptRecordedAt}:{' '}
          <time dateTime={report.recordedAt}>{recordedAtText(report.recordedAt, locale)}</time>
        </p>
        {report.origin === 'server' && settledByServer ? (
          <p data-receipt-settled="">{chrome.receiptSettled}</p>
        ) : null}
        <p data-receipt-record-id="">
          {chrome.receiptRecordId}: <code data-receipt-record-id-value="">{report.recordId}</code>
        </p>
        <p data-report-origin={report.origin}>
          {report.origin === 'server' ? chrome.receiptServer : chrome.receiptOffline}
        </p>
        <div className="receipt__actions">
          <button type="button" data-start-another="" onClick={onStartAnother}>
            {chrome.startAnother}
          </button>
        </div>
      </div>
      {/* The proof is machine material: the report digest, the status token, the actions that
          check it and the canonical body. It is closed until the reader asks for it, and marked
          as the developer surface so the copy gate does not demand plain words of the engine's
          own spelling. */}
      <details className="disclosure receipt__proof" data-developer-surface="">
        <summary>{chrome.receiptProof}</summary>
        <p className="receipt__hash">
          {chrome.receiptHash}: <code data-receipt-hash="">{view?.reportHash ?? 'absent'}</code>
        </p>
        <p className="receipt__verdict" data-receipt-verdict={view?.status ?? 'UNKNOWN'}>
          <strong>{view?.status ?? 'UNKNOWN'}</strong>
        </p>
        <div className="receipt__actions">
          <button
            type="button"
            data-verify-report=""
            onClick={() => {
              // The hash is recomputed from the body as it is painted, not from the sealed value:
              // a reader who edits the JSON in the page must see the mismatch.
              setVerification(verifyReportText(body.current?.textContent ?? report.text));
            }}
          >
            {chrome.verify}
          </button>
          <button type="button" data-download-report="" onClick={download}>
            {chrome.download}
          </button>
          <button type="button" data-print-report="" onClick={() => window.print()}>
            {chrome.print}
          </button>
        </div>
        {verification === undefined ? null : (
          <p
            className="receipt__verify"
            data-verify={verification}
            role={verification === 'mismatch' ? 'alert' : 'status'}
          >
            {verification === 'match' ? chrome.verifyMatch : chrome.verifyMismatch}
          </p>
        )}
        {/* The one English block on the page: the canonical body is an English-keyed JSON
            document, while the chrome around it speaks the reader's locale. */}
        <pre ref={body} data-testid="report" dir="ltr" lang="en">
          {report.text}
        </pre>
      </details>
    </section>
  );
}

/**
 * The reader-facing outcome of a receipt.
 *
 * The report's `status` is a machine verdict; a person is told what it means for them. The
 * attribute keeps the verdict addressable for the host and the lanes without printing it.
 */
function receiptOutcome(
  view: ReturnType<typeof readReportView>,
  origin: ShownReport['origin'],
): 'accepted' | 'deferred' | 'refused' {
  if (view === undefined) return 'refused';
  if (origin === 'offline') {
    // A device-sealed report was never received or attested by a server, so even a local PASS
    // is deferred until a server accepts it rather than announced as recorded.
    if (view.status === 'PASS' || view.status === 'DEFERRED') return 'deferred';
    return 'refused';
  }
  if (view.status === 'PASS') return 'accepted';
  if (view.status === 'DEFERRED') return 'deferred';
  // A server-origin receipt exists only after the server accepted and sealed the record. An
  // access-skipped rule keeps the sealed report UNKNOWN without making that transport outcome a
  // refusal; an offline UNKNOWN still means this device could not settle the record.
  if (view.status === 'UNKNOWN') return 'accepted';
  return 'refused';
}

function receiptOutcomeText(
  view: ReturnType<typeof readReportView>,
  chrome: ReturnType<typeof chromeFor>,
  origin: ShownReport['origin'],
  offlineMode?: OfflineReceiptMode,
): string {
  switch (receiptOutcome(view, origin)) {
    case 'accepted':
      return chrome.receiptAccepted;
    case 'deferred':
      if (offlineMode === 'simulated') return chrome.receiptSimulatedOffline;
      if (offlineMode === 'local-only') return chrome.receiptLocalOnly;
      return chrome.receiptDeferred;
    case 'refused':
      return chrome.receiptNotAccepted;
  }
}

type MediaFieldLocation =
  | { readonly kind: 'top'; readonly fieldId: string }
  | { readonly kind: 'row'; readonly arrayFieldId: string; readonly fieldId: string };

/** Attachments recorded on the form, previewed from the demo server's in-memory bytes. */
function MediaPreviewPanel({
  online,
  locale,
}: {
  readonly online: boolean;
  readonly locale: string | undefined;
}): ReactElement | null {
  const fields = useFields();
  const chrome = chromeFor(locale);
  const media = mediaFieldsOf(fields);
  if (media.length === 0) return null;
  return (
    <section className="media-preview" aria-label={chrome.attachedPhotos} data-media-panel="">
      <h2>{chrome.attachedPhotos}</h2>
      <ul>
        {media.map((entry) =>
          entry.kind === 'top' ? (
            <MediaPreview
              key={entry.fieldId}
              fieldId={entry.fieldId}
              online={online}
              locale={locale}
            />
          ) : (
            <RowMediaPreview
              key={`${entry.arrayFieldId}:${entry.fieldId}`}
              arrayFieldId={entry.arrayFieldId}
              fieldId={entry.fieldId}
              online={online}
              locale={locale}
            />
          ),
        )}
      </ul>
    </section>
  );
}

function RowMediaPreview({
  arrayFieldId,
  fieldId,
  online,
  locale,
}: {
  readonly arrayFieldId: string;
  readonly fieldId: string;
  readonly online: boolean;
  readonly locale: string | undefined;
}): ReactElement {
  const array = useFieldArray(arrayFieldId);
  return (
    <>
      {array.rows.map((row) => (
        <MediaPreview
          key={row.renderKey}
          fieldId={fieldId}
          rowKey={row.rowKey}
          online={online}
          locale={locale}
        />
      ))}
    </>
  );
}

function MediaPreview({
  fieldId,
  rowKey,
  online,
  locale,
}: {
  readonly fieldId: string;
  readonly rowKey?: string | number;
  readonly online: boolean;
  readonly locale: string | undefined;
}): ReactElement | null {
  const field = useField(fieldId, rowKey);
  const translate = useFormatMessage(locale);
  const labelKey = field.descriptor.labelKey;
  const label = labelKey === undefined ? fieldId : translate(labelKey);
  const values: readonly unknown[] = Array.isArray(field.value) ? field.value : [field.value];
  const present = values.filter(isMediaRecord);
  if (present.length === 0) return null;
  return (
    <li data-media-preview={fieldId}>
      <strong>{label}</strong>
      <div className="media-preview__items">
        {present.map((media) => {
          const src = mediaUrlOf(media);
          return (
            <figure key={media.id}>
              {online && src !== undefined && media.mime.startsWith('image/') ? (
                <img src={src} alt="" width={96} height={72} />
              ) : online && src !== undefined && media.mime.startsWith('audio/') ? (
                <audio src={src} controls preload="metadata" aria-label={label} />
              ) : online && src !== undefined ? (
                <a href={src} rel="noreferrer" target="_blank">
                  {media.mime}
                </a>
              ) : null}
              <figcaption>
                {media.mime} · {String(media.byteSize)} B
              </figcaption>
            </figure>
          );
        })}
      </div>
    </li>
  );
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function mediaFieldsOf(
  fields: readonly CompiledField[],
  enclosingArrayId?: string,
): readonly MediaFieldLocation[] {
  const found: MediaFieldLocation[] = [];
  for (const field of fields) {
    if (field.primitive === 'media_ref' || field.items?.primitive === 'media_ref') {
      found.push(
        enclosingArrayId === undefined
          ? { kind: 'top', fieldId: field.fieldId }
          : { kind: 'row', arrayFieldId: enclosingArrayId, fieldId: field.fieldId },
      );
    }
    if (field.fields !== undefined) {
      if (field.primitive === 'array') {
        // v1 addresses top-level array rows only; skip arrays nested inside another array row.
        if (enclosingArrayId === undefined) {
          found.push(...mediaFieldsOf(field.fields, field.fieldId));
        }
      } else {
        found.push(...mediaFieldsOf(field.fields, enclosingArrayId));
      }
    }
  }
  return found;
}

/**
 * Host hints the shared renderer cannot know: a money field's currency, and `inputmode` for an
 * amount. They are added to the control labels and attributes, not the wire, and a mutation
 * observer keeps them on rows added after the first paint.
 *
 * An amount's text already carries its currency (`AUD 120.00`); a second "AUD · 2 dp" label
 * would restate the engine's vocabulary rather than the reader's. A date's control prints its
 * own locale spelling, so the host adds no format claim that could contradict it.
 */
function FieldHints({
  fixture,
  children,
}: {
  readonly fixture: AdmittedFixture;
  readonly children: ReactElement;
}): ReactElement {
  const scope = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const root = scope.current;
    if (root === null) return;
    const annotate = (): void => {
      for (const control of root.querySelectorAll<HTMLElement>('[data-binding]')) {
        const fieldId = control.getAttribute('data-binding');
        if (fieldId === null) continue;
        const declaration = declarationIn(fixture.artifact.fields, fieldId);
        if (declaration === undefined) continue;
        if (declaration.primitive === 'money') {
          control.querySelector('input')?.setAttribute('inputmode', 'decimal');
        }
      }
    };
    annotate();
    const observer = new MutationObserver(annotate);
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
    };
  }, [fixture.artifact]);
  return (
    <div ref={scope} className="field-hints">
      {children}
    </div>
  );
}

/**
 * Wraps the rendered form in its language scope container.
 *
 * The shared adapter localizes its own chrome through `formCopy(locale)`, so no element inside
 * this scope needs an English override. The canonical JSON body is the one English block on the
 * page and carries its own `lang="en"` attribute.
 */
function SharedChromeLanguage({ children }: { readonly children: ReactElement }): ReactElement {
  return <div className="axiom-lang-scope">{children}</div>;
}

/** The one summary region: the shared adapter's announced, linked list of visible failures. */
function WorkspaceIssues({
  fixture,
  locale,
}: {
  readonly fixture: AdmittedFixture;
  readonly locale: string | undefined;
}): ReactElement {
  const translate = useFormatMessage(locale);
  const idPrefix = useIdPrefix();
  const coverageIssue = useCoverageIssue(fixture, locale);
  // The signature-coverage sentence is an issue like any other: it is listed and linked at the
  // signature control once here, so the chip's count and this list agree without duplicating it.
  const extraItems =
    coverageIssue === undefined
      ? []
      : [{ targetId: fieldDomId(idPrefix, coverageIssue.fieldId), message: coverageIssue.message }];
  return (
    <div
      className="workspace__issues"
      lang={locale}
      {...(coverageIssue === undefined ? {} : { 'data-coverage-blocked': '' })}
    >
      <ErrorSummary
        fields={fixture.artifact.fields}
        translate={translate}
        extraItems={extraItems}
      />
    </div>
  );
}

/** The section and step titles the document declares, for the rail's outline. */
function outlineOf(
  layout: unknown,
  translate: ReturnType<typeof useFormatMessage>,
): readonly string[] {
  const titles: string[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry);
      return;
    }
    if (!isRecord(value)) return;
    if (value['kind'] === 'step' || value['kind'] === 'section') {
      const key = value['titleKey'];
      if (typeof key === 'string') {
        const title = translate(key);
        if (!titles.includes(title)) titles.push(title);
      }
    }
    visit(value['children']);
  };
  visit(layout);
  return titles.slice(0, 10);
}

/**
 * The context rail: where the reader is, what stands in the way, and the record as it reads.
 *
 * It fills the column the form does not need on a wide screen, and folds under the form below
 * the breakpoint (or when the reader asks for the narrow column).
 */
/** A byte count a reader can compare, not a raw total. */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** One value through the host display port, with the shapes that port does not spell. */
function recordDisplayText(
  value: WireValue | undefined,
  display: (value: Exclude<WireValue, null>) => string | undefined,
  locale: string | undefined,
  chrome: ReturnType<typeof chromeFor>,
  fallback: string,
): string {
  if (Array.isArray(value)) {
    const files = value.filter(isMediaRecord);
    if (files.length > 0) {
      const first = files[0];
      const countText = chrome.files(files.length);
      return first === undefined
        ? countText
        : `${countText} · ${first.mime} · ${formatBytes(first.byteSize)}`;
    }
  }
  if (isMediaRecord(value)) return `${value.mime} · ${formatBytes(value.byteSize)}`;
  const shown = value === null || value === undefined ? undefined : display(value);
  if (typeof shown === 'string' && shown !== '' && shown !== '[object Object]') return shown;
  if (isRecord(value) && typeof value['signedAt'] === 'string') {
    return chrome.signedAt(formatInstantValue(value['signedAt'], locale));
  }
  if (fallback !== '' && fallback !== '[object Object]') return fallback;
  return '—';
}

/** The field ids placed in the layout tree; visibility and access decide which ones appear. */
function layoutFieldIds(layout: unknown): ReadonlySet<string> {
  const ids = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry);
      return;
    }
    if (!isRecord(value)) return;
    if (value['kind'] === 'field' && typeof value['fieldId'] === 'string') {
      ids.add(value['fieldId']);
    }
    visit(value['children']);
  };
  visit(layout);
  return ids;
}

/** One read-only row of the rail's record summary. */
function FieldSummaryRow({
  fieldId,
  label,
  locale,
}: {
  readonly fieldId: string;
  readonly label: string;
  readonly locale: string | undefined;
}): ReactElement | null {
  const field = useField(fieldId);
  const copy = useHostCopy();
  const chrome = chromeFor(locale);
  if (!field.visible || field.access === 'hidden' || field.access === 'write_only') return null;
  return (
    <div data-rail-field={fieldId}>
      <dt>{label}</dt>
      <dd>{recordDisplayText(field.value, copy.display, locale, chrome, field.text)}</dd>
    </div>
  );
}

function ContextRail({
  fixture,
  locale,
  wide,
}: {
  readonly fixture: AdmittedFixture;
  readonly locale: string | undefined;
  readonly wide: boolean;
}): ReactElement {
  const form = useForm();
  useFormState();
  const translate = useFormatMessage(locale);
  const chrome = chromeFor(locale);
  const outline = outlineOf(fixture.artifact.layout, translate);
  const labels = labelKeysOf(fixture.artifact.fields);
  const placedIds = layoutFieldIds(fixture.artifact.layout);
  const rows = fixture.artifact.fields
    .filter((field) => {
      if (!placedIds.has(field.fieldId)) return false;
      const state = form.getField(field.fieldId);
      return state.visible && state.access !== 'hidden' && state.access !== 'write_only';
    })
    .map((field) => {
      const key = labels.get(field.fieldId);
      return { fieldId: field.fieldId, label: key === undefined ? field.fieldId : translate(key) };
    });
  return (
    <aside className="workspace__rail" aria-label={chrome.recordSummary}>
      <section className="rail-block">
        <h2>{chrome.onThisPage}</h2>
        <ol className="rail-outline" data-rail-outline="">
          {outline.map((title, index) => (
            <li key={`${String(index)}:${title}`}>{title}</li>
          ))}
        </ol>
      </section>
      {wide ? <WorkspaceIssues fixture={fixture} locale={locale} /> : null}
      <section className="rail-block">
        <h2>{chrome.recordSummary}</h2>
        <dl className="rail-record">
          {rows.slice(0, 12).map((row) => (
            <FieldSummaryRow
              key={row.fieldId}
              fieldId={row.fieldId}
              label={row.label}
              locale={locale}
            />
          ))}
        </dl>
      </section>
    </aside>
  );
}

/** A floating way back to the issues once there is something to go back to. */
function IssuesButton({
  fixture,
  locale,
}: {
  readonly fixture: AdmittedFixture;
  readonly locale: string | undefined;
}): ReactElement | null {
  const summary = useFormState();
  const translate = useFormatMessage(locale);
  const issues = useIssueList(fixture.artifact.fields, translate);
  const coverageIssue = useCoverageIssue(fixture, locale);
  const count = issues.count + (coverageIssue === undefined ? 0 : 1);
  const failed = summary.submitCount > 0 && summary.verdict !== 'SUBMIT';
  const button = useRef<HTMLButtonElement | null>(null);
  // The bar wraps to two rows for some locales and some blocked states, so the offset is read
  // from the bar the reader has, not from a constant tuned for one of them. A layout effect
  // measures after the commit and before paint; the observer keeps it honest through a reflow.
  useLayoutEffect(() => {
    const bar = document.querySelector<HTMLElement>('.action-bar');
    const place = (): void => {
      if (button.current === null || bar === null) return;
      button.current.style.insetBlockEnd = `${String(bar.getBoundingClientRect().height + 12)}px`;
      // The count is also a DOM fact, so a stylesheet or a test can read what the button says
      // without parsing its label, and the effect re-runs when the button appears.
      button.current.dataset['issueCount'] = String(count);
    };
    place();
    const observed = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : undefined;
    if (bar !== null) observed?.observe(bar);
    return () => observed?.disconnect();
  }, [count]);
  if (count === 0 && !failed) return null;
  return (
    <button
      ref={button}
      type="button"
      className="issues-fab"
      data-issues-button=""
      onClick={() => {
        const target = document.querySelector<HTMLElement>('[data-error-summary]');
        target?.focus();
      }}
    >
      {`${chromeFor(locale).issuesLabel} · ${String(count)}`}
    </button>
  );
}

/**
 * The one status the page states, as a compact chip beside the form title.
 *
 * The chip is the only place the overall verdict is written: `Blocked · 2 issues`, `Ready`, or
 * `Checking…`. It does not repeat the reasons — the summary below names them and each one links
 * to its control — so a blocked page has one headline instead of a banner, a count and a list
 * saying the same thing. Pressing the chip moves focus to the first issue: the summary's first
 * link when it is painted, otherwise the first control that needs the reader.
 *
 * The panel speaks the host chrome's language, which is the reader's choice; the artifact's own
 * strings arrive through `translate` in the same locale. Declaring it keeps a screen reader from
 * voicing Spanish chrome with an English voice.
 */
function FormStatus({
  fixture,
  locale,
}: {
  readonly fixture: AdmittedFixture;
  readonly locale: string | undefined;
}): ReactElement {
  const summary = useFormState();
  const coverageIssue = useCoverageIssue(fixture, locale);
  const copy = useHostCopy();
  const chrome = chromeFor(locale);
  const translate = useFormatMessage(locale);
  const issues = useIssueList(fixture.artifact.fields, translate);
  const labels = labelKeysOf(fixture.artifact.fields);
  const labelOf = (fieldId: string): string => {
    const labelKey = labels.get(fieldId);
    return labelKey === undefined ? fieldId : translate(labelKey);
  };
  const verdict = coverageIssue === undefined ? summary.verdict : 'BLOCKED';
  // The chip, the floating action and the summary are one list; the coverage sentence is the
  // one issue the host adds to it, so it is counted exactly once and nowhere else.
  const issueCount = issues.count + (coverageIssue === undefined ? 0 : 1);
  const label =
    verdict === 'SUBMIT'
      ? chrome.readyShort
      : verdict === 'BLOCKED'
        ? `${chrome.blockedShort} · ${chrome.issues(issueCount)}`
        : // A verdict the device cannot decide is a state, not a spinner: it settles on the
          // server's answer and says how many checks are still open.
          chrome.pending(summary.undeterminedChecks.length);
  const focusFirstIssue = (): void => {
    // The summary's first link is the issue the reader can act on. Before the reveal policy has
    // painted anything, the chip still takes them to the control that needs an answer.
    const link = document.querySelector<HTMLElement>('[data-error-summary] a');
    if (link !== null) {
      link.focus();
      return;
    }
    const named = summary.blockers.find(
      (blocker): blocker is Extract<typeof blocker, { fieldId: string }> => 'fieldId' in blocker,
    );
    const fieldId = summary.missingRequiredFields[0] ?? named?.fieldId;
    if (fieldId !== undefined) {
      const binding = [...document.querySelectorAll<HTMLElement>('[data-binding]')].find(
        (element) => element.getAttribute('data-binding') === fieldId,
      );
      const control = binding?.querySelector<HTMLElement>(
        'input, select, textarea, button, [tabindex]:not([tabindex="-1"])',
      );
      if (control !== undefined && control !== null) {
        control.focus();
        return;
      }
    }
    document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  };
  return (
    <div
      className="form-status"
      lang={locale}
      data-readiness={verdict}
      data-blocker-count={issueCount}
      data-undetermined-count={summary.undeterminedChecks.length}
      data-missing-required={summary.missingRequiredFields.join(',')}
    >
      <span className="form-status__live" role="status" aria-live="polite">
        {verdict === 'BLOCKED' ? (
          <button
            type="button"
            className="status-chip status-chip--blocked"
            data-status-chip=""
            onClick={focusFirstIssue}
          >
            {label}
          </button>
        ) : (
          <span
            className={
              verdict === 'SUBMIT'
                ? 'status-chip status-chip--ready'
                : 'status-chip status-chip--checking'
            }
            data-status-chip=""
          >
            {label}
          </span>
        )}
      </span>
      {summary.undeterminedChecks.length === 0 ? null : (
        <ul className="form-status__open" data-undetermined-list="">
          {summary.undeterminedChecks.map((check) => (
            <li
              key={undeterminedKeyOf(check)}
              data-undetermined-check={check.kind}
              {...('fieldId' in check && check.fieldId !== undefined
                ? { 'data-field-id': check.fieldId }
                : {})}
            >
              {undeterminedTextOf(check, labelOf, copy, translate)}
            </li>
          ))}
        </ul>
      )}
      {summary.hasDeferredChecks ? <p data-deferred-checks="">{chrome.deferred}</p> : null}
    </div>
  );
}

type FormUndetermined = FormSummary['undeterminedChecks'][number];

/** One open check's own identity, for a React key. */
function undeterminedKeyOf(check: FormUndetermined): string {
  switch (check.kind) {
    case 'rule':
      return `rule:${check.ruleId}:${check.fieldId ?? ''}@${String(check.rowKey ?? '')}`;
    case 'required':
      return `required:${check.fieldId}@${String(check.rowKey ?? '')}`;
    case 'screen':
      return `screen:${check.screenId}`;
    case 'gate':
      return `gate:${check.gateId}:${check.itemId ?? ''}`;
    case 'unavailableOption':
      return `unavailableOption:${check.fieldId}@${String(check.rowKey ?? '')}:${String(check.code)}`;
  }
}

/** One open check, in the words of the host that could not settle it. */
function undeterminedTextOf(
  check: FormUndetermined,
  labelOf: (fieldId: string) => string,
  copy: HostCopy,
  translate: ReturnType<typeof useFormatMessage>,
): string {
  switch (check.kind) {
    case 'required':
      return `${labelOf(check.fieldId)}: ${copy.deferredValue()}`;
    case 'rule':
      return translate(check.messageKey ?? check.ruleId, check.params);
    case 'screen':
      return translate(check.messageKey ?? check.screenId);
    case 'gate':
      return check.itemId === undefined ? check.gateId : `${check.gateId}.${check.itemId}`;
    case 'unavailableOption':
      // The device cannot say whether the held choice may be used, so it names the choice and the
      // cause instead of reporting a failure the respondent did not commit.
      return copy.undeterminedOption(
        labelOf(check.fieldId),
        check.labelKey === undefined ? 'this choice' : translate(check.labelKey),
        check.cause,
      );
    default:
      return assertNever(check);
  }
}

/**
 * The submit action, and the only part of the panel that subscribes to the form channel.
 *
 * The server re-derives every decision, so a local `SUBMIT` is a proposal; the control offers
 * it only when this device states it.
 */

/** No upcaster is published for the retained hop: the version moved a leaf and changed no value. */
const NO_UPCASTERS: Upcasters = new Map();

/**
 * The retained versions, over one saved draft.
 *
 * `[EVOL-5.1.4]` is the behaviour this panel exists to show: the recorded version is always
 * `first`, and the newest retained version appears as `second` only when the host explicitly
 * adopts it for an in-flight draft.
 */
function VersionPanel({
  fixture,
  successor,
  draft,
  locale,
  env,
  context,
}: {
  readonly fixture: AdmittedFixture;
  readonly successor: AdmittedFixture;
  readonly draft: SavedDraft;
  readonly locale: string | undefined;
  readonly env: EvaluationEnv;
  readonly context: Readonly<Record<string, unknown>>;
}): ReactElement {
  const translate = useFormatMessage(locale);
  const copy = useHostCopy();
  const chrome = chromeFor(locale);
  const [adopted, setAdopted] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const catalogue = useMemo<SchemaCatalogue>(
    () =>
      new Map([
        [fixture.artifact.schemaVersion, fixture.artifact],
        [successor.artifact.schemaVersion, successor.artifact],
      ]),
    [fixture.artifact, successor.artifact],
  );
  const selection = useMemo(
    () =>
      selectEffectiveSchema(catalogue, {
        recordedVersion: draft.schemaVersion,
        adoptInFlight: adopted,
      }),
    [catalogue, draft.schemaVersion, adopted],
  );
  const upcast = useMemo(
    () =>
      upcastRecord({
        values: draft.values,
        from: draft.schemaVersion,
        to: successor.artifact.schemaVersion,
        catalogue,
        upcasters: NO_UPCASTERS,
      }),
    [draft, successor.artifact.schemaVersion, catalogue],
  );
  const previewArtifact = useMemo(
    () => withPreviewLayout(successor.artifact),
    [successor.artifact],
  );
  const previewStarting = useMemo(
    () =>
      upcast.kind === 'upcasted' ? initialValuesOf(previewArtifact, upcast.values) : undefined,
    [previewArtifact, upcast],
  );
  const adoptedNow = selection.kind === 'selected' && selection.second !== undefined;
  return (
    <section aria-labelledby="version-title" data-version-panel="" lang={locale}>
      <h2 id="version-title">{chrome.versionTitle}</h2>
      <p data-recorded-version-note="">{chrome.versionRecordedNote(draft.schemaVersion)}</p>
      <label>
        <input
          type="checkbox"
          data-adopt-in-flight=""
          checked={adopted}
          onChange={(event) => {
            setAdopted(event.target.checked);
          }}
        />
        {` ${chrome.versionAdoptLabel(successor.artifact.schemaVersion)}`}
      </label>
      <button
        type="button"
        data-load-version=""
        onClick={() => {
          setLoaded(true);
        }}
      >
        {chrome.versionLoadButton(successor.artifact.schemaVersion)}
      </button>
      {loaded ? (
        <div
          data-version-selection=""
          data-adoption={
            selection.kind === 'version_not_retained'
              ? 'refused'
              : selection.second === undefined
                ? 'pinned'
                : 'adopted'
          }
          {...(selection.kind === 'selected'
            ? { 'data-recorded-version': selection.first.schemaVersion }
            : {})}
          {...(selection.kind === 'selected' && selection.second !== undefined
            ? { 'data-newest-version': selection.second.schemaVersion }
            : {})}
          data-upcast={upcast.kind}
        >
          <p data-version-message="">
            {selection.kind === 'version_not_retained'
              ? chrome.versionNotRetained(selection.from)
              : adoptedNow && selection.second !== undefined
                ? chrome.versionAdoptedNote(
                    selection.first.schemaVersion,
                    selection.second.schemaVersion,
                  )
                : chrome.versionPinnedNote(selection.first.schemaVersion)}
          </p>
          {upcast.kind === 'upcasted' ? (
            <pre data-upcast-values="" dir="ltr">
              {JSON.stringify(upcast.values)}
            </pre>
          ) : (
            <p data-upcast-refusal={upcast.kind}>
              {chrome.versionUpcastRefused(successor.artifact.schemaVersion)}
            </p>
          )}
          {adoptedNow && previewStarting?.kind === 'values' ? (
            <FormProvider
              key={`version-${String(successor.artifact.schemaVersion)}`}
              compiled={previewArtifact}
              initialValues={previewStarting.values}
              idFactory={seededIdFactory(previewArtifact.schemaId)}
              env={env}
              access={editableAccess(previewArtifact)}
              context={context}
              valueDisplay={copy.display}
              maskedDisplay={maskedDisplayOf(previewArtifact)}
              showErrors="touched"
            >
              <h3 data-version-preview="">
                {chrome.versionPreviewHeading(previewArtifact.schemaVersion)}
              </h3>
              <RenderedForm
                fields={previewArtifact.fields}
                translate={translate}
                {...(locale === undefined ? {} : { locale })}
              />
            </FormProvider>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------- retired receipt screen */

/**
 * The terminal screen a history entry or reload naming a retired receipt shows.
 *
 * An accepted record's offline receipt hash is retired on acceptance, and a receipt this device
 * cannot vouch for is never mounted over a live form. The record's end is stated instead, the
 * named receipt stays in the address bar so a reload lands here again, and Back to fixtures
 * remains the way out.
 */
function RetiredReceiptScreen({
  fixture,
  outcome,
  onBack,
}: {
  readonly fixture: AdmittedFixture;
  readonly outcome: RetiredReceipt;
  readonly onBack: () => void;
}): ReactElement {
  const locale = documentLocale();
  const chrome = chromeFor(locale);
  const title = artifactHeading(fixture.artifact, locale, showcaseOf(fixture.name).title);
  return (
    <Frame title={title} chrome={chrome} locale={locale} onBack={onBack}>
      <section role="status" data-receipt-retired={outcome} aria-labelledby="receipt-retired-title">
        <h2 id="receipt-retired-title">
          {outcome === 'accepted'
            ? chrome.receiptRetiredAcceptedTitle
            : chrome.receiptRetiredUnavailableTitle}
        </h2>
        <p>
          {outcome === 'accepted'
            ? chrome.receiptRetiredAccepted
            : chrome.receiptRetiredUnavailable}
        </p>
      </section>
    </Frame>
  );
}

/* --------------------------------------------------------------------- stale screen */

/** The screen a device shows instead of evaluating an artifact it cannot vouch for. */
function StaleScreen({
  admission,
  onBack,
}: {
  readonly admission: Extract<FixtureAdmission, { kind: 'refused' }>;
  readonly onBack: () => void;
}): ReactElement {
  const locale = documentLocale();
  const chrome = chromeFor(locale);
  const refusal = admission.refusal;
  // A refused fixture carries no admitted artifact, so its heading keeps the showcase copy.
  return (
    <Frame title={showcaseOf(admission.name).title} chrome={chrome} locale={locale} onBack={onBack}>
      <section role="alert" data-readiness="refused" aria-labelledby="stale-title">
        <h2 id="stale-title">{chrome.staleTitle}</h2>
        <p data-refusal-reason={refusal.reason}>{detailOf(refusal, chrome)}</p>
      </section>
    </Frame>
  );
}

function detailOf(
  refusal: Extract<FixtureAdmission, { kind: 'refused' }>['refusal'],
  chrome: ReturnType<typeof chromeFor>,
): string {
  switch (refusal.reason) {
    case 'artifact_hash':
      return chrome.staleArtifactHash(refusal.expected, refusal.actual);
    case 'no_record_date':
      return chrome.staleNoRecordDate(refusal.tables.join(', '));
    case 'table_digest_missing':
      return chrome.staleTableDigestMissing(tableNamesOf(refusal.tables));
    case 'table_digest_mismatch':
      return refusal.tables
        .map((table) =>
          chrome.staleTableDigestMismatch(
            table.tableId,
            table.tableVersion,
            table.expected,
            table.actual,
          ),
        )
        .join(', ');
    case 'table_missing':
      return chrome.staleTableMissing(namesOf(refusal.missing));
    case 'table_stale':
      return chrome.staleTableStale(namesOf(refusal.stale));
    default:
      return assertNever(refusal);
  }
}

function namesOf(
  entries: readonly { readonly artifactId: string; readonly artifactVersion: number }[],
): string {
  return entries.map((entry) => `${entry.artifactId} v${String(entry.artifactVersion)}`).join(', ');
}

/** A table refusal names the table and version; its digest arms carry `tableId`, not `artifactId`. */
function tableNamesOf(
  entries: readonly { readonly tableId: string; readonly tableVersion: number }[],
): string {
  return entries.map((entry) => `${entry.tableId} v${String(entry.tableVersion)}`).join(', ');
}
