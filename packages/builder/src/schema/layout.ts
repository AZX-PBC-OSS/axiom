import { LAYOUT_KINDS, readLayout } from '@azx-pbc/axiom-compiler';
import type { RawLayoutNode } from '@azx-pbc/axiom-compiler';
import type { AuthoringDocument } from './document.js';
import type { LayoutPath } from '../store/commands.js';

/**
 * The document's layout as an editor addresses it.
 *
 * An authoring UI needs the layout's structure — which kinds it declares, the child-index path
 * that names each node, the column count that bounds each placement, the wizard and its steps —
 * and it needs those facts as types rather than as members of `AuthoringLayoutNode`, which is wire
 * JSON. This module is that projection, and it is one walk of the compiler's own reader
 * (`readLayout`): the kinds, the members and the child structure are the grammar's answers, so a
 * node this index reports is a node the compile reads the same way.
 *
 * It is a projection, not a second parser. A spelling the grammar does not admit is reported as
 * `kind: 'unknown'` rather than dropped or thrown — the document is a draft, and an illegal node
 * still occupies the path the author has to repair. The expression slots (`visibleWhen`, `params`,
 * a readout's `value`) stay `unknown` for the reason the document type keeps them: an authored
 * draft states source text, while a value loaded from another process may already be the
 * compiler's parsed form, and this index does not narrow either.
 *
 * The studio used to hand-walk `AuthoringDocument['layout']` with casts for exactly these facts;
 * one exported walk is what removes that second implementation without removing the facts.
 */

/** One node kind of the closed layout grammar, as the compiler's own table states it. */
export type LayoutKind = (typeof LAYOUT_KINDS)[number];

/** One summary-card readout, as the node states it: a label key and an expression slot. */
export interface IndexedReadout {
  readonly labelKey: string | undefined;
  /** The authored source text, or a loaded draft's compiled form; this index narrows neither. */
  readonly value: unknown;
}

/**
 * One layout node, typed and addressed.
 *
 * `path` is the child-index chain every layout command takes (`addLayoutNode`'s `parent`,
 * `editLayoutNode` and `removeLayoutNode`'s `target`, `setGroupColumns`' `group`), so an editor
 * dispatches with the value it read here rather than rebuilding it. `columns` is the count this
 * node lays its own children out in — the grammar's default of 1 for a leaf or a container that
 * states none — and `parentColumns` is the count that bounds this node's `colSpan`, which the
 * compiler's column check uses and the top level of which is 1.
 */
export interface IndexedLayoutNode {
  /** The grammar kind, or `unknown` for a spelling no kind admits. */
  readonly kind: LayoutKind | 'unknown';
  /** The child-index path that names this node, `[]`-rooted at the layout list. */
  readonly path: LayoutPath;
  /** The path of the node that holds this one, or `undefined` at the top level. */
  readonly parent: LayoutPath | undefined;
  /** This node's position among its parent's children. */
  readonly index: number;
  /** The number of nodes above this one; a top-level node is 0 deep. */
  readonly depth: number;
  /** The columns this node lays its children out in; 1 for a leaf or an unstated container. */
  readonly columns: number;
  /** The columns of the node that holds this one, which bound its `colSpan`; 1 at the top level. */
  readonly parentColumns: number;
  /** The span this node states, or 1; a field leaf spans at most `parentColumns`. */
  readonly colSpan: number;
  readonly sectionId: string | undefined;
  readonly stepId: string | undefined;
  readonly gateId: string | undefined;
  /** The declaration a `field` leaf places. */
  readonly fieldId: string | undefined;
  readonly titleKey: string | undefined;
  readonly descriptionKey: string | undefined;
  readonly textKey: string | undefined;
  /** A callout's tone, exactly as the node spells it; the grammar's vocabulary is small. */
  readonly tone: string | undefined;
  readonly collapsible: boolean | undefined;
  readonly defaultExpanded: boolean | undefined;
  readonly hideWhenEmpty: boolean | undefined;
  /** An authored source expression, or a loaded draft's compiled form; this index narrows neither. */
  readonly visibleWhen: unknown;
  /** A node's message arguments, as expression slots; `undefined` when it states none. */
  readonly params: Readonly<Record<string, unknown>> | undefined;
  /** A `summary_card`'s read-only declarations, in the order the node states them. */
  readonly summaryFields: readonly string[];
  readonly readouts: readonly IndexedReadout[];
  readonly children: readonly IndexedLayoutNode[];
}

/** One `field` leaf as a placement: the path, the declaration it places and its column facts. */
export interface LayoutPlacement {
  readonly path: LayoutPath;
  readonly fieldId: string;
  readonly colSpan: number;
  readonly parentColumns: number;
  /** The node itself, so a caller reads its other members without a second walk. */
  readonly node: IndexedLayoutNode;
}

