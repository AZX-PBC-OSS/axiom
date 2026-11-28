/**
 * The built-ins that answer from the gate fold: the pass or block outcome of the rules a
 * gate folds. A document admits them only inside a `gate` rule (`spec/semantics/expr-v1.md`
 * `EXPR-15.1.7`, `EXPR-15.1.8`), because the fold is state a gate evaluation owns.
 *
 * The document compiler and `compileExpr` state one cause from here, so a caller moving an
 * expression from a document slot to the standalone door reads the same reason. The set is
 * one list because the step folds (`rule_ok_in`, `no_blocking_in`, `required_in`) are gate
 * folds just as the single-rule forms are.
 */
const GATE_FOLD_OPERATORS = [
  'rule_ok',
  'no_blocking',
  'rule_ok_in',
  'no_blocking_in',
  'required_in',
] as const;

export type GateFoldOperator = (typeof GATE_FOLD_OPERATORS)[number];

const GATE_FOLD_OPERATOR_SET: ReadonlySet<string> = new Set(GATE_FOLD_OPERATORS);

/** Whether an operator name reads the gate fold. */
export function isGateFoldOperator(op: string): op is GateFoldOperator {
  return GATE_FOLD_OPERATOR_SET.has(op);
}

/** One or several operator names, spelled as the refusal names them. */
function gateFoldNames(ops: readonly string[]): string {
  const names = [...new Set(ops)].map((op) => `\`${op}\``);
  if (names.length <= 1) return names[0] ?? '';
  const last = names[names.length - 1] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${last}`;
}

/**
 * The cause both doors state: the built-in reads the gate fold, and the fold belongs to a
 * gate rule. Both report it as `RULE_REFERENCE`; only the surrounding diagnostic shape
 * differs, so the sentence lives here once.
 */
export function gateFoldDetail(ops: readonly string[]): string {
  const single = new Set(ops).size === 1;
  return `${gateFoldNames(ops)} ${single ? 'reads' : 'read'} the gate fold, another rule's pass or block outcome, and ${single ? 'is' : 'are'} available only in a \`gate\` rule; move the check into a gate item`;
}
