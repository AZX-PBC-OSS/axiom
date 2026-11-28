import type { CompiledRule, ExprNode } from '@azx-pbc/axiom-runtime';
import type { MessageArgument, MessageFormatter } from '@azx-pbc/axiom-react';
import { humanise } from './showcase';

/**
 * A rule, written as the sentence a reader can act on.
 *
 * The artifact's own message is the first authority: a validator, a gate and a screen already
 * carry the sentence their author wrote, and the Rules tab must not paraphrase it. Where no
 * message exists — a computed value, a visibility condition, a conditional requirement — the
 * common expression shapes are translated directly. A shape this module does not recognise is
 * reported as “Advanced expression” with the compiled source beside it; it never guesses.
 */
export interface RuleDescription {
  readonly sentence: string;
  readonly advanced: boolean;
}

export interface RuleContext {
  readonly labelOf: (fieldId: string) => string;
  readonly optionLabelOf: (fieldId: string, code: string | number | boolean) => string | undefined;
}

/** One rule's sentence, or the explicit admission that its shape is not one we describe. */
export function describeRule(
  rule: CompiledRule,
  context: RuleContext,
  message?: string,
): RuleDescription {
  switch (rule.kind) {
    case 'required': {
      if (message !== undefined) return { sentence: message, advanced: false };
      return { sentence: requiredSentence(rule, context), advanced: false };
    }
    case 'validate': {
      if (message !== undefined) return { sentence: message, advanced: false };
      const sentence = validateSentence(rule.expr, context);
      return sentence === undefined
        ? { sentence: 'Advanced expression', advanced: true }
        : { sentence, advanced: false };
    }
    case 'visible': {
      const condition = conditionText(rule.expr, context);
      return condition === undefined
        ? { sentence: 'Advanced expression', advanced: true }
        : {
            sentence: `${targetLabel(rule, context)} appears when ${condition}.`,
            advanced: false,
          };
    }
    case 'enabled': {
      const condition = conditionText(rule.expr, context);
      return condition === undefined
        ? { sentence: 'Advanced expression', advanced: true }
        : {
            sentence: `${targetLabel(rule, context)} can be edited when ${condition}.`,
            advanced: false,
          };
    }
    case 'compute':
    case 'defaultCompute': {
      const sentence = computeSentence(rule, context);
      return sentence === undefined
        ? { sentence: 'Advanced expression', advanced: true }
        : { sentence, advanced: false };
    }
    case 'gate':
      return {
        sentence: message ?? 'Submission is blocked until every check on this page passes.',
        advanced: false,
      };
    case 'screen':
      return {
        sentence: message ?? 'A review screen decides whether this form may be submitted.',
        advanced: false,
      };
    default:
      return { sentence: 'Advanced expression', advanced: true };
  }
}

/** A translated artifact message, or `undefined` when its parameters were not available. */
export function translatedMessage(
  translate: MessageFormatter,
  key: string | undefined,
  params: Readonly<Record<string, MessageArgument>> | undefined,
): string | undefined {
  if (key === undefined) return undefined;
  try {
    return translate(key, params);
  } catch {
    return undefined;
  }
}

function targetLabel(rule: CompiledRule, context: RuleContext): string {
  const fieldId = rule.targetFieldId ?? rule.fieldId;
  return fieldId === undefined ? 'This value' : context.labelOf(fieldId);
}

function requiredSentence(rule: CompiledRule, context: RuleContext): string {
  const label = targetLabel(rule, context);
  if (isTrueLiteral(rule.expr)) return `${label} is required.`;
  const condition = conditionText(rule.expr, context);
  if (condition === undefined) return `${label} is required.`;
  return `${label} is required when ${condition}.`;
}

function validateSentence(expr: ExprNode, context: RuleContext): string | undefined {
  if (expr.kind === 'compare') {
    const left = expr.args[0];
    const right = expr.args[1];
    const label = pathLabel(left, context) ?? 'This value';
    if (left.kind === 'path' && right.kind === 'literal') {
      const value = literalText(right, context, left.path);
      return `${label} must be ${operatorWords(expr.op)} ${value}.`;
    }
    const other = pathLabel(right, context);
    if (other !== undefined) return `${label} must be ${operatorWords(expr.op)} ${other}.`;
  }
  if (expr.kind === 'call') {
    const [first, ...rest] = expr.args;
    if (first === undefined) return undefined;
    const label = pathLabel(first, context) ?? 'This value';
    switch (expr.op) {
      case 'is_email':
        return `${label} must be a valid email address.`;
      case 'is_phone':
        return `${label} must be a valid phone number.`;
      case 'is_url':
        return `${label} must be a valid web address.`;
      case 'is_unique':
        return `${label} must be unique.`;
      case 'between': {
        const low = rest[0] === undefined ? undefined : valueText(rest[0], context);
        const high = rest[1] === undefined ? undefined : valueText(rest[1], context);
        return low === undefined || high === undefined
          ? undefined
          : `${label} must be between ${low} and ${high}.`;
      }
      case 'len': {
        const threshold = rest[0];
        if (threshold?.kind === 'literal' && typeof threshold.value === 'number') {
          return `${label} must be at least ${String(threshold.value)} characters.`;
        }
        return undefined;
      }
      default:
        return undefined;
    }
  }
  return undefined;
}

