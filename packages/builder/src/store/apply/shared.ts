/**
 * The primitives every command rewrite shares: the result a dispatch returns, the normalizers that
 * strip a command's explicit `undefined`, and the tree walks that rebuild one branch of a document
 * while every other subtree is shared with the tree before it.
 *
 * Nothing here knows which command it is serving, so the command-group modules beside this file
 * and the dispatcher above them all import it without forming a cycle.
 */

import { assertNever, isRecord } from '@azx-pbc/axiom-runtime';
import type { ContextRoot, FieldRef, OptionSource } from '@azx-pbc/axiom-runtime';
import type {
  AuthoringDocument,
  AuthoringField,
  AuthoringItem,
  AuthoringLayoutNode,
  AuthoringRowKey,
  AuthoringSuggestedRef,
  AuthoringSuggestionOperation,
  AuthoringTestCase,
} from '../../schema/document.js';
import type {
  ContextRootSpec,
  FieldRefSpec,
  ItemDeclarationSpec,
  LayoutPath,
  OptionSourceSpec,
  RowKeySpec,
  SuggestedRefSpec,
  SuggestionOperationSpec,
  TestCaseSpec,
} from '../commands.js';
import type { AuthoringRefusal } from '../refusals.js';
import { authoringRefusal, boundedRefusalLabel } from '../refusals.js';

/** One field whose `colSpan` was narrowed to fit its group's new column count. */
export interface ClampedField {
  readonly fieldId: string;
  /** The span the field stated before the clamp. */
  readonly from: number;
  /** The span it states now. */
  readonly to: number;
}

/** The document a command produced, and every span the store had to narrow. */
interface AppliedCommand {
  readonly document: AuthoringDocument;
  readonly clamped: readonly ClampedField[];
}

export type ApplyResult =
  | { readonly ok: true; readonly applied: AppliedCommand }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

export function refuse(code: AuthoringRefusal['code'], path: string, detail: string): ApplyResult {
  return { ok: false, refusal: authoringRefusal(code, path, detail) };
}

export function applied(
  document: AuthoringDocument,
  clamped: readonly ClampedField[] = [],
): ApplyResult {
  return { ok: true, applied: { document, clamped } };
}

/**
 * The member an edit set, cleared, or left exactly as it was.
 *
 * `undefined` is "no opinion" and `null` is "remove it", so the two are the same value here and
 * the caller decides which by whether it spreads the result. An edit that states a member therefore
 * cannot be confused with one that states `null`.
 */
export function editedMember<T>(current: T | undefined, edit: T | null | undefined): T | undefined {
  return edit === undefined ? current : (edit ?? undefined);
}

/** Strips explicit `undefined` from a command option source before it enters the document. */
export function toOptionSource(spec: OptionSourceSpec): OptionSource {
  if (spec.kind === 'field') return { kind: 'field', fieldId: spec.fieldId };
  return {
    kind: 'host',
    sourceId: spec.sourceId,
    ...(spec.dependsOn === undefined ? {} : { dependsOn: spec.dependsOn }),
  };
}

/** Strips explicit `undefined` from a command row key before it enters the document. */
export function toAuthoringRowKey(spec: RowKeySpec): AuthoringRowKey {
  return spec.fieldId === undefined
    ? { mode: spec.mode }
    : { mode: spec.mode, fieldId: spec.fieldId };
}

/** Strips explicit `undefined` from a command item declaration before it enters the document. */
function toAuthoringItem(spec: ItemDeclarationSpec): AuthoringItem {
  return {
    primitive: spec.primitive,
    ...(spec.currency === undefined ? {} : { currency: spec.currency }),
    ...(spec.scale === undefined ? {} : { scale: spec.scale }),
    ...(spec.units === undefined ? {} : { units: spec.units }),
    ...(spec.unit === undefined ? {} : { unit: spec.unit }),
  };
}

