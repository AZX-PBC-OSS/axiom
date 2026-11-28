import { AxiomError } from '../model/errors.js';
import { codePointLength } from './strings.js';

/**
 * The bounded ASCII pattern subset `ascii_match` applies.
 *
 * The subset is compiled into a small matcher rather than handed to the host's regular
 * expression engine: a general engine backtracks, and a pattern such as `(a|aa)+` is
 * inside the subset yet exponential on a hostile subject. Every node here maps a set of
 * reachable subject positions to the set it reaches, so one node is applied once per
 * enclosing pass rather than once per position it could start from, and no construct
 * backtracks at all.
 */

/** Pattern length cap. */
const MAX_PATTERN_CODE_POINTS = 256;

/** Subject length cap. */
const MAX_SUBJECT_CODE_POINTS = 4096;

/** Quantifier repetition cap. */
const MAX_QUANTIFIER_REPEATS = 1024;

type PatternAtom =
  | { readonly kind: 'char'; readonly code: number }
  | { readonly kind: 'any' }
  | {
      readonly kind: 'class';
      readonly negated: boolean;
      readonly ranges: readonly (readonly [number, number])[];
    }
  | { readonly kind: 'anchor_start' }
  | { readonly kind: 'anchor_end' }
  | { readonly kind: 'group'; readonly alternation: Alternation };

interface Repeat {
  readonly atom: PatternAtom;
  readonly min: number;
  readonly max: number;
}

interface Sequence {
  readonly repeats: readonly Repeat[];
}

interface Alternation {
  readonly branches: readonly Sequence[];
}

/** A validated pattern, in the closed form the matcher walks. */
export interface CompiledPattern {
  readonly alternation: Alternation;
}

/** The supported escapes: the four metacharacters and the backslash itself. */
const ESCAPES: ReadonlyMap<string, string> = new Map([
  ['\\', '\\'],
  ['.', '.'],
  ['-', '-'],
  ['[', '['],
  [']', ']'],
]);

function refusePattern(message: string): never {
  // No path: `ascii_match` is the operator, not a location a report can point at. A pattern
  // is either a literal the compiler already checked or a value read from a field, and this
  // module is handed the text alone; naming the operator in `params.path` made the report
  // claim the expression was at `ascii_match`, which no reader can resolve.
  throw new AxiomError('PATTERN_UNSUPPORTED', message);
}

function isAscii(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    if ((text.charCodeAt(index) ?? 0) > 0x7e) return false;
  }
  return true;
}

/** Whether a repeat node anywhere in the atom already repeats, which makes a second quantifier nested. */
function containsQuantifier(atom: PatternAtom): boolean {
  if (atom.kind !== 'group') return false;
  for (const branch of atom.alternation.branches) {
    for (const repeat of branch.repeats) {
      if (repeat.min !== 1 || repeat.max !== 1) return true;
      if (containsQuantifier(repeat.atom)) return true;
    }
  }
  return false;
}

class PatternParser {
  private readonly source: string;
  private index = 0;

  constructor(source: string) {
    this.source = source;
  }

  parse(): Alternation {
    if (this.source === '') refusePattern('a pattern must not be empty');
    const alternation = this.parseAlternation();
    if (this.index !== this.source.length) {
      refusePattern(`unexpected \`${this.source[this.index] ?? ''}\` in the pattern`);
    }
    return alternation;
  }

  private peek(): string {
    return this.source[this.index] ?? '';
  }

  private parseAlternation(): Alternation {
    const branches: Sequence[] = [this.parseSequence()];
    while (this.peek() === '|') {
      this.index += 1;
      branches.push(this.parseSequence());
    }
    return { branches };
  }

  private parseSequence(): Sequence {
    const repeats: Repeat[] = [];
    while (this.index < this.source.length) {
      const character = this.peek();
      if (character === '|' || character === ')') break;
      repeats.push(this.parseQuantified());
    }
    if (repeats.length === 0) {
      refusePattern('an empty alternative would match without consuming input');
    }
    return { repeats };
  }

  private parseQuantified(): Repeat {
    const atom = this.parseAtom();
    const quantifier = this.parseQuantifier();
    if (quantifier === undefined) return { atom, min: 1, max: 1 };
    if (atom.kind === 'anchor_start' || atom.kind === 'anchor_end') {
      refusePattern('an anchor cannot be quantified');
    }
    if (containsQuantifier(atom)) {
      refusePattern('a nested quantifier is outside the supported subset');
    }
    return { atom, min: quantifier.min, max: quantifier.max };
  }

