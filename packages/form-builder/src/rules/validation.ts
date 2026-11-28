import type { CompareNode, ExprNode, NotNode } from '@azx-pbc/axiom-runtime';
import {
  fieldById,
  fieldPath,
  literalFor,
  operandNode,
  printNode,
  tableById,
  tablePath,
} from './expression.js';
import { comparisonOperatorOf, defaultOperatorFor, operatorApplies } from './operators.js';
import type {
  ComparisonValidationOperator,
  ExpressionBuild,
  ExpressionProblem,
  ListOperand,
  RuleContext,
  RuleField,
  TextValidationOperator,
  ValidationDraft,
  ValidationOperator,
  ValueOperand,
} from './types.js';

/** A fresh draft for one field and operator, with the operand editor its arity needs. */
export function defaultValidationDraft(
  fieldId: string,
  operator?: ValidationOperator,
): ValidationDraft {
  const chosen = operator ?? 'equals';
  switch (chosen) {
    case 'is_empty':
    case 'is_not_empty':
      return { fieldId, operator: chosen };
    case 'equals':
    case 'not_equals':
    case 'greater_than':
    case 'less_than':
    case 'greater_or_equal':
    case 'less_or_equal':
    case 'contains':
    case 'starts_with':
    case 'ends_with':
      return { fieldId, operator: chosen, operand: { kind: 'value', text: '' } };
    case 'one_of':
    case 'not_one_of':
      return { fieldId, operator: chosen, operand: { kind: 'list', items: [] } };
    case 'between':
      return {
        fieldId,
        operator: 'between',
        lower: { kind: 'value', text: '' },
        upper: { kind: 'value', text: '' },
      };
    case 'matches_pattern':
      return { fieldId, operator: 'matches_pattern', pattern: '' };
  }
}

/**
 * Changes the operator while keeping the field.
 *
 * An operand that the new operator cannot carry is reset rather than carried into an editor that
 * would render it invisibly: the draft always states exactly the operands its operator reads.
 */
export function withValidationOperator(
  draft: ValidationDraft,
  operator: ValidationOperator,
): ValidationDraft {
  if (draft.operator === operator) return draft;
  return defaultValidationDraft(draft.fieldId, operator);
}

/**
 * Changes the field, falling back to an operator that field supports.
 *
 * A text field cannot be ordered and a boolean cannot be `between`; keeping the old operator would
 * let the editor emit an expression the compiler refuses for a reason the author did not choose.
 */
export function withValidationField(draft: ValidationDraft, field: RuleField): ValidationDraft {
  if (draft.fieldId === field.fieldId) return draft;
  if (operatorApplies(draft.operator, field.primitive)) {
    return { ...draft, fieldId: field.fieldId };
  }
  return defaultValidationDraft(field.fieldId, defaultOperatorFor(field));
}

/** The field a draft reads, or `undefined` when the host's field list no longer declares it. */
function validationField(draft: ValidationDraft, context: RuleContext): RuleField | undefined {
  return fieldById(context.fields, draft.fieldId);
}

/**
 * Builds the Expr v1 tree a validation draft means, then prints it.
 *
 * The tree is built node by node and printed by the compiler's own printer, so the source an
 * editor shows is the canonical spelling of the tree that will be stored — not a second syntax
 * that happens to look similar. A missing field, an empty list and an operand outside the field's
 * domain are reported before printing; a type the compiler can see is reported by `check`.
 */
