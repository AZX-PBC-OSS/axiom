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
 *
 * One invalid field can fail its own union, and an array of them fails one union per member, all
 * of them at the same schema pointer. The branches, the member wrappers and the unions that
 * enclose each reason are therefore indexed once per collapse, so the work grows with the reasons
 * the validator produced rather than with the reasons times the unions.
 */
import type { Schema } from '@cfworker/json-schema';
import { isRecord } from '@azx-pbc/axiom-runtime';
import type { LocatedError } from './located.js';
import { locationKey, locationPrefixKeys, parentLocationKey, sameLocation } from './located.js';
import { hasRecognizedMemberMessage, quotedMemberSpellings } from './member-message.js';
import { noteCascadeCollapseVisit } from './measurement.js';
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

/** A union branch is named by a pointer token that is an index. */
const BRANCH_TOKEN = /^\d+$/;

/** The branch an error was walked from, as the index after the union's keyword location. */
function branchOf(union: LocatedError, entry: LocatedError): number | undefined {
  const prefix = `${union.unit.keywordLocation}/`;
  if (!entry.unit.keywordLocation.startsWith(prefix)) return undefined;
  const token = entry.unit.keywordLocation.slice(prefix.length).split('/')[0];
  return branchIndexFromToken(token);
}

/** The branch index a pointer token names, when it is one. */
function branchIndexFromToken(token: string | undefined): number | undefined {
  return token !== undefined && BRANCH_TOKEN.test(token) ? Number(token) : undefined;
}

/**
 * Visits each ancestor keyword location of `keywordLocation` with the pointer token beneath it.
 *
 * A reason belongs to a union when the union's keyword location encloses its own, and the token
 * below that location names the branch. Walking the ancestors of each reason is what turns
 * "which unions enclose this reason" into a handful of map lookups. The prefix is rebuilt from the
 * raw keyword location because it is matched against the validator's own string, not walked as a
 * pointer whose escapes need decoding.
 */
function forEachKeywordAncestor(
  keywordLocation: string,
  visit: (prefix: string, token: string | undefined) => void,
): void {
  const segments = keywordLocation.split('/');
  let prefix = segments[0] ?? '';
  for (let next = 1; next < segments.length; next += 1) {
    visit(prefix, segments[next]);
    prefix = `${prefix}/${segments[next] ?? ''}`;
  }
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
  const impossible = branch.reasons.some(({ unit, at }) => {
    noteCascadeCollapseVisit();
    return unit.keyword === 'type' && sameLocation(at, union.at);
  });
  if (impossible) return true;
  const required = isRecord(branch.schema) ? branch.schema['required'] : undefined;
  if (!Array.isArray(required) || required.length === 0) return false;
  let absent = 0;
  for (const entry of branch.reasons) {
    noteCascadeCollapseVisit();
    if (
      entry.unit.keyword === 'required' &&
      sameLocation(entry.at, union.at) &&
      isBranchRootRequired(union, branch.index, entry)
    ) {
      absent += 1;
    }
  }
  return absent >= required.length;
}

/** One failing union, the reasons its branches produced, and the branch it selects. */
interface UnionSite {
  readonly union: LocatedError;
  /** The reasons each branch index produced, in the order the validator emitted them. */
  readonly reasonsByBranch: Map<number, LocatedError[]>;
  /** The branch every surviving reason belongs to, or `undefined` when the union is the fact. */
  selectedBranch: number | undefined;
}

/**
 * The failing unions and the member-refusing wrappers, indexed once per collapse.
 *
 * `byInstance` answers "which unions failed at an ancestor of this `false` leaf", and `byKeyword`
 * answers "which union encloses this reason at this instance location", so neither question scans
 * the located reasons. `wrappersByParent` keeps an object's member-naming wrappers by the member
 * each message names, so a `false` leaf reads only the wrappers that refused it.
 */
interface UnionIndex {
  readonly sites: readonly UnionSite[];
  /** The union site each failing union belongs to, so its own refusal is decided first. */
  readonly byUnit: ReadonlyMap<LocatedError, UnionSite>;
  readonly byInstance: ReadonlyMap<string, readonly UnionSite[]>;
  readonly byKeyword: ReadonlyMap<string, ReadonlyMap<string, UnionSite>>;
  readonly wrappersByParent: ReadonlyMap<string, ReadonlyMap<string, readonly LocatedError[]>>;
  readonly allWrappersByParent: ReadonlyMap<string, readonly LocatedError[]>;
  readonly fallbackParents: ReadonlySet<string>;
}