  private parseQuantifier(): { readonly min: number; readonly max: number } | undefined {
    const character = this.peek();
    if (character === '?') {
      this.index += 1;
      return { min: 0, max: 1 };
    }
    if (character === '*') {
      this.index += 1;
      return { min: 0, max: Number.POSITIVE_INFINITY };
    }
    if (character === '+') {
      this.index += 1;
      return { min: 1, max: Number.POSITIVE_INFINITY };
    }
    if (character !== '{') return undefined;
    this.index += 1;
    const min = this.parseCount();
    if (this.peek() === '}') {
      this.index += 1;
      return { min, max: min };
    }
    if (this.peek() !== ',') refusePattern('a quantifier must be `{n}` or `{n,m}`');
    this.index += 1;
    const max = this.parseCount();
    if (this.peek() !== '}') refusePattern('a quantifier must be `{n}` or `{n,m}`');
    this.index += 1;
    if (max < min) refusePattern('a quantifier upper bound is below its lower bound');
    return { min, max };
  }

  private parseCount(): number {
    const start = this.index;
    while (/[0-9]/.test(this.peek())) this.index += 1;
    const text = this.source.slice(start, this.index);
    if (text === '') refusePattern('a quantifier needs a repeat count');
    const count = Number(text);
    if (!Number.isSafeInteger(count) || count > MAX_QUANTIFIER_REPEATS) {
      refusePattern(`a quantifier must not exceed ${String(MAX_QUANTIFIER_REPEATS)} repeats`);
    }
    return count;
  }

  private parseAtom(): PatternAtom {
    const character = this.peek();
    if (character === '') refusePattern('unexpected end of pattern');
    if (character === '^') {
      this.index += 1;
      return { kind: 'anchor_start' };
    }
    if (character === '$') {
      this.index += 1;
      return { kind: 'anchor_end' };
    }
    if (character === '.') {
      this.index += 1;
      return { kind: 'any' };
    }
    if (character === '(') {
      this.index += 1;
      if (this.peek() === '?') {
        refusePattern('lookaround, named groups and inline flags are outside the subset');
      }
      const alternation = this.parseAlternation();
      if (this.peek() !== ')') refusePattern('unbalanced `(` in the pattern');
      this.index += 1;
      return { kind: 'group', alternation };
    }
    if (character === '[') return { kind: 'class', ...this.parseClass() };
    if (character === '\\') {
      const escape = this.source[this.index + 1];
      const literal = escape === undefined ? undefined : ESCAPES.get(escape);
      if (literal === undefined) {
        refusePattern('only the escapes `\\.`, `\\-`, `\\[`, `\\]` and `\\\\` are supported');
      }
      this.index += 2;
      return { kind: 'char', code: literal.codePointAt(0) ?? 0 };
    }
    if (character === ')' || character === '|') {
      refusePattern(`unexpected \`${character}\` in the pattern`);
    }
    if (character === '*' || character === '+' || character === '?' || character === '{') {
      refusePattern(`a quantifier \`${character}\` has nothing to repeat`);
    }
    if (character === '}') refusePattern('unmatched `}` in the pattern');
    this.index += 1;
    return { kind: 'char', code: character.codePointAt(0) ?? 0 };
  }

  private parseClass(): {
    readonly negated: boolean;
    readonly ranges: readonly (readonly [number, number])[];
  } {
    this.index += 1;
    let negated = false;
    if (this.peek() === '^') {
      negated = true;
      this.index += 1;
    }
    const ranges: (readonly [number, number])[] = [];
    let closed = false;
    while (this.index < this.source.length) {
      const character = this.peek();
      if (character === ']') {
        this.index += 1;
        closed = true;
        break;
      }
      const from = this.parseClassCharacter();
      if (this.peek() === '-' && this.source[this.index + 1] !== ']') {
        this.index += 1;
        const to = this.parseClassCharacter();
        if (to < from) refusePattern('a character range is written backwards');
        ranges.push([from, to]);
        continue;
      }
      ranges.push([from, from]);
    }
    if (!closed) refusePattern('unbalanced `[` in the pattern');
    if (ranges.length === 0) refusePattern('an empty character class is outside the subset');
    return { negated, ranges };
  }

