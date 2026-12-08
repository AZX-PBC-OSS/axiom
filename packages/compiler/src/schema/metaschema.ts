import { isRecord } from '@azx-pbc/axiom-runtime';
import { Validator } from '@cfworker/json-schema';
import type { OutputUnit, Schema } from '@cfworker/json-schema';
import { documentPath, documentSegments } from '../document-path.js';
import { closestNames } from '../expr/suggest.js';
import {
  MAX_DIAGNOSTIC_LABEL_CODE_POINTS,
  truncateCodePoints,
} from '../expr/values/code-points.js';
import { collapseValidatorErrors } from './collapse.js';
import type { SchemaDiagnostic } from './diagnostic.js';
import { refusedMemberDetail, refusedMembersDetail, refusalOwnerOf } from './member-wording.js';
import { IDENTIFIER_PATTERN, metaschemaAt, pointerSegments } from './pointer.js';
import { noteMetaschemaValidation } from './measurement.js';
import { SCENARIOS_V1, SCHEMA_V1 } from './schema-v1.generated.js';

/**
 * The metaschema validator. `shortCircuit: false` reports every failing keyword instead of
 * stopping at the first, which is what makes a compile diagnostic list useful to an author.
 */
const schemaValidator: Validator = new Validator(SCHEMA_V1, '2020-12', false);

/**
 * The same metaschema, stopped at the first failing keyword. `metaschemaErrors` reaches for
 * it only when the exhaustive walk gives out, and only to name that first keyword.
 */
const firstFailureValidator: Validator = new Validator(SCHEMA_V1, '2020-12', true);

/** The scenario-suite contract, read the same way: every reason, then the first as a fallback. */
const scenarioValidator: Validator = new Validator(SCENARIOS_V1, '2020-12', false);
const firstScenarioValidator: Validator = new Validator(SCENARIOS_V1, '2020-12', true);

/**
 * Every reason the metaschema gives, or none when it accepts the document.
 *
 * The exhaustive walk is the useful one — an author fixes a document in one pass — but the
 * library accumulates each nested result with `errors.push(...result.errors)`, so error
 * volume, not document depth, is what ends it: one member name outside the closed
 * `wireValue` object grammar, restated across every element of a wide vector, fails all
 * eleven branches of that union for each element, and past roughly a hundred thousand
 * reasons the spread reaches V8's argument limit and `validate()` raises `RangeError`
 * instead of returning a verdict. A document like that is walked again with
 * `shortCircuit: true`, which stops at the first failing keyword: the author reads the one
 * reason to fix rather than a run that names none.
 */
export function metaschemaErrors(document: unknown): readonly OutputUnit[] {
  return validatorErrors(schemaValidator, firstFailureValidator, SCHEMA_V1, document);
}

/** Every reason the scenario-suite metaschema gives, or none when it accepts the document. */
export function scenarioMetaschemaErrors(document: unknown): readonly OutputUnit[] {
  return validatorErrors(scenarioValidator, firstScenarioValidator, SCENARIOS_V1, document);
}

/**
 * Every reason one metaschema gives, from the exhaustive walk, falling back to the first
 * failing keyword when the exhaustive walk runs out of stack on a wide document.
 */
function validatorErrors(
  exhaustive: Validator,
  first: Validator,
  schema: Schema,
  document: unknown,
): readonly OutputUnit[] {
  noteMetaschemaValidation();
  try {
    const validation = exhaustive.validate(document);
    return validation.valid ? [] : collapseValidatorErrors(validation.errors, schema);
  } catch (cause) {
    if (!(cause instanceof RangeError)) throw cause;
    const stopped = first.validate(document);
    // Two walks of one schema disagreeing about validity is not something to paper over, so
    // the original cause stands and a caller reports that the check could not complete.
    if (stopped.valid) throw cause;
    return collapseValidatorErrors(stopped.errors, schema);
  }
}

/** The root members the closed metaschema admits, scored for a "did you mean?" suggestion. */
const ROOT_MEMBERS: readonly string[] = Object.keys(SCHEMA_V1.properties ?? {});

