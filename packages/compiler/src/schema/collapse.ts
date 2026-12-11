/**
 * Collapsing the exhaustive validator walk into the reasons an author can act on.
 *
 * The validator reports every keyword that failed, so one mistaken value arrives as a stack:
 * the root `properties` failing because `fields` failed, `items` failing because the field
 * failed, a `$ref` failing because a member failed, and the ancestor `unevaluatedProperties`
 * failing because its child did. Only the deepest, most specific reason is actionable.
 *
 * Three wrappers need more than "drop the shallower one":
 *
 * - A failing union reports the union itself when no branch is plausible or several are, and
 *   the selected branch's reasons when exactly one is (`unions.ts`).
 * - A `propertyNames` child is a property-name string appended to the container, not a node in
 *   the document, so it is folded into the container the caller can locate.
 * - A `false` leaf carries the innermost member refusal that the member wrapper above it names
 *   in prose, so it survives as the cause and the wrapper is dropped, except when a failing
 *   `properties` sibling causes `unevaluatedProperties` to cascade a `false` leaf onto a valid
 *   declared member.
 */
import { isRecord } from '@azx-pbc/axiom-runtime';
import type { OutputUnit, Schema } from '@cfworker/json-schema';
import { boundedDiagnosticLabel } from '../expr/values/code-points.js';
import {
  hasRecognizedMemberMessage,
  PROPERTY_NAME_PREFIX,
  PROPERTY_NAME_SUFFIX,
  quotedMemberSpellings,
} from './member-message.js';
import { IDENTIFIER_PATTERN, metaschemaAt } from './pointer.js';
import { noteCascadeCollapseVisit, notePropertyNameFoldVisit } from './measurement.js';
import { SCHEMA_V1 } from './schema-v1.generated.js';
import type { LocatedError } from './located.js';
import { locate, locationKey, memberIndex, parentLocationKey } from './located.js';
import { suppressUnionRejections } from './unions.js';

/**
 * The keywords that restate a failure their own subschemas already reported. A validator
 * walks a `$ref`, a `properties` branch or an `if`, and then reports the wrapper as well, so
 * one mistake arrives as a stack of reasons that each point somewhere else.
 *
 * `anyOf`, `oneOf` and `false` are deliberately absent: a failing union is the reason
 * (`unions.ts`), and a `false` leaf is a cause that `causeOf` gives the wrapper's message.
 */
const PASS_THROUGH_KEYWORDS: ReadonlySet<string> = new Set([
  '$ref',
  'allOf',
  'if',
  'then',
  'else',
  'properties',
  'patternProperties',
  'dependentSchemas',
  'items',
  'prefixItems',
  'contains',
  'additionalProperties',
  'unevaluatedProperties',
  'unevaluatedItems',
]);

function extractPropertyName(error: string): string | undefined {
  if (!error.startsWith(PROPERTY_NAME_PREFIX) || !error.endsWith(PROPERTY_NAME_SUFFIX)) {
    return undefined;
  }
  return error.slice(PROPERTY_NAME_PREFIX.length, error.length - PROPERTY_NAME_SUFFIX.length);
}

function boundedPropertyNameError(error: string, rawName: string | undefined): string {
  if (rawName === undefined) return error;
  const bounded = boundedDiagnosticLabel(rawName);
  if (bounded === rawName) return error;
  return `${PROPERTY_NAME_PREFIX}${bounded}${PROPERTY_NAME_SUFFIX}`;
}

interface OwnerEntry {
  readonly prefix: string;
  readonly key: string;
}

interface ChildSlot {
  readonly first: LocatedError;
  firstCause: LocatedError | undefined;
}

interface OwnerChildren {
  readonly all: ChildSlot;
  readonly byName: Map<string, ChildSlot>;
}

function recordChildSlot(
  slot: ChildSlot | undefined,
  candidate: LocatedError,
  isCause: boolean,
): ChildSlot {
  if (slot === undefined) {
    return { first: candidate, firstCause: isCause ? candidate : undefined };
  }
  if (slot.firstCause === undefined && isCause) {
    slot.firstCause = candidate;
  }
  return slot;
}

/**
 * One member's wrapper: the first that named it, and the first that named it by a keyword other
 * than `unevaluatedProperties`.
 */
interface MemberWrapperSlot {
  readonly first: OutputUnit;
  nonUnevaluated: OutputUnit | undefined;
}

/**
 * The member-refusing wrappers of every object, by the object's location and the spellings its
 * messages named. A parent with an unrecognized message shape retains the exact scan as a fallback.
 */
interface MemberWrapperIndex {
  readonly all: ReadonlyMap<string, readonly OutputUnit[]>;
  readonly byMember: ReadonlyMap<string, ReadonlyMap<string, MemberWrapperSlot>>;
  readonly fallbackParents: ReadonlySet<string>;
}

