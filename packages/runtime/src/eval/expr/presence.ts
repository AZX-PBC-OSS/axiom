import { AxiomError } from '../../model/errors.js';
import type { ExprNode, PathNode } from '../../model/types.js';
import { DEFERRED, isUndetermined, UNKNOWN } from '../../model/types.js';
import { applyBuiltin } from '../../expr/builtins.js';
import type { BinderPaths } from '../paths.js';
import type { BinderScope } from './binder.js';
import { readScoped, scopeFor } from './binder.js';
import type { ExpressionHost } from './host.js';
import { valueOf } from './value.js';
import type { Evaluated, Presence } from './value.js';

/** The evaluator operations presence, relevance and capability questions need. */
export interface PresenceContext {
  readonly host: ExpressionHost;
  readonly scopes: BinderScope[];
  readonly paths: BinderPaths;
  evaluate(node: ExprNode): Evaluated;
}

/**
 * A presence or relevance question reads metadata, never the value:
 * its operand is a path the compiler has already checked, and the host answers the
 * question the contract asks rather than a value question that would look the same.
 */
export function presenceCall(
  context: PresenceContext,
  op: 'present' | 'absent' | 'empty' | 'is_relevant',
  args: readonly ExprNode[],
): Evaluated {
  const [arg] = args;
  if (args.length !== 1 || arg === undefined || arg.kind !== 'path') {
    throw new AxiomError('ENGINE_ERROR', `${op} requires exactly one path operand`);
  }
  if (op === 'is_relevant') {
    return valueOf(isRelevantPath(context, arg.path), 'boolean');
  }
  const presence = presenceOf(context, arg.path);
  if (op === 'empty') return emptiness(context, arg, presence);
  // `present`/`absent` are boolean questions and never undetermined (`EXPR-9.1.4`,
  // `EXPR-9.1.5`). Only a genuinely absent path answers `absent` true; a redacted,
  // unreadable or undetermined path answers false to both, so neither can be confirmed.
  if (op === 'present') return valueOf(presence === 'present', 'boolean');
  return valueOf(presence === 'absent', 'boolean');
}

/**
 * `empty(x)`: a path answers absence from presence, which is the only place absence is directly
 * observable, and content from the value it holds; every other expression answers from the value
 * it produced, through the same seam every value built-in uses.
 */
export function emptyCall(context: PresenceContext, args: readonly ExprNode[]): Evaluated {
  const [operand] = args;
  if (args.length !== 1 || operand === undefined) {
    throw new AxiomError('ENGINE_ERROR', 'empty requires exactly one operand');
  }
  if (operand.kind === 'path') return presenceCall(context, 'empty', args);
  const evaluated = context.evaluate(operand);
  // Absence can still reach here through `if` or `??`, and it is no value at all —
  // which is exactly the question `empty` asks, so it answers as `null` does rather
  // than as a missing reading.
  return valueOf(
    applyBuiltin('empty', [evaluated.kind === 'absent' ? null : evaluated.value]),
    'boolean',
  );
}

/**
 * `empty(p)`: presence answers whether the member exists, and the value answers whether it has
 * content. A genuinely absent path or an explicit `null` is empty; a present value is empty
 * exactly when it has no content (`""`, `[]`), so a zero and a false are not. A path this device
 * cannot resolve is not confirmed empty, so the question propagates: answering `false` for a
 * redacted path would let `not empty(p)` pass on a value that was never read.
 */
function emptiness(context: PresenceContext, arg: PathNode, presence: Presence): Evaluated {
  const path = arg.path;
  // refuses an answer derived from an access decision, and presence is
  // exactly that for a path that cannot be read: the metadata says the record holds a
  // value the device may not have, so neither `true` nor `false` is confirmed there.
  if (!canReadPath(context, path)) return valueOf(UNKNOWN);
  switch (presence) {
    case 'absent':
    case 'null':
      return valueOf(true, 'boolean');
    case 'redacted':
      return valueOf(DEFERRED);
    case 'present': {
      // The member exists, so content is the value's question and not presence's. Reading it
      // here is safe: `canReadPath` has already confirmed this device may, and the value form
      // of `empty` is the same rule every other expression answers through.
      const evaluated = context.evaluate(arg);
      if (evaluated.kind === 'absent') return valueOf(true, 'boolean');
      return valueOf(applyBuiltin('empty', [evaluated.value]), 'boolean');
    }
    case 'undetermined':
    case 'unreadable':
      return valueOf(UNKNOWN);
  }
}

/** Presence of a binder-scoped path is answered from the element the binder holds. */
function presenceOf(context: PresenceContext, path: string): Presence {
  if (context.scopes.length === 0) return context.host.presence(path);
  const scoped = readScoped(context.scopes, context.paths, path);
  if (scoped === undefined) return context.host.presence(path);
  if (scoped.kind === 'absent') return 'absent';
  if (isUndetermined(scoped.value)) return 'undetermined';
  return scoped.value === null ? 'null' : 'present';
}

/**
 * Whether this device may read `path`. A binder element has already been delivered, so
 * access to a path the binder names was decided before the element reached the evaluator.
 */
function canReadPath(context: PresenceContext, path: string): boolean {
  if (context.scopes.length === 0) return context.host.canRead(path);
  const head = context.paths.segmentsOf(path)[0] ?? '';
  return scopeFor(context.scopes, head) === undefined ? context.host.canRead(path) : true;
}

/**
 * Relevance of a path/. A binder element was delivered
 * because hiding never prevents reading, so a path through a binder
 * still asks the host against the declaration it came from — hiding the array or one of
 * its item fields makes `$it` and `$it.member` irrelevant just as it excludes them.
 */
function isRelevantPath(context: PresenceContext, path: string): boolean {
  if (context.scopes.length === 0) return context.host.isRelevant(path);
  const segments = context.paths.segmentsOf(path);
  const head = segments[0] ?? '';
  const scope = scopeFor(context.scopes, head);
  if (scope === undefined) return context.host.isRelevant(path);
  if (scope.origin === undefined || head === '$i') return true;
  const rest = segments.slice(1);
  const declaration = rest.length === 0 ? scope.origin : `${scope.origin}.${rest.join('.')}`;
  return context.host.isRelevant(declaration);
}

/** `has_cap`: a capability flag, never an authorisation decision. */
export function capabilityCall(context: PresenceContext, args: readonly ExprNode[]): Evaluated {
  const [arg] = args;
  if (args.length !== 1 || arg === undefined) {
    throw new AxiomError('ENGINE_ERROR', 'has_cap requires exactly one argument');
  }
  const evaluated = context.evaluate(arg);
  if (evaluated.kind === 'absent' || evaluated.value === null) return valueOf(UNKNOWN);
  if (isUndetermined(evaluated.value)) return evaluated;
  if (typeof evaluated.value !== 'string') {
    throw new AxiomError('ENGINE_ERROR', 'has_cap requires a text operand');
  }
  return valueOf(context.host.hasCapability(evaluated.value), 'boolean');
}
