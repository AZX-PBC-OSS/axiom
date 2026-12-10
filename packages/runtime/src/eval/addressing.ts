import type { CompiledField, WireValue } from '../model/types.js';
import type { CompiledSchema } from '../model/schema.js';
import { isRecord, isWireValueArray } from '../model/values.js';
import { rowKeyOfWire, rowKeyToken, rowKeyValue } from '../model/wire.js';
import { naturalKeyMember } from './reader/declarations.js';
import { noteRowKeyScan } from './state/measurement.js';

/**
 * Row addressing: the rows a declared array addresses, the key that names each one and the
 * element the record holds for it, `spec/semantics/identity-v1.md`.
 *
 * One authority for that fact, because every mechanic that names a row keeps it: the session
 * identity that moves rows, the derived form state that reports them, the reader that matches a
 * covered target and the submission projection that exports them. A natural key is the value of
 * the key member, a value key is the item itself and an assigned key is the host's manifest, so
 * all three are read here and nowhere else. An assigned id is never a number and never paired by
 * position unless the manifest states one id per row; an array declared inside another array
 * addresses nothing in v1 — the compiler refuses an item rule over it and the session refuses a
 * structural operation on it — and it must never fall back to its parent's rows, which is exactly
 * what reading the enclosing array's value would produce.
 *
 * Nothing here reads access. Identity is a fact of the record and the manifest, and a caller
 * that must not spell a key the access answer withholds decides that separately.
 */

/** How a declared array identifies its rows, `[IDENT-2.1.5]`. */
export type RowKeyMode = 'natural' | 'value' | 'assigned';

/** One declared array, where its items live in the record and how its rows are identified. */
export interface ArrayDeclaration {
  readonly field: CompiledField;
  readonly mode: RowKeyMode;
  /** A v1 row key addresses a row outside any enclosing array; nested rows have no composite key. */
  readonly topLevel: boolean;
  /** The record-container path to this array, including its own field id. */
  readonly path: readonly string[];
}

/** One addressed row: the key that names it and the element the record holds for it. */
export interface AddressableRow {
  readonly rowKey: string | number;
  /** The element the record holds, as the record holds it: canonicalising it is a read's question. */
  readonly item: unknown;
}

/**
 * What one array's identity answers.
 *
 * `duplicate` is its own outcome because it is the refusal a caller must be able to name: two
 * rows with one key identify neither, and the offending key is the repair. Every other reason
 * is `unsupported`, which states no row at all rather than a guessed one.
 */
export type ArrayAddressing =
  | {
      readonly outcome: 'addressed';
      readonly mode: RowKeyMode;
      /** The declaration that supplies the key: the natural key member, or a value array itself. */
      readonly identityFieldId: string | undefined;
      readonly rows: readonly AddressableRow[];
    }
  | { readonly outcome: 'duplicate'; readonly rowKey: string | number }
  | {
      readonly outcome: 'unsupported';
      readonly reason:
        | 'nested'
        | 'not-an-array'
        | 'not-a-list'
        | 'unreconciled'
        | 'unkeyed'
        // The effective value is a writer's undecided answer, so it states no row: a mode over
        // zero rows would contradict the row keys a report may still carry.
        | 'undetermined';
    };

/** The declarations of one artifact, in declaration order and by the field id each names. */
interface DeclarationIndex {
  readonly list: readonly ArrayDeclaration[];
  readonly byFieldId: ReadonlyMap<string, ArrayDeclaration>;
}

const DECLARATIONS: WeakMap<CompiledSchema, DeclarationIndex> = new WeakMap();

/**
 * Every array a document declares with an identity, nested declarations included.
 *
 * An array with neither a declared key nor an item domain has no identity to keep: the
 * compiler refuses it, so an artifact that carries one leaves its rows unaddressable rather
 * than acquiring a guessed key. An array inside another array is kept in the list with
 * `topLevel: false` so its nesting is decided once, here, rather than by each consumer.
 */
