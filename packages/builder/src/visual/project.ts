import { parseExpr } from '@azx-pbc/axiom-compiler';
import { assertNever, isContextRootPath } from '@azx-pbc/axiom-runtime';
import type { CallNode, CompareNode, CompiledField, ExprNode } from '@azx-pbc/axiom-runtime';
import type { RecordIndex } from '@azx-pbc/axiom-runtime';
import type { AuthoringRule } from '../schema/document.js';
import type {
  FormatCheck,
  PresenceCheck,
  RuleExpression,
  ScalarVisualValue,
  TextMatchOperator,
  VisualExpr,
  VisualValue,
} from './vocabulary.js';
import { isDateSpan, isFormatCheck, isPresenceCheck, isTextMatchOperator } from './vocabulary.js';

/**
 * Recognition of a rule's parsed expression as one form of the visual vocabulary.
 *
 * The projection is the vocabulary's inverse and it is deliberately partial: a node outside the
 * vocabulary — an aggregate, a comprehension, arithmetic, a conditional — is not approximated, it
 * is left alone. `projectRule` states that outcome as the rule's advanced form, carrying the
 * source the author stored byte for byte, which is what makes a visual edit unable to rewrite an
 * advanced formula.
 *
 * Nothing is normalised on the way through. A nested connective keeps its nesting, `not(not(x))`
 * stays two negations, a two-argument `is_unique` stays a member test, and a date window keeps
 * the operand order and the sign the author wrote. The one question the declarations answer is
 * whether a path is declared: a visual rule reads declarations, never an unbound name.
 *
 * A `validate` rule is shown as what makes the rule valid — "Valid when …". The projection never
 * negates and no inversion mode exists, so an author's "Error when …" sentence can never become a
 * silent `not(...)` that changes the rule's meaning.
 */

/**
 * Recognises one parsed expression as a visual form, or reports that it is outside the vocabulary.
 *
 * `itemFieldId` is the array whose row `$it` names; it is stated only for an `item`-scoped rule,
 * so the same expression read outside that scope does not become a visual rule that claims to
 * address a row.
 */
export function toVisual(
  node: ExprNode,
  index: RecordIndex,
  itemFieldId?: string,
): VisualExpr | undefined {
  switch (node.kind) {
    case 'and':
    case 'or': {
      // The printer has no source for a connective of fewer than two operands, so neither has a
      // visual form; every operand has to project for the connective itself to.
      const projected = node.args.map((arg) => toVisual(arg, index, itemFieldId));
      return connectiveOperands(projected, node.kind);
    }
    case 'not': {
      const [operand] = node.args;
      if (operand === undefined || node.args.length !== 1) return undefined;
      const projected = toVisual(operand, index, itemFieldId);
      return projected === undefined ? undefined : { kind: 'not', operand: projected };
    }
    case 'compare':
      return compareToVisual(node, index, itemFieldId);
    case 'call':
      return callToVisual(node, index, itemFieldId);
    case 'literal':
    case 'path':
    case 'list':
    case 'if':
    case 'coalesce':
    case 'comprehension':
      // A bare value is not a condition, and a conditional, a coalesce or a comprehension is not
      // one of the five leaf families: the rule is an advanced one.
      return undefined;
    default:
      return assertNever(node);
  }
}

/** The connective's operands, or `undefined` when one of them is outside the vocabulary. */
function connectiveOperands(
  projected: readonly (VisualExpr | undefined)[],
  kind: 'and' | 'or',
): VisualExpr | undefined {
  const operands: VisualExpr[] = [];
  for (const member of projected) {
    if (member === undefined) return undefined;
    operands.push(member);
  }
  const [first, second, ...rest] = operands;
  if (first === undefined || second === undefined) return undefined;
  return { kind, args: [first, second, ...rest] };
}

/**
 * The visual form of one comparison, preferring the count and date-window shapes it may spell.
 *
 * The order matters: a date window is a `compare` over a `days_between` call, and a count is one
 * over a `len` call, so the leaf comparison is the shape of last resort rather than a second
 * spelling of those two.
 */
