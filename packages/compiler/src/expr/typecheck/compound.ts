import type {
  AndNode,
  CoalesceNode,
  ComprehensionNode,
  ExprNode,
  IfNode,
  ListNode,
  NotNode,
  OrNode,
} from '@azx-pbc/axiom-runtime';
import { ExpressionCompileError } from '../diagnostics.js';
import { spellSource } from '../print/spell.js';
import type { CheckContext } from './context.js';
import type { StaticType } from './types.js';
import {
  isBoolean,
  isNullable,
  isPrimitive,
  primitiveType,
  typeName,
  unify,
  withNullability,
} from './types.js';

/**
 * The opening each connective refusal states, shared with the parent that can name a repair.
 *
 * `coalesceType` catches a failing `or` operand to explain the precedence reading `a ?? b or c`
 * almost certainly meant, so the two modules name one sentence rather than matching prose.
 */
function connectiveRefusal(kind: 'and' | 'or'): string {
  return `\`${kind}\` requires boolean operands`;
}
const OR_OPERAND_REFUSAL: string = connectiveRefusal('or');
export const NOT_OPERAND_REFUSAL: string = '`not` requires a boolean operand';

/** A list literal: every member unifies to one element type. */
export function listType(ctx: CheckContext, node: ListNode): StaticType {
  let element: StaticType | undefined;
  for (const item of node.items) {
    const type = ctx.check(item);
    const unified = element === undefined ? type : unify(element, type);
    if (unified === undefined) {
      throw ctx.mismatch(
        item,
        `a list literal holds one element type, but this element is ${typeName(type)} beside ${typeName(element ?? type)}`,
      );
    }
    element = unified;
  }
  return { kind: 'list', element, open: false };
}

/** `and`/`or`: every operand is boolean. */
export function logicalType(ctx: CheckContext, node: AndNode | OrNode): StaticType {
  for (const arg of node.args) {
    const type = ctx.check(arg);
    if (!isBoolean(type)) {
      throw ctx.mismatch(arg, `${connectiveRefusal(node.kind)}, got ${typeName(type)}`);
    }
  }
  return primitiveType('boolean');
}

/** `not`: one boolean operand. */
export function notType(ctx: CheckContext, node: NotNode): StaticType {
  const [arg] = node.args;
  if (arg === undefined) throw ctx.mismatch(node, '`not` requires one operand');
  const type = ctx.check(arg);
  if (!isBoolean(type)) {
    throw ctx.mismatch(arg, `${NOT_OPERAND_REFUSAL}, got ${typeName(type)}`);
  }
  return primitiveType('boolean');
}

/** `if(condition, then, else)`: a boolean condition and two branches of one type. */
export function conditionalType(ctx: CheckContext, node: IfNode): StaticType {
  const [conditionNode, thenNode, elseNode] = node.args;
  if (conditionNode === undefined || thenNode === undefined || elseNode === undefined) {
    throw ctx.mismatch(node, '`if` requires three operands');
  }
  const condition = ctx.check(conditionNode);
  if (!isBoolean(condition)) {
    throw ctx.mismatch(
      conditionNode,
      `\`if\` requires a boolean condition, got ${typeName(condition)}`,
    );
  }
  const thenType = ctx.check(thenNode);
  const elseType = ctx.check(elseNode);
  const unified = unify(thenType, elseType);
  if (unified === undefined) {
    throw ctx.mismatch(
      node,
      `\`if\` branches must share one type, got ${typeName(thenType)} and ${typeName(elseType)}`,
    );
  }
  return unified;
}

/**
 * `??`: every operand unifies to one type, and an empty operand list is `null`.
 *
 * The result can be `null` only when the last operand can: every earlier operand is
 * returned when it is not `null`, and the last one is returned as it stands (`EXPR-9.1.3`).
 * So `parse_integer(s) ?? 0` is `integer`, while `parse_integer(s) ?? null` is
 * `integer | null`.
 */
