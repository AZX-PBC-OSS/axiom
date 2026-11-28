import { AxiomError } from '../model/errors.js';
import { codePointLength } from './strings.js';

/**
 * `matches(s, pattern, flags?)`: JavaScript regular-expression search with Unicode semantics,
 * `spec/semantics/expr-v1.md` `EXPR-14.1.12` to `EXPR-14.1.14`.
 *
 * Four properties make this operator defensible to ship:
 *
 * 1. **One dialect.** The pattern is an ECMAScript regular expression with the `u` flag always
 *    set, so `\p{L}`, `\p{Script=Han}` and an astral character are one expression each and the
 *    answer never depends on the host locale. `i`, `m` and `s` are the only other flags the
 *    language admits; `g`, `y` and `d` describe state or indices a boolean test has no use for.
 * 2. **A bounded subject.** A subject longer than {@link REGEX_SUBJECT_LIMIT} code points is
 *    refused before the engine runs, so no authored pattern can be used to scan a document
 *    field of unbounded size.
 * 3. **The classic exponential shapes are refused.** {@link unsafePattern} refuses a repeated
 *    group whose body is variable or whose alternation overlaps, and a run of adjacent variable
 *    quantifiers whose operands can match the same text (`a?a?…`, `\d*\d*…`). A pattern that
 *    arrives as a value is analysed by the same scan before the engine runs.
 * 4. **Every call has a work ceiling.** A family scan can always be beaten by a shape it does
 *    not name, so the engine is never handed a pattern whose conservative backtracking bound at
 *    this subject length exceeds {@link REGEX_MATCH_WORK_LIMIT}. The bound is computed from the
 *    parsed source and the subject length, not measured after the fact, so a hostile computed
 *    pattern is refused with `unsafe-pattern` instead of spending a request's latency.
 *
 * The compiled `RegExp` is cached per `(pattern, flags)`, so an item-scoped rule over a
 * thousand rows compiles one pattern and tests a thousand subjects.
 */

/** The subject cap in code points: a longer input is refused, never scanned and never `false`. */
export const REGEX_SUBJECT_LIMIT = 4096;

/**
 * The per-call work ceiling, in backtracking steps.
 *
 * A step stands for one path the engine may try or one character it may revisit. The estimate
 * below is deliberately conservative, so a pattern can be refused while its ordinary cost is
 * lower; the alternative, running an unbounded engine on the renderer's thread, is the failure
 * this ceiling exists to prevent. The value matches the `ascii_match` matcher's budget, so the
 * two pattern operators refuse at the same order of work.
 */
const REGEX_MATCH_WORK_LIMIT = 24_000_000;

/** The optional flags an author may write, in the canonical order the cache keys on. */
export const REGEX_FLAGS = ['i', 'm', 's'] as const;
export type RegexFlag = (typeof REGEX_FLAGS)[number];

/** The flag string every compiled pattern carries: `u` is not optional. */
export const BASE_REGEX_FLAGS = 'u';

/** How many `(pattern, flags)` pairs the evaluator keeps compiled at once. */
const REGEX_CACHE_LIMIT = 256;

/** Why a pattern or subject was refused, as data rather than a thrown error. */
export type RegexRefusal =
  | { readonly kind: 'invalid-flags'; readonly detail: string }
  | { readonly kind: 'invalid-pattern'; readonly detail: string }
  | { readonly kind: 'unsafe-pattern'; readonly detail: string }
  | { readonly kind: 'subject-too-long'; readonly detail: string };

/**
 * The canonical flag string for one authored `flags` operand, or the refusal naming the
 * offending flag.
 *
 * The author writes a subset of `ims`; `u` is added here rather than accepted, so a document
 * cannot opt out of Unicode semantics by writing `g` or by writing nothing.
 */
export function canonicalFlags(
  flags: string,
): { readonly kind: 'ok'; readonly flags: string } | RegexRefusal {
  const seen = new Set<string>();
  let canonical = BASE_REGEX_FLAGS;
  for (const flag of flags) {
    if (!(REGEX_FLAGS as readonly string[]).includes(flag)) {
      return {
        kind: 'invalid-flags',
        detail: `\`${flag}\` is not a supported flag; write \`i\`, \`m\`, \`s\` or omit the operand (the \`u\` flag is always on, and \`g\`, \`y\` and \`d\` are not available)`,
      };
    }
    if (seen.has(flag)) {
      return {
        kind: 'invalid-flags',
        detail: `flag \`${flag}\` is written twice; a flag may appear once`,
      };
    }
    seen.add(flag);
  }
  // Canonicalising the order keeps `im` and `mi` one cache entry, exactly as `RegExp` treats
  // them as one flag set.
  for (const flag of REGEX_FLAGS) {
    if (seen.has(flag)) canonical += flag;
  }
  return { kind: 'ok', flags: canonical };
}

/** The length of a quantifier at `index`, or 0 when the character there is a literal. */
function quantifierLength(source: string, index: number): number {
  const character = source[index];
  if (character === '*' || character === '+' || character === '?') return 1;
  if (character !== '{') return 0;
  const match = /^\{[0-9]+(?:,[0-9]*)?\}/.exec(source.slice(index));
  return match === null ? 0 : match[0].length;
}

/** The repetition bounds a quantifier at `index` states, or `undefined` when none is there. */
interface QuantifierBounds {
  readonly min: number;
  readonly max: number;
  readonly variable: boolean;
}

function quantifierBounds(source: string, index: number): QuantifierBounds | undefined {
  const character = source[index];
  if (character === '?') return { min: 0, max: 1, variable: true };
  if (character === '*') return { min: 0, max: Number.POSITIVE_INFINITY, variable: true };
  if (character === '+') return { min: 1, max: Number.POSITIVE_INFINITY, variable: true };
  if (character !== '{') return undefined;
  const match = /^\{([0-9]+)(?:,([0-9]*))?\}/.exec(source.slice(index));
  if (match === null) return undefined;
  const min = Number(match[1]);
  // `{n}` is one count; `{n,}` and `{n,m}` vary.
  if (match[2] === undefined) return { min, max: min, variable: false };
  const max = match[2] === '' ? Number.POSITIVE_INFINITY : Number(match[2]);
  return { min, max, variable: true };
}

/**
 * Whether the construct at `index` repeats its operand at least twice, which is what turns a
 * nested ambiguity into exponential work. `?` is absent: it repeats zero or one time.
 */
function quantifierRepeats(source: string, index: number): boolean {
  const bounds = quantifierBounds(source, index);
  if (bounds === undefined) return false;
  return bounds.max === Number.POSITIVE_INFINITY || bounds.max >= 2;
}

