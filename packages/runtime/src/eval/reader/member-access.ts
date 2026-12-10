import type { CompiledField, FieldAccess, FieldRef, WireValue } from '../../model/types.js';
import { wireMembers } from '../../model/values.js';
import { naturalKeyMember } from './declarations.js';

/** The reader state a membership question needs: whether one reference is readable. */
export interface MemberReading {
  isReadable(ref: FieldRef): boolean;
  recordDenied(fieldId: string, rowKey?: string | number): void;
}

/** The reader state the redaction question adds: the fields the host withheld outright. */
export interface MemberAccess extends MemberReading {
  readonly redactedFields: ReadonlySet<string>;
}

/**
 * The first declared member of a value this device may not read, or `undefined` when every
 * member is readable. The member is named rather than only counted so the caller can say
 * which field its own read was refused.
 */
export function denyUnreadableMember(
  access: MemberReading,
  field: CompiledField,
): string | undefined {
  for (const member of field.fields ?? []) {
    const ref: FieldRef = { fieldId: member.fieldId };
    if (!access.isReadable(ref)) {
      access.recordDenied(member.fieldId);
      return member.fieldId;
    }
    const nested = denyUnreadableMember(access, member);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

/**
 * Whether every declared member of a container is readable without a per-row question.
 *
 * Alias-free access — `read_write` or `read_only` — is the same answer for every row a member
 * belongs to, so a container read that finds this true need not walk its rows: no member can be
 * withheld for one row only. A `write_only` member is not in this set even when the session
 * wrote it for every row, because the unlock is keyed by the row and only the slow path can
 * decide which rows it reaches.
 */
export function membersAreFullyReadable(
  access: { accessFor(ref: FieldRef): FieldAccess },
  field: CompiledField,
): boolean {
  for (const member of field.fields ?? []) {
    const state = access.accessFor({ fieldId: member.fieldId });
    if (state !== 'read_write' && state !== 'read_only') return false;
    if (!membersAreFullyReadable(access, member)) return false;
  }
  return true;
}

/** Every explicitly redacted field and every descendant whose read that redaction also refuses. */
export function redactedFieldIds(
  fields: readonly CompiledField[],
  declared: Iterable<string>,
): ReadonlySet<string> {
  const redacted = new Set(declared);
  const visit = (members: readonly CompiledField[], inherited: boolean): void => {
    for (const field of members) {
      const withheld = inherited || redacted.has(field.fieldId);
      if (withheld) redacted.add(field.fieldId);
      visit(field.fields ?? [], withheld);
    }
  };
  visit(fields, false);
  return redacted;
}

/** Whether any declared member of the value is redacted for this device. */
export function hasRedactedMember(access: MemberAccess, field: CompiledField): boolean {
  for (const member of field.fields ?? []) {
    if (access.redactedFields.has(member.fieldId)) return true;
    if (hasRedactedMember(access, member)) return true;
  }
  return false;
}

/** One record array's members, asked with the row each member belongs to. */
export interface RowMemberRead {
  readonly field: CompiledField;
  readonly rows: readonly WireValue[];
  /** The canonical key of one row in array order, or `undefined` when the row cannot be named. */
  readonly rowKeyOf: (row: WireValue, index: number) => string | number | undefined;
  readonly isReadable: (ref: FieldRef) => boolean;
  /**
   * Whether the container row itself may be read. A row-exact restriction on the array withholds
   * that row's cells, and its key still names it: the key member answers for itself
   * (`[ACCESS-1.3.1]`).
   */
  readonly isRowReadable: (rowKey: string | number) => boolean;
  /**
   * Whether one reference is redacted, which the row states as `DEFERRED` rather than `UNKNOWN`:
   * the value exists and is the server's (`[ACCESS-3.1.2]`).
   */
  readonly isRedacted: (ref: FieldRef) => boolean;
  readonly recordDenied: (fieldId: string, rowKey?: string | number) => void;
}

/**
 * What a row walk did to the natural key member its rows hold.
 *
 * `withheld` is a key this device may not read and `redacted` one the host holds; both are removed
 * from the delivered row, and the row is still named by the key the record holds.
 */
type NaturalKeyRemoval = 'none' | 'withheld' | 'redacted';

/** One array read with the members a row's access withholds removed. */
export interface RowMembersRead {
  readonly rows: readonly WireValue[];
  /** The key of each row, in array order, as the record's own identity states it. */
  readonly keys: readonly (string | number)[];
  /**
   * What the walk did to each row's natural key member, strongest refusal first.
   *
   * A removed key leaves the row named by the key the record holds, so a row-exact read states
   * the keys it derived (`ACCESS-1.3.4`). A whole-container read has no identity to report
   * against and is refused when the key is one this device may not read (`ACCESS-1.3.5`).
   */
  readonly naturalKeyRemoval: NaturalKeyRemoval;
  /** The references the read refused, in declaration order, so replay keeps their rows. */
  readonly denied: readonly FieldRef[];
  /**
   * The members redacted from each row, in array order: the value exists on another tier, so the
   * binder answers `DEFERRED` for it rather than the `UNKNOWN` a strip would otherwise state.
   */
  readonly deferred: readonly (readonly string[])[];
  /**
   * The members withheld from each row, in array order and named by their dotted path inside
   * the row. It is what lets a binder answer `UNKNOWN` for a member the row no longer carries:
   * without it the value tree would say the member is absent, and an absence-sensitive question
   * would confirm a fact access left undecided.
   */
  readonly withheld: readonly (readonly string[])[];
}

/**
 * One record array with every member this device may not read removed, per row.
 *
 * A container read carries every row and every member it holds, but access is answered per
 * reference: a member may be `write_only` for every row, or for one row, or readable in a
 * row this session wrote. Denying the whole container for one restricted member threw away
 * the rows and members the device *may* read — an item rule over an array with one `masked`
 * member could not evaluate at all, and a format check on a value the user had just typed into
 * a `write_only` row never ran (`ACCESS-1.3.1`). The value a rule may not read is still never
 * delivered: it is removed from the row before the element reaches an expression.
 *
 * `undefined` means the read cannot be decided per row — a row the engine cannot name, or a
 * nested array whose own members are withheld — so the caller keeps the whole-read refusal
 * rather than matching a member to the nearest row.
 */
export function withoutUnreadableMembers(read: RowMemberRead): RowMembersRead | undefined {
  const keyMember = naturalKeyMember(read.field);
  const denied: FieldRef[] = [];
  const withheld: (readonly string[])[] = [];
  const deferred: (readonly string[])[] = [];
  const keys: (string | number)[] = [];
  const rows: WireValue[] = [];
  let moved = false;
  let naturalKeyRemoval: NaturalKeyRemoval = 'none';
  for (const [index, item] of read.rows.entries()) {
    const record = wireMembers(item);
    if (record === undefined) return undefined;
    const rowKey = read.rowKeyOf(item, index);
    if (rowKey === undefined) return undefined;
    // The key names the row in every result and patch about it. A key this device may not read
    // or the host redacted is removed with the other withheld members; its own answer decides
    // whether it may be stated, and the row stays addressable from the identity this walk holds.
    if (keyMember !== undefined) {
      const keyRef: FieldRef = { fieldId: keyMember, rowKey };
      if (!read.isReadable(keyRef)) naturalKeyRemoval = 'withheld';
      else if (read.isRedacted(keyRef) && naturalKeyRemoval === 'none') {
        naturalKeyRemoval = 'redacted';
      }
    }
    const rowDenied: FieldRef[] = [];
    const rowWithheld: string[] = [];
    const rowDeferred: string[] = [];
    const stripped = withholdMembers(
      read,
      record,
      rowKey,
      rowDenied,
      rowWithheld,
      rowDeferred,
      '',
      read.isRowReadable(rowKey),
    );
    if (stripped === undefined) return undefined;
    keys.push(rowKey);
    withheld.push(rowWithheld);
    deferred.push(rowDeferred);
    denied.push(...rowDenied);
    if (stripped.moved) moved = true;
    rows.push(stripped.value);
  }
  return {
    rows: moved ? rows : read.rows,
    keys,
    naturalKeyRemoval,
    denied,
    withheld,
    deferred,
  };
}

/**
 * One row's declared members with the unreadable and redacted ones removed.
 *
 * A member this device may not read is `UNKNOWN` to an expression, and a member the server holds is
 * `DEFERRED`: the first is a refusal, the second a handoff, so the two are listed apart. A row whose
 * own container answer withholds is treated as every member withheld, because the client may not
 * receive that row's cells even where a member's own answer would deliver them.
 */
function withholdMembers(
  read: RowMemberRead,
  record: Readonly<Record<string, WireValue>>,
  rowKey: string | number,
  denied: FieldRef[],
  withheld: string[],
  deferred: string[],
  prefix: string,
  rowReadable: boolean,
): { readonly value: WireValue; readonly moved: boolean } | undefined {
  const declared = read.field.fields ?? [];
  // The key member names the row in every result, patch and derived entry, and its own access
  // answer is the one that decides whether it may be stated. A row whose container answer
  // withholds loses its cells but not its identity, or the row could not be addressed at all.
  const keyMember = prefix === '' ? naturalKeyMember(read.field) : undefined;
  let next: Record<string, WireValue> | undefined;
  for (const member of declared) {
    // A member is readable only for the row it belongs to: the reference carries the row key,
    // which is what lets a session write unlock its own row and a per-row restriction withhold
    // exactly that row's value.
    const ref: FieldRef = { fieldId: member.fieldId, rowKey };
    const path = prefix === '' ? member.fieldId : `${prefix}.${member.fieldId}`;
    const containerWithholds = !rowReadable && member.fieldId !== keyMember;
    if (containerWithholds || !read.isReadable(ref)) {
      read.recordDenied(member.fieldId, rowKey);
      denied.push({ fieldId: member.fieldId, rowKey });
      // Access can refuse a read of an absent member, but no held value was withheld. Keep
      // the refusal observable without letting the binder mistake genuine absence for it.
      if (!Object.hasOwn(record, member.fieldId)) continue;
      withheld.push(path);
      next ??= { ...record };
      delete next[member.fieldId];
      continue;
    }
    if (read.isRedacted(ref)) {
      // The value exists and belongs to another tier, so the cell is not delivered and the
      // binder answers `DEFERRED` for it (`[ACCESS-3.1.2]`, `[ACCESS-1.3.4]`).
      deferred.push(path);
      if (!Object.hasOwn(record, member.fieldId)) continue;
      next ??= { ...record };
      delete next[member.fieldId];
      continue;
    }
    if (member.fields === undefined || member.fields.length === 0) continue;
    if (member.primitive === 'array') {
      // A nested array carries rows of its own, which this question cannot name: a member access
      // withholds refuses the read. A redacted nested cell instead defers this outer row's whole
      // nested payload, leaving the other outer rows to answer for themselves.
      if (denyUnreadableMember(read, member) !== undefined) return undefined;
      if (hasRedactedDescendant(read, member, rowKey)) {
        deferred.push(path);
        if (Object.hasOwn(record, member.fieldId)) {
          next ??= { ...record };
          delete next[member.fieldId];
        }
      }
      continue;
    }
    const nested = record[member.fieldId];
    if (nested === undefined) continue;
    const nestedMembers = wireMembers(nested);
    if (nestedMembers === undefined) continue;
    const inner = withholdMembers(
      { ...read, field: member },
      nestedMembers,
      rowKey,
      denied,
      withheld,
      deferred,
      prefix === '' ? member.fieldId : `${prefix}.${member.fieldId}`,
      rowReadable,
    );
    if (inner === undefined) return undefined;
    if (inner.moved) {
      next ??= { ...record };
      next[member.fieldId] = inner.value;
    }
  }
  return { value: next ?? record, moved: next !== undefined };
}

/**
 * Whether one container declaration or any member it carries is redacted.
 *
 * A nested array's rows cannot be addressed by the enclosing row walk, so a redaction anywhere
 * beneath it defers that nested payload for the outer row rather than delivering a held cell.
 */
function hasRedactedDescendant(
  read: RowMemberRead,
  field: CompiledField,
  rowKey: string | number,
): boolean {
  for (const member of field.fields ?? []) {
    if (
      read.isRedacted({ fieldId: member.fieldId, rowKey }) ||
      hasRedactedDescendant(read, member, rowKey)
    ) {
      return true;
    }
  }
  return false;
}