function appendTo<Key, Value>(index: Map<Key, Value[]>, key: Key, value: Value): void {
  const values = index.get(key);
  if (values === undefined) index.set(key, [value]);
  else values.push(value);
}

function indexUnions(located: readonly LocatedError[]): UnionIndex {
  const sites: UnionSite[] = [];
  const byUnit = new Map<LocatedError, UnionSite>();
  const byInstance = new Map<string, UnionSite[]>();
  const byKeyword = new Map<string, Map<string, UnionSite>>();
  const wrappersByParent = new Map<string, Map<string, LocatedError[]>>();
  const allWrappersByParent = new Map<string, LocatedError[]>();
  const fallbackParents = new Set<string>();
  for (const entry of located) {
    noteCascadeCollapseVisit();
    if (MEMBER_WRAPPER_KEYWORDS.has(entry.unit.keyword)) {
      const parentKey = locationKey(entry.at);
      appendTo(allWrappersByParent, parentKey, entry);
      if (hasRecognizedMemberMessage(entry.unit)) {
        indexMemberWrapper(wrappersByParent, entry, parentKey);
      } else {
        fallbackParents.add(parentKey);
      }
    }
    if (!UNION_KEYWORDS.has(entry.unit.keyword)) continue;
    const site: UnionSite = {
      union: entry,
      reasonsByBranch: new Map<number, LocatedError[]>(),
      selectedBranch: undefined,
    };
    sites.push(site);
    byUnit.set(entry, site);
    const instanceKey = locationKey(entry.at);
    appendTo(byInstance, instanceKey, site);
    const unionsAtKeyword = byKeyword.get(entry.unit.keywordLocation);
    if (unionsAtKeyword === undefined) {
      byKeyword.set(entry.unit.keywordLocation, new Map([[instanceKey, site]]));
    } else {
      unionsAtKeyword.set(instanceKey, site);
    }
  }
  return {
    sites,
    byUnit,
    byInstance,
    byKeyword,
    wrappersByParent,
    allWrappersByParent,
    fallbackParents,
  };
}

/**
 * Records one member-naming wrapper under the object it refused and each spelling it names.
 *
 * One object can refuse thousands of members at once, and every `false` leaf beneath it asks
 * which wrapper named its member, so each message is read into its spellings once per collapse
 * rather than rescanned for every leaf.
 */
function indexMemberWrapper(
  index: Map<string, Map<string, LocatedError[]>>,
  wrapper: LocatedError,
  parentKey: string,
): void {
  let byMember = index.get(parentKey);
  if (byMember === undefined) {
    byMember = new Map<string, LocatedError[]>();
    index.set(parentKey, byMember);
  }
  for (const spelling of quotedMemberSpellings(wrapper.unit.error)) {
    noteCascadeCollapseVisit();
    appendTo(byMember, spelling, wrapper);
  }
}

/**
 * Records every reason under the branches of the unions that enclose it, once.
 *
 * The instance location scopes the reason to the union instance it was validated against: one
 * array member's branch reasons say nothing about the union its sibling failed.
 */
function indexBranchReasons(index: UnionIndex, located: readonly LocatedError[]): void {
  for (const entry of located) {
    noteCascadeCollapseVisit();
    forEachEnclosingUnion(entry, index, (site, branch) => {
      appendTo(site.reasonsByBranch, branch, entry);
    });
  }
}

/**
 * The branch a union selects, or `undefined` when its own refusal is the reported fact.
 *
 * A branch that produced no reason matched the instance, so a union with a match (a `oneOf`
 * with two matches, say) keeps its own refusal.
 */
function selectBranch(site: UnionSite, schema: Schema): number | undefined {
  const { union, reasonsByBranch } = site;
  const count = branchCount(union, schema);
  for (let index = 0; index < count; index += 1) {
    noteCascadeCollapseVisit();
    if (!reasonsByBranch.has(index)) return undefined;
  }
  let selected: number | undefined;
  let plausible = 0;
  for (const [index, reasons] of reasonsByBranch) {
    noteCascadeCollapseVisit();
    const schemaAtBranch = metaschemaAt(`${union.unit.keywordLocation}/${String(index)}`, schema);
    if (isImpossible(union, { index, reasons, schema: schemaAtBranch })) continue;
    plausible += 1;
    if (plausible > 1) return undefined;
    selected = index;
  }
  return selected;
}

/** One union whose keyword location encloses a reason, and the branch the reason belongs to. */
interface SiteMatch {
  readonly site: UnionSite;
  readonly branch: number;
}

