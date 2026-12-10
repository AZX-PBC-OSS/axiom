import type { CompiledField, FieldRef } from '../../model/types.js';
import { fieldKey, permitsReadOf, resolveProjectedAccess } from '../access/projection.js';
import type { AccessProjection } from '../access/projection.js';
import { permitsUserWrite } from '../access/write.js';

/** Why a held binding cannot be modified, cleared, or dropped by a user submission. */
export type ProtectedLockReason = 'redacted' | 'signature' | 'write_only_held' | 'access';

/**
 * Why a held binding is locked against this session, or `undefined` when it is the session's to
 * read and write.
 *
 * Access is resolved once and read for both answers. A `write_only` binding permits a user write
 * (`[ACCESS-1.2.1]`) but delivers nothing until this session writes it, so clearing or replacing
 * it would destroy the server's value for a claim the client cannot see. The delivery read is the
 * projection's own answer, never the window's `mayRead`: `allowMaskedRead` lifts a mask for a rule
 * read and must not widen what a submission may destroy.
 */
export function accessLockReason(
  ref: FieldRef,
  projection: AccessProjection,
  isRedacted: (ref: FieldRef) => boolean,
  sessionWrites: ReadonlySet<string>,
): Exclude<ProtectedLockReason, 'signature'> | undefined {
  if (isRedacted(ref)) return 'redacted';
  const access = resolveProjectedAccess(projection, ref, sessionWrites);
  if (!permitsUserWrite(access)) return 'access';
  return permitsReadOf(access, fieldKey(ref), sessionWrites) ? undefined : 'write_only_held';
}

/** Why a held member is protected from user modification or destruction, or `undefined`. */
export function protectedMemberReason(
  field: CompiledField,
  ref: FieldRef,
  projection: AccessProjection,
  isRedacted: (ref: FieldRef) => boolean,
  sessionWrites: ReadonlySet<string>,
): ProtectedLockReason | undefined {
  if (field.primitive === 'signature_ref') return 'signature';
  return accessLockReason(ref, projection, isRedacted, sessionWrites);
}
