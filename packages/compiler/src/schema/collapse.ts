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
 *   in prose, so it survives as the cause and the wrapper is dropped.
 */
import type { OutputUnit, Schema } from '@cfworker/json-schema';
import { truncateCodePoints } from '../expr/values/code-points.js';
import { IDENTIFIER_PATTERN, metaschemaAt } from './pointer.js';
import { SCHEMA_V1 } from './schema-v1.generated.js';
import type { LocatedError } from './located.js';
import { isPrefix, locate, locationKey, memberIndex, sameLocation } from './located.js';
import { applyUnionDecisions, decideUnions } from './unions.js';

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

/**
 * Whether an error is the validator walking a `propertyNames` schema. Its instance location is
 * the property-name string appended to the container, which is not a node in the document: the
 * container is the only location a caller can underline or repair.
 */
function isPropertyNameChild(child: LocatedError, owners: readonly LocatedError[]): boolean {
  return owners.some(
    (owner) =>
      child.at.length === owner.at.length + 1 &&
      sameLocation(child.at.slice(0, -1), owner.at) &&
      child.unit.keywordLocation.startsWith(`${owner.unit.keywordLocation}/`),
  );
}

const MAX_PROPERTY_LABEL_CODE_POINTS = 64;
const PROPERTY_NAME_PREFIX = 'Property name "';
const PROPERTY_NAME_SUFFIX = '" does not match schema.';

function extractPropertyName(error: string): string | undefined {
  if (!error.startsWith(PROPERTY_NAME_PREFIX) || !error.endsWith(PROPERTY_NAME_SUFFIX)) {
    return undefined;
  }
  return error.slice(PROPERTY_NAME_PREFIX.length, error.length - PROPERTY_NAME_SUFFIX.length);
}

function boundedPropertyNameError(error: string, rawName: string | undefined): string {
  if (rawName === undefined) return error;
  const bounded = truncateCodePoints(rawName, MAX_PROPERTY_LABEL_CODE_POINTS);
  if (bounded === rawName) return error;
  return `${PROPERTY_NAME_PREFIX}${bounded}${PROPERTY_NAME_SUFFIX}`;
}

/**
 * Every reason with each `propertyNames` child folded into its container: the container is
 * kept, with the child's own refusal appended so the message still names what the name missed,
 * and the property-name location is dropped.
 */
function foldPropertyNames(
  located: readonly LocatedError[],
  members: ReadonlyMap<string, readonly OutputUnit[]>,
  schema: Schema,
): readonly LocatedError[] {
  const owners = located.filter(({ unit }) => unit.keyword === 'propertyNames');
  if (owners.length === 0) return located;
  return located.flatMap((entry) => {
    if (isPropertyNameChild(entry, owners)) return [];
    if (entry.unit.keyword !== 'propertyNames') return [entry];
    const rawName = extractPropertyName(entry.unit.error);
    const ownerError = boundedPropertyNameError(entry.unit.error, rawName);
    const children = located.filter((candidate) => isPropertyNameChild(candidate, [entry]));
    const matchedByName =
      rawName === undefined
        ? children
        : children.filter((candidate) => candidate.at[candidate.at.length - 1] === rawName);
    const candidates = matchedByName.length > 0 ? matchedByName : children;
    const child =
      candidates.find((candidate) => !PASS_THROUGH_KEYWORDS.has(candidate.unit.keyword)) ??
      candidates[0];
    if (child === undefined) {
      return [{ unit: { ...entry.unit, error: ownerError }, at: entry.at }];
    }
    const childCause = causeOf(child.unit, child.at, members, schema);
    return [
      {
        unit: { ...entry.unit, error: `${ownerError} ${childCause.error}` },
        at: entry.at,
      },
    ];
  });
}

/**
 * The concrete cause of one collapsed error, in the terms the author has to act on. A
 * `pattern` failure names the grammar it missed rather than restating that it missed one,
 * and a member a closed shape refused is reported at the member, not only at its container.
 */
function causeOf(
  unit: OutputUnit,
  at: readonly string[],
  members: ReadonlyMap<string, readonly OutputUnit[]>,
  schema: Schema,
): OutputUnit {
  if (unit.keyword === 'pattern') {
    // The keyword location points at the pattern itself, so the bound is the value there.
    if (metaschemaAt(unit.keywordLocation, schema) === IDENTIFIER_PATTERN) {
      return {
        ...unit,
        error: `the value must match ${IDENTIFIER_PATTERN} — a lower-case identifier: a letter first, then lower-case letters, digits or underscores`,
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
  // The validator quotes the member's own spelling, not its JSON escape, so the name is
  // matched as it appears in the document (`Property "extra" does not match …`).
  const rawMember = at[at.length - 1] ?? '';
  const member = `"${rawMember}"`;
  const container = members
    .get(locationKey(at.slice(0, -1)))
    ?.find((candidate) => candidate.error.includes(member));
  if (container === undefined) return unit;
  const boundedMember = truncateCodePoints(rawMember, MAX_PROPERTY_LABEL_CODE_POINTS);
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
  const adjusted = foldPropertyNames(located, members, schema);
  const decisions = decideUnions(adjusted, schema);
  const independent = applyUnionDecisions(adjusted, decisions);
  // A `false` leaf carries the innermost member refusal; it counts as a cause even though the
  // wrapper at the same location names it in prose.
  const causes = independent.filter(({ unit }) => !PASS_THROUGH_KEYWORDS.has(unit.keyword));
  const kept = independent.filter((entry) => {
    const { unit, at } = entry;
    if (PASS_THROUGH_KEYWORDS.has(unit.keyword)) {
      return !causes.some((cause) => isPrefix(at, cause.at));
    }
    // A `false` leaf is redundant once another cause sits beside it or any reason — another
    // `false` included — sits beneath it. Union rejection already removed the leaves of a
    // branch the instance could not belong to.
    if (unit.keyword === 'false') {
      const beside = causes.some(
        (cause) => cause !== entry && cause.unit.keyword !== 'false' && sameLocation(at, cause.at),
      );
      const beneath = causes.some(
        (cause) => cause !== entry && isPrefix(at, cause.at) && !sameLocation(at, cause.at),
      );
      return !beside && !beneath;
    }
    return true;
  });
  return kept.map(({ unit, at }) => causeOf(unit, at, members, schema));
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