/**
 * Every layout node of one document, indexed by the questions an editor asks.
 *
 * `nodes` is the whole tree in depth-first declaration order, `root` its top level, and `groups`
 * and `placements` are the two subsets layout commands address. `wizard` is the one wizard the
 * grammar admits at the top level, or `undefined` when the draft declares none. Both lookups are
 * exact: a path names a node or answers `undefined`, and a field id answers the first placement
 * that names it (a legal document has exactly one).
 */
export interface LayoutIndex {
  readonly root: readonly IndexedLayoutNode[];
  readonly nodes: readonly IndexedLayoutNode[];
  readonly groups: readonly IndexedLayoutNode[];
  readonly placements: readonly LayoutPlacement[];
  readonly wizard: IndexedLayoutNode | undefined;
  /** The node at a child-index path, or `undefined` when the path names none. */
  nodeAt(path: LayoutPath): IndexedLayoutNode | undefined;
  /** The placement of one declared field, or `undefined` when the layout does not place it. */
  placementOf(fieldId: string): LayoutPlacement | undefined;
}

/** One level of the walk: its nodes as a tree, and the same nodes depth-first. */
interface IndexedLevel {
  readonly nodes: readonly IndexedLayoutNode[];
  readonly flat: readonly IndexedLayoutNode[];
}

/** The grammar kind a spelling names, or `unknown` for one it does not. */
function kindOf(spelled: string): LayoutKind | 'unknown' {
  return LAYOUT_KINDS.find((kind) => kind === spelled) ?? 'unknown';
}

/** Whether a kind lays its children out in `columns`; every other kind lays out one. */
function laysOutColumns(kind: LayoutKind | 'unknown'): boolean {
  return kind === 'section' || kind === 'group' || kind === 'step';
}

/** One level of raw nodes, projected to the tree and the depth-first list in one walk. */
function indexLevel(
  raw: readonly RawLayoutNode[],
  parent: LayoutPath | undefined,
  parentColumns: number,
  depth: number,
): IndexedLevel {
  const flat: IndexedLayoutNode[] = [];
  const nodes = raw.map((node, index) => {
    const path: LayoutPath = parent === undefined ? [index] : [...parent, index];
    const kind = kindOf(node.kind);
    const columns = laysOutColumns(kind) ? (node.columns ?? 1) : 1;
    const children = indexLevel(node.children, path, columns, depth + 1);
    const indexed: IndexedLayoutNode = {
      kind,
      path,
      parent,
      index,
      depth,
      columns,
      parentColumns,
      colSpan: node.colSpan ?? 1,
      sectionId: node.sectionId,
      stepId: node.stepId,
      gateId: node.gateId,
      fieldId: node.fieldId,
      titleKey: node.titleKey,
      descriptionKey: node.descriptionKey,
      textKey: node.textKey,
      tone: node.tone,
      collapsible: node.collapsible,
      defaultExpanded: node.defaultExpanded,
      hideWhenEmpty: node.hideWhenEmpty,
      visibleWhen: node.visibleWhen,
      params: node.params,
      summaryFields: node.fields,
      readouts: node.readouts.map((readout) => ({
        labelKey: readout.labelKey,
        value: readout.value,
      })),
      children: children.nodes,
    };
    flat.push(indexed);
    // A loop rather than a spread: a wide layout would pass one argument per descendant.
    for (const descendant of children.flat) flat.push(descendant);
    return indexed;
  });
  return { nodes, flat };
}

/** The key a path is looked up by; the separator cannot occur in a child index. */
function pathKey(path: LayoutPath): string {
  return path.join(',\u0000');
}

/**
 * Projects the document's layout, walking the compiler's own read once.
 *
 * The projection is a pure derivation of the document it is given: an unchanged document produces
 * an equal index, and a caller that needs it once per render can keep it beside the document
 * rather than reconstructing a walk of its own.
 */
export function layoutIndex(document: AuthoringDocument): LayoutIndex {
  const level = indexLevel(readLayout(document), undefined, 1, 0);
  const byPath = new Map<string, IndexedLayoutNode>();
  const groups: IndexedLayoutNode[] = [];
  const placements: LayoutPlacement[] = [];
  const byField = new Map<string, LayoutPlacement>();
  for (const node of level.flat) {
    byPath.set(pathKey(node.path), node);
    if (node.kind === 'group') groups.push(node);
    if (node.kind !== 'field' || node.fieldId === undefined) continue;
    const placement: LayoutPlacement = {
      path: node.path,
      fieldId: node.fieldId,
      colSpan: node.colSpan,
      parentColumns: node.parentColumns,
      node,
    };
    placements.push(placement);
    // A legal layout places a field once; a draft that places it twice answers the first, which
    // is the placement a reader reaches first.
    if (!byField.has(node.fieldId)) byField.set(node.fieldId, placement);
  }
  return {
    root: level.nodes,
    nodes: level.flat,
    groups,
    placements,
    wizard: level.nodes.find((node) => node.kind === 'wizard'),
    nodeAt: (path) => byPath.get(pathKey(path)),
    placementOf: (fieldId) => byField.get(fieldId),
  };
}