/** Strips explicit `undefined` from a command context root before it enters the document. */
export function toContextRoot(spec: ContextRootSpec): ContextRoot {
  return {
    path: spec.path,
    primitive: spec.primitive,
    ...(spec.nullability === undefined ? {} : { nullability: spec.nullability }),
    ...(spec.items === undefined ? {} : { items: toAuthoringItem(spec.items) }),
    ...(spec.currency === undefined ? {} : { currency: spec.currency }),
    ...(spec.scale === undefined ? {} : { scale: spec.scale }),
    ...(spec.units === undefined ? {} : { units: spec.units }),
    ...(spec.unit === undefined ? {} : { unit: spec.unit }),
  };
}

function toAuthoringSuggestedRef(ref: SuggestedRefSpec): AuthoringSuggestedRef {
  return ref.rowKey === undefined
    ? { fieldId: ref.fieldId }
    : { fieldId: ref.fieldId, rowKey: ref.rowKey };
}

/** Strips explicit `undefined` from a command suggestion operation before it enters the document. */
export function toAuthoringSuggestionOperation(
  spec: SuggestionOperationSpec,
): AuthoringSuggestionOperation {
  switch (spec.kind) {
    case 'value':
      return { kind: 'value', ref: toAuthoringSuggestedRef(spec.ref), value: spec.value };
    case 'null':
      return { kind: 'null', ref: toAuthoringSuggestedRef(spec.ref) };
    case 'remove':
      return { kind: 'remove', ref: toAuthoringSuggestedRef(spec.ref) };
    case 'append':
      return { kind: 'append', fieldId: spec.fieldId, row: spec.row };
    case 'removeRow':
      return { kind: 'removeRow', fieldId: spec.fieldId, rowKey: spec.rowKey };
    default:
      return assertNever(spec);
  }
}

function toFieldRef(ref: FieldRefSpec): FieldRef {
  return ref.rowKey === undefined
    ? { fieldId: ref.fieldId }
    : { fieldId: ref.fieldId, rowKey: ref.rowKey };
}

/** Strips explicit `undefined` from a command test case before it enters the document. */
export function toAuthoringTestCase(spec: TestCaseSpec): AuthoringTestCase {
  const accessOverlay =
    spec.accessOverlay === undefined
      ? undefined
      : {
          accessVersion: spec.accessOverlay.accessVersion,
          ...(spec.accessOverlay.defaultAccess === undefined
            ? {}
            : { defaultAccess: spec.accessOverlay.defaultAccess }),
          ...(spec.accessOverlay.allowMaskedRead === undefined
            ? {}
            : { allowMaskedRead: spec.accessOverlay.allowMaskedRead }),
          rules: spec.accessOverlay.rules,
        };
  return {
    caseId: spec.caseId,
    expected: spec.expected,
    values: spec.values,
    ...(spec.context === undefined ? {} : { context: spec.context }),
    ...(spec.redacted === undefined ? {} : { redacted: spec.redacted.map(toFieldRef) }),
    ...(spec.sessionWrites === undefined
      ? {}
      : { sessionWrites: spec.sessionWrites.map(toFieldRef) }),
    ...(accessOverlay === undefined ? {} : { accessOverlay }),
    ...(spec.recordDate === undefined ? {} : { recordDate: spec.recordDate }),
    ...(spec.capabilities === undefined ? {} : { capabilities: spec.capabilities }),
    ...(spec.tier === undefined ? {} : { tier: spec.tier }),
  };
}

export function toAuthoringTestCases(specs: readonly TestCaseSpec[]): readonly AuthoringTestCase[] {
  return specs.map(toAuthoringTestCase);
}

/** One message the rewrite mints, as a key and the text written in `defaultLocale`. */
export type MintedMessage = readonly [key: string, text: string];

/** The layout node at `path`, narrowed to its members. */
export function nodeAt(
  layout: readonly AuthoringLayoutNode[],
  path: LayoutPath,
): AuthoringLayoutNode | undefined {
  let nodes = layout;
  let found: AuthoringLayoutNode | undefined;
  for (const step of path) {
    const node = nodes[step];
    if (node === undefined) return undefined;
    found = node;
    const children = node['children'];
    nodes = Array.isArray(children) ? children.filter(isRecord) : [];
  }
  return found;
}

