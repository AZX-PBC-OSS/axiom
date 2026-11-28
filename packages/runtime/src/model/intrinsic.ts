import { INTRINSIC_MEMBERS } from './members.generated.js';
import type { IntrinsicPrimitive } from './members.generated.js';
import type { CompiledField } from './types.js';

/**
 * The members of the primitives whose value is a closed record, `spec/semantics/model-v1.md`
 * section 2.
 *
 * `money`, `media_ref`, `signature_ref` and `timeslot` are scalar primitives, not declared
 * records: their members are part of the language, so `f_fee.currency` is a member read on a
 * value rather than a path into the record. The registry is generated from the published metaschema
 * (`tools/sync-metaschema.ts`), so the static checker and the wire reader agree about which
 * members exist and what domain each has, and a primitive added to the source reaches both
 * without a hand-written third copy.
 */

/** Whether a primitive's values have intrinsic members. */
export function isIntrinsicPrimitive(primitive: string): primitive is IntrinsicPrimitive {
  return Object.hasOwn(INTRINSIC_MEMBERS, primitive);
}

/** The declared members of an intrinsic value, or `undefined` for any other primitive. */
export function intrinsicMembers(primitive: string): readonly CompiledField[] | undefined {
  return isIntrinsicPrimitive(primitive) ? INTRINSIC_MEMBERS[primitive] : undefined;
}