function compareToVisual(
  node: CompareNode,
  index: RecordIndex,
  itemFieldId: string | undefined,
): VisualExpr | undefined {
  const count = countToVisual(node, index, itemFieldId);
  if (count !== undefined) return count;
  const window = dateWindowToVisual(node, index, itemFieldId);
  if (window !== undefined) return window;
  const [left, right] = node.args;
  if (left === undefined || right === undefined) return undefined;
  const leftValue = valueToVisual(left, index, itemFieldId);
  if (leftValue === undefined) return undefined;
  const rightValue = valueToVisual(right, index, itemFieldId);
  if (rightValue === undefined) return undefined;
  if (node.op === 'in') {
    // Membership is a list on the right and a scalar on the left; any other pairing is a tree
    // the vocabulary does not state, so the rule opens advanced rather than as a wrong shape.
    const leftScalar = scalarOf(leftValue);
    return leftScalar === undefined || rightValue.kind !== 'list'
      ? undefined
      : { kind: 'membership', left: leftScalar, candidates: rightValue };
  }
  const leftScalar = scalarOf(leftValue);
  const rightScalar = scalarOf(rightValue);
  return leftScalar === undefined || rightScalar === undefined
    ? undefined
    : { kind: 'comparison', op: node.op, left: leftScalar, right: rightScalar };
}

/** `len(path) <op> whole` when the length is counted and the bound is a whole number. */
function countToVisual(
  node: CompareNode,
  index: RecordIndex,
  itemFieldId: string | undefined,
): VisualExpr | undefined {
  if (node.op === 'in') return undefined;
  const [left, right] = node.args;
  if (left?.kind !== 'call' || left.op !== 'len' || left.args.length !== 1) return undefined;
  const [counted] = left.args;
  if (counted?.kind !== 'path' || !isDeclaredPath(counted.path, index, itemFieldId)) {
    return undefined;
  }
  const count = right === undefined ? undefined : valueToVisual(right, index, itemFieldId);
  if (count === undefined || !isIntegerOperand(count, index, itemFieldId)) return undefined;
  return { kind: 'count', path: counted, op: node.op, count };
}

/** `days_between(a, b) <op> whole` over dates, with the operands in the author's order. */
function dateWindowToVisual(
  node: CompareNode,
  index: RecordIndex,
  itemFieldId: string | undefined,
): VisualExpr | undefined {
  if (node.op === 'in') return undefined;
  const [left, right] = node.args;
  if (left?.kind !== 'call' || !isDateSpan(left.op) || left.args.length !== 2) return undefined;
  const [from, to] = left.args;
  const amount = right === undefined ? undefined : valueToVisual(right, index, itemFieldId);
  if (from === undefined || to === undefined || amount === undefined) return undefined;
  const fromValue = valueToVisual(from, index, itemFieldId);
  const toValue = valueToVisual(to, index, itemFieldId);
  const fromScalar = fromValue === undefined ? undefined : scalarOf(fromValue);
  const toScalar = toValue === undefined ? undefined : scalarOf(toValue);
  if (
    fromScalar === undefined ||
    toScalar === undefined ||
    !isDateOperand(fromScalar, index, itemFieldId) ||
    !isDateOperand(toScalar, index, itemFieldId) ||
    !isIntegerOperand(amount, index, itemFieldId)
  ) {
    return undefined;
  }
  return {
    kind: 'date_window',
    span: left.op,
    op: node.op,
    from: fromScalar,
    to: toScalar,
    amount,
  };
}