export function validationExpression(
  draft: ValidationDraft,
  context: RuleContext,
): ExpressionBuild {
  const field = validationField(draft, context);
  if (field === undefined) {
    return { ok: false, problem: { code: 'missing-field', fieldId: draft.fieldId } };
  }
  const subject = fieldPath(field.fieldId, context);
  switch (draft.operator) {
    case 'is_empty':
      return printNode({ kind: 'call', op: 'empty', args: [subject] });
    case 'is_not_empty':
      return printNode(negate({ kind: 'call', op: 'empty', args: [subject] }));
    case 'equals':
    case 'not_equals':
    case 'greater_than':
    case 'less_than':
    case 'greater_or_equal':
    case 'less_or_equal':
      return comparisonExpression(draft.operator, subject, draft.operand, field, context);
    case 'contains':
    case 'starts_with':
    case 'ends_with':
      return textExpression(draft.operator, subject, draft.operand, field, context);
    case 'one_of':
    case 'not_one_of':
      return membershipExpression(draft, subject, field, context);
    case 'between': {
      const lower = operandNode(draft.lower, field, context);
      if (!lower.ok) return lower;
      const upper = operandNode(draft.upper, field, context);
      if (!upper.ok) return upper;
      return printNode({
        kind: 'call',
        op: 'between',
        args: [subject, lower.node, upper.node],
      });
    }
    case 'matches_pattern':
      return printNode({
        kind: 'call',
        op: 'ascii_match',
        args: [subject, { kind: 'literal', domain: 'string', value: draft.pattern }],
      });
  }
}

function comparisonExpression(
  operator: ComparisonValidationOperator,
  subject: ExprNode,
  operand: ValueOperand,
  field: RuleField,
  context: RuleContext,
): ExpressionBuild {
  const right = operandNode(operand, field, context);
  if (!right.ok) return right;
  const node: CompareNode = {
    kind: 'compare',
    op: comparisonOperatorOf(operator),
    args: [subject, right.node],
  };
  return printNode(node);
}

function textExpression(
  operator: TextValidationOperator,
  subject: ExprNode,
  operand: ValueOperand,
  field: RuleField,
  context: RuleContext,
): ExpressionBuild {
  const right = operandNode(operand, field, context);
  if (!right.ok) return right;
  return printNode({ kind: 'call', op: operator, args: [subject, right.node] });
}

function membershipExpression(
  draft: Extract<ValidationDraft, { operator: 'one_of' | 'not_one_of' }>,
  subject: ExprNode,
  field: RuleField,
  context: RuleContext,
): ExpressionBuild {
  const membership = membershipNode(draft.operand, subject, field, context);
  if (!membership.ok) return membership;
  const node = draft.operator === 'not_one_of' ? negate(membership.node) : membership.node;
  return printNode(node);
}

function membershipNode(
  operand: ListOperand,
  subject: ExprNode,
  field: RuleField,
  context: RuleContext,
):
  | { readonly ok: true; readonly node: ExprNode }
  | { readonly ok: false; readonly problem: ExpressionProblem } {
  if (operand.kind === 'table') {
    if (tableById(context.tables ?? [], operand.tableId) === undefined) {
      return { ok: false, problem: { code: 'missing-table', tableId: operand.tableId } };
    }
    const node: ExprNode = {
      kind: 'call',
      op: 'in_set',
      args: [tablePath(operand.tableId), subject],
    };
    return { ok: true, node };
  }
  if (operand.kind === 'field') {
    if (fieldById(context.fields, operand.fieldId) === undefined) {
      return { ok: false, problem: { code: 'missing-field', fieldId: operand.fieldId } };
    }
    const node: CompareNode = {
      kind: 'compare',
      op: 'in',
      args: [subject, fieldPath(operand.fieldId, context)],
    };
    return { ok: true, node };
  }
  if (operand.items.length === 0) {
    return { ok: false, problem: { code: 'empty-list' } };
  }
  const items: ExprNode[] = [];
  for (const text of operand.items) {
    const literal = literalFor(field, text);
    if (!literal.ok) return { ok: false, problem: literal.problem };
    items.push(literal.node);
  }
  const node: CompareNode = {
    kind: 'compare',
    op: 'in',
    args: [subject, { kind: 'list', items }],
  };
  return { ok: true, node };
}

function negate(node: ExprNode): NotNode {
  return { kind: 'not', args: [node] };
}
