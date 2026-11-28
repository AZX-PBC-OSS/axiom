/**
 * A failing `anyOf`/`oneOf` and the branch reasons it carries.
 *
 * A validator validates every branch and then reports the union as well, so one failing union
 * arrives as the union message plus the members each branch refused. Which of those is the
 * fact to report depends on whether the instance could have belonged to a branch:
 *
 * - Exactly one branch is plausible — every other branch either failed on its own root `type`
 *   or requires members that are all absent from the instance. The instance has a shape, and
 *   the reasons inside that branch are the real faults. The branch is selected, its reasons
 *   survive, and the generic union wrapper is dropped.
 * - No branch is plausible, or more than one is — there is no selected branch, so no branch's
 *   member list is a fact about the value. The union's own refusal is reported and every
 *   branch reason is suppressed.
 *
 * The suppression is by schema pointer, except for a `false` leaf: the validator writes the
 * instance location as that leaf's keyword location, so it is attributed through the member
 * wrapper at its parent that names it.
 */
import type { Schema } from '@cfworker/json-schema';
import { isRecord } from '@azx-pbc/axiom-runtime';
import type { LocatedError } from './located.js';
import { isStrictDescendant, sameLocation } from './located.js';
import { metaschemaAt } from './pointer.js';
import { SCHEMA_V1 } from './schema-v1.generated.js';

/** The union keywords: their own refusal is the only one that is true of the whole value. */
const UNION_KEYWORDS: ReadonlySet<string> = new Set(['anyOf', 'oneOf']);

/** The wrappers whose own message names the member they refused. */
const MEMBER_WRAPPER_KEYWORDS: ReadonlySet<string> = new Set([
  'additionalProperties',
  'properties',
  'unevaluatedProperties',
]);

/** The branch an error was walked from, as the index after the union's keyword location. */
function branchOf(union: LocatedError, entry: LocatedError): number | undefined {
  const prefix = `${union.unit.keywordLocation}/`;
  if (!entry.unit.keywordLocation.startsWith(prefix)) return undefined;
  const token = entry.unit.keywordLocation.slice(prefix.length).split('/')[0];
  return token !== undefined && /^\d+$/.test(token) ? Number(token) : undefined;
}

/** How many branches the union declares, read from the metaschema the pointer names. */
function branchCount(union: LocatedError, schema: Schema): number {
  const branches = metaschemaAt(union.unit.keywordLocation, schema);
  return Array.isArray(branches) ? branches.length : 0;
}

/** One branch's reasons and the schema that branch names. */
interface BranchReasons {
  readonly index: number;
  readonly reasons: readonly LocatedError[];
  readonly schema: unknown;
}

/**
 * Whether a `required` error is the branch schema's own, rather than one a conditional inside
 * the branch demanded. The branch's own keyword sits at `.../<index>/required`, after any
 * `$ref` steps the branch took; a `required` inside `then` or `allOf` says nothing about
 * whether the instance is that branch's shape.
 */
function isBranchRootRequired(union: LocatedError, index: number, entry: LocatedError): boolean {
  const prefix = `${union.unit.keywordLocation}/${String(index)}/`;
  if (!entry.unit.keywordLocation.startsWith(prefix)) return false;
  const segments = entry.unit.keywordLocation.slice(prefix.length).split('/');
  return (
    segments[segments.length - 1] === 'required' &&
    segments.slice(0, -1).every((segment) => segment === '$ref')
  );
}

/**
 * Whether a branch could not describe this instance. A root `type` failure says the shape never
 * matched; a branch that declares required members and reports every one of them absent says
 * the instance is not that shape either, even when the shape shares the instance's JSON type.
 */
