/**
 * The canonical key the candidate store indexes a derived candidate by.
 *
 * A candidate a host carries by value (spread or cloned across a host boundary) is not the
 * object `preview`/`propose` returned, so the store cannot find its derived state by identity.
 * It finds it by what the candidate *states*: the operations, normalised into fresh owned values
 * and digested once in a single pass. Untrusted input is copied rather than read twice, so a
 * mutating getter cannot validate cleanly and then throw during canonicalisation, and a value the
 * runtime would not accept as a wire value refuses the whole list instead of hashing a shape it
 * never validated.
 *
 * The encoder holds the per-session lookup-port tokens: two `LookupPort` objects are the same
 * environment only when they are the same object, so each is numbered once rather than serialised.
 */

import { canonicalHashOwned, copyRestricted } from '../../canonical/jcs.js';
import { objectShapeViolation } from '../../canonical/restricted.js';
import type {
  AccessOverlay,
  AccessOverlayKind,
  AccessOverlayRule,
  EvaluationEnv,
} from '../../model/access.js';
import { isSafeInteger } from '../../model/integer.js';
import type { FieldAccess, FieldRef, LookupPort, WireValue } from '../../model/types.js';
import { isTier } from '../../model/types.js';
import { isRecord, isWireValue } from '../../model/values.js';
import { toLookupPort } from '../../model/wire.js';
import type { EngineOperation, WriteOrigin } from './ops.js';

/** The candidate-key encoder one session owns. */
export interface CandidateKeyEncoder {
  /**
   * Canonical digest of an operation list, or `undefined` when the list is malformed.
   *
   * The operations that come back are the validated, owned snapshots the digest was computed
   * over, so a caller that accepts the key already holds what it may stage.
   */
  operations(
    value: unknown,
    trusted: boolean,
  ): { readonly key: string; readonly operations: readonly EngineOperation[] } | undefined;
}

/** A candidate's canonical operation digest beside the validated, owned operations it describes. */
type ParsedCandidateOperations = NonNullable<ReturnType<CandidateKeyEncoder['operations']>>;

function isWriteOrigin(value: unknown): value is WriteOrigin {
  return value === 'user' || value === 'system' || value === 'hydrate' || value === 'sync';
}

function isFieldAccess(value: unknown): value is FieldAccess {
  return (
    value === 'read_write' ||
    value === 'read_only' ||
    value === 'write_only' ||
    value === 'masked' ||
    value === 'hidden'
  );
}

function isOverlayKind(value: unknown): value is AccessOverlayKind {
  return value === 'exact' || value === 'template' || value === 'container' || value === 'section';
}

/** Rejects accessors, symbol keys, non-enumerable members and callable `toJSON` on untrusted containers. */
function hasPlainShape(value: object, trusted: boolean): boolean {
  return trusted || objectShapeViolation(value) === undefined;
}

/** Copies a dense array of strings in one pass, or returns `undefined` if any entry is not a string. */
function copyStringArray(value: unknown, trusted: boolean): string[] | undefined {
  if (!Array.isArray(value) || !hasPlainShape(value, trusted)) return undefined;
  const out: string[] = [];
  for (let index = 0; index < value.length; index += 1) {
    if (!trusted && !Object.hasOwn(value, index)) return undefined;
    const entry: unknown = value[index];
    if (typeof entry !== 'string') return undefined;
    out.push(entry);
  }
  return out;
}

/**
 * Copies an untrusted value into a fresh restricted-JSON tree in one pass so a mutating getter
 * cannot validate cleanly and then throw during canonicalisation.
 */
function copyKeyValue(
  value: unknown,
  trusted: boolean,
): { readonly ok: true; readonly value: WireValue } | { readonly ok: false } {
  if (trusted) {
    return isWireValue(value) ? { ok: true, value } : { ok: false };
  }
  try {
    const copied = copyRestricted(value, '$');
    return isWireValue(copied) ? { ok: true, value: copied } : { ok: false };
  } catch {
    return { ok: false };
  }
}

/** A compact canonical digest of an assigned-row manifest map, empty when no manifest is held. */
export function manifestKey(manifests: ReadonlyMap<string, readonly string[]>): string {
  if (manifests.size === 0) return '';
  const entries = [...manifests.entries()].sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  return canonicalHashOwned(entries);
}

/** Normalises a field reference into a canonical ref object, or `undefined` when malformed. */
function normalizeRefForKey(value: unknown, trusted: boolean): FieldRef | undefined {
  if (!isRecord(value) || !hasPlainShape(value, trusted)) return undefined;
  const fieldId = value['fieldId'];
  if (typeof fieldId !== 'string') return undefined;
  const rowKey = value['rowKey'];
  if (rowKey === undefined) return { fieldId };
  if (typeof rowKey !== 'string' && (typeof rowKey !== 'number' || !isSafeInteger(rowKey))) {
    return undefined;
  }
  return { fieldId, rowKey };
}