/** The index of the first body character after a `(` at `index`, skipping a group prefix. */
function afterGroupPrefix(source: string, index: number): number {
  let cursor = index + 1;
  if (source[cursor] !== '?') return cursor;
  cursor += 1;
  const marker = source[cursor];
  if (marker === ':') return cursor + 1;
  if (marker === '=' || marker === '!') return cursor + 1;
  if (marker === '<') {
    const next = source[cursor + 1];
    // `(?<=` and `(?<!` are lookbehind assertions, not named groups: the `>` belongs to no
    // prefix here, and searching for one would swallow the body.
    if (next === '=' || next === '!') return cursor + 2;
    const close = source.indexOf('>', cursor);
    return close === -1 ? cursor + 1 : close + 1;
  }
  return cursor;
}

/** Whether a group at `index` is a lookahead or lookbehind assertion, which consumes nothing. */
function groupIsLookaround(source: string, index: number): boolean {
  if (source[index + 1] !== '?') return false;
  const marker = source[index + 2];
  return (
    marker === '=' ||
    marker === '!' ||
    (marker === '<' && (source[index + 3] === '=' || source[index + 3] === '!'))
  );
}

/**
 * Whether `(` at `index` opens an ES2025 inline modifier group (`(?i:...)`, `(?-m:...)`,
 * `(?im-s:...)`).
 *
 * Inline modifier groups are outside the ES2023 / Hermes V1 runtime floor and change `i`/`m`/`s`
 * scoping mid-pattern, so the safety scan refuses them explicitly.
 */
