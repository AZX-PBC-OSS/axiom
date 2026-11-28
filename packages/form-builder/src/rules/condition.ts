import type { ExprNode, NotNode } from '@azx-pbc/axiom-runtime';
import { printNode } from './expression.js';
import { defaultOperatorFor } from './operators.js';
import type { ConditionDraft, ExpressionBuild, RuleContext } from './types.js';
import { defaultValidationDraft, validationExpression } from './validation.js';

/** A first predicate over the context's first field, so a new condition is never empty. */
export function defaultConditionDraft(context: RuleContext): ConditionDraft {
  const field = context.fields[0];
  if (field === undefined) {
    return { kind: 'predicate', predicate: defaultValidationDraft('') };
  }
  return {
    kind: 'predicate',
    predicate: defaultValidationDraft(field.fieldId, defaultOperatorFor(field)),
  };
}

/**
 * Builds the Expr v1 tree one condition means.
 *
 * `and` and `or` carry exactly the two operands the editor shows; `not` wraps one. The tree keeps
 * the author's nesting — nothing is flattened and no `not` is pushed through a connective — so the
 * source under the sentence is the expression that will be stored.
 */
export function conditionExpression(draft: ConditionDraft, context: RuleContext): ExpressionBuild {
  switch (draft.kind) {
    case 'predicate':
      return validationExpression(draft.predicate, context);
    case 'not': {
      const operand = conditionExpression(draft.operand, context);
      if (!operand.ok) return operand;
      const node: NotNode = { kind: 'not', args: [operand.node] };
      return printNode(node);
    }
    case 'and':
    case 'or': {
      const args: ExprNode[] = [];
      for (const child of draft.operands) {
        const built = conditionExpression(child, context);
        if (!built.ok) return built;
        args.push(built.node);
      }
      return printNode({ kind: draft.kind, args });
    }
  }
}
