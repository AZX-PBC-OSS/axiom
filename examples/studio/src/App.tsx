import type {
  AuthoringCommand,
  AuthoringDocument,
  AuthoringRefusal,
  AuthoringRule,
  DispatchOutcome,
} from '@azx-pbc/axiom-builder';
import {
  createEmptySchema,
  declaredEvidenceRepairs,
  evidenceSummary,
  reviewDocument,
} from '@azx-pbc/axiom-builder';
import type { EvidenceSummary, SuggestedCase } from '@azx-pbc/axiom-builder';
import type { DocumentReview, PublishedDiffResult } from '@azx-pbc/axiom-builder';
import type { ScenarioSuiteDocument } from '@azx-pbc/axiom-compiler';
import { verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import { assertNever, canonicalHash, evaluate, resolveSchemaLocale } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { applyTheme } from '@azx-pbc/axiom-web';
import type { ThemeDensity, ThemeScheme } from '@azx-pbc/axiom-web';
import { ClipboardCheck, Redo2, Settings, Undo2 } from 'lucide-react';
import type { ReactElement } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { StudioCopyContext, studioCopy, useStudioCopy } from './copy.js';
import { StudioErrorBoundary } from './error-boundary.js';
import { MAIN_CONTENT_ID, SkipLink } from './studio/skip-link.js';
import { fieldById, fieldLabel } from './editor/commands.js';
import { PageFrame } from './editor/PageFrame.js';
import { CheckEditor } from './editor/CheckEditor.js';
import type { CheckEditorEdit } from './editor/CheckEditor.js';
import { QuestionsPage } from './editor/QuestionsPage.js';
import type { EditorSelection } from './editor/selection.js';
import { Button } from './ui/Button.js';
import { Chip } from './ui/Chip.js';
import { Field } from './ui/Field.js';
import { IconButton } from './ui/IconButton.js';
import { InlineNote } from './ui/InlineNote.js';
import { Input } from './ui/Input.js';
import { Menu } from './ui/Menu.js';
import type { MenuEntry } from './ui/Menu.js';
import { Tabs } from './ui/Tabs.js';
import type { TabItem } from './ui/Tabs.js';
import type { StudioCopy } from './copy.js';
import { ALL_STUDIO_FIXTURES, STUDIO_FIXTURES } from './fixtures/index.js';
import type { StudioFixture } from './fixtures/index.js';
import { STUDIO_TABLES, STUDIO_LOOKUP, STUDIO_TABLE_DOCUMENTS } from './fixtures/tables.js';
import { TemplateGallery } from './template-gallery.js';
import { STUDIO_TEMPLATES } from './templates.js';
import type { StudioTemplate } from './templates.js';
import {
  RuleBuilder,
  RuleList,
  defaultRuleTemplateDraft,
  ruleTemplateMessageRequirement,
} from '@azx-pbc/axiom-form-builder';
import type {
  EmittedRule,
  InspectorChange,
  RuleStatus,
  RuleTemplateDraft,
} from '@azx-pbc/axiom-form-builder';
import { LocalePicker, StudioPreview } from './preview-pane.js';
import { PublishPanel } from './publish-panel.js';
import { RefusalNotice } from './refusal-view.js';
import { SourcePanel } from './source-panel.js';
import {
  clearDraft,
  discardRecovery,
  draftIdentity,
  draftKeyFor,
  loadDraft,
  loadDraftFor,
  quarantineSurface,
  recoverDraft,
  rememberSurface,
  replaceDraft,
  savedAtClock,
  useDraftAutosave,
} from './studio/draft-storage.js';
import type {
  DraftRecovery,
  DraftSurface,
  EditorTab,
  StoredDraft,
  StoredPublished,
  StoredPublishState,
} from './studio/draft-storage.js';
import { commandsForInspectorChange } from './studio/inspector-commands.js';
import {
  capabilityRuleId,
  commandForEmittedRule,
  freshRuleId,
  readableRulesOf,
  ruleContextOf,
} from './studio/rule-context.js';
import { openDraft, useDraft, useHistory } from './studio/authoring.js';
import type { CommandOutcome } from './studio/authoring.js';
import type { DraftSession } from './studio/session.js';
import {
  StudioNavigationContext,
  anchorIdOf,
  isStudioSection,
  resolvePathTarget,
} from './studio/navigation.js';
import type { StudioTarget } from './studio/navigation.js';
import { localeAttributesOf } from './studio/locale-attributes.js';
import {
  copiedRecords,
  inspectorCopiedRecords,
  machineTextBlocks,
  machineTextEvidence,
  machineTextKey,
} from './studio/machine-text.js';
import type { MachineTextRecord } from './studio/machine-text.js';
import {
  buildDraft,
  publishedBaseline,
  refusalAttempt,
  reviewedDocument,
} from './studio/publish.js';
import type { PublishAttempt } from './studio/publish.js';
import { lastBuiltSchema, previewDraft } from './studio/preview.js';
import { readinessFacts } from './studio/readiness.js';
import { capture, importCsvSuite, importJsonSuite, replay } from './studio/scenarios.js';
import { translationWork } from './studio/translation-work.js';
import type { TranslationRow, TranslationWork } from './studio/translation-work.js';
import { documentLocales, missingReport } from './studio/translations.js';

/**
 * The reference Admin Studio: author a document, preview it, translate it, prove it and publish.
 *
 * Every panel is a view over one of the published entries — the builder's store and preview, the
 * compiler's scenarios and publish gate, the React bindings' form — so this application is the
 * adoption proof rather than a second implementation. It owns only host decisions: which fixtures
 * it offers, which record the preview starts from, and where the published revision it diffs against comes
 * from. Its own words are the host catalogue beside it, so the
 * authoring surface follows the locale the preview does.
 *
 * The page is a workspace rather than a column of panels: an outline on the left, the editors in
 * the middle and the preview with the publish checklist on the right. Every refusal and every
 * compiler diagnostic names a place, and every place in the outline is a jump, so "which field do
 * I fix?" is one click from the sentence that asks it.
 */

/** One scenario result, kept as data so a locale change re-renders its words. */
type RunNote =
  | { readonly kind: 'cannotCapture' }
  | { readonly kind: 'cannotReplay' }
  | { readonly kind: 'captureRefused'; readonly codes: string }
  | { readonly kind: 'suiteRefused'; readonly codes: string }
  | { readonly kind: 'captured'; readonly scenarioId: string }
  | {
      readonly kind: 'suiteStatus';
      readonly status: 'passed' | 'failed';
      readonly count: number;
    };

/** The live evidence verdict: the same cases and the same gaps the publish section lists. */
function evidenceNoteText(copy: StudioCopy, summary: EvidenceSummary): string {
  if (summary.allPassed) return copy.scenarios.suiteStatus('passed', summary.cases);
  if (summary.failed > 0) return copy.scenarios.suiteStatus('failed', summary.cases);
  if (summary.pending > 0) return copy.readiness.detail.evidence(false, summary.pending);
  return copy.scenarios.idle;
}

/** The current locale's sentence for one scenario result. */
function runNoteText(copy: StudioCopy, note: RunNote | undefined): string {
  if (note === undefined) return copy.scenarios.idle;
  switch (note.kind) {
    case 'cannotCapture':
      return copy.scenarios.cannotCapture;
    case 'cannotReplay':
      return copy.scenarios.cannotReplay;
    case 'captureRefused':
      return copy.scenarios.captureRefused(note.codes);
    case 'suiteRefused':
      return copy.scenarios.suiteRefused(note.codes);
    case 'captured':
      return copy.scenarios.captured(note.scenarioId);
    case 'suiteStatus':
      return copy.scenarios.suiteStatus(note.status, note.count);
    default:
      return assertNever(note);
  }
}

/**
 * What a fresh open put in front of the editor.
 *
 * A restored session and a blank document are mutually exclusive, so one union replaces the two
 * state slices that used to be written together: the document the editor starts from is the
 * restored draft's own document or the blank the gallery minted, never a third copy.
 */
type Opened =
  | {
      readonly kind: 'restored';
      readonly draft: StoredDraft;
      readonly entryExisted: boolean;
    }
  | { readonly kind: 'blank'; readonly document: AuthoringDocument };

/** What the first read of the persisted draft found, and whether the page must offer recovery. */
interface Boot {
  readonly opened: Opened | undefined;
  readonly recovery: DraftRecovery | undefined;
}

/** Whether a stored surface names a template, a fixture or the blank form this build still ships. */
function knowsSurface(surface: DraftSurface): boolean {
  switch (surface.kind) {
    case 'blank':
      return true;
    case 'fixture':
      return ALL_STUDIO_FIXTURES.some((entry) => entry.id === surface.id);
    case 'template':
      return STUDIO_TEMPLATES.some((entry) => entry.id === surface.id);
    default:
      return assertNever(surface);
  }
}

/**
 * Reads the persisted draft, or states that the bytes could not be opened this time.
 *
 * A surface this build no longer offers cannot be reopened — a renamed template must not restore
 * into an editor whose title copy has no entry — so the value is quarantined and the page offers
 * to start from it rather than deleting it. A corrupt or future payload takes the same path.
 */
function readBoot(): Boot {
  const loaded = loadDraft();
  switch (loaded.kind) {
    case 'empty':
      return { opened: undefined, recovery: undefined };
    case 'unreadable':
      return { opened: undefined, recovery: loaded.recovery };
    case 'restored':
      if (knowsSurface(loaded.draft.surface)) {
        return {
          opened: {
            kind: 'restored',
            draft: loaded.draft,
            entryExisted: loaded.entryExisted,
          },
          recovery: undefined,
        };
      }
      return {
        opened: undefined,
        recovery: quarantineSurface(loaded.draft.surface) ?? undefined,
      };
    default:
      return assertNever(loaded);
  }
}

/** Rebuilds the published artifact a saved session held, or declines it if it no longer builds. */
function hydratePublished(stored: StoredPublished | undefined):
  | {
      readonly host: {
        readonly schema: CompiledSchema;
        readonly document: AuthoringDocument;
      };
      readonly state: StoredPublishState;
    }
  | undefined {
  if (stored === undefined) return undefined;
  const built = buildDraft(stored.document, { tables: STUDIO_TABLES });
  if (!built.ok) return undefined;
  return { host: { schema: built.schema, document: stored.document }, state: stored.state };
}

/**
 * The rows the host's approval record waives.
 *
 * A publish waiver is the host's decision, not the authoring surface's: the studio states which
 * copied rows are still a gap and the count the host accepted, and it records no approver. This
 * demo is handed no host record, so every live copied row stays a gap.
 */
const NO_HOST_WAIVERS: ReadonlySet<string> = new Set();

/** The studio page. */
export function App(): ReactElement {
  // The first open is the gallery, not a fixture: a studio that opens on one sample document
  // teaches a demo rather than offering the product. A template selection is what opens an
  // editor; the fixtures remain one click away in the masthead.
  const [boot] = useState<Boot>(readBoot);
  const [open, setOpen] = useState<DraftSurface | undefined>(
    boot.opened?.kind === 'restored' ? boot.opened.draft.surface : undefined,
  );
  const [locale, setLocale] = useState<string>(
    (boot.opened?.kind === 'restored' ? boot.opened.draft.locale : undefined) ??
      STUDIO_FIXTURES[0]?.document.defaultLocale ??
      'en',
  );
  // One copy object per locale: the tree reads it through context, and the source editor's effect
  // compares it by identity to reconfigure the library's translated words only when it changes.
  const copy = useMemo(() => studioCopy(locale), [locale]);
  const fixture =
    open?.kind === 'fixture'
      ? ALL_STUDIO_FIXTURES.find((entry) => entry.id === open.id)
      : undefined;
  const template =
    open?.kind === 'template' ? STUDIO_TEMPLATES.find((entry) => entry.id === open.id) : undefined;
  const [publishedMode, setPublishedMode] = useState(false);
  const [scheme, setScheme] = useState<ThemeScheme>('auto');
  const [density, setDensity] = useState<ThemeDensity>('comfortable');
  // What a fresh open put in front of the editor: a restored session's own facts (the document
  // and the banner it states), or the blank document a "start empty" minted. One state, so the
  // document the editor reads and the restored session it announces cannot be two facts.
  const [opened, setOpened] = useState<Opened | undefined>(boot.opened);
  // A session the editor holds in its own store is replaced only by reopening it: adopting another
  // session's draft keeps the surface, so the generation is what gives the editor a fresh session.
  const [sessionGeneration, setSessionGeneration] = useState(0);
  const restored = opened?.kind === 'restored' ? opened.draft : undefined;
  const draftDocument =
    opened === undefined
      ? undefined
      : opened.kind === 'restored'
        ? opened.draft.document
        : opened.document;
  // A payload this build could not open is kept on disk; this is what the page offers about it.
  const [recovery, setRecovery] = useState<DraftRecovery | undefined>(boot.recovery);
  const [recoverySaveFailed, setRecoverySaveFailed] = useState(false);
  useEffect(() => {
    const root = globalThis.document.documentElement;
    const previousScheme = root.getAttribute('data-ax-scheme');
    const previousDensity = root.getAttribute('data-ax-density');
    const previousDensityMirror = root.getAttribute('data-density');
    // Restoring the host's own axes on unmount keeps this page a guest on the document root.
    return () => {
      if (previousScheme === null) root.removeAttribute('data-ax-scheme');
      else root.setAttribute('data-ax-scheme', previousScheme);
      if (previousDensity === null) root.removeAttribute('data-ax-density');
      else root.setAttribute('data-ax-density', previousDensity);
      if (previousDensityMirror === null) root.removeAttribute('data-density');
      else root.setAttribute('data-density', previousDensityMirror);
    };
  }, []);
  useEffect(() => {
    applyTheme(globalThis.document.documentElement, { scheme, density });
  }, [scheme, density]);
  // The page's language and direction follow the chrome catalogue, not the form: a Spanish
  // administrator is voiced as Spanish in the tabs, the panels and the recovery page, and a
  // right-to-left language mirrors the chrome around the form it is showing. The provider states
  // the same two facts for each preview subtree, where the artifact's catalogue decides them; this
  // is the same answer for the page that holds it, and it is restored on unmount so the studio
  // stays a guest on the document root.
  const pageLocale = localeAttributesOf(locale);
  useEffect(() => {
    const root = globalThis.document.documentElement;
    const previousLang = root.getAttribute('lang');
    const previousDir = root.getAttribute('dir');
    root.setAttribute('lang', pageLocale.lang);
    root.setAttribute('dir', pageLocale.dir);
    return () => {
      if (previousLang === null) root.removeAttribute('lang');
      else root.setAttribute('lang', previousLang);
      if (previousDir === null) root.removeAttribute('dir');
      else root.setAttribute('dir', previousDir);
    };
  }, [pageLocale.lang, pageLocale.dir]);
  const applyScheme = (next: ThemeScheme): void => {
    setScheme(next);
  };
  const applyDensity = (next: ThemeDensity): void => {
    setDensity(next);
  };
  /**
   * Opens one surface, restoring that document's own saved work if this device holds any.
   *
   * A per-surface key is what makes this honest: opening another document cannot overwrite the
   * one the author left, and returning to it restores its bytes rather than the template's.
   */
  const openSurface = (
    surface: DraftSurface,
    fallbackLocale: string,
    blank?: AuthoringDocument,
  ): void => {
    rememberSurface(surface);
    const loaded = loadDraftFor(surface);
    setOpen(surface);
    setRecovery(undefined);
    setRecoverySaveFailed(false);
    setOpened(blank === undefined ? undefined : { kind: 'blank', document: blank });
    setLocale(fallbackLocale);
    switch (loaded.kind) {
      case 'empty':
        return;
      case 'restored':
        setOpened({
          kind: 'restored',
          draft: loaded.draft,
          entryExisted: loaded.entryExisted,
        });
        setLocale(loaded.draft.locale);
        return;
      case 'unreadable':
        setRecovery(loaded.recovery);
        return;
      default:
        return assertNever(loaded);
    }
  };
  const openFixture = (entry: StudioFixture): void => {
    const resolved = resolveSchemaLocale(entry.document);
    openSurface(
      { kind: 'fixture', id: entry.id },
      resolved.ok ? resolved.locale : (entry.document.defaultLocale ?? 'en'),
    );
  };
  const openTemplate = (templateEntry: StudioTemplate): void => {
    const resolved = resolveSchemaLocale(templateEntry.document);
    openSurface(
      { kind: 'template', id: templateEntry.id },
      resolved.ok ? resolved.locale : (templateEntry.document.defaultLocale ?? 'en'),
    );
  };
  const openBlank = (): void => {
    const document = createEmptySchema({
      schemaId: 'untitled_form',
      defaultLocale: 'en',
      locales: ['en'],
    });
    openSurface({ kind: 'blank' }, 'en', document);
  };
  /** Drops the persisted draft and returns to the gallery: the one destructive "start over". */
  const discardRestored = (): void => {
    if (recovery !== undefined) discardRecovery(recovery);
    else clearDraft(open);
    setOpen(undefined);
    setOpened(undefined);
    setRecovery(undefined);
    setRecoverySaveFailed(false);
  };
  /**
   * Opens the bytes the page kept for an entry it could not read.
   *
   * The members are validated again; if they do not form a document this build can open, the
   * page says so and leaves the bytes alone.
   */
  const startFromRecovery = (): void => {
    if (recovery === undefined) return;
    setRecoverySaveFailed(false);
    const draft = recoverDraft(recovery);
    if (draft === undefined || !knowsSurface(draft.surface)) {
      setRecovery({ ...recovery, reason: 'malformed' });
      return;
    }
    // Starting from refused bytes is the author's explicit choice to continue them in the
    // current format. Promote them now so the guarded autosave opens over a readable entry rather
    // than reporting a second, unrelated conflict with the payload it was asked to recover. A
    // legacy offer can outlive that first read, though: if another tab has since created the
    // current entry, leave it alone so the guarded write states the conflict instead.
    if (
      recovery.sourceKey === draftKeyFor(draft.surface) ||
      loadDraftFor(draft.surface).kind === 'empty'
    ) {
      const promoted = replaceDraft({
        surface: draft.surface,
        document: draft.document,
        locale: draft.locale,
        tab: draft.tab,
        dirty: draft.dirty,
        published: draft.published,
        machineRecords: draft.machineRecords,
      });
      if (!promoted.ok) {
        // Recovery has not opened a new session, so the refused source is still the offer the
        // author can retry or discard. Opening now would misreport that refusal as a conflict.
        setRecoverySaveFailed(true);
        return;
      }
    }
    rememberSurface(draft.surface);
    setOpen(draft.surface);
    setOpened({ kind: 'restored', draft, entryExisted: true });
    setLocale(draft.locale);
    setRecovery(undefined);
    // Recovered bytes are a different session even when the surface and schema id are the ones the
    // editor already shows, so the editor is reopened over them rather than patched.
    setSessionGeneration((count) => count + 1);
  };
  /**
   * Replaces this session with the draft another session wrote, after the author chose it.
   *
   * The editor holds its document in the builder's store, so adopting is a new session over the
   * bytes on disk rather than a state patch: the same surface reopens from a fresh read, and the
   * generation moves so the editor is rebuilt over it.
   */
  const adoptStoredDraft = (surface: DraftSurface): void => {
    const loaded = loadDraftFor(surface);
    switch (loaded.kind) {
      case 'restored':
        setOpened({
          kind: 'restored',
          draft: loaded.draft,
          entryExisted: loaded.entryExisted,
        });
        setLocale(loaded.draft.locale);
        setSessionGeneration((count) => count + 1);
        return;
      case 'unreadable':
        // The other session left bytes this build cannot open: the recovery offer is the only
        // honest way in, and the author's own draft is still on screen behind it.
        setRecovery(loaded.recovery);
        return;
      case 'empty':
        // Nothing foreign is left to open, so keeping this session's work is the only choice.
        return;
      default:
        return assertNever(loaded);
    }
  };
  const openedDocument = draftDocument ?? fixture?.document ?? template?.document;
  const openedTitle =
    open === undefined
      ? undefined
      : open.kind === 'fixture'
        ? copy.fixture(open.id)
        : open.kind === 'blank'
          ? copy.templates.untitled
          : template === undefined
            ? undefined
            : copy.templates.card[template.id]?.title;
  const editing = open !== undefined && openedDocument !== undefined && openedTitle !== undefined;
  return (
    <StudioCopyContext.Provider value={copy}>
      <div className="studio-app" data-screen={editing ? 'editor' : 'gallery'}>
        <SkipLink />
        {recovery !== undefined ? (
          <div className="studio-restored" role="alert" data-draft-recovery="">
            <p>{copy.persistence.recoveryKept}</p>
            <Button variant="ghost" data-recover-draft="" onClick={startFromRecovery}>
              {copy.persistence.recover}
            </Button>
            <Button variant="ghost" data-discard-recovery="" onClick={discardRestored}>
              {copy.persistence.forgetRecovery}
            </Button>
          </div>
        ) : null}
        {recoverySaveFailed ? (
          <InlineNote
            tone="error"
            className="studio-banner"
            title={copy.persistence.saveFailedTitle}
          >
            {copy.persistence.recoverySaveFailed}
          </InlineNote>
        ) : null}
        {restored !== undefined && open !== undefined ? (
          <div className="studio-restored" role="status" data-restored-draft="">
            <p>
              {restored.dirty
                ? copy.persistence.restoredWork(savedAtClock(restored.savedAt, locale))
                : copy.persistence.restoredForm(savedAtClock(restored.savedAt, locale))}
            </p>
            <Button variant="ghost" data-discard-draft="" onClick={discardRestored}>
              {copy.persistence.discard}
            </Button>
          </div>
        ) : null}
        {editing ? (
          // Keyed with the session, so opening another document also clears a failure this
          // boundary caught over the previous one.
          <StudioErrorBoundary
            key={`${open.kind}:${openedDocument.schemaId}:${String(sessionGeneration)}`}
            locale={locale}
            surface={open}
          >
            <DraftEditor
              surface={open}
              document={openedDocument}
              title={openedTitle}
              locale={locale}
              onLocale={setLocale}
              publishedMode={publishedMode}
              onPublishedMode={setPublishedMode}
              scheme={scheme}
              onScheme={applyScheme}
              density={density}
              onDensity={applyDensity}
              onTemplates={() => setOpen(undefined)}
              initialMode={restored?.tab ?? 'fields'}
              initialDirty={restored?.dirty ?? false}
              restoredPublished={restored?.published}
              initialMachineRecords={restored?.machineRecords ?? []}
              initialEntryExists={opened?.kind === 'restored' ? opened.entryExisted : false}
              onAdoptForeign={adoptStoredDraft}
            />
          </StudioErrorBoundary>
        ) : (
          <>
            <header className="ax-masthead">
              <div className="ax-masthead__brand">
                <p className="ax-eyebrow">Axiom</p>
                <h1>{copy.title}</h1>
                <p className="ax-lede" title={copy.intro}>
                  {copy.tagline}
                </p>
              </div>
              <div className="ax-masthead__controls">
                <details className="ax-settings">
                  <summary className="ax-settings__summary">{copy.workspace.settings}</summary>
                  <div className="ax-settings__panel">
                    <label className="ax-switch">
                      <span>{copy.workspace.schemeChoice}</span>
                      <select
                        className="ax-settings__scheme"
                        value={scheme}
                        onChange={(event) => {
                          const value = event.currentTarget.value;
                          if (value === 'auto' || value === 'light' || value === 'dark') {
                            applyScheme(value);
                          }
                        }}
                      >
                        <option value="auto">{copy.workspace.themeAuto}</option>
                        <option value="light">{copy.workspace.themeLight}</option>
                        <option value="dark">{copy.workspace.themeDark}</option>
                      </select>
                    </label>
                    <label className="ax-switch">
                      <input
                        className="ax-switch__input"
                        type="checkbox"
                        checked={density === 'compact'}
                        onChange={(event) =>
                          applyDensity(event.currentTarget.checked ? 'compact' : 'comfortable')
                        }
                      />
                      <span>{copy.workspace.compactDensitySwitch}</span>
                    </label>
                  </div>
                </details>
              </div>
            </header>
            <main className="studio-main" id={MAIN_CONTENT_ID} tabIndex={-1} data-scroll-container>
              <TemplateGallery onOpen={openTemplate} onBlank={openBlank} />
              <nav className="ax-fixtures ax-samples" aria-label={copy.fixturesNav}>
                <p className="ax-eyebrow">{copy.fixturesNav}</p>
                {ALL_STUDIO_FIXTURES.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    className="ax-segment"
                    data-fixture={entry.id}
                    title={copy.fixture(entry.id)}
                    onClick={() => openFixture(entry)}
                  >
                    {copy.fixture(entry.id)}
                  </button>
                ))}
              </nav>
            </main>
          </>
        )}
      </div>
    </StudioCopyContext.Provider>
  );
}