/** Normalises an access overlay into a fresh copied overlay, or `undefined` when malformed. */
function normalizeOverlayForKey(value: unknown, trusted: boolean): AccessOverlay | undefined {
  if (!isRecord(value) || !hasPlainShape(value, trusted)) return undefined;
  const accessVersion = value['accessVersion'];
  const defaultAccess = value['defaultAccess'];
  const rules = value['rules'];
  if (typeof accessVersion !== 'number' || !isSafeInteger(accessVersion)) return undefined;
  if (!isFieldAccess(defaultAccess)) return undefined;
  if (!Array.isArray(rules) || !hasPlainShape(rules, trusted)) return undefined;
  const copiedRules: AccessOverlayRule[] = [];
  for (let index = 0; index < rules.length; index += 1) {
    if (!trusted && !Object.hasOwn(rules, index)) return undefined;
    const rule: unknown = rules[index];
    if (!isRecord(rule) || !hasPlainShape(rule, trusted)) return undefined;
    if (!trusted && Object.keys(rule).length !== 3) return undefined;
    const kind = rule['kind'];
    const match = rule['match'];
    const access = rule['access'];
    if (!isOverlayKind(kind) || typeof match !== 'string' || !isFieldAccess(access)) {
      return undefined;
    }
    copiedRules.push({ kind, match, access });
  }
  const allowMaskedRead = value['allowMaskedRead'];
  let copiedAllowMaskedRead: readonly string[] | undefined;
  if (allowMaskedRead !== undefined) {
    copiedAllowMaskedRead = copyStringArray(allowMaskedRead, trusted);
    if (copiedAllowMaskedRead === undefined) return undefined;
  }
  return {
    accessVersion,
    defaultAccess,
    rules: copiedRules,
    ...(copiedAllowMaskedRead === undefined ? {} : { allowMaskedRead: copiedAllowMaskedRead }),
  };
}

