import { SHA256_HEX_PATTERN } from '../model/types.js';
import type { FieldRef, WireValue } from '../model/types.js';
import { canonicalHash } from './jcs.js';

/**
 * Signature digests, `spec/semantics/canonical-v1.md` section 4.
 *
 * A signature binds the values it covers, not only their names. One
 * binding is computed here so the `digest` expression, a host preparing a signature and a
 * verifier recomputing a seven-year-old one all produce the same bytes from the same
 * targets; a second implementation of the formula is a signature that verifies on one
 * target and not another.
 */

/** One covered target paired with the canonical value it currently holds. */
export interface CoveredValue {
  readonly target: FieldRef;
  readonly value: WireValue;
}

/** A target in its canonical wire form: `rowKey` is absent, never `undefined`. */
function targetForm(target: FieldRef): FieldRef {
  return target.rowKey === undefined
    ? { fieldId: target.fieldId }
    : { fieldId: target.fieldId, rowKey: target.rowKey };
}

/**
 * The digest a `signature_ref` carries and the value
 * `digest(coveredTargets, schemaVersion)` returns are one value, so a signer storing it and
 * a verifier recomputing it compare the same bytes.
 *
 * The canonical object's member is spelled `dataHash` while carrying the *value* binding, not
 * the digest the field exposes. That member name is part of the hashed bytes, so a stored
 * digest is only reproduced by keeping it.
 *
 * Order is part of the binding, so the caller must hand the targets in the order the
 * signature declares them; reordering, inserting or removing an *uncovered* row changes
 * nothing because no array position takes part.
 */
export function signatureBinding(covered: readonly CoveredValue[], schemaVersion: number): string {
  const coveredTargets = covered.map(({ target }) => targetForm(target));
  const values = covered.map(({ target, value }) => ({
    ...targetForm(target),
    valueDigest: canonicalHash(value),
  }));
  const valueBinding = canonicalHash(values);
  return canonicalHash({ coveredTargets, dataHash: valueBinding, schemaVersion });
}

/**
 * Whether two lowercase-hex digests are the same.
 *
 * The comparison reads every digit instead of returning at the first difference, so its
 * duration does not report how much of a forged digest was right. The shape check runs
 * first because a value that is not a SHA-256 digest is not a secret: it names itself.
 */
export function digestsMatch(left: string, right: string): boolean {
  if (!SHA256_HEX_PATTERN.test(left) || !SHA256_HEX_PATTERN.test(right)) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}