function isInlineModifierGroup(source: string, index: number): boolean {
  if (source[index + 1] !== '?') return false;
  return /^\(\?(?:[ims]+(?:-[ims]*)?|-[ims]+):/.test(source.slice(index));
}

/**
 * Affine work summary for a branch or group: given a continuation taking `R` steps, executing
 * this construct followed by the continuation takes at most `overhead + multiplier * R` steps.
 */
interface WorkProfile {
  readonly overhead: number;
  readonly multiplier: number;
}

/** One item in a parsed branch, retained to evaluate sequential and barrier-bounded work. */
type BranchItem =
  | {
      readonly kind: 'atom';
      readonly operand: Operand;
      readonly singleChar: boolean;
      bounds: QuantifierBounds | undefined;
    }
  | {
      readonly kind: 'group';
      readonly profile: WorkProfile;
      readonly lookaround: boolean;
      readonly zeroWidth: boolean;
      readonly leadingOperand: Operand | undefined;
      bounds: QuantifierBounds | undefined;
    }
  | {
      readonly kind: 'backref';
      bounds: QuantifierBounds | undefined;
    }
  | { readonly kind: 'assertion' };

/** One alternation branch, as far as the safety scan can prove its shape. */
interface Branch {
  /**
   * The guaranteed leading literal text the branch begins with before its first non-literal or
   * optional construct, used by `operandFromBody` for adjacent-quantifier disjointness.
   */
  leadingPrefix: string;
  /**
   * Whether `leadingPrefix` is still accepting characters. Once a non-literal, non-1 quantifier,
   * or non-closed group appears, later literals cannot extend the leading prefix.
   */
  acceptingPrefix: boolean;
  /**
   * Whether the entire branch is an exact closed literal sequence. Only closed literal branches
   * can be proven disjoint in `branchesOverlap`.
   */
  closed: boolean;
  /** Length of `leadingPrefix` before the latest construct, for rolling back `min === 0` quantifiers. */
  lastPrefixStart: number;
  /** Whether no consuming construct has preceded a leading `^` anchor in this branch. */
  atStart: boolean;
  /** Whether this branch is anchored at index 0 of the subject (only when `m` is unset). */
  anchoredStart: boolean;
  /** Ordered constructs in this branch for conservative backtracking work estimation. */
  readonly items: BranchItem[];
}

/** What one group's body contains, as the safety scan needs it. */
interface GroupBody {
  readonly hasQuantifier: boolean;
  readonly hasOverlappingAlternation: boolean;
  /** The guaranteed leading literal prefix every branch begins with; `''` when none is guaranteed. */
  readonly leadingPrefix: string;
  /** Whether the body is a single closed literal branch. */
  readonly closed: boolean;
}

interface GroupSpan {
  readonly source: string;
  readonly quantified: boolean;
  readonly body: GroupBody;
}

/**
 * What one quantified operand can begin with, as far as adjacent-run overlap can compare.
 *
 * `text` is a closed literal prefix; `set` is a character class the scan can compare; `any` is
 * `.`; `unknown` is a construct whose first set is not known (a property escape, a backreference,
 * an open group), which is treated as overlapping everything.
 */
type Operand =
  | { readonly kind: 'text'; readonly text: string }
  | {
      readonly kind: 'set';
      readonly ranges: readonly (readonly [number, number])[];
      readonly negated: boolean;
    }
  | { readonly kind: 'any' }
  | { readonly kind: 'unknown' };

const DIGIT_RANGES: readonly (readonly [number, number])[] = [[0x30, 0x39]];
const WORD_RANGES: readonly (readonly [number, number])[] = [
  [0x30, 0x39],
  [0x41, 0x5a],
  [0x5f, 0x5f],
  [0x61, 0x7a],
];
/** The ECMAScript `\s` set: WhiteSpace and LineTerminator, as ranges of code points. */
const SPACE_RANGES: readonly (readonly [number, number])[] = [
  [0x09, 0x0d],
  [0x20, 0x20],
  [0xa0, 0xa0],
  [0x1680, 0x1680],
  [0x2000, 0x200a],
  [0x2028, 0x2029],
  [0x202f, 0x202f],
  [0x205f, 0x205f],
  [0x3000, 0x3000],
  [0xfeff, 0xfeff],
];

/** The branch being written in one frame, or `undefined` outside every group. */
function currentBranch(frame: Frame): Branch | undefined {
  if (frame.open === -1) return undefined;
  return frame.branches[frame.branches.length - 1];
}

/** The active branch of `frame`, including the top-level root frame. */
function activeBranch(frame: Frame): Branch {
  const branch = frame.branches[frame.branches.length - 1];
  if (branch === undefined) {
    const created = newBranch();
    frame.branches.push(created);
    return created;
  }
  return branch;
}

function newBranch(): Branch {
  return {
    leadingPrefix: '',
    acceptingPrefix: true,
    closed: true,
    lastPrefixStart: 0,
    atStart: true,
    anchoredStart: false,
    items: [],
  };
}

/** Whether any two alternation branches can match the same input prefix. */
function branchesOverlap(frame: Frame, caseInsensitive: boolean): boolean {
  if (frame.branches.length < 2) return false;
  // One non-closed construct is enough: `.`, a character class, a shorthand escape (`\d`, `\w`,
  // `\s`), a backreference, a quantified atom, or a multi-branch nested group can match text
  // another branch begins with. Only closed literal branches can be proven disjoint.
  if (frame.branches.some((branch) => !branch.closed)) return true;
  for (let left = 0; left < frame.branches.length; left += 1) {
    for (let right = left + 1; right < frame.branches.length; right += 1) {
      const leftBranch = frame.branches[left]?.leadingPrefix ?? '';
      const rightBranch = frame.branches[right]?.leadingPrefix ?? '';
      if (textPrefixesOverlap(leftBranch, rightBranch, caseInsensitive)) return true;
    }
  }
  return false;
}

/** The guaranteed leading literal text every branch begins with, compared by code point. */
function commonPrefix(branches: readonly Branch[]): string {
  let prefix = branches[0]?.leadingPrefix ?? '';
  for (const branch of branches.slice(1)) {
    let index = 0;
    while (index < prefix.length && index < branch.leadingPrefix.length) {
      const left = prefix.codePointAt(index) ?? 0;
      const right = branch.leadingPrefix.codePointAt(index) ?? 0;
      if (left !== right) break;
      index += left > 0xffff ? 2 : 1;
    }
    prefix = prefix.slice(0, index);
    if (prefix === '') break;
  }
  return prefix;
}

/**
 * Whether an escape names literal text rather than a character set. `\.`, `\/` and `\-` are one
 * character each; `\d`, `\w`, `\s`, `\p{…}`, `\u{…}` and a backreference are not, so they are
 * treated as open.
 */
function escapedLiteral(escaped: string): boolean {
  return escaped !== '' && !/[A-Za-z0-9]/.test(escaped);
}

/** The text one escape stands for, or `undefined` when its first character set is not known. */
function escapeText(escaped: string): string | undefined {
  switch (escaped) {
    case 'n':
      return '\n';
    case 'r':
      return '\r';
    case 't':
      return '\t';
    case 'f':
      return '\f';
    case 'v':
      return '\v';
    case '0':
      return '\0';
    default:
      return escapedLiteral(escaped) ? escaped : undefined;
  }
}

function inRanges(ranges: readonly (readonly [number, number])[], code: number): boolean {
  for (const [from, to] of ranges) {
    if (code >= from && code <= to) return true;
  }
  return false;
}

/** Whether every code point of `inner` is a member of one of `outer`'s ranges. */
function rangesCoveredBy(
  inner: readonly (readonly [number, number])[],
  outer: readonly (readonly [number, number])[],
): boolean {
  for (const [from, to] of inner) {
    let cursor = from;
    while (cursor <= to) {
      let next = -1;
      for (const [outerFrom, outerTo] of outer) {
        if (cursor >= outerFrom && cursor <= outerTo) {
          next = outerTo + 1;
          break;
        }
      }
      if (next === -1) return false;
      cursor = next;
    }
  }
  return true;
}

function setsOverlap(
  left: { readonly ranges: readonly (readonly [number, number])[]; readonly negated: boolean },
  right: { readonly ranges: readonly (readonly [number, number])[]; readonly negated: boolean },
): boolean {
  if (!left.negated && !right.negated) {
    for (const [leftFrom, leftTo] of left.ranges) {
      for (const [rightFrom, rightTo] of right.ranges) {
        if (leftFrom <= rightTo && rightFrom <= leftTo) return true;
      }
    }
    return false;
  }
  // A negated set overlaps unless the positive side lies wholly inside the excluded ranges.
  if (left.negated && !right.negated) return !rangesCoveredBy(right.ranges, left.ranges);
  if (!left.negated && right.negated) return !rangesCoveredBy(left.ranges, right.ranges);
  return true;
}

function isAsciiLetter(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

function isAsciiNonLetter(code: number): boolean {
  return code >= 0 && code <= 0x7f && !isAsciiLetter(code);
}

function isAsciiNonLetterRange(from: number, to: number): boolean {
  if (from < 0 || to > 0x7f) return false;
  if (from <= 0x5a && to >= 0x41) return false;
  if (from <= 0x7a && to >= 0x61) return false;
  return true;
}

/**
 * Whether two literal prefixes can match text beginning the same way under the active `i` flag.
 *
 * Under `/iu`, ASCII non-letters participate in no Unicode simple case folding, so a mismatch
 * involving one proves disjointness. Any other differing pair (ASCII letters or non-ASCII code
 * points such as `\u017f` or `\u212a`) is treated conservatively as overlapping without relying
 * on `.toLowerCase()`.
 */
function textPrefixesOverlap(left: string, right: string, caseInsensitive: boolean): boolean {
  if (left === '' || right === '') return true;
  if (!caseInsensitive) {
    return left.startsWith(right) || right.startsWith(left);
  }
  let leftIndex = 0;
  let rightIndex = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    const leftCode = left.codePointAt(leftIndex) ?? 0;
    const rightCode = right.codePointAt(rightIndex) ?? 0;
    if (leftCode !== rightCode) {
      return !(isAsciiNonLetter(leftCode) || isAsciiNonLetter(rightCode));
    }
    leftIndex += leftCode > 0xffff ? 2 : 1;
    rightIndex += rightCode > 0xffff ? 2 : 1;
  }
  return true;
}

/**
 * Whether an operand matches only ASCII non-letter code points, which participate in no Unicode
 * simple case folding under the `iu` flags.
 */
function isCaseInvariantOperand(operand: Operand): boolean {
  if (operand.kind === 'text') {
    if (operand.text === '') return false;
    const code = operand.text.codePointAt(0) ?? 0;
    return isAsciiNonLetter(code);
  }
  if (operand.kind === 'set' && !operand.negated) {
    return operand.ranges.every(([from, to]) => isAsciiNonLetterRange(from, to));
  }
  return false;
}

/** Whether two quantified operands can match text that begins the same way. */
function operandsOverlap(left: Operand, right: Operand): boolean {
  if (left.kind === 'unknown' || right.kind === 'unknown') return true;
  if (left.kind === 'any' || right.kind === 'any') return true;
  if (left.kind === 'text' && right.kind === 'text') {
    return textPrefixesOverlap(left.text, right.text, false);
  }
  if (left.kind === 'text' && right.kind === 'set') {
    const first = left.text.codePointAt(0) ?? 0;
    return inRanges(right.ranges, first) !== right.negated;
  }
  if (left.kind === 'set' && right.kind === 'text') {
    const first = right.text.codePointAt(0) ?? 0;
    return inRanges(left.ranges, first) !== left.negated;
  }
  if (left.kind === 'set' && right.kind === 'set') return setsOverlap(left, right);
  return true;
}

/** Whether two operands can match text beginning the same way under the active `i` flag. */
function operandsOverlapWithFlags(
  left: Operand,
  right: Operand,
  caseInsensitive: boolean,
): boolean {
  if (!caseInsensitive) return operandsOverlap(left, right);
  if (left.kind === 'text' && right.kind === 'text') {
    return textPrefixesOverlap(left.text, right.text, true);
  }
  if (isCaseInvariantOperand(left) || isCaseInvariantOperand(right)) {
    return operandsOverlap(left, right);
  }
  return true;
}

/** The operand one group body presents: its guaranteed leading literal prefix, or unknown. */
function operandFromBody(body: GroupBody): Operand {
  return body.leadingPrefix === ''
    ? { kind: 'unknown' }
    : { kind: 'text', text: body.leadingPrefix };
}

interface Frame {
  /** The index of the `(` that opened this group; `-1` for the top level. */
  readonly open: number;
  /** The alternation branches written directly in this group. */
  readonly branches: Branch[];
  /** A variable quantifier appears at this group's own level. */
  variableQuantifier: boolean;
  /** A variable quantifier appears at any depth inside this group. */
  nestedVariableQuantifier: boolean;
  /** A nested group's alternation can match the same prefix two ways. */
  nestedOverlappingAlternation: boolean;
  /** The atom currently being written at this level. */
  current: { readonly operand: Operand; variable: boolean } | undefined;
  /** The variable-quantified atom immediately before `current`, if the run has not broken. */
  previous: { readonly operand: Operand; variable: boolean } | undefined;
  /** Whether this group is a lookaround, whose body is tried at each start position. */
  readonly lookaround: boolean;
}

/** The result of one structural analysis: the named refusals and a work estimate. */
interface PatternAnalysis {
  /** Why the pattern is refused before the engine runs, or `undefined` when it is admitted. */
  readonly unsafe: string | undefined;
  /** A conservative upper bound on backtracking steps at the analysed subject length. */
  readonly work: number;
}

/** The pattern cap in code units: analysis reads every character, so a longer value is refused. */
const REGEX_PATTERN_LIMIT = 4096;

const WORK_CAP = REGEX_MATCH_WORK_LIMIT + 1;

/** Adds two work estimates, saturating at one above the ceiling rather than overflowing. */
function addWork(left: number, right: number): number {
  if (left >= WORK_CAP || right >= WORK_CAP) return WORK_CAP;
  const sum = left + right;
  return sum >= WORK_CAP ? WORK_CAP : sum;
}

/** Multiplies two work estimates, saturating at one above the ceiling rather than overflowing. */
function multiplyWork(left: number, right: number): number {
  if (left <= 0 || right <= 0) return 0;
  if (left >= WORK_CAP || right >= WORK_CAP) return WORK_CAP;
  return left > WORK_CAP / right ? WORK_CAP : left * right;
}

/** The number of repetition counts one quantifier can choose, capped by subject length. */
function quantifierWork(bounds: QuantifierBounds, subjectLength: number): number {
  if (!bounds.variable) return 1;
  if (bounds.min > subjectLength) return 1;
  const maxRepeats =
    bounds.max === Number.POSITIVE_INFINITY ? subjectLength : Math.min(bounds.max, subjectLength);
  return Math.max(1, maxRepeats - bounds.min + 1);
}

function composeWork(first: WorkProfile, then: WorkProfile): WorkProfile {
  return {
    overhead: addWork(first.overhead, multiplyWork(first.multiplier, then.overhead)),
    multiplier: multiplyWork(first.multiplier, then.multiplier),
  };
}

/** Composes one affine work profile with itself `count` times, saturating at `WORK_CAP`. */
function repeatWork(profile: WorkProfile, count: number): WorkProfile {
  if (count <= 0) return { overhead: 0, multiplier: 1 };
  let result: WorkProfile = { overhead: 0, multiplier: 1 };
  let base = profile;
  let remaining = count;
  while (remaining > 0) {
    if ((remaining & 1) === 1) {
      result = composeWork(result, base);
      if (result.overhead >= WORK_CAP && result.multiplier >= WORK_CAP) {
        return { overhead: WORK_CAP, multiplier: WORK_CAP };
      }
    }
    remaining = Math.floor(remaining / 2);
    if (remaining > 0) base = composeWork(base, base);
  }
  return result;
}

function sumWork(branches: readonly WorkProfile[], disjoint = false): WorkProfile {
  let overhead = 0;
  let multiplier = 0;
  for (const branch of branches) {
    overhead = addWork(overhead, branch.overhead);
    multiplier = disjoint
      ? Math.max(multiplier, branch.multiplier)
      : addWork(multiplier, branch.multiplier);
  }
  return { overhead, multiplier };
}

/** The first code point of a guaranteed leading literal prefix, or `undefined` when empty. */
function leadingOperandFromPrefix(prefix: string): Operand | undefined {
  if (prefix === '') return undefined;
  const codePoint = prefix.codePointAt(0);
  if (codePoint === undefined) return undefined;
  return { kind: 'text', text: String.fromCodePoint(codePoint) };
}

/** Whether a parsed branch item can never consume input. */
function isZeroWidthItem(item: BranchItem): boolean {
  switch (item.kind) {
    case 'assertion':
      return true;
    case 'atom':
    case 'backref':
      return item.bounds?.max === 0;
    case 'group':
      return item.lookaround || item.zeroWidth || item.bounds?.max === 0;
  }
}

function allAssertionsFrom(items: readonly BranchItem[], startIndex: number): boolean {
  for (let index = startIndex; index < items.length; index += 1) {
    if (items[index]?.kind !== 'assertion') return false;
  }
  return true;
}

function isDisjointBarrier(
  item: Extract<BranchItem, { kind: 'atom' }>,
  items: readonly BranchItem[],
  nextIndex: number,
  atPatternEnd: boolean,
  caseInsensitive: boolean,
): boolean {
  if (!item.singleChar) return false;
  const next = items[nextIndex];
  if (next === undefined) return false;
  if (next.kind === 'atom') {
    if (!next.singleChar) return false;
    if (next.bounds !== undefined && next.bounds.min < 1) return false;
    return !operandsOverlapWithFlags(item.operand, next.operand, caseInsensitive);
  }
  if (next.kind === 'group') {
    if (next.lookaround || next.leadingOperand === undefined || next.bounds?.max === 0) {
      return false;
    }
    const required = next.bounds === undefined || next.bounds.min >= 1;
    const tailOnlyAssertions = atPatternEnd && allAssertionsFrom(items, nextIndex + 1);
    if (!required && !tailOnlyAssertions) return false;
    return !operandsOverlapWithFlags(item.operand, next.leadingOperand, caseInsensitive);
  }
  return false;
}

function itemWorkProfile(
  item: BranchItem,
  items: readonly BranchItem[],
  nextIndex: number,
  atPatternEnd: boolean,
  subjectLength: number,
  caseInsensitive: boolean,
): WorkProfile {
  switch (item.kind) {
    case 'assertion':
      return { overhead: 0, multiplier: 1 };
    case 'backref': {
      const base = subjectLength + 1;
      const factor =
        item.bounds?.variable === true
          ? multiplyWork(base, quantifierWork(item.bounds, subjectLength))
          : base;
      return { overhead: 0, multiplier: factor };
    }
    case 'group': {
      if (item.lookaround) {
        const inner = addWork(item.profile.overhead, item.profile.multiplier);
        if (item.bounds?.variable === true) {
          const repeats = quantifierWork(item.bounds, subjectLength);
          return { overhead: multiplyWork(repeats, inner), multiplier: repeats };
        }
        if (item.bounds !== undefined) {
          if (item.bounds.max === 0) return { overhead: 0, multiplier: 1 };
          if (item.bounds.min > 1) {
            return { overhead: multiplyWork(item.bounds.min, inner), multiplier: 1 };
          }
        }
        return { overhead: inner, multiplier: 1 };
      }
      if (item.bounds?.variable === true) {
        const repeats = quantifierWork(item.bounds, subjectLength);
        const maxRepeats =
          item.bounds.max === Number.POSITIVE_INFINITY
            ? subjectLength
            : Math.min(item.bounds.max, subjectLength);
        const repeated = repeatWork(item.profile, maxRepeats);
        return {
          overhead: repeated.overhead,
          multiplier: multiplyWork(repeats, repeated.multiplier),
        };
      }
      if (item.bounds !== undefined) {
        if (item.bounds.max === 0) return { overhead: 0, multiplier: 1 };
        if (item.bounds.min > 1) {
          return repeatWork(item.profile, item.bounds.min);
        }
      }
      return item.profile;
    }
    case 'atom': {
      if (item.bounds === undefined || !item.bounds.variable) {
        return { overhead: 1, multiplier: 1 };
      }
      const repeats = quantifierWork(item.bounds, subjectLength);
      if (isDisjointBarrier(item, items, nextIndex, atPatternEnd, caseInsensitive)) {
        // A quantified single-char atom followed by a disjoint required atom, a disjoint required
        // group, or a disjoint optional group at the end of the pattern can enter the continuation
        // at most once per entry, so its scan and failback steps are additive.
        return { overhead: repeats, multiplier: 1 };
      }
      return { overhead: 0, multiplier: repeats };
    }
  }
}

function branchWork(
  items: readonly BranchItem[],
  subjectLength: number,
  caseInsensitive: boolean,
  atPatternEnd: boolean,
): WorkProfile {
  let profile: WorkProfile = { overhead: 0, multiplier: 1 };
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item === undefined) continue;
    profile = composeWork(
      itemWorkProfile(item, items, index + 1, atPatternEnd, subjectLength, caseInsensitive),
      profile,
    );
  }
  return profile;
}

