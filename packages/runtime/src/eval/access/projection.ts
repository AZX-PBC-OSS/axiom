import { AxiomError } from '../../model/errors.js';
import type { AccessEntry } from '../../model/access.js';
import type { CompiledField, FieldAccess, FieldRef } from '../../model/types.js';
import { rowKeyToken, toAccessEntry, toFieldRef } from '../../model/wire.js';
import { permitsUserWrite } from './write.js';

/**
 * Access resolution over the host-supplied projection, `spec/semantics/access-v1.md`
 * section 2.
 *
 * The host resolves its overlay into per-field entries and hands the result over; this
 * module answers the only two questions the engine asks of it — may this reference be
 * read, and may it be exported — and does so fail-closed. It validates the entries at
 * the boundary, because a malformed projection would otherwise reach the report and the
 * hash the report carries.
 */

/** One validated per-row entry, kept so a container read can weigh every row it carries. */
interface RowAccess {
  /** `fieldId@rowKey`, the key the entry is matched under and the session write is named by. */
  readonly key: string;
  readonly access: FieldAccess;
}

/** The validated projection: exact `fieldId@rowKey` entries beside field-wide ones. */
export interface AccessProjection {
  /** Keyed by `fieldId` or `fieldId@rowKey`. */
  readonly entries: ReadonlyMap<string, FieldAccess>;
  /** Per-row entries grouped by the field they restrict. */
  readonly rowEntries: ReadonlyMap<string, readonly RowAccess[]>;
  /**
   * The state every row of an array inherits when no exact rule names it, from a `template`
   * rule or the levels below it. Absent on a flat projection, where a row no entry names
   * takes the field's own answer.
   */
  readonly rowDefaults?: ReadonlyMap<string, FieldAccess>;
  /**
   * The fields an `exact` rule answers field-wide. A row's fallback must use the field's own
   * answer only when that answer came from the exact level: a default or section rule must
   * not outrank a template rule that states the row.
   */
  readonly exactFields?: ReadonlySet<string>;
  /**
   * The references the host stated an access answer for, keyed as `entries` is.
   *
   * The fail-closed default is `read_only` (`[ACCESS-2.1.2]`), which is the right answer to "may
   * this device write" and says nothing about who supplies the value. Recording which
   * references a rule or an entry actually answered is what lets a caller tell the two apart.
   * A flat projection leaves this `undefined`: every entry it holds is a statement.
   */
  readonly stated?: ReadonlySet<string>;
}

/**
 * The access answer one evaluated snapshot projects with: the projection
 * the report renders, and the session writes it is resolved against. Passing both keeps a
 * projection from resolving a second, possibly different, answer.
 */
export interface SnapshotAccess {
  readonly access: AccessProjection;
  readonly sessionWrites: ReadonlySet<string>;
}

/**
 * The key a reference is matched under: a scalar is its `fieldId`, a row adds its key.
 *
 * The key carries the row key's wire type (`rowKeyToken`), which makes the
 * integer `7` and the text `"7"` two different keys. `String(rowKey)` would collapse them, so
 * a session write to one row could unlock a `write_only` entry for the other.
 */
export function fieldKey(ref: FieldRef): string {
  return ref.rowKey === undefined ? ref.fieldId : `${ref.fieldId}@${rowKeyToken(ref.rowKey)}`;
}

/**
 * The redacted references still withheld, given the references this session wrote.
 *
 * Redaction describes the record the host delivered; a reference this session wrote holds the
 * device's own value instead, so it is no longer the server's to withhold. Redactions read
 * `redactionKey` and writes apply the same outside-array normalization, so the comparison is
 * exact: a write to a member of a redacted container does not unlock it, one array row's key
 * never unlocks another, and a row reference on a declared array resolves to the whole payload,
 * which a row write therefore never unlocks. A write that replaces a named container removes
 * exactly that entry, and the value the device now holds is its own.
 *
 * Called where an input is resolved (the evaluation boundary and the submission projection's
 * policy set), so the derived value, the expression reader, the presentational pass and the
 * report's access projection read one answer about which entries are still redacted.
 */
