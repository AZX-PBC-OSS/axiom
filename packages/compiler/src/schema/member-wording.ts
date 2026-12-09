import { isRecord } from '@azx-pbc/axiom-runtime';
import { indefiniteArticle } from '../article.js';
import { boundedDiagnosticLabel } from '../expr/values/code-points.js';
import { VALUE_BOUND_KIND_BY_PRIMITIVE, valueBoundKindOf } from './domains.js';

/**
 * The wording a refused field member earns, in the terms an author acts on.
 *
 * The closed `field` definition refuses a member either through a `false` subschema at the
 * member (`"else": { "properties": { "minItems": false } }`) or through a `not` clause that
 * admits no member at all (`"else": { "not": { "required": ["covers"] } }`). Both arrive at the
 * validator as a keyword with no repair in it — `False boolean schema.` and `Instance matched
 * "not" schema.` — so the one table here states what each member means, why this field cannot
 * carry it, and where it is admitted instead.
 *
 * A table keyed by member rather than by clause is deliberate: the same member is refused by
 * several clauses (a `minimumMessageKey` with no `minimum`, and one on a primitive that admits
 * no `minimum`), and the sentence an author needs is about the member, not about which `allOf`
 * index happened to fire. A test walks the published metaschema and fails when a member it
 * refuses by `false` has no row here, so this table cannot fall behind the contract.
 */