export function arrayDeclarations(compiled: CompiledSchema): readonly ArrayDeclaration[] {
  return declarationIndexOf(compiled).list;
}

/** The array declaration one field id names, at any nesting level. */
export function declarationOf(
  compiled: CompiledSchema,
  fieldId: string,
): ArrayDeclaration | undefined {
  return declarationIndexOf(compiled).byFieldId.get(fieldId);
}

/** One artifact's declarations, walked once: a derivation asks per array field. */
function declarationIndexOf(compiled: CompiledSchema): DeclarationIndex {
  const cached = DECLARATIONS.get(compiled);
  if (cached !== undefined) return cached;
  const declared: ArrayDeclaration[] = [];
  const visit = (
    fields: readonly CompiledField[],
    recordPath: readonly string[],
    insideArray: boolean,
  ): void => {
    for (const field of fields) {
      const path = [...recordPath, field.fieldId];
      if (field.primitive === 'array') {
        const mode = rowKeyModeOf(field);
        if (mode !== undefined) {
          declared.push({ field, mode, topLevel: !insideArray, path });
        }
      }
      if (field.fields !== undefined) {
        visit(
          field.fields,
          field.primitive === 'array' ? [] : path,
          insideArray || field.primitive === 'array',
        );
      }
    }
  };
  visit(compiled.fields, [], false);
  const byFieldId = new Map(declared.map((entry) => [entry.field.fieldId, entry] as const));
  const index: DeclarationIndex = { list: declared, byFieldId };
  DECLARATIONS.set(compiled, index);
  return index;
}

/**
 * How a declaration names its rows, or `undefined` when it declares no identity at all.
 *
 * The one reading of `rowKey` and `items`, so the declaration index, the list answer and the
 * per-row question cannot conclude differently about one artifact.
 */
function rowKeyModeOf(field: CompiledField): RowKeyMode | undefined {
  const declared = field.rowKey?.mode;
  if (declared !== undefined) return declared;
  return field.items === undefined ? undefined : 'value';
}

/**
 * The id a host-assigned manifest may state for one row, `[IDENT-2.1.2]`.
 *
 * An assigned id is the string a host's `idFactory()` minted. The session refuses anything else
 * when it validates a manifest, so the stateless derivation reads the same predicate: a numeric
 * id it accepted here would name a row no session could address, the reserved spelling `current`
 * would collide with the symbolic row (`RULES-6.1.2`), and a lone surrogate has no UTF-8 form, so
 * a report carrying one would be refused by the profile's own reader.
 */
export function assignedRowKeyOf(id: unknown): string | undefined {
  const key = rowKeyOfWire(id);
  return typeof key === 'string' ? key : undefined;
}

/**
 * The key the declaration names for the item at `index`, or `undefined` when it names none.
 *
 * The single per-row rule: what one key member holds, what a value-identified item is, and what
 * an assigned manifest states once it names one id per row. A caller that projects or merges
 * one row asks this rather than reading the key member or pairing a manifest itself.
 */
export function rowKeyOfItem(
  field: CompiledField,
  items: readonly unknown[],
  index: number,
  manifest: readonly (string | number)[] | undefined,
): string | number | undefined {
  switch (rowKeyModeOf(field)) {
    case undefined:
      return undefined;
    case 'assigned': {
      // A manifest that names a different number of rows does not reconcile with this list:
      // pairing it by position would attach a stored id to the wrong element (`IDENT-3.1.2`).
      if (manifest === undefined || manifest.length !== items.length) return undefined;
      return assignedRowKeyOf(manifest[index]);
    }
    case 'value':
      return rowKeyValue(items[index]);
    case 'natural': {
      const keyMember = naturalKeyMember(field);
      const item = items[index];
      return keyMember === undefined || !isRecord(item) ? undefined : rowKeyValue(item[keyMember]);
    }
  }
}