function newFrame(open: number, lookaround: boolean): Frame {
  return {
    open,
    branches: [newBranch()],
    variableQuantifier: false,
    nestedVariableQuantifier: false,
    nestedOverlappingAlternation: false,
    current: undefined,
    previous: undefined,
    lookaround,
  };
}

/** Records that the current branch encountered a non-literal construct. */
function markOpen(frame: Frame): void {
  const branch = currentBranch(frame);
  if (branch === undefined) return;
  branch.closed = false;
  branch.acceptingPrefix = false;
  branch.lastPrefixStart = branch.leadingPrefix.length;
}

/** Prevents a trailing quantifier on a zero-width construct from rolling back an earlier literal. */
function resetPrefixAnchor(frame: Frame): void {
  const branch = currentBranch(frame);
  if (branch !== undefined) branch.lastPrefixStart = branch.leadingPrefix.length;
}

/** Appends literal text to the current branch's guaranteed leading prefix when still accepting. */
function appendLiteral(frame: Frame, text: string): void {
  const branch = currentBranch(frame);
  if (branch === undefined) return;
  branch.lastPrefixStart = branch.leadingPrefix.length;
  if (branch.acceptingPrefix) branch.leadingPrefix += text;
}

/**
 * Updates branch prefix and closedness when a quantifier applies to the previous atom.
 *
 * Any quantifier other than an exact `{1}` opens the branch for alternation overlap and stops
 * extending `leadingPrefix` (so `a{2}b` cannot masquerade as `ab`). When `min === 0`, the
 * optional atom's contribution to `leadingPrefix` is removed.
 */
