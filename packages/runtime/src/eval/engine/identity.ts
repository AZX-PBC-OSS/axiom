import type { WireValue } from '../../model/types.js';
import type { CompiledSchema } from '../../model/schema.js';
import { isUnknownArray } from '../../model/guards.js';
import { wireMembers } from '../../model/values.js';
import { RESERVED_ROW_KEY } from '../../model/wire.js';
import {
  operationAddressingOf,
  arrayDeclarations,
  assignedRowKeyOf,
  declarationOf as arrayDeclarationOf,
  itemsOf,
  rowPositionOf,
} from '../addressing.js';
import type { ArrayDeclaration } from '../addressing.js';
import type { FormStateOptions } from '../state/options.js';
import type { IdFactory } from './ports.js';

/**
 * `SessionIdentity`, `spec/semantics/identity-v1.md`.
 *
 * Row order and row identity are one fact, so they are kept in one place: an `assigned` array
 * carries an ordered manifest of host-minted ids, and a `natural` or value-identified array
 * derives its keys from the values themselves and keeps no second list. Every structural
 * operation moves a value and the manifest in one step, so a row can never be addressed by a
 * position that a reorder has since moved.
 */

/** The refusal `spec/semantics/identity-v1.md` states, with the array or row it names. */
export type IdentityRefusal =
  | {
      readonly outcome: 'refused';
      readonly code: 'ROW_KEY_DUPLICATE';
      readonly fieldId: string;
      readonly rowKey: string | number;
    }
  | {
      readonly outcome: 'refused';
      readonly code: 'ROW_KEY_NOT_FOUND';
      readonly fieldId: string;
      readonly rowKey: string | number;
    }
  | {
      readonly outcome: 'refused';
      readonly code: 'IDENTITY_UNSUPPORTED';
      readonly fieldId: string;
    }
  | {
      readonly outcome: 'refused';
      readonly code: 'ID_FACTORY_REQUIRED';
      readonly fieldId: string;
    }
  | {
      readonly outcome: 'refused';
      readonly code: 'ROW_INDEX_OUT_OF_RANGE';
      readonly fieldId: string;
      readonly index: number;
    };

/** The identity state of one session. Values live in the session; identity lives here. */
export interface SessionIdentity {
  /** The ordered id list of each `assigned` array whose identity is known. */
  readonly manifests: ReadonlyMap<string, readonly string[]>;
}

/** A structural operation's whole effect: the next values and the next identity together. */
export interface IdentityStep {
  readonly values: Readonly<Record<string, WireValue>>;
  readonly identity: SessionIdentity;
}

/** The outcome of opening or hydrating one session's identity. */
export type IdentityOutcome = ({ readonly outcome: 'ok' } & IdentityStep) | IdentityRefusal;

/** The refusal one array's addressing states, or `undefined` when its rows are addressable. */
function refusalOf(
  compiled: CompiledSchema,
  fieldId: string,
  values: Readonly<Record<string, WireValue>>,
  manifests: SessionIdentity['manifests'],
): IdentityRefusal | undefined {
  const addressing = operationAddressingOf(compiled, fieldId, values, manifests);
  if (addressing.outcome === 'addressed') return undefined;
  if (addressing.outcome === 'duplicate') {
    return { outcome: 'refused', code: 'ROW_KEY_DUPLICATE', fieldId, rowKey: addressing.rowKey };
  }
  return { outcome: 'refused', code: 'IDENTITY_UNSUPPORTED', fieldId };
}

/**
 * Whether a natural array states the reserved spelling `current` as one row's key.
 *
 * A missing key member is a fact a rule answers once against the array (`IDENT-2.1.9`), so a
 * natural array that does not reconcile still opens. The reserved spelling is different: the
 * record states a key the report contract refuses (`report.v1.json`), so the array can never be
 * addressed. The open and hydrate doors refuse it through the same unkeyed path an append
 * reaches, and the refusal is `IDENTITY_UNSUPPORTED` rather than a second code.
 */
function reservedRowKeyPresent(
  declaration: ArrayDeclaration,
  values: Readonly<Record<string, WireValue>>,
): boolean {
  const keyMember = declaration.field.rowKey?.fieldId;
  if (keyMember === undefined) return false;
  return itemsOf(values, declaration).some(
    (item) => wireMembers(item)?.[keyMember] === RESERVED_ROW_KEY,
  );
}