/** One array's answer and the positions its rows sit at, derived together. */
interface AddressIndex {
  /** The manifest the answer was derived from; a different one is a different answer. */
  readonly manifest: readonly (string | number)[] | undefined;
  readonly answer: ArrayAddressing;
  /** The position of the row one wire-typed key token names. */
  readonly positions: ReadonlyMap<string, number>;
}

/**
 * One answer per declaration and element list, `[IDENT-2.1.5]`.
 *
 * Which rows an array addresses is a fact of one list and one manifest, so a list that has been
 * addressed answers again rather than being walked again: the derived form state asks it for the
 * container and for every member of it, the reader asks it per covered target, and a session asks
 * it on both sides of every write. The map under one list is keyed by declaration, so two arrays
 * over the same list never answer for each other.
 *
 * Identity is a sound key. A committed record is *replaced*, never edited — `withArray` and
 * `withMember` build the next record from the last, and the session hands a host a copy rather
 * than the record itself — so the list object a caller holds names the same elements in the same
 * order for as long as it can be reached. A hit is verified against the declaration and the
 * manifest it was derived from, the only other inputs, so nothing can make it stale: a replaced
 * list is a different key that derives its own answer, and the reader's covered targets already
 * key their derived row keys by the element list the same way.
 */
const ADDRESSES: WeakMap<readonly unknown[], Map<CompiledField, AddressIndex>> = new WeakMap();

/** The positions one derived answer states, so a row lookup does not re-walk the keys. */
const POSITIONS: WeakMap<ArrayAddressing, ReadonlyMap<string, number>> = new WeakMap();

/** The declaration that names one array's rows, and the member that supplies a natural key. */
interface RowIdentity {
  readonly mode: RowKeyMode;
  readonly identityFieldId: string | undefined;
}

/** How one declaration names its rows, or `undefined` when it names none at all. */
function rowIdentityOf(field: CompiledField): RowIdentity | undefined {
  const mode = rowKeyModeOf(field);
  if (mode === undefined) return undefined;
  const identityFieldId =
    mode === 'natural' ? naturalKeyMember(field) : mode === 'value' ? field.fieldId : undefined;
  // A natural array whose declaration names no key member identifies no row, exactly as a row
  // whose key member is missing does.
  if (mode === 'natural' && identityFieldId === undefined) return undefined;
  return { mode, identityFieldId };
}

/**
 * The rows one list addresses once each element's key is known, with each key's position.
 *
 * The key is supplied rather than read, so a list whose key member was removed before delivery
 * states the same rows: a natural key is the record's identity, and access withholds only the
 * spelling of a value the record still holds.
 */
function rowsOfKeys(
  items: readonly unknown[],
  identity: RowIdentity,
  keyAt: (position: number) => string | number | undefined,
): { readonly answer: ArrayAddressing; readonly positions: Map<string, number> } {
  const rows: AddressableRow[] = [];
  const positions = new Map<string, number>();
  const seen = new Set<string>();
  for (const [position, item] of items.entries()) {
    const rowKey = keyAt(position);
    // A row whose key the record does not state identifies nothing, and neither do its
    // siblings: the answer states no rows rather than a shorter list nobody asked about.
    if (rowKey === undefined) {
      const reason = identity.mode === 'assigned' ? 'unreconciled' : 'unkeyed';
      return { answer: { outcome: 'unsupported', reason }, positions };
    }
    const token = rowKeyToken(rowKey);
    if (seen.has(token)) return { answer: { outcome: 'duplicate', rowKey }, positions };
    seen.add(token);
    positions.set(token, position);
    rows.push({ rowKey, item });
  }
  return {
    answer: {
      outcome: 'addressed',
      mode: identity.mode,
      identityFieldId: identity.identityFieldId,
      rows,
    },
    positions,
  };
}