function applyQuantifierToBranch(frame: Frame, bounds: QuantifierBounds): void {
  if (!bounds.variable && bounds.min === 1 && bounds.max === 1) return;
  const branch = currentBranch(frame);
  if (branch === undefined) return;
  branch.closed = false;
  branch.acceptingPrefix = false;
  if (bounds.min === 0) {
    branch.leadingPrefix = branch.leadingPrefix.slice(0, branch.lastPrefixStart);
  }
  branch.lastPrefixStart = branch.leadingPrefix.length;
}

/** Starts a new consuming atom at this level, keeping the previous one for an adjacency test. */
function noteAtom(frame: Frame, operand: Operand): void {
  frame.previous = frame.current?.variable === true ? frame.current : undefined;
  frame.current = { operand, variable: false };
}

/**
 * Records that the current atom carries a quantifier, and refuses a run of adjacent variable
 * quantifiers whose operands can match the same text.
 *
 * Two optional `a`s in a row are the same exponential family as `(a+)+`: the engine chooses how
 * each of them partitions the same input, so `n` optionals have 2ⁿ paths. A separator neither
 * operand can match, such as the digits after the letters in `[A-Za-z]+[0-9]+`, leaves only one
 * partition and is admitted.
 */
function markQuantified(
  frame: Frame,
  bounds: QuantifierBounds | undefined,
  caseInsensitive: boolean,
  refusal: RefusalSink,
): void {
  if (bounds === undefined || !bounds.variable) return;
  frame.variableQuantifier = true;
  const current = frame.current;
  if (current === undefined) return;
  current.variable = true;
  const previous = frame.previous;
  if (
    previous !== undefined &&
    operandsOverlapWithFlags(previous.operand, current.operand, caseInsensitive)
  ) {
    refusal.adjacent ??=
      'a run of adjacent variable quantifiers can match the same text, which backtracks exponentially as the run grows; separate them with a character one operand cannot match, such as `[A-Za-z]+[0-9]+` instead of `[A-Za-z0-9]+[A-Za-z0-9]+`';
  }
}

/** The one mutable sink the walk fills: the first named ambiguity it proves. */
interface RefusalSink {
  adjacent: string | undefined;
}

/**
 * The classic catastrophic-backtracking shapes, as a structural scan of the source text.
 *
 * The three families are the ones an author can write by accident and an engine cannot escape:
 *
 * - **A repeated group whose body is itself variable** (`(a+)+`, `(\w*)*`, `(a?)+`): the inner
 *   repetition is free to re-partition the same text, so the outer one explores an exponential
 *   number of partitions.
 * - **A repeated group whose alternation has branches that can match the same prefix**
 *   (`(a|ab)+`, `(?:(?:a|aa))*`): the same text is reachable two ways, which is the same
 *   exponential multiplicity written differently.
 * - **A run of adjacent variable quantifiers over overlapping operands** (`a?a?…a{n}b`,
 *   `\d*\d*…`): each quantifier partitions the same text again, which is the first family with
 *   no group to hang it on.
 *
 * This is a conservative analysis of a literal pattern, not a proof: it walks groups, escapes
 * and character classes so that `[{]` is not read as a group, and it refuses only constructs it
 * can name. A pattern it passes is still bounded by the per-call work ceiling. It runs at compile
 * time for a literal and, for a computed pattern, before every call.
 */
export function unsafePattern(pattern: string, flags?: string): string | undefined {
  return analysePattern(pattern, 0, flags ?? '').unsafe;
}

