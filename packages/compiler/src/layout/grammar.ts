import type { LayoutTone } from '@azx-pbc/axiom-runtime';

/**
 * The one authority for the closed layout grammar: the ten node kinds, the members each kind
 * admits, and which kinds a node may contain.
 *
 * The metaschema closes the same shape for a wire document and a generated drift test compares
 * the two member lists, so a kind or member added to only one place fails a gate. The compiler
 * reads this table to narrow a validated document; no second list of layout members exists.
 */

/** Every node kind the grammar admits, `MODEL-3.1.1`. */
export const LAYOUT_KINDS = [
  'section',
  'group',
  'wizard',
  'step',
  'field',
  'heading',
  'callout',
  'divider',
  'sop_block',
  'summary_card',
] as const;

/** One node kind of the closed layout grammar. */
export type LayoutKind = (typeof LAYOUT_KINDS)[number];

/** The emphasis vocabulary a callout states. */
export const LAYOUT_TONES: readonly LayoutTone[] = ['info', 'warning', 'danger', 'success'];

/** The kinds a top-level layout array may hold. A `step` lives only inside a `wizard`. */
const TOP_LEVEL_KINDS: readonly LayoutKind[] = [
  'section',
  'group',
  'wizard',
  'field',
  'heading',
  'callout',
  'divider',
  'sop_block',
  'summary_card',
];

/** The kinds one node may hold directly. A leaf holds none. */
const CHILD_KINDS: Readonly<Record<LayoutKind, readonly LayoutKind[]>> = {
  section: [
    'section',
    'group',
    'field',
    'heading',
    'callout',
    'divider',
    'sop_block',
    'summary_card',
  ],
  group: [
    'section',
    'group',
    'field',
    'heading',
    'callout',
    'divider',
    'sop_block',
    'summary_card',
  ],
  wizard: ['step'],
  step: ['section', 'group', 'field', 'heading', 'callout', 'divider', 'sop_block', 'summary_card'],
  field: [],
  heading: [],
  callout: [],
  divider: [],
  sop_block: [],
  summary_card: [],
};

/** Every member a layout node of any kind may state. A drift gate compares this with the metaschema. */
export const LAYOUT_MEMBERS: readonly string[] = [
  'kind',
  'sectionId',
  'titleKey',
  'descriptionKey',
  'textKey',
  'visibleWhen',
  'params',
  'readouts',
  'fields',
  'children',
  'columns',
  'collapsible',
  'defaultExpanded',
  'hideWhenEmpty',
  'stepId',
  'gateId',
  'fieldId',
  'colSpan',
  'tone',
];

/** The members one kind admits, `kind` included. */
const MEMBERS_BY_KIND: Readonly<Record<LayoutKind, readonly string[]>> = {
  section: [
    'kind',
    'sectionId',
    'titleKey',
    'descriptionKey',
    'columns',
    'collapsible',
    'defaultExpanded',
    'hideWhenEmpty',
    'visibleWhen',
    'children',
  ],
  group: [
    'kind',
    'titleKey',
    'descriptionKey',
    'columns',
    'collapsible',
    'defaultExpanded',
    'hideWhenEmpty',
    'children',
  ],
  wizard: ['kind', 'children'],
  step: [
    'kind',
    'stepId',
    'titleKey',
    'descriptionKey',
    'sectionId',
    'gateId',
    'hideWhenEmpty',
    'columns',
    'visibleWhen',
    'children',
  ],
  field: ['kind', 'fieldId', 'colSpan'],
  heading: ['kind', 'titleKey', 'textKey'],
  callout: ['kind', 'visibleWhen', 'titleKey', 'textKey', 'tone', 'params'],
  divider: ['kind'],
  sop_block: ['kind', 'sectionId', 'titleKey', 'textKey', 'params', 'visibleWhen'],
  summary_card: [
    'kind',
    'sectionId',
    'titleKey',
    'textKey',
    'params',
    'readouts',
    'fields',
    'visibleWhen',
  ],
};

/** Whether a document's spelling names a kind of the closed grammar. */
export function isLayoutKind(value: string): value is LayoutKind {
  return (LAYOUT_KINDS as readonly string[]).includes(value);
}

/** Whether a document's spelling names a callout tone the contract admits. */
export function isLayoutTone(value: string): value is LayoutTone {
  return (LAYOUT_TONES as readonly string[]).includes(value);
}

/** Whether a node of this kind holds children at all. */
export function admitsChildren(kind: LayoutKind): boolean {
  return CHILD_KINDS[kind].length > 0;
}

/**
 * Whether `child` may appear directly inside `parent`. `undefined` is the document's layout
 * root, which admits every kind but a step.
 */
export function admitsChild(parent: LayoutKind | undefined, child: LayoutKind): boolean {
  return parent === undefined
    ? TOP_LEVEL_KINDS.includes(child)
    : CHILD_KINDS[parent].includes(child);
}

/**
 * The members of a node of `kind` that the kind does not admit, so the caller can refuse a
 * member the metaschema closed globally but this kind has no meaning for.
 */
export function foreignMembers(kind: LayoutKind, members: readonly string[]): readonly string[] {
  const admitted = MEMBERS_BY_KIND[kind];
  return members.filter((member) => !admitted.includes(member));
}
