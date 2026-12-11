/**
 * The layout rewrite commands: adding, editing, moving and removing a node, a group's column count
 * and the spans it narrows, a field's placement, and the message keys a removed subtree owned.
 */

import { isRecord } from '@azx-pbc/axiom-runtime';
import type { AuthoringDocument, AuthoringLayoutNode } from '../../schema/document.js';
import { authoredField } from '../../schema/document.js';
import type { LayoutPath, MoveLayoutNodeCommand, PlaceFieldCommand } from '../commands.js';
import { withoutUnnamedMessages } from './message-keys.js';
import type { ApplyResult, ClampedField } from './shared.js';
import {
  appendLayoutChild,
  applied,
  childrenOf,
  fieldLeaf,
  holdsChildren,
  insertLayoutChild,
  layoutKindLabel,
  nodeAt,
  refuse,
  replaceLayoutNode,
} from './shared.js';

/**
 * Every message key one layout node subtree names: its title, description and text, and each
 * summary readout's label.
 *
 * These are exactly the slots `namedMessageKeys` counts through the compiler's `readLayout`, so a
 * key this walk reports is one the removed subtree owned and no other member may keep alive.
 */
function layoutNodeOwnedMessageKeys(node: AuthoringLayoutNode): readonly string[] {
  const keys: string[] = [];
  const visit = (current: AuthoringLayoutNode): void => {
    for (const member of ['titleKey', 'descriptionKey', 'textKey']) {
      const key = current[member];
      if (typeof key === 'string') keys.push(key);
    }
    const readouts = current['readouts'];
    if (Array.isArray(readouts)) {
      for (const readout of readouts) {
        if (!isRecord(readout)) continue;
        const labelKey = readout['labelKey'];
        if (typeof labelKey === 'string') keys.push(labelKey);
      }
    }
    for (const child of childrenOf(current)) visit(child);
  };
  visit(node);
  return keys;
}

export function addLayoutNodeTo(
  document: AuthoringDocument,
  node: AuthoringLayoutNode,
  parent: LayoutPath | undefined,
): ApplyResult {
  const placement = appendLayoutChild(document.layout, parent, node);
  if (!placement.ok) return placement;
  return applied({ ...document, layout: placement.layout });
}

/**
 * Merges one node's new members over the node at a path.
 *
 * A node states its own members and holds its children separately, so the merge writes members
 * and keeps the tree below it: a caller iterating "what did the author change" cannot lose a
 * wizard's steps by forgetting a member the command never meant to carry. `kind` is the node's
 * identity and is checked rather than replaced, and a member the edit states as `null` is removed
 * rather than written (see `mergedLayoutNode`).
 */
export function editLayoutNodeIn(
  document: AuthoringDocument,
  path: LayoutPath,
  node: AuthoringLayoutNode,
): ApplyResult {
  const target = nodeAt(document.layout, path);
  if (target === undefined) {
    return refuse(
      'UNKNOWN_LAYOUT',
      '$.layout',
      `the path ${JSON.stringify(path)} names no layout node`,
    );
  }
  const statedKind = node['kind'];
  if (statedKind !== undefined && statedKind !== target['kind']) {
    return refuse(
      'INVALID_LAYOUT',
      '$.layout',
      `the node at ${JSON.stringify(path)} is a \`${layoutKindLabel(target['kind'])}\` and the edit states \`${layoutKindLabel(statedKind)}\`; a node keeps its kind, and a node of another kind is added and the old one removed`,
    );
  }
  const layout = replaceLayoutNode(document.layout, path, (existing) =>
    mergedLayoutNode(existing, node),
  );
  if (layout === undefined) {
    return refuse(
      'UNKNOWN_LAYOUT',
      '$.layout',
      `the path ${JSON.stringify(path)} names no layout node`,
    );
  }
  return applied({ ...document, layout });
}

/**
 * One node's members after an edit: stated members replaced, `null` members removed, and the tree
 * below kept.
 *
 * An absent member means "no opinion" and a `null` means "remove it", the same three-state
 * reading `editField` gives its members, so an author can clear a conditional or a label they set
 * earlier instead of removing the node and everything under it. The tree below the node is carried
 * only where one stands: `holdsChildren` is what keeps an edit of a leaf from writing the member a
 * leaf kind does not admit.
 */
