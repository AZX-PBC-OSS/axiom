import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { createEmptySchema } from '@azx-pbc/axiom-builder';
import { assertNever, resolveSchemaLocale } from '@azx-pbc/axiom-runtime';
import { applyTheme } from '@azx-pbc/axiom-web';
import type { ThemeDensity, ThemeScheme } from '@azx-pbc/axiom-web';
import { useEffect, useMemo, useState } from 'react';
import { studioCopy } from '../copy.js';
import type { StudioCopy } from '../copy.js';
import { ALL_STUDIO_FIXTURES, STUDIO_FIXTURES } from '../fixtures/index.js';
import type { StudioFixture } from '../fixtures/index.js';
import {
  adoptForeignDraft,
  promoteRecoveredDraft,
  readBootDraft,
} from '../studio/draft-persistence.js';
import type { BootDraft, ForeignDraftAdoption, OpenedDraft } from '../studio/draft-persistence.js';
import {
  clearDraft,
  discardRecovery,
  loadDraftFor,
  rememberSurface,
} from '../studio/draft-storage.js';
import type { DraftRecovery, DraftSurface, StoredDraft } from '../studio/draft-storage.js';
import { chromeLocaleAttributesOf } from '../studio/locale-attributes.js';
import { STUDIO_TEMPLATES } from '../templates.js';
import type { StudioTemplate } from '../templates.js';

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

/** Reads the persisted draft at boot against the surfaces this build ships. */
function readBoot(): BootDraft {
  return readBootDraft(knowsSurface);
}

export type ActiveScreen =
  | { readonly kind: 'gallery' }
  | {
      readonly kind: 'editor';
      readonly surface: DraftSurface;
      readonly document: AuthoringDocument;
      readonly title: string;
      readonly sessionGeneration: number;
      readonly restored: StoredDraft | undefined;
      readonly entryExisted: boolean;
    };

export interface StudioSurfaceState {
  readonly copy: StudioCopy;
  readonly locale: string;
  readonly setLocale: (locale: string) => void;
  readonly publishedMode: boolean;
  readonly setPublishedMode: (value: boolean) => void;
  readonly scheme: ThemeScheme;
  readonly setScheme: (value: ThemeScheme) => void;
  readonly density: ThemeDensity;
  readonly setDensity: (value: ThemeDensity) => void;
  readonly hasOpenSurface: boolean;
  readonly restored: StoredDraft | undefined;
  readonly recovery: DraftRecovery | undefined;
  readonly recoverySaveFailed: boolean;
  readonly screen: ActiveScreen;
  readonly openFixture: (entry: StudioFixture) => void;
  readonly openTemplate: (entry: StudioTemplate) => void;
  readonly openBlank: () => void;
  readonly closeToGallery: () => void;
  readonly discardRestored: () => void;
  readonly startFromRecovery: () => void;
  readonly adoptStoredDraft: (surface: DraftSurface) => ForeignDraftAdoption;
}

/**
 * Owns the studio's top-level surface lifecycle: boot restoration, surface switching, unreadable
 * draft recovery, foreign-tab draft adoption, and document-root theme/locale synchronization.
 */
