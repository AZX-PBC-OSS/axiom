import {
  isIntrinsicPrimitive,
  intrinsicMembers,
  memberOf,
  toContextRootKey,
  valueDomainOf,
} from '@azx-pbc/axiom-runtime';
import type { CompiledField, PathNode } from '@azx-pbc/axiom-runtime';
import { withArticle } from '../../article.js';
import { ExpressionCompileError } from '../diagnostics.js';
import {
  closestByLeaf,
  closestNames,
  MAX_SUGGESTION_LENGTH,
  spreadsheetSuggestions,
} from '../suggest.js';
import type { LeafCandidate } from '../suggest.js';
import { boundedDiagnosticLabel } from '../values/code-points.js';
import type { CheckContext } from './context.js';
import type { StaticType } from './types.js';
import { primitiveType, staticTypeOf, staticTypeOfDomain, typeName } from './types.js';

/**
 * Rewrites a path ending in `.length` in place to `len(<targetPath>)` once the receiver's type
 * is known to be a string or list, so a record member genuinely named `length` is never shadowed.
 */
function lowerPathToLen(node: PathNode, targetPath: string): StaticType {
  Reflect.deleteProperty(node, 'path');
  Object.assign(node, {
    kind: 'call',
    op: 'len',
    args: [{ kind: 'path', path: targetPath }],
  });
  return primitiveType('integer');
}

/** The members a bare name could have meant, read through the record that holds them. */
function nestedRecordCandidates(
  fields: readonly CompiledField[],
  prefix = '',
): readonly LeafCandidate[] {
  const candidates: LeafCandidate[] = [];
  for (const field of fields) {
    const path = prefix === '' ? field.fieldId : `${prefix}.${field.fieldId}`;
    // A root field is offered by its own id; a nested member is only reachable through its
    // container, so the suggestion is the whole path even though the typo is in the leaf.
    if (prefix !== '') candidates.push({ leaf: field.fieldId, suggestion: path });
    // An array's row members are not read through the array path: the row is reached through
    // `$it` inside an item rule, which `itemRowCandidates` offers instead.
    if (field.primitive === 'record') {
      candidates.push(...nestedRecordCandidates(field.fields ?? [], path));
    }
  }
  return candidates;
}

/** The row members a bare name could have meant inside an item-scoped rule. */
function itemRowCandidates(ctx: CheckContext): readonly LeafCandidate[] {
  const row = ctx.bindings().get('$it');
  if (row?.kind !== 'record') return [];
  return row.fields.map((field) => ({
    leaf: field.fieldId,
    suggestion: `$it.${field.fieldId}`,
  }));
}

/**
 * The declared names a bare unknown segment could have meant: root ids, members reached
 * through a record, and, inside an item rule, members of the row through `$it`.
 */
function fieldSuggestions(ctx: CheckContext, name: string): readonly string[] {
  if (name.length > MAX_SUGGESTION_LENGTH) return [];
  return [
    ...new Set([
      ...spreadsheetSuggestions(name),
      ...closestNames(name, [...ctx.fields.keys()]),
      ...closestByLeaf(name, nestedRecordCandidates([...ctx.fields.values()])),
      ...closestByLeaf(name, itemRowCandidates(ctx)),
    ]),
  ].slice(0, 3);
}