/** The rows one declared array's items address, derived fresh. */
function deriveAddressing(
  field: CompiledField,
  items: readonly unknown[],
  manifest: readonly (string | number)[] | undefined,
): AddressIndex {
  const index = (
    answer: ArrayAddressing,
    positions: Map<string, number> = new Map(),
  ): AddressIndex => {
    POSITIONS.set(answer, positions);
    return { manifest, answer, positions };
  };
  const identity = rowIdentityOf(field);
  if (identity === undefined) return index({ outcome: 'unsupported', reason: 'unkeyed' });
  if (
    identity.mode === 'assigned' &&
    (manifest === undefined || manifest.length !== items.length)
  ) {
    return index({ outcome: 'unsupported', reason: 'unreconciled' });
  }
  const { answer, positions } = rowsOfKeys(items, identity, (position) =>
    rowKeyOfItem(field, items, position, manifest),
  );
  return index(answer, positions);
}

/**
 * The memoised answer for one element list, and whether this call had to derive it.
 *
 * The flag is what lets the operation path charge the measurement hook for work it caused
 * rather than for an answer another caller already stated.
 */
function addressIndexOf(
  field: CompiledField,
  items: readonly unknown[],
  manifest: readonly (string | number)[] | undefined,
): { readonly entry: AddressIndex; readonly derived: boolean } {
  const byField = ADDRESSES.get(items);
  const cached = byField?.get(field);
  if (cached !== undefined && cached.manifest === manifest) {
    return { entry: cached, derived: false };
  }
  const entry = deriveAddressing(field, items, manifest);
  // One entry per element list and declaration. A second manifest over the same list replaces
  // it: the answer is a function of the three inputs, so a later call with the earlier manifest
  // is a miss that derives its own answer rather than a stale hit.
  if (byField === undefined) ADDRESSES.set(items, new Map([[field, entry]]));
  else byField.set(field, entry);
  return { entry, derived: true };
}

/**
 * The rows one declared array's items address.
 *
 * The list a caller supplies is the list it reads rows from: the committed record for the
 * session, the access-resolved read for the reader, the writer's value for the derived state.
 * `addressingOf` states the record's answer, and this states the answer for any list a caller
 * already holds.
 */
export function addressingOfItems(
  field: CompiledField,
  items: readonly unknown[],
  manifest: readonly (string | number)[] | undefined,
): ArrayAddressing {
  return addressIndexOf(field, items, manifest).entry.answer;
}

/**
 * The rows one natural-key list addresses, from the keys a row-exact read already derived.
 *
 * Strictly the natural-key row-exact channel (`ACCESS-1.3.5`) used when a natural key member was
 * withheld or redacted from `items`: the row the rule answers is still named by the key the record
 * holds, even though the report may not spell it. Assigned arrays always reconcile through
 * `addressingOfItems` with their manifest (`IDENT-3.1.2`), so any non-natural declaration fails
 * closed with `unreconciled`.
 */
export function addressingOfReadRows(
  field: CompiledField,
  items: readonly unknown[],
  rowKeys: readonly (string | number)[],
): ArrayAddressing {
  const identity = rowIdentityOf(field);
  if (identity === undefined) return { outcome: 'unsupported', reason: 'unkeyed' };
  if (identity.mode !== 'natural' || rowKeys.length !== items.length) {
    return { outcome: 'unsupported', reason: 'unreconciled' };
  }
  const { answer, positions } = rowsOfKeys(items, identity, (position) => rowKeys[position]);
  POSITIONS.set(answer, positions);
  return answer;
}

/**
 * The position of one row in an addressed array, by wire-typed key.
 *
 * A key `7` and a text `"7"` name different rows, so the position is looked up by the token the
 * derivation already built for each row rather than by comparing keys one at a time. An answer
 * that states no positions — one built outside this module — is searched and charged for its
 * rows, so a caller that stops carrying the index is visible in the count instead of quietly
 * paying the walk.
 */