function computeSentence(rule: CompiledRule, context: RuleContext): string | undefined {
  const target = targetLabel(rule, context);
  const expr: ExprNode = rule.expr;
  const lookupTable = lookupTableOf(expr);
  if (lookupTable !== undefined) {
    return `${target} is decided from the ${tableLabel(lookupTable)} table.`;
  }
  const bare = unwrapConversions(expr);
  if (bare.kind === 'literal') {
    return `${target} is set to ${valueText(bare, context)}.`;
  }
  if (bare.kind === 'call' && bare.op === 'sum') {
    return sumSentence(target, bare, context);
  }
  if (bare.kind === 'call' && bare.op === 'sum') {
    return sumSentence(target, bare, context);
  }
  if (bare.kind === 'call' && bare.op === 'count_where') {
    const [source, predicate] = bare.args;
    const collection = source === undefined ? undefined : collectionLabel(source, context);
    const condition = predicate === undefined ? undefined : conditionText(predicate, context);
    if (collection !== undefined && condition !== undefined) {
      return `${target} counts the ${collection.plural} where ${condition}.`;
    }
  }
  if (bare.kind === 'call' && (bare.op === 'all' || bare.op === 'any')) {
    const [comprehension] = bare.args;
    if (comprehension?.kind === 'comprehension') {
      const collection = collectionLabel(comprehension.source, context);
      const condition = conditionText(
        comprehension.predicate ??
          comprehension.valueExpr ?? { kind: 'literal', domain: 'boolean', value: true },
        context,
      );
      if (collection !== undefined && condition !== undefined) {
        return `${target} is true only when ${
          bare.op === 'all' ? 'every' : 'some'
        } ${collection.singular} ${condition}.`;
      }
    }
  }
  if (bare.kind === 'call' && (bare.op === '+' || bare.op === '-' || bare.op === '*')) {
    const left = bare.args[0];
    const right = bare.args[1];
    const leftLabel = left === undefined ? undefined : valueText(unwrapConversions(left), context);
    const rightLabel =
      right === undefined ? undefined : valueText(unwrapConversions(right), context);
    if (leftLabel !== undefined && rightLabel !== undefined) {
      const word = bare.op === '+' ? 'plus' : bare.op === '-' ? 'minus' : 'multiplied by';
      return `${target} is calculated as ${leftLabel} ${word} ${rightLabel}.`;
    }
  }
  return undefined;
}

interface CollectionLabel {
  readonly singular: string;
  readonly plural: string;
}

function collectionLabel(expr: ExprNode, context: RuleContext): CollectionLabel | undefined {
  if (expr.kind !== 'path') return undefined;
  const label = context.labelOf(expr.path);
  return { singular: singularOf(label), plural: lowerFirst(label) };
}

function sumSentence(
  target: string,
  call: Extract<ExprNode, { kind: 'call' }>,
  context: RuleContext,
): string | undefined {
  const [comprehension] = call.args;
  if (comprehension?.kind !== 'comprehension') return undefined;
  const collection = collectionLabel(comprehension.source, context);
  if (collection === undefined) return undefined;
  const memberPath = pathOf(
    unwrapConversions(comprehension.valueExpr ?? { kind: 'literal', domain: 'null', value: null }),
  );
  const member =
    memberPath === undefined ? undefined : lowerFirst(context.labelOf(lastSegment(memberPath)));
  if (member === undefined) return undefined;
  const predicate = comprehension.predicate;
  const predicatePhrase =
    predicate === undefined ? '' : `, but only ${predicateQualifier(predicate, context)}`;
  return `${target} is calculated as the sum of each ${collection.singular}'s ${member}${predicatePhrase}.`;
}

