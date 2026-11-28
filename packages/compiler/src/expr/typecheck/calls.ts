import { assertNever } from '@azx-pbc/axiom-runtime';
import type { CallNode } from '@azx-pbc/axiom-runtime';
import { aggregateType } from './aggregates.js';
import { arithmeticType } from './arithmetic.js';
import { betweenType } from './comparison.js';
import { requireArity } from './arity.js';
import { sequenceType } from './sequences.js';
import type { CheckContext } from './context.js';
import { datasetType } from './datasets.js';
import { digestType } from './digest.js';
import { memberType } from './member.js';
import { guardType } from './guards.js';
import { moneyType } from './money.js';
import { numericType } from './numeric.js';
import { operandsOf } from './operands.js';
import { recordType } from './records.js';
import { stringType } from './strings.js';
import { temporalType } from './temporal.js';
import type { StaticType } from './types.js';

/** The type of one call, routed to the family that owns its operator. */
export function callType(ctx: CheckContext, node: CallNode): StaticType {
  switch (node.op) {
    case '+':
    case '-':
    case '*':
    case '/':
    case '%':
    case '//':
      return arithmeticType(ctx, node.op, node);
    default: {
      requireArity(ctx, node.op, node);
      const operands = operandsOf(ctx, node.op, node);
      switch (node.op) {
        case 'len':
        case 'lower':
        case 'upper':
        case 'trim':
        case 'is_email':
        case 'is_phone':
        case 'is_url':
        case 'empty':
        case 'to_string':
        case 'parse_integer':
        case 'parse_decimal':
        case 'starts_with':
        case 'ends_with':
        case 'contains':
        case 'ascii_match':
        case 'replace':
        case 'split':
        case 'join':
        case 'substring':
        case 'index_of':
        case 'matches':
        case 'concat':
          return stringType(ctx, node.op, node, operands);
        case 'between':
          return betweenType(ctx, node);
        case 'to_decimal':
        case 'round':
        case 'round_up':
        case 'round_down':
        case 'round_even':
        case 'pow':
        case 'abs':
        case 'ceil':
        case 'floor':
          return numericType(ctx, node.op, node, operands);
        case 'is_unique':
        case 'all':
        case 'any':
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
        case 'map':
        case 'filter':
          return aggregateType(ctx, node.op, node, operands);
        case 'money_minor':
        case 'money_from_minor':
        case 'money_currency':
        case 'money_scale':
          return moneyType(ctx, node.op, node, operands);
        case 'add_days':
        case 'add_months':
        case 'add_minutes':
        case 'days_between':
        case 'months_between':
        case 'minutes_between':
        case 'add_years':
        case 'start_of_day':
        case 'civil_date':
        case 'duration_minutes':
        case 'duration_seconds':
        case 'year':
        case 'month':
        case 'day':
        case 'weekday':
        case 'parse_date':
        case 'parse_instant':
          return temporalType(ctx, node.op, operands);
        case 'sort':
        case 'slice':
        case 'distinct':
        case 'reverse':
          return sequenceType(ctx, node.op, node, operands);
        case 'in_set':
        case 'lookup':
        case 'decide_keys':
          return datasetType(ctx, node.op, node, operands);
        case 'digest':
          return digestType(ctx, node, operands);
        case 'member':
          return memberType(ctx, node);
        case 'keys':
        case 'values':
          return recordType(ctx, node.op, node, operands);
        case 'present':
        case 'absent':
        case 'is_relevant':
        case 'has_cap':
        case 'rule_ok':
        case 'no_blocking':
        case 'rule_ok_in':
        case 'no_blocking_in':
        case 'required_in':
          return guardType(node.op, operands);
        default:
          return assertNever(node.op);
      }
    }
  }
}
