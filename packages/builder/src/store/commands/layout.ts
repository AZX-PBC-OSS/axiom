import type { AuthoringLayoutNode } from '../../schema/document.js';
import type { MoveLayoutNodeCommand, PlaceFieldCommand } from './shapes.js';
import type { ParseDraft } from './readers.js';
import {
  fail,
  hasDefinedOwn,
  onlyMembers,
  readIdentifier,
  readNodePath,
  readOptionalInteger,
  readPath,
  readRecord,
} from './readers.js';

/**
 * One layout node's new members, as an edit states them.
 *
 * The three members no edit may state are refused here, by the command shape: an author who wants
 * one of those changes has a command that does the whole job (place or remove a child, set a
 * group's columns), and accepting it here would be a second door with weaker guarantees.
 */
export function readLayoutNodeEdit(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): AuthoringLayoutNode | undefined {
  const node = readRecord(draftIn, value, path, 'a layout node');
  if (node === undefined) return undefined;
  if (hasDefinedOwn(node, 'children')) {
    return fail(
      draftIn,
      `${path}.children`,
      'the tree below a node is not editable here; add a child with `addLayoutNode` and remove one with `removeLayoutNode`',
    );
  }
  if (hasDefinedOwn(node, 'columns')) {
    return fail(
      draftIn,
      `${path}.columns`,
      'a group’s column count is `setGroupColumns`, which narrows every child that no longer fits and reports what it narrowed',
    );
  }
  const kind = hasDefinedOwn(node, 'kind') ? node['kind'] : undefined;
  if (kind !== undefined && typeof kind !== 'string') {
    return fail(draftIn, `${path}.kind`, '`kind` is the node’s name, as text');
  }
  const entries = Object.entries(node).filter(([, memberValue]) => memberValue !== undefined);
  if (entries.every(([member]) => member === 'kind')) {
    return fail(
      draftIn,
      path,
      'a layout edit states at least one member to change; `kind` is the node’s identity and is checked, not edited',
    );
  }
  // Define own properties rather than assigning them, so a `__proto__` member stays own data and
  // reaches the closed validator while explicit `undefined` members are stripped cleanly.
  return Object.fromEntries(entries);
}

/** A declared field's placement, as `placeField` states it. */
export function readPlaceField(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): PlaceFieldCommand | undefined {
  const spec = readRecord(draftIn, value, path, 'a field placement');
  if (spec === undefined) return undefined;
  onlyMembers(draftIn, spec, ['kind', 'fieldId', 'parent', 'colSpan'], path);
  const fieldId = readIdentifier(draftIn, spec, 'fieldId', path);
  const parent = readPath(draftIn, spec, 'parent', path);
  const colSpan = readOptionalInteger(draftIn, spec, 'colSpan', path);
  if (colSpan !== undefined && (colSpan < 1 || colSpan > 4)) {
    fail(draftIn, `${path}.colSpan`, `\`colSpan\` is 1 to 4 columns; received ${String(colSpan)}`);
  }
  if (fieldId === undefined) return undefined;
  return {
    kind: 'placeField',
    fieldId,
    ...(parent === undefined ? {} : { parent }),
    ...(colSpan === undefined ? {} : { colSpan }),
  };
}

/** A node move, as `moveLayoutNode` states it. */
export function readMoveLayoutNode(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): MoveLayoutNodeCommand | undefined {
  const spec = readRecord(draftIn, value, path, 'a layout move');
  if (spec === undefined) return undefined;
  onlyMembers(draftIn, spec, ['kind', 'target', 'parent', 'index'], path);
  const target = readNodePath(draftIn, spec, 'target', path);
  const parent = readPath(draftIn, spec, 'parent', path);
  const index = readOptionalInteger(draftIn, spec, 'index', path);
  if (index !== undefined && index < 0) {
    fail(
      draftIn,
      `${path}.index`,
      `\`index\` is a non-negative child index; received ${String(index)}`,
    );
  }
  if (target === undefined) return undefined;
  return {
    kind: 'moveLayoutNode',
    target,
    ...(parent === undefined ? {} : { parent }),
    ...(index === undefined ? {} : { index }),
  };
}