/**
 * Visits every union whose keyword location encloses one reason, with the branch it names.
 *
 * A branch reason sits at or beneath the instance the union failed at, so the instance location
 * scopes the reason to that union instance: one array member's reasons say nothing about the
 * union its sibling failed.
 */
function forEachEnclosingUnion(
  entry: LocatedError,
  index: UnionIndex,
  visit: (site: UnionSite, branch: number) => void,
): void {
  const instanceKeys = locationPrefixKeys(entry.at);
  forEachKeywordAncestor(entry.unit.keywordLocation, (prefix, token) => {
    const unionsAtKeyword = index.byKeyword.get(prefix);
    if (unionsAtKeyword === undefined) return;
    const branch = branchIndexFromToken(token);
    if (branch === undefined) return;
    for (const instanceKey of instanceKeys) {
      noteCascadeCollapseVisit();
      const site = unionsAtKeyword.get(instanceKey);
      if (site !== undefined) visit(site, branch);
    }
  });
}

/** The unions whose keyword location encloses one reason, with the branch it names. */
function enclosingUnions(entry: LocatedError, index: UnionIndex): readonly SiteMatch[] {
  const matches: SiteMatch[] = [];
  forEachEnclosingUnion(entry, index, (site, branch) => {
    matches.push({ site, branch });
  });
  return matches;
}

/**
 * The unions that failed at an instance location strictly above one `false` leaf, in document
 * order. A `false` leaf names no branch, so the wrapper that named its member supplies it.
 */
function unionsAbove(entry: LocatedError, index: UnionIndex): readonly UnionSite[] {
  const sites: UnionSite[] = [];
  for (const instanceKey of locationPrefixKeys(entry.at).slice(0, -1)) {
    const atLocation = index.byInstance.get(instanceKey);
    if (atLocation === undefined) continue;
    for (const site of atLocation) {
      noteCascadeCollapseVisit();
      sites.push(site);
    }
  }
  return sites;
}

/**
 * The branch indices of the member wrappers at a `false` leaf's parent whose message names
 * that leaf's member. A `false` leaf's own keyword location is its instance location, so the
 * wrapper that produced it is the only schema-pointer evidence of which branch it came from.
 */
function falseLeafBranches(
  union: LocatedError,
  leaf: LocatedError,
  index: UnionIndex,
): ReadonlySet<number> {
  const rawMember = leaf.at[leaf.at.length - 1];
  const branches = new Set<number>();
  if (rawMember === undefined) return branches;
  const parentKey = parentLocationKey(leaf.at);
  const useFallback = index.fallbackParents.has(parentKey);
  const wrappers = useFallback
    ? (index.allWrappersByParent.get(parentKey) ?? [])
    : (index.wrappersByParent.get(parentKey)?.get(rawMember) ?? []);
  const quoted = `"${rawMember}"`;
  for (const entry of wrappers) {
    noteCascadeCollapseVisit();
    if (useFallback && !entry.unit.error.includes(quoted)) continue;
    const branch = branchOf(union, entry);
    if (branch !== undefined) branches.add(branch);
  }
  return branches;
}

/** Whether a reason survives every union that encloses it. */
function survivesUnionRejection(entry: LocatedError, index: UnionIndex): boolean {
  if (index.byUnit.get(entry)?.selectedBranch !== undefined) return false;
  const branchMatches = enclosingUnions(entry, index);
  for (const { site, branch } of branchMatches) {
    noteCascadeCollapseVisit();
    if (site.selectedBranch !== branch) return false;
  }
  if (entry.unit.keyword !== 'false') return true;
  for (const site of unionsAbove(entry, index)) {
    // A reason that names a branch is already answered by that branch's selection.
    if (branchMatches.some((match) => match.site === site)) continue;
    noteCascadeCollapseVisit();
    const selected = site.selectedBranch;
    if (selected === undefined || !falseLeafBranches(site.union, entry, index).has(selected)) {
      return false;
    }
  }
  return true;
}

/**
 * Every reason except those a failing union suppresses.
 *
 * A union with a selected branch drops its own wrapper and every other branch; a union
 * without one drops every branch and keeps the wrapper. A `false` leaf follows the branch its
 * member wrapper names, so a leaf from a rejected branch cannot outlive the branch itself.
 */
export function suppressUnionRejections(
  located: readonly LocatedError[],
  schema: Schema = SCHEMA_V1,
): readonly LocatedError[] {
  const index = indexUnions(located);
  if (index.sites.length === 0) return located;
  indexBranchReasons(index, located);
  for (const site of index.sites) site.selectedBranch = selectBranch(site, schema);
  return located.filter((entry) => survivesUnionRejection(entry, index));
}