/**
 * Reads one character class, returning its ranges and the index after the closing `]`.
 *
 * A class whose escape names a set the scan cannot enumerate (a property escape, an unrecognised
 * escape) is marked `unknown`, which makes every overlap comparison conservative.
 */
interface ClassRead {
  readonly next: number;
  readonly ranges: readonly (readonly [number, number])[];
  readonly negated: boolean;
  readonly unknown: boolean;
}

interface ClassElement {
  readonly next: number;
  readonly code?: number;
  readonly ranges?: readonly (readonly [number, number])[];
  readonly unknown?: boolean;
}

function classElement(source: string, index: number): ClassElement {
  const character = source[index] ?? '';
  if (character !== '\\') {
    const code = source.codePointAt(index) ?? 0;
    return { next: index + (code > 0xffff ? 2 : 1), code };
  }
  const escaped = source[index + 1] ?? '';
  if (escaped === 'd') return { next: index + 2, ranges: DIGIT_RANGES };
  if (escaped === 'w') return { next: index + 2, ranges: WORD_RANGES };
  if (escaped === 's') return { next: index + 2, ranges: SPACE_RANGES };
  if (escaped === 'p' || escaped === 'P') {
    const close = source.indexOf('}', index + 2);
    return { next: close === -1 ? index + 2 : close + 1, unknown: true };
  }
  const text = escapeText(escaped);
  if (text === undefined) return { next: index + 2, unknown: true };
  return { next: index + 2, code: text.codePointAt(0) ?? 0 };
}

function readCharacterClass(source: string, start: number): ClassRead {
  let index = start + 1;
  let negated = false;
  if (source[index] === '^') {
    negated = true;
    index += 1;
  }
  const ranges: (readonly [number, number])[] = [];
  let unknown = false;
  while (index < source.length) {
    // In ECMAScript `/u` mode, `]` closes a character class even as its first element (`[]` and `[^]`).
    if (source[index] === ']') {
      return { next: index + 1, ranges, negated, unknown };
    }
    const element = classElement(source, index);
    index = element.next;
    if (element.unknown === true) {
      unknown = true;
      continue;
    }
    if (element.ranges !== undefined) {
      for (const range of element.ranges) ranges.push(range);
      continue;
    }
    const from = element.code ?? 0;
    if (source[index] === '-' && source[index + 1] !== undefined && source[index + 1] !== ']') {
      const toElement = classElement(source, index + 1);
      index = toElement.next;
      if (toElement.unknown === true || toElement.ranges !== undefined) {
        ranges.push([from, from]);
        unknown = true;
        continue;
      }
      const to = toElement.code ?? 0;
      ranges.push(to >= from ? [from, to] : [from, from]);
      continue;
    }
    ranges.push([from, from]);
  }
  return { next: index, ranges, negated, unknown };
}

/** The operand a class read states, or `unknown` when it named a set the scan cannot compare. */
function operandFromClass(read: ClassRead): Operand {
  return read.unknown
    ? { kind: 'unknown' }
    : { kind: 'set', ranges: read.ranges, negated: read.negated };
}

/** Skips `{...}` after a `\p`, `\P` or `\u` escape, or the single character of a short escape. */
function skipBraced(source: string, index: number): number {
  const close = source.indexOf('}', index);
  return close === -1 ? source.length : close + 1;
}

function skipAngle(source: string, index: number): number {
  const close = source.indexOf('>', index);
  return close === -1 ? source.length : close + 1;
}

/** The index after the operand of an escape whose first set the scan does not decode. */
function skipUnknownEscape(source: string, index: number, escaped: string): number {
  const afterEscape = index + 2;
  switch (escaped) {
    case 'p':
    case 'P':
      return skipBraced(source, afterEscape);
    case 'k':
      return skipAngle(source, afterEscape);
    case 'u':
      return source[afterEscape] === '{'
        ? skipBraced(source, afterEscape + 1)
        : Math.min(afterEscape + 4, source.length);
    case 'x':
      return Math.min(afterEscape + 2, source.length);
    case 'c':
      return Math.min(afterEscape + 1, source.length);
    default:
      if (/^[1-9]$/.test(escaped)) {
        let cursor = afterEscape;
        while (cursor < source.length && /^[0-9]$/.test(source[cursor] ?? '')) {
          cursor += 1;
        }
        return cursor;
      }
      return afterEscape;
  }
}

/**
 * Walks a pattern once, stating the first family it refuses and a conservative work bound.
 *
 * The walk understands the constructs that hide a parenthesis, a quantifier or a character set:
 * an escape (`\(`, `\{`, `\d`), a character class (`[{]`), a group prefix (`(?:`, `(?<=`), and a
 * quantifier (`{2,}`). Everything else is read one code point at a time. A group's proven prefix
 * travels to the enclosing branch, so one level of nesting cannot hide an outer repetition's
 * shape, and the same walk records which adjacent quantifiers share an operand set.
 */