/**
 * The nearest root members an unknown top-level member probably meant.
 *
 * The closed metaschema refuses an undeclared member as `unevaluatedProperties`, whose message
 * names the property but not the vocabulary it missed. `field` for `fields` is the first typo a
 * document usually has, so the same nearest-name score the identifier checks use is applied to
 * the root's own member names. Only the document root is scored: a member inside a field is not
 * a root member, and offering `context` for `extra` would be a worse hint than none.
 */
function rootMemberSuggestions(error: OutputUnit): readonly string[] {
  if (error.keyword !== 'unevaluatedProperties') return [];
  const segments = pointerSegments(error.instanceLocation);
  if (segments.length !== 1) return [];
  const [member] = segments;
  if (member === undefined) return [];
  return closestNames(member, ROOT_MEMBERS);
}

/**
 * The instance node one validator instance location names, or `undefined` when the location
 * names none. The location is the RFC 6901 pointer the validator reports, so its tokens are
 * literal member names and array indices.
 */
function instanceAt(document: unknown, location: string): unknown {
  return valueAt(document, pointerSegments(location));
}

/** The node one pointer's segments name, walking the document from its root. */
function valueAt(document: unknown, segments: readonly string[]): unknown {
  let current: unknown = document;
  for (const segment of segments) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = Reflect.get(current, segment);
  }
  return current;
}

/** The member names a `required` refusal states, or `[]` when the keyword's schema states none. */
function requiredNames(error: OutputUnit): readonly string[] {
  const required = metaschemaAt(error.keywordLocation);
  return Array.isArray(required)
    ? required.filter((name): name is string => typeof name === 'string')
    : [];
}

/** The required members of the refused object that the instance does not declare. */
function missingMembers(error: OutputUnit, document: unknown): readonly string[] {
  const instance = instanceAt(document, error.instanceLocation);
  if (!isRecord(instance)) return [];
  return requiredNames(error).filter((name) => !Object.hasOwn(instance, name));
}

/** One name as the report spells it: in backticks, so it reads as the member it is. */
function quoted(name: string): string {
  return `\`${name}\``;
}

/**
 * A `required` refusal in the terms an author acts on.
 *
 * The validator says `Instance does not have required property "fields"`, which names the
 * keyword rather than the repair and leaves an author to work out which object was meant. The
 * metaschema states the required member names at the keyword location, and the instance names
 * the members it does have, so the report can say exactly which member is missing and, at the
 * document root, which undeclared member is probably the misspelling: `field` for `fields` is
 * the first mistake a document usually has. A refusal whose members cannot be read that way
 * keeps the validator's own wording rather than guessing.
 */
function requiredDetail(error: OutputUnit, document: unknown): string {
  const missing = missingMembers(error, document);
  if (missing.length === 0) return `${error.keyword}: ${error.error}`;
  const names = missing.map(quoted).join(' and ');
  const instance = instanceAt(document, error.instanceLocation);
  const atRoot = pointerSegments(error.instanceLocation).length === 0 && isRecord(instance);
  if (!atRoot) return `the object must declare the required member ${names}`;
  const undeclared = Object.keys(instance).filter((member) => !ROOT_MEMBERS.includes(member));
  const nearest = [...new Set(missing.flatMap((name) => closestNames(name, undeclared)))];
  if (nearest.length === 0) return `the document must declare the required root member ${names}`;
  const spelled = nearest.map(quoted).join(' or ');
  return `the document must declare the required root member ${names}; ${spelled} ${
    nearest.length === 1 ? 'is not a root member' : 'are not root members'
  } — probably the spelling meant`;
}

/**
 * An `enum` refusal in the terms an author acts on.
 *
 * The validator says only that the value matched no member of the list, which for a misspelt
 * control (`txt` for `text`) leaves the author to read twenty-odd names. The admitted names
 * come from the metaschema at the keyword location, so the same nearest-name score the
 * identifier checks use names the likely spelling; a value with no near miss keeps the full
 * list, because then the list *is* the fact an author needs.
 */