function mergedLayoutNode(
  existing: AuthoringLayoutNode,
  edit: AuthoringLayoutNode,
): AuthoringLayoutNode {
  const members: [string, unknown][] = [];
  for (const [member, value] of Object.entries(existing)) {
    if (Object.hasOwn(edit, member) && edit[member] === null) continue;
    members.push([member, value]);
  }
  for (const [member, value] of Object.entries(edit)) {
    if (value === null || value === undefined) continue;
    members.push([member, value]);
  }
  // Define own properties rather than assigning them, so a `__proto__` member reaches the closed
  // validator as data instead of changing the merged node's prototype and vanishing from its keys.
  const merged = Object.fromEntries(members);
  return holdsChildren(existing) ? { ...merged, children: childrenOf(existing) } : merged;
}

/** The layout with the node at `path` removed, everything it contained, and the text it owned. */
export function removeLayoutNodeIn(document: AuthoringDocument, path: LayoutPath): ApplyResult {
  const [step, ...rest] = path;
  if (step === undefined) {
    return refuse(
      'INVALID_LAYOUT',
      '$.layout',
      'a removal names a node inside `layout`; remove nodes inside `layout`, not the `layout` list itself',
    );
  }
  const target = nodeAt(document.layout, path);
  const removed = withoutNode(document.layout, step, rest);
  if (removed === undefined || target === undefined) {
    return refuse(
      'UNKNOWN_LAYOUT',
      '$.layout',
      `the path ${JSON.stringify(path)} names no layout node`,
    );
  }
  const nextDocument: AuthoringDocument = { ...document, layout: removed };
  // A node's title, text and readout labels render only through that node. Removing it leaves
  // those keys unreachable, so the text goes in the same undo step; a key another member names
  // stays, as it does for a removed field or rule.
  return applied({
    ...nextDocument,
    messages: withoutUnnamedMessages(nextDocument, layoutNodeOwnedMessageKeys(target)),
  });
}

/**
 * `nodes` with the child at `index` removed, or the child at `rest` inside it when `rest` is not
 * empty. `undefined` when the path names no node, so a caller refuses with the path that missed.
 */
function withoutNode(
  nodes: readonly AuthoringLayoutNode[],
  index: number,
  rest: readonly number[],
): readonly AuthoringLayoutNode[] | undefined {
  const node = nodes[index];
  if (node === undefined) return undefined;
  if (rest.length === 0) return [...nodes.slice(0, index), ...nodes.slice(index + 1)];
  const [step, ...deeper] = rest;
  if (step === undefined) return undefined;
  const children = withoutNode(childrenOf(node), step, deeper);
  if (children === undefined) return undefined;
  const next = [...nodes];
  next[index] = { ...node, children };
  return next;
}

/**
 * Sets a group's column count and narrows every field child that no longer fits.
 *
 * The group's `columns` governs its own direct children, so those are the declarations a narrower
 * group makes illegal; each narrowed span is reported rather than silently rewritten, because an
 * author who laid a field out across four columns needs to know it is now two.
 */
export function setGroupColumnsIn(
  document: AuthoringDocument,
  path: LayoutPath,
  columns: number,
): ApplyResult {
  const node = nodeAt(document.layout, path);
  if (node === undefined) {
    return refuse(
      'UNKNOWN_LAYOUT',
      '$.layout',
      `the path ${JSON.stringify(path)} names no layout node`,
    );
  }
  if (node['kind'] !== 'group') {
    return refuse(
      'INVALID_LAYOUT',
      `$.layout`,
      `the node at ${JSON.stringify(path)} is a \`${layoutKindLabel(node['kind'])}\`; only a group lays out columns`,
    );
  }
  const clamped: ClampedField[] = [];
  const children = childrenOf(node).map((child) => {
    const span = child['colSpan'];
    const fieldId = child['fieldId'];
    if (typeof span !== 'number' || span <= columns || typeof fieldId !== 'string') return child;
    clamped.push({ fieldId, from: span, to: columns });
    return { ...child, colSpan: columns };
  });
  const layout = replaceLayoutNode(document.layout, path, (target) => ({
    ...target,
    columns,
    children,
  }));
  if (layout === undefined) {
    return refuse(
      'UNKNOWN_LAYOUT',
      '$.layout',
      `the path ${JSON.stringify(path)} names no layout node`,
    );
  }
  return applied({ ...document, layout }, clamped);
}

