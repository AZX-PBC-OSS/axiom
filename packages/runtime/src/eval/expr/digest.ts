import type { CoveredValue } from '../../canonical/signature.js';
import { signatureBinding } from '../../canonical/signature.js';
import { AxiomError } from '../../model/errors.js';
import type { ExprNode, FieldRef } from '../../model/types.js';
import { isUndetermined, UNKNOWN } from '../../model/types.js';
import { isSafeInteger } from '../../model/values.js';
import type { BinderPaths } from '../paths.js';
import type { BinderScope } from './binder.js';
import { scopeFor } from './binder.js';
import type { ExpressionHost } from './host.js';
import { valueOf } from './value.js';
import type { Evaluated, EvaluatedValue } from './value.js';

/** The evaluator operations `digest` needs. */
export interface DigestContext {
  evaluate(node: ExprNode): Evaluated;
  readonly scopes: BinderScope[];
  readonly paths: BinderPaths;
  readonly host: ExpressionHost;
}

/**
 * `digest(coveredTargets, schemaVersion)`.
 *
 * The targets are the paths the list literal names, in the order it names them, so the
 * binding covers `(fieldId, rowKey?)` identities and the current canonical value behind
 * each one. A target this device cannot read makes the digest
 * undetermined, and a target whose row identity cannot be resolved is refused: neither
 * may answer a digest that a verifier could mistake for a valid one.
 */
export function digestCall(context: DigestContext, args: readonly ExprNode[]): Evaluated {
  const [targets, versionNode] = args;
  if (args.length !== 2 || targets === undefined || versionNode === undefined) {
    throw new AxiomError('ENGINE_ERROR', 'digest takes a target list and a schema version');
  }
  if (targets.kind !== 'list') {
    throw new AxiomError('ENGINE_ERROR', 'digest requires a list of covered targets', 'digest');
  }
  // A signature binds the values it covers, and `signature_ref` requires at least one
  // target: an empty coverage can never be verified, so it is refused
  // rather than answered with a digest nothing can declare.
  if (targets.items.length === 0) {
    throw new AxiomError('ENGINE_ERROR', 'digest requires at least one covered target', 'digest');
  }
  const version = context.evaluate(versionNode);
  if (version.kind === 'absent' || version.value === null) return valueOf(UNKNOWN);
  if (isUndetermined(version.value)) return version;
  if (typeof version.value !== 'number' || !isSafeInteger(version.value) || version.value < 1) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'digest requires a positive integer schemaVersion',
      'digest',
    );
  }
  const covered: CoveredValue[] = [];
  let deferred: EvaluatedValue | undefined;
  for (const target of targets.items) {
    if (target.kind !== 'path') {
      throw new AxiomError('ENGINE_ERROR', 'each covered target names one field', 'digest');
    }
    const evaluated = context.evaluate(target);
    if (evaluated.kind === 'absent') return valueOf(UNKNOWN);
    if (isUndetermined(evaluated.value)) {
      if (evaluated.value.undetermined === 'UNKNOWN') return evaluated;
      deferred ??= evaluated;
      continue;
    }
    covered.push({ target: coveredRef(context, target.path), value: evaluated.value });
  }
  if (deferred !== undefined) return deferred;
  return valueOf(signatureBinding(covered, version.value), 'string');
}

/** The immutable reference one covered target path names. */
function coveredRef(context: DigestContext, path: string): FieldRef {
  const segments = context.paths.segmentsOf(path);
  const head = segments[0] ?? '';
  const fieldId = segments[segments.length - 1];
  if (fieldId === undefined) {
    throw new AxiomError('ENGINE_ERROR', 'a covered target names a field', path);
  }
  const scope = scopeFor(context.scopes, head);
  if (scope === undefined) return { fieldId };
  // Only the current element's binders name the row the scope addresses: `$prev`/`$next`
  // read a neighbour's value, and binding it under this row's key would be a coverage
  // target that names one row and binds another.
  if (head !== '$it' && head !== scope.name) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'a covered target names the row its scope addresses, never a neighbour',
      path,
    );
  }
  // A binder alone names a whole element, not a field of one.
  if (segments.length < 2) {
    throw new AxiomError('ENGINE_ERROR', 'a covered target names a field', path);
  }
  if (scope.origin === undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'the row this covered target belongs to cannot be identified',
      path,
    );
  }
  const rowKey = context.host.rowKeyOf(scope.origin, scope.index);
  if (rowKey === undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'the covered target rowKey cannot be resolved',
      scope.origin,
    );
  }
  return { fieldId, rowKey };
}
