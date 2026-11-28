import type { CompiledField } from '../model/types.js';
import { memberOf } from '../model/wire.js';

/**
 * Resolving a dotted path against a record's declarations.
 *
 * A path is not a list of field identifiers: it crosses declared fields and, on the way, the
 * intrinsic members of a scalar primitive (`f_fee.currency` reads the money value's
 * `currency`, not a record field of that name). Every consumer that has to answer a question
 * about a path — the value read, its domain, whether it may be read, whether it is relevant —
 * walks it here, so one field id that happens to spell an intrinsic member cannot decide an
 * unrelated verdict.
 */

/** What one declared path resolved to. */
export interface DeclaredPath {
  /** The declaration the path lands on, intrinsic member included. */
  readonly field: CompiledField;
  /**
   * The declared fields the walk crossed, in path order: the containers the read passes
   * through and the field it lands on when that field is declared. An intrinsic member is not
   * a record field, so `f_fee.currency` declares only `f_fee`.
   */
  readonly declared: readonly string[];
}

export function walkFieldPath(
  path: string,
  fieldsByPath: ReadonlyMap<string, CompiledField>,
): DeclaredPath | undefined {
  const segments = path.split('.').filter((segment) => segment !== '');
  const [first, ...rest] = segments;
  if (first === undefined) return undefined;
  let current = fieldsByPath.get(first);
  if (current === undefined) return undefined;
  const declared: string[] = [first];
  for (const segment of rest) {
    const member = memberOf(current, segment);
    if (member === undefined) return undefined;
    current = member;
    // A nested record or array member is a declared field the overlay can name; an
    // intrinsic member is not a field of the record at all.
    if (fieldsByPath.has([...declared, segment].join('.'))) declared.push(segment);
  }
  return { field: current, declared };
}
