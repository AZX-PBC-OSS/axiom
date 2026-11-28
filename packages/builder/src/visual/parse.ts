import { CONTROLS_BY_PRIMITIVE } from '@azx-pbc/axiom-compiler';
import { AxiomError, copyRestricted, isRecord, isWireValue } from '@azx-pbc/axiom-runtime';
import type { LiteralDomain, LiteralNode, PathNode } from '@azx-pbc/axiom-runtime';
import type {
  OrderedComparison,
  ScalarVisualValue,
  TextMatchOperator,
  VisualExpr,
  VisualList,
} from './vocabulary.js';
import {
  DATE_SPANS,
  FORMAT_CHECKS,
  ORDERED_COMPARISONS,
  PRESENCE_CHECKS,
  TEXT_MATCH_OPERATORS,
} from './vocabulary.js';

/**
 * The boundary read of one visual expression.
 *
 * A store command arrives as whatever a host's form state holds: a value the store must narrow,
 * not one the types state. This module is that narrowing — it turns `unknown` into the closed
 * vocabulary or names the first place the value is not one of its forms, and it does so without a
 * cast. Everything downstream (`emit.ts`, `project.ts`) is then a total switch over the type.
 *
 * The nesting bound is the reader's own: a recursive reader on a hostile value would exhaust the
 * host stack before any later stage could refuse it. A tree past the compiler's expression budget
 * is refused when it is emitted, by the printer, which is where that budget belongs.
 */

/** The deepest a visual expression may nest before the reader refuses it. */
export const MAX_VISUAL_NESTING = 64;

/** One boundary read's outcome: the narrowed visual, or the location and reason it is not one. */
export type VisualParse =
  | { readonly ok: true; readonly visual: VisualExpr }
  | { readonly ok: false; readonly path: string; readonly detail: string };

/** The refusal arm of a read, without the visual success arm of a whole-expression read. */
type Refusal = Extract<VisualParse, { readonly ok: false }>;

/** A narrowed member of a closed vocabulary, or the refusal that it is not one of them. */
interface Choice<T> {
  readonly ok: true;
  readonly choice: T;
}

type Read<T> = Choice<T> | Refusal;

/**
 * Narrows an untrusted value into a visual expression.
 *
 * `path` is the location a refusal is reported at, so the caller's command path reaches the host
 * unchanged.
 */
export function parseVisual(value: unknown, path = '#'): VisualParse {
  return readExpr(value, path, 1);
}

function fail(path: string, detail: string): Refusal {
  return { ok: false, path, detail };
}

/** The literal domains the vocabulary states: every primitive, plus the null literal. */
function isLiteralDomain(value: string): value is LiteralDomain {
  return value === 'null' || Object.hasOwn(CONTROLS_BY_PRIMITIVE, value);
}

function readExpr(value: unknown, path: string, depth: number): VisualParse {
  if (depth > MAX_VISUAL_NESTING) {
    return fail(path, `a visual expression nests at most ${String(MAX_VISUAL_NESTING)} forms deep`);
  }
  if (!isRecord(value)) return fail(path, 'a visual expression is an object with a `kind`');
  const kind = value['kind'];
  if (typeof kind !== 'string') return fail(`${path}.kind`, '`kind` is the form’s name');
  switch (kind) {
    case 'and':
    case 'or':
      return readForm(value, path, ['kind', 'args'], () =>
        readConnective(value, path, kind, depth),
      );
    case 'not':
      return readForm(value, path, ['kind', 'operand'], () =>
        readOperand(value['operand'], `${path}.operand`, depth, (operand) => ({
          kind: 'not',
          operand,
        })),
      );
    case 'comparison':
      return readForm(value, path, ['kind', 'op', 'left', 'right'], () =>
        readComparison(value, path, depth),
      );
    case 'membership':
      return readForm(value, path, ['kind', 'left', 'candidates'], () =>
        readMembership(value, path, depth),
      );
    case 'text_match':
      return readForm(value, path, ['kind', 'op', 'subject', 'text'], () =>
        readTextMatch(value, path, depth),
      );
    case 'check':
      return readForm(value, path, ['kind', 'check', 'path'], () =>
        readPresence(value['check'], value['path'], path),
      );
    case 'format_check':
      return readForm(value, path, ['kind', 'check', 'value'], () => {
        const check = readChoice(value['check'], FORMAT_CHECKS, `${path}.check`);
        if (!check.ok) return check;
        const operand = readScalar(value['value'], `${path}.value`, depth);
        if (!operand.ok) return operand;
        return {
          ok: true,
          visual: { kind: 'format_check', check: check.choice, value: operand.choice },
        };
      });
    case 'unique_value':
      return readForm(value, path, ['kind', 'array'], () => {
        const array = readPath(value['array'], `${path}.array`);
        return array.ok
          ? { ok: true, visual: { kind: 'unique_value', array: array.choice } }
          : array;
      });
    case 'unique_member':
      return readForm(value, path, ['kind', 'array', 'member'], () => {
        const array = readPath(value['array'], `${path}.array`);
        if (!array.ok) return array;
        const member = readPath(value['member'], `${path}.member`);
        if (!member.ok) return member;
        return {
          ok: true,
          visual: { kind: 'unique_member', array: array.choice, member: member.choice },
        };
      });
    case 'count':
      return readForm(value, path, ['kind', 'path', 'op', 'count'], () => {
        const op = readComparisonOperator(value['op'], `${path}.op`);
        if (!op.ok) return op;
        const counted = readPath(value['path'], `${path}.path`);
        if (!counted.ok) return counted;
        const count = readScalar(value['count'], `${path}.count`, depth);
        if (!count.ok) return count;
        return {
          ok: true,
          visual: { kind: 'count', path: counted.choice, op: op.choice, count: count.choice },
        };
      });
    case 'date_window':
      return readForm(value, path, ['kind', 'span', 'op', 'from', 'to', 'amount'], () =>
        readDateWindow(value, path, depth),
      );
    case 'capability':
      return readForm(value, path, ['kind', 'cap'], () => {
        const cap = value['cap'];
        return typeof cap === 'string'
          ? { ok: true, visual: { kind: 'capability', cap } }
          : fail(`${path}.cap`, '`cap` is the capability flag’s name');
      });
    default:
      return fail(`${path}.kind`, `\`${kind}\` is not a visual form`);
  }
}