/** The child nodes a layout node holds, as the read-only list the rewrite rebuilds. */
export function childrenOf(node: AuthoringLayoutNode): readonly AuthoringLayoutNode[] {
  const children = node['children'];
  return Array.isArray(children) ? children.filter(isRecord) : [];
}

/**
 * Whether a node holds a tree at all.
 *
 * A leaf kind (`field`, `heading`, `callout`, `divider`, `sop_block`, `summary_card`) admits no
 * `children` member, and the closed metaschema requires the member on every kind that does hold
 * one — so the node's own shape answers the question for every document the store can hold. A
 * rewrite that wrote `children` onto a leaf would be a document the closed walk refuses.
 */
export function holdsChildren(node: AuthoringLayoutNode): boolean {
  return Array.isArray(node['children']);
}

/**
 * The kind a layout refusal quotes.
 *
 * `kind` is a member of an authoring document, so it is untrusted text: a name is bounded as
 * authored, and a value that is not a name is stated as what it holds. A refusal is built and
 * returned rather than thrown, so this names a non-scalar instead of serialising it.
 */
export function layoutKindLabel(kind: unknown): string {
  if (typeof kind === 'string') return boundedRefusalLabel(kind);
  if (typeof kind === 'number' || typeof kind === 'boolean' || kind === null) return String(kind);
  return `value of type ${typeof kind}`;
}

/**
 * A new layout tree with the node at `path` replaced by `update(node)`.
 *
 * The one walk both layout rewrites share: an index addresses a child of the record children a
 * node holds (`childrenOf`), and a path that names no node answers `undefined` rather than a
 * silently unchanged tree, so a caller can refuse with the path that missed. Every level above
 * the target is rebuilt and every other subtree is shared with the tree before it.
 */
export function replaceLayoutNode(
  nodes: readonly AuthoringLayoutNode[],
  path: readonly number[],
  update: (node: AuthoringLayoutNode) => AuthoringLayoutNode,
): readonly AuthoringLayoutNode[] | undefined {
  const [step, ...rest] = path;
  if (step === undefined) return undefined;
  const node = nodes[step];
  if (node === undefined) return undefined;
  const next = [...nodes];
  if (rest.length === 0) {
    next[step] = update(node);
    return next;
  }
  const rebuilt = replaceLayoutNode(childrenOf(node), rest, update);
  if (rebuilt === undefined) return undefined;
  next[step] = { ...node, children: rebuilt };
  return next;
}

/** The layout a placement rebuilt, or the refusal the parent path earned. */
export type LayoutPlacement =
  | { readonly ok: true; readonly layout: readonly AuthoringLayoutNode[] }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

/**
 * A new layout tree with `child` appended under `parent`, or at the top level when absent.
 *
 * A placement refuses rather than rewriting a node that cannot hold it: a leaf kind (`field`,
 * `heading`, `callout`, `divider`, `sop_block`, `summary_card`) admits no `children` member, so
 * writing one onto it would produce a document the closed layout grammar refuses at the top of a
 * later stage. One answer here is what gives every placing command the same refusal for the same
 * mistake.
 */