export function coalesceType(ctx: CheckContext, node: CoalesceNode): StaticType {
  let result: StaticType | undefined;
  let nullable = false;
  for (const [index, arg] of node.args.entries()) {
    let type: StaticType;
    try {
      type = ctx.check(arg);
    } catch (error) {
      const repaired = precedenceRepair(ctx, node, arg, index, error);
      if (repaired !== undefined) throw repaired;
      throw error;
    }
    nullable = isPrimitive(type, 'null') || isNullable(type);
    if (result === undefined) {
      result = type;
      continue;
    }
    const unified = unify(result, type);
    if (unified === undefined) {
      throw ctx.mismatch(
        arg,
        `\`??\` operands must share one type, got ${typeName(result)} and ${typeName(type)}`,
      );
    }
    result = unified;
  }
  return result === undefined ? primitiveType('null') : withNullability(result, nullable);
}

/**
 * The refusal for a fallback that was meant to bind tighter than it does.
 *
 * `f_a ?? 0 or f_b == 1` parses as `f_a ?? (0 or f_b == 1)`, because `??` is the lowest rung, so
 * the `or` receives an integer and is refused. The type diagnosis is right; what it cannot say is
 * that the author's reading was `(f_a ?? 0) or ...`. That repair is only offered when the failing
 * operand is the `or`'s first — the one the coalesce swallowed — and every part spells, because
 * any other shape would move an operand the author did not.
 */
function precedenceRepair(
  ctx: CheckContext,
  node: CoalesceNode,
  arg: ExprNode,
  index: number,
  error: unknown,
): ExpressionCompileError | undefined {
  if (!(error instanceof ExpressionCompileError)) return undefined;
  if (error.diagnostic.code !== 'TYPE_MISMATCH') return undefined;
  if (arg.kind !== 'or' || index !== node.args.length - 1) return undefined;
  if (!error.diagnostic.detail.startsWith(OR_OPERAND_REFUSAL)) return undefined;
  const [first, ...rest] = arg.args;
  if (first === undefined || error.diagnostic.offset !== ctx.offsetOf(first)) return undefined;
  const prefix: string[] = [];
  for (const operand of [...node.args.slice(0, -1), first]) {
    const source = spellSource(operand);
    if (source === undefined) return undefined;
    prefix.push(source);
  }
  const tail: string[] = [];
  for (const operand of rest) {
    const source = spellSource(operand);
    if (source === undefined) return undefined;
    tail.push(source);
  }
  const repair = `(${prefix.join(' ?? ')}) or ${tail.join(' or ')}`;
  return ctx.mismatch(
    first,
    `${error.diagnostic.detail}; parenthesise the fallback: \`${repair}\``,
  );
}

/** A comprehension: its source is a list, and its binder is the element in the body's scope. */
export function comprehensionType(ctx: CheckContext, node: ComprehensionNode): StaticType {
  const source = ctx.check(node.source);
  if (source.kind !== 'list' || source.element === undefined) {
    throw ctx.mismatch(node.source, `a comprehension iterates a list, got ${typeName(source)}`);
  }
  const element = source.element;
  const previous = ctx.bindings();
  const binders = new Map(previous);
  for (const [name, type] of [
    ['$it', element],
    ['$prev', element],
    ['$next', element],
    ['$i', primitiveType('integer')],
    [node.binder.name, element],
  ] as const) {
    binders.set(name, type);
  }
  ctx.replaceBindings(binders);
  try {
    if (node.predicate !== undefined) {
      const predicate = ctx.check(node.predicate);
      if (!isBoolean(predicate)) {
        throw ctx.mismatch(
          node.predicate,
          `a comprehension predicate must be boolean, got ${typeName(predicate)}`,
        );
      }
    }
    if (node.valueExpr !== undefined) {
      return { kind: 'list', element: ctx.check(node.valueExpr), open: false };
    }
    return { kind: 'list', element: primitiveType('boolean'), open: false };
  } finally {
    ctx.replaceBindings(previous);
  }
}