/** Runs a form's read once the object is known to state no member the form does not declare. */
function readForm(
  value: Readonly<Record<string, unknown>>,
  path: string,
  members: readonly string[],
  read: () => VisualParse,
): VisualParse {
  for (const member of Object.keys(value)) {
    if (members.includes(member)) continue;
    return fail(path, `\`${member}\` is not a member this form states`);
  }
  return read();
}

function readConnective(
  value: Readonly<Record<string, unknown>>,
  path: string,
  kind: 'and' | 'or',
  depth: number,
): VisualParse {
  const args = value['args'];
  if (!Array.isArray(args) || args.length < 2) {
    return fail(`${path}.args`, 'a connective states two or more operands');
  }
  const operands: VisualExpr[] = [];
  for (const [index, arg] of args.entries()) {
    const operand = readExpr(arg, `${path}.args[${String(index)}]`, depth + 1);
    if (!operand.ok) return operand;
    operands.push(operand.visual);
  }
  const [first, second, ...rest] = operands;
  if (first === undefined || second === undefined) {
    return fail(`${path}.args`, 'a connective states two or more operands');
  }
  return { ok: true, visual: { kind, args: [first, second, ...rest] } };
}

/** One nested expression, placed by the form's own shape. */
function readOperand(
  value: unknown,
  path: string,
  depth: number,
  place: (operand: VisualExpr) => VisualExpr,
): VisualParse {
  const operand = readExpr(value, path, depth + 1);
  return operand.ok ? { ok: true, visual: place(operand.visual) } : operand;
}

function readComparison(
  value: Readonly<Record<string, unknown>>,
  path: string,
  depth: number,
): VisualParse {
  const op = readComparisonOperator(value['op'], `${path}.op`);
  if (!op.ok) return op;
  const left = readScalar(value['left'], `${path}.left`, depth);
  if (!left.ok) return left;
  const right = readScalar(value['right'], `${path}.right`, depth);
  if (!right.ok) return right;
  return {
    ok: true,
    visual: { kind: 'comparison', op: op.choice, left: left.choice, right: right.choice },
  };
}

function readMembership(
  value: Readonly<Record<string, unknown>>,
  path: string,
  depth: number,
): VisualParse {
  const left = readScalar(value['left'], `${path}.left`, depth);
  if (!left.ok) return left;
  const candidates = readList(value['candidates'], `${path}.candidates`, depth);
  if (!candidates.ok) return candidates;
  return {
    ok: true,
    visual: { kind: 'membership', left: left.choice, candidates: candidates.choice },
  };
}

function readTextMatch(
  value: Readonly<Record<string, unknown>>,
  path: string,
  depth: number,
): VisualParse {
  const op = readChoice<TextMatchOperator>(value['op'], TEXT_MATCH_OPERATORS, `${path}.op`);
  if (!op.ok) return op;
  const subject = readScalar(value['subject'], `${path}.subject`, depth);
  if (!subject.ok) return subject;
  const text = readScalar(value['text'], `${path}.text`, depth);
  if (!text.ok) return text;
  return {
    ok: true,
    visual: { kind: 'text_match', op: op.choice, subject: subject.choice, text: text.choice },
  };
}

function readDateWindow(
  value: Readonly<Record<string, unknown>>,
  path: string,
  depth: number,
): VisualParse {
  const span = readChoice(value['span'], DATE_SPANS, `${path}.span`);
  if (!span.ok) return span;
  const op = readComparisonOperator(value['op'], `${path}.op`);
  if (!op.ok) return op;
  const from = readScalar(value['from'], `${path}.from`, depth);
  if (!from.ok) return from;
  const to = readScalar(value['to'], `${path}.to`, depth);
  if (!to.ok) return to;
  const amount = readScalar(value['amount'], `${path}.amount`, depth);
  if (!amount.ok) return amount;
  return {
    ok: true,
    visual: {
      kind: 'date_window',
      span: span.choice,
      op: op.choice,
      from: from.choice,
      to: to.choice,
      amount: amount.choice,
    },
  };
}

