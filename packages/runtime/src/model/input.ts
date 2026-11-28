import type { AccessEntry, AccessOverlay, EvaluationInput } from './access.js';
import type { FieldRef } from './types.js';

/**
 * Building an `EvaluationInput` from its parsed parts.
 *
 * The input's access answer is a union (`AccessSource` in `access.ts`), so an object literal that
 * spreads an optional `overlay` and an optional `access` cannot be assigned to it: each arm
 * states the other member as `?: undefined`, and a spread carries `AccessOverlay | undefined`
 * where that arm requires absence. This builder is the one place the union is assembled — from
 * the record members and a tag naming the access source that was read — so the wire readers and
 * the engine's sessions each construct one arm the compiler proves instead of asserting.
 *
 * Internal to the package: `index.ts` does not re-export this module, so the builder is not part
 * of the published surface.
 */
export interface InputBase {
  readonly values: Readonly<Record<string, unknown>>;
  readonly context?: Readonly<Record<string, unknown>>;
  readonly redacted?: readonly FieldRef[];
  readonly sessionWrites?: readonly FieldRef[];
}

/** The one access source a caller read, or none. */
export type ParsedAccess =
  | { readonly kind: 'overlay'; readonly overlay: AccessOverlay }
  | { readonly kind: 'access'; readonly access: readonly AccessEntry[] }
  | { readonly kind: 'none' };

/**
 * The tag for a pair a caller has already refused or proved exclusive.
 *
 * It states no precedence of its own: the wire readers call `refuseAccessPair` before this, and
 * the engine's working state never holds both. A caller that has not done either must not use it
 * to resolve one answer against the other.
 */
export function parsedAccessOf(
  overlay: AccessOverlay | undefined,
  access: readonly AccessEntry[] | undefined,
): ParsedAccess {
  if (overlay !== undefined) return { kind: 'overlay', overlay };
  if (access !== undefined) return { kind: 'access', access };
  return { kind: 'none' };
}

/** The `EvaluationInput` for one record and its one access source. */
export function evaluationInputOf(base: InputBase, source: ParsedAccess): EvaluationInput {
  switch (source.kind) {
    case 'overlay':
      return { ...base, overlay: source.overlay };
    case 'access':
      return { ...base, access: source.access };
    case 'none':
      return { ...base };
  }
}
