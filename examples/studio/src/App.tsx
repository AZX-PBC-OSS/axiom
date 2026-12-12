import type { AuthoringDocument, AuthoringRefusal } from '@azx-pbc/axiom-builder';
import { compilePreview } from '@azx-pbc/axiom-builder';
import type { ScenarioSuiteDocument } from '@azx-pbc/axiom-compiler';
import { canonicalHash, resolveSchemaLocale } from '@azx-pbc/axiom-runtime';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import type { ThemeDensity, ThemeScheme } from '@azx-pbc/axiom-web';
import type { ReactElement } from 'react';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { StudioCopyContext, useStudioCopy } from './copy.js';
import { PageFrame } from './editor/PageFrame.js';
import { QuestionsPage } from './editor/QuestionsPage.js';
import { StudioErrorBoundary } from './error-boundary.js';
import { STUDIO_TABLES } from './fixtures/tables.js';
import { EditorHeader } from './panels/EditorHeader.js';
import { GalleryScreen } from './panels/GalleryScreen.js';
import { PublishTabPanel, hydratePublished, usePublishReview } from './panels/PublishSection.js';
import type { PublishedSnapshot } from './panels/PublishSection.js';
import { RulesPanel } from './panels/RulesPanel.js';
import { ScenariosPanel } from './panels/ScenariosPanel.js';
import { TranslationsPanel } from './panels/TranslationsPanel.js';
import { useDraftCommands } from './panels/useDraftCommands.js';
import { useStudioSurface } from './panels/useStudioSurface.js';
import { useWorkspaceNavigation } from './panels/useWorkspaceNavigation.js';
import { LocalePicker, StudioPreview } from './preview-pane.js';
import { RefusalNotice } from './refusal-view.js';
import { SourcePanel } from './source-panel.js';
import { openDraft, useDraft, useHistory } from './studio/authoring.js';
import {
  DraftPersistenceBanner,
  DraftRecoveryBanners,
  useDraftEditorPersistence,
} from './studio/draft-persistence.js';
import type { ForeignDraftAdoption } from './studio/draft-persistence.js';
import type { DraftSurface, EditorTab, StoredPublished } from './studio/draft-storage.js';
import type { MachineTextRecord } from './studio/machine-text.js';
import { StudioNavigationContext } from './studio/navigation.js';
import { useLastCompiledPreview } from './studio/preview.js';
import { buildDraft, publishedBaseline } from './studio/publish.js';
import type { DraftSession } from './studio/session.js';
import { MAIN_CONTENT_ID, SkipLink } from './studio/skip-link.js';
import { documentLocales } from './studio/translations.js';
import { Button } from './ui/Button.js';
import { InlineNote } from './ui/InlineNote.js';
import { Tabs } from './ui/Tabs.js';
import type { TabItem } from './ui/Tabs.js';

/**
 * The reference Admin Studio: author a document, preview it, translate it, prove it and publish.
 *
 * Every panel is a view over one of the published entries — the builder's store and preview, the
 * compiler's scenarios and publish gate, the React bindings' form — so this application is the
 * adoption proof rather than a second implementation. It owns only host decisions: which fixtures
 * it offers, which record the preview starts from, and where the published revision it diffs against
 * comes from. Its own words are the host catalogue beside it, so the authoring surface follows the
 * locale the preview does.
 */

const STUDIO_ACTOR = 'studio@demo';

/** Every declared field id, at any nesting depth. */
function fieldIdsOf(fields: AuthoringDocument['fields']): readonly string[] {
  const found: string[] = [];
  for (const field of fields) {
    found.push(field.fieldId);
    if (field.fields !== undefined) found.push(...fieldIdsOf(field.fields));
  }
  return found;
}

/**
 * The refusal the session holds against the draft at the cursor.
 *
 * The session records every refused dispatch or replacement and clears the record on the next
 * success or cursor move, so this subscription is the banner's whole state: no host copy can
 * name a refusal the draft already left behind.
 */
