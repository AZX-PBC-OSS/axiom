import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { assertNever } from '@azx-pbc/axiom-runtime';
import { useEffect, useRef, useState } from 'react';
import { fieldById, fieldLabel } from '../editor/commands.js';
import type { EditorSelection } from '../editor/selection.js';
import type { EditorTab } from '../studio/draft-storage.js';
import { anchorIdOf, isStudioSection, resolvePathTarget } from '../studio/navigation.js';
import type { StudioNavigation, StudioTarget } from '../studio/navigation.js';

export interface WorkspaceNavigationInput {
  readonly document: AuthoringDocument;
  readonly locale: string;
  readonly initialTab: EditorTab;
  readonly onAnnounce: (text: string) => void;
}

export interface WorkspaceNavigationState {
  readonly tab: EditorTab;
  readonly setTab: (tab: EditorTab) => void;
  readonly editorSelection: EditorSelection | undefined;
  readonly navigation: StudioNavigation;
  readonly jump: (target: StudioTarget) => void;
  readonly selectEditor: (next: EditorSelection | undefined) => void;
  readonly selectTab: (value: string) => void;
}

/**
 * Coordinates the editor's active tab, canvas selection, diagnostic target jumps, and
 * post-navigation focus movement.
 */
export function useWorkspaceNavigation(input: WorkspaceNavigationInput): WorkspaceNavigationState {
  const { document, locale, onAnnounce } = input;
  const [selection, setSelection] = useState<StudioTarget>({
    kind: 'section',
    section: 'fields',
  });
  // The tab strip is the editor's navigation; the selected row is what the rail opens.
  const [tab, setTab] = useState<EditorTab>(input.initialTab);
  const [editorSelection, setEditorSelection] = useState<EditorSelection | undefined>(undefined);

  const jumpTimer = useRef<ReturnType<typeof globalThis.setTimeout> | undefined>(undefined);
  useEffect(() => {
    return () => {
      if (jumpTimer.current !== undefined) {
        globalThis.clearTimeout(jumpTimer.current);
        jumpTimer.current = undefined;
      }
    };
  }, []);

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
    if (jumpTimer.current !== undefined) globalThis.clearTimeout(jumpTimer.current);
    jumpTimer.current = globalThis.setTimeout(() => {
      jumpTimer.current = undefined;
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
      // focus so a keyboard author lands on the thing a diagnostic named.
      if (element.tabIndex < 0 && !element.hasAttribute('tabindex')) {
        element.setAttribute('tabindex', '-1');
      }
      element.focus({ preventScroll: true });
      const reduce = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
      // jsdom does not implement scrolling; the focus and the selection still land.
      element.scrollIntoView?.({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
    }, 0);
  };

  /** Selects a canvas row, or closes the rail when the click clears the selection. */
  const selectEditor = (next: EditorSelection | undefined): void => {
    setEditorSelection(next);
    if (next?.kind === 'field') {
      setSelection({ kind: 'field', fieldId: next.fieldId });
      // Selection moves focus nowhere — the rail appears beside the row the author clicked — so
      // the live region is what a screen reader hears. The row's own `aria-current` states the
      // same fact for a reader who returns to the list.
      const field = fieldById(document, next.fieldId);
      if (field !== undefined) onAnnounce(fieldLabel(document, field, locale));
      return;
    }
    setSelection({ kind: 'section', section: 'fields' });
  };

  const selectTab = (value: string): void => {
    if (!isStudioSection(value)) return;
    setTab(value);
    // The workspace target is the authority on what is selected: clearing the canvas
    // selection without repointing it would leave a target aimed at a rail that is
    // gone, so the tab switch names its own section.
    setSelection({ kind: 'section', section: value });
    setEditorSelection(undefined);
  };

  const navigation: StudioNavigation = {
    target: selection,
    jump,
    resolvePath: (path: string): StudioTarget | undefined => resolvePathTarget(document, path),
  };

  return {
    tab,
    setTab,
    editorSelection,
    navigation,
    jump,
    selectEditor,
    selectTab,
  };
}