/** The static type a path names, resolving binders, context roots and declared fields. */
export function pathType(ctx: CheckContext, node: PathNode): StaticType {
  const path = node.path;
  const offset = ctx.offsetOf(node);
  if (path.startsWith('$')) {
    const segments = path.split('.');
    const sigil = segments[0] ?? path;
    const base = ctx.bindings().get(sigil);
    if (base === undefined) {
      throw new ExpressionCompileError(
        'UNKNOWN_IDENTIFIER',
        offset,
        `\`${boundedDiagnosticLabel(sigil)}\` is not in scope here; \`$row\` names an item rule's row, and \`$it\`, \`$i\`, \`$prev\` and \`$next\` are comprehension binders`,
        ['$row', '$it', '$i', '$prev', '$next'],
      );
    }
    return descendType(base, segments.slice(1), offset, { node, basePath: sigil });
  }
  const segments = path.split('.');
  const [first, ...rest] = segments;
  if (first === undefined) {
    throw new ExpressionCompileError('EXPR_PARSE_ERROR', offset, 'a path is empty');
  }
  const bound = ctx.bindings().get(first);
  if (bound !== undefined) return descendType(bound, rest, offset, { node, basePath: first });
  if (first === 'context') {
    // `context` is not a reserved word and makes every declared
    // field a read root, so a record may hold a field with that name. The declared roots own
    // the prefix wherever they claim the path; a path no root declares reads the field.
    const named = ctx.fields.get('context');
    const contextTarget = rest.join('.');
    const contextLengthBase =
      rest.length >= 2 && rest[rest.length - 1] === 'length'
        ? rest.slice(0, -1).join('.')
        : undefined;
    if (
      named === undefined ||
      ctx.contextRoots.has(contextTarget) ||
      (contextLengthBase !== undefined && ctx.contextRoots.has(contextLengthBase))
    ) {
      return contextPathType(ctx, rest, offset, node);
    }
    return declaredPathType(named, rest, offset, node);
  }
  const field = ctx.fields.get(first);
  if (field === undefined) {
    if (ctx.contextRoots.has(path)) {
      const { detail, suggestions } = undeclaredContextDetail(ctx, path, 'unprefixed');
      throw new ExpressionCompileError('UNKNOWN_IDENTIFIER', offset, detail, suggestions);
    }
    const firstLabel = boundedDiagnosticLabel(first);
    if (ctx.fields.size === 0) {
      throw new ExpressionCompileError(
        'UNKNOWN_IDENTIFIER',
        offset,
        `\`${firstLabel}\` is not a context root; a guard compiled without a record may read only context roots and literals`,
        [
          ...new Set([
            ...spreadsheetSuggestions(first),
            ...closestNames(first, [...ctx.contextRoots.keys()]).map((root) => `context.${root}`),
          ]),
        ],
      );
    }
    throw new ExpressionCompileError(
      'UNKNOWN_IDENTIFIER',
      offset,
      `\`${firstLabel}\` is not a declared field or context root`,
      fieldSuggestions(ctx, first),
    );
  }
  return declaredPathType(field, rest, offset, node);
}

/**
 * The refusal detail and suggestions for a context-root lookup that missed because the caller
 * omitted or repeated the leading `context.` prefix, or named an undeclared root.
 */
function undeclaredContextDetail(
  ctx: CheckContext,
  path: string,
  form: 'prefixed' | 'unprefixed',
): { readonly detail: string; readonly suggestions: readonly string[] } {
  const pathLabel = boundedDiagnosticLabel(path);
  if (form === 'unprefixed') {
    return {
      detail: `\`${pathLabel}\` is not a declared field; read the declared context root as \`context.${pathLabel}\``,
      suggestions: [`context.${path}`],
    };
  }
  const stripped = toContextRootKey(path);
  if (stripped !== path && ctx.contextRoots.has(stripped)) {
    return {
      detail: `\`context.${pathLabel}\` is not a declared context root; write \`context.${boundedDiagnosticLabel(stripped)}\` with a single \`context.\` prefix`,
      suggestions: [`context.${stripped}`],
    };
  }
  return {
    detail: `\`context.${pathLabel}\` is not a declared context root`,
    suggestions: closestNames(path, [...ctx.contextRoots.keys()]),
  };
}

