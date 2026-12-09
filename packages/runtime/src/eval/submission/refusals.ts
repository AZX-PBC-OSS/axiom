import type { CompiledField, FieldAccess, FieldRef } from '../../model/types.js';
import type { DiagnosticCode } from '../../model/types.js';
import type { BoundaryRefusal } from '../../model/wire.js';
import type { AccessWindow } from '../access/window.js';
import type { SignatureVerification } from '../verify-signature.js';
import type { WriteRefusal, WriteRefusalCode } from '../access/write.js';

/**
 * The refusals the submission door states for the three checks the wire boundary cannot make.
 *
 * Everything here is data: no check throws, and no check reports "not verified" as `ok`. The
 * envelope is the door's existing `{ code, path, detail }` shape — a host keeps one branch for a
 * bad body and a bad authority — and `cause` carries the structured facts the free-text `detail`
 * can only quote, so a log line and the host's own branch read the same answer.
 */

/**
 * A refusal's code.
 *
 * The wire boundary's code is a diagnostic; a refused write's code is the one `checkWrite`
 * states (`ACCESS_DENIED`, `DISABLED`, `ROW_UNADDRESSABLE`, `INVALID_VALUE`). Both vocabularies
 * are already public, and the door adds one code of its own: a `write_only` value the session
 * did not record is not a write the predicate refuses (access permits it) and not a body shape
 * the wire refuses, so `WRITE_UNRECORDED` names the missing host fact a host repairs by listing
 * the reference in `sessionWrites`.
 */
export type SubmissionRefusalCode = DiagnosticCode | WriteRefusalCode | 'WRITE_UNRECORDED';

/** Why a signature the body carries is not a signature this process can rely on. */
export type SignatureRefusal =
  /** No capture was stated and only a system-origin capture may write a `signature_ref`. */
  | { readonly kind: 'not-captured' }
  /** The host captured a signature for this binding, but not this blob. */
  | { readonly kind: 'capture-mismatch' }
  /** The blob names a schema version other than the record's. */
  | {
      readonly kind: 'schema-version';
      readonly declared: number;
      readonly record: number;
    }
  /** A hand-built artifact declares the field without the coverage it signs. */
  | { readonly kind: 'no-declared-covers' }
  /** `verifySignature` recomputed the binding and the covered values no longer match. */
  | { readonly kind: 'verification' };

/** The structured cause of one refusal, tagged by the check that produced it. */
export type SubmissionRefusalCause =
  | {
      readonly kind: 'write';
      /** The predicate's own refusal: code, origin, binding and row key. */
      readonly write: WriteRefusal;
      readonly access: FieldAccess;
      readonly enabled: boolean;
      readonly repair: string;
    }
  | {
      readonly kind: 'signature';
      readonly fieldId: string;
      readonly rowKey?: string | number;
      readonly refusal: SignatureRefusal;
      /** The verifier's own tagged outcome, when one was produced. */
      readonly verification?: SignatureVerification;
    }
  | {
      readonly kind: 'dataset';
      readonly tableId: string;
      /** The rule or declaration whose expression names the table. */
      readonly expression: string;
    }
  | {
      /**
       * A `write_only` value the body carries and the session did not record.
       *
       * Access permits a user write to `write_only`, so this is not the predicate's refusal: it
       * is the door answering that it cannot tell this session's write from a client's claim,
       * and would otherwise drop the value from the projection without saying so.
       */
      readonly kind: 'session-write';
      readonly ref: FieldRef;
      readonly access: 'write_only';
    };

/**
 * One refusal from the submission door.
 *
 * It is the wire boundary's envelope plus the check that refused, so a refusal of a *body* and a
 * refusal of the *authority that judged it* are one value a backend logs and branches on.
 */
export interface SubmissionRefusal extends Omit<BoundaryRefusal, 'code'> {
  readonly code: SubmissionRefusalCode;
  readonly cause?: SubmissionRefusalCause;
}

/** One write refusal as the door states it, naming the binding and the access it resolved. */
export function writeCause(input: {
  readonly write: WriteRefusal;
  readonly access: FieldAccess;
  readonly enabled: boolean;
  readonly repair: string;
}): SubmissionRefusalCause {
  return {
    kind: 'write',
    write: input.write,
    access: input.access,
    enabled: input.enabled,
    repair: input.repair,
  };
}

/** The reference one refusal names, as text a log can quote without quoting a value. */
export function bindingOf(ref: {
  readonly fieldId: string;
  readonly rowKey?: string | number | undefined;
}): string {
  return ref.rowKey === undefined ? ref.fieldId : `${ref.fieldId}@${String(ref.rowKey)}`;
}

/**
 * Collapses a row-scoped reference to `{ fieldId }` whenever stating `rowKey` would disclose a
 * withheld or unquotable row identity under `[ACCESS-1.3.4]`.
 *
 * A row whose own binding is redacted or unquotable (`masked`, `hidden`, `write_only`) never
 * states its key, and a natural-key row never states an unquotable natural-key member.
 */
export function statedRowRef(
  ref: FieldRef,
  arrayField: CompiledField | undefined,
  accessWindow: AccessWindow | undefined,
): FieldRef {
  if (ref.rowKey === undefined || accessWindow === undefined) return ref;
  if (arrayField === undefined) return { fieldId: ref.fieldId };
  if (!accessWindow.mayQuote({ fieldId: arrayField.fieldId, rowKey: ref.rowKey })) {
    return { fieldId: ref.fieldId };
  }
  if (arrayField.rowKey?.mode === 'natural') {
    const keyFieldId = arrayField.rowKey.fieldId;
    if (
      keyFieldId === undefined ||
      !accessWindow.mayQuote({ fieldId: keyFieldId }) ||
      !accessWindow.mayQuote({ fieldId: keyFieldId, rowKey: ref.rowKey })
    ) {
      return { fieldId: ref.fieldId };
    }
  }
  return ref;
}