function analysePattern(pattern: string, subjectLength: number, flags = ''): PatternAnalysis {
  if (pattern.length > REGEX_PATTERN_LIMIT) {
    return {
      unsafe: `the pattern is ${String(pattern.length)} code units, longer than the ${String(REGEX_PATTERN_LIMIT)}-code-unit limit for a bounded match`,
      work: WORK_CAP,
    };
  }
  const multiline = flags.includes('m');
  const caseInsensitive = flags.includes('i');
  const groups: GroupSpan[] = [];
  const root = newFrame(-1, false);
  const stack: Frame[] = [];
  const top = (): Frame => stack[stack.length - 1] ?? root;
  const refusal: RefusalSink = { adjacent: undefined };
  let previousWasQuantifier = false;
  let index = 0;
  while (index < pattern.length) {
    const character = pattern[index] ?? '';
    if (character === '\\') {
      const escaped = pattern[index + 1] ?? '';
      const frame = top();
      const branch = activeBranch(frame);
      if (escaped === 'd' || escaped === 'D') {
        const operand: Operand = { kind: 'set', ranges: DIGIT_RANGES, negated: escaped === 'D' };
        noteAtom(frame, operand);
        markOpen(frame);
        branch.atStart = false;
        branch.items.push({ kind: 'atom', operand, singleChar: true, bounds: undefined });
      } else if (escaped === 'w' || escaped === 'W') {
        const operand: Operand = { kind: 'set', ranges: WORD_RANGES, negated: escaped === 'W' };
        noteAtom(frame, operand);
        markOpen(frame);
        branch.atStart = false;
        branch.items.push({ kind: 'atom', operand, singleChar: true, bounds: undefined });
      } else if (escaped === 's' || escaped === 'S') {
        const operand: Operand = { kind: 'set', ranges: SPACE_RANGES, negated: escaped === 'S' };
        noteAtom(frame, operand);
        markOpen(frame);
        branch.atStart = false;
        branch.items.push({ kind: 'atom', operand, singleChar: true, bounds: undefined });
      } else if (escaped === 'b' || escaped === 'B') {
        // Word boundaries consume no input and do not separate adjacent variable quantifiers
        // (for example, `a?\Ba?` still lets both quantifiers partition the same text).
        resetPrefixAnchor(frame);
        branch.atStart = false;
        branch.items.push({ kind: 'assertion' });
      } else if (/^[1-9]$/.test(escaped) || escaped === 'k') {
        // A backreference matches whatever an earlier group captured; its length is not a
        // property of the source, so it joins the bound as a variable of the subject length.
        noteAtom(frame, { kind: 'unknown' });
        markOpen(frame);
        branch.atStart = false;
        branch.items.push({ kind: 'backref', bounds: undefined });
      } else if (escapeText(escaped) !== undefined) {
        const text = escapeText(escaped) ?? escaped;
        const operand: Operand = { kind: 'text', text };
        noteAtom(frame, operand);
        appendLiteral(frame, text);
        branch.atStart = false;
        branch.items.push({ kind: 'atom', operand, singleChar: true, bounds: undefined });
      } else {
        const operand: Operand = { kind: 'unknown' };
        noteAtom(frame, operand);
        markOpen(frame);
        branch.atStart = false;
        branch.items.push({ kind: 'atom', operand, singleChar: false, bounds: undefined });
      }
      previousWasQuantifier = false;
      index = skipUnknownEscape(pattern, index, escaped);
      continue;
    }
    if (character === '[') {
      const read = readCharacterClass(pattern, index);
      const frame = top();
      const operand = operandFromClass(read);
      noteAtom(frame, operand);
      markOpen(frame);
      const branch = activeBranch(frame);
      branch.atStart = false;
      branch.items.push({
        kind: 'atom',
        operand,
        singleChar: !read.unknown,
        bounds: undefined,
      });
      previousWasQuantifier = false;
      index = read.next;
      continue;
    }
    if (character === '.') {
      const frame = top();
      const operand: Operand = { kind: 'any' };
      noteAtom(frame, operand);
      markOpen(frame);
      const branch = activeBranch(frame);
      branch.atStart = false;
      branch.items.push({ kind: 'atom', operand, singleChar: false, bounds: undefined });
      previousWasQuantifier = false;
      index += 1;
      continue;
    }
    if (character === '(') {
      if (isInlineModifierGroup(pattern, index)) {
        return {
          unsafe:
            'inline modifier groups such as `(?i:...)` are not supported; pass `i`, `m`, or `s` in the `flags` argument instead',
          work: WORK_CAP,
        };
      }
      stack.push(newFrame(index, groupIsLookaround(pattern, index)));
      previousWasQuantifier = false;
      index = afterGroupPrefix(pattern, index);
      continue;
    }
    if (character === ')') {
      const frame = stack.pop();
      if (frame === undefined) {
        previousWasQuantifier = false;
        index += 1;
        continue;
      }
      const leadingPrefix = commonPrefix(frame.branches);
      const closed = frame.branches.length === 1 && frame.branches[0]?.closed === true;
      const overlapping = branchesOverlap(frame, caseInsensitive);
      const body: GroupBody = {
        hasQuantifier: frame.variableQuantifier || frame.nestedVariableQuantifier,
        hasOverlappingAlternation: overlapping || frame.nestedOverlappingAlternation,
        leadingPrefix,
        closed,
      };
      groups.push({
        source: pattern.slice(afterGroupPrefix(pattern, frame.open), index),
        quantified: quantifierRepeats(pattern, index + 1),
        body,
      });
      const bounds = quantifierBounds(pattern, index + 1);
      const parent = top();
      const parentBranch = activeBranch(parent);
      const bodyZeroWidth = frame.branches.every((branch) => branch.items.every(isZeroWidthItem));
      const groupZeroWidth = frame.lookaround || bodyZeroWidth || bounds?.max === 0;
      if (!groupZeroWidth) noteAtom(parent, operandFromBody(body));
      const groupProfile = sumWork(
        frame.branches.map((branch) =>
          branchWork(branch.items, subjectLength, caseInsensitive, false),
        ),
        !overlapping,
      );
      if (!frame.lookaround) {
        const groupAnchored =
          !multiline &&
          frame.branches.length > 0 &&
          frame.branches.every((branch) => branch.anchoredStart);
        const groupRequired = bounds === undefined || bounds.min >= 1;
        if (parentBranch.atStart && groupAnchored && groupRequired) {
          parentBranch.anchoredStart = true;
        }
      }
      parentBranch.atStart = false;
      parentBranch.items.push({
        kind: 'group',
        profile: groupProfile,
        lookaround: frame.lookaround,
        zeroWidth: bodyZeroWidth,
        leadingOperand: frame.lookaround ? undefined : leadingOperandFromPrefix(body.leadingPrefix),
        bounds,
      });
      if (!groupZeroWidth) markQuantified(parent, bounds, caseInsensitive, refusal);
      else if (bounds?.variable === true && bounds.max > 0) parent.variableQuantifier = true;
      if (body.hasQuantifier) parent.nestedVariableQuantifier = true;
      if (body.hasOverlappingAlternation) parent.nestedOverlappingAlternation = true;
      if (frame.lookaround) {
        resetPrefixAnchor(parent);
      } else {
        const groupQuantified =
          bounds !== undefined && (bounds.variable || bounds.min !== 1 || bounds.max !== 1);
        const enclosing = currentBranch(parent);
        if (enclosing !== undefined) {
          if (bounds !== undefined && bounds.min === 0) {
            markOpen(parent);
          } else if (body.closed && !groupQuantified) {
            appendLiteral(parent, body.leadingPrefix);
          } else {
            if (enclosing.acceptingPrefix && body.leadingPrefix !== '') {
              enclosing.leadingPrefix += body.leadingPrefix;
            }
            markOpen(parent);
          }
        }
      }
      previousWasQuantifier = bounds !== undefined;
      index += 1 + quantifierLength(pattern, index + 1);
      continue;
    }
    if (character === '|') {
      const frame = top();
      frame.current = undefined;
      frame.previous = undefined;
      frame.branches.push(newBranch());
      previousWasQuantifier = false;
      index += 1;
      continue;
    }
    const bounds = quantifierBounds(pattern, index);
    if (bounds !== undefined) {
      // A `?` directly after an actual quantifier token is the lazy marker, not a second
      // repetition. Tracking the prior token explicitly avoids mistaking an escaped literal
      // (`\??`, `\*?`, `\+?`, `\}?`) or property escape (`\p{L}?`) for a lazy quantifier.
      if (character === '?' && previousWasQuantifier) {
        previousWasQuantifier = false;
        index += 1;
        continue;
      }
      const frame = top();
      if (bounds.max === 0) {
        // A `{0}` (or `{0,0}`) repetition consumes nothing; keep any preceding variable
        // quantifier as the active predecessor so a zero-width atom cannot split a run.
        frame.current = frame.previous;
        frame.previous = undefined;
      } else {
        markQuantified(frame, bounds, caseInsensitive, refusal);
      }
      applyQuantifierToBranch(frame, bounds);
      const branch = activeBranch(frame);
      const lastItem = branch.items[branch.items.length - 1];
      if (lastItem !== undefined && lastItem.kind !== 'assertion') {
        lastItem.bounds = bounds;
      }
      previousWasQuantifier = true;
      index += quantifierLength(pattern, index);
      continue;
    }
    if (character === '^' || character === '$') {
      // An assertion consumes nothing; it separates runs that would otherwise look adjacent.
      const frame = top();
      frame.current = undefined;
      frame.previous = undefined;
      resetPrefixAnchor(frame);
      const branch = activeBranch(frame);
      if (character === '^' && !multiline && branch.atStart) {
        branch.anchoredStart = true;
      } else if (character === '$') {
        branch.atStart = false;
      }
      branch.items.push({ kind: 'assertion' });
      previousWasQuantifier = false;
      index += 1;
      continue;
    }
    const codePoint = pattern.codePointAt(index) ?? 0;
    const text = String.fromCodePoint(codePoint);
    const frame = top();
    const operand: Operand = { kind: 'text', text };
    noteAtom(frame, operand);
    appendLiteral(frame, text);
    const branch = activeBranch(frame);
    branch.atStart = false;
    branch.items.push({ kind: 'atom', operand, singleChar: true, bounds: undefined });
    previousWasQuantifier = false;
    index += text.length;
  }
  const rootProfile = sumWork(
    root.branches.map((branch) => branchWork(branch.items, subjectLength, caseInsensitive, true)),
  );
  const perStartWork = Math.max(1, addWork(rootProfile.overhead, rootProfile.multiplier));
  const anchoredAtStart =
    !multiline && root.branches.length > 0 && root.branches.every((branch) => branch.anchoredStart);
  const startPositions = anchoredAtStart ? 1 : subjectLength + 1;
  let unsafe = refusal.adjacent;
  if (unsafe === undefined) {
    for (const group of groups) {
      if (!group.quantified) continue;
      if (group.body.hasQuantifier) {
        unsafe = `a repeated group contains a variable quantifier (\`(${group.source})\`), which backtracks exponentially over repeated input; make one repetition do the work, such as \`[A-Za-z]+[0-9]+\` instead of \`([A-Za-z]+[0-9])+\``;
        break;
      }
      if (group.body.hasOverlappingAlternation) {
        unsafe = `a repeated group has alternation branches that can match the same prefix (\`(${group.source})\`), which backtracks exponentially; make the branches disjoint, such as \`(?:ab|ac)+\` instead of \`(a|ab)+\``;
        break;
      }
    }
  }
  return {
    unsafe,
    work: multiplyWork(startPositions, perStartWork),
  };
}