/**
 * The member-refusing wrappers split by the member spellings their messages match.
 *
 * One object can refuse thousands of members at once, and every `false` leaf beneath it asks
 * which wrapper named its member, so each message is read into its spellings once per collapse
 * rather than rescanned for every leaf.
 */
function indexMemberWrappers(
  members: ReadonlyMap<string, readonly OutputUnit[]>,
): MemberWrapperIndex {
  const index = new Map<string, Map<string, MemberWrapperSlot>>();
  const fallbackParents = new Set<string>();
  for (const [parentKey, wrappers] of members) {
    const byMember = new Map<string, MemberWrapperSlot>();
    for (const wrapper of wrappers) {
      noteCascadeCollapseVisit();
      if (!hasRecognizedMemberMessage(wrapper)) {
        fallbackParents.add(parentKey);
        continue;
      }
      const isUnevaluated = wrapper.keyword === 'unevaluatedProperties';
      for (const spelling of quotedMemberSpellings(wrapper.error)) {
        noteCascadeCollapseVisit();
        const slot = byMember.get(spelling);
        if (slot === undefined) {
          byMember.set(spelling, {
            first: wrapper,
            nonUnevaluated: isUnevaluated ? undefined : wrapper,
          });
          continue;
        }
        if (slot.nonUnevaluated === undefined && !isUnevaluated) slot.nonUnevaluated = wrapper;
      }
    }
    index.set(parentKey, byMember);
  }
  return { all: members, byMember: index, fallbackParents };
}

/**
 * Every reason with each `propertyNames` child folded into its container: the container is
 * kept, with the child's own refusal appended so the message still names what the name missed,
 * and the property-name location is dropped.
 *
 * Children are indexed once by `(parentLocation, ownerKeywordLocation)` and member name so
 * folding stays linear even when one container has thousands of illegal property names.
 */
function foldPropertyNames(
  located: readonly LocatedError[],
  wrappers: MemberWrapperIndex,
  schema: Schema,
): readonly LocatedError[] {
  // Precompute each unique `(parentKey, keywordLocation)` prefix and bucket key once so
  // Passes 2 and 3 avoid per-entry template allocations.
  const ownersByParent = new Map<string, Map<string, OwnerEntry>>();
  const ownerKeyByIndex: (string | undefined)[] = new Array<string | undefined>(located.length);
  for (let i = 0; i < located.length; i += 1) {
    const entry = located[i];
    if (entry === undefined || entry.unit.keyword !== 'propertyNames') continue;
    const parentKey = locationKey(entry.at);
    let byKwLoc = ownersByParent.get(parentKey);
    if (byKwLoc === undefined) {
      byKwLoc = new Map<string, OwnerEntry>();
      ownersByParent.set(parentKey, byKwLoc);
    }
    const kwLoc = entry.unit.keywordLocation;
    let ownerEntry = byKwLoc.get(kwLoc);
    if (ownerEntry === undefined) {
      const prefix = `${kwLoc}/`;
      ownerEntry = { prefix, key: `${parentKey}\0${prefix}` };
      byKwLoc.set(kwLoc, ownerEntry);
    }
    ownerKeyByIndex[i] = ownerEntry.key;
  }
  if (ownersByParent.size === 0) return located;

  const ownerListsByParent = new Map<string, readonly OwnerEntry[]>();
  for (const [parentKey, byKwLoc] of ownersByParent) {
    ownerListsByParent.set(parentKey, Array.from(byKwLoc.values()));
  }

  // Dense byte flags avoid boxed-number Set hashing on `0..located.length - 1`.
  const isChild = new Uint8Array(located.length);
  const childrenByOwner = new Map<string, OwnerChildren>();
  for (let i = 0; i < located.length; i += 1) {
    const entry = located[i];
    if (entry === undefined) continue;
    notePropertyNameFoldVisit();
    if (entry.at.length === 0) continue;
    const owners = ownerListsByParent.get(parentLocationKey(entry.at));
    if (owners === undefined) continue;
    const memberName = entry.at[entry.at.length - 1];
    const isCause = !PASS_THROUGH_KEYWORDS.has(entry.unit.keyword);
    for (const owner of owners) {
      notePropertyNameFoldVisit();
      if (!entry.unit.keywordLocation.startsWith(owner.prefix)) continue;
      isChild[i] = 1;
      const bucket = childrenByOwner.get(owner.key);
      if (bucket === undefined) {
        const byName = new Map<string, ChildSlot>();
        if (memberName !== undefined) {
          byName.set(memberName, recordChildSlot(undefined, entry, isCause));
        }
        childrenByOwner.set(owner.key, {
          all: recordChildSlot(undefined, entry, isCause),
          byName,
        });
      } else {
        recordChildSlot(bucket.all, entry, isCause);
        if (memberName !== undefined) {
          const existingName = bucket.byName.get(memberName);
          if (existingName === undefined) {
            bucket.byName.set(memberName, recordChildSlot(undefined, entry, isCause));
          } else {
            recordChildSlot(existingName, entry, isCause);
          }
        }
      }
    }
  }

  const folded: LocatedError[] = [];
  for (let i = 0; i < located.length; i += 1) {
    if (isChild[i] === 1) continue;
    const entry = located[i];
    if (entry === undefined) continue;
    const ownerKey = ownerKeyByIndex[i];
    if (ownerKey === undefined) {
      folded.push(entry);
      continue;
    }
    notePropertyNameFoldVisit();
    const rawName = extractPropertyName(entry.unit.error);
    const ownerError = boundedPropertyNameError(entry.unit.error, rawName);
    const bucket = childrenByOwner.get(ownerKey);
    const slot =
      bucket === undefined
        ? undefined
        : ((rawName === undefined ? undefined : bucket.byName.get(rawName)) ?? bucket.all);
    const child = slot === undefined ? undefined : (slot.firstCause ?? slot.first);
    if (child === undefined) {
      folded.push({ unit: { ...entry.unit, error: ownerError }, at: entry.at });
      continue;
    }
    const childCause = causeOf(child.unit, child.at, wrappers, schema, 'member name');
    folded.push({
      unit: { ...entry.unit, error: `${ownerError} ${childCause.error}` },
      at: entry.at,
    });
  }
  return folded;
}

