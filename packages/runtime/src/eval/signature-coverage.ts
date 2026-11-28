import { childNodes } from '../model/expr-children.js';
import type {
  CompiledField,
  CompiledRule,
  ExprNode,
  FieldRef,
  GateItemDeclaration,
} from '../model/types.js';

/**
 * Signature coverage: what an artifact declares a signature binds, and whether a stored
 * signature binds exactly that.
 *
 * Two callers ask the same question of it. The evaluator refuses a `digest(...)` that verifies a
 * stored signature without binding the coverage that signature declares — the compiler refuses
 * the same shape, but a hand-built `CompiledSchema` (a host's own artifact, a fixture, a stored
 * document never compiled here) passed no such check, so the runtime refuses it instead of
 * comparing two stored digests and calling the result verification. That refusal is a
 * diagnostic on the rule, never a thrown error: the rule fails closed and the rest of the
 * report still stands. Verification itself asks whether the stored targets are the declared
 * coverage, so the answer cannot be spelled one way by a rule and another by the verifier.
 */

/** The read path that answers the artifact's own schema version. */
const ARTIFACT_VERSION = 'context.schema_version';

/** The coverage each `signature_capture` field declares, keyed by its `fieldId`. */
function declaredCovers(fields: readonly CompiledField[]): ReadonlyMap<string, readonly string[]> {
  const covers = new Map<string, readonly string[]>();
  const visit = (members: readonly CompiledField[]): void => {
    for (const member of members) {
      if (member.covers !== undefined) covers.set(member.fieldId, member.covers);
      visit(member.fields ?? []);
    }
  };
  visit(fields);
  return covers;
}

/** The signature whose stored `dataHash` `node` reads, or `undefined` when it reads none. */
function signatureOf(node: ExprNode): string | undefined {
  if (node.kind !== 'path') return undefined;
  const segments = node.path.split('.');
  const member = segments[segments.length - 1];
  const owner = segments[segments.length - 2];
  return member === 'dataHash' ? owner : undefined;
}

/** The `fieldId` each target of a `digest(...)` call binds, in declared order. */
function digestTargets(node: ExprNode): readonly string[] | undefined {
  if (node.kind !== 'call' || node.op !== 'digest') return undefined;
  const [targets] = node.args;
  if (targets === undefined || targets.kind !== 'list') return undefined;
  const fieldIds: string[] = [];
  for (const target of targets.items) {
    if (target.kind !== 'path') return undefined;
    const segments = target.path.split('.');
    const fieldId = segments[segments.length - 1];
    if (fieldId === undefined) return undefined;
    fieldIds.push(fieldId);
  }
  return fieldIds;
}

/** Whether a `digest` binds the artifact's dynamic schema version. */
function bindsArtifactVersion(node: ExprNode): boolean {
  if (node.kind !== 'call') return false;
  const version = node.args[1];
  return version !== undefined && version.kind === 'path' && version.path === ARTIFACT_VERSION;
}

/** Whether two coverage lists name the same targets in the same order. */
function sameTargets(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

/** The refusal one comparison states, or `undefined` when it states none. */
function comparisonRefusal(
  left: ExprNode,
  right: ExprNode,
  covers: ReadonlyMap<string, readonly string[]>,
): string | undefined {
  const leftSigner = signatureOf(left);
  const rightSigner = signatureOf(right);
  const signer = leftSigner ?? rightSigner;
  if (signer === undefined) return undefined;
  const digest = leftSigner === undefined ? left : right;
  const targets = digestTargets(digest);
  if (targets === undefined) {
    return `the comparison reads a stored \`${signer}.dataHash\`, but its other operand is not a \`digest(...)\` call; a verifier recomputes the binding instead of comparing a value some other rule computed`;
  }
  const declared = covers.get(signer);
  if (declared === undefined) return undefined;
  if (!sameTargets(targets, declared)) {
    return `signature field \`${signer}\` declares [${declared
      .map((id) => `\`${id}\``)
      .join(', ')}], but this \`digest\` binds [${targets
      .map((id) => `\`${id}\``)
      .join(
        ', ',
      )}]; the digest that verifies the signature must bind the declared targets in the same order`;
  }
  if (bindsArtifactVersion(digest)) return undefined;
  return `the \`digest\` that verifies signature field \`${signer}\` does not bind \`context.schema_version\`; a rule recomputes at the artifact's own version`;
}

/** The first refusal the nodes state, in walk order. */
function firstRefusal(
  nodes: readonly ExprNode[],
  covers: ReadonlyMap<string, readonly string[]>,
): string | undefined {
  for (const node of nodes) {
    const refusal = expressionRefusal(node, covers);
    if (refusal !== undefined) return refusal;
  }
  return undefined;
}

/** The first refusal one expression states, in walk order. */
function expressionRefusal(
  node: ExprNode,
  covers: ReadonlyMap<string, readonly string[]>,
): string | undefined {
  // `==` compares a declared target against a column, so its own refusal is asked first; every
  // node — that one included — then descends through the one child list, which a leaf answers
  // empty. A kind added to the union is walked here without an edit.
  if (node.kind === 'compare' && node.op === '==') {
    const [left, right] = node.args;
    const refusal = comparisonRefusal(left, right, covers);
    if (refusal !== undefined) return refusal;
  }
  return firstRefusal(childNodes(node), covers);
}

/** Every expression slot one rule carries, so a gate item is held to the same check. */
function ruleExpressions(rule: CompiledRule): readonly ExprNode[] {
  const params = (record: Readonly<Record<string, ExprNode>> | undefined): readonly ExprNode[] =>
    Object.values(record ?? {});
  const itemExpressions = (item: GateItemDeclaration): readonly ExprNode[] => [
    item.expr,
    ...params(item.params),
  ];
  return [
    rule.expr,
    ...params(rule.params),
    ...(rule.referWhen === undefined ? [] : [rule.referWhen]),
    ...(rule.gate?.items ?? []).flatMap(itemExpressions),
  ];
}

/**
 * The rules whose signature verification the runtime refuses, with the cause it reports.
 *
 * Built once per artifact: the check is a walk of every rule, and an evaluation of thirty
 * thousand records must not repeat it.
 */
export function ruleSignatureRefusals(
  rules: readonly CompiledRule[],
  fields: readonly CompiledField[],
): ReadonlyMap<CompiledRule, string> {
  const covers = declaredCovers(fields);
  const refusals = new Map<CompiledRule, string>();
  for (const rule of rules) {
    const refusal = firstRefusal(ruleExpressions(rule), covers);
    if (refusal !== undefined) refusals.set(rule, refusal);
  }
  return refusals;
}

/**
 * Whether a stored signature binds exactly the coverage the artifact declares, in the declared
 * order, with no row narrowing.
 *
 * Order takes part in the binding, so a reordered list is a different digest, and a list with an
 * added or missing target is not the coverage the artifact declares. A declaration names a
 * field, never one row of it: a stored target that adds a row is a subset of what the field
 * declares, so it would verify while leaving the other rows free to change.
 */
export function matchesCoverage(
  declared: readonly string[],
  covered: readonly FieldRef[],
): boolean {
  return (
    declared.length === covered.length &&
    declared.every(
      (fieldId, index) =>
        fieldId === covered[index]?.fieldId && covered[index]?.rowKey === undefined,
    )
  );
}