function contextPathType(
  ctx: CheckContext,
  rest: readonly string[],
  offset: number,
  node: PathNode,
): StaticType {
  const path = rest.join('.');
  const root = ctx.contextRoots.get(path);
  if (root === undefined) {
    if (rest.length >= 2 && rest[rest.length - 1] === 'length') {
      const prefix = rest.slice(0, -1).join('.');
      const declared = ctx.contextRoots.get(prefix);
      if (
        declared !== undefined &&
        (declared.primitive === 'string' || declared.primitive === 'array')
      ) {
        return lowerPathToLen(node, `context.${prefix}`);
      }
    }
    const pathLabel = boundedDiagnosticLabel(path);
    const arrayRoot = arrayRootOf(ctx, path);
    if (arrayRoot !== undefined) {
      const arrayRootLabel = boundedDiagnosticLabel(arrayRoot);
      const member = path.slice(arrayRoot.length + 1).split('.')[0] ?? '';
      // A scalar or attachment array has no row, so its refusal names the binder rather than
      // a member the element never had.
      const declared = ctx.contextRoots.get(arrayRoot);
      if (declared?.items !== undefined) {
        throw new ExpressionCompileError(
          'TYPE_MISMATCH',
          offset,
          `\`context.${pathLabel}\` reads a member of \`context.${arrayRootLabel}\`, whose elements are ${declared.items.primitive} values; element access uses a comprehension binder such as \`$it\`, never a member path`,
        );
      }
      throw new ExpressionCompileError(
        'TYPE_MISMATCH',
        offset,
        `\`context.${pathLabel}\` reads a member of the array \`context.${arrayRootLabel}\`; a row has no identity until a binder names it, so address the row as \`$it.${boundedDiagnosticLabel(member)}\` inside an item rule`,
      );
    }
    const recordRoot = recordRootOf(ctx, path);
    if (recordRoot !== undefined) {
      const recordRootLabel = boundedDiagnosticLabel(recordRoot);
      throw new ExpressionCompileError(
        'UNKNOWN_IDENTIFIER',
        offset,
        `\`context.${pathLabel}\` reads a member of \`context.${recordRootLabel}\`, a \`record\` context root; v1 reads a context root as one value, never its members, so declare the full dotted path as its own root (a nested member is declared by its full dotted path) or move the related rows into a dataset table`,
        [`context.${recordRoot}`],
      );
    }
    const { detail, suggestions } = undeclaredContextDetail(ctx, path, 'prefixed');
    throw new ExpressionCompileError('UNKNOWN_IDENTIFIER', offset, detail, suggestions);
  }
  if (root.primitive === 'array') {
    return {
      kind: 'list',
      element: root.items === undefined ? undefined : staticTypeOfDomain(valueDomainOf(root.items)),
      open: root.items === undefined,
    };
  }
  if (root.primitive === 'record') return { kind: 'record', fields: [], open: true };
  return staticTypeOfDomain(valueDomainOf(root));
}

/**
 * The longest declared `record` context root `path` descends into, if any.
 *
 * A root is read as one value (`CTX-1.2.1`), and a nested member is declared as its own full
 * dotted path (`CTX-2.1.1`), so a member read below a `record` root names nothing the reader
 * could resolve. The declaration is still useful — `present(context.subject)` is the whole-root
 * question — which is why the refusal is stated at the read rather than at the declaration.
 */
function recordRootOf(ctx: CheckContext, path: string): string | undefined {
  const segments = path.split('.');
  for (let length = segments.length - 1; length > 0; length -= 1) {
    const prefix = segments.slice(0, length).join('.');
    const declared = ctx.contextRoots.get(prefix);
    if (declared === undefined) continue;
    return declared.primitive === 'record' ? prefix : undefined;
  }
  return undefined;
}

/**
 * The longest declared `array` context root `path` descends into, if any.
 *
 * An array root is read as one list value; a member of a row is reached through a binder, not
 * through the list path (`EXPR-3.1.3`). The evaluator refuses the same descent, so a compiler
 * that resolved it would produce an expression that can only fail.
 */
function arrayRootOf(ctx: CheckContext, path: string): string | undefined {
  const segments = path.split('.');
  for (let length = segments.length - 1; length > 0; length -= 1) {
    const prefix = segments.slice(0, length).join('.');
    const declared = ctx.contextRoots.get(prefix);
    if (declared === undefined) continue;
    return declared.primitive === 'array' ? prefix : undefined;
  }
  return undefined;
}