export function rowPositionOf(
  answer: Extract<ArrayAddressing, { readonly outcome: 'addressed' }>,
  rowKey: string | number,
): number | undefined {
  const token = rowKeyToken(rowKey);
  const positions = POSITIONS.get(answer);
  if (positions !== undefined) return positions.get(token);
  noteRowKeyScan(answer.rows.length);
  const position = answer.rows.findIndex((row) => rowKeyToken(row.rowKey) === token);
  return position < 0 ? undefined : position;
}

/** The value the record holds at a declaration's path, as the record holds it. */
function heldValueOf(
  values: Readonly<Record<string, unknown>>,
  declaration: ArrayDeclaration,
): unknown {
  let current: unknown = values;
  for (const segment of declaration.path) {
    if (!isRecord(current)) return undefined;
    current = current[segment];
  }
  return current;
}

/**
 * The items a declared array currently holds, in a record the session already canonicalised; an
 * absent or null container holds none. A caller reading an untrusted payload asks
 * `addressingOf`, which reports the elements as the record holds them.
 */
export function itemsOf(
  values: Readonly<Record<string, WireValue>>,
  declaration: ArrayDeclaration,
): readonly WireValue[] {
  const held = heldValueOf(values, declaration);
  return isWireValueArray(held) ? held : [];
}

/**
 * The rows one array addresses, or the refusal its declaration and values state.
 *
 * The record reaching this point is either untrusted submitted JSON or a session record the
 * session already canonicalised; both are read structurally here, and every key is narrowed by
 * `rowKeyValue`, so a value the wire contract would refuse names no row.
 */
export function addressingOf(
  compiled: CompiledSchema,
  fieldId: string,
  values: Readonly<Record<string, unknown>>,
  manifests: ReadonlyMap<string, readonly (string | number)[]> | undefined,
): ArrayAddressing {
  return resolvedAddressing(compiled, fieldId, values, manifests).answer;
}

/**
 * The addressing of one array as a session operation reads it, `[IDENT-2.1.5]`.
 *
 * The same answer `addressingOf` states, charged to the measurement hook for the rows it had to
 * derive: an operation reads the committed record's answer, which the pass that committed the
 * record already stated, instead of rebuilding it on both sides of every write. A write that
 * re-keys a row replaces the element list, and the replacement is a new key that derives its own
 * answer, so the charge is the work this call caused and never a hit.
 */
export function operationAddressingOf(
  compiled: CompiledSchema,
  fieldId: string,
  values: Readonly<Record<string, unknown>>,
  manifests: ReadonlyMap<string, readonly (string | number)[]> | undefined,
): ArrayAddressing {
  const { answer, derived } = resolvedAddressing(compiled, fieldId, values, manifests);
  if (derived && answer.outcome === 'addressed') noteRowKeyScan(answer.rows.length);
  return answer;
}

/** One array's answer for one record, and whether this call had to derive it. */
function resolvedAddressing(
  compiled: CompiledSchema,
  fieldId: string,
  values: Readonly<Record<string, unknown>>,
  manifests: ReadonlyMap<string, readonly (string | number)[]> | undefined,
): { readonly answer: ArrayAddressing; readonly derived: boolean } {
  const declaration = declarationOf(compiled, fieldId);
  if (declaration === undefined) {
    return { answer: { outcome: 'unsupported', reason: 'not-an-array' }, derived: false };
  }
  if (!declaration.topLevel) {
    return { answer: { outcome: 'unsupported', reason: 'nested' }, derived: false };
  }
  const held = heldValueOf(values, declaration);
  // A value the array declaration refuses is not an empty list: claiming its declared mode would
  // report rows the record never held. An absent or `null` container is the authored empty list.
  if (held !== undefined && held !== null && !Array.isArray(held)) {
    return { answer: { outcome: 'unsupported', reason: 'not-a-list' }, derived: false };
  }
  const { entry, derived } = addressIndexOf(
    declaration.field,
    Array.isArray(held) ? held : [],
    manifests?.get(fieldId),
  );
  return { answer: entry.answer, derived };
}