/** The qualifier after “but only”: “for square metres”, “where Quantity is at least 1”. */
function predicateQualifier(expr: ExprNode, context: RuleContext): string {
  if (
    expr.kind === 'compare' &&
    expr.op === '==' &&
    expr.args[0].kind === 'path' &&
    expr.args[1].kind === 'literal'
  ) {
    const path = expr.args[0].path;
    const fieldId = lastSegment(path);
    const literal = expr.args[1];
    const code = literal.value;
    if (typeof code === 'string' || typeof code === 'number' || typeof code === 'boolean') {
      const option = context.optionLabelOf(fieldId, code);
      if (option !== undefined) return `for ${lowerFirst(option)}`;
    }
  }
  const condition = conditionText(expr, context);
  return condition === undefined ? 'the rows that meet its condition' : `where ${condition}`;
}

/** The table a `decide_keys` or `lookup` call names, if the expression contains one. */
function lookupTableOf(expr: ExprNode): string | undefined {
  if (expr.kind === 'call') {
    if ((expr.op === 'decide_keys' || expr.op === 'lookup') && expr.args[0]?.kind === 'path') {
      return expr.args[0].path;
    }
    for (const arg of expr.args) {
      const found = lookupTableOf(arg);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (expr.kind === 'list') {
    for (const item of expr.items) {
      const found = lookupTableOf(item);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (expr.kind === 'and' || expr.kind === 'or' || expr.kind === 'compare') {
    for (const arg of expr.args) {
      const found = lookupTableOf(arg);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (expr.kind === 'comprehension') {
    return (
      lookupTableOf(expr.source) ??
      (expr.valueExpr === undefined ? undefined : lookupTableOf(expr.valueExpr)) ??
      (expr.predicate === undefined ? undefined : lookupTableOf(expr.predicate))
    );
  }
  if (expr.kind === 'not') return lookupTableOf(expr.args[0]);
  if (expr.kind === 'if' || expr.kind === 'coalesce') {
    for (const arg of expr.args) {
      const found = lookupTableOf(arg);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

function tableLabel(tableId: string): string {
  return humanise(tableId.replace(/^t_/, '').replaceAll('_', ' ')).toLowerCase();
}

function conditionText(expr: ExprNode, context: RuleContext): string | undefined {
  switch (expr.kind) {
    case 'literal':
      return expr.value === true
        ? 'the answer is yes'
        : expr.value === false
          ? 'never'
          : valueText(expr, context);
    case 'path':
      return pathLabel(expr, context);
    case 'compare': {
      const left = expr.args[0];
      const right = expr.args[1];
      if (left.kind === 'path' && right.kind === 'literal') {
        return `${pathLabel(left, context) ?? 'the value'} ${operatorWords(expr.op)} ${literalText(
          right,
          context,
          left.path,
        )}`;
      }
      const leftLabel = pathLabel(left, context);
      const rightLabel = pathLabel(right, context);
      if (leftLabel !== undefined && rightLabel !== undefined) {
        return `${leftLabel} ${operatorWords(expr.op)} ${rightLabel}`;
      }
      return undefined;
    }
    case 'call': {
      const [first, second] = expr.args;
      if (first === undefined) return undefined;
      switch (expr.op) {
        case 'has_cap':
          return first?.kind === 'literal' && typeof first.value === 'string'
            ? `the reader has the ${first.value} capability`
            : undefined;
        case 'present':
          return `${pathLabel(first, context) ?? 'the value'} is answered`;
        case 'absent':
          return `${pathLabel(first, context) ?? 'the value'} is not answered`;
        case 'is_email':
          return `${pathLabel(first, context) ?? 'the value'} is a valid email address`;
        case 'is_phone':
          return `${pathLabel(first, context) ?? 'the value'} is a valid phone number`;
        case 'is_url':
          return `${pathLabel(first, context) ?? 'the value'} is a valid web address`;
        case 'contains': {
          const label = pathLabel(first, context);
          const value = second === undefined ? undefined : valueText(second, context);
          return label === undefined || value === undefined
            ? undefined
            : `${label} contains ${value}`;
        }
        case 'in_set': {
          const label = pathLabel(first, context);
          const table = second?.kind === 'path' ? second.path : undefined;
          return label === undefined || table === undefined
            ? undefined
            : `${label} is in the ${tableLabel(table)} table`;
        }
        case 'all':
        case 'any': {
          const [comprehension] = expr.args;
          if (comprehension?.kind === 'comprehension') {
            const collection = collectionLabel(comprehension.source, context);
            const condition = conditionText(
              comprehension.predicate ??
                comprehension.valueExpr ?? { kind: 'literal', domain: 'boolean', value: true },
              context,
            );
            if (collection !== undefined && condition !== undefined) {
              return `${expr.op === 'all' ? 'every' : 'some'} ${collection.singular} ${condition}`;
            }
          }
          return undefined;
        }
        default:
          return undefined;
      }
    }
    case 'and':
    case 'or': {
      const parts = expr.args.map((arg) => conditionText(arg, context));
      if (parts.some((part) => part === undefined)) return undefined;
      return `(${parts.join(expr.kind === 'and' ? ' and ' : ' or ')})`;
    }
    case 'not': {
      const inner = conditionText(expr.args[0], context);
      return inner === undefined ? undefined : `not (${inner})`;
    }
    default:
      return undefined;
  }
}

function pathLabel(expr: ExprNode, context: RuleContext): string | undefined {
  if (expr.kind !== 'path') return undefined;
  return labelOfPath(expr.path, context);
}

function labelOfPath(path: string, context: RuleContext): string {
  if (path.startsWith('context.')) {
    return `the reader’s ${path.slice('context.'.length).replaceAll('_', ' ')}`;
  }
  const last = lastSegment(path);
  return context.labelOf(last);
}

/** The field id at the end of a binder or implicit path: `m.f_quantity` → `f_quantity`. */
function lastSegment(path: string): string {
  const parts = path.split('.');
  return parts[parts.length - 1] ?? path;
}

function pathOf(expr: ExprNode): string | undefined {
  return expr.kind === 'path' ? expr.path : undefined;
}

/** Strip the conversion wrappers a computed value commonly sits inside. */
function unwrapConversions(expr: ExprNode): ExprNode {
  let current = expr;
  for (;;) {
    if (current.kind !== 'call') return current;
    switch (current.op) {
      case 'to_decimal':
      case 'to_string':
      case 'money_from_minor':
      case 'money_minor': {
        // The money constructor's first argument is the amount; the rest describe its domain.
        const [inner] = current.args;
        if (inner === undefined) return current;
        current = inner;
        break;
      }
      default:
        return current;
    }
  }
}

function isTrueLiteral(expr: ExprNode): boolean {
  return expr.kind === 'literal' && expr.value === true;
}

function operatorWords(op: string): string {
  switch (op) {
    case '==':
      return 'is';
    case '!=':
      return 'is not';
    case '<':
      return 'is less than';
    case '<=':
      return 'is at most';
    case '>':
      return 'is more than';
    case '>=':
      return 'is at least';
    case 'in':
      return 'is one of';
    default:
      return op;
  }
}

function literalText(
  literal: Extract<ExprNode, { kind: 'literal' }>,
  context: RuleContext,
  fieldPath?: string,
): string {
  if (fieldPath !== undefined) {
    const fieldId = lastSegment(fieldPath);
    const code = literal.value;
    if (typeof code === 'string' || typeof code === 'number' || typeof code === 'boolean') {
      const option = context.optionLabelOf(fieldId, code);
      if (option !== undefined) return `“${option}”`;
    }
  }
  return valueText(literal, context);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMoneyValue(
  value: unknown,
): value is { readonly minor: string; readonly currency: string; readonly scale: number } {
  return (
    isRecord(value) &&
    typeof value['minor'] === 'string' &&
    typeof value['currency'] === 'string' &&
    typeof value['scale'] === 'number'
  );
}

function valueText(expr: ExprNode, context: RuleContext): string {
  if (expr.kind === 'literal') {
    const value = expr.value;
    if (value === null) return 'empty';
    if (typeof value === 'boolean') return value ? 'yes' : 'no';
    if (typeof value === 'string') return `“${value}”`;
    if (typeof value === 'number') return String(value);
    if (Array.isArray(value)) return `${String(value.length)} values`;
    if (typeof value === 'object') {
      if (isMoneyValue(value)) return `${value.currency} ${value.minor}`;
      return 'a structured value';
    }
    return String(value);
  }
  if (expr.kind === 'path') return labelOfPath(expr.path, context);
  return 'a computed value';
}

function singularOf(label: string): string {
  const lower = lowerFirst(label);
  if (lower.endsWith('ies')) return `${lower.slice(0, -3)}y`;
  if (lower.endsWith('ses')) return lower.slice(0, -2);
  if (lower.endsWith('s') && !lower.endsWith('ss')) return lower.slice(0, -1);
  return lower;
}

function lowerFirst(text: string): string {
  if (text === '') return text;
  return text.charAt(0).toLowerCase() + text.slice(1);
}
