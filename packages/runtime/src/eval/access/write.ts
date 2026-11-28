import { assertNever } from '../../model/errors.js';
import type { FieldAccess, FieldRef, Primitive } from '../../model/types.js';

/**
 * The write predicate of `spec/semantics/access-v1.md` section 1.2, and the structured
 * refusal every writer answers with.
 *
 * A write is judged by a closed set of facts, and never by the value being written: who
 * issued it (`[ACCESS-1.1.2]`), the resolved access of the reference, whether the control's
 * `enabled` rules currently pass, the field's primitive, whether the reference addresses a
 * row, and whether the write changes a held value. Keeping the decision here is what stops
 * a UI that renders one answer from guarding with another — the one predicate serves the
 * engine, the React bindings and a host's own ingestion.
 */

/** Who issued a write, `[ACCESS-1.1.2]`. */
export type WriteOrigin = 'user' | 'system' | 'hydrate' | 'sync';

/**
 * The four reasons a write is refused, `[ACCESS-1.2.4]`, as the tuple a caller names each by.
 *
 * - `ACCESS_DENIED` — the reference's access does not permit the write, a `user` write targets
 *   `signature_ref` regardless of overlay, or a `user` write names a value a writer owns
 *   (`[ACCESS-1.2.4]`, `RULES-2.1.7`).
 * - `DISABLED` — access permits a write, but an `enabled` rule currently shuts the
 *   control off.
 * - `ROW_UNADDRESSABLE` — the value exists once per row and the reference names no row.
 * - `INVALID_VALUE` — the value is outside its declaration, or data ingestion would change a
 *   value it may only confirm (`[ACCESS-1.2.3]`).
 */
export const WRITE_REFUSAL_CODES = [
  'ACCESS_DENIED',
  'DISABLED',
  'ROW_UNADDRESSABLE',
  'INVALID_VALUE',
] as const;

/** The four reasons a write is refused, derived from the tuple above. */
export type WriteRefusalCode = (typeof WRITE_REFUSAL_CODES)[number];

/**
 * The repair a refused write names, keyed by the closed code union.
 *
 * A refusal says why this device will not keep the value; without an action beside it a host
 * can only show the code. The sentence never states the value, its length or a property
 * derived from it (`[ACCESS-1.3.4]`), so it is as safe to log as the refusal itself.
 */
export const WRITE_REFUSAL_REPAIRS: Readonly<Record<WriteRefusalCode, string>> = {
  ACCESS_DENIED:
    'Write a field the access overlay permits; a user write cannot target a `signature_ref` or a value a writer owns.',
  DISABLED: 'Enable the control first; one of its `enabled` rules currently fails.',
  ROW_UNADDRESSABLE: 'Name the row with `rowKey`; the value exists once per row.',
  INVALID_VALUE:
    "Write a value the field's `primitive` admits; a `hydrate` or `sync` write may only confirm the value already held.",
};

/** The repair row for one write refusal, total over the closed union. */
export function writeRefusalRepair(code: WriteRefusalCode): string {
  return WRITE_REFUSAL_REPAIRS[code];
}

/**
 * A refused write: the code, the origin and the reference it named.
 *
 * A refusal never spells the value, its length or a property derived from it
 * (`[ACCESS-1.3.4]`), so it is safe to put in a log or a diagnostic. It exists so this
 * device's control and the refusal agree; it is not authorisation, because a client that
 * ignores it can still submit (`[ACCESS-7.1.1]`, `[ACCESS-7.1.3]`).
 */
export interface WriteRefusal {
  readonly outcome: 'refused';
  readonly code: WriteRefusalCode;
  readonly origin: WriteOrigin;
  readonly fieldId: string;
  readonly rowKey?: FieldRef['rowKey'];
}

/**
 * Everything the predicate judges a write against. The caller resolves these once — the
 * access state and the `enabled` answer are the same ones the control was rendered with.
 */
