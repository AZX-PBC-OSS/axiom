import { AxiomError } from '../../model/errors.js';
import type { ExprNode } from '../../model/types.js';
import { UNKNOWN } from '../../model/types.js';
import type { RuleHost } from './host.js';
import { outcomeToValue } from './operands.js';
import { valueOf } from './value.js';
import type { Evaluated } from './value.js';

/** The rule-scoped operations `rule_ok`/`no_blocking` and the step folds need. */
export interface RuleReferenceContext {
  readonly rules: RuleHost | undefined;
}

/**
 * The declared name a rule-reference built-in names. The compiler admits
 * these only inside a gate rule and only as a literal, so an artifact that reaches another
 * rule id at run time — or reaches one from a standalone guard — is refused rather than
 * answered from a name the input chose.
 */
function ruleReference(
  context: RuleReferenceContext,
  op: string,
  node: ExprNode | undefined,
): { readonly host: RuleHost; readonly name: string } {
  const host = context.rules;
  if (host === undefined) {
    throw new AxiomError('ENGINE_ERROR', `${op} is only available inside a gate rule`);
  }
  if (node === undefined || node.kind !== 'literal' || typeof node.value !== 'string') {
    throw new AxiomError('ENGINE_ERROR', `${op} requires a declared name as its only argument`);
  }
  return { host, name: node.value };
}

/** `rule_ok(ruleId)`: the named rule's outcome lifted to boolean. */
export function ruleOkCall(context: RuleReferenceContext, args: readonly ExprNode[]): Evaluated {
  const { host, name } = ruleReference(context, 'rule_ok', args[0]);
  return valueOf(outcomeToValue(host.outcomeOf(name)), 'boolean');
}

/**
 * `no_blocking(kind)`: `true` when no `block`-severity rule of that kind blocks
 * (`RULES-1.1.9`). A folding query, so an undecided block rule makes it `false` rather than
 * undetermined, while a `FAIL` that states a branch (`RULES-1.1.5`) blocks nothing.
 */
export function noBlockingCall(
  context: RuleReferenceContext,
  args: readonly ExprNode[],
): Evaluated {
  const { host, name } = ruleReference(context, 'no_blocking', args[0]);
  return valueOf(host.noBlocking(name), 'boolean');
}

/**
 * `rule_ok_in(stepId)`, `no_blocking_in(stepId)` and `required_in(stepId)`: the step folds of
 * `RULES-1.1.12`.
 *
 * A host that indexes the artifact's layout answers from its own state; one that does not
 * leaves the question undecided, which is the answer every absent capability gives. It is
 * never `true`, because silence must not read as permission.
 */
export function stepFoldCall(
  context: RuleReferenceContext,
  op: 'rule_ok_in' | 'no_blocking_in' | 'required_in',
  args: readonly ExprNode[],
): Evaluated {
  const { host, name } = ruleReference(context, op, args[0]);
  switch (op) {
    case 'rule_ok_in':
      return host.outcomeOfStep === undefined
        ? valueOf(UNKNOWN)
        : valueOf(outcomeToValue(host.outcomeOfStep(name)), 'boolean');
    case 'no_blocking_in':
      return host.noBlockingIn === undefined
        ? valueOf(UNKNOWN)
        : valueOf(host.noBlockingIn(name), 'boolean');
    case 'required_in':
      return host.requiredIn === undefined
        ? valueOf(UNKNOWN)
        : valueOf(outcomeToValue(host.requiredIn(name)), 'boolean');
  }
}