export function stillRedacted(
  fields: readonly CompiledField[],
  redacted: readonly FieldRef[],
  written: readonly FieldRef[] | undefined,
): readonly FieldRef[] {
  if (redacted.length === 0) return redacted;
  if (written === undefined || written.length === 0) return redacted;
  // Validate before dropping anything: an unlock must never make a malformed redacted reference
  // disappear before the boundary that refuses it. The paths match the access window's own reader.
  const checkedRedacted = redacted.map((ref, index) =>
    toFieldRef(ref, `$.redacted[${String(index)}]`),
  );
  const writtenKeys = new Set(
    written.map((ref, index) =>
      sessionWriteKey(fields, toFieldRef(ref, `$.sessionWrites[${String(index)}]`)),
    ),
  );
  const kept = checkedRedacted.filter((ref) => !writtenKeys.has(redactionKey(fields, ref)));
  return kept.length === checkedRedacted.length ? redacted : kept;
}

/**
 * Every declared array field id, nested rows included, cached per artifact.
 *
 * The overlay resolves a row-scoped redaction of one of these as the whole declaration, because a
 * list the server holds part of is not one the device may receive.
 */
const ARRAY_FIELD_IDS: WeakMap<readonly CompiledField[], ReadonlySet<string>> = new WeakMap();

export function arrayFieldIds(fields: readonly CompiledField[]): ReadonlySet<string> {
  const cached = ARRAY_FIELD_IDS.get(fields);
  if (cached !== undefined) return cached;
  const ids = new Set<string>();
  const visit = (members: readonly CompiledField[]): void => {
    for (const member of members) {
      if (member.primitive === 'array') ids.add(member.fieldId);
      visit(member.fields ?? []);
    }
  };
  visit(fields);
  ARRAY_FIELD_IDS.set(fields, ids);
  return ids;
}

/** Declared fields outside every array, whose row-qualified references name the field itself. */
const OUTSIDE_ARRAY_FIELD_IDS: WeakMap<
  readonly CompiledField[],
  ReadonlySet<string>
> = new WeakMap();

function outsideArrayFieldIds(fields: readonly CompiledField[]): ReadonlySet<string> {
  const cached = OUTSIDE_ARRAY_FIELD_IDS.get(fields);
  if (cached !== undefined) return cached;
  const ids = new Set<string>();
  const visit = (members: readonly CompiledField[], insideArray: boolean): void => {
    for (const member of members) {
      if (!insideArray && member.primitive !== 'array') ids.add(member.fieldId);
      visit(member.fields ?? [], insideArray || member.primitive === 'array');
    }
  };
  visit(fields, false);
  OUTSIDE_ARRAY_FIELD_IDS.set(fields, ids);
  return ids;
}

/**
 * The key one redaction entry is resolved under for comparison with session writes.
 *
 * A row reference on a declared array names the whole payload, and one on a declared field outside
 * every array names that field itself, matching access resolution. Every other reference keeps its
 * `fieldKey`; an undeclared reference therefore keeps its exact row qualifier. The access window
 * and `stillRedacted` read this one rule for redactions, while writes apply the same outside-array
 * rule without collapsing an array-row write into an array-wide unlock.
 */
export function redactionKey(fields: readonly CompiledField[], ref: FieldRef): string {
  if (ref.rowKey === undefined) return ref.fieldId;
  return arrayFieldIds(fields).has(ref.fieldId) || outsideArrayFieldIds(fields).has(ref.fieldId)
    ? ref.fieldId
    : fieldKey(ref);
}

/** A session write outside arrays names its field; an array-row write never unlocks the array. */
function sessionWriteKey(fields: readonly CompiledField[], ref: FieldRef): string {
  return ref.rowKey !== undefined && outsideArrayFieldIds(fields).has(ref.fieldId)
    ? ref.fieldId
    : fieldKey(ref);
}