function declaredPathType(
  field: CompiledField,
  rest: readonly string[],
  offset: number,
  node: PathNode,
): StaticType {
  let current = field;
  // The path read so far, so a refusal and its repair name the same text the author wrote.
  let walked = field.fieldId;
  let type = staticTypeOf(current);
  for (const [index, segment] of rest.entries()) {
    // An array's row members are reached through a binder, never through the array path:
    // a path that descends into a list is element access, and Expr v1 has no index node and
    // no row identity without a binder (`EXPR-3.1.3`, `EXPR-10.1.2`). The reader refuses the
    // same path at evaluation, so accepting it here would be an expression that compiles and
    // then decides nothing. `.length` on an array is the property sugar for `len(xs)`.
    if (current.primitive === 'array') {
      if (segment === 'length') {
        const trailing = rest[index + 1];
        if (trailing !== undefined) {
          throw new ExpressionCompileError(
            'TYPE_MISMATCH',
            offset,
            `an integer has no member \`${boundedDiagnosticLabel(trailing)}\`; check the name, or read the member from a record that declares it`,
          );
        }
        return lowerPathToLen(node, walked);
      }
      const path = `${walked}.${rest.slice(index).join('.')}`;
      const pathLabel = boundedDiagnosticLabel(path);
      const walkedLabel = boundedDiagnosticLabel(walked);
      // A scalar or attachment array has no row, so telling its author to project a member
      // would name a member the element never had; the binder is the whole repair there.
      if (current.items !== undefined) {
        throw new ExpressionCompileError(
          'TYPE_MISMATCH',
          offset,
          `\`${pathLabel}\` reads a member of \`${walkedLabel}\`, whose elements are ${current.items.primitive} values; element access uses a comprehension binder such as \`$it\`, never a member path`,
        );
      }
      const member = segment;
      const memberLabel = boundedDiagnosticLabel(member);
      const declaration = current.fields?.find((field) => field.fieldId === member);
      const projection = memberProjection(walked, member, declaration);
      const repair =
        projection === undefined
          ? `address the row as \`$it.${memberLabel}\` inside an item rule`
          : `write \`${projection}\`, or address the row as \`$it.${memberLabel}\` inside an item rule`;
      throw new ExpressionCompileError(
        'TYPE_MISMATCH',
        offset,
        `\`${pathLabel}\` reads a member of the array \`${walkedLabel}\`; a row has no identity until a binder names it, so ${repair}`,
      );
    }
    // A record's declared member and an intrinsic primitive's member are the same read
    // `memberOf` is the fact both this checker and the reader use, so a
    // member a document type-checks is one a value can be read as.
    const member = memberOf(current, segment);
    if (member === undefined) {
      if (current.primitive === 'string' && segment === 'length') {
        const trailing = rest[index + 1];
        if (trailing !== undefined) {
          throw new ExpressionCompileError(
            'TYPE_MISMATCH',
            offset,
            `an integer has no member \`${boundedDiagnosticLabel(trailing)}\`; check the name, or read the member from a record that declares it`,
          );
        }
        return lowerPathToLen(node, walked);
      }
      throw new ExpressionCompileError(
        'UNKNOWN_IDENTIFIER',
        offset,
        `${boundedDiagnosticLabel(current.fieldId)} has no member \`${boundedDiagnosticLabel(segment)}\``,
        segment.length > MAX_SUGGESTION_LENGTH
          ? []
          : closestNames(
              segment,
              (current.fields ?? intrinsicMembers(current.primitive) ?? []).map(
                (candidate) => candidate.fieldId,
              ),
            ),
      );
    }
    current = member;
    walked = `${walked}.${segment}`;
    type = staticTypeOf(member);
  }
  return type;
}

/**
 * The fold a member read on an array most likely meant, or `undefined` when no fold reads it.
 *
 * The element type of the comprehension is the member's declared primitive, so the returned
 * source compiles and type-checks as written (`EXPR-18.1.4`): `sum` totals a numeric member,
 * `join` renders text, `count_where` counts a boolean one, and `first` reads any other
 * primitive. A record or list member is `undefined`, because no fold over it produces a value a
 * comparison could use and the refusal names only the binder form instead.
 */
