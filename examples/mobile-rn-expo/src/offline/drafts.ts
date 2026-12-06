import { isRecord, rowKeyValue } from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import type { StoredDraft } from '@azx-pbc/axiom-runtime/cache';

/**
 * The saved answers the cached form offers to resume.
 *
 * The values are already converted through the wire boundary, so the screen can hand them to
 * the provider directly; the row keys travel beside them because an assigned row's identity is
 * minted rather than recorded, so the keys are the only statement of which row is which after
 * a restart.
 */
export interface ResumedDraft {
  readonly values: Readonly<Record<string, WireValue>>;
  readonly rowKeys: Readonly<Record<string, readonly (string | number)[]>>;
  readonly updatedAt: string;
}

/**
 * The store key for one principal's draft of one schema.
 *
 * The store is the device's, and a device is shared: a draft filed under the schema alone is
 * handed to whoever opens that schema next, who can read the first person's answers and
 * overwrite them with a submit. Both parts are percent-encoded, so no principal's name can
 * spell another's key.
 */
export function draftIdOf(schemaId: string, principal: string): string {
  return `${encodeURIComponent(schemaId)}/${encodeURIComponent(principal)}/draft`;
}

/**
 * The row-id scope one opened session mints under.
 *
 * A resumed draft replays the ids the session that wrote it minted, so a factory restarted from
 * the same scope would hand a later append an id the record already holds and the session would
 * refuse the duplicate row. The stamp is the clock plus this process's count of opened sessions:
 * the clock separates two runs of the app, the count separates two attempts within one
 * millisecond. Nothing downstream reads the ids as prose; they are the record's own identity.
 */
let openedSessions = 0;

export function rowIdScope(schemaId: string): string {
  openedSessions += 1;
  return `row_${String(Date.now())}_${String(openedSessions)}_${schemaId}`;
}

/**
 * Whether a held draft may seed the form.
 *
 * A draft recorded under another schema version is never resumed: its rows may answer a
 * declaration this artifact no longer states. An empty draft offers no choice worth making,
 * so the screen starts fresh instead of asking.
 */
export function isUsableDraft(
  saved: StoredDraft,
  schemaId: string,
  schemaVersion: number,
): boolean {
  return (
    saved.schemaId === schemaId &&
    saved.schemaVersion === schemaVersion &&
    Object.keys(saved.values).length > 0
  );
}

/**
 * The identity manifest the open session holds, as a draft stores it.
 *
 * The session is the only authority on row identity: it mints an id when a row is added and
 * keeps it while the row survives a removal or a reorder, so a list of values cannot say which
 * row is which. `addressableRows` is the session's own answer for one list, and it states no
 * ids for a list whose identity the access answer withholds, which is a list this device may
 * not address either.
 */
export function sessionRowManifest(
  artifact: CompiledSchema,
  addressableRows: (fieldId: string) => readonly (string | number)[] | undefined,
): Readonly<Record<string, readonly (string | number)[]>> {
  const manifest: Record<string, readonly (string | number)[]> = {};
  for (const { field } of assignedArraysOf(artifact)) {
    const rows = addressableRows(field.fieldId);
    if (rows !== undefined && rows.length > 0) manifest[field.fieldId] = rows;
  }
  return manifest;
}

/**
 * The manifest a resumed draft replays into the provider, or `undefined` when it cannot.
 *
 * Replay is all or nothing. The session refuses a manifest that names a different number of rows
 * than the record holds, repeats an id, or states an id that is not the string a factory minted,
 * and an assigned list the manifest omits stays unaddressable, so its rows could be neither
 * edited nor removed. The stored ids are therefore replayed only where they still reconcile with
 * every assigned list the record holds; otherwise the session opens fresh identities, which
 * costs the record a new `reportHash` and costs the person nothing.
 */
export function resumableRowManifest(
  artifact: CompiledSchema,
  values: Readonly<Record<string, unknown>>,
  stored: Readonly<Record<string, readonly (string | number)[]>>,
): Readonly<Record<string, readonly string[]>> | undefined {
  const manifest: Record<string, readonly string[]> = {};
  for (const { field, path } of assignedArraysOf(artifact)) {
    const items = itemsAtPath(values, path);
    const count = items?.length ?? 0;
    const held = Object.hasOwn(stored, field.fieldId) ? stored[field.fieldId] : undefined;
    if (count === 0) {
      // An empty list is addressed by no ids, and ids for it would be refused as a mismatch.
      if (held !== undefined && held.length > 0) return undefined;
      continue;
    }
    if (held === undefined || held.length !== count) return undefined;
    if (!held.every((id): id is string => typeof id === 'string' && rowKeyValue(id) === id)) {
      return undefined;
    }
    if (new Set(held).size !== held.length) return undefined;
    manifest[field.fieldId] = held;
  }
  return Object.keys(manifest).length === 0 ? undefined : manifest;
}

