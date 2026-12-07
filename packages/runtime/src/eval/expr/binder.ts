import { AxiomError } from '../../model/errors.js';
import type {
  LiteralDomain,
  Undetermined,
  UndeterminedRows,
  WireValue,
} from '../../model/types.js';
import { DEFERRED, isUndetermined, UNKNOWN } from '../../model/types.js';
import { wireMembers } from '../../model/values.js';
import type { BinderPaths } from '../paths.js';
import { ABSENT, valueOf } from './value.js';
import type { Evaluated, EvaluatedValue } from './value.js';

/**
 * One comprehension iteration in scope: the source's elements, the element
 * index the implicit `$i` and the neighbour binders read, and the declared path the source
 * came from, so a member read through the binder keeps its declared domain.
 */
export interface BinderScope {
  readonly name: string;
  readonly elements: readonly EvaluatedValue[];
  readonly origin: string | undefined;
  index: number;
  /**
   * The members each element carries that this device may not read, in element order.
   *
   * A withheld member was removed from the element before the binder saw it, so the value tree
   * would answer `absent` for a fact access left undecided. The binder answers `UNKNOWN`
   * instead, and presence maps that to `undetermined` (`EXPR-9.1.4`, `EXPR-9.1.5`).
   */
  readonly withheld?: readonly (readonly string[])[] | undefined;
  /**
   * The members each element carries that a writer could not produce, in element order.
   *
   * The sentinel is per `(member, rowKey)`: one row's unproduced member answers `UNKNOWN` or
   * `DEFERRED` for that row and says nothing about a sibling's value. The binder answers the
   * member's own sentinel rather than the `absent` its removal from the row would state.
   */
  readonly undetermined?: UndeterminedRows | undefined;
  /**
   * The members one element carries that delivery withholds although the expression may read
   * them, resolved for the element and member path a read names.
   *
   * `withheld` is the members the read removed; this is the other half: a mask
   * `allowMaskedRead` lifts is delivered to the expression, and the value it carries is still
   * the one a payload may not quote (`ACCESS-1.3.4`). The answer is the dotted paths withheld
   * *below* the read value, relative to it, or an empty list when the value itself is
   * withheld. `undefined` states that delivery withholds nothing.
   *
   * The resolver is installed for the duration of one boolean predicate, so a row scope built
   * before that evaluation can still answer the question the reader's taint stream answered
   * before the scope existed. A caller that decides something asks this one.
   */
  delivery?: ScopedDelivery | undefined;
  /**
   * The same question asked about quoting rather than delivery (`ACCESS-1.3.4`), resolved for
   * the element and member path a read names.
   *
   * A `write_only` value this session wrote is delivered to the expression — the control, the
   * rules and the submission projection read it — and is still one no message parameter, no
   * lookup key and no presentation readout may state. Only a payload's resolver answers here,
   * so a consumer that decides a boolean keeps the delivery answer and only a consumer that
   * would quote the read is refused. Both slots are separate because one read answers both
   * questions differently and a consumer must not inherit the other's answer.
   */
  quote?: ScopedDelivery | undefined;
  /**
   * Elements whose own production read a value quoting refuses, in element order.
   *
   * A list literal or computed source has no declaration the quoting resolver can ask. This
   * carries the fact from the source evaluation into the binder it creates, so a dataset operand
   * cannot lose it merely because the source was read before the dataset call's mark.
   */
  readonly quoteWithheld?: readonly boolean[] | undefined;
}

/**
 * The two withholding questions one binder scope answers: whether delivery withholds a value, or
 * whether quoting refuses a value delivery permits (`[ACCESS-1.3.4]`).
 */
export type ScopedWithholding = 'delivery' | 'quote';

/** Both slots, so a scope created during evaluation is offered each active answer in turn. */
export const SCOPED_WITHHOLDINGS: readonly ScopedWithholding[] = ['delivery', 'quote'];

/** One scoped read's withholding answer: the member paths withheld below it, relative to it. */
export type ScopedDelivery = (index: number, memberPath: string) => readonly string[] | undefined;

/** Installs the active withholding answer on a scope when that scope is created. */
export type BinderScopeResolver = (scope: BinderScope) => ScopedDelivery | undefined;

/** One path a binder scope names: the scope in force and the member path below it. */
interface ScopedRead {
  readonly scope: BinderScope;
  /** The binder name the path heads with, whose offset `$prev`/`$next` states. */
  readonly head: string;
  readonly index: number;
  readonly memberSegments: readonly string[];
  readonly memberPath: string;
}

