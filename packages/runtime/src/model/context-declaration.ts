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

/**
 * The first structural problem on `owner.context`, or `undefined` when the declaration is
 * admitted. `owner` is either an artifact or an expression's declaration table; `basePath` names
 * the context member in the refusal so each receipt keeps the member names its caller reads.
 *
 * Context is optional, so its own descriptor decides whether it is absent or unreadable; the
 * required members below fail closed through `ownDataValue`, which reads an accessor or inherited
 * member as `undefined` and therefore as the wrong shape.
 */
export function contextDeclarationProblem(
  owner: object,
  basePath = 'context',
): ContextDeclarationProblem | undefined {
  const descriptor = Object.getOwnPropertyDescriptor(owner, 'context');
  if (descriptor === undefined) {
    return 'context' in owner ? { kind: 'unreadable', path: basePath } : undefined;
  }
  // An accessor whose get and set are both absent still has no `value`: testing those functions
  // alone would misclassify it as an optional data member and admit it.
  if (!('value' in descriptor)) {
    return { kind: 'unreadable', path: basePath };
  }
  const context: unknown = descriptor.value;
  if (context === undefined) return undefined;
  if (!isRecord(context)) return wrongShape(basePath, 'an object', context);

  const rootsPath = `${basePath}.roots`;
  const roots = ownDataValue(context, 'roots');
  if (!isUnknownArray(roots)) return wrongShape(rootsPath, 'a list of objects', roots);

  // Read the list length through its own descriptor too, so a proxy `get` trap is never entered
  // on the way to the entries, and fail closed if the descriptor does not state a usable length.
  const length = ownDataValue(roots, 'length');
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) {
    return wrongShape(rootsPath, 'a list of objects', roots);
  }

  for (let index = 0; index < length; index += 1) {
    const entryPath = `${rootsPath}[${index}]`;
    const entry = ownDataValue(roots, String(index));
    if (!isRecord(entry)) return wrongShape(entryPath, 'an object', entry);
    const rootPath = ownDataValue(entry, 'path');
    if (typeof rootPath !== 'string') {
      return wrongShape(`${entryPath}.path`, 'a string', rootPath);
    }
  }
  return undefined;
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