/** The exact member match and precedence an unrecognized message shape retains. */
function scanMemberWrappers(
  wrappers: readonly OutputUnit[],
  rawMember: string,
): OutputUnit | undefined {
  const quoted = `"${rawMember}"`;
  let fallback: OutputUnit | undefined;
  for (const candidate of wrappers) {
    noteCascadeCollapseVisit();
    if (!candidate.error.includes(quoted)) continue;
    if (candidate.keyword !== 'unevaluatedProperties') return candidate;
    fallback ??= candidate;
  }
  return fallback;
}

/**
 * The wrapper that refused one member of one object: the first that is not
 * `unevaluatedProperties`, so a genuine `properties: false` refusal never depends on validator
 * emission order, and otherwise the first that named the member.
 */
function findMemberWrapper(
  wrappers: MemberWrapperIndex,
  parentKey: string,
  rawMember: string,
): OutputUnit | undefined {
  if (wrappers.fallbackParents.has(parentKey)) {
    return scanMemberWrappers(wrappers.all.get(parentKey) ?? [], rawMember);
  }
  const slot = wrappers.byMember.get(parentKey)?.get(rawMember);
  return slot === undefined ? undefined : (slot.nonUnevaluated ?? slot.first);
}

/**
 * The concrete cause of one collapsed error, in the terms the author has to act on. A
 * `pattern` failure names the grammar it missed rather than restating that it missed one,
 * and a member a closed shape refused is reported at the member, not only at its container.
 */
function causeOf(
  unit: OutputUnit,
  at: readonly string[],
  wrappers: MemberWrapperIndex,
  schema: Schema,
  subject: 'value' | 'member name' = 'value',
): OutputUnit {
  if (unit.keyword === 'pattern') {
    // The keyword location points at the pattern itself, so the bound is the value there.
    if (metaschemaAt(unit.keywordLocation, schema) === IDENTIFIER_PATTERN) {
      const error =
        subject === 'member name'
          ? `the member name must match ${IDENTIFIER_PATTERN}: a lower-case identifier (a letter first, then lower-case letters, digits or underscores)`
          : `the value must match ${IDENTIFIER_PATTERN} — a lower-case identifier: a letter first, then lower-case letters, digits or underscores`;
      return {
        ...unit,
        error,
      };
    }
    return unit;
  }
  // A `false` leaf is the boolean subschema a closed object put at one member. The wrapper
  // that refused the member names it, so carrying that message to the member's own location
  // is what makes the remaining diagnostic say which member is wrong. The wrapper is matched
  // by the member its message names: an object can refuse several members at once, and the
  // message about one of them says nothing about another.
  if (unit.keyword !== 'false') return unit;
  const rawMember = at[at.length - 1] ?? '';
  const member = `"${rawMember}"`;
  const container = findMemberWrapper(wrappers, parentLocationKey(at), rawMember);
  if (container === undefined) return unit;
  const boundedMember = boundedDiagnosticLabel(rawMember);
  const error =
    boundedMember === rawMember
      ? container.error
      : container.error.replace(member, () => `"${boundedMember}"`);
  return {
    ...unit,
    keyword: container.keyword,
    keywordLocation: container.keywordLocation,
    error,
  };
}

/**
 * One document mistake expressed as the leaf reasons that caused it, with a failing union's
 * rejected branches suppressed and a `propertyNames` child folded into its container.
 */