function readPresence(check: unknown, target: unknown, path: string): VisualParse {
  const narrowed = readChoice(check, PRESENCE_CHECKS, `${path}.check`);
  if (!narrowed.ok) return narrowed;
  const on = readPath(target, `${path}.path`);
  if (!on.ok) return on;
  return { ok: true, visual: { kind: 'check', check: narrowed.choice, path: on.choice } };
}

/** One ordered comparison; `in` is stated by the membership form rather than as an operator. */
function readComparisonOperator(value: unknown, path: string): Read<OrderedComparison> {
  return readChoice<OrderedComparison>(value, ORDERED_COMPARISONS, path);
}

/** One literal or path, where the form allows either but not a list. */
function readScalar(value: unknown, path: string, depth: number): Read<ScalarVisualValue> {
  const read = readValue(value, path, depth);
  if (!read.ok) return read;
  return read.choice.kind === 'list'
    ? fail(path, 'a list belongs only on the right of a membership')
    : { ok: true, choice: read.choice };
}

function readList(value: unknown, path: string, depth: number): Read<VisualList> {
  const read = readValue(value, path, depth);
  if (!read.ok) return read;
  return read.choice.kind === 'list'
    ? { ok: true, choice: read.choice }
    : fail(path, 'a membership states its candidates as a list');
}

function readValue(
  value: unknown,
  path: string,
  depth: number,
): Read<ScalarVisualValue | VisualList> {
  if (!isRecord(value)) return fail(path, 'a value is a literal, a path or a list');
  if (value['kind'] === 'literal') return readLiteral(value, path);
  if (value['kind'] === 'path') {
    const read = readPath(value, path);
    return read.ok ? { ok: true, choice: read.choice } : read;
  }
  if (value['kind'] !== 'list')
    return fail(`${path}.kind`, 'a value is a literal, a path or a list');
  for (const member of Object.keys(value)) {
    if (member === 'kind' || member === 'items') continue;
    return fail(path, `a list states \`items\`, not \`${member}\``);
  }
  const items = value['items'];
  if (!Array.isArray(items)) return fail(`${path}.items`, 'a list states its `items`');
  const narrowed: ScalarVisualValue[] = [];
  for (const [index, item] of items.entries()) {
    const scalar = readScalar(item, `${path}.items[${String(index)}]`, depth);
    if (!scalar.ok) return scalar;
    narrowed.push(scalar.choice);
  }
  return { ok: true, choice: { kind: 'list', items: narrowed } };
}

function readLiteral(value: Readonly<Record<string, unknown>>, path: string): Read<LiteralNode> {
  for (const member of Object.keys(value)) {
    if (member === 'kind' || member === 'domain' || member === 'value') continue;
    return fail(path, `\`${member}\` is not a member a literal states`);
  }
  const domain = value['domain'];
  if (typeof domain !== 'string' || !isLiteralDomain(domain)) {
    return fail(
      `${path}.domain`,
      '`domain` must be one of the literal domains the language states, such as `string` or `integer`',
    );
  }
  const literal = value['value'];
  try {
    // The bounded copier is the canonical-profile authority. Besides refusing values outside
    // the wire profile, its nesting bound keeps a hostile literal from overflowing this reader.
    const copied: unknown = copyRestricted(literal);
    if (!isWireValue(copied)) return fail(`${path}.value`, '`value` is a canonical JSON value');
    return { ok: true, choice: { kind: 'literal', domain, value: copied } };
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    return fail(`${path}.value`, `\`value\` is a canonical JSON value: ${error.message}`);
  }
}

function readPath(value: unknown, path: string): Read<PathNode> {
  if (!isRecord(value)) return fail(path, 'a path is an object with a `kind`');
  for (const member of Object.keys(value)) {
    if (member === 'kind' || member === 'path') continue;
    return fail(path, `\`${member}\` is not a member a path states`);
  }
  const dotted = value['path'];
  if (typeof dotted !== 'string' || dotted === '') {
    return fail(`${path}.path`, '`path` is a dot-separated name');
  }
  return { ok: true, choice: { kind: 'path', path: dotted } };
}

/** The one member of a closed vocabulary a token names, or the refusal that it names none. */
function readChoice<T extends string>(
  value: unknown,
  vocabulary: readonly T[],
  path: string,
): Read<T> {
  if (typeof value !== 'string') return fail(path, 'the form’s operator name is text');
  const found = vocabulary.find((candidate) => candidate === value);
  return found === undefined
    ? fail(path, `\`${value}\` is not one of ${vocabulary.join(', ')}`)
    : { ok: true, choice: found };
}