/** The visual form of one call node: a check, a text match, a uniqueness test or a capability. */
function callToVisual(
  node: CallNode,
  index: RecordIndex,
  itemFieldId: string | undefined,
): VisualExpr | undefined {
  if (isPresenceCheck(node.op)) return presenceToVisual(node.op, node.args, index, itemFieldId);
  if (isFormatCheck(node.op)) return formatToVisual(node.op, node.args, index, itemFieldId);
  if (isTextMatchOperator(node.op)) {
    return textMatchToVisual(node.op, node.args, index, itemFieldId);
  }
  switch (node.op) {
    case 'is_unique': {
      const [arrayNode, memberNode] = node.args;
      if (arrayNode?.kind !== 'path') return undefined;
      const array = declaredFieldPath(arrayNode.path, index, itemFieldId);
      if (array?.primitive !== 'array') return undefined;
      if (node.args.length === 1) return { kind: 'unique_value', array: arrayNode };
      if (memberNode?.kind !== 'path' || node.args.length !== 2) return undefined;
      return arrayMember(array, memberNode.path) === undefined
        ? undefined
        : { kind: 'unique_member', array: arrayNode, member: memberNode };
    }
    case 'has_cap': {
      const [cap] = node.args;
      if (cap?.kind !== 'literal' || cap.domain !== 'string' || typeof cap.value !== 'string') {
        return undefined;
      }
      return node.args.length === 1 ? { kind: 'capability', cap: cap.value } : undefined;
    }
    default:
      // Every other built-in — an aggregate, arithmetic, a lookup, a digest — is advanced.
      return undefined;
  }
}

/** `<check>(path)`, which the vocabulary states only over a declared path. */
function presenceToVisual(
  check: PresenceCheck,
  args: readonly ExprNode[],
  index: RecordIndex,
  itemFieldId: string | undefined,
): VisualExpr | undefined {
  const [operand] = args;
  if (operand?.kind !== 'path' || args.length !== 1) return undefined;
  return isDeclaredPath(operand.path, index, itemFieldId)
    ? { kind: 'check', check, path: operand }
    : undefined;
}

/** `is_email(v)` and its siblings, which the vocabulary states only over a string operand. */
function formatToVisual(
  check: FormatCheck,
  args: readonly ExprNode[],
  index: RecordIndex,
  itemFieldId: string | undefined,
): VisualExpr | undefined {
  const [operand] = args;
  const value = operand === undefined ? undefined : valueToVisual(operand, index, itemFieldId);
  const scalar = value === undefined ? undefined : scalarOf(value);
  if (scalar === undefined || args.length !== 1 || !isStringOperand(scalar, index, itemFieldId)) {
    return undefined;
  }
  return { kind: 'format_check', check, value: scalar };
}

/**
 * `contains(subject, text)` and its siblings: a subject and the text it is matched against.
 *
 * No operand-type check is stated here, unlike `is_email`: the language's own typing lets a text
 * match read a string or a list (`EXPR`, `contains` on `string | list`), so restricting the form to
 * strings would hide a rule the language states.
 */
function textMatchToVisual(
  op: TextMatchOperator,
  args: readonly ExprNode[],
  index: RecordIndex,
  itemFieldId: string | undefined,
): VisualExpr | undefined {
  const [subjectNode, textNode] = args;
  const subjectValue =
    subjectNode === undefined ? undefined : valueToVisual(subjectNode, index, itemFieldId);
  const textValue =
    textNode === undefined ? undefined : valueToVisual(textNode, index, itemFieldId);
  const subject = subjectValue === undefined ? undefined : scalarOf(subjectValue);
  const text = textValue === undefined ? undefined : scalarOf(textValue);
  if (subject === undefined || text === undefined || args.length !== 2) return undefined;
  return { kind: 'text_match', op, subject, text };
}

/** One AST node as a visual value, when it names a declared path, a literal or a list of them. */
function valueToVisual(
  node: ExprNode,
  index: RecordIndex,
  itemFieldId: string | undefined,
): VisualValue | undefined {
  switch (node.kind) {
    case 'literal':
      return node;
    case 'path':
      return isDeclaredPath(node.path, index, itemFieldId) ? node : undefined;
    case 'list': {
      const items: ScalarVisualValue[] = [];
      for (const item of node.items) {
        const value = valueToVisual(item, index, itemFieldId);
        const scalar = value === undefined ? undefined : scalarOf(value);
        if (scalar === undefined) return undefined;
        items.push(scalar);
      }
      return { kind: 'list', items };
    }
    default:
      return undefined;
  }
}

/** A value where a scalar is required, or `undefined` when it is a list. */
function scalarOf(value: VisualValue): ScalarVisualValue | undefined {
  return value.kind === 'list' ? undefined : value;
}

/** Whether a path names a declared field or a declared context root. */
function isDeclaredPath(
  path: string,
  index: RecordIndex,
  itemFieldId: string | undefined,
): boolean {
  return (
    declaredFieldPath(path, index, itemFieldId) !== undefined ||
    contextPrimitive(path, index) !== undefined
  );
}