/** The bounded primitives phrased as a backticked list, derived from `VALUE_BOUND_KIND_BY_PRIMITIVE`. */
const BOUNDED_PRIMITIVE_LIST: string = (() => {
  const names = Object.entries(VALUE_BOUND_KIND_BY_PRIMITIVE)
    .filter(([, kind]) => kind !== 'none')
    .map(([primitive]) => `\`${primitive}\``);
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} or ${names[names.length - 1] ?? ''}`;
})();

/** The object a refused member was written on, as the sentence about it needs it. */
export interface RefusalOwner {
  readonly primitive: string;
  /** Absent on an item declaration or context root. */
  readonly fieldId?: string;
  /** Present on a context root, which is named by its dotted path rather than a fieldId. */
  readonly contextPath?: string;
  /** Whether the declaration states `member`, so a companion's absence is a fact. */
  readonly declares: (member: string) => boolean;
}

/** What one refused member states, and the repair that is admitted where it belongs. */
interface FieldMemberWording {
  /** What the member states, phrased to follow the member name. */
  readonly purpose: string;
  /** Where the same fact is admitted, or the companion the member needs. */
  readonly instead: (owner: RefusalOwner) => string;
}

/** A pair of members that are each admitted alone but never together. */
interface MemberPairWording {
  readonly members: readonly [string, string];
  readonly detail: (owner: RefusalOwner) => string;
}

/**
 * The members the `field` definition refuses, and the sentence each refusal states.
 *
 * The rows cover both refusal mechanisms: a member refused by `false` on a primitive that does
 * not admit it, and a member refused by `not` on a kind of field that has no use for it.
 */
const FIELD_MEMBER_WORDING: Readonly<Record<string, FieldMemberWording>> = {
  currency: {
    purpose:
      'it states the currency a `money` value is denominated in, and this field holds no money',
    instead: () => 'declare `currency` and `scale` together on a `money` field',
  },
  scale: {
    purpose: 'it states the minor-unit digits of a `money` value, and this field holds no money',
    instead: () => 'declare `currency` and `scale` together on a `money` field',
  },
  units: {
    purpose:
      'it states the unit domain of a `quantity` declaration, and this declaration holds no quantity',
    instead: () => 'declare `units` on a `quantity` field or item',
  },
  unit: {
    purpose:
      'it states the unit of a `duration` declaration, and this declaration holds no duration',
    instead: () => 'declare `unit` on a `duration` field or item',
  },
  step: {
    purpose:
      'it states the increment a number control advances by, and this declaration renders no number increment',
    instead: () => 'declare `step` on an `integer` or `decimal` field',
  },
  minItems: {
    purpose: 'it counts entries, and this field holds one value',
    instead: (owner) =>
      valueBoundKindOf(owner.primitive) !== 'none'
        ? 'did you mean `minimum`?'
        : owner.primitive === 'string'
          ? 'did you mean `minLength`?'
          : 'declare the count on an `array` field',
  },
  maxItems: {
    purpose: 'it counts entries, and this field holds one value',
    instead: (owner) =>
      valueBoundKindOf(owner.primitive) !== 'none'
        ? 'did you mean `maximum`?'
        : owner.primitive === 'string'
          ? 'did you mean `maxLength`?'
          : 'declare the count on an `array` field',
  },
  minimum: {
    purpose: 'it bounds one numeric, quantity or temporal value',
    instead: (owner) =>
      owner.primitive === 'array'
        ? 'did you mean `minItems`?'
        : owner.primitive === 'string'
          ? 'did you mean `minLength`?'
          : `declare \`minimum\` on an ${BOUNDED_PRIMITIVE_LIST} field`,
  },
  maximum: {
    purpose: 'it bounds one numeric, quantity or temporal value',
    instead: (owner) =>
      owner.primitive === 'array'
        ? 'did you mean `maxItems`?'
        : owner.primitive === 'string'
          ? 'did you mean `maxLength`?'
          : `declare \`maximum\` on an ${BOUNDED_PRIMITIVE_LIST} field`,
  },
  minimumMessageKey: {
    purpose: 'it names the sentence a `minimum` bound states',
    instead: (owner) =>
      owner.declares('minimum')
        ? 'remove `minimumMessageKey`, because this primitive admits no `minimum`'
        : 'declare `minimum` with it, or remove `minimumMessageKey`',
  },
  maximumMessageKey: {
    purpose: 'it names the sentence a `maximum` bound states',
    instead: (owner) =>
      owner.declares('maximum')
        ? 'remove `maximumMessageKey`, because this primitive admits no `maximum`'
        : 'declare `maximum` with it, or remove `maximumMessageKey`',
  },
  minLength: {
    purpose: 'it counts the characters of a `string`, and this field holds no text',
    instead: (owner) =>
      owner.primitive === 'array'
        ? 'did you mean `minItems`?'
        : 'declare `minLength` on a `string` field',
  },
  maxLength: {
    purpose: 'it counts the characters of a `string`, and this field holds no text',
    instead: (owner) =>
      owner.primitive === 'array'
        ? 'did you mean `maxItems`?'
        : 'declare `maxLength` on a `string` field',
  },
  minLengthMessageKey: {
    purpose: 'it names the sentence a `minLength` bound states',
    instead: (owner) =>
      owner.declares('minLength')
        ? 'remove `minLengthMessageKey`, because this primitive admits no `minLength`'
        : 'declare `minLength` with it, or remove `minLengthMessageKey`',
  },
  maxLengthMessageKey: {
    purpose: 'it names the sentence a `maxLength` bound states',
    instead: (owner) =>
      owner.declares('maxLength')
        ? 'remove `maxLengthMessageKey`, because this primitive admits no `maxLength`'
        : 'declare `maxLength` with it, or remove `maxLengthMessageKey`',
  },
  maxScale: {
    purpose: 'it bounds the fractional digits a `decimal` value carries',
    instead: (owner) =>
      owner.primitive === 'money' || owner.primitive === 'quantity'
        ? 'state `scale` on the `money` or `quantity` field'
        : owner.primitive === 'integer'
          ? 'use a `decimal` field when a fraction is needed'
          : 'declare `maxScale` on a `decimal` field',
  },
  maxScaleMessageKey: {
    purpose: 'it names the sentence an over-scale `decimal` value states',
    instead: (owner) =>
      owner.declares('maxScale')
        ? 'remove `maxScaleMessageKey`, because this primitive admits no `maxScale`'
        : 'declare `maxScale` with it, or remove `maxScaleMessageKey`',
  },
  requiredMessageKey: {
    purpose: 'it names the sentence a missing required value states',
    instead: () =>
      'declare `required: true` or `requiredWhen` with it, or remove `requiredMessageKey`',
  },
  requiredTestCases: {
    purpose:
      'it is the evidence for the rule `required` compiles, and this field states no requirement',
    instead: () =>
      'declare `required: true` or `requiredWhen` with it, or remove `requiredTestCases`',
  },
  visibleWhenTestCases: {
    purpose:
      'it is the evidence for the rule `visibleWhen` compiles, and this field states no `visibleWhen`',
    instead: () => 'declare `visibleWhen` with it, or remove `visibleWhenTestCases`',
  },
  minimumTestCases: {
    purpose:
      'it is the evidence for the rule `minimum` compiles, and this field declares no `minimum`',
    instead: () => 'declare `minimum` with it, or remove `minimumTestCases`',
  },
  maximumTestCases: {
    purpose:
      'it is the evidence for the rule `maximum` compiles, and this field declares no `maximum`',
    instead: () => 'declare `maximum` with it, or remove `maximumTestCases`',
  },
  minLengthTestCases: {
    purpose:
      'it is the evidence for the rule `minLength` compiles, and this field declares no `minLength`',
    instead: () => 'declare `minLength` with it, or remove `minLengthTestCases`',
  },
  maxLengthTestCases: {
    purpose:
      'it is the evidence for the rule `maxLength` compiles, and this field declares no `maxLength`',
    instead: () => 'declare `maxLength` with it, or remove `maxLengthTestCases`',
  },
  fields: {
    purpose: 'it declares the members of a `record` or `array`, and this field is neither',
    instead: () => 'declare `fields` on a `record` or `array` field',
  },
  items: {
    purpose:
      'it declares the element domain of a scalar or attachment `array`, and this field is not one',
    instead: () => 'declare `items` on an `array` field',
  },
  rowKey: {
    purpose: 'it identifies the rows of an `array`, and this field holds one value',
    instead: () => 'declare `rowKey` on the `array` field',
  },
  control: {
    purpose: 'a `record` renders its declared members, so it offers no control',
    instead: () => 'declare `control` on a scalar or array field',
  },
  options: {
    purpose:
      'it declares a closed code domain for a `string`, `integer`, `boolean`, `duration` or scalar `array` field',
    instead: () => 'declare `options` on one of those fields',
  },
  optionSource: {
    purpose:
      'it names a host or cross-field option domain for a `string`, `integer`, `timeslot` or scalar `array` field',
    instead: () => 'declare `optionSource` on one of those fields',
  },
  covers: {
    purpose: 'it states the targets a `signature_capture` signature binds',
    instead: () => 'declare `covers` on a `signature_capture` field',
  },
  accept: {
    purpose: 'it lists the media types a capture admits',
    instead: () => 'declare `accept` on a `media_capture` field',
  },
  minBytes: {
    purpose: 'it sets the smallest byte size a captured file may have',
    instead: () => 'declare `minBytes` on a `media_capture` field',
  },
  maxBytes: {
    purpose: 'it sets the largest byte size a captured file may have',
    instead: () => 'declare `maxBytes` on a `media_capture` field',
  },
  rowsFrom: {
    purpose: "it states the expression whose value is an `array`'s expected row count",
    instead: () => 'declare `rowsFrom` on an `array` field',
  },
  rowsFromSource: {
    purpose: 'it carries the authored `rowsFrom` text beside its compiled form',
    instead: () => 'declare `rowsFromSource` beside `rowsFrom` on an `array` field',
  },
};