export function appendLayoutChild(
  layout: readonly AuthoringLayoutNode[],
  parent: LayoutPath | undefined,
  child: AuthoringLayoutNode,
): LayoutPlacement {
  const parentPath = parent === undefined || parent.length === 0 ? undefined : parent;
  if (parentPath === undefined) return { ok: true, layout: [...layout, child] };
  const unknownParent = (): LayoutPlacement => ({
    ok: false,
    refusal: authoringRefusal(
      'UNKNOWN_LAYOUT',
      '$.layout',
      `the parent path ${JSON.stringify(parentPath)} names no layout node`,
    ),
  });
  const target = nodeAt(layout, parentPath);
  if (target === undefined) return unknownParent();
  if (!holdsChildren(target)) {
    return {
      ok: false,
      refusal: authoringRefusal(
        'INVALID_LAYOUT',
        '$.layout',
        `the node at ${JSON.stringify(parentPath)} is a \`${layoutKindLabel(target['kind'])}\`, which holds no children; add a section, group or step and place this node inside it`,
      ),
    };
  }
  const placed = replaceLayoutNode(layout, parentPath, (node) => ({
    ...node,
    children: [...childrenOf(node), child],
  }));
  // Both walks read the same children, so a parent this one found is one that walk rebuilds. The
  // arm stays because the alternative — returning the old tree — would report a lost placement as
  // a success.
  return placed === undefined ? unknownParent() : { ok: true, layout: placed };
}

/** The layout leaf one field addition places. */
export function fieldLeaf(fieldId: string, colSpan: number | undefined): AuthoringLayoutNode {
  return { kind: 'field', fieldId, ...(colSpan === undefined ? {} : { colSpan }) };
}

/** A new fields list with one declaration replaced by id, rebuilding only the branch above it. */
function updateField(
  fields: readonly AuthoringField[],
  fieldId: string,
  update: (field: AuthoringField) => AuthoringField,
): readonly AuthoringField[] | undefined {
  let changed = false;
  const next = fields.map((field) => {
    if (field.fieldId === fieldId) {
      changed = true;
      return update(field);
    }
    if (field.fields === undefined) return field;
    const members = updateField(field.fields, fieldId, update);
    if (members === undefined) return field;
    changed = true;
    return { ...field, fields: members };
  });
  return changed ? next : undefined;
}

export function withUpdatedField(
  document: AuthoringDocument,
  fieldId: string,
  update: (field: AuthoringField) => AuthoringField,
): readonly AuthoringField[] | undefined {
  return updateField(document.fields, fieldId, update);
}

/** The declaration at a document path, for a refusal that names where the addition would land. */
export function additionPath(document: AuthoringDocument): string {
  return `$.fields[${String(document.fields.length)}]`;
}

/** A new layout tree with `child` inserted under `parent` at `index` (append when absent). */
export function insertLayoutChild(
  layout: readonly AuthoringLayoutNode[],
  parent: LayoutPath | undefined,
  index: number | undefined,
  child: AuthoringLayoutNode,
): LayoutPlacement {
  const parentPath = parent === undefined || parent.length === 0 ? undefined : parent;
  if (parentPath === undefined) {
    const at = index === undefined ? layout.length : Math.min(Math.max(index, 0), layout.length);
    return { ok: true, layout: [...layout.slice(0, at), child, ...layout.slice(at)] };
  }
  const target = nodeAt(layout, parentPath);
  if (target === undefined) {
    return {
      ok: false,
      refusal: authoringRefusal(
        'UNKNOWN_LAYOUT',
        '$.layout',
        `the parent path ${JSON.stringify(parentPath)} names no layout node`,
      ),
    };
  }
  if (!holdsChildren(target)) {
    return {
      ok: false,
      refusal: authoringRefusal(
        'INVALID_LAYOUT',
        '$.layout',
        `the node at ${JSON.stringify(parentPath)} is a \`${layoutKindLabel(target['kind'])}\`, which holds no children; add a section, group or step and place this node inside it`,
      ),
    };
  }
  const placed = replaceLayoutNode(layout, parentPath, (node) => {
    const children = childrenOf(node);
    const at =
      index === undefined ? children.length : Math.min(Math.max(index, 0), children.length);
    return { ...node, children: [...children.slice(0, at), child, ...children.slice(at)] };
  });
  return placed === undefined
    ? {
        ok: false,
        refusal: authoringRefusal(
          'UNKNOWN_LAYOUT',
          '$.layout',
          `the parent path ${JSON.stringify(parentPath)} names no layout node`,
        ),
      }
    : { ok: true, layout: placed };
}