/** Mints one id for every row of an assigned array, in committed order. */
function mintManifest(count: number, idFactory: IdFactory): readonly string[] {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) ids.push(idFactory());
  return ids;
}

/** The first top-level assigned array's field id, or `undefined` when the artifact assigns none. */
function firstAssignedArray(compiled: CompiledSchema): string | undefined {
  for (const declaration of arrayDeclarations(compiled)) {
    // An array declared inside another array addresses no row of its own, so it never demands a
    // factory: minting for one would refuse a session over an identity no operation can reach.
    if (declaration.topLevel && declaration.mode === 'assigned') return declaration.field.fieldId;
  }
  return undefined;
}

/**
 * The refusal an open states when the artifact assigns row identity and the host supplied no
 * factory, `[IDENT-2.1.7]`.
 *
 * A manifest that already names every current row does not lift the requirement: a later append
 * or insert mints through the factory, and a session that could not complete that operation would
 * have accepted a record it cannot maintain. This is the artifact-level form of the check
 * `openIdentity` makes as it walks; a manifest open never reaches that walk, so it asks here.
 */
export function factoryRefusal(
  compiled: CompiledSchema,
  idFactory: IdFactory | undefined,
): IdentityRefusal | undefined {
  if (idFactory !== undefined) return undefined;
  const fieldId = firstAssignedArray(compiled);
  return fieldId === undefined
    ? undefined
    : { outcome: 'refused', code: 'ID_FACTORY_REQUIRED', fieldId };
}

/** Validates the host-owned ids before two rows can acquire one binding key. */
function validateManifest(
  fieldId: string,
  manifest: readonly unknown[],
): IdentityRefusal | undefined {
  const seen = new Set<string>();
  for (const supplied of manifest) {
    // The same predicate the row-addressing authority reads, so a session and a stateless
    // derivation never disagree about which id names a row.
    const id = assignedRowKeyOf(supplied);
    if (id === undefined) {
      return { outcome: 'refused', code: 'IDENTITY_UNSUPPORTED', fieldId };
    }
    if (seen.has(id)) {
      return { outcome: 'refused', code: 'ROW_KEY_DUPLICATE', fieldId, rowKey: id };
    }
    seen.add(id);
  }
  return undefined;
}

/** Whether one identity step's manifests and values still agree in length. */
function aligned(
  identity: SessionIdentity,
  declaration: ArrayDeclaration,
  values: Readonly<Record<string, WireValue>>,
): boolean {
  if (declaration.mode !== 'assigned') return true;
  const manifest = identity.manifests.get(declaration.field.fieldId);
  return manifest === undefined || manifest.length === itemsOf(values, declaration).length;
}

/**
 * Opens the identity of a new session over initial values, `[IDENT-3.1.1]`.
 *
 * A new session has no saved identity to preserve, so each assigned array's manifest is
 * minted in committed order. A duplicate natural key, or a row whose declared key member is
 * absent, is refused before any session state exists.
 */
export function openIdentity(
  compiled: CompiledSchema,
  values: Readonly<Record<string, WireValue>>,
  idFactory: IdFactory | undefined,
): IdentityOutcome {
  const manifests = new Map<string, readonly string[]>();
  for (const declaration of arrayDeclarations(compiled)) {
    const fieldId = declaration.field.fieldId;
    // An array declared inside another array addresses no row of its own, so it never mints an
    // id: demanding a factory for one would refuse a session over an identity no operation
    // can reach.
    if (!declaration.topLevel) continue;
    if (declaration.mode === 'assigned') {
      if (idFactory === undefined) {
        return { outcome: 'refused', code: 'ID_FACTORY_REQUIRED', fieldId };
      }
      const manifest = mintManifest(itemsOf(values, declaration).length, idFactory);
      const refusal = validateManifest(fieldId, manifest);
      if (refusal !== undefined) return refusal;
      manifests.set(fieldId, manifest);
      continue;
    }
    // A natural key is a value the record itself carries, so two rows sharing one is data the
    // user can repair: the session opens and the rule that asks about rows answers per row
    // with `ROW_IDENTITY` (`IDENT-2.1.9`). A value-identified array is different — two rows
    // holding one item value identify no row at all, and the wire contract refuses that
    // (`IDENT-2.1.6`) — so it keeps its open/hydrate refusal below.
    //
    // The answer is still stated once here, through the operation door that charges the work:
    // the opening pass is what builds the addressing a row write later reads, and a duplicate
    // is an answer rather than a refusal.
    if (declaration.mode === 'natural') {
      operationAddressingOf(compiled, fieldId, values, manifests);
      if (reservedRowKeyPresent(declaration, values)) {
        return { outcome: 'refused', code: 'IDENTITY_UNSUPPORTED', fieldId };
      }
      continue;
    }
    const refusal = refusalOf(compiled, fieldId, values, manifests);
    if (refusal !== undefined) return refusal;
  }
  return { outcome: 'ok', values, identity: { manifests } };
}