/** The pairs the closed definition refuses together, with the one-authority sentence each earns. */
const MEMBER_PAIRS: readonly MemberPairWording[] = [
  {
    members: ['options', 'optionSource'],
    detail: (owner) =>
      `\`options\` and \`optionSource\` on ${fieldPhrase(owner)} are two authorities for one value domain — keep \`options\` for a static list or \`optionSource\` for a dynamic one, not both`,
  },
  {
    members: ['required', 'requiredWhen'],
    detail: (owner) =>
      `\`required\` and \`requiredWhen\` on ${fieldPhrase(owner)} state one requirement twice — keep the unconditional \`required: true\` or the conditional \`requiredWhen\`, not both`,
  },
];

/** The declaration a member was written on, in the words the sentence needs. */
function fieldPhrase(owner: RefusalOwner): string {
  const article = indefiniteArticle(owner.primitive);
  const primitive = boundedDiagnosticLabel(owner.primitive);
  if (owner.fieldId !== undefined) {
    return `${article} \`${primitive}\` field \`${boundedDiagnosticLabel(owner.fieldId)}\``;
  }
  if (owner.contextPath !== undefined) {
    return `${article} \`${primitive}\` context root \`${boundedDiagnosticLabel(owner.contextPath)}\``;
  }
  return `${article} \`${primitive}\` item declaration`;
}

/**
 * The sentence one refused member earns: the member, the declaration it was written on, what it
 * states, and where it is admitted instead. An unknown member keeps the generic shape, because
 * a member the table has not met is still a refusal an author must act on; the completeness test
 * in `__tests__/member-refusal-wording.test.ts` fails before such a member can ship.
 */
export function refusedMemberDetail(member: string, owner: RefusalOwner): string {
  const wording = FIELD_MEMBER_WORDING[member];
  const where = `\`${boundedDiagnosticLabel(member)}\` is not admitted on ${fieldPhrase(owner)}`;
  if (wording === undefined)
    return `${where}; remove it, or state the member this declaration admits`;
  return `${where}: ${wording.purpose} — ${wording.instead(owner)}`;
}

/**
 * The sentence a `not` clause earns, from the members whose presence refused the instance.
 *
 * A pair that states one fact twice gets one sentence rather than two, because the repair is to
 * keep one of them; every other member is stated on its own, so a `not` that refuses several
 * members names each.
 */
export function refusedMembersDetail(
  members: readonly string[],
  owner: RefusalOwner,
): string | undefined {
  if (members.length === 0) return undefined;
  const pair = MEMBER_PAIRS.find(
    (candidate) =>
      members.length === 2 && candidate.members.every((member) => members.includes(member)),
  );
  if (pair !== undefined) return pair.detail(owner);
  return members.map((member) => refusedMemberDetail(member, owner)).join(' ');
}

/**
 * The declaration a validator instance location names, when it is a field or an item
 * declaration.
 *
 * A `false` subschema is reported at the member (`#/fields/0/minItems`), and a `not` clause at
 * the declaration (`#/fields/0`), so the caller passes the object each location names. A value
 * without a `primitive` is not a declaration, and is left to the generic validator wording.
 */
export function refusalOwnerOf(value: unknown): RefusalOwner | undefined {
  if (!isRecord(value)) return undefined;
  const primitive = value['primitive'];
  if (typeof primitive !== 'string') return undefined;
  const fieldId = value['fieldId'];
  const contextPath = value['path'];
  return {
    primitive,
    ...(typeof fieldId === 'string' ? { fieldId } : {}),
    ...(typeof fieldId !== 'string' && typeof contextPath === 'string' ? { contextPath } : {}),
    declares: (member) => Object.hasOwn(value, member),
  };
}