/** Validates and indexes the access entries a caller supplied. */
export function projectAccess(entries: readonly AccessEntry[] | undefined): AccessProjection {
  const indexed = new Map<string, FieldAccess>();
  const rowEntries = new Map<string, RowAccess[]>();
  for (const [index, entry] of (entries ?? []).entries()) {
    const checked = toAccessEntry(entry, `$.access[${String(index)}]`);
    const key = fieldKey(checked);
    if (indexed.has(key)) {
      // Two entries for one reference make the effective access depend on lookup order
      // so the projection is refused rather than resolved by position.
      throw new AxiomError(
        'ENGINE_ERROR',
        `access is projected twice for ${key}`,
        `$.access[${String(index)}]`,
      );
    }
    indexed.set(key, checked.access);
    if (checked.rowKey !== undefined) {
      const rows = rowEntries.get(checked.fieldId);
      if (rows === undefined) rowEntries.set(checked.fieldId, [{ key, access: checked.access }]);
      else rows.push({ key, access: checked.access });
    }
  }
  return { entries: indexed, rowEntries };
}

/** Validates a caller-supplied reference list into the keys it names. */
export function fieldRefKeys(
  refs: readonly FieldRef[] | undefined,
  path: string,
): ReadonlySet<string> {
  return new Set(
    (refs ?? []).map((ref, index) => fieldKey(toFieldRef(ref, `${path}[${String(index)}]`))),
  );
}

/**
 * The field ids a reference list names, whatever row each entry also names. A container
 * read carries every row it holds, so a redaction scoped to one row withholds the
 * container, not only the row.
 */
export function fieldRefFields(
  refs: readonly FieldRef[] | undefined,
  path: string,
): ReadonlySet<string> {
  return new Set(
    (refs ?? []).map((ref, index) => toFieldRef(ref, `${path}[${String(index)}]`).fieldId),
  );
}

/**
 * Whether one resolved access permits reading the value it governs:
 * `write_only` is readable only for a value written in this session, and `masked` and `hidden`
 * never are. Delivery uses this answer; a rule read applies `allowMaskedRead` in the window.
 */
export function permitsReadOf(
  access: FieldAccess,
  key: string,
  sessionWrites: ReadonlySet<string>,
): boolean {
  switch (access) {
    case 'read_write':
    case 'read_only':
      return true;
    case 'write_only':
      return sessionWrites.has(key);
    case 'masked':
    case 'hidden':
      return false;
  }
}

/**
 * Whether every row of a container field is readable. A container read carries the whole
 * list, so one row whose entry withholds its value makes the container undeliverable: an
 * answer taken from the field-wide entry would hand the caller the row the per-row entry
 * restricts. A per-row entry that withholds only the write — `read_only`
 * — withholds no value, so the container keeps whatever its own entry states.
 */
function rowsPermitRead(
  projection: AccessProjection,
  fieldId: string,
  containerAccess: FieldAccess,
  sessionWrites: ReadonlySet<string>,
): boolean {
  // A template rule states every row's state, so a container that carries those rows is
  // withheld unless the inherited state delivers a value. When container and rows already
  // have the same state there is no narrower row answer to fold in: in particular, a
  // `write_only` array stays writable and a `masked` array stays visible.
  const inherited = projection.rowDefaults?.get(fieldId);
  if (
    inherited !== undefined &&
    inherited !== containerAccess &&
    inherited !== 'read_write' &&
    inherited !== 'read_only'
  ) {
    return false;
  }
  const rows = projection.rowEntries.get(fieldId);
  if (rows === undefined) return true;
  return rows.every(
    (row) => row.access === containerAccess || permitsReadOf(row.access, row.key, sessionWrites),
  );
}

/**
 * The effective access for one reference: the exact `fieldId@rowKey` entry, then the
 * entry that governs the whole field, then `read_only` — the fail-closed default of
 * (reads allowed, writes not) — for a reference the projection does not
 * mention. Two closures keep the answer safe rather than open.
 *
 * A container-level reference keys under its own `fieldId`, so its "exact" entry *is* the
 * field-wide one. That entry is answered as `hidden` when a per-row entry withholds one of
 * the rows the read would carry: no state delivers a container while withholding a row.
 *
 * A field the host answered *only* per row has no field-wide answer, and the projection
 * cannot derive one — a per-row entry says nothing about the rows it does not name — so the
 * field-level question is denied rather than guessed.
 */