/**
 * Reconciles a hydrated payload's identity, `[IDENT-3.1.1]`–`[IDENT-3.1.3]`.
 *
 * A payload that carries a manifest for an assigned array restores it after checking that it
 * names one id per row and no id twice. A payload that carries none leaves that array
 * `unsupported`: the rows stay in the record, and no operation can address one by identity
 * until a manifest arrives, because inferring identity from position is forbidden.
 */
export function hydrateIdentity(
  compiled: CompiledSchema,
  values: Readonly<Record<string, WireValue>>,
  manifest: Readonly<Record<string, readonly string[]>> | undefined,
): IdentityOutcome {
  const manifests = new Map<string, readonly string[]>();
  for (const declaration of arrayDeclarations(compiled)) {
    if (!declaration.topLevel) continue;
    const fieldId = declaration.field.fieldId;
    if (declaration.mode === 'natural') {
      // Same contract as `openIdentity`: a natural-key duplicate is answered per row by the
      // rule that asks, so the payload the host is trying to repair still opens. The answer is
      // stated here too, so the pass that commits a hydrated record is the one that pays for it.
      operationAddressingOf(compiled, fieldId, values, manifests);
      if (reservedRowKeyPresent(declaration, values)) {
        return { outcome: 'refused', code: 'IDENTITY_UNSUPPORTED', fieldId };
      }
      continue;
    }
    if (declaration.mode !== 'assigned') {
      const refusal = refusalOf(compiled, fieldId, values, manifests);
      if (refusal !== undefined) return refusal;
      continue;
    }
    // A field id may be `constructor`; only an own member is a manifest entry, never an
    // inherited object member.
    const supplied =
      manifest !== undefined && Object.hasOwn(manifest, fieldId) ? manifest[fieldId] : undefined;
    const count = itemsOf(values, declaration).length;
    if (supplied !== undefined) {
      if (!isUnknownArray(supplied)) {
        return { outcome: 'refused', code: 'IDENTITY_UNSUPPORTED', fieldId };
      }
      const refusal = validateManifest(fieldId, supplied);
      if (refusal !== undefined) return refusal;
      if (supplied.length !== count) {
        return { outcome: 'refused', code: 'IDENTITY_UNSUPPORTED', fieldId };
      }
      manifests.set(fieldId, [...supplied]);
      continue;
    }
    if (count > 0) continue;
    manifests.set(fieldId, []);
  }
  return { outcome: 'ok', values, identity: { manifests } };
}

/** The identity options the derived form state reads, `[ENGINE-7.1.6]`. */
export function identityOptions(identity: SessionIdentity): FormStateOptions {
  return { identity: identity.manifests };
}

/** The array declaration one field names, when it is a top-level declared array. */
function declarationOf(compiled: CompiledSchema, fieldId: string): ArrayDeclaration | undefined {
  const declaration = arrayDeclarationOf(compiled, fieldId);
  return declaration?.topLevel === true ? declaration : undefined;
}

/**
 * The row keys one array addresses, in committed order.
 *
 * `undefined` means the array's identity does not reconcile: a caller must not read that as
 * "no rows" and must not invent a positional key.
 */
export function rowKeysOf(
  compiled: CompiledSchema,
  identity: SessionIdentity,
  values: Readonly<Record<string, WireValue>>,
  fieldId: string,
): readonly (string | number)[] | undefined {
  const addressing = operationAddressingOf(compiled, fieldId, values, identity.manifests);
  return addressing.outcome === 'addressed' ? addressing.rows.map((row) => row.rowKey) : undefined;
}