function isImpossible(union: LocatedError, branch: BranchReasons): boolean {
  if (
    branch.reasons.some(({ unit, at }) => unit.keyword === 'type' && sameLocation(at, union.at))
  ) {
    return true;
  }
  const required = isRecord(branch.schema) ? branch.schema['required'] : undefined;
  if (!Array.isArray(required) || required.length === 0) return false;
  const absent = branch.reasons.filter(
    (entry) =>
      entry.unit.keyword === 'required' &&
      sameLocation(entry.at, union.at) &&
      isBranchRootRequired(union, branch.index, entry),
  ).length;
  return absent >= required.length;
}

/** One failing union and the branch the instance plausibly belongs to, if any. */
export interface UnionDecision {
  readonly union: LocatedError;
  /**
   * The single branch every surviving reason belongs to, or `undefined` when the union itself
   * is the reported fact.
   */
  readonly selectedBranch: number | undefined;
}

/**
 * The failing unions among the located reasons and the branch each one selects.
 *
 * A branch that produced no reason matched the instance, so a union with a match (a `oneOf`
 * with two matches, say) keeps its own refusal.
 */
export function decideUnions(
  located: readonly LocatedError[],
  schema: Schema = SCHEMA_V1,
): readonly UnionDecision[] {
  const unions = located.filter(({ unit }) => UNION_KEYWORDS.has(unit.keyword));
  return unions.map((union) => {
    const branches = new Map<number, LocatedError[]>();
    for (const entry of located) {
      const index = branchOf(union, entry);
      if (index === undefined) continue;
      const reasons = branches.get(index) ?? [];
      reasons.push(entry);
      branches.set(index, reasons);
    }
    const count = branchCount(union, schema);
    const matched = Array.from({ length: count }, (_, index) => index).some(
      (index) => !branches.has(index),
    );
    if (matched) return { union, selectedBranch: undefined };
    const plausible = [...branches].filter(
      ([index, reasons]) =>
        !isImpossible(union, {
          index,
          reasons,
          schema: metaschemaAt(`${union.unit.keywordLocation}/${String(index)}`, schema),
        }),
    );
    const only = plausible.length === 1 ? plausible[0] : undefined;
    return { union, selectedBranch: only?.[0] };
  });
}

/**
 * The branch indices of the member wrappers at a `false` leaf's parent whose message names
 * that leaf's member. A `false` leaf's own keyword location is its instance location, so the
 * wrapper that produced it is the only schema-pointer evidence of which branch it came from.
 */
function falseLeafBranches(
  union: LocatedError,
  leaf: LocatedError,
  located: readonly LocatedError[],
): ReadonlySet<number> {
  const parent = leaf.at.slice(0, -1);
  const member = `"${leaf.at[leaf.at.length - 1] ?? ''}"`;
  const branches = new Set<number>();
  for (const entry of located) {
    if (!MEMBER_WRAPPER_KEYWORDS.has(entry.unit.keyword)) continue;
    if (!sameLocation(entry.at, parent)) continue;
    if (!entry.unit.error.includes(member)) continue;
    const index = branchOf(union, entry);
    if (index !== undefined) branches.add(index);
  }
  return branches;
}

/**
 * Every reason except those a union decision suppresses.
 *
 * A union with a selected branch drops its own wrapper and every other branch; a union
 * without one drops every branch and keeps the wrapper. A `false` leaf follows the branch its
 * member wrapper names, so a leaf from a rejected branch cannot outlive the branch itself.
 */
export function applyUnionDecisions(
  located: readonly LocatedError[],
  decisions: readonly UnionDecision[],
): readonly LocatedError[] {
  return located.filter((entry) =>
    decisions.every((decision) => {
      if (entry === decision.union) return decision.selectedBranch === undefined;
      const index = branchOf(decision.union, entry);
      if (index !== undefined) return decision.selectedBranch === index;
      if (entry.unit.keyword !== 'false' || !isStrictDescendant(decision.union.at, entry.at)) {
        return true;
      }
      const branches = falseLeafBranches(decision.union, entry, located);
      return decision.selectedBranch !== undefined && branches.has(decision.selectedBranch);
    }),
  );
}