export function resolveProjectedAccess(
  projection: AccessProjection,
  ref: FieldRef,
  sessionWrites: ReadonlySet<string>,
): FieldAccess {
  const exact = projection.entries.get(fieldKey(ref));
  if (ref.rowKey !== undefined && isContainer(projection, ref.fieldId)) {
    // A field-wide answer is the exact level's only when an exact rule stated it. Otherwise
    // the level below (a template rule) owns the row and the field's container/section/default
    // answer must not outrank it.
    const fieldWide =
      projection.exactFields === undefined || projection.exactFields.has(ref.fieldId)
        ? projection.entries.get(ref.fieldId)
        : undefined;
    return exact ?? fieldWide ?? projection.rowDefaults?.get(ref.fieldId) ?? 'read_only';
  }
  // A row key on a field that declares no rows is a reference to the field itself: a member
  // of an array has one value per row of its container, never a row of its own, so the
  // field's own answer governs it.
  const fieldAccess = exact ?? projection.entries.get(ref.fieldId);
  if (fieldAccess !== undefined) {
    return rowsPermitRead(projection, ref.fieldId, fieldAccess, sessionWrites)
      ? fieldAccess
      : 'hidden';
  }
  return projection.rowEntries.has(ref.fieldId) ? 'hidden' : 'read_only';
}

/** Whether the projection resolves rows for one field, so a row key addresses one of them. */
function isContainer(projection: AccessProjection, fieldId: string): boolean {
  return projection.rowDefaults?.has(fieldId) === true || projection.rowEntries.has(fieldId);
}

/** Whether the reference may be read. */
export function mayRead(
  projection: AccessProjection,
  ref: FieldRef,
  sessionWrites: ReadonlySet<string>,
): boolean {
  return permitsReadOf(
    resolveProjectedAccess(projection, ref, sessionWrites),
    fieldKey(ref),
    sessionWrites,
  );
}

/**
 * The access-layer answer for one field under a host projection: the resolved access state,
 * whether the value may be delivered to the device, and whether the access state permits a
 * user write.
 *
 * This is the access layer alone, not fillability. A computed field, a `signature_ref`, an
 * `enabled` rule or visibility can still prevent a user write when `writable` is `true`. To
 * decide whether a control may accept user input, read `FormFieldState.fillable` (from
 * `describeFormState` or `Engine.getField`) or `FieldProps.mayWrite` in `@azx-pbc/axiom-react`.
 *
 * `permitsUserWrite` allows a user write on `read_write` and `write_only` only; a `write_only`
 * value is deliverable only once this session wrote it, and `masked` and `hidden` are never
 * deliverable.
 */
export interface FieldAccessState {
  readonly access: FieldAccess;
  readonly readable: boolean;
  /**
   * Whether the resolved access state permits a user write (`read_write` or `write_only`).
   * This checks only the access layer; use `FormFieldState.fillable` or `FieldProps.mayWrite`
   * for the composite fillability answer (which also accounts for computed writers,
   * `signature_ref`, `enabled` rules and visibility).
   */
  readonly writable: boolean;
}

/**
 * Answers `FieldAccessState` for the references one binding asks about. The projection is
 * validated once when the resolver is built, so a binding that resolves a field on every
 * render neither re-validates the overlay nor drifts from the engine's own resolution.
 */
export interface AccessResolver {
  field(ref: FieldRef): FieldAccessState;
}

/** Builds the resolver a binding holds for the life of one access projection. */
export function createAccessResolver(
  access: readonly AccessEntry[] | undefined,
  sessionWrites: readonly FieldRef[] | undefined,
): AccessResolver {
  const projection = projectAccess(access);
  const session = fieldRefKeys(sessionWrites, '$.sessionWrites');
  return {
    field(ref) {
      const state = resolveProjectedAccess(projection, ref, session);
      return {
        access: state,
        readable: mayRead(projection, ref, session),
        writable: permitsUserWrite(state),
      };
    },
  };
}
