import { canonicalHash, isRecord, toWireValue, wireDeclarationOf } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';

/**
 * The host's own draft and receipt records.
 *
 * Axiom owns the record, not its storage: nothing in the library writes a database, a file or a
 * browser store. This module is the page's adapter over `localStorage`, and every value read
 * back crosses the runtime's wire reader again — a draft is untrusted input at the boundary, so
 * a malformed member is refused with the path it failed at rather than seeded into a session.
 */

/** The one key this example uses; a real host keys the draft by form and principal. */
export const DRAFT_KEY = 'axiom.example.mantine.draft';

/** The bytes a draft stores. `values` are the record's own wire values, not the submission. */
interface StoredDraft {
  readonly schemaId: string;
  readonly schemaVersion: number;
  readonly savedAt: string;
  readonly values: Readonly<Record<string, WireValue>>;
}

/** What a read of the device store found. */
export type DraftRead =
  | { readonly kind: 'none' }
  | { readonly kind: 'invalid'; readonly detail: string }
  | {
      readonly kind: 'ready';
      readonly savedAt: string;
      readonly values: Readonly<Record<string, WireValue>>;
    };

/** The receipt this page issues for one accepted submission. */
export interface Receipt {
  /** A stable identifier derived from the submission's canonical digest. */
  readonly id: string;
  /** RFC 8785 canonical hash of the submission projection. */
  readonly digest: string;
  /** When this page accepted the submission. */
  readonly issuedAt: string;
  /** How many top-level fields the projection carried. */
  readonly fieldCount: number;
}

/** The store the page holds the draft in, or a refusal when the environment offers none. */
function storage(): Storage | undefined {
  try {
    if (typeof globalThis.localStorage === 'undefined') return undefined;
    return globalThis.localStorage;
  } catch {
    // A browser with site data disabled throws on the property read itself.
    return undefined;
  }
}

/** Saves one record, answering the time it was stored or the reason it could not be. */
export function saveDraft(
  compiled: CompiledSchema,
  values: Readonly<Record<string, WireValue>>,
): { readonly savedAt: string } | { readonly failure: string } {
  const store = storage();
  if (store === undefined) return { failure: 'this browser offers no local storage' };
  const draft: StoredDraft = {
    schemaId: compiled.schemaId,
    schemaVersion: compiled.schemaVersion,
    savedAt: new Date().toISOString(),
    values,
  };
  try {
    store.setItem(DRAFT_KEY, JSON.stringify(draft));
    return { savedAt: draft.savedAt };
  } catch (error) {
    return { failure: error instanceof Error ? error.message : String(error) };
  }
}

/** Removes the stored draft, if the environment has one. */
export function clearDraft(): void {
  try {
    storage()?.removeItem(DRAFT_KEY);
  } catch {
    // A store that refuses a removal is the same store that refused the save; the caller has
    // already told the reader the draft could not be kept.
  }
}

/**
 * Reads the stored draft through the artifact's own wire reader.
 *
 * `toWireValue` is the runtime's boundary constructor for one declaration, so a draft cannot
 * smuggle a float, an undeclared member or a malformed timeslot into the session. Only the
 * artifact's top-level fields have their own keys; a record member lives inside its container.
 */
export function readDraft(compiled: CompiledSchema): DraftRead {
  const store = storage();
  if (store === undefined) return { kind: 'none' };
  let text: string | null;
  try {
    text = store.getItem(DRAFT_KEY);
  } catch {
    return { kind: 'none' };
  }
  if (text === null) return { kind: 'none' };
  const parse = (): DraftRead => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      return { kind: 'invalid', detail: `a draft that is not JSON: ${String(error)}` };
    }
    if (!isRecord(parsed)) return { kind: 'invalid', detail: 'a draft that is not an object' };
    if (parsed['schemaId'] !== compiled.schemaId) {
      return { kind: 'invalid', detail: 'a draft written for another artifact' };
    }
    if (parsed['schemaVersion'] !== compiled.schemaVersion) {
      return { kind: 'invalid', detail: 'a draft written for another artifact version' };
    }
    const savedAt = parsed['savedAt'];
    if (typeof savedAt !== 'string')
      return { kind: 'invalid', detail: 'a draft with no save time' };
    const values = parsed['values'];
    if (!isRecord(values)) return { kind: 'invalid', detail: 'a draft with no record' };
    const checked: Record<string, WireValue> = {};
    try {
      for (const field of compiled.fields) {
        const raw = values[field.fieldId];
        if (raw === undefined) continue;
        checked[field.fieldId] = toWireValue(
          raw,
          `$.draft.${field.fieldId}`,
          wireDeclarationOf(field),
        );
      }
    } catch (error) {
      return { kind: 'invalid', detail: error instanceof Error ? error.message : String(error) };
    }
    return { kind: 'ready', savedAt, values: checked };
  };
  return parse();
}

/** The receipt for one accepted submission, derived from the bytes the host would send. */
export function receiptOf(values: Readonly<Record<string, unknown>>): Receipt {
  const digest = canonicalHash(values);
  return {
    id: `rcpt_${digest.slice(0, 16)}`,
    digest,
    issuedAt: new Date().toISOString(),
    fieldCount: Object.keys(values).length,
  };
}
