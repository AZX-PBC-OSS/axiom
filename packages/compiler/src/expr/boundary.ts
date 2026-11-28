import {
  ARITHMETIC_OPERATORS,
  assertNever,
  BUILTIN_OPERATORS,
  COMPARISON_OPERATORS,
  isRecord,
} from '@azx-pbc/axiom-runtime';
import type {
  CallNode,
  Primitive,
  CallOperator,
  ComparisonOperator,
  ComprehensionNode,
  ExprNode,
  LiteralDomain,
  LiteralNode,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { arityOf, arityText } from './typecheck/arity.js';

/**
 * The checked narrowing from a metaschema-validated tree to the compiled `ExprNode` union.
 *
 * The closed metaschema states the members an `exprNode` may carry, but its definitions are
 * shared across variants, so a tree can name one variant's `kind` beside another variant's
 * members and still validate. Casting here would hand the evaluator a node it did not prove;
 * this walk reads the `kind`, then the members *that* variant declares, and recurses. Every
 * `kind` the union has is handled, and a new one fails the `assertNever` instead of being
 * passed through as an untyped value.
 */

/**
 * The members each variant declares. Keyed by the union's own `kind`, so a variant added to
 * `ExprNode` and forgotten here fails typecheck; reading a member outside its variant is
 * refused rather than dropped, which is the per-variant closure the shared metaschema cannot
 * express.
 */
const VARIANT_MEMBERS = {
  literal: ['domain', 'value'],
  path: ['path'],
  list: ['items'],
  and: ['args'],
  or: ['args'],
  not: ['args'],
  compare: ['op', 'args'],
  if: ['args'],
  coalesce: ['args'],
  call: ['op', 'args'],
  comprehension: ['binder', 'source', 'valueExpr', 'predicate'],
} as const satisfies Record<ExprNode['kind'], readonly string[]>;

const CALL_OPERATORS: ReadonlySet<string> = new Set([
  ...ARITHMETIC_OPERATORS,
  ...BUILTIN_OPERATORS,
]);
const COMPARISONS: ReadonlySet<string> = new Set(COMPARISON_OPERATORS);

/** Whether `kind` names a variant of the union, which is what makes the index below safe. */
function isNodeKind(kind: string): kind is ExprNode['kind'] {
  return Object.hasOwn(VARIANT_MEMBERS, kind);
}

function isComparisonOperator(op: string): op is ComparisonOperator {
  return COMPARISONS.has(op);
}

function isCallOperator(op: string): op is CallOperator {
  return CALL_OPERATORS.has(op);
}
/**
 * Every primitive a literal may name, as a map keyed by the union itself: a primitive added to
 * `Primitive` and forgotten here fails typecheck, so this cannot drift from the type it mirrors.
 */
const PRIMITIVE_DOMAINS = {
  string: true,
  boolean: true,
  integer: true,
  decimal: true,
  money: true,
  date: true,
  instant: true,
  time: true,
  media_ref: true,
  signature_ref: true,
  timeslot: true,
  quantity: true,
  duration: true,
  address: true,
  coordinate: true,
  record: true,
  array: true,
} as const satisfies Record<Primitive, true>;

/** Whether `value` is a literal domain: one primitive, or the explicitly authored `null`. */
function isLiteralDomain(value: string): value is LiteralDomain {
  return value === 'null' || Object.hasOwn(PRIMITIVE_DOMAINS, value);
}

/** A document-supplied node that is not the variant its `kind` names. */
export class MalformedCompiledNode extends Error {
  constructor(detail: string) {
    super(`the compiled document carries a malformed expression node ${detail}`);
    this.name = 'MalformedCompiledNode';
  }
}

function malformed(where: string, detail: string): never {
  throw new MalformedCompiledNode(`${where}: ${detail}`);
}

function textMember(node: Record<string, unknown>, member: string, where: string): string {
  const value = node[member];
  if (typeof value !== 'string') malformed(where, `\`${member}\` is not a string`);
  return value;
}

/** The argument list of a node, each argument narrowed in turn. */
function argsOf(node: Record<string, unknown>, where: string): readonly ExprNode[] {
  const args = node['args'];
  if (!Array.isArray(args)) malformed(where, '`args` is not a list');
  return args.map((arg, index) => exprNodeOf(arg, `${where}.args[${String(index)}]`));
}

/** The argument list of a node that requires at least `min` operands. */
function atLeastArgs(
  node: Record<string, unknown>,
  where: string,
  min: number,
): readonly ExprNode[] {
  const args = argsOf(node, where);
  if (args.length < min) {
    malformed(where, `wants at least ${String(min)} operand(s), not ${String(args.length)}`);
  }
  return args;
}

/** The items of a `list` node, each narrowed in turn. */
function itemsOf(node: Record<string, unknown>, where: string): readonly ExprNode[] {
  const items = node['items'];
  if (!Array.isArray(items)) malformed(where, '`items` is not a list');
  return items.map((item, index) => exprNodeOf(item, `${where}.items[${String(index)}]`));
}

/** The argument list of a node that fixes its arity, checked against that arity. */
function fixedArgs(
  node: Record<string, unknown>,
  where: string,
  arity: number,
): readonly ExprNode[] {
  const args = argsOf(node, where);
  if (args.length !== arity) {
    malformed(where, `wants ${String(arity)} operand(s), not ${String(args.length)}`);
  }
  return args;
}

/** A wire value: the shapes the closed metaschema's `wireValue` admits, checked structurally. */
function wireValueOf(value: unknown, where: string): WireValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return value;
  if (Array.isArray(value)) {
    return value.map((item, index) => wireValueOf(item, `${where}[${String(index)}]`));
  }
  if (isRecord(value)) {
    const record: Record<string, WireValue> = {};
    for (const member of Object.keys(value)) {
      record[member] = wireValueOf(value[member], `${where}.${member}`);
    }
    return record;
  }
  return malformed(where, `${JSON.stringify(value) ?? typeof value} is not a wire value`);
}