export interface WriteRequest {
  readonly ref: FieldRef;
  readonly origin: WriteOrigin;
  readonly access: FieldAccess;
  /** Whether every declared `enabled` rule for the field currently passes. */
  readonly enabled: boolean;
  readonly primitive: Primitive;
  /**
   * Whether the field's value exists once per row, so only a row-keyed reference can
   * address it.
   */
  readonly item: boolean;
  /** Whether the write would change the value the session already holds. */
  readonly changed: boolean;
}

/**
 * Whether a write is permitted: `undefined` when it is, the refusal when it is not.
 *
 * `system` writes are allowed on any addressable reference. `hydrate` and `sync` writes are
 * ingestion rather than user intent, so the user guards do not reject them — but they may
 * only confirm a value the session already holds (`[ACCESS-1.2.3]`). A `user` write is
 * denied on a `signature_ref` regardless of overlay and on any access that withholds the
 * write, and disabled when an `enabled` rule fails. The host still validates and authorises
 * every write itself (`[ACCESS-7.1.3]`).
 *
 * A value a writer owns is refused by the session before this predicate is asked
 * (`eval/engine/ops.ts`), because ownership is the session's fact rather than an access
 * answer: the refusal names the same `ACCESS_DENIED`, so a host reads one code for "this
 * session will not keep what you typed" (`[ACCESS-1.2.4]`, `RULES-2.1.7`).
 */
export function checkWrite(request: WriteRequest): WriteRefusal | undefined {
  // An unaddressed item has no value to judge: the refusal is about the reference, so it
  // precedes every origin rule.
  if (request.item && request.ref.rowKey === undefined) {
    return refused(request, 'ROW_UNADDRESSABLE');
  }
  switch (request.origin) {
    case 'system':
      return undefined;
    case 'hydrate':
    case 'sync':
      return request.changed ? refused(request, 'INVALID_VALUE') : undefined;
    case 'user':
      // Only the host's system-origin capture ceremony may write a signature, so no
      // overlay can grant it to a user.
      if (request.primitive === 'signature_ref') return refused(request, 'ACCESS_DENIED');
      if (!permitsUserWrite(request.access)) return refused(request, 'ACCESS_DENIED');
      if (!request.enabled) return refused(request, 'DISABLED');
      return undefined;
    default:
      return assertNever(request.origin);
  }
}

/** Whether an access state lets a user write at all, `[ACCESS-1.2.1]`. */
export function permitsUserWrite(access: FieldAccess): boolean {
  return access === 'read_write' || access === 'write_only';
}

/** Builds the refusal for one request, keeping the row key only when the reference has one. */
function refused(request: WriteRequest, code: WriteRefusalCode): WriteRefusal {
  return {
    outcome: 'refused',
    code,
    origin: request.origin,
    fieldId: request.ref.fieldId,
    ...(request.ref.rowKey === undefined ? {} : { rowKey: request.ref.rowKey }),
  };
}

/**
 * A write the session refused. The error carries the structured refusal, so a handler that
 * catches it can branch on the code instead of parsing a message.
 *
 * The setter keeps its `(value) => void` shape, so it is still passed directly to a
 * control's change handler; a refusal surfaces as this error rather than a silent no-op
 * that would leave the control reporting a change the session never applied.
 */
export class WriteRefusedError extends Error {
  readonly refusal: WriteRefusal;
  readonly code: WriteRefusalCode;
  readonly fieldId: string;

  /**
   * `options.cause` carries the boundary parse that refused a value, when there was one.
   *
   * The refusal's own shape never spells the value, so the diagnostic — a path and the
   * declaration that rejected it — stays attached rather than being discarded on the way to a
   * caller that branches on the code.
   */
  constructor(refusal: WriteRefusal, options?: ErrorOptions) {
    super(
      `a ${refusal.origin} write to ${JSON.stringify(refusal.fieldId)} was refused with ${refusal.code}; ${writeRefusalRepair(refusal.code)}`,
      options,
    );
    this.name = 'WriteRefusedError';
    this.refusal = refusal;
    this.code = refusal.code;
    this.fieldId = refusal.fieldId;
  }
}
