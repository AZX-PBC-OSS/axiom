import type { CallNode, ExprNode } from '../../model/types.js';
import { UNKNOWN } from '../../model/types.js';
import { applyBuiltin } from '../../expr/builtins.js';
import type { RuntimeValue } from '../../expr/builtins.js';
import { aggregateCall, uniqueCall } from './aggregates.js';
import type { AggregateContext } from './aggregates.js';
import { listCall } from './lists.js';
import { arithmetic } from './arithmetic.js';
import { betweenCall } from './between.js';
import type { BetweenContext } from './between.js';
import type { ArithmeticContext } from './arithmetic.js';
import { datasetCall } from './datasets.js';
import type { DatasetContext } from './datasets.js';
import { digestCall } from './digest.js';
import { memberCall } from './member.js';
import type { MemberContext } from './member.js';
import type { DigestContext } from './digest.js';
import { resultDomain } from './operands.js';
import { capabilityCall, emptyCall, presenceCall } from './presence.js';
import type { PresenceContext } from './presence.js';
import { noBlockingCall, ruleOkCall, stepFoldCall } from './rule-refs.js';
import type { RuleReferenceContext } from './rule-refs.js';
import { recordCall } from './records.js';
import type { RecordContext } from './records.js';
import { sequenceCall } from './sequences.js';
import type { SequenceContext } from './sequences.js';
import { valueOf } from './value.js';
import type { Evaluated } from './value.js';

/** Every operator family a built-in call dispatches to. */
export interface CallContext
  extends AggregateContext,
    BetweenContext,
    MemberContext,
    ArithmeticContext,
    DatasetContext,
    DigestContext,
    PresenceContext,
    RuleReferenceContext,
    RecordContext,
    SequenceContext {
  evalArgs(args: readonly ExprNode[]): readonly RuntimeValue[];
}

/**
 * One call node, dispatched to the operator family that owns it.
 *
 * An aggregate decides how its operand is produced, so it cannot be answered from
 * already-evaluated arguments; the families that can are handed the node arguments. Every
 * operator this switch does not answer itself is one `applyBuiltin` evaluates from its
 * argument values; the narrowed type in the default arm is exactly that subset, so a new
 * name in the closed set is a compile error until it is given a meaning somewhere.
 */
export function callNode(context: CallContext, node: CallNode): Evaluated {
  const op = node.op;
  switch (op) {
    case 'sum':
    case 'count_where':
    case 'count_distinct':
    case 'min':
    case 'max':
    case 'avg':
    case 'median':
    case 'first':
    case 'last':
    case 'mode':
    case 'all':
    case 'any':
      return aggregateCall(context, op, node.args);
    case 'map':
    case 'filter':
      return listCall(context, op, node.args);
    case 'present':
    case 'absent':
    case 'is_relevant':
      return presenceCall(context, op, node.args);
    case 'empty':
      return emptyCall(context, node.args);
    case 'has_cap':
      return capabilityCall(context, node.args);
    case 'is_unique':
      return uniqueCall(context, node.args);
    case 'member':
      return memberCall(context, node.args);
    case 'keys':
    case 'values':
      return recordCall(context, op, node.args);
    case 'digest':
      return digestCall(context, node.args);
    case 'in_set':
    case 'lookup':
    case 'decide_keys':
      return datasetCall(context, op, node.args);
    case 'rule_ok':
      return ruleOkCall(context, node.args);
    case 'no_blocking':
      return noBlockingCall(context, node.args);
    case 'rule_ok_in':
    case 'no_blocking_in':
    case 'required_in':
      return stepFoldCall(context, op, node.args);
    case 'between':
      return betweenCall(context, node.args);
    case 'sort':
    case 'slice':
    case 'distinct':
    case 'reverse':
      return sequenceCall(context, op, node.args);
    case '+':
    case '-':
    case '*':
    case '/':
    case '%':
    case '//':
      return arithmetic(context, op, node.args);
    case 'pow': {
      // `pow` keeps its base's domain: an integer power is an integer, a decimal one is decimal.
      const result = applyBuiltin(op, context.evalArgs(node.args));
      if (typeof result === 'number') return valueOf(result, 'integer');
      if (typeof result === 'string') return valueOf(result, 'decimal');
      return valueOf(result);
    }
    case 'abs': {
      // `abs` answers a value of its operand's own domain (`EXPR-11.1.11`), so no fixed
      // entry in `RESULT_DOMAINS` could state it: the domain is read from the operand the
      // evaluator already typed. A call whose arity the built-in will refuse is left to the
      // built-in, so the refusal is the built-in's own message.
      const [operandNode, ...rest] = node.args;
      if (operandNode === undefined || rest.length > 0) {
        return valueOf(applyBuiltin(op, context.evalArgs(node.args)));
      }
      const operand = context.evaluate(operandNode);
      const argument = operand.kind === 'absent' ? valueOf(UNKNOWN) : operand;
      const typed = context.typed(operandNode, argument);
      return valueOf(applyBuiltin(op, [typed.value]), typed.domain);
    }
    default:
      return valueOf(applyBuiltin(op, context.evalArgs(node.args)), resultDomain(op));
  }
}