/** The scope in force for one path, and the row-relative member path it names. */
function scopedReadOf(
  scopes: readonly BinderScope[],
  paths: BinderPaths,
  path: string,
): ScopedRead | undefined {
  const segments = paths.segmentsOf(path);
  const head = segments[0] ?? '';
  const scope = scopeFor(scopes, head);
  if (scope === undefined) return undefined;
  const memberSegments = segments.slice(1);
  return {
    scope,
    head,
    index: elementIndex(scope, head),
    memberSegments,
    memberPath: memberSegments.join('.'),
  };
}

/** A comprehension operand resolved to its elements, or to the sentinel that decides it. */
export type EvaluatedSequence =
  | {
      readonly kind: 'elements';
      readonly elements: readonly EvaluatedValue[];
      readonly origin: string | undefined;
      /** Each element's declared domain, where the node that produced the list knew it. */
      readonly elementDomains: readonly (LiteralDomain | undefined)[] | undefined;
      /**
       * The list's declared element domain when the producer stated one, so an empty list still
       * folds as its operand's domain rather than as the numeric zero an empty literal states.
       */
      readonly elementDomain?: LiteralDomain;
      /** The members each element withheld from this device, in element order. */
      readonly withheld?: readonly (readonly string[])[] | undefined;
      /** The members each element could not produce, with the sentinel each read states. */
      readonly undetermined?: UndeterminedRows | undefined;
      /** Elements whose own production read a value quoting refuses. */
      readonly quoteWithheld?: readonly boolean[] | undefined;
    }
  | { readonly kind: 'undetermined'; readonly value: EvaluatedValue };

/**
 * What one implicit binder name holds for the current element: `$prev` at
 * the first element and `$next` at the last are the empty value `null`, because no neighbour
 * exists there — decided absence, not an unreadable value (`EXPR-10.1.2`). Member access on it
 * lifts to `UNKNOWN` (`descendMember`), so `$prev.qty` never fabricates a value.
 */
function binderValue(scope: BinderScope, name: string): EvaluatedValue {
  if (name === '$i') return valueOf(scope.index, 'integer');
  const offset = name === '$prev' ? -1 : name === '$next' ? 1 : 0;
  const element = scope.elements[scope.index + offset];
  // No neighbour exists at the boundary, which is decided absence rather than an unreadable
  // value: `empty($prev)` and `$prev == null` are `true` there (`EXPR-10.1.2`). Member
  // access on it still lifts to `UNKNOWN` (`descendMember`), so `$prev.qty` never fabricates
  // a value.
  return element ?? valueOf(null);
}

/** The element index one implicit binder name reads, before the scope's own offset. */
function elementIndex(scope: BinderScope, name: string): number {
  const offset = name === '$prev' ? -1 : name === '$next' ? 1 : 0;
  return scope.index + offset;
}

/**
 * Whether one row-relative member path is one access withheld for this element.
 *
 * A path the read withheld is `UNKNOWN`, and so is a path *under* one (a member of a withheld
 * record): neither can be answered from a value tree the device was not given. A path *above*
 * one stays readable — the row or the record exists, and the withheld member is already out of
 * its value — so `present($it)` and `present($it.f_wrap)` remain presence questions about an
 * object, not about the member access withheld.
 */
function withheldMember(scope: BinderScope, index: number, memberPath: string): string | undefined {
  if (memberPath === '') return undefined;
  const withheld = scope.withheld?.[index];
  return withheld?.find((path) => memberPath === path || memberPath.startsWith(`${path}.`));
}

function isWithheldMember(scope: BinderScope, index: number, memberPath: string): boolean {
  return withheldMember(scope, index, memberPath) !== undefined;
}

/**
 * The sentinel one row-relative member path states for a member a writer could not produce.
 *
 * A path the sideband names is that member's own `UNKNOWN` or `DEFERRED`, and so is a path
 * *under* one (a member of a record an undetermined write replaced). A path *above* one stays
 * readable, exactly as `isWithheldMember` reads a withheld member: the row exists and the
 * unproduced member is already out of it.
 */
function undeterminedMember(
  scope: BinderScope,
  index: number,
  memberPath: string,
): Undetermined | undefined {
  if (memberPath === '') return undefined;
  const entries = scope.undetermined?.[index];
  if (entries === undefined) return undefined;
  for (const [path, sentinel] of entries) {
    if (memberPath === path || memberPath.startsWith(`${path}.`)) return sentinel;
  }
  return undefined;
}

/** The withheld paths below a readable record, relative to that record. */
function withheldBelow(
  scope: BinderScope,
  index: number,
  segments: readonly string[],
): readonly string[] | undefined {
  const withheld = scope.withheld?.[index];
  if (withheld === undefined || withheld.length === 0) return undefined;
  if (segments.length === 0) return withheld;
  const prefix = `${segments.join('.')}.`;
  const nested = withheld.flatMap((path) =>
    path.startsWith(prefix) ? [path.slice(prefix.length)] : [],
  );
  return nested.length === 0 ? undefined : nested;
}