/**
 * The declared field a path names, or `undefined` when it names no field.
 *
 * A row member resolves against the array an `item`-scoped rule addresses, and only there: outside
 * that scope `$it` names nothing, so a rule written for one row cannot be read as a document path.
 */
function declaredFieldPath(
  path: string,
  index: RecordIndex,
  itemFieldId: string | undefined,
): CompiledField | undefined {
  const segments = path.split('.');
  const head = segments[0] ?? '';
  const rest = segments.slice(1);
  if (head === '$it') {
    if (itemFieldId === undefined || rest.length === 0) return undefined;
    const array = index.fieldsByPath.get(itemFieldId);
    return array === undefined ? undefined : descend(array, rest);
  }
  if (head.startsWith('$')) return undefined;
  if (head === 'context' && isContextRootPath(path, index)) return undefined;
  return index.fieldsByPath.get(path);
}

/**
 * The primitive a declared context root has, or `undefined` when the path names no root.
 *
 * Only a root the index carries resolves, which includes the reserved `record_date` and
 * `schema_version` the runtime always supplies; an undeclared `context.` path is not a value a
 * visual rule may claim to read.
 */
function contextPrimitive(path: string, index: RecordIndex): string | undefined {
  const segments = path.split('.');
  if (segments[0] !== 'context' || segments.length < 2) return undefined;
  return index.contextRoots.get(segments.slice(1).join('.'))?.primitive;
}

/** The declared member a path reaches from a container, segment by segment. */
function descend(field: CompiledField, segments: readonly string[]): CompiledField | undefined {
  let current: CompiledField | undefined = field;
  for (const segment of segments) {
    current = current?.fields?.find((member) => member.fieldId === segment);
  }
  return current;
}

/** The member an array declares by the relative path a uniqueness test names. */
function arrayMember(array: CompiledField, path: string): CompiledField | undefined {
  return descend(array, path.split('.'));
}

/** The primitive one scalar value has: a path's declared domain, or the literal's own domain. */
function primitiveOf(
  value: ScalarVisualValue,
  index: RecordIndex,
  itemFieldId: string | undefined,
): string | undefined {
  return value.kind === 'literal'
    ? value.domain
    : (declaredFieldPath(value.path, index, itemFieldId)?.primitive ??
        contextPrimitive(value.path, index));
}

function isIntegerOperand(
  value: VisualValue,
  index: RecordIndex,
  itemFieldId: string | undefined,
): value is ScalarVisualValue {
  return value.kind !== 'list' && primitiveOf(value, index, itemFieldId) === 'integer';
}

function isDateOperand(
  value: ScalarVisualValue,
  index: RecordIndex,
  itemFieldId: string | undefined,
): boolean {
  return primitiveOf(value, index, itemFieldId) === 'date';
}

function isStringOperand(
  value: ScalarVisualValue,
  index: RecordIndex,
  itemFieldId: string | undefined,
): boolean {
  return primitiveOf(value, index, itemFieldId) === 'string';
}

/**
 * The rule's expression as the form an editor shows.
 *
 * A `defaultCompute` writer, a rule whose source does not parse, or one that parses to a node
 * outside the vocabulary is the advanced arm holding the stored source unchanged. That is the
 * whole of the fallback: no reference is printed, no text is normalised, and no partial
 * projection is offered.
 */
export function projectRule(rule: AuthoringRule, index: RecordIndex): RuleExpression {
  if (rule.kind === 'defaultCompute') return { mode: 'advanced', source: rule.expr };
  const parsed = parseExpr(rule.expr);
  if (!parsed.ok) return { mode: 'advanced', source: rule.expr };
  const visual = toVisual(parsed.node, index, itemScopeOf(rule));
  return visual === undefined
    ? { mode: 'advanced', source: rule.expr }
    : { mode: 'visual', visual };
}

/** The array whose row an `item`-scoped rule addresses, and nothing for every other scope. */
function itemScopeOf(rule: AuthoringRule): string | undefined {
  return rule.scope === 'item' ? rule.fieldId : undefined;
}
