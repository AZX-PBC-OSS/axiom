/**
 * The shape an artifact or standalone expression's `context` declaration must satisfy before any
 * door reads its roots.
 *
 * The receipt owns this check for the same reason it owns the other member shapes: a rehydrated
 * document states `context` at all, and a malformed `roots` reaches every context walker as an
 * unstructured `TypeError`. Kept as a guards-only leaf beside `guards.ts` because
 * `describeArtifact` reaches the artifact receipt and its bundle carries a 2.6 kB gzip ceiling;
 * importing `context-roots.ts` here would pull canonical JSON and its hash into that door.
 *
 * Every member is read through its own property descriptor. A getter or an inherited member is
 * refused without running its code, because a document is data: a receipt that invoked a getter
 * would let the value it is judging decide what the receipt reads.
 */

import { isRecord, isUnknownArray, ownDataValue } from './guards.js';
import type { ContextRoot } from './types.js';

/** The first structural problem a `context` declaration states, or the member that was unreadable. */
export type ContextDeclarationProblem =
  | { readonly kind: 'unreadable'; readonly path: string }
  | {
      readonly kind: 'wrong-shape';
      readonly path: string;
      readonly expected: string;
      readonly value: unknown;
    };

function wrongShape(path: string, expected: string, value: unknown): ContextDeclarationProblem {
  return { kind: 'wrong-shape', path, expected, value };
}

/** The own-data declarations a context receipt admitted, or its first structural problem. */
export type ContextDeclarationInspection =
  | { readonly ok: true; readonly roots: readonly ContextRoot[] }
  | { readonly ok: false; readonly problem: ContextDeclarationProblem };

/**
 * The receipt's own-data proof recovers the declaration's static type. Its remaining domain
 * members stay compiler-owned, exactly as they are when `readArtifact` admits a document.
 */
function isContextRootEntry(value: unknown): value is ContextRoot {
  return isRecord(value) && typeof ownDataValue(value, 'path') === 'string';
}

function declarationRefusal(problem: ContextDeclarationProblem): ContextDeclarationInspection {
  return { ok: false, problem };
}

/**
 * Whether a member exists beyond the object's own properties, without `in` invoking a proxy's
 * `has` trap. A prototype chain that cannot be inspected is treated as inherited so the receipt
 * fails closed instead of leaking the trap's own exception.
 */
function hasInheritedMember(value: object, name: string): boolean {
  try {
    let prototype: object | null = Reflect.getPrototypeOf(value);
    while (prototype !== null) {
      if (Object.getOwnPropertyDescriptor(prototype, name) !== undefined) return true;
      prototype = Reflect.getPrototypeOf(prototype);
    }
    return false;
  } catch {
    return true;
  }
}

/**
 * Reads `owner.context` entirely through own property descriptors, returning the declarations
 * the receipt admitted so a caller never has to iterate the original, possibly proxied list.
 * `owner` is either an artifact or an expression's declaration table; `basePath` names the
 * context member in the refusal so each receipt keeps the member names its caller reads.
 */
export function inspectContextDeclaration(
  owner: object,
  basePath = 'context',
): ContextDeclarationInspection {
  const descriptor = Object.getOwnPropertyDescriptor(owner, 'context');
  if (descriptor === undefined) {
    return hasInheritedMember(owner, 'context')
      ? declarationRefusal({ kind: 'unreadable', path: basePath })
      : { ok: true, roots: [] };
  }
  // An accessor whose get and set are both absent still has no `value`: testing those functions
  // alone would misclassify it as an optional data member and admit it.
  if (!('value' in descriptor)) {
    return declarationRefusal({ kind: 'unreadable', path: basePath });
  }
  const context: unknown = descriptor.value;
  if (context === undefined) return { ok: true, roots: [] };
  if (!isRecord(context)) {
    return declarationRefusal(wrongShape(basePath, 'an object', context));
  }

  const rootsPath = `${basePath}.roots`;
  const roots = ownDataValue(context, 'roots');
  if (!isUnknownArray(roots)) {
    return declarationRefusal(wrongShape(rootsPath, 'a list of objects', roots));
  }

  // Read the list length through its own descriptor too, so a proxy `get` trap is never entered
  // on the way to the entries, and fail closed if the descriptor does not state a usable length.
  const length = ownDataValue(roots, 'length');
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) {
    return declarationRefusal(wrongShape(rootsPath, 'a list of objects', roots));
  }

  const declarations: ContextRoot[] = [];
  for (let index = 0; index < length; index += 1) {
    const entryPath = `${rootsPath}[${index}]`;
    const entry = ownDataValue(roots, String(index));
    if (!isContextRootEntry(entry)) {
      return declarationRefusal(
        isRecord(entry)
          ? wrongShape(`${entryPath}.path`, 'a string', ownDataValue(entry, 'path'))
          : wrongShape(entryPath, 'an object', entry),
      );
    }
    // Requiredness is optional, but when the member exists it must still be the declaration's
    // own data. An inherited `optional` would otherwise make strict admission skip a root the
    // authored declaration never made optional, and an accessor would run while being read.
    const nullabilityPath = `${entryPath}.nullability`;
    const nullability = Object.getOwnPropertyDescriptor(entry, 'nullability');
    if (nullability === undefined) {
      if (hasInheritedMember(entry, 'nullability')) {
        return declarationRefusal({ kind: 'unreadable', path: nullabilityPath });
      }
    } else if (!('value' in nullability)) {
      return declarationRefusal({ kind: 'unreadable', path: nullabilityPath });
    }
    declarations.push(entry);
  }
  return { ok: true, roots: declarations };
}

/**
 * The first structural problem on `owner.context`, or `undefined` when the declaration is
 * admitted. Context is optional, so its own descriptor decides whether it is absent or
 * unreadable; the required members fail closed through the same own-data inspection.
 */
export function contextDeclarationProblem(
  owner: object,
  basePath = 'context',
): ContextDeclarationProblem | undefined {
  const inspection = inspectContextDeclaration(owner, basePath);
  return inspection.ok ? undefined : inspection.problem;
}

/**
 * How a refusal spells a context problem, without repeating a structure.
 *
 * `spell` is the calling receipt's own value spelling, so the artifact and expression receipts
 * and the data-returning `readArtifact` keep the wording family they already use for their other
 * members. The detail names the member path and what the runtime reads, never the structure.
 */
export function formatContextDeclarationProblem(
  problem: ContextDeclarationProblem,
  spell: (value: unknown) => string,
): string {
  switch (problem.kind) {
    case 'unreadable':
      return `states ${problem.path} through an accessor or inherited member`;
    case 'wrong-shape':
      return `states ${problem.path} as ${spell(problem.value)}; this runtime reads ${problem.expected}`;
  }
}

/**
 * How a receipt spells one declaration value, without repeating a structure.
 *
 * `JSON.stringify` would run a `toJSON` the artifact carries and would throw on a cycle, a second
 * untrusted-code path inside the check that exists to refuse untrusted artifacts. A string is
 * spelled as JSON so `"2"` stays distinct from `2`; anything else is named by class, which is all
 * an operator needs to know the storage is wrong.
 */
export function spellDeclarationValue(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'number':
    case 'boolean':
    case 'bigint':
      return String(value);
    case 'function':
    case 'symbol':
      return `a ${typeof value}`;
    case 'object':
      return value === null ? 'null' : Array.isArray(value) ? 'a list' : 'an object';
    case 'undefined':
      return 'nothing';
  }
}