/** Walks member segments of one resolved value; a missing member is absent. */
export function descendMember(
  base: Evaluated,
  segments: readonly string[],
  path: string,
): Evaluated {
  if (base.kind === 'absent' || segments.length === 0) return base;
  if (isUndetermined(base.value)) return base;
  // The empty value has no members, and reading one is undecided rather than an engine
  // error (`EXPR-5.1.12`): `$prev.member` at the first row is `UNKNOWN`.
  if (base.value === null) return valueOf(UNKNOWN);
  let current: WireValue = base.value;
  // A record a store produced carries its column declarations beside it; a declared record
  // read from the host carries its own through `typed`. Only the first segment can be
  // answered here: a nested record states no member map of its own.
  let memberDomains = base.memberDomains;
  let domain: LiteralDomain | undefined;
  for (const segment of segments) {
    const members = wireMembers(current);
    if (members === undefined) {
      // there is no index node, so a path cannot descend into a list.
      throw new AxiomError(
        'ENGINE_ERROR',
        `\`${path}\` descends into a value that is not a record`,
        path,
      );
    }
    // A record is a plain object, so a member is one it holds, never one Object.prototype
    // spells. `constructor` is a legal field name, and reading it through the chain answered
    // `Object` for a record that omits it.
    if (!Object.hasOwn(members, segment)) return ABSENT;
    const next = members[segment];
    if (next === undefined) return ABSENT;
    domain =
      memberDomains !== undefined && Object.hasOwn(memberDomains, segment)
        ? memberDomains[segment]
        : undefined;
    current = next;
    memberDomains = undefined;
  }
  return domain === undefined ? valueOf(current) : valueOf(current, domain);
}

/** One member of a wire value by segment path, or `undefined` when it is not there. */
export function memberValue(
  value: EvaluatedValue['value'],
  segments: readonly string[],
): EvaluatedValue['value'] | undefined {
  let current = value;
  for (const segment of segments) {
    const members = wireMembers(current);
    if (members === undefined) return undefined;
    if (!Object.hasOwn(members, segment)) return undefined;
    const next = members[segment];
    if (next === undefined) return undefined;
    current = next;
  }
  return current;
}

/** The innermost binder scope naming `head`, if one is in force. */
export function scopeFor(scopes: readonly BinderScope[], head: string): BinderScope | undefined {
  for (let index = scopes.length - 1; index >= 0; index -= 1) {
    const scope = scopes[index];
    if (scope === undefined) continue;
    // `$row` names the item rule's own row and is deliberately not rebound by a nested
    // comprehension, so it resolves to the item scope (`name === '$it'`) and never to the
    // innermost iteration (`EXPR-10.1.2`).
    if (head === '$row') {
      if (scope.name === '$it') return scope;
      continue;
    }
    if (
      scope.name === head ||
      head === '$it' ||
      head === '$i' ||
      head === '$prev' ||
      head === '$next'
    ) {
      return scope;
    }
  }
  return undefined;
}

/**
 * Why one scoped read answered `UNKNOWN`, when it did, `RULES-2.1.1`.
 *
 * A member access withheld is a refusal the container read already recorded, so it adds no input
 * this device could have filled. Every other undecided answer through a binder — a row member the
 * row does not carry, a member no writer produced, an element the read itself could not state — is
 * an input that held no value, which makes the check an open question rather than a skipped one.
 */
export type ScopedUndecided = 'withheld' | 'unstated' | 'deferred';

/** The declaration a scoped read found withheld, including the nested path's actual leaf. */
export function scopedRefusedFieldId(
  scopes: readonly BinderScope[],
  paths: BinderPaths,
  path: string,
): string | undefined {
  const read = scopedReadOf(scopes, paths, path);
  if (read === undefined) return undefined;
  const withheld = withheldMember(read.scope, read.index, read.memberPath);
  if (withheld === undefined) return undefined;
  const members = withheld.split('.');
  return members[members.length - 1];
}

/** The reason a scoped read answers `UNKNOWN` or `DEFERRED`, or `undefined` for a value. */
export function scopedUndecided(
  scopes: readonly BinderScope[],
  paths: BinderPaths,
  path: string,
): ScopedUndecided | undefined {
  const read = scopedReadOf(scopes, paths, path);
  if (read === undefined) return undefined;
  const { scope, head, index, memberPath } = read;
  if (isWithheldMember(scope, index, memberPath)) return 'withheld';
  const undetermined = undeterminedMember(scope, index, memberPath);
  if (undetermined !== undefined) {
    return undetermined.undetermined === 'DEFERRED' ? 'deferred' : 'unstated';
  }
  const element = binderValue(scope, head).value;
  if (element === UNKNOWN) return 'unstated';
  return element === DEFERRED ? 'deferred' : undefined;
}