/** Every declared field a wizard step places beneath it, by its own step id. */
function stepFieldIds(document: AuthoringDocument, stepId: string): readonly string[] {
  const found: string[] = [];
  const visit = (nodes: readonly unknown[]): void => {
    for (const entry of nodes) {
      if (typeof entry !== 'object' || entry === null) continue;
      const node = entry as Readonly<Record<string, unknown>>;
      const children = Array.isArray(node['children']) ? node['children'] : [];
      if (node['kind'] === 'step' && node['stepId'] === stepId) {
        const collect = (items: readonly unknown[]): void => {
          for (const item of items) {
            if (typeof item !== 'object' || item === null) continue;
            const child = item as Readonly<Record<string, unknown>>;
            if (typeof child['fieldId'] === 'string') found.push(child['fieldId']);
            if (Array.isArray(child['children'])) collect(child['children']);
          }
        };
        collect(children);
      }
      visit(children);
    }
  };
  visit(document.layout);
  const declared = new Set(document.fields.map((field) => field.fieldId));
  return found.filter((id) => declared.has(id));
}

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

/** One document's editing session. */
function DraftEditor(props: {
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
  readonly onAdoptForeign: (surface: DraftSurface) => void;
}): ReactElement {
  const copy = useStudioCopy();
  // The saved session's published revision is rebuilt from its document: the entry stores the
  // authored bytes, and the artifact is a pure function of them, so a stored schema would be a
  // second copy of the build's own output. A revision that no longer builds is dropped rather
  // than shown as a diff against an artifact this build cannot produce.
  const [hydrated] = useState(() => hydratePublished(props.restoredPublished));
  // The host's own published revision. It starts as the fixture completed in every locale; a
  // successful publish replaces it, so the next diff compares against what was actually published
  // rather than the fixture this session opened.
  const [hostPublished, setHostPublished] = useState<
    { readonly schema: CompiledSchema; readonly document: AuthoringDocument } | undefined
  >(hydrated?.host);
  // The demo's published revision: the fixture completed in every declared locale and built
  // strictly. The diff always compares against it; the switch above decides whether the session
  // also treats its declarations as published, which is what makes a declaration edit refuse.
  // There is no fabricated baseline: the fixtures carry a complete catalogue in every declared
  // locale, so the fixture's own build is the revision a demo compares against. A stub that
  // "completed" translations would report as publishable a revision no build produced.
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
      actor: 'studio@demo',
      now: () => new Date().toISOString(),
      ...(props.publishedMode && effectivePublished !== undefined
        ? { published: effectivePublished }
        : {}),
    }),
  );
  useEffect(() => {
    session.setPublished(props.publishedMode ? effectivePublished : undefined);
  }, [session, props.publishedMode, effectivePublished]);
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
  const [suiteText, setSuiteText] = useState('');
  const [suiteKind, setSuiteKind] = useState<'json' | 'csv'>('csv');
  // A result is data, not a sentence frozen in the locale that produced it.
  const [runNote, setRunNote] = useState<RunNote | undefined>(undefined);
  const [evidence, setEvidence] = useState<readonly ScenarioSuiteDocument[]>([]);
  // The preview record outlives a recompile. It is keyed by field, and a field the document no
  // longer declares is the only entry an edit drops: typing a value and then renaming a label must
  // leave the same record in the form, which is what makes "edit the rule, watch the same record
  // re-evaluate" a demonstration rather than a reset.
  const [previewRecord, setPreviewRecord] = useState<Readonly<Record<string, WireValue>>>({});
  const liveFieldIds = useMemo(() => new Set(fieldIdsOf(document.fields)), [document]);
  // The record is narrowed to the fields this document still declares. A field an edit removed
  // is the only entry that disappears; every other field keeps the value the author typed, which
  // is what lets a rule change re-evaluate the same record instead of resetting it.
  const previewValues = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(previewRecord).filter(([fieldId]) => liveFieldIds.has(fieldId)),
      ),
    [previewRecord, liveFieldIds],
  );
  const [selection, setSelection] = useState<StudioTarget>({
    kind: 'section',
    section: 'fields',
  });
  // The tab strip is the editor's navigation; the selected row is what the rail opens.
  const [tab, setTab] = useState<EditorTab>(props.initialMode);
  const [editorSelection, setEditorSelection] = useState<EditorSelection | undefined>(undefined);
  // The one hash the badge is measured against: the document as it opened, or the one the host
  // published. A restored dirty draft has no known clean document behind it (the undo cursor is
  // not persisted), so its baseline stays unknown and it reads as unsaved until a publish. The
  // published edition, hash and behaviour hash are read from `hostPublished` below; this is the
  // only copy of "what is clean now", so the badge and the publish check cannot disagree.
  const documentHash = useMemo(() => canonicalHash(document), [document]);
  const [baselineHash, setBaselineHash] = useState<string | null>(() =>
    props.initialDirty ? null : canonicalHash(props.document),
  );
  const dirty = baselineHash === null || documentHash !== baselineHash;
  // The published revision's own identity is a projection of the document the host published:
  // its hash and edition come from those bytes, and the evidence run states the behaviour hash.
  // Only the behaviour hash is session state, because only it is not a function of the document.
  const [publishedBehaviorHash, setPublishedBehaviorHash] = useState<string | undefined>(
    hydrated?.state.behaviorHash,
  );
  const [leavePrompt, setLeavePrompt] = useState(false);
  // A publish changes the artifact object the preview holds even when the document does not move;
  // the form session is remounted for that change, with the record carried through as its initial
  // values.
  const [publishedRevision, setPublishedRevision] = useState(0);
  const [announcement, setAnnouncement] = useState<
    { readonly text: string; readonly id: number } | undefined
  >(undefined);
  // The machine-text ledger: a copied entry is a debt until a person replaces the text or the host
  // waives the row. The ledger map survives recompiles; the document decides which rows are still
  // live. The waiver set belongs to the host's approval record, so this surface states the count
  // and records no approver of its own.
  const [machineRecords, setMachineRecords] = useState<ReadonlyMap<string, MachineTextRecord>>(
    () =>
      new Map(
        props.initialMachineRecords.map((record) => [
          machineTextKey(record.messageKey, record.locale),
          record,
        ]),
      ),
  );
  // The ledger as a stable list for the snapshot: a new array every render would reset the
  // autosave debounce on every render instead of on every change.
  const machineLedger = useMemo(() => [...machineRecords.values()], [machineRecords]);
  const [inspectorNote, setInspectorNote] = useState<string | undefined>(undefined);
  // How many palette title texts belong to a node this host answered instead of dispatching.
  // A palette composition is one synchronous run of commands, so a count is the whole state it
  // needs; it is a ref because it never affects a render.
  const skippedTexts = useRef(0);
  const machineText = useMemo(
    () => machineTextEvidence(document, machineRecords.values(), NO_HOST_WAIVERS),
    [document, machineRecords],
  );
  // One derivation of the translator work, read by the Languages panel, the publish checklist
  // and the preview. A missing entry and a copied entry are the two states of the same count.
  const translation = useMemo(
    () => translationWork(document, machineText),
    [document, machineText],
  );
  const actor = 'studio@demo';

  const publishedDocument = hostPublished?.document ?? props.document;
  const publishedSchema = hostPublished?.schema ?? (baseline.ok ? baseline.schema : undefined);
  // One strict build answers the checklist and the revision diff; the evidence verdict is asked
  // separately so a captured suite re-runs without recompiling the document. The preview still
  // compiles its own single-locale fallback, but the strict artifact it renders is this one, held
  // stable while only the evidence changes.
  const review = useMemo(
    () =>
      reviewedDocument(document, {
        ...(publishedSchema === undefined ? {} : { published: publishedSchema }),
        tables: STUDIO_TABLES,
      }),
    [document, publishedSchema],
  );
  // A strict build refuses on missing text as well as on malformed declarations. `refusalAttempt`
  // keeps the two categories apart: card errors stay in the editor, translation notes go to the
  // Languages panel, and no error count is inflated by a sentence nobody has written yet.
  const readiness = useMemo(
    () =>
      review.build.ok
        ? verifyPublishReadiness(review.build.schema, {
            suites: evidence,
            datasets: STUDIO_TABLE_DOCUMENTS,
          })
        : undefined,
    [review.build, evidence],
  );
  /**
   * The exact embedded cases that close each declared gap.
   *
   * The gate names a branch; the builder's own repair walk names the case that proves it. An
   * author should not have to read `$.rules[i].testCases` to know what to write.
   */
  const evidenceCount = useMemo(
    () =>
      review.build.ok && readiness !== undefined
        ? evidenceSummary(review.build.schema, readiness)
        : undefined,
    [readiness, review.build],
  );
  const evidenceRepairs = useMemo(
    () =>
      review.build.ok
        ? declaredEvidenceRepairs(review.build.declaredEvidence, review.build.schema)
        : [],
    [review.build],
  );
  const publishAttempt: PublishAttempt = (() => {
    if (!review.build.ok) return refusalAttempt(document, review.build.diagnostics);
    if (readiness === undefined || !readiness.ready) {
      return { kind: 'not_ready', verification: readiness ?? { ready: false, gaps: [] } };
    }
    return { kind: 'ready', verification: readiness, artifact: review.build.schema };
  })();
  const diff: PublishedDiffResult | undefined = (() => {
    if (review.diff !== undefined) return review.diff;
    if (publishedSchema === undefined || review.build.ok) return undefined;
    // The review stops at the build, but the revision question still has an answer a panel can
    // state: the draft does not compile, and these are the reasons.
    return {
      kind: 'refused',
      refusal: { kind: 'draft_not_compiling', diagnostics: review.build.diagnostics },
    };
  })();
  const strictSchema = review.build.ok ? review.build.schema : undefined;
  // What the preview falls back to when the draft no longer builds: the last artifact that did.
  // The opening baseline is not that answer: an author who adds a question while the draft builds
  // and then adds a language must still see the question in the stale form, not the fixture they
  // opened. The published revision is the last resort, for a session whose own draft never built.
  const previewFallback = lastBuiltSchema(session, strictSchema) ?? publishedSchema;
  const draft = useMemo(
    () => previewDraft(document, { locale, tables: STUDIO_TABLES }, review.build),
    [document, locale, review.build],
  );
  // The published revision as the entry stores it: the authored document, the baseline its build
  // produced, and the identity the panel shows. Persisting the artifact itself would store a
  // build output twice; a reload rebuilds it from the same bytes.
  const publishIdentity = useMemo<StoredPublishState | undefined>(() => {
    if (hostPublished === undefined || publishedBehaviorHash === undefined) return undefined;
    return {
      draftHash: canonicalHash(hostPublished.document),
      edition: hostPublished.document.schemaVersion,
      behaviorHash: publishedBehaviorHash,
    };
  }, [hostPublished, publishedBehaviorHash]);
  const storedPublished = useMemo<StoredPublished | undefined>(() => {
    if (hostPublished === undefined || publishIdentity === undefined) return undefined;
    return {
      document: hostPublished.document,
      baseline: publishedBaseline(hostPublished.schema),
      state: publishIdentity,
    };
  }, [hostPublished, publishIdentity]);
  // The identity the store coordinates on: the document, the debt the gate reads and the publish
  // record, not this session's clock or open tab. A second session that kept the document but
  // dropped either durable record is not writing over its own work, so its write is a conflict.
  const snapshotIdentity = useMemo(
    () => draftIdentity(documentHash, machineLedger, storedPublished),
    [documentHash, machineLedger, storedPublished],
  );
  const save = useDraftAutosave(
    {
      surface: props.surface,
      document,
      locale: props.locale,
      tab,
      dirty,
      published: storedPublished,
      machineRecords: machineLedger,
      draftIdentity: snapshotIdentity,
    },
    props.initialEntryExists,
  );
  // One facts array answers the header check and the checklist rows. A second derivation would
  // let the button say "ready" while a row says "fail", which is the inconsistency this replaces.
  const readinessReport = useMemo(
    () =>
      readinessFacts({
        document,
        attempt: publishAttempt,
        diff,
        schema: strictSchema,
        machine: machineText,
        translation,
      }),
    [document, publishAttempt, diff, strictSchema, machineText, translation],
  );
  const allChecksPass = readinessReport.every((fact) => fact.ok);
  // The record keeps every value the author typed; `previewValues` above is the one narrowing to
  // the fields the document declares. Filtering here as well was a second, weaker copy of that
  // rule — it could only drop keys a write happened to pass through, so a field removed by an
  // edit still needed the memo to disappear.
  const recordPreviewValue = useCallback(
    (fieldId: string, value: WireValue | undefined): void =>
      setPreviewRecord((current) =>
        value === undefined
          ? Object.fromEntries(Object.entries(current).filter(([key]) => key !== fieldId))
          : { ...current, [fieldId]: value },
      ),
    [],
  );

  /** Opens one tab, or one row's rail, and moves focus to what the target names. */
  const jump = (target: StudioTarget): void => {
    setSelection(target);
    switch (target.kind) {
      case 'section':
        setTab(target.section);
        setEditorSelection(undefined);
        break;
      case 'field':
        setTab('fields');
        setEditorSelection({ kind: 'field', fieldId: target.fieldId });
        break;
      case 'rule':
        setTab('rules');
        setEditorSelection(undefined);
        break;
      default:
        assertNever(target);
    }
    globalThis.setTimeout(() => {
      const element =
        target.kind === 'field'
          ? globalThis.document.querySelector<HTMLElement>(
              `[data-question-row="${target.fieldId}"]`,
            )
          : target.kind === 'rule'
            ? globalThis.document.querySelector<HTMLElement>(`[data-rule="${target.ruleId}"]`)
            : // A page's name is the heading, not the scroll container: focusing the region put a
              // screen reader on an unnamed div in front of the sentence the jump exists to read.
              (globalThis.document.getElementById(`${anchorIdOf(target)}-title`) ??
              globalThis.document.getElementById(anchorIdOf(target)));
      if (element === null) return;
      // A card and a rule row are not focusable themselves; the jump gives the element programmatic
      // focus so a keyboard author lands on the thing a diagnostic named, then removes the
      // temporary stop when focus leaves.
      if (element.tabIndex < 0 && !element.hasAttribute('tabindex')) {
        element.setAttribute('tabindex', '-1');
      }
      element.focus({ preventScroll: true });
      const reduce = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
      // jsdom does not implement scrolling; the focus and the selection still land.
      element.scrollIntoView?.({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
    }, 0);
  };
  const navigation = {
    target: selection,
    jump,
    resolvePath: (path: string): StudioTarget | undefined => resolvePathTarget(document, path),
  };

  const announce = (text: string): void =>
    setAnnouncement((previous) =>
      // A batch of commands can carry the same sentence; speaking the identical sentence again
      // makes one edit sound like several. A new sentence still raises the identity.
      previous?.text === text ? previous : { text, id: (previous?.id ?? 0) + 1 },
    );

  const announceAction = (text: string): void =>
    setAnnouncement((previous) => ({ text, id: (previous?.id ?? 0) + 1 }));

  const apply = (outcome: DispatchOutcome, announcement?: string): CommandOutcome => {
    // The session records a refusal for the banner itself; this reports only the outcome.
    if (outcome.ok) {
      announce(announcement ?? copy.workspace.editApplied);
      return announcement === undefined ? { accepted: true } : { accepted: true, announcement };
    }
    setAnnouncement(undefined);
    return { accepted: false };
  };

  /**
   * One command the editor sent: dispatched, except a page the draft cannot hold yet.
   *
   * The package's palette now composes a page against the wizard the host declares, so nothing here
   * rewrites a request. The one fact a store-free emitter cannot state is that a form with no
   * questions cannot be built at all (the metaschema asks for at least one declaration), so a page
   * pressed first is answered with its prerequisite instead of the store's `$.fields` refusal. The
   * title text the palette sends next belongs to the node that did not land, so it is dropped; a
   * refusal about a key nothing names would replace the sentence with the decoy this replaced.
   */
  const applyPalette = (command: AuthoringCommand, announcement?: string): CommandOutcome => {
    if (skippedTexts.current > 0) {
      skippedTexts.current -= 1;
      if (command.kind === 'setMessageText') return { accepted: true };
    }
    if (
      command.kind === 'addLayoutNode' &&
      command.node['kind'] === 'wizard' &&
      document.fields.length === 0
    ) {
      skippedTexts.current = 1;
      const note = copy.editor.addQuestionBeforePage;
      setInspectorNote(note);
      announce(note);
      return { accepted: false };
    }
    const accepted = apply(session.dispatch(command), announcement);
    // The note states a prerequisite the *previous* draft did not meet; the edit that meets it
    // must not leave the sentence standing over a document that no longer has that problem.
    setInspectorNote(undefined);
    return accepted;
  };

  /** One review of a document against the revision the host currently serves. */
  const reviewOf = (source: AuthoringDocument): DocumentReview =>
    reviewDocument(source, {
      ...(publishedSchema === undefined ? {} : { published: publishedSchema }),
      tables: STUDIO_TABLES,
    });

  // The badge's baseline is the published document's hash once one exists. One hash is read for
  // both "the draft is clean" and "this draft is the published one", so the two answers agree.
  const alreadyPublished =
    hostPublished !== undefined && baselineHash !== null && baselineHash === draft.draftHash;
  // A draft the host has never published has no revision to compare against; that is the first
  // edition, not a failed comparison (the same reading `publishFrom` takes of an absent diff).
  const canPublish =
    !alreadyPublished &&
    allChecksPass &&
    review.build.ok &&
    readiness?.ready === true &&
    (diff === undefined || (diff.kind === 'diff' && diff.diff.verdict !== 'requires-migration'));
  const publishedEdition =
    alreadyPublished && publishIdentity !== undefined
      ? { edition: publishIdentity.edition, behaviorHash: publishIdentity.behaviorHash }
      : undefined;
  /** The one revision refusal whose repair the header can perform itself. */
  const versionRefusal =
    diff?.kind === 'refused' && diff.refusal.kind === 'version_not_advanced'
      ? diff.refusal
      : undefined;

  /**
   * Publishes one reviewed draft, or moves the author to the panel that states why it cannot.
   *
   * There is no optimistic success: every gate is re-read here, and the published edition and
   * behaviour hash are only stated once all of them answered yes. A failure changes nothing the
   * store holds; the review the panel already renders says which question failed.
   */
  const publishFrom = (source: AuthoringDocument, reviewed: DocumentReview): void => {
    if (!reviewed.build.ok) {
      jump({ kind: 'section', section: 'publish' });
      return;
    }
    const revisionDiff = reviewed.diff;
    if (
      revisionDiff !== undefined &&
      (revisionDiff.kind !== 'diff' || revisionDiff.diff.verdict === 'requires-migration')
    ) {
      jump({ kind: 'section', section: 'publish' });
      return;
    }
    const verification = verifyPublishReadiness(reviewed.build.schema, {
      suites: evidence,
      datasets: STUDIO_TABLE_DOCUMENTS,
    });
    if (!verification.ready) {
      jump({ kind: 'section', section: 'publish' });
      return;
    }
    if (machineTextBlocks(machineText)) {
      announce(copy.publish.machineTextBlocks(machineText.unwaived.length));
      jump({ kind: 'section', section: 'publish' });
      return;
    }
    setHostPublished({ schema: reviewed.build.schema, document: source });
    setPublishedRevision((revision) => revision + 1);
    setPublishedBehaviorHash(
      revisionDiff === undefined ? verification.behaviorHash : revisionDiff.diff.draftBehaviorHash,
    );
    // Publishing is what makes a draft clean: the badge is measured against this document from
    // here on, and the next autosave stores that fact with the baseline it just published.
    setBaselineHash(canonicalHash(source));
    announce(copy.publish.publishedEdition(source.schemaVersion));
  };

  const publishNow = (): void => publishFrom(document, review);

  // ---- The authoring UI, and the three things the host still owns.
  //
  // The shell is this application's: the tray, the canvas and the rail are `editor/` components
  // over the builder's store. The package supplies the rule surfaces, which report structural
  // edits as builder commands and declaration edits as the `InspectorChange` vocabulary; the host
  // maps the second, and the mapping is the only place a declaration edit reaches the store.

  const ruleContext = useMemo(() => ruleContextOf(document, locale), [document, locale]);
  const readableRules = useMemo(() => readableRulesOf(document), [document]);
  // The rule list names a rule's message in the author's language, not by its catalogue key.
  const ruleCopy = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(document.messages).map(([key, entry]) => [
          key,
          entry[locale] ??
            entry[document.defaultLocale ?? documentLocales(document)[0] ?? 'en'] ??
            '',
        ]),
      ),
    [document, locale],
  );
  // The live verdict of every rule against the record the preview holds: the badge an author
  // reads beside a sentence is the evaluation's own status, not a second guess.
  const ruleStatuses = useMemo<Readonly<Record<string, RuleStatus>>>(() => {
    if (!draft.artifact.ok) return {};
    const report = evaluate(
      draft.artifact.schema,
      { values: previewValues },
      { tier: 'client', lookup: STUDIO_LOOKUP },
    );
    const statuses: Record<string, RuleStatus> = {};
    for (const result of report.rules) {
      statuses[result.ruleId] =
        result.status === 'PASS' ? 'pass' : result.status === 'FAIL' ? 'fail' : 'not-answered';
    }
    return statuses;
  }, [draft.artifact, previewValues]);

  const [ruleDraft, setRuleDraft] = useState<RuleTemplateDraft>(() =>
    defaultRuleTemplateDraft('require', ruleContext),
  );
  const [ruleMessage, setRuleMessage] = useState('');
  // The check the Checks tab is editing; the panel itself owns the text being typed.
  const [editingRuleId, setEditingRuleId] = useState<string | undefined>(undefined);
  const ruleList = useRef<HTMLDivElement | null>(null);

  const [capabilitySection, setCapabilitySection] = useState('');
  const [capabilityId, setCapabilityId] = useState('supervisor');
  const [capabilityInvalid, setCapabilityInvalid] = useState(false);
  // The page the card shows is the stored choice while it still exists, and the first page
  // otherwise: a select whose value matches no option paints one page while the action writes
  // another, and a page removed under the card would keep that split alive.
  const capabilitySections = ruleContext.sections ?? [];
  const shownSection =
    capabilitySections.find((candidate) => candidate.sectionId === capabilitySection) ??
    capabilitySections[0];

  /**
   * Restricts one page to one capability.
   *
   * A page is a wizard step, and "visible to supervisors" is a `visible` rule over every field the
   * page holds: the builder admits a record-scoped `visible` rule with `fieldIds`, so the control
   * writes one rule and the source it stores is the expression the runtime already reads. There
   * is no capability registry in the document — `has_cap` takes the id the host's principal
   * carries — so the control asks for the id rather than inventing a list.
   */
  const restrictPage = (): void => {
    const section = shownSection;
    const capability = capabilityId.trim();
    // The context walk and the layout walk can disagree about a field the host just moved into
    // a step; read the step's own children before believing the page is empty. A control that
    // announces nowhere and writes nothing is the failure this fallback removes.
    const fieldIds =
      section === undefined
        ? []
        : section.fieldIds.length > 0
          ? section.fieldIds
          : stepFieldIds(document, section.sectionId);
    if (capability === '') {
      // The field's own error is a `role="alert"` and is already spoken; announcing the same
      // sentence into the page's polite region as well would read it twice.
      setCapabilityInvalid(true);
      return;
    }
    if (section === undefined || fieldIds.length === 0) {
      setCapabilityInvalid(false);
      setInspectorNote(copy.templates.pageNoQuestions);
      announce(copy.templates.pageNoQuestions);
      return;
    }
    setCapabilityInvalid(false);
    setInspectorNote(undefined);
    const baseRuleId = capabilityRuleId(section.sectionId);
    const source = `has_cap('${capability.replaceAll("'", '')}')`;
    const existing = (document.rules ?? []).find((rule) => rule.ruleId === baseRuleId);
    if (existing !== undefined && existing.kind === 'visible' && existing.scope === 'record') {
      apply(
        session.dispatch({
          kind: 'editRule',
          ruleId: existing.ruleId,
          rule: {
            fieldIds,
            expression: { mode: 'advanced', source },
          },
        }),
      );
      return;
    }
    const ruleId = existing === undefined ? baseRuleId : freshRuleId(document, baseRuleId);
    apply(
      session.dispatch({
        kind: 'addRule',
        rule: {
          ruleId,
          kind: 'visible',
          scope: 'record',
          fieldIds,
          expression: { mode: 'advanced', source },
        },
      }),
    );
  };

  const rememberMachine = (records: readonly MachineTextRecord[]): void => {
    if (records.length === 0) return;
    setMachineRecords((current) => {
      const next = new Map(current);
      for (const record of records) {
        next.set(machineTextKey(record.messageKey, record.locale), record);
      }
      return next;
    });
  };

  const applyInspectorChange = (change: InspectorChange): void => {
    // The package's translation pane has a copy-from-default control of its own; a change that
    // writes the default's text into another locale is recorded as machine text, because a person
    // typing the English verbatim is the same risk and one waiver costs less than a silent pass.
    rememberMachine(
      inspectorCopiedRecords({
        document,
        change,
        recordedBy: actor,
        recordedAt: new Date().toISOString(),
      }),
    );
    // Two languages, deliberately: the sentence this edit mints into the draft is written in the
    // language the declaration is being written in, while the sentence the author reads about a
    // change that could not be made is the language of the page. One catalogue serves both, so
    // who speaks which is a decision at this call site rather than a default in a package.
    const outcome = commandsForInspectorChange(document, change, locale, {
      generatedText: studioCopy(locale).generatedMessages,
      notes: copy.inspectorNotes,
    });
    if (outcome.commands.length === 0) {
      const note = outcome.note ?? copy.editor.changeNotSupported;
      setInspectorNote(note);
      if (outcome.note !== undefined) announce(outcome.note);
      return;
    }
    setInspectorNote(undefined);
    for (const command of outcome.commands) apply(session.dispatch(command));
    // The control the author used commits on blur or Enter, so this is the end of the sentence,
    // not a keystroke inside it: the next visit to the same field is its own undo step.
    session.seal();
  };

  const commitRule = (rule: EmittedRule): void => {
    // An unnamed check still needs its own identity: two required questions must not compete for
    // the builder's fallback id. A name the author typed stays exact, including a duplicate the
    // store must refuse rather than silently rename.
    const identified = {
      ...rule,
      ruleId: rule.ruleId ?? freshRuleId(document, `r_${rule.kind}`),
    };
    // Optional messages are genuinely optional, and a required one is never defaulted here: the
    // builder allows no commit without the text it needs, so a fallback sentence would be content
    // the author never wrote, in a language chosen by the page rather than by the document.
    const message = ruleMessage.trim();
    const outcome = apply(session.dispatch(commandForEmittedRule(identified, message)));
    // A refusal leaves the author's draft in place so its duplicate name or stale reference can
    // be repaired without retyping the rest of the check.
    if (!outcome.accepted) return;
    // Each discrete commit is a new event, even when it repeats the previous sentence. The
    // action-specific result replaces apply's generic verdict in the same React batch.
    announceAction(copy.changes.ruleAdded(identified.ruleId));
    setRuleDraft(defaultRuleTemplateDraft(ruleDraft.template, ruleContext));
    setRuleMessage('');
    globalThis.document.getElementById('new-rule-template')?.focus();
  };

  /** The check being edited, while it is still declared, so the panel names its own message key. */
  const editedRule = (document.rules ?? []).find((rule) => rule.ruleId === editingRuleId);

  /** Opens one declared check in the edit panel. */
  const startRuleEdit = (ruleId: string): void => {
    setEditingRuleId(ruleId);
  };

  /** Closes the edit panel and returns focus to the check list that asked for it. */
  const endRuleEdit = (): void => {
    setEditingRuleId(undefined);
    ruleList.current?.focus();
  };

  /**
   * Writes the edited check: its condition, its message, and a gate's items.
   *
   * The panel has already validated every expression against the compiler's parser, so this only
   * dispatches what moved. A refusal leaves the panel open so the author can repair it without
   * retyping.
   *
   * A gate is restated as a whole whenever one of its item conditions moves, because the store
   * replaces every member an edit states and keeps the rest as they were: the command states the
   * items with their keys and message arguments, the read-only policy, and the condition that
   * takes the gate out of force, so a correction of a condition cannot quietly erase the plumbing
   * around it. Each item's sentence is then filed in the page's language, exactly as the check's
   * own is, and only after the item that names that slot exists.
   */
  const saveRuleEdit = (rule: AuthoringRule, edit: CheckEditorEdit): void => {
    let changed = false;
    const declaredItems = rule.gate?.items ?? [];
    const declaredById = new Map(declaredItems.map((item) => [item.itemId, item]));
    const editedItems = edit.items;
    if (editedItems !== undefined && rule.gate !== undefined) {
      const gate = rule.gate;
      const conditionsMoved = editedItems.some(
        (item) => item.source !== (declaredById.get(item.itemId)?.expr ?? ''),
      );
      if (conditionsMoved || edit.source !== rule.expr) {
        const stated = editedItems.map((item) => {
          const declared = declaredById.get(item.itemId);
          return {
            itemId: item.itemId,
            expression: { mode: 'advanced' as const, source: item.source },
            ...(declared === undefined ? {} : { messageKey: declared.messageKey }),
            ...(declared?.params === undefined ? {} : { params: declared.params }),
          };
        });
        const [firstItem, ...restItems] = stated;
        if (firstItem === undefined) return;
        const outcome = apply(
          session.dispatch({
            kind: 'editRule',
            ruleId: rule.ruleId,
            rule: {
              expression: { mode: 'advanced', source: edit.source },
              gate: {
                items: [firstItem, ...restItems],
                hard: gate.hard,
                ...(gate.activeWhen === undefined
                  ? {}
                  : { activeWhen: { mode: 'advanced', source: gate.activeWhen } }),
                ...(gate.onReadOnlyError === undefined
                  ? {}
                  : { onReadOnlyError: gate.onReadOnlyError }),
              },
            },
          }),
        );
        if (!outcome.accepted) return;
        changed = true;
      }
    } else if (edit.source !== rule.expr) {
      const outcome = apply(
        session.dispatch({
          kind: 'editRule',
          ruleId: rule.ruleId,
          rule: { expression: { mode: 'advanced', source: edit.source } },
        }),
      );
      if (!outcome.accepted) return;
      changed = true;
    }
    for (const item of editedItems ?? []) {
      const messageKey = declaredById.get(item.itemId)?.messageKey;
      if (messageKey === undefined || item.message === (ruleCopy[messageKey] ?? '')) continue;
      const outcome = apply(
        session.dispatch({ kind: 'setMessageText', messageKey, locale, text: item.message }),
      );
      if (!outcome.accepted) return;
      changed = true;
    }
    if (rule.messageKey !== undefined && edit.message !== (ruleCopy[rule.messageKey] ?? '')) {
      const outcome = apply(
        session.dispatch({
          kind: 'setMessageText',
          messageKey: rule.messageKey,
          locale,
          text: edit.message,
        }),
      );
      if (!outcome.accepted) return;
      changed = true;
    }
    // A save that moved nothing closes the panel without claiming an edit the store never made.
    if (!changed) {
      endRuleEdit();
      return;
    }
    session.seal();
    announceAction(copy.changes.ruleChanged(rule.ruleId));
    endRuleEdit();
  };

  /**
   * Copies every missing text from the default locale, and says so.
   *
   * This is machine text: the English string under another locale tag. It is offered because a
   * host needs *some* complete catalogue to compile, and it is never called a translation — the
   * panel states what it wrote and what a translator must replace.
   */
  const copyMissingFromEnglish = (): void => {
    const defaultLocale = document.defaultLocale ?? 'en';
    const copiedAt = new Date().toISOString();
    const written: { messageKey: string; locale: string }[] = [];
    for (const entry of missingReport(document)) {
      for (const key of entry.keys) {
        const text = document.messages[key]?.[defaultLocale];
        if (text === undefined || text === '') continue;
        const outcome = session.dispatch({
          kind: 'setMessageText',
          messageKey: key,
          locale: entry.locale,
          text,
        });
        apply(outcome);
        if (outcome.ok) written.push({ messageKey: key, locale: entry.locale });
      }
    }
    rememberMachine(
      copiedRecords({ document, entries: written, recordedBy: actor, recordedAt: copiedAt }),
    );
  };

  /**
   * Declares one more language for the draft.
   *
   * The Languages panel is where translation work is listed, so it is also where a language is
   * added: the store's `setLocales` writes the declaration without inventing a text, and every
   * message the new language has no text for becomes a row in the same panel.
   *
   * A form with no question cannot hold a declaration at all, because the shape every document
   * must have asks for at least one; so the prerequisite is answered here, in the words of the
   * panel that asked for the language, instead of letting the store refuse the whole change with
   * a structural reason an author cannot act on.
   */
  const addLocale = (locale: string): LocaleAddition => {
    const tag = locale.trim();
    // The panel submits no empty or already-declared tag, so a value that reaches here is a
    // declaration nothing was added for. It is answered as one that did not land rather than as a
    // success the page would then have to contradict.
    if (tag === '' || declared.includes(tag)) return 'refused';
    if (document.fields.length === 0) return 'needs-question';
    const defaultLocale = document.defaultLocale ?? declared[0] ?? 'en';
    const outcome = apply(
      session.dispatch({
        kind: 'setLocales',
        locales: [...declared, tag],
        defaultLocale,
      }),
    );
    return outcome.accepted ? 'added' : 'refused';
  };

  /**
   * Writes one translator's sentence.
   *
   * The machine-text ledger stays intact rather than deleting its entry: `machineTextEvidence`
   * derives live copied rows by comparing each record against the current document, so replacing
   * the copied text clears the debt immediately and undoing the edit restores both the English
   * text and the publish-gate failure together.
   */
  const translateEntry = (messageKey: string, locale: string, text: string): void => {
    apply(session.dispatch({ kind: 'setMessageText', messageKey, locale, text }));
    session.seal();
  };

  /** Writes the embedded cases the evidence walk names, one store command each. */
  const addEvidenceCases = (ruleId: string, cases: readonly SuggestedCase[]): void => {
    for (const suggested of cases) {
      apply(
        session.dispatch({
          kind: 'addRuleTestCase',
          ruleId,
          testCase: {
            caseId: suggested.caseId,
            expected: suggested.expected,
            values: suggested.values,
          },
        }),
      );
    }
  };

  /** Every suggested case in one action: a new rule set is a set, not N separate repairs. */
  const addAllEvidenceCases = (): void => {
    for (const repair of evidenceRepairs) addEvidenceCases(repair.ruleId, repair.testCases);
  };

  /**
   * Starts a new edition without publishing it.
   *
   * A behaviour change states the edition it continues; the author advancing it is the repair
   * the gate names, and the publish decision stays a separate action the author takes once the
   * checklist is green.
   */
  const advanceEdition = (version: number): void => {
    apply(session.dispatch({ kind: 'setSchemaVersion', schemaVersion: version }));
  };

  /** The one repair a `version_not_advanced` refusal offers: advance, then publish the same draft. */
  const bumpAndPublish = (version: number): void => {
    const outcome = session.dispatch({ kind: 'setSchemaVersion', schemaVersion: version });
    if (!outcome.ok) {
      setAnnouncement(undefined);
      return;
    }
    const advanced = session.getState().document;
    publishFrom(advanced, reviewOf(advanced));
  };

  /** Captures the record the strict build evaluates, with every rule as a target. */
  const applyCapture = (): void => {
    const built = buildDraft(document, { tables: STUDIO_TABLES });
    if (!built.ok) {
      setRunNote({ kind: 'cannotCapture' });
      return;
    }
    const result = capture(
      built.schema,
      { values: previewValues },
      { lookup: STUDIO_LOOKUP },
      {
        scenarioId: `${document.schemaId}_captured`,
        targets: (built.schema.rules ?? []).map((rule) => ({
          kind: 'rule' as const,
          ruleId: rule.ruleId,
        })),
      },
    );
    if (!result.ok) {
      setRunNote({
        kind: 'captureRefused',
        codes: result.diagnostics.map((entry) => entry.code).join(', '),
      });
      return;
    }
    setEvidence([...evidence, result.suite]);
    setSuiteText(result.text);
    setSuiteKind('json');
    setRunNote({
      kind: 'captured',
      scenarioId: result.suite.scenarios[0]?.scenarioId ?? '',
    });
  };

  /** Imports the suite the author holds, in the format they chose, and replays it. */
  const applyRun = (): void => {
    const built = buildDraft(document, { tables: STUDIO_TABLES });
    if (!built.ok) {
      setRunNote({ kind: 'cannotReplay' });
      return;
    }
    const parsed =
      suiteKind === 'csv' ? importCsvSuite(suiteText, built.schema) : importJsonSuite(suiteText);
    if (!parsed.ok) {
      setRunNote({
        kind: 'suiteRefused',
        codes: parsed.diagnostics.map((entry) => entry.code).join(', '),
      });
      return;
    }
    setEvidence([parsed.suite]);
    const report = replay(built.schema, parsed.suite, { datasets: STUDIO_TABLE_DOCUMENTS });
    setRunNote(
      report.status === 'invalid'
        ? {
            kind: 'suiteRefused',
            codes: report.diagnostics.map((entry) => entry.code).join(', '),
          }
        : { kind: 'suiteStatus', status: report.status, count: report.scenarios.length },
    );
  };

  // The header must not claim "ready" while the revision comparison refuses the publish: the
  // gate's verdict and the revision's are two questions, and the action shows their conjunction.
  const gateState =
    publishAttempt.kind !== 'ready' || !allChecksPass
      ? publishAttempt.kind === 'ready' || publishAttempt.kind === 'needs_translation'
        ? 'blocked'
        : publishAttempt.kind
      : diff === undefined
        ? 'ready'
        : diff.kind === 'refused' || diff.diff.verdict === 'requires-migration'
          ? 'blocked'
          : 'ready';
  /** Selects a canvas row, or closes the rail when the click clears the selection. */
  const selectEditor = (next: EditorSelection | undefined): void => {
    setEditorSelection(next);
    if (next?.kind === 'field') {
      setSelection({ kind: 'field', fieldId: next.fieldId });
      // Selection moves focus nowhere — the rail appears beside the row the author clicked — so
      // the live region is what a screen reader hears. The row's own `aria-current` states the
      // same fact for a reader who returns to the list.
      const field = fieldById(document, next.fieldId);
      if (field !== undefined) announce(fieldLabel(document, field, locale));
      return;
    }
    setSelection({ kind: 'section', section: 'fields' });
  };

  /** Returns to the gallery, asking first when the draft has unsaved changes. */
  const requestTemplates = (): void => {
    if (dirty) {
      setLeavePrompt(true);
      return;
    }
    props.onTemplates();
  };

  const settingsItems: readonly MenuEntry[] = [
    {
      kind: 'checkbox',
      id: 'published-mode',
      label: copy.publishedMode.toggle,
      defaultChecked: props.publishedMode,
      onCheckedChange: (checked) => {
        const next = checked === true;
        session.setPublished(next ? effectivePublished : undefined);
        props.onPublishedMode(next);
      },
    },
    {
      kind: 'checkbox',
      id: 'dark-theme',
      label: copy.workspace.darkThemeSwitch,
      defaultChecked: props.scheme === 'dark',
      // The menu toggles the one binary choice it can state; following the system is the settings
      // panel's three-way choice, not something an unchecked box can mean.
      onCheckedChange: (checked) => props.onScheme(checked === true ? 'dark' : 'light'),
    },
    {
      kind: 'checkbox',
      id: 'compact-density',
      label: copy.workspace.compactDensitySwitch,
      defaultChecked: props.density === 'compact',
      onCheckedChange: (checked) => props.onDensity(checked === true ? 'compact' : 'comfortable'),
    },
    { kind: 'separator' },
    { kind: 'item', label: copy.templates.back, onSelect: requestTemplates },
  ];

  const tabItems = [
    {
      value: 'fields',
      label: copy.section.fields,
      forceMount: true,
      content: (
        <QuestionsPage
          document={document}
          locale={locale}
          selection={editorSelection}
          note={inspectorNote}
          onSelect={selectEditor}
          onCommand={applyPalette}
          onInspectorChange={applyInspectorChange}
          onOpenChecks={() => setTab('rules')}
          notice={
            refusal === undefined ? undefined : <RefusalNotice name="draft" refusal={refusal} />
          }
          onNote={(note) => {
            setInspectorNote(note);
            if (note !== undefined) announce(note);
          }}
        />
      ),
    },
    {
      value: 'rules',
      label: copy.section.rules,
      forceMount: true,
      content: (
        <PageFrame
          section="rules"
          title={copy.section.rules}
          notice={<RefusalNotice name="draft" refusal={refusal} />}
          actions={
            <Button
              variant="ghost"
              data-edit-rules-source=""
              onClick={() => jump({ kind: 'section', section: 'source' })}
            >
              {copy.section.source}
            </Button>
          }
        >
          <div data-rule-list="" ref={ruleList} tabIndex={-1}>
            <RuleList
              rules={readableRules}
              context={ruleContext}
              messages={ruleCopy}
              statuses={ruleStatuses}
              labels={copy.ruleSurfaces.list}
              sentenceLabels={copy.ruleSurfaces.sentence}
              onEdit={startRuleEdit}
              onRemove={(ruleId) => {
                const outcome = apply(session.dispatch({ kind: 'removeRule', ruleId }));
                // A refused removal leaves both the declaration and its in-progress edit intact.
                if (outcome.accepted && ruleId === editingRuleId) endRuleEdit();
              }}
            />
          </div>
          {editedRule === undefined ? null : (
            <CheckEditor
              key={editedRule.ruleId}
              rule={editedRule}
              message={
                editedRule.messageKey === undefined ? '' : (ruleCopy[editedRule.messageKey] ?? '')
              }
              itemMessages={
                new Map(
                  (editedRule.gate?.items ?? []).map((item) => [
                    item.itemId,
                    ruleCopy[item.messageKey] ?? '',
                  ]),
                )
              }
              onSave={(edit) => saveRuleEdit(editedRule, edit)}
              onCancel={endRuleEdit}
            />
          )}
          <div className="ax-inline-panel" data-new-rule>
            <h4>{copy.rules.newRule}</h4>
            <div data-rule-builder="">
              <RuleBuilder
                id="new-rule"
                value={ruleDraft}
                context={ruleContext}
                messageValue={ruleMessage}
                onMessageChange={setRuleMessage}
                onChange={(draft) => {
                  setRuleDraft(draft);
                  // A template that raises no message renders no message field, so the words
                  // must not survive the switch into a check that never shows them.
                  if (ruleTemplateMessageRequirement(draft.template) === 'none') {
                    setRuleMessage('');
                  }
                }}
                onCommit={commitRule}
                labels={copy.ruleSurfaces.builder}
                conditionLabels={copy.ruleSurfaces.condition}
                validationLabels={copy.ruleSurfaces.validation}
                referencePickerLabels={copy.ruleSurfaces.referencePicker}
                sentenceLabels={copy.ruleSurfaces.sentence}
              />
            </div>
          </div>
          <div className="ax-inline-panel" data-capability-rule="">
            <h4>{copy.rules.restrictPageHeading}</h4>
            <div className="studio-capability">
              <Field id="capability-section" label={copy.rules.restrictPage}>
                {(control) => (
                  <select
                    {...control}
                    value={shownSection?.sectionId ?? ''}
                    onChange={(event) => setCapabilitySection(event.currentTarget.value)}
                  >
                    {capabilitySections.map((section) => (
                      <option key={section.sectionId} value={section.sectionId}>
                        {section.label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field
                id="capability-id"
                label={copy.rules.restrictPermission}
                error={capabilityInvalid ? copy.rules.restrictPermissionRequired : undefined}
              >
                {(control) => (
                  <Input
                    {...control}
                    value={capabilityId}
                    aria-required="true"
                    onChange={(event) => {
                      setCapabilityId(event.currentTarget.value);
                      setCapabilityInvalid(false);
                    }}
                  />
                )}
              </Field>
              <Button onClick={restrictPage}>{copy.rules.applyPermission}</Button>
            </div>
          </div>
        </PageFrame>
      ),
    },
    {
      value: 'translations',
      label: copy.section.translations,
      forceMount: true,
      content: (
        <PageFrame
          section="translations"
          title={copy.section.translations}
          notice={<RefusalNotice name="draft" refusal={refusal} />}
        >
          <TranslationWorkPanel
            work={translation}
            locales={declared}
            onAddLocale={addLocale}
            onCopyFromEnglish={copyMissingFromEnglish}
            onTranslate={translateEntry}
          />
        </PageFrame>
      ),
    },
    {
      value: 'scenarios',
      label: copy.section.scenarios,
      forceMount: true,
      content: (
        <PageFrame
          section="scenarios"
          title={copy.section.scenarios}
          notice={<RefusalNotice name="draft" refusal={refusal} />}
        >
          <ScenariosPanel
            canCapture={draft.artifact.ok}
            onCapture={applyCapture}
            onRun={applyRun}
            runNote={
              // One answer, from the gate's own evidence summary. A successful suite is not
              // "all tests passed" when a path it does not cover is still unproven: the run's
              // sentence was scoped to the suite, and the gate's question is coverage. Only a
              // failed action (a refusal, an unreadable suite) speaks for itself; every
              // successful one defers to the same count the Publish panel reads.
              runNote !== undefined &&
              (runNote.kind === 'cannotCapture' ||
                runNote.kind === 'cannotReplay' ||
                runNote.kind === 'captureRefused' ||
                runNote.kind === 'suiteRefused' ||
                runNote.kind === 'captured')
                ? runNoteText(copy, runNote)
                : evidenceCount === undefined
                  ? runNoteText(copy, runNote)
                  : evidenceNoteText(copy, evidenceCount)
            }
            setSuiteKind={setSuiteKind}
            setSuiteText={setSuiteText}
            suiteKind={suiteKind}
            suiteText={suiteText}
          />
        </PageFrame>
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
          <StudioPreview
            key={`${draft.draftHash}:${locale}:${String(publishedRevision)}`}
            draft={draft}
            document={document}
            fallback={previewFallback}
            initialValues={previewValues}
            locale={locale}
            onValueChange={recordPreviewValue}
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
          <SourcePanel document={document} session={session} build={review.build} />
        </PageFrame>
      ),
    },
    {
      value: 'publish',
      label: copy.section.publish,
      forceMount: true,
      content: (
        <PageFrame
          section="publish"
          title={copy.section.publish}
          notice={<RefusalNotice name="draft" refusal={refusal} />}
        >
          <PublishPanel
            facts={readinessReport}
            attempt={publishAttempt}
            diff={diff}
            document={document}
            {...(publishedDocument === undefined ? {} : { published: publishedDocument })}
            schema={strictSchema}
            machine={machineText}
            translation={translation}
            evidenceRepairs={evidenceRepairs}
            onAddCases={addEvidenceCases}
            onAddAllCases={addAllEvidenceCases}
            onAdvanceEdition={advanceEdition}
          />
        </PageFrame>
      ),
    },
  ] satisfies readonly TabItem[];

  return (
    <StudioNavigationContext.Provider value={navigation}>
      <article
        aria-label={props.title}
        className="studio-document"
        data-document=""
        data-active-section={tab}
        data-dirty={dirty ? 'true' : 'false'}
      >
        <header className="studio-header" data-studio-header>
          <div className="studio-header__identity">
            <span className="studio-product" aria-hidden="true">
              Axiom
            </span>
            <h1 className="studio-header__name" title={props.title}>
              {props.title}
            </h1>
            <Chip>{copy.workspace.schemaVersion(document.schemaVersion)}</Chip>
            <Chip tone={dirty ? 'accent' : 'neutral'}>
              {dirty ? copy.workspace.dirty : copy.workspace.clean}
            </Chip>
          </div>
          <div className="studio-header__actions">
            <Menu
              iconOnly
              label={copy.workspace.settings}
              icon={Settings}
              variant="ghost"
              align="end"
              items={settingsItems}
            />
            <IconButton
              label={copy.history.undo}
              icon={Undo2}
              variant="ghost"
              disabled={!history.canUndo}
              onClick={() => {
                session.undo();
              }}
            />
            <IconButton
              label={copy.history.redo}
              icon={Redo2}
              variant="ghost"
              disabled={!history.canRedo}
              onClick={() => {
                session.redo();
              }}
            />
            {publishedEdition === undefined ? null : (
              <span
                className="studio-published"
                data-published-edition={publishedEdition.edition}
                data-published-hash={publishedEdition.behaviorHash}
              >
                <Chip tone="accent">{copy.publish.publishedEdition(publishedEdition.edition)}</Chip>
              </span>
            )}
            {versionRefusal === undefined ? null : (
              <Button
                variant="ghost"
                data-bump-publish={versionRefusal.publishedVersion + 1}
                onClick={() => bumpAndPublish(versionRefusal.publishedVersion + 1)}
              >
                {copy.publish.bumpAndPublish(versionRefusal.publishedVersion + 1)}
              </Button>
            )}
            <Button
              variant="ghost"
              data-readiness={gateState}
              aria-describedby="studio-readiness-status"
              // A checklist, not a warning: this control opens the check; the sentence and the
              // status region carry whether it passed.
              leadingIcon={ClipboardCheck}
              onClick={() => jump({ kind: 'section', section: 'publish' })}
            >
              {copy.workspace.reviewReadiness}
            </Button>
            {/* The one publish action. It lives in the header rather than inside the Publish
                page because publishing is a document action, not a page an author has to find:
                the Tests page is where the evidence is captured and the action is still one
                click away when the gate turns green. */}
            <Button
              variant="primary"
              data-publish-action=""
              disabled={!canPublish}
              onClick={publishNow}
            >
              {copy.publish.action}
            </Button>
            <span className="ax-sr-only" id="studio-readiness-status">
              {gateState === 'ready' ? copy.readiness.pass : copy.readiness.fail}
            </span>
          </div>
        </header>
        <p className="ax-sr-only" role="status" aria-live="polite" data-announcement="">
          {announcement === undefined ? null : (
            <span key={announcement.id}>{announcement.text}</span>
          )}
        </p>
        {save.state.kind === 'conflict' ? (
          <InlineNote tone="warn" className="studio-banner" title={copy.persistence.conflictTitle}>
            <span>{copy.persistence.conflictBody}</span>
            <span className="studio-banner__actions">
              <Button data-adopt-foreign="" onClick={() => props.onAdoptForeign(props.surface)}>
                {copy.persistence.conflictLoad}
              </Button>
              <Button data-keep-mine="" onClick={save.overwrite}>
                {copy.persistence.conflictKeep}
              </Button>
            </span>
          </InlineNote>
        ) : null}
        {save.state.kind === 'unsaved' ? (
          <InlineNote
            tone="error"
            className="studio-banner"
            title={copy.persistence.saveFailedTitle}
          >
            {copy.persistence.saveFailed}
          </InlineNote>
        ) : null}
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
          value={tab}
          onValueChange={(value) => {
            if (isStudioSection(value)) {
              setTab(value);
              // The workspace target is the authority on what is selected: clearing the canvas
              // selection without repointing it would leave a target aimed at a rail that is
              // gone, so the tab switch names its own section.
              setSelection({ kind: 'section', section: value });
              setEditorSelection(undefined);
            }
          }}
        />
      </article>
    </StudioNavigationContext.Provider>
  );
}

/**
 * The translation work list: every sentence that still owes a translator.
 *
 * A missing entry and a copied entry are two states of the same work. The panel states the one
 * count the publish gate reads, names the question and the sentence for each row, and carries the
 * catalogue path behind its own disclosure. It offers the host's one convenience — copying the
 * default language's text under the missing tag — and says, in the same panel, that the result is
 * copied text a translator must replace. That is not a translation, and the panel never calls it
 * one; the machine-text ledger on the publish panel states the same rows until a person replaces
 * them or the host's waiver covers them.
 */
/**
 * One translator's row: what the sentence is, and the field that writes it.
 *
 * The value commits on blur or Enter, like every other text row in the Studio, so one sentence is
 * one history step. A copied row starts with the copy the ledger recorded; typing over it is the
 * person's replacement, which is what clears the copied debt.
 */
function TranslationEntry(props: {
  readonly row: TranslationRow;
  readonly onTranslate: (messageKey: string, locale: string, text: string) => void;
}): ReactElement {
  const copy = useStudioCopy();
  const { row } = props;
  const initial = row.state === 'copied' ? row.sentence : '';
  // The row's own text is derived: `edit` is only the sentence being typed, so a change the ledger
  // records is visible at once and there is no effect mirroring one value into another. The list
  // keys each row by its state, locale and key, so an edit never travels to another sentence.
  const [edit, setEdit] = useState<string | undefined>(undefined);
  const draft = edit ?? initial;
  const commit = (): void => {
    const text = (edit ?? '').trim();
    setEdit(undefined);
    if (text === '' || text === row.sentence) return;
    props.onTranslate(row.messageKey, row.locale, text);
  };
  return (
    <li
      data-translation-row=""
      data-translation-state={row.state}
      data-locale={row.locale}
      data-message-key={row.messageKey}
    >
      <p>
        <strong>{row.question ?? copy.translations.wholeForm}</strong>{' '}
        <span className="ax-muted">({row.locale.toUpperCase()})</span>
      </p>
      <p className="ax-muted">{row.sentence}</p>
      <label className="ax-field">
        <span className="ax-field__label">
          {copy.translations.entryLabel(
            row.question ?? copy.translations.wholeForm,
            row.locale.toUpperCase(),
          )}
        </span>
        <Input
          value={draft}
          placeholder={row.sentence}
          onChange={(event) => setEdit(event.currentTarget.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
            // Clearing without blurring: a blur here would commit the sentence Escape discarded,
            // because the handler runs before React renders the restored value.
            if (event.key === 'Escape') setEdit(undefined);
          }}
        />
      </label>
      <details className="ax-advanced" data-developer-surface="">
        <summary>{copy.workspace.advanced}</summary>
        <code>{row.path}</code>
      </details>
    </li>
  );
}

/**
 * What became of one add-language request.
 *
 * The panel states the answer where the language was typed, so a declaration that did not land
 * never looks like one that did, and the tag the author entered stays put for the second attempt.
 */
type LocaleAddition = 'added' | 'needs-question' | 'refused';

function TranslationWorkPanel(props: {
  readonly work: TranslationWork;
  /** Every language the draft declares, in declaration order. */
  readonly locales: readonly string[];
  /** Declares one more language; its missing texts become rows here. */
  readonly onAddLocale: (locale: string) => LocaleAddition;
  readonly onCopyFromEnglish: () => void;
  /** Writes one translator's sentence under one declared language. */
  readonly onTranslate: (messageKey: string, locale: string, text: string) => void;
}): ReactElement {
  const copy = useStudioCopy();
  const { work } = props;
  const [newLocale, setNewLocale] = useState('');
  const [addition, setAddition] = useState<LocaleAddition | undefined>(undefined);
  const tag = newLocale.trim();
  const canAdd = tag !== '' && !props.locales.includes(tag);
  const additionProblem =
    addition === 'needs-question'
      ? copy.translations.needsQuestion
      : addition === 'refused'
        ? copy.translations.notAdded
        : undefined;
  return (
    <div
      className="ax-inline-panel"
      data-missing-translations
      data-missing-count={work.missingCount}
      data-copied-count={work.copiedCount}
      data-outstanding-count={work.outstandingCount}
      data-translated-count={work.translatedCount}
      data-total-count={work.totalCount}
    >
      <p
        className="ax-eyebrow"
        data-translation-completeness=""
        data-translated-count={work.translatedCount}
        data-total-count={work.totalCount}
      >
        {copy.translations.completeness(work.translatedCount, work.totalCount)}
      </p>
      <div className="ax-language-bar" data-translation-languages="">
        <p className="ax-eyebrow">{copy.translations.languages}</p>
        <ul className="ax-language-list">
          {props.locales.map((locale) => (
            <li key={locale} data-language={locale}>
              {locale.toUpperCase()}
            </li>
          ))}
        </ul>
        <form
          className="ax-actions"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canAdd) return;
            const outcome = props.onAddLocale(tag);
            setAddition(outcome === 'added' ? undefined : outcome);
            // A tag that was not accepted stays in the field: the author's next attempt is one
            // question away, not a retype.
            if (outcome === 'added') setNewLocale('');
          }}
        >
          <Field
            id="studio-add-language"
            label={copy.translations.addLanguage}
            error={additionProblem}
          >
            {(control) => (
              <Input
                {...control}
                value={newLocale}
                onChange={(event) => {
                  setNewLocale(event.currentTarget.value);
                  setAddition(undefined);
                }}
                placeholder="es"
                autoComplete="off"
              />
            )}
          </Field>
          <Button type="submit" disabled={!canAdd}>
            {copy.translations.add}
          </Button>
        </form>
      </div>
      <p
        aria-live="polite"
        data-outstanding
        data-outstanding-count={work.outstandingCount}
        data-missing-count={work.missingCount}
        data-copied-count={work.copiedCount}
      >
        {copy.translations.summary(work.missingCount, work.copiedCount)}
      </p>
      {work.rows.length === 0 ? null : (
        <ul className="ax-translation-work" data-translation-work="">
          {work.rows.map((row) => (
            <TranslationEntry
              key={`${row.state}:${row.locale}:${row.messageKey}`}
              row={row}
              onTranslate={props.onTranslate}
            />
          ))}
        </ul>
      )}
      {work.missingCount === 0 ? null : (
        <>
          <Button data-machine-text="" data-copy-english="" onClick={props.onCopyFromEnglish}>
            {copy.translations.translate}
          </Button>
          <p className="ax-muted" data-machine-text-note="">
            {copy.translations.machineNote}
          </p>
        </>
      )}
      {work.copiedCount === 0 ? null : (
        <p className="ax-note" data-copied-outstanding data-copied-count={work.copiedCount}>
          {copy.machineText.unwaived(work.copiedCount)}
        </p>
      )}
      {work.acceptedCount === 0 ? null : (
        <p className="ax-muted" data-accepted-count={work.acceptedCount}>
          {copy.machineText.waived(work.acceptedCount)}
        </p>
      )}
    </div>
  );
}

/** Capture, import and replay: the scenario surface an author proves a draft with. */
function ScenariosPanel(props: {
  readonly canCapture: boolean;
  readonly suiteText: string;
  readonly suiteKind: 'json' | 'csv';
  readonly runNote: string;
  readonly setSuiteText: (text: string) => void;
  readonly setSuiteKind: (kind: 'json' | 'csv') => void;
  readonly onCapture: () => void;
  readonly onRun: () => void;
}): ReactElement {
  const copy = useStudioCopy();
  return (
    <div className="ax-inline-panel">
      <p className="ax-muted">{copy.scenarios.intro}</p>
      <p className="ax-actions">
        <Button variant="primary" disabled={!props.canCapture} onClick={props.onCapture}>
          {copy.scenarios.capture}
        </Button>{' '}
        <Button onClick={props.onRun}>{copy.scenarios.run}</Button>
      </p>
      <p role="status" aria-live="polite" data-run-note data-evidence-summary>
        {props.runNote}
      </p>
      <details className="ax-advanced" data-scenario-import="">
        <summary>{copy.scenarios.importLabel}</summary>
        <Field id="suite-kind" label={copy.scenarios.format}>
          {(control) => (
            <select
              {...control}
              value={props.suiteKind}
              onChange={(event) =>
                props.setSuiteKind(event.currentTarget.value === 'json' ? 'json' : 'csv')
              }
            >
              <option value="csv">{copy.scenarios.csv}</option>
              <option value="json">{copy.scenarios.json}</option>
            </select>
          )}
        </Field>
        <Field id="suite-text" label={copy.scenarios.suite}>
          {(control) => (
            <textarea
              {...control}
              rows={6}
              cols={60}
              value={props.suiteText}
              onChange={(event) => props.setSuiteText(event.currentTarget.value)}
            />
          )}
        </Field>
      </details>
    </div>
  );
}
