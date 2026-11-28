import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import type { ReactElement } from 'react';
import { createContext, useContext } from 'react';
import { useStudioCopy } from '../copy.js';

/**
 * The authoring workspace's one navigation channel.
 *
 * A diagnostic names a path, the outline names a field or a rule, and the header names the
 * readiness gate. They all mean the same thing to an administrator — "show me that part of the
 * document" — so they all resolve to one `StudioTarget` and call one `jump`. Panels do not know
 * where they sit in the workspace, which is what keeps a new panel from inventing a second
 * scrolling rule.
 *
 * A target is deliberately a small closed union rather than a selector string: the workspace has
 * three kinds of selectable thing, and a fourth should be a typecheck failure here rather than a
 * query that silently finds nothing.
 */

/** One editor section the rail lists and the centre paints. */
export type StudioSection =
  | 'fields'
  | 'rules'
  | 'translations'
  | 'scenarios'
  | 'source'
  | 'preview'
  | 'publish';

/**
 * Every section the tab strip offers, in reading order.
 *
 * The list is the navigation's own vocabulary, not a view of the union: a section that exists but
 * renders nothing must not be offered as a tab, so this constant is exhaustive by construction and
 * the page renders one panel per member. A new section is added here only when the page paints it.
 */
export const STUDIO_SECTIONS = [
  'fields',
  'rules',
  'translations',
  'scenarios',
  'source',
  'preview',
  'publish',
] as const satisfies readonly StudioSection[];

/** Whether a tab's value names one of the sections this page paints. */
export function isStudioSection(value: string): value is StudioSection {
  return STUDIO_SECTIONS.some((section) => section === value);
}

/** One selectable thing in the authoring workspace. */
export type StudioTarget =
  | { readonly kind: 'section'; readonly section: StudioSection }
  | { readonly kind: 'field'; readonly fieldId: string }
  | { readonly kind: 'rule'; readonly ruleId: string };

/** What the workspace offers every descendant that can point at a place. */
export interface StudioNavigation {
  /** The place the rail currently marks as selected. */
  readonly target: StudioTarget;
  /** Moves selection, focus and the viewport to one target. */
  readonly jump: (target: StudioTarget) => void;
  /** The target a refusal or diagnostic path names, when it names one this document holds. */
  readonly resolvePath: (path: string) => StudioTarget | undefined;
}

/** The workspace's navigation channel, absent in a panel mounted on its own. */
export const StudioNavigationContext = createContext<StudioNavigation | undefined>(undefined);

/** The navigation in force, or `undefined` for a panel rendered outside the workspace. */
export function useStudioNavigation(): StudioNavigation | undefined {
  return useContext(StudioNavigationContext);
}

/** The anchor one section is addressed by. */
export function sectionAnchorId(section: StudioSection): string {
  return `studio-section-${section}`;
}

/** The anchor one field declaration is addressed by. */
export function fieldAnchorId(fieldId: string): string {
  return `studio-field-${fieldId}`;
}

/** The anchor one rule is addressed by. */
export function ruleAnchorId(ruleId: string): string {
  return `studio-rule-${ruleId}`;
}

/** The anchor a target is addressed by. */
export function anchorIdOf(target: StudioTarget): string {
  switch (target.kind) {
    case 'section':
      return sectionAnchorId(target.section);
    case 'field':
      return fieldAnchorId(target.fieldId);
    case 'rule':
      return ruleAnchorId(target.ruleId);
  }
}

/**
 * The target a compiler or store path names.
 *
 * Two spellings reach this function: the compiler's JSON path (`$.rules[0].expr`) and the
 * builder's command path (`#.field.label`). A path that names no field or rule this draft holds
 * still resolves to the section an author would repair in — the panel that owns the member — so
 * "jump" never becomes a dead control. `undefined` is reserved for a path that is not a document
 * location at all.
 */
export function resolvePathTarget(
  document: AuthoringDocument,
  path: string,
): StudioTarget | undefined {
  const fieldIndex = /^\$\.fields\[(\d+)\]/u.exec(path);
  if (fieldIndex !== null) {
    const index = Number.parseInt(fieldIndex[1] ?? '', 10);
    const field = Number.isSafeInteger(index) ? document.fields[index] : undefined;
    return field === undefined
      ? { kind: 'section', section: 'fields' }
      : { kind: 'field', fieldId: field.fieldId };
  }
  if (path.startsWith('#.field') || path.startsWith('$.field')) {
    return { kind: 'section', section: 'fields' };
  }
  const ruleIndex = /^\$\.rules\[(\d+)\]/u.exec(path);
  if (ruleIndex !== null) {
    const index = Number.parseInt(ruleIndex[1] ?? '', 10);
    const rule = Number.isSafeInteger(index) ? (document.rules ?? [])[index] : undefined;
    return rule === undefined
      ? { kind: 'section', section: 'rules' }
      : { kind: 'rule', ruleId: rule.ruleId };
  }
  if (path.startsWith('#.rule') || path.startsWith('$.rule')) {
    return { kind: 'section', section: 'rules' };
  }
  if (path.startsWith('$.messages') || path.startsWith('#.messages')) {
    return { kind: 'section', section: 'translations' };
  }
  if (path.startsWith('$.schemaVersion') || path.startsWith('#.schemaVersion')) {
    return { kind: 'section', section: 'publish' };
  }
  if (path.startsWith('$.layout') || path.startsWith('#.layout')) {
    return { kind: 'section', section: 'fields' };
  }
  if (
    path.startsWith('$.datasets') ||
    path.startsWith('#.datasets') ||
    path.startsWith('$.context') ||
    path.startsWith('#.context') ||
    path.startsWith('$.onHide') ||
    path.startsWith('$.primary') ||
    path.startsWith('#.primary')
  ) {
    // The workspace has no separate structure panel: these members are edited in the source
    // document, which is a rendered section, so the jump lands somewhere an author can repair.
    return { kind: 'section', section: 'source' };
  }
  if (path === '$' || path === '#' || path === '') {
    return { kind: 'section', section: 'fields' };
  }
  return undefined;
}

/** A jump control for a diagnostic path or a structural target. */
export function StudioJumpButton(
  props:
    | { readonly path: string; readonly name: string }
    | { readonly target: StudioTarget; readonly name: string },
): ReactElement | null {
  const navigation = useStudioNavigation();
  const copy = useStudioCopy();
  if (navigation === undefined) return null;
  const target = 'target' in props ? props.target : navigation.resolvePath(props.path);
  if (target === undefined) {
    return (
      <span className="ax-jump-missing" data-jump-missing="">
        {copy.workspace.noTarget}
      </span>
    );
  }
  return (
    <button type="button" className="ax-jump" onClick={() => navigation.jump(target)}>
      {props.name}
    </button>
  );
}