/** Opens the candidate-key encoder one session owns. */
export function createCandidateKeyEncoder(): CandidateKeyEncoder {
  /**
   * Stable per-session identity tokens for borrowed `LookupPort` objects so env operations can be
   * indexed canonically without serialising host port methods.
   */
  let nextLookupToken = 0;
  const lookupTokens = new WeakMap<object, number>();
  const lookupTokenOf = (port: object, allocate: boolean): number | undefined => {
    const existing = lookupTokens.get(port);
    if (existing !== undefined) return existing;
    if (!allocate) return undefined;
    nextLookupToken += 1;
    lookupTokens.set(port, nextLookupToken);
    return nextLookupToken;
  };

  const normalizeEnvForKey = (
    value: unknown,
    trusted: boolean,
  ): { readonly key: Record<string, unknown>; readonly env: EvaluationEnv } | undefined => {
    if (!isRecord(value) || !hasPlainShape(value, trusted)) return undefined;
    const key: Record<string, unknown> = {};
    const tier = value['tier'];
    if (tier !== undefined) {
      if (!isTier(tier)) return undefined;
      key['tier'] = tier;
    }
    const accessVersion = value['accessVersion'];
    if (accessVersion !== undefined) {
      if (typeof accessVersion !== 'number' || !isSafeInteger(accessVersion)) return undefined;
      key['accessVersion'] = accessVersion;
    }
    const recordDate = value['recordDate'];
    if (recordDate !== undefined) {
      if (typeof recordDate !== 'string') return undefined;
      key['recordDate'] = recordDate;
    }
    const capabilities = value['capabilities'];
    let copiedCapabilities: readonly string[] | undefined;
    if (capabilities !== undefined) {
      copiedCapabilities = copyStringArray(capabilities, trusted);
      if (copiedCapabilities === undefined) return undefined;
      key['capabilities'] = copiedCapabilities;
    }
    const lookup = value['lookup'];
    let checkedLookup: LookupPort | undefined;
    if (lookup !== undefined) {
      if ((typeof lookup !== 'object' && typeof lookup !== 'function') || lookup === null) {
        return undefined;
      }
      const token = lookupTokenOf(lookup, trusted);
      if (token === undefined) return undefined;
      checkedLookup = toLookupPort(lookup, '$.env.lookup');
      key['lookup'] = token;
    }
    const env: EvaluationEnv = {
      ...(tier === undefined ? {} : { tier }),
      ...(accessVersion === undefined ? {} : { accessVersion }),
      ...(recordDate === undefined ? {} : { recordDate }),
      ...(copiedCapabilities === undefined ? {} : { capabilities: copiedCapabilities }),
      ...(checkedLookup === undefined ? {} : { lookup: checkedLookup }),
    };
    return { key, env };
  };

  const normalizeOperationForKey = (
    value: unknown,
    trusted: boolean,
  ): { readonly key: Record<string, unknown>; readonly operation: EngineOperation } | undefined => {
    if (!isRecord(value) || !hasPlainShape(value, trusted)) return undefined;
    const kind = value['kind'];
    if (typeof kind !== 'string') return undefined;
    switch (kind) {
      case 'value': {
        const origin = value['origin'];
        const ref = normalizeRefForKey(value['ref'], trusted);
        const opValue = copyKeyValue(value['value'], trusted);
        if (!isWriteOrigin(origin) || ref === undefined || !opValue.ok) return undefined;
        return {
          key: { kind, origin, ref, value: opValue.value },
          operation: { kind: 'value', origin, ref, value: opValue.value },
        };
      }
      case 'null': {
        const origin = value['origin'];
        const ref = normalizeRefForKey(value['ref'], trusted);
        if (!isWriteOrigin(origin) || ref === undefined) return undefined;
        return {
          key: { kind, origin, ref },
          operation: { kind: 'null', origin, ref },
        };
      }
      case 'remove': {
        const origin = value['origin'];
        const ref = normalizeRefForKey(value['ref'], trusted);
        if (!isWriteOrigin(origin) || ref === undefined) return undefined;
        return {
          key: { kind, origin, ref },
          operation: { kind: 'remove', origin, ref },
        };
      }
      case 'context': {
        const root = value['root'];
        const opValue = copyKeyValue(value['value'], trusted);
        if (typeof root !== 'string' || !opValue.ok) return undefined;
        return {
          key: { kind, root, value: opValue.value },
          operation: { kind: 'context', root, value: opValue.value },
        };
      }
      case 'env': {
        const parsedEnv = normalizeEnvForKey(value['env'], trusted);
        if (parsedEnv === undefined) return undefined;
        return {
          key: { kind, env: parsedEnv.key },
          operation: { kind: 'env', env: parsedEnv.env },
        };
      }
      case 'access': {
        const overlay = normalizeOverlayForKey(value['overlay'], trusted);
        if (overlay === undefined) return undefined;
        return {
          key: { kind, overlay },
          operation: { kind: 'access', overlay },
        };
      }
      case 'append': {
        const fieldId = value['fieldId'];
        const origin = value['origin'];
        const opValue = copyKeyValue(value['value'], trusted);
        if (typeof fieldId !== 'string' || !isWriteOrigin(origin) || !opValue.ok) {
          return undefined;
        }
        return {
          key: { kind, fieldId, origin, value: opValue.value },
          operation: { kind: 'append', fieldId, origin, value: opValue.value },
        };
      }
      case 'insert': {
        const fieldId = value['fieldId'];
        const index = value['index'];
        const origin = value['origin'];
        const opValue = copyKeyValue(value['value'], trusted);
        if (
          typeof fieldId !== 'string' ||
          typeof index !== 'number' ||
          !isSafeInteger(index) ||
          !isWriteOrigin(origin) ||
          !opValue.ok
        ) {
          return undefined;
        }
        return {
          key: { kind, fieldId, index, origin, value: opValue.value },
          operation: { kind: 'insert', fieldId, index, origin, value: opValue.value },
        };
      }
      case 'removeRow': {
        const fieldId = value['fieldId'];
        const rowKey = value['rowKey'];
        const origin = value['origin'];
        if (
          typeof fieldId !== 'string' ||
          (typeof rowKey !== 'string' && (typeof rowKey !== 'number' || !isSafeInteger(rowKey))) ||
          !isWriteOrigin(origin)
        ) {
          return undefined;
        }
        return {
          key: { kind, fieldId, rowKey, origin },
          operation: { kind: 'removeRow', fieldId, rowKey, origin },
        };
      }
      case 'move': {
        const fieldId = value['fieldId'];
        const rowKey = value['rowKey'];
        const toIndex = value['toIndex'];
        const origin = value['origin'];
        if (
          typeof fieldId !== 'string' ||
          (typeof rowKey !== 'string' && (typeof rowKey !== 'number' || !isSafeInteger(rowKey))) ||
          typeof toIndex !== 'number' ||
          !isSafeInteger(toIndex) ||
          !isWriteOrigin(origin)
        ) {
          return undefined;
        }
        return {
          key: { kind, fieldId, rowKey, toIndex, origin },
          operation: { kind: 'move', fieldId, rowKey, toIndex, origin },
        };
      }
      default:
        return undefined;
    }
  };

  /**
   * Normalises an operation list and computes its canonical digest in a single pass so untrusted
   * by-value commit candidates are never read twice and throwing getters refuse as `STALE_BASIS`.
   */
  const parseOperationsForKey = (
    operations: unknown,
    trusted: boolean,
  ): ParsedCandidateOperations | undefined => {
    try {
      if (!Array.isArray(operations) || !hasPlainShape(operations, trusted)) return undefined;
      const normalizedKeys: Record<string, unknown>[] = [];
      const parsedOperations: EngineOperation[] = [];
      for (let index = 0; index < operations.length; index += 1) {
        if (!trusted && !Object.hasOwn(operations, index)) return undefined;
        const entry = normalizeOperationForKey(operations[index], trusted);
        if (entry === undefined) return undefined;
        normalizedKeys.push(entry.key);
        parsedOperations.push(entry.operation);
      }
      return {
        key: canonicalHashOwned(normalizedKeys),
        operations: parsedOperations,
      };
    } catch {
      return undefined;
    }
  };

  return { operations: parseOperationsForKey };
}