interface CompiledPattern {
  readonly regex: RegExp;
}

/** The `(pattern, flags)` pairs already compiled, oldest first for bounded eviction. */
const COMPILED = new Map<string, CompiledPattern>();

function cacheKey(pattern: string, flags: string): string {
  return `${flags}\u0000${pattern}`;
}

/**
 * Compiles one pattern, or states why it cannot be compiled.
 *
 * A `SyntaxError` from the engine is data: a computed pattern that does not parse is a
 * value-stated refusal the report can name, not an exception a host sees. The cache is bounded
 * because a document can write an unbounded number of distinct computed patterns, and a
 * process-global map an input can grow is a leak.
 */
export function compileRegex(
  pattern: string,
  canonical: string,
): { readonly kind: 'ok'; readonly regex: RegExp } | RegexRefusal {
  const key = cacheKey(pattern, canonical);
  const cached = COMPILED.get(key);
  if (cached !== undefined) {
    // Refresh the recency of a hit, so the entries evicted are the least recently used.
    COMPILED.delete(key);
    COMPILED.set(key, cached);
    return { kind: 'ok', regex: cached.regex };
  }
  let regex: RegExp;
  try {
    regex = new RegExp(pattern, canonical);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { kind: 'invalid-pattern', detail };
  }
  COMPILED.set(key, { regex });
  if (COMPILED.size > REGEX_CACHE_LIMIT) {
    const oldest = COMPILED.keys().next();
    if (!oldest.done) COMPILED.delete(oldest.value);
  }
  return { kind: 'ok', regex };
}

/** A refusal as the `ENGINE_ERROR` the evaluator reports at the call's path. */
export function regexRefusalError(refusal: RegexRefusal, path: string): AxiomError {
  switch (refusal.kind) {
    case 'invalid-flags':
      return new AxiomError('ENGINE_ERROR', `matches: ${refusal.detail}`, path);
    case 'invalid-pattern':
      // Host engines word RegExp SyntaxError messages differently across V8, Hermes, JSC and
      // SpiderMonkey. This detail enters `report.diagnostics[].params.detail` and therefore
      // `reportHash`, so the runtime refusal must stay engine-independent.
      return new AxiomError(
        'ENGINE_ERROR',
        'matches: the pattern is not a valid regular expression',
        path,
      );
    case 'unsafe-pattern':
      return new AxiomError('ENGINE_ERROR', `matches: ${refusal.detail}`, path);
    case 'subject-too-long':
      return new AxiomError('ENGINE_ERROR', `matches: ${refusal.detail}`, path);
  }
}

/**
 * `matches(s, pattern, flags?)`: an unanchored Unicode search, or the refusal that stops it.
 *
 * The subject cap is checked before compilation, so an oversized input is refused whether or
 * not the pattern would have matched, and the answer is never a silent `false`. The work ceiling
 * is checked at this call's subject length, so a pattern that is ordinary over a short value is
 * not refused for it, and a shape the structural scan did not name still cannot outlast the
 * budget.
 */
export function matchRegex(
  subject: string,
  pattern: string,
  flags: string,
): { readonly kind: 'tested'; readonly matched: boolean } | RegexRefusal {
  const length = codePointLength(subject);
  if (length > REGEX_SUBJECT_LIMIT) {
    return {
      kind: 'subject-too-long',
      detail: `the subject is ${String(length)} code points, longer than the ${String(REGEX_SUBJECT_LIMIT)}-code-point limit for a pattern check`,
    };
  }
  const canonical = canonicalFlags(flags);
  if (canonical.kind !== 'ok') return canonical;
  const analysis = analysePattern(pattern, length, canonical.flags);
  // A pattern the artifact states literally was analysed at compile time; a pattern that
  // arrived as a value is analysed here, with the same rule.
  if (analysis.unsafe !== undefined) {
    return { kind: 'unsafe-pattern', detail: analysis.unsafe };
  }
  const compiled = compileRegex(pattern, canonical.flags);
  if (compiled.kind !== 'ok') return compiled;
  if (analysis.work > REGEX_MATCH_WORK_LIMIT) {
    return {
      kind: 'unsafe-pattern',
      detail: `the pattern exceeds the ${String(REGEX_MATCH_WORK_LIMIT)}-step work budget on a ${String(length)}-code-point subject; shorten the subject or simplify the pattern`,
    };
  }
  return { kind: 'tested', matched: compiled.regex.test(subject) };
}