/** The position of one row in committed order, or `undefined` when the key names none. */
export function rowIndexOf(
  compiled: CompiledSchema,
  identity: SessionIdentity,
  values: Readonly<Record<string, WireValue>>,
  fieldId: string,
  rowKey: string | number,
): number | undefined {
  const addressing = operationAddressingOf(compiled, fieldId, values, identity.manifests);
  // The derivation states each row's position beside its key, so a write addresses its row
  // through that answer instead of walking every key the array holds.
  return addressing.outcome === 'addressed' ? rowPositionOf(addressing, rowKey) : undefined;
}

/** A structural operation's intent, before identity has resolved it. */
export type StructuralChange =
  | { readonly kind: 'append'; readonly fieldId: string; readonly value: WireValue }
  | {
      readonly kind: 'insert';
      readonly fieldId: string;
      readonly index: number;
      readonly value: WireValue;
    }
  | { readonly kind: 'remove'; readonly fieldId: string; readonly rowKey: string | number }
  | {
      readonly kind: 'move';
      readonly fieldId: string;
      readonly rowKey: string | number;
      readonly toIndex: number;
    };

/** Replaces one array's value, leaving every other member of the record alone. */
function withArray(
  values: Readonly<Record<string, WireValue>>,
  declaration: ArrayDeclaration,
  items: readonly WireValue[],
): Readonly<Record<string, WireValue>> {
  const write = (
    record: Readonly<Record<string, WireValue>>,
    depth: number,
  ): Readonly<Record<string, WireValue>> => {
    const segment = declaration.path[depth];
    if (segment === undefined) return record;
    const value =
      depth === declaration.path.length - 1
        ? items
        : write(wireMembers(record[segment] ?? null) ?? {}, depth + 1);
    return { ...record, [segment]: value };
  };
  return write(values, 0);
}

/** Moves one element of a list, returning a new list. */
function moved<T>(list: readonly T[], from: number, to: number): readonly T[] {
  const next = [...list];
  const [element] = next.splice(from, 1);
  if (element === undefined) return list;
  next.splice(to, 0, element);
  return next;
}

/**
 * Whether one array's committed identity still holds after a value write, `[IDENT-2.1.6]`.
 *
 * A row write can break identity without touching the manifest: clearing a natural key, giving
 * two rows one value in a value-identified array, or writing `null` where the item value *is*
 * the identity. Answering `undefined` for "no identity" would silently make the array
 * unaddressable, so the write is refused with the reason instead.
 */
export function validateArrayIdentity(
  compiled: CompiledSchema,
  identity: SessionIdentity,
  values: Readonly<Record<string, WireValue>>,
  fieldId: string,
): IdentityRefusal | undefined {
  const declaration = declarationOf(compiled, fieldId);
  if (declaration === undefined) return undefined;
  if (declaration.mode === 'assigned') {
    // A container value write cannot mint or reconcile assigned ids. It may replace row values,
    // but changing the row count without a structural operation would detach the manifest.
    return aligned(identity, declaration, values)
      ? undefined
      : { outcome: 'refused', code: 'IDENTITY_UNSUPPORTED', fieldId };
  }
  return refusalOf(compiled, fieldId, values, identity.manifests);
}

/**
 * Applies one structural operation to values and identity together, `[IDENT-2.1.4]`.
 *
 * The value list and the manifest move in one step, so no state exists in which a row is
 * addressed by a position the other list has already left. Access is the caller's question;
 * this function only answers identity.
 */