function memberProjection(
  arrayPath: string,
  member: string,
  declaration: CompiledField | undefined,
): string | undefined {
  const readAny = `first(r in ${arrayPath}: r.${member})`;
  // A member the row does not declare has no fold to suggest: the binder form is the only
  // sentence that does not name a member the array's rows never had.
  if (declaration === undefined) return undefined;
  switch (declaration.primitive) {
    case 'integer':
    case 'decimal':
      return `sum(r in ${arrayPath}: r.${member})`;
    case 'boolean':
      return `count_where(r in ${arrayPath}: r.${member}) > 0`;
    case 'record':
    case 'array':
      return undefined;
    default:
      // Every other primitive — text, date, instant, time, money, quantity, duration,
      // media_ref, signature_ref, timeslot — is read by `first`, whose result is `T | null`.
      return readAny;
  }
}

/**
 * The type reached from `base` by the trailing path segments. A binder may hold an intrinsic
 * primitive, whose members the registry declares exactly as `declaredPathType` reads them, and
 * a member a record does not declare is refused with the members it does.
 *
 * A `list` is never silently descended to its element: a member of a row is reached through a
 * comprehension binder that names the row (`EXPR-3.1.3`, `EXPR-10.1.2`), so `xs.field` on a
 * list is refused here exactly as the reader refuses it at evaluation. Descending made a
 * list-of-lists look like a list of rows — `is_unique([f_rows], key)` compiled and was
 * permanently `UNKNOWN` (`EXPR-10.2.5`).
 */
export function descendType(
  base: StaticType,
  rest: readonly string[],
  offset: number,
  lowerTarget?: { readonly node: PathNode; readonly basePath: string },
): StaticType {
  let current = base;
  let walked = lowerTarget?.basePath;
  for (const [index, segment] of rest.entries()) {
    if (
      lowerTarget !== undefined &&
      walked !== undefined &&
      segment === 'length' &&
      (current.kind === 'list' || (current.kind === 'primitive' && current.primitive === 'string'))
    ) {
      const trailing = rest[index + 1];
      if (trailing !== undefined) {
        throw new ExpressionCompileError(
          'TYPE_MISMATCH',
          offset,
          `an integer has no member \`${boundedDiagnosticLabel(trailing)}\`; check the name, or read the member from a record that declares it`,
        );
      }
      return lowerPathToLen(lowerTarget.node, walked);
    }
    const segmentLabel = boundedDiagnosticLabel(segment);
    if (current.kind === 'list') {
      throw new ExpressionCompileError(
        'TYPE_MISMATCH',
        offset,
        `${withArticle(typeName(current))} has no member \`${segmentLabel}\`; an element is reached through a comprehension binder such as \`$it\`, never by a member path`,
      );
    }
    // A binder may hold an intrinsic primitive, whose members the registry declares
    // exactly as `declaredPathType` reads them.
    if (current.kind === 'primitive' && isIntrinsicPrimitive(current.primitive)) {
      current = {
        kind: 'record',
        fields: intrinsicMembers(current.primitive) ?? [],
        open: false,
      };
    }
    if (current.kind !== 'record') {
      throw new ExpressionCompileError(
        'TYPE_MISMATCH',
        offset,
        `${withArticle(typeName(current))} has no member \`${segmentLabel}\`; check the name, or read the member from a record that declares it`,
      );
    }
    const member = current.fields.find((candidate) => candidate.fieldId === segment);
    if (member === undefined) {
      throw new ExpressionCompileError(
        'UNKNOWN_IDENTIFIER',
        offset,
        `${typeName(current)} has no member \`${segmentLabel}\``,
        segment.length > MAX_SUGGESTION_LENGTH
          ? []
          : closestNames(
              segment,
              current.fields.map((candidate) => candidate.fieldId),
            ),
      );
    }
    current = staticTypeOf(member);
    if (walked !== undefined) walked = `${walked}.${segment}`;
  }
  return current;
}