export function useSessionRefusal(session: DraftSession): AuthoringRefusal | undefined {
  return useSyncExternalStore(session.subscribe, session.refusal, session.refusal);
}

/** The studio page. */
export function App(): ReactElement {
  const studio = useStudioSurface();
  const { screen } = studio;

  return (
    <StudioCopyContext.Provider value={studio.copy}>
      <div className="studio-app" data-screen={screen.kind}>
        <SkipLink />
        <DraftRecoveryBanners
          recovery={studio.recovery}
          recoverySaveFailed={studio.recoverySaveFailed}
          restored={studio.restored}
          hasOpenSurface={studio.hasOpenSurface}
          locale={studio.locale}
          onStartFromRecovery={studio.startFromRecovery}
          onDiscard={studio.discardRestored}
        />
        {screen.kind === 'editor' ? (
          // Keyed with the session, so opening another document also clears a failure this
          // boundary caught over the previous one.
          <StudioErrorBoundary
            key={`${screen.surface.kind}:${screen.document.schemaId}:${String(screen.sessionGeneration)}`}
            locale={studio.locale}
            surface={screen.surface}
          >
            <DraftEditor
              surface={screen.surface}
              document={screen.document}
              title={screen.title}
              locale={studio.locale}
              onLocale={studio.setLocale}
              publishedMode={studio.publishedMode}
              onPublishedMode={studio.setPublishedMode}
              scheme={studio.scheme}
              onScheme={studio.setScheme}
              density={studio.density}
              onDensity={studio.setDensity}
              onTemplates={studio.closeToGallery}
              initialMode={screen.restored?.tab ?? 'fields'}
              initialDirty={screen.restored?.dirty ?? false}
              restoredPublished={screen.restored?.published}
              initialMachineRecords={screen.restored?.machineRecords ?? []}
              initialEntryExists={screen.entryExisted}
              onAdoptForeign={studio.adoptStoredDraft}
            />
          </StudioErrorBoundary>
        ) : (
          <GalleryScreen
            scheme={studio.scheme}
            density={studio.density}
            onScheme={studio.setScheme}
            onDensity={studio.setDensity}
            onOpenTemplate={studio.openTemplate}
            onOpenBlank={studio.openBlank}
            onOpenFixture={studio.openFixture}
          />
        )}
      </div>
    </StudioCopyContext.Provider>
  );
}

interface DraftEditorProps {
  /** The surface that offered this document: what a reload restores into. */
  readonly surface: DraftSurface;
  readonly document: AuthoringDocument;
  /** The host's words for the open document, in the catalogue's current locale. */
  readonly title: string;
  readonly locale: string;
  readonly onLocale: (locale: string) => void;
  /** Whether the host published the revision this draft continues. */
  readonly publishedMode: boolean;
  readonly onPublishedMode: (value: boolean) => void;
  readonly scheme: ThemeScheme;
  readonly onScheme: (value: ThemeScheme) => void;
  readonly density: ThemeDensity;
  readonly onDensity: (value: ThemeDensity) => void;
  /** Returns to the first-open gallery. */
  readonly onTemplates: () => void;
  /** The editor tab a restored session left open. */
  readonly initialMode: EditorTab;
  /** Whether a restored draft already differed from its clean baseline. */
  readonly initialDirty: boolean;
  /** The revision a restored session had published. */
  readonly restoredPublished: StoredPublished | undefined;
  /** The copied-text ledger a restored session recorded, so its debt survives the reload. */
  readonly initialMachineRecords: readonly MachineTextRecord[];
  /** Whether this surface had a saved entry when the session opened it. */
  readonly initialEntryExists: boolean;
  /** Reopens this surface from the draft another session wrote, after the author chose it. */
  readonly onAdoptForeign: (surface: DraftSurface) => ForeignDraftAdoption;
}