function comprehensionOf(value: unknown, where: string): ComprehensionNode {
  if (!isRecord(value)) malformed(where, 'a comprehension is not an object');
  const binder = value['binder'];
  if (!isRecord(binder)) malformed(where, 'a comprehension carries no binder');
  const name = textMember(binder, 'name', `${where}.binder`);
  const source = exprNodeOf(value['source'], `${where}.source`);
  const valueExpr =
    value['valueExpr'] === undefined
      ? undefined
      : exprNodeOf(value['valueExpr'], `${where}.valueExpr`);
  const predicate =
    value['predicate'] === undefined
      ? undefined
      : exprNodeOf(value['predicate'], `${where}.predicate`);
  // The metaschema requires a body, and the evaluator relies on it: a source with neither is
  // a comprehension that would iterate and produce nothing.
  if (valueExpr === undefined && predicate === undefined) {
    malformed(where, 'a comprehension carries no body: state `predicate` or `valueExpr`');
  }
  return {
    kind: 'comprehension',
    binder: { name },
    source,
    ...(valueExpr === undefined ? {} : { valueExpr }),
    ...(predicate === undefined ? {} : { predicate }),
  };
}

/** The node `value` states, narrowed to the variant its `kind` names. */
export function exprNodeOf(value: unknown, where: string): ExprNode {
  if (!isRecord(value)) malformed(where, 'a node is not an object');
  const kind = textMember(value, 'kind', where);
  if (!isNodeKind(kind)) malformed(where, `\`${kind}\` is not an expression node kind`);
  const declared: readonly string[] = VARIANT_MEMBERS[kind];
  const extra = Object.keys(value).filter(
    (member) => member !== 'kind' && !declared.includes(member),
  );
  if (extra.length > 0) {
    malformed(
      where,
      `\`${kind}\` declares no ${extra.map((member) => `\`${member}\``).join(', ')}`,
    );
  }
  switch (kind) {
    case 'literal': {
      const domain = textMember(value, 'domain', where);
      if (!isLiteralDomain(domain)) malformed(where, `\`${domain}\` is not a literal domain`);
      const node: LiteralNode = {
        kind: 'literal',
        domain,
        value: wireValueOf(value['value'], `${where}.value`),
      };
      return node;
    }
    case 'path':
      return { kind: 'path', path: textMember(value, 'path', where) };
    case 'list':
      return { kind: 'list', items: itemsOf(value, where) };
    case 'and':
      return { kind: 'and', args: atLeastArgs(value, where, 2) };
    case 'or':
      return { kind: 'or', args: atLeastArgs(value, where, 2) };
    case 'not': {
      const [only] = fixedArgs(value, where, 1);
      if (only === undefined) malformed(where, '`not` carries no operand');
      return { kind: 'not', args: [only] };
    }
    case 'compare': {
      const op = textMember(value, 'op', where);
      if (!isComparisonOperator(op)) malformed(where, `\`${op}\` is not a comparison operator`);
      const [left, right] = fixedArgs(value, where, 2);
      if (left === undefined || right === undefined)
        malformed(where, '`compare` wants two operands');
      return { kind: 'compare', op, args: [left, right] };
    }
    case 'if': {
      const [condition, whenTrue, whenFalse] = fixedArgs(value, where, 3);
      if (condition === undefined || whenTrue === undefined || whenFalse === undefined) {
        malformed(where, '`if` wants three operands');
      }
      return { kind: 'if', args: [condition, whenTrue, whenFalse] };
    }
    case 'coalesce':
      return { kind: 'coalesce', args: atLeastArgs(value, where, 2) };
    case 'call': {
      const op = textMember(value, 'op', where);
      if (!isCallOperator(op)) malformed(where, `\`${op}\` is not a call operator`);
      // A `call` carries an operator name, so its width is the one that name's signature
      // states. Reading only a minimum let a metaschema-valid `{"op":"len","args":[a,b]}`
      // through a boundary whose whole purpose is to refuse a node the evaluator cannot mean.
      const arity = arityOf(op);
      const args = argsOf(value, where);
      if (args.length < arity.min || (arity.max !== undefined && args.length > arity.max)) {
        malformed(where, `\`${op}\` takes ${arityText(arity)}, found ${String(args.length)}`);
      }
      const node: CallNode = { kind: 'call', op, args };
      return node;
    }
    case 'comprehension':
      return comprehensionOf(value, where);
    default:
      // Every variant is handled above; a later one fails here rather than passing through.
      return assertNever(kind);
  }
}