function collapseCascade(errors: readonly OutputUnit[], schema: Schema): readonly OutputUnit[] {
  const located = locate(errors);
  const members = memberIndex(located);
  const wrappers = indexMemberWrappers(members);
  const adjusted = foldPropertyNames(located, wrappers, schema);
  const independent = suppressUnionRejections(adjusted, schema);
  // Precompute members declared (not forbidden with `false`) by failing `properties` subschemas.
  // In Draft 2020-12 `allOf`/`if`/`then` + sibling `unevaluatedProperties: false`, a failing
  // `then` discards its `properties` annotations and causes `unevaluatedProperties` to emit
  // cascading `false` leaves on valid declared siblings.
  const declaredByFailingProperties = new Map<string, Set<string>>();
  for (const entry of independent) {
    if (entry.unit.keyword !== 'properties') continue;
    const props = metaschemaAt(entry.unit.keywordLocation, schema);
    if (!isRecord(props)) continue;
    const key = locationKey(entry.at);
    let names = declaredByFailingProperties.get(key);
    for (const [member, subschema] of Object.entries(props)) {
      if (subschema === false) continue;
      if (names === undefined) {
        names = new Set<string>();
        declaredByFailingProperties.set(key, names);
      }
      names.add(member);
    }
  }
  // A `false` leaf carries the innermost member refusal; it counts as a cause even though the
  // wrapper at the same location names it in prose.
  const causes = independent.filter(({ unit }) => !PASS_THROUGH_KEYWORDS.has(unit.keyword));
  const causeLocations = indexCauseLocations(causes);
  const kept = independent.filter((entry) => {
    noteCascadeCollapseVisit();
    const { unit, at } = entry;
    const key = locationKey(at);
    if (PASS_THROUGH_KEYWORDS.has(unit.keyword)) {
      return !causeLocations.atOrBeneath.has(key);
    }
    // A `false` leaf is redundant once another cause sits beside it or any reason — another
    // `false` included — sits beneath it. Union rejection already removed the leaves of a
    // branch the instance could not belong to.
    if (unit.keyword === 'false') {
      const beside = causeLocations.nonFalseAt.has(key);
      const beneath = causeLocations.strictlyBeneath.has(key);
      if (beside || beneath) return false;
      const rawMember = at[at.length - 1];
      if (rawMember !== undefined) {
        const parentKey = parentLocationKey(at);
        if (declaredByFailingProperties.get(parentKey)?.has(rawMember)) {
          const wrapper = findMemberWrapper(wrappers, parentKey, rawMember);
          // `findMemberWrapper` prefers a specific wrapper over `unevaluatedProperties`,
          // distinguishing a cascade from a genuine `properties: false` member refusal.
          if (wrapper?.keyword === 'unevaluatedProperties') return false;
        }
      }
      return true;
    }
    return true;
  });
  return kept.map(({ unit, at }) => causeOf(unit, at, wrappers, schema));
}

/**
 * The cause locations the kept reasons are decided against, indexed once per collapse.
 *
 * Three questions are asked of the cause list for every reason a collapse keeps: whether a
 * cause sits at or beneath a location, whether one sits strictly beneath it, and whether a
 * cause that is not a `false` leaf shares it. Answering them from three sets is what keeps one
 * wide failure linear in its reasons rather than quadratic.
 */
function indexCauseLocations(causes: readonly LocatedError[]): {
  readonly atOrBeneath: ReadonlySet<string>;
  readonly strictlyBeneath: ReadonlySet<string>;
  readonly nonFalseAt: ReadonlySet<string>;
} {
  const atOrBeneath = new Set<string>();
  const strictlyBeneath = new Set<string>();
  const nonFalseAt = new Set<string>();
  for (const cause of causes) {
    noteCascadeCollapseVisit();
    const at = cause.at;
    for (let length = 0; length <= at.length; length += 1) {
      const key = locationKey(at.slice(0, length));
      atOrBeneath.add(key);
      if (length < at.length) strictlyBeneath.add(key);
    }
    if (cause.unit.keyword !== 'false') nonFalseAt.add(locationKey(at));
  }
  return { atOrBeneath, strictlyBeneath, nonFalseAt };
}

/**
 * The reasons to report for a document the validator refused.
 *
 * The deepest reason is never a pass-through wrapper: a wrapper is emitted only alongside the
 * child that caused it, and a `false` leaf is a cause. A refusal therefore always leaves at
 * least one reason, which is asserted rather than papered over with the raw list.
 */
export function collapseValidatorErrors(
  errors: readonly OutputUnit[],
  schema: Schema = SCHEMA_V1,
): readonly OutputUnit[] {
  const collapsed = collapseCascade(errors, schema);
  if (collapsed.length === 0) {
    throw new Error('the metaschema refused a document without naming a reason');
  }
  return collapsed;
}