/** One document's editing session. */
function DraftEditor(props: DraftEditorProps): ReactElement {
  const copy = useStudioCopy();
  const [hydrated] = useState(() => hydratePublished(props.restoredPublished));
  const [hostPublished, setHostPublished] = useState<PublishedSnapshot | undefined>(hydrated?.host);
  const baseline = useMemo(
    () => buildDraft(props.document, { tables: STUDIO_TABLES }),
    [props.document],
  );
  const revision = useMemo(
    () => (baseline.ok ? publishedBaseline(baseline.schema) : undefined),
    [baseline],
  );
  const effectivePublished = useMemo(
    () => (hostPublished !== undefined ? publishedBaseline(hostPublished.schema) : revision),
    [hostPublished, revision],
  );
  const [session] = useState(() =>
    openDraft(props.document, {
      actor: STUDIO_ACTOR,
      now: () => new Date().toISOString(),
      ...(props.publishedMode && effectivePublished !== undefined
        ? { published: effectivePublished }
        : {}),
    }),
  );
  useEffect(() => {
    session.setPublished(props.publishedMode ? effectivePublished : undefined);
  }, [session, props.publishedMode, effectivePublished]);

  // Document-level Undo/Redo shortcuts when focus is outside editable text inputs and CodeMirror.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      const isUndo = key === 'z' && !event.shiftKey;
      const isRedo =
        (key === 'z' && event.shiftKey) || (key === 'y' && !event.shiftKey && !event.metaKey);
      if (!isUndo && !isRedo) return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          target.isContentEditable ||
          target.closest('.cm-editor') !== null
        ) {
          return;
        }
      }
      event.preventDefault();
      if (isUndo) session.undo();
      else session.redo();
    };
    globalThis.addEventListener('keydown', onKeyDown);
    return () => globalThis.removeEventListener('keydown', onKeyDown);
  }, [session]);

  const state = useDraft(session);
  const history = useHistory(session);
  const document = state.document;
  const declared = documentLocales(document);
  // The runtime's resolver also covers the legal single-locale spelling that declares neither
  // `locales` nor `defaultLocale`: the catalogue's one language answers instead of an invented en.
  const resolvedLocale = resolveSchemaLocale(document, props.locale);
  const locale = resolvedLocale.ok
    ? resolvedLocale.locale
    : (document.defaultLocale ?? declared[0] ?? 'en');
  const refusal = useSessionRefusal(session);

  const [evidence, setEvidence] = useState<readonly ScenarioSuiteDocument[]>([]);
  // The preview record outlives a recompile: keyed by field, so only removed fields disappear.
  const [previewRecord, setPreviewRecord] = useState<Readonly<Record<string, WireValue>>>({});
  const liveFieldIds = useMemo(() => new Set(fieldIdsOf(document.fields)), [document]);
  const previewValues = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(previewRecord).filter(([fieldId]) => liveFieldIds.has(fieldId)),
      ),
    [previewRecord, liveFieldIds],
  );

  const documentHash = useMemo(() => canonicalHash(document), [document]);
  const [baselineHash, setBaselineHash] = useState<string | null>(() =>
    props.initialDirty ? null : canonicalHash(props.document),
  );
  const dirty = baselineHash === null || documentHash !== baselineHash;
  const [publishedBehaviorHash, setPublishedBehaviorHash] = useState<string | undefined>(
    hydrated?.state.behaviorHash,
  );
  const [leavePrompt, setLeavePrompt] = useState(false);

  const commands = useDraftCommands({
    document,
    locale,
    actor: STUDIO_ACTOR,
    session,
    initialMachineRecords: props.initialMachineRecords,
  });

  const workspace = useWorkspaceNavigation({
    document,
    locale,
    initialTab: props.initialMode,
    onAnnounce: commands.announce,
  });

  const preview = useMemo(
    () => compilePreview(document, { locale, tables: STUDIO_TABLES }),
    [document, locale],
  );
  const previewFallback = useLastCompiledPreview(session, preview.ok ? preview : undefined);
  const persistence = useDraftEditorPersistence({
    surface: props.surface,
    document,
    documentHash,
    locale: props.locale,
    tab: workspace.tab,
    dirty,
    hostPublished,
    publishedBehaviorHash,
    machineRecords: commands.machineLedger,
    initialEntryExists: props.initialEntryExists,
    onAdoptForeign: props.onAdoptForeign,
  });

  const publish = usePublishReview({
    document,
    documentHash,
    baselineHash,
    initialDocument: props.document,
    baseline,
    hostPublished,
    publishIdentity: persistence.publishIdentity,
    evidence,
    includeEvidenceRepairs: workspace.tab === 'publish',
    machineText: commands.machineText,
    translation: commands.translation,
    session,
    onApplyOutcome: commands.apply,
    onAnnounce: commands.announce,
    onClearAnnouncement: commands.clearAnnouncement,
    onJumpToPublish: () => workspace.jump({ kind: 'section', section: 'publish' }),
    onRecordPublished: (snapshot, behaviorHash, hash) => {
      setHostPublished(snapshot);
      setPublishedBehaviorHash(behaviorHash);
      setBaselineHash(hash);
    },
  });

  const recordPreviewValue = useCallback(
    (fieldId: string, value: WireValue | undefined): void =>
      setPreviewRecord((current) =>
        value === undefined
          ? Object.fromEntries(Object.entries(current).filter(([key]) => key !== fieldId))
          : { ...current, [fieldId]: value },
      ),
    [],
  );

  /** Returns to the gallery, asking first when the draft has unsaved changes. */
  const requestTemplates = (): void => {
    if (dirty) {
      setLeavePrompt(true);
      return;
    }
    props.onTemplates();
  };

  const tabItems = [
    {
      value: 'fields',
      label: copy.section.fields,
      forceMount: true,
      content: (
        <QuestionsPage
          document={document}
          locale={locale}
          selection={workspace.editorSelection}
          note={commands.inspectorNote}
          onSelect={workspace.selectEditor}
          onCommand={commands.applyPalette}
          onInspectorChange={commands.applyInspectorChange}
          onOpenChecks={() => workspace.setTab('rules')}
          notice={
            refusal === undefined ? undefined : <RefusalNotice name="draft" refusal={refusal} />
          }
          onNote={(note) => {
            commands.setInspectorNote(note);
            if (note !== undefined) commands.announce(note);
          }}
        />
      ),
    },
    {
      value: 'rules',
      label: copy.section.rules,
      forceMount: true,
      content: (
        <RulesPanel
          document={document}
          locale={locale}
          compiledSchema={publish.strictSchema}
          previewValues={previewValues}
          refusal={refusal}
          session={session}
          onApplyOutcome={commands.apply}
          onAnnounce={commands.announce}
          onAnnounceAction={commands.announceAction}
          onInspectorNote={commands.setInspectorNote}
          onOpenSource={() => workspace.jump({ kind: 'section', section: 'source' })}
        />
      ),
    },
    {
      value: 'translations',
      label: copy.section.translations,
      forceMount: true,
      content: (
        <TranslationsPanel
          document={document}
          declaredLocales={declared}
          work={commands.translation}
          machineText={commands.machineText}
          actor={STUDIO_ACTOR}
          refusal={refusal}
          session={session}
          onApplyOutcome={commands.apply}
          onRememberMachine={commands.rememberMachine}
          onForgetMachine={commands.forgetMachine}
        />
      ),
    },
    {
      value: 'scenarios',
      label: copy.section.scenarios,
      forceMount: true,
      content: (
        <ScenariosPanel
          document={document}
          canCapture={publish.review.build.ok}
          previewValues={previewValues}
          evidenceCount={publish.evidenceCount}
          refusal={refusal}
          onAppendEvidence={(suite) => setEvidence((current) => [...current, suite])}
          onReplaceEvidence={(suite) => setEvidence([suite])}
        />
      ),
    },
    {
      value: 'preview',
      label: copy.section.preview,
      forceMount: true,
      content: (
        <PageFrame
          section="preview"
          title={copy.section.preview}
          notice={<RefusalNotice name="draft" refusal={refusal} />}
        >
          <LocalePicker locales={declared} locale={locale} onPick={props.onLocale} />
          {/*
            Keyed by the draft alone, deliberately not by `locale`. A language change repaints the
            mounted form in place: the same controls, the values entered against them and the
            principal under inspection survive, while `<PreviewFormProvider>`'s own key
            (`sourceHash:datasetHash:principal`) decides when the session itself must restart. The
            draft's hash stays in this key because a different document is a different set of
            declarations, so the pane (and the principal it demonstrates) starts over.
          */}
          <StudioPreview
            key={documentHash}
            document={document}
            fallback={previewFallback}
            initialValues={previewValues}
            locale={locale}
            onValueChange={recordPreviewValue}
            preview={preview}
          />
        </PageFrame>
      ),
    },
    {
      value: 'source',
      label: copy.section.source,
      forceMount: true,
      content: (
        <PageFrame
          section="source"
          title={copy.section.source}
          developer
          notice={<RefusalNotice name="draft" refusal={refusal} />}
        >
          <SourcePanel document={document} session={session} build={publish.review.build} />
        </PageFrame>
      ),
    },
    {
      value: 'publish',
      label: copy.section.publish,
      forceMount: true,
      content: (
        <PublishTabPanel
          document={document}
          refusal={refusal}
          machineText={commands.machineText}
          translation={commands.translation}
          publish={publish}
        />
      ),
    },
  ] satisfies readonly TabItem[];

  return (
    <StudioNavigationContext.Provider value={workspace.navigation}>
      <article
        aria-label={props.title}
        className="studio-document"
        data-document=""
        data-active-section={workspace.tab}
        data-dirty={dirty ? 'true' : 'false'}
      >
        <EditorHeader
          title={props.title}
          schemaVersion={document.schemaVersion}
          dirty={dirty}
          publishedMode={props.publishedMode}
          onPublishedModeChange={(next) => {
            session.setPublished(next ? effectivePublished : undefined);
            props.onPublishedMode(next);
          }}
          scheme={props.scheme}
          onScheme={props.onScheme}
          density={props.density}
          onDensity={props.onDensity}
          onRequestTemplates={requestTemplates}
          canUndo={history.canUndo}
          canRedo={history.canRedo}
          onUndo={() => {
            session.undo();
          }}
          onRedo={() => {
            session.redo();
          }}
          publishedEdition={publish.publishedEdition}
          nextEditionVersion={publish.nextEditionVersion}
          onBumpAndPublish={publish.bumpAndPublish}
          gateState={publish.gateState}
          canPublish={publish.canPublish}
          onReviewReadiness={() => workspace.jump({ kind: 'section', section: 'publish' })}
          onPublish={publish.publishNow}
        />
        <p className="ax-sr-only" role="status" aria-live="polite" data-announcement="">
          {commands.announcement === undefined ? null : (
            <span key={commands.announcement.id}>{commands.announcement.text}</span>
          )}
        </p>
        <DraftPersistenceBanner
          state={persistence.state}
          onAdoptForeign={persistence.adoptForeign}
          onKeepMine={persistence.keepMine}
        />
        {leavePrompt ? (
          <InlineNote tone="warn" className="studio-banner" title={copy.persistence.leaveTitle}>
            <span>{copy.persistence.leaveBody}</span>
            <span className="studio-banner__actions">
              <Button variant="ghost" onClick={() => setLeavePrompt(false)}>
                {copy.persistence.stay}
              </Button>
              <Button data-leave-editor="" onClick={props.onTemplates}>
                {copy.persistence.leave}
              </Button>
            </span>
          </InlineNote>
        ) : null}
        <Tabs
          className="studio-tabs"
          label={copy.workspace.editingMode}
          panelRegion={{ id: MAIN_CONTENT_ID, label: copy.workspace.content }}
          items={tabItems}
          value={workspace.tab}
          onValueChange={workspace.selectTab}
        />
      </article>
    </StudioNavigationContext.Provider>
  );
}