export function useStudioSurface(): StudioSurfaceState {
  // The first open is the gallery, not a fixture: a studio that opens on one sample document
  // teaches a demo rather than offering the product. A template selection is what opens an
  // editor; the fixtures remain one click away in the masthead.
  const [boot] = useState<BootDraft>(readBoot);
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
  const [publishedMode, setPublishedMode] = useState(false);
  const [scheme, setScheme] = useState<ThemeScheme>('auto');
  const [density, setDensity] = useState<ThemeDensity>('comfortable');
  // What a fresh open put in front of the editor: a restored session's own facts (the document
  // and the banner it states), or the blank document a "start empty" minted. One state, so the
  // document the editor reads and the restored session it announces cannot be two facts.
  const [opened, setOpened] = useState<OpenedDraft | undefined>(boot.opened);
  // A session the editor holds in its own store is replaced only by reopening it: adopting another
  // session's draft keeps the surface, so the generation is what gives the editor a fresh session.
  const [sessionGeneration, setSessionGeneration] = useState(0);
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

  // The page's language and direction state the resolved chrome catalogue, not an untranslated
  // preview language: a Spanish administrator is voiced as Spanish in the tabs, panels and
  // recovery page, while an Arabic preview stays Arabic/RTL inside its own `[data-studio-preview]`
  // subtree and the surrounding English chrome states `lang="en" dir="ltr"`. The host's attributes
  // are restored on unmount so the studio stays a guest on the document root.
  const pageLocale = chromeLocaleAttributesOf(locale);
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

  const closeToGallery = (): void => setOpen(undefined);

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
    const outcome = promoteRecoveredDraft(recovery, knowsSurface);
    switch (outcome.kind) {
      case 'malformed':
        setRecovery(outcome.recovery);
        return;
      case 'save-failed':
        setRecoverySaveFailed(true);
        return;
      case 'recovered':
        setOpen(outcome.draft.surface);
        setOpened({ kind: 'restored', draft: outcome.draft, entryExisted: true });
        setLocale(outcome.draft.locale);
        setRecovery(undefined);
        // Recovered bytes are a different session even when the surface and schema id are the ones
        // the editor already shows, so the editor is reopened over them rather than patched.
        setSessionGeneration((count) => count + 1);
        return;
      default:
        return assertNever(outcome);
    }
  };

  /**
   * Replaces this session with the draft another session wrote, after the author chose it.
   *
   * Returns the adoption outcome so the editor's persistence controller can enter an explicit
   * foreign-work-gone transition when storage no longer holds the other tab's draft.
   */
  const adoptStoredDraft = (surface: DraftSurface): ForeignDraftAdoption => {
    const outcome = adoptForeignDraft(surface);
    switch (outcome.kind) {
      case 'adopted':
        setOpened({
          kind: 'restored',
          draft: outcome.draft,
          entryExisted: outcome.entryExisted,
        });
        setLocale(outcome.draft.locale);
        setRecovery(undefined);
        setRecoverySaveFailed(false);
        setSessionGeneration((count) => count + 1);
        return outcome;
      case 'unreadable':
        // The other session left bytes this build cannot open: the recovery offer is the only
        // honest way in, and the author's own draft is still on screen behind it.
        setRecovery(outcome.recovery);
        setRecoverySaveFailed(false);
        return outcome;
      case 'gone':
        return outcome;
      default:
        return assertNever(outcome);
    }
  };

  const fixture =
    open?.kind === 'fixture'
      ? ALL_STUDIO_FIXTURES.find((entry) => entry.id === open.id)
      : undefined;
  const template =
    open?.kind === 'template' ? STUDIO_TEMPLATES.find((entry) => entry.id === open.id) : undefined;
  const restored = opened?.kind === 'restored' ? opened.draft : undefined;
  const draftDocument =
    opened === undefined
      ? undefined
      : opened.kind === 'restored'
        ? opened.draft.document
        : opened.document;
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

  const screen: ActiveScreen =
    open !== undefined && openedDocument !== undefined && openedTitle !== undefined
      ? {
          kind: 'editor',
          surface: open,
          document: openedDocument,
          title: openedTitle,
          sessionGeneration,
          restored,
          entryExisted: opened?.kind === 'restored' ? opened.entryExisted : false,
        }
      : { kind: 'gallery' };

  return {
    copy,
    locale,
    setLocale,
    publishedMode,
    setPublishedMode,
    scheme,
    setScheme,
    density,
    setDensity,
    hasOpenSurface: open !== undefined,
    restored,
    recovery,
    recoverySaveFailed,
    screen,
    openFixture,
    openTemplate,
    openBlank,
    closeToGallery,
    discardRestored,
    startFromRecovery,
    adoptStoredDraft,
  };
}