  private parseClassCharacter(): number {
    const character = this.peek();
    if (character === '') refusePattern('unexpected end of a character class');
    if (character === '[') refusePattern('a nested character class is outside the subset');
    if (character === '\\') {
      const escape = this.source[this.index + 1];
      const literal = escape === undefined ? undefined : ESCAPES.get(escape);
      if (literal === undefined) {
        refusePattern('a character class supports only the `\\.`, `\\-`, `\\[` and `\\]` escapes');
      }
      this.index += 2;
      return literal.codePointAt(0) ?? 0;
    }
    this.index += 1;
    return character.codePointAt(0) ?? 0;
  }
}

/**
 * Compiles a pattern into the closed subset, refusing anything outside it
 * and any pattern over the length cap.
 */
export function compilePattern(source: string): CompiledPattern {
  if (!isAscii(source)) refusePattern('a pattern must be ASCII');
  if (codePointLength(source) > MAX_PATTERN_CODE_POINTS) {
    refusePattern(`a pattern must not exceed ${String(MAX_PATTERN_CODE_POINTS)} code points`);
  }
  return { alternation: new PatternParser(source).parse() };
}

/** The code points of a subject, refusing one over the length cap. */
function subjectCodePoints(subject: string): readonly number[] {
  // A UTF-16 length is never shorter than the code-point count, so twice the cap is a sound
  // early refusal for a subject that could not fit; the exact count is checked below.
  if (subject.length > MAX_SUBJECT_CODE_POINTS * 2) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `an ascii_match subject must not exceed ${String(MAX_SUBJECT_CODE_POINTS)} code points`,
    );
  }
  const codePoints: number[] = [];
  let index = 0;
  while (index < subject.length) {
    const code = subject.codePointAt(index) ?? 0;
    codePoints.push(code);
    index += code > 0xffff ? 2 : 1;
  }
  if (codePoints.length > MAX_SUBJECT_CODE_POINTS) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `an ascii_match subject must not exceed ${String(MAX_SUBJECT_CODE_POINTS)} code points`,
    );
  }
  return codePoints;
}

/**
 * A set of subject positions, one bit per code point plus the end position; the matcher
 * carries sets rather than one start position at a time so every consumer of a node costs
 * one pass over the subject, not one per position it could start from.
 */
type Positions = Uint32Array;

interface MatchState {
  readonly subject: readonly number[];
  /** 32-bit words a position set spans. */
  readonly words: number;
  /** Counted steps, so a hostile pattern cannot run unbounded (`MAX_MATCH_WORK`). */
  work: number;
}

/**
 * The step cap, where a step is one visited subject position or one 32-bit word of a
 * position set — the only two things the matcher spends time on. The matcher is polynomial
 * in the two published caps, so this only trips on a pattern built to
 * spend the whole polynomial (measured: a bounded `{0,1024}` repeat over the subject cap,
 * about 130 ms here); refusing loudly is the fail-closed answer where
 * silently spending a request's latency is not.
 */
const MAX_MATCH_WORK = 24_000_000;

function charge(state: MatchState, steps: number): void {
  state.work += steps;
  if (state.work > MAX_MATCH_WORK) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `an ascii_match pattern exceeded its ${String(MAX_MATCH_WORK)}-step work budget on this subject`,
    );
  }
}

function inRanges(ranges: readonly (readonly [number, number])[], code: number): boolean {
  for (const [from, to] of ranges) {
    if (code >= from && code <= to) return true;
  }
  return false;
}

function emptyPositions(state: MatchState): Positions {
  return new Uint32Array(state.words);
}

function isPositionsEmpty(set: Positions): boolean {
  for (const word of set) if (word !== 0) return false;
  return true;
}

function hasPosition(set: Positions, position: number): boolean {
  return (((set[position >>> 5] ?? 0) >>> (position & 31)) & 1) === 1;
}

function addPosition(set: Positions, position: number): void {
  set[position >>> 5] = (set[position >>> 5] ?? 0) | (1 << (position & 31));
}

/** Visits every position of a set, charging one step per position and per word scanned. */
function forEachPosition(
  state: MatchState,
  set: Positions,
  visit: (position: number) => void,
): void {
  for (let word = 0; word < set.length; word += 1) {
    let bits = set[word] ?? 0;
    while (bits !== 0) {
      const lowest = bits & -bits;
      visit(word * 32 + 31 - Math.clz32(lowest));
      bits &= bits - 1;
      charge(state, 1);
    }
  }
  charge(state, set.length);
}

