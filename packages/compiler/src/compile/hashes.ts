import type { CallNode, ExprNode } from '@azx-pbc/axiom-runtime';

/** An `==` comparison between a recomputed binding and one signature's stored `dataHash`. */
export interface HashComparison {
  /** The `digest(...)` call side, when the comparison recomputes one. */
  readonly digest: CallNode | undefined;
  readonly signer: string;
}

/** The signature whose `dataHash` `node` reads, or `undefined` when it reads none. */
function signatureOf(node: ExprNode | undefined): { readonly signer: string } | undefined {
  if (node?.kind !== 'path') return undefined;
  const segments = node.path.split('.');
  const member = segments[segments.length - 1];
  const owner = segments[segments.length - 2];
  return member === 'dataHash' && owner !== undefined ? { signer: owner } : undefined;
}

/** The digest call one side of a comparison is, when it is one. */
function digestOf(node: ExprNode | undefined): CallNode | undefined {
  return node?.kind === 'call' && node.op === 'digest' ? node : undefined;
}

/**
 * Every comparison of a stored signature hash in this slot, with the digest that recomputes it.
 *
 * Only a comparison position is a verification: a digest computed beside one but never compared
 * to a stored hash answers something else. Collecting the pairs — rather than every digest and
 * every signer in the slot — makes the check non-existential, and a comparison that recomputes
 * nothing is itself a defect: nothing then states which targets the value it trusts was computed
 * over, so a digest in another rule could bind anything.
 */
export function hashComparisons(
  node: ExprNode,
  into: HashComparison[] = [],
): readonly HashComparison[] {
  switch (node.kind) {
    case 'literal':
    case 'path':
      return into;
    case 'compare': {
      if (node.op === '==') {
        const [left, right] = node.args;
        const signature = signatureOf(right);
        if (signature !== undefined)
          into.push({ digest: digestOf(left), signer: signature.signer });
        else {
          const mirrored = signatureOf(left);
          if (mirrored !== undefined) {
            into.push({ digest: digestOf(right), signer: mirrored.signer });
          }
        }
      }
      for (const arg of node.args) hashComparisons(arg, into);
      return into;
    }
    case 'list':
      for (const item of node.items) hashComparisons(item, into);
      return into;
    case 'comprehension':
      hashComparisons(node.source, into);
      if (node.valueExpr !== undefined) hashComparisons(node.valueExpr, into);
      if (node.predicate !== undefined) hashComparisons(node.predicate, into);
      return into;
    default:
      for (const arg of node.args) hashComparisons(arg, into);
      return into;
  }
}

/** The `fieldId` each target of a `digest(...)` call binds, in declared order. */
export function digestTargets(node: CallNode): readonly string[] | undefined {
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

/** The read path that answers this artifact's own schema version. */
const ARTIFACT_VERSION = 'context.schema_version';

/** Whether a `digest` binds the artifact's dynamic schema version. */
export function bindsArtifactVersion(node: CallNode): boolean {
  const version = node.args[1];
  return version !== undefined && version.kind === 'path' && version.path === ARTIFACT_VERSION;
}

/** Whether two coverage lists name the same targets in the same order. */
export function sameTargets(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

/** Every target list one expression's digests bind, rendered for a refusal. */
export function describeTargets(digests: readonly (readonly string[])[]): string {
  if (digests.length === 0) return 'no declared field';
  return digests.map((targets) => `[${targets.map((id) => `\`${id}\``).join(', ')}]`).join(' and ');
}