/** Whether any layout leaf places `fieldId`. */
function layoutPlacesField(nodes: readonly AuthoringLayoutNode[], fieldId: string): boolean {
  for (const node of nodes) {
    if (node['kind'] === 'field' && node['fieldId'] === fieldId) return true;
    if (layoutPlacesField(childrenOf(node), fieldId)) return true;
  }
  return false;
}

export function placeFieldIn(document: AuthoringDocument, command: PlaceFieldCommand): ApplyResult {
  const declaration = authoredField(document, command.fieldId);
  if (declaration === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${command.fieldId}\` is not declared`);
  }
  if (declaration.trail.length !== 1) {
    return refuse(
      'MALFORMED_COMMAND',
      '$.layout',
      `field \`${command.fieldId}\` is a member of a container, not a top-level declaration; its container's layout leaf places it`,
    );
  }
  if (layoutPlacesField(document.layout, command.fieldId)) {
    return refuse(
      'DUPLICATE_ID',
      '$.layout',
      `field \`${command.fieldId}\` already has a placement; move its leaf with \`moveLayoutNode\` rather than placing it twice`,
    );
  }
  const placement = appendLayoutChild(
    document.layout,
    command.parent,
    fieldLeaf(command.fieldId, command.colSpan),
  );
  if (!placement.ok) return placement;
  return applied({ ...document, layout: placement.layout });
}

/** Whether `prefix` names `path` or an ancestor of it. */
function isPathPrefix(prefix: LayoutPath, path: LayoutPath): boolean {
  return prefix.length <= path.length && prefix.every((step, index) => path[index] === step);
}

/**
 * A destination path after the node at `removed` has left the tree.
 *
 * Only the removed node's own parent loses a child index, so only a destination that names a
 * later sibling *of that parent* moves down by one. A destination in another subtree — even one
 * whose top-level index is greater — is untouched: removing a child of `[0]` does not renumber
 * the top-level nodes beside it. A path that names the removed node or a descendant answers
 * `undefined`: a node cannot be moved inside itself.
 */
function adjustPathAfterRemoval(
  destination: LayoutPath,
  removed: LayoutPath,
): LayoutPath | undefined {
  if (isPathPrefix(removed, destination)) return undefined;
  const parent = removed.slice(0, -1);
  const removedIndex = removed[removed.length - 1];
  if (removedIndex === undefined || destination.length <= parent.length) return destination;
  const sharesParent = parent.every((step, index) => destination[index] === step);
  if (!sharesParent) return destination;
  const at = parent.length;
  const sibling = destination[at];
  if (sibling === undefined || removedIndex >= sibling) return destination;
  const adjusted = [...destination];
  adjusted[at] = sibling - 1;
  return adjusted;
}

export function moveLayoutNodeIn(
  document: AuthoringDocument,
  command: MoveLayoutNodeCommand,
): ApplyResult {
  const node = nodeAt(document.layout, command.target);
  if (node === undefined) {
    return refuse(
      'UNKNOWN_LAYOUT',
      '$.layout',
      `the path ${JSON.stringify(command.target)} names no layout node`,
    );
  }
  const [head, ...rest] = command.target;
  if (head === undefined) {
    return refuse('INVALID_LAYOUT', '$.layout', 'a move names a node inside `layout`');
  }
  if (command.parent !== undefined && isPathPrefix(command.target, command.parent)) {
    return refuse(
      'INVALID_LAYOUT',
      '$.layout',
      `the destination ${JSON.stringify(command.parent)} is inside the node being moved; a node cannot contain itself`,
    );
  }
  const removed = withoutNode(document.layout, head, rest);
  if (removed === undefined) {
    return refuse(
      'UNKNOWN_LAYOUT',
      '$.layout',
      `the path ${JSON.stringify(command.target)} names no layout node`,
    );
  }
  const parent =
    command.parent === undefined
      ? undefined
      : adjustPathAfterRemoval(command.parent, command.target);
  if (parent === undefined && command.parent !== undefined) {
    return refuse(
      'INVALID_LAYOUT',
      '$.layout',
      `the destination ${JSON.stringify(command.parent)} is inside the node being moved; a node cannot contain itself`,
    );
  }
  const index = command.index;
  const placement = insertLayoutChild(removed, parent, index, node);
  if (!placement.ok) return placement;
  return applied({ ...document, layout: placement.layout });
}