/**
 * The row keys a submission carries, derived from the submitted rows.
 *
 * Natural keys are read from the key member and value keys from the items themselves, which is
 * the same reading the addressing authority states for the list. Assigned keys are the session's
 * ids, which no value carries: `manifest` is the live identity of the open session, so a row that
 * survives a removal keeps its id and a row added since keeps the one it was minted. The pairing
 * is positional against the submitted list, and a field whose ids no longer name exactly one per
 * submitted row is left out rather than attaching an id to the wrong row.
 */
export function draftRowKeysOf(
  artifact: CompiledSchema,
  values: Readonly<Record<string, unknown>>,
  manifest: Readonly<Record<string, readonly (string | number)[]>>,
): Readonly<Record<string, readonly (string | number)[]>> {
  const keys: Record<string, (string | number)[]> = {};
  // A nested `record` holds its members under its own key; a layout group holds no value, so
  // its members are read from the same record as the group itself.
  const visit = (
    fields: readonly CompiledField[],
    scope: Readonly<Record<string, unknown>>,
  ): void => {
    for (const field of fields) {
      const raw = scope[field.fieldId];
      if (field.primitive === 'array' && Array.isArray(raw)) {
        const held = Object.hasOwn(manifest, field.fieldId) ? manifest[field.fieldId] : undefined;
        const collected = keysOfField(field, raw, held);
        if (collected !== undefined) keys[field.fieldId] = collected;
        for (const item of raw) {
          if (isRecord(item)) visit(field.fields ?? [], item);
        }
        continue;
      }
      if (field.fields === undefined) continue;
      if (field.primitive === 'record' && isRecord(raw)) {
        visit(field.fields, raw);
      } else {
        visit(field.fields, scope);
      }
    }
  };
  visit(artifact.fields, values);
  return keys;
}

/** One assigned array outside any enclosing array, and its path through record containers. */
interface AssignedArray {
  readonly field: CompiledField;
  readonly path: readonly string[];
}

/**
 * The arrays whose rows the host identifies.
 *
 * A record container adds a path segment; a layout group holds no value and adds none. An array
 * declared inside another array addresses no rows of its own in this version, so the walk stops
 * at the outer array rather than inventing an identity for its members.
 */
function assignedArraysOf(artifact: CompiledSchema): readonly AssignedArray[] {
  const assigned: AssignedArray[] = [];
  const visit = (fields: readonly CompiledField[], recordPath: readonly string[]): void => {
    for (const field of fields) {
      if (field.primitive === 'array') {
        if (field.rowKey?.mode === 'assigned') {
          assigned.push({ field, path: [...recordPath, field.fieldId] });
        }
        continue;
      }
      if (field.fields === undefined) continue;
      visit(
        field.fields,
        field.primitive === 'record' ? [...recordPath, field.fieldId] : recordPath,
      );
    }
  };
  visit(artifact.fields, []);
  return assigned;
}

/** The array at one declaration path, or `undefined` when its record holds no list there. */
function itemsAtPath(
  values: Readonly<Record<string, unknown>>,
  path: readonly string[],
): readonly unknown[] | undefined {
  let held: unknown = values;
  for (const segment of path) {
    if (!isRecord(held)) return undefined;
    held = held[segment];
  }
  return Array.isArray(held) ? held : undefined;
}

function keysOfField(
  field: CompiledField,
  items: readonly unknown[],
  manifest: readonly (string | number)[] | undefined,
): (string | number)[] | undefined {
  if (items.length === 0) return undefined;
  const mode = field.rowKey?.mode ?? (field.items === undefined ? undefined : 'value');
  if (mode === undefined) return undefined;
  if (mode === 'assigned') {
    if (manifest === undefined || manifest.length !== items.length) return undefined;
    return [...manifest];
  }
  if (mode === 'natural') {
    const member = field.rowKey?.fieldId;
    if (member === undefined) return undefined;
    const collected: (string | number)[] = [];
    for (const item of items) {
      if (!isRecord(item)) return undefined;
      const key = rowKeyValue(item[member]);
      if (key === undefined) return undefined;
      collected.push(key);
    }
    return collected;
  }
  const collected: (string | number)[] = [];
  for (const item of items) {
    const key = rowKeyValue(item);
    if (key === undefined) return undefined;
    collected.push(key);
  }
  return collected;
}