export function applyStructural(
  compiled: CompiledSchema,
  identity: SessionIdentity,
  values: Readonly<Record<string, WireValue>>,
  change: StructuralChange,
  idFactory: IdFactory,
): IdentityStep | IdentityRefusal {
  const declaration = declarationOf(compiled, change.fieldId);
  if (declaration === undefined) {
    return { outcome: 'refused', code: 'IDENTITY_UNSUPPORTED', fieldId: change.fieldId };
  }
  const fieldId = declaration.field.fieldId;
  const items = itemsOf(values, declaration);
  if (declaration.mode === 'assigned' && !identity.manifests.has(fieldId)) {
    return { outcome: 'refused', code: 'IDENTITY_UNSUPPORTED', fieldId };
  }
  switch (change.kind) {
    case 'append': {
      const nextValues = withArray(values, declaration, [...items, change.value]);
      const manifest = identity.manifests.get(fieldId);
      const nextIdentity =
        manifest === undefined
          ? identity
          : {
              ...identity,
              manifests: new Map(identity.manifests).set(fieldId, [...manifest, idFactory()]),
            };
      return finish(compiled, declaration, nextValues, nextIdentity);
    }
    case 'insert': {
      if (!Number.isSafeInteger(change.index) || change.index < 0 || change.index > items.length) {
        return {
          outcome: 'refused',
          code: 'ROW_INDEX_OUT_OF_RANGE',
          fieldId,
          index: change.index,
        };
      }
      const nextItems = [...items];
      nextItems.splice(change.index, 0, change.value);
      const manifest = identity.manifests.get(fieldId);
      let nextIdentity = identity;
      if (manifest !== undefined) {
        const nextManifest = [...manifest];
        nextManifest.splice(change.index, 0, idFactory());
        nextIdentity = {
          ...identity,
          manifests: new Map(identity.manifests).set(fieldId, nextManifest),
        };
      }
      return finish(compiled, declaration, withArray(values, declaration, nextItems), nextIdentity);
    }
    case 'remove': {
      const index = rowIndexOf(compiled, identity, values, fieldId, change.rowKey);
      if (index === undefined) {
        return {
          outcome: 'refused',
          code: 'ROW_KEY_NOT_FOUND',
          fieldId,
          rowKey: change.rowKey,
        };
      }
      const nextItems = [...items];
      nextItems.splice(index, 1);
      const manifest = identity.manifests.get(fieldId);
      let nextIdentity = identity;
      if (manifest !== undefined) {
        const nextManifest = [...manifest];
        nextManifest.splice(index, 1);
        nextIdentity = {
          ...identity,
          manifests: new Map(identity.manifests).set(fieldId, nextManifest),
        };
      }
      return finish(compiled, declaration, withArray(values, declaration, nextItems), nextIdentity);
    }
    case 'move': {
      const index = rowIndexOf(compiled, identity, values, fieldId, change.rowKey);
      if (index === undefined) {
        return {
          outcome: 'refused',
          code: 'ROW_KEY_NOT_FOUND',
          fieldId,
          rowKey: change.rowKey,
        };
      }
      if (
        !Number.isSafeInteger(change.toIndex) ||
        change.toIndex < 0 ||
        change.toIndex >= items.length
      ) {
        return {
          outcome: 'refused',
          code: 'ROW_INDEX_OUT_OF_RANGE',
          fieldId,
          index: change.toIndex,
        };
      }
      if (index === change.toIndex) return { values, identity };
      const nextItems = moved(items, index, change.toIndex);
      const manifest = identity.manifests.get(fieldId);
      const nextIdentity =
        manifest === undefined
          ? identity
          : {
              ...identity,
              manifests: new Map(identity.manifests).set(
                fieldId,
                moved(manifest, index, change.toIndex),
              ),
            };
      return finish(compiled, declaration, withArray(values, declaration, nextItems), nextIdentity);
    }
  }
}

/**
 * The final alignment check and the identity step for one structural change.
 *
 * A natural array can be driven into a duplicate by an insert, so the keys are re-derived
 * after the change rather than trusted from before it.
 */
function finish(
  compiled: CompiledSchema,
  declaration: ArrayDeclaration,
  values: Readonly<Record<string, WireValue>>,
  identity: SessionIdentity,
): IdentityStep | IdentityRefusal {
  if (declaration.mode !== 'assigned') {
    const refusal = refusalOf(compiled, declaration.field.fieldId, values, identity.manifests);
    if (refusal !== undefined) return refusal;
  }
  if (!aligned(identity, declaration, values)) {
    return { outcome: 'refused', code: 'IDENTITY_UNSUPPORTED', fieldId: declaration.field.fieldId };
  }
  if (declaration.mode === 'assigned') {
    const manifest = identity.manifests.get(declaration.field.fieldId);
    if (manifest === undefined) {
      return {
        outcome: 'refused',
        code: 'IDENTITY_UNSUPPORTED',
        fieldId: declaration.field.fieldId,
      };
    }
    const refusal = validateManifest(declaration.field.fieldId, manifest);
    if (refusal !== undefined) return refusal;
  }
  return { values, identity };
}