function enumRefusal(
  error: OutputUnit,
  document: unknown,
): { readonly detail: string; readonly suggestions: readonly string[] } {
  const admitted = metaschemaAt(error.keywordLocation);
  const values = Array.isArray(admitted)
    ? admitted.filter((value): value is string => typeof value === 'string')
    : [];
  const value = instanceAt(document, error.instanceLocation);
  if (values.length === 0 || typeof value !== 'string') {
    return { detail: `${error.keyword}: ${error.error}`, suggestions: [] };
  }
  const suggestions = closestNames(value, values);
  const label = quoted(truncateCodePoints(value, MAX_DIAGNOSTIC_LABEL_CODE_POINTS));
  if (suggestions.length === 0) {
    return {
      detail: `${label} is not one of the values this member admits; it admits ${values.map(quoted).join(', ')}`,
      suggestions,
    };
  }
  return {
    detail: `${label} is not one of the values this member admits; did you mean ${suggestions.map(quoted).join(' or ')}?`,
    suggestions,
  };
}

/**
 * The sentence a member the closed field definition refuses earns.
 *
 * A member is refused by a `false` subschema reported at the member itself, so the declaration
 * is the instance one step above. When the collapse carried the wrapper's keyword location the
 * schema there names the member's `false` subschema; that check keeps an unknown member of a
 * closed object (which the same `properties` keyword reports) from being described as a
 * declaration member. Without a wrapper — the `false` leaf on its own — the declaration and the
 * member still name the refusal, so the sentence is produced all the same.
 */
function refusedFalseMember(
  error: OutputUnit,
  document: unknown,
  requireFalseSubschema: boolean,
): string | undefined {
  const segments = pointerSegments(error.instanceLocation);
  const member = segments[segments.length - 1];
  if (member === undefined) return undefined;
  if (requireFalseSubschema) {
    const properties = metaschemaAt(error.keywordLocation);
    if (!isRecord(properties) || Reflect.get(properties, member) !== false) return undefined;
  }
  const owner = refusalOwnerOf(valueAt(document, segments.slice(0, -1)));
  return owner === undefined ? undefined : refusedMemberDetail(member, owner);
}

/**
 * The sentence a `not` clause earns: the members whose presence the clause refuses, named on the
 * declaration that carries them. The clause's own schema states those members, so the message
 * names exactly what the metaschema refused rather than guessing from the document.
 */
function refusedNotMembers(error: OutputUnit, document: unknown): string | undefined {
  const clause = metaschemaAt(error.keywordLocation);
  if (!isRecord(clause)) return undefined;
  const required = clause['required'];
  if (!Array.isArray(required)) return undefined;
  const members = required.filter((member): member is string => typeof member === 'string');
  const owner = refusalOwnerOf(instanceAt(document, error.instanceLocation));
  return owner === undefined ? undefined : refusedMembersDetail(members, owner);
}

/** The first double-quoted name in a validator message. */
function firstQuotedName(error: OutputUnit): string | undefined {
  return /"([^"]*)"/.exec(error.error)?.[1];
}

/** The two raw numbers a relation-shaped validator message states, in order. */
function relationPair(error: OutputUnit, relation: string): readonly [string, string] | undefined {
  const match = new RegExp(`^(.*) ${relation} (.*)\\.$`).exec(error.error);
  const left = match?.[1];
  const right = match?.[2];
  return left === undefined || right === undefined ? undefined : [left, right];
}

/** The two raw counts an item or length message states, in order. */
function countPair(error: OutputUnit, relation: '<' | '>'): readonly [string, string] | undefined {
  const match = new RegExp(`\\((\\d+) ${relation} (\\d+)\\)`).exec(error.error);
  const left = match?.[1];
  const right = match?.[2];
  return left === undefined || right === undefined ? undefined : [left, right];
}

/** The member a closed object refused, from the message or the instance path that names it. */
function refusedMemberName(error: OutputUnit): string | undefined {
  const quoted = firstQuotedName(error);
  if (quoted !== undefined) return quoted;
  const segments = pointerSegments(error.instanceLocation);
  return segments[segments.length - 1];
}

/** One JSON type name in the prose a form author reads. */
function typeProse(type: string): string {
  switch (type) {
    case 'string':
      return 'text';
    case 'integer':
      return 'an integer';
    case 'number':
      return 'a number';
    case 'boolean':
      return 'a boolean';
    case 'object':
      return 'an object';
    case 'array':
      return 'a list';
    case 'null':
      return 'null';
    default:
      return `a ${type}`;
  }
}