/** Adds every position of `source` to `target`. */
function addAllPositions(state: MatchState, target: Positions, source: Positions): void {
  for (let word = 0; word < target.length; word += 1) {
    target[word] = (target[word] ?? 0) | (source[word] ?? 0);
  }
  charge(state, target.length);
}

/** The positions `source` holds that `covered` does not. */
function newPositions(state: MatchState, source: Positions, covered: Positions): Positions {
  const added = new Uint32Array(source.length);
  for (let word = 0; word < source.length; word += 1) {
    added[word] = (source[word] ?? 0) & ~(covered[word] ?? 0);
  }
  charge(state, source.length);
  return added;
}

function transformAtom(state: MatchState, atom: PatternAtom, input: Positions): Positions {
  if (atom.kind === 'group') return transformAlternation(state, atom.alternation, input);
  const output = emptyPositions(state);
  switch (atom.kind) {
    case 'anchor_start':
      if (hasPosition(input, 0)) addPosition(output, 0);
      charge(state, 1);
      break;
    case 'anchor_end': {
      const end = state.subject.length;
      if (hasPosition(input, end)) addPosition(output, end);
      charge(state, 1);
      break;
    }
    case 'char':
      forEachPosition(state, input, (position) => {
        if (position < state.subject.length && state.subject[position] === atom.code) {
          addPosition(output, position + 1);
        }
      });
      break;
    case 'any':
      forEachPosition(state, input, (position) => {
        if (position < state.subject.length) addPosition(output, position + 1);
      });
      break;
    case 'class':
      forEachPosition(state, input, (position) => {
        if (position >= state.subject.length) return;
        const member = inRanges(atom.ranges, state.subject[position] ?? 0);
        if (member !== atom.negated) addPosition(output, position + 1);
      });
      break;
  }
  return output;
}

function transformRepeat(state: MatchState, repeat: Repeat, input: Positions): Positions {
  if (repeat.min === 1 && repeat.max === 1) return transformAtom(state, repeat.atom, input);
  const output = repeat.min === 0 ? Uint32Array.from(input) : emptyPositions(state);
  let current = input;
  if (repeat.max !== Number.POSITIVE_INFINITY) {
    for (let count = 1; count <= repeat.max; count += 1) {
      current = transformAtom(state, repeat.atom, current);
      if (isPositionsEmpty(current)) break;
      if (count >= repeat.min) addAllPositions(state, output, current);
      charge(state, 1);
    }
    return output;
  }
  // Unbounded: the positions reached in exactly `min` repetitions, then every position
  // reachable from them. Expanding only the positions a level has not seen before is what
  // keeps `(a|aa)*(a|aa)*` linear in the subject rather than cubic: walking level sets to
  // a fixed point re-walks every reachable position at every level.
  for (let count = 1; count <= repeat.min; count += 1) {
    current = transformAtom(state, repeat.atom, current);
    if (isPositionsEmpty(current)) return output;
    charge(state, 1);
  }
  addAllPositions(state, output, current);
  let frontier = current;
  while (!isPositionsEmpty(frontier)) {
    frontier = newPositions(state, transformAtom(state, repeat.atom, frontier), output);
    addAllPositions(state, output, frontier);
  }
  return output;
}

function transformSequence(state: MatchState, sequence: Sequence, input: Positions): Positions {
  let positions = input;
  for (const repeat of sequence.repeats) {
    positions = transformRepeat(state, repeat, positions);
    if (isPositionsEmpty(positions)) break;
  }
  return positions;
}

function transformAlternation(
  state: MatchState,
  alternation: Alternation,
  input: Positions,
): Positions {
  const output = emptyPositions(state);
  for (const branch of alternation.branches) {
    addAllPositions(state, output, transformSequence(state, branch, input));
  }
  return output;
}

/**
 * `ascii_match(subject, pattern)`: the pattern is anchored to the whole
 * subject, and `^`/`$` additionally assert the two boundaries.
 */
export function matchCompiledPattern(pattern: CompiledPattern, subject: string): boolean {
  const codePoints = subjectCodePoints(subject);
  const state: MatchState = {
    subject: codePoints,
    words: Math.ceil((codePoints.length + 1) / 32),
    work: 0,
  };
  const start = emptyPositions(state);
  addPosition(start, 0);
  return hasPosition(transformAlternation(state, pattern.alternation, start), codePoints.length);
}
