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

/** The store key for one schema's draft, stable across visits on the same device. */
export function draftIdOf(schemaId: string): string {
  return `${schemaId}_draft`;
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
 * The row keys a submission carries, derived from the submitted rows.
 *
 * Natural keys are read from the key member and value keys from the items themselves, which is
 * the same reading the addressing authority states for the list. Assigned keys are minted by
 * the session's id factory rather than by the values, so a submitted row carries none of its
 * own: the held manifest is reused only when it still names exactly one id per submitted row,
 * and the field is left out otherwise rather than pairing a stored id with the wrong row.
 */
export function draftRowKeysOf(
  artifact: CompiledSchema,
  values: Readonly<Record<string, unknown>>,
  held: Readonly<Record<string, readonly (string | number)[]>> | undefined,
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
        const collected = keysOfField(field, raw, held?.[field.fieldId]);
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