/** The plural noun a list count takes. */
function entryWord(count: string): string {
  return count === '1' ? 'entry' : 'entries';
}

/**
 * The actionable rendering of one validator refusal, and the suggestions the structure carries
 * beside it. The keywords whose validator wording names no member or no repair are restated as
 * the sentence a form author acts on; `keyword` and `path` stay unchanged, so a tool branching
 * on the structured answer is unaffected. A keyword with no plain sentence keeps the
 * validator's wording (`multipleOf`, `format`, `minProperties`, `maxProperties`, `contains`,
 * `allOf`, `if`, `propertyNames` and the item wrappers).
 */
function describeRefusal(
  error: OutputUnit,
  document: unknown,
): { readonly detail: string; readonly suggestions: readonly string[] } {
  switch (error.keyword) {
    case 'required':
      return { detail: requiredDetail(error, document), suggestions: [] };
    case 'enum':
      return enumRefusal(error, document);
    case 'false': {
      const detail = refusedFalseMember(error, document, false);
      return detail === undefined
        ? { detail: `${error.keyword}: ${error.error}`, suggestions: [] }
        : { detail, suggestions: [] };
    }
    case 'properties': {
      const detail = refusedFalseMember(error, document, true);
      return detail === undefined
        ? { detail: `${error.keyword}: ${error.error}`, suggestions: [] }
        : { detail, suggestions: [] };
    }
    case 'not': {
      const detail = refusedNotMembers(error, document);
      return detail === undefined
        ? { detail: `${error.keyword}: ${error.error}`, suggestions: [] }
        : { detail, suggestions: [] };
    }
    case 'unevaluatedProperties':
    case 'additionalProperties': {
      const member = refusedMemberName(error);
      return {
        detail:
          member === undefined
            ? `${error.keyword}: ${error.error}`
            : `${quoted(truncateCodePoints(member, MAX_DIAGNOSTIC_LABEL_CODE_POINTS))} is not a member of this object; remove it or use an admitted member.`,
        suggestions: rootMemberSuggestions(error),
      };
    }
    case 'minItems': {
      const pair = countPair(error, '<');
      return {
        detail:
          pair === undefined
            ? `${error.keyword}: ${error.error}`
            : `the list needs at least ${pair[1]} ${entryWord(pair[1])}; it holds ${pair[0]}.`,
        suggestions: [],
      };
    }
    case 'maxItems': {
      const pair = countPair(error, '>');
      return {
        detail:
          pair === undefined
            ? `${error.keyword}: ${error.error}`
            : `the list needs at most ${pair[1]} ${entryWord(pair[1])}; it holds ${pair[0]}.`,
        suggestions: [],
      };
    }
    case 'minLength': {
      const pair = countPair(error, '<');
      return {
        detail:
          pair === undefined
            ? `${error.keyword}: ${error.error}`
            : `the text has ${pair[0]} characters; the minimum is ${pair[1]}.`,
        suggestions: [],
      };
    }
    case 'maxLength': {
      const pair = countPair(error, '>');
      return {
        detail:
          pair === undefined
            ? `${error.keyword}: ${error.error}`
            : `the text has ${pair[0]} characters; the maximum is ${pair[1]}.`,
        suggestions: [],
      };
    }
    case 'minimum': {
      const pair = relationPair(error, 'is less than');
      return {
        detail:
          pair === undefined
            ? `${error.keyword}: ${error.error}`
            : `the value is ${pair[0]}; the smallest admitted value is ${pair[1]}.`,
        suggestions: [],
      };
    }
    case 'exclusiveMinimum': {
      const pair = relationPair(error, 'is less than');
      return {
        detail:
          pair === undefined
            ? `${error.keyword}: ${error.error}`
            : `the value is ${pair[0]}; it must be greater than ${pair[1]}.`,
        suggestions: [],
      };
    }
    case 'maximum': {
      const pair = relationPair(error, 'is greater than');
      return {
        detail:
          pair === undefined
            ? `${error.keyword}: ${error.error}`
            : `the value is ${pair[0]}; the largest admitted value is ${pair[1]}.`,
        suggestions: [],
      };
    }
    case 'exclusiveMaximum': {
      const pair = relationPair(error, 'is greater than or equal to');
      return {
        detail:
          pair === undefined
            ? `${error.keyword}: ${error.error}`
            : `the value is ${pair[0]}; it must be less than ${pair[1]}.`,
        suggestions: [],
      };
    }
    case 'uniqueItems': {
      const match = /indexes (\d+) and (\d+)/.exec(error.error);
      const first = match?.[1];
      const second = match?.[2];
      return {
        detail:
          first === undefined || second === undefined
            ? `${error.keyword}: ${error.error}`
            : `two entries hold the same value, at positions ${String(Number(first) + 1)} and ${String(Number(second) + 1)}.`,
        suggestions: [],
      };
    }
    case 'type': {
      const actual = /^Instance type "([^"]*)"/.exec(error.error)?.[1];
      const expectedText = /Expected (".*")\.$/.exec(error.error)?.[1];
      const expected = expectedText?.matchAll(/"([^"]*)"/g) ?? [];
      const admitted = [...expected].flatMap((match) => (match[1] === undefined ? [] : [match[1]]));
      return {
        detail:
          actual === undefined || admitted.length === 0
            ? `${error.keyword}: ${error.error}`
            : `this member holds ${admitted.map(typeProse).join(' or ')}; the document states ${typeProse(actual)}.`,
        suggestions: [],
      };
    }
    case 'const': {
      const value = /^Instance does not match (.*)\.$/.exec(error.error)?.[1];
      return {
        detail:
          value === undefined
            ? `${error.keyword}: ${error.error}`
            : `this member must be ${value}.`,
        suggestions: [],
      };
    }
    case 'pattern': {
      const detail =
        metaschemaAt(error.keywordLocation) === IDENTIFIER_PATTERN
          ? `the text must match ${IDENTIFIER_PATTERN} — a lower-case identifier: a letter first, then lower-case letters, digits or underscores`
          : 'the text must match the declared pattern.';
      return { detail, suggestions: [] };
    }
    case 'anyOf':
      return {
        detail:
          'this member matches none of the admitted forms; remove it, or write the form the schema names here',
        suggestions: [],
      };
    case 'oneOf': {
      const matches = /\((\d+) matches?\)/.exec(error.error)?.[1];
      return {
        detail:
          matches === undefined || Number(matches) === 0
            ? 'this member matches none of the admitted forms; it must match exactly one.'
            : `this member matches ${matches} admitted forms; it must match exactly one.`,
        suggestions: [],
      };
    }
    case 'dependentRequired': {
      const match = /^Instance has "([^"]*)" but does not have "([^"]*)"\.$/.exec(error.error);
      const declared = match?.[1];
      const dependent = match?.[2];
      return {
        detail:
          declared === undefined || dependent === undefined
            ? `${error.keyword}: ${error.error}`
            : `the object declares ${quoted(declared)}, so it must also declare ${quoted(dependent)}.`,
        suggestions: [],
      };
    }
    default:
      return {
        detail: `${error.keyword}: ${error.error}`,
        suggestions: rootMemberSuggestions(error),
      };
  }
}

export function validatorDiagnostic(error: OutputUnit, document: unknown): SchemaDiagnostic {
  const refusal = describeRefusal(error, document);
  return {
    code: 'SCHEMA_INVALID',
    path: documentPath(error.instanceLocation, document),
    detail: refusal.detail,
    keyword: error.keyword,
    schemaPath: pointerSegments(error.keywordLocation).map(numericSegment),
    // The same steps `path` renders, resolved against the document, so an editor and a
    // reader of the prose location never disagree about which member or element is meant.
    instancePath: [...documentSegments(error.instanceLocation, document)],
    // The identifier grammar is the one bound an author can satisfy by rewriting the value,
    // so the required form travels as structure rather than only inside the prose.
    ...(error.keyword === 'pattern' && metaschemaAt(error.keywordLocation) === IDENTIFIER_PATTERN
      ? { expected: IDENTIFIER_PATTERN }
      : {}),
    ...(refusal.suggestions.length === 0 ? {} : { suggestions: refusal.suggestions }),
  };
}

/** A pointer token that is a JavaScript array index, so an index is reported as a number. */
function numericSegment(segment: string): string | number {
  return /^\d+$/.test(segment) ? Number(segment) : segment;
}
