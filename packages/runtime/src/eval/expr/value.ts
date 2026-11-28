import type { RuntimeValue } from '../../expr/builtins.js';
import type { LiteralDomain, UndeterminedRows } from '../../model/types.js';

/** A resolved value together with the static domain the artifact pins for it, if any. */
export interface EvaluatedValue {
  readonly kind: 'value';
  readonly value: RuntimeValue;
  /**
   * The operand's static domain where the artifact states it: a literal's declared
   * domain, a field's or context root's primitive, or the fixed result type of a
   * built-in. `undefined` means the artifact does not pin one (a type-parameterised
   * built-in such as `min`), and the value is then no domain's value: its spelling never
   * supplies a domain the declaration did not.
   */
  readonly domain: LiteralDomain | undefined;
  /**
   * The element domains of a list value, when the node that produced it knew them. A list
   * becomes a plain wire array on the way through `if` or `??`, so without this a computed
   * list would lose the declaration its members were read under and compare them by spelling.
   * Only an element-domain question reads it; a value's own `domain` stays authoritative.
   */
  readonly elementDomains?: readonly (LiteralDomain | undefined)[];
  /**
   * The element domain a produced list declares, when the producer knew it from the operand.
   *
   * `elementDomains` states one domain per element, so an empty list states none. A list that
   * is the copy of a declared operand (`reverse`, `slice`, `filter`, `map`) still carries that
   * operand's element domain here, which is what lets `sum(reverse(f_amounts))` answer money
   * rather than decimal `0` for an empty list. This is deliberately not the value's own
   * `domain`: a list is `array`, and only its elements have the domain an aggregate folds.
   */
  readonly elementDomain?: LiteralDomain;
  /**
   * The declared domain of each member of a record value, where the producer knew them.
   *
   * A table read produces bare output records: the store hands back canonical wire values,
   * and the declaration that a column is a `decimal` lives only in the table's columns. This
   * carries those declarations beside the value, so `r.max_reading` read through a
   * comprehension is a decimal rather than text that happens to be numeric
   * (`EXPR-5.1.10`, `EXPR-10.2.2`). A member absent here states no domain, and a consumer
   * that needs one answers undecided rather than reading a spelling.
   */
  readonly memberDomains?: Readonly<Record<string, LiteralDomain>>;
  /**
   * The declared members of a record value, in declaration order, when the producer knew them.
   *
   * A dataset row's output columns and a declared `record` field's members are closed: the
   * artifact says which members the record has, whether or not the submission stated each one.
   * `keys` and `values` read this sideband rather than the value's own enumerable keys, because
   * those state what the record happened to carry, not what its declaration admits. A record
   * without it is open (a record-typed context root), and both built-ins refuse it rather than
   * guessing that the value's current members are the whole type.
   */
  readonly closedMembers?: readonly string[];
  /**
   * The declared members of each element a list value carries, in element order, when the
   * producer knew them: the per-row counterpart of `closedMembers` for a `COLLECT` hit or a
   * list of records. `undefined` at an index states an element whose type is open.
   */
  readonly elementClosedMembers?: readonly (readonly string[] | undefined)[];
  /**
   * The member domains of each element of a list value, in element order, when the producer
   * knew them: the per-row counterpart of `memberDomains` for a `COLLECT` hit.
   */
  readonly elementMemberDomains?: readonly (Readonly<Record<string, LiteralDomain>> | undefined)[];
  /** Dotted member paths withheld below this record value, relative to the value itself. */
  readonly withheldMembers?: readonly string[];
  /**
   * The members each element a list value carries withheld from this device, in element order.
   *
   * The value tree cannot carry them: a member access withholds was removed from the row, and
   * the binder must not read that removal as a genuine absence. A binder over this value
   * answers `UNKNOWN` for a path this list names, so `empty`/`present`/`absent` and `??` keep
   * the undecided answer access left (`EXPR-9.1.4`, `EXPR-9.1.5`, `EXPR-9.1.7`).
   */
  readonly withheldRows?: readonly (readonly string[])[];
  /**
   * The members each element a list value carries that a writer could not produce, in element
   * order, with the sentinel each read states.
   *
   * It is the produced counterpart of `withheldRows`: the value tree cannot carry an
   * undetermined member, and the binder must answer the member's own `UNKNOWN` or `DEFERRED`
   * rather than reading its removal as an absence. A row's state never widens to the list's.
   */
  readonly undeterminedRows?: UndeterminedRows;
}

/** A path that is genuinely absent, which is a state of its own. */
export interface EvaluatedAbsent {
  readonly kind: 'absent';
}

export type Evaluated = EvaluatedValue | EvaluatedAbsent;

/** The absence marker, so an absent read is one shared value. */
export const ABSENT: EvaluatedAbsent = { kind: 'absent' };

/** The withheld-member lists values carry into a list, aligned with the list's elements. */
export function withheldRowsOf(
  elements: readonly Evaluated[],
): readonly (readonly string[])[] | undefined {
  if (
    !elements.some((element) => element.kind === 'value' && element.withheldMembers !== undefined)
  ) {
    return undefined;
  }
  return elements.map((element) =>
    element.kind === 'value' ? (element.withheldMembers ?? []) : [],
  );
}

/** Builds a resolved value, optionally carrying the domain the artifact declared for it. */
export function valueOf(value: RuntimeValue, domain?: LiteralDomain): EvaluatedValue {
  return { kind: 'value', value, domain };
}

/** The presence states `present`/`absent`/`is_relevant` distinguish. */
export type Presence = 'present' | 'null' | 'absent' | 'undetermined' | 'redacted' | 'unreadable';