/** A path the current binder scope names, or `undefined` when the host resolves it. */
export function readScoped(
  scopes: readonly BinderScope[],
  paths: BinderPaths,
  path: string,
): Evaluated | undefined {
  const read = scopedReadOf(scopes, paths, path);
  if (read === undefined) return undefined;
  const { scope, head, index, memberSegments, memberPath } = read;
  // A member this device may not read is `UNKNOWN`, never the `absent` its removal from the
  // row would otherwise state: the record holds a value, so no absence is confirmed.
  const undetermined = undeterminedMember(scope, index, memberPath);
  if (undetermined !== undefined) return valueOf(undetermined);
  if (isWithheldMember(scope, index, memberPath)) {
    return valueOf(UNKNOWN);
  }
  const evaluated = descendMember(binderValue(scope, head), memberSegments, path);
  const withheld = withheldBelow(scope, index, memberSegments);
  // A member delivery withholds but the read lift still delivers is not stripped from the
  // value, so `withheld` cannot name it. Ask the resolver the caller installed — a predicate
  // installs the delivery answer, a payload the quoting one — and carry the same fact beside
  // the delivered value, so the expression keeps the value its read lift permits while the
  // consumer that may not state it refuses (`ACCESS-1.3.4`).
  const withheldDelivery = scope.delivery?.(index, memberPath);
  const fact = mergedWithheld(withheld, withheldDelivery);
  // A record can be rebound by a list literal or a nested comprehension. Carry the access
  // fact beside it so the new binder cannot read the already-stripped member as absent.
  return evaluated.kind === 'absent' || fact === undefined
    ? evaluated
    : { ...evaluated, withheldMembers: fact };
}

/** The two withheld-member statements one read makes, as one list; `undefined` when neither. */
function mergedWithheld(
  removed: readonly string[] | undefined,
  restricted: readonly string[] | undefined,
): readonly string[] | undefined {
  if (removed === undefined) return restricted;
  if (restricted === undefined) return removed;
  return [...new Set([...removed, ...restricted])];
}

/**
 * Whether one scoped read names a value a payload may not quote (`ACCESS-1.3.4`).
 *
 * Three facts make it one: the read removed a member from the row (`withheld`), the quoting
 * resolver a payload installed refuses it, or producing this binder's element read an unquotable
 * value. A member the read removed is not in the value the expression received, so a payload
 * stating the read states the rest of it — and the fact that a member is missing is itself the
 * refusal. A consumer that would seal the read into a report, a suggestion or a lookup key asks
 * this rather than the delivery answer.
 */
export function scopedQuoteWithheld(
  scopes: readonly BinderScope[],
  paths: BinderPaths,
  path: string,
): boolean {
  const segments = paths.segmentsOf(path);
  const head = segments[0] ?? '';
  const scope = scopeFor(scopes, head);
  if (scope === undefined) return false;
  const index = elementIndex(scope, head);
  // All three facts live on the scope: one that removed nothing, installed no quoting resolver
  // and produced no unquotable element cannot withhold the read, so the unrestricted hot path
  // avoids slicing and joining member paths on every item read.
  if (
    scope.withheld === undefined &&
    scope.quote === undefined &&
    scope.quoteWithheld?.[index] !== true
  ) {
    return false;
  }
  if (scope.quoteWithheld?.[index] === true) return true;
  const memberSegments = segments.slice(1);
  const memberPath = memberSegments.join('.');
  const removed =
    withheldMember(scope, index, memberPath) !== undefined ||
    withheldBelow(scope, index, memberSegments) !== undefined;
  return removed || scope.quote?.(index, memberPath) !== undefined;
}

/** The declared path a binder path names, so a member read through the binder keeps the
 * domain its declaration pins. `undefined` where no declaration backs it:
 * the index, or an element of a list the artifact did not declare.
 */
export function declarationPathOf(
  scopes: readonly BinderScope[],
  paths: BinderPaths,
  path: string,
): string | undefined {
  if (scopes.length === 0) return path;
  const head = paths.segmentsOf(path)[0] ?? '';
  const scope = scopeFor(scopes, head);
  if (scope === undefined) return path;
  if (scope.origin === undefined) return undefined;
  return paths.declarationOf(path, scope.origin, head);
}

/** The declared primitive of a path under the scopes currently in force. */
export function domainOfPath(
  scopes: readonly BinderScope[],
  paths: BinderPaths,
  declaredDomain: (path: string) => LiteralDomain | undefined,
  path: string,
): LiteralDomain | undefined {
  if (scopes.length === 0) return declaredDomain(path);
  const declaration = declarationPathOf(scopes, paths, path);
  if (declaration === undefined) return undefined;
  return paths.domainOf(declaration, declaredDomain);
}
