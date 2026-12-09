import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { Decimal } from 'decimal.js';
import { AxiomError } from '../model/errors.js';
import { isSafeInteger } from '../model/integer.js';
import type { DiagnosticCode } from '../model/types.js';
import {
  MAX_NESTING_DEPTH,
  closeList,
  describePrototype,
  emptyList,
  hasUnpairedSurrogate,
  objectShapeViolation,
  prototypeOf,
  setOwn,
  tooDeep,
} from './restricted.js';
import type { ContainerShape } from './restricted.js';

/**
 * Restricted canonical JSON, `spec/semantics/canonical-v1.md` section 1.
 *
 * The profile is closed: a value outside it is refused with the path and the class of
 * value found, never repaired. A silent coercion would produce a hash that no
 * independent implementation could reproduce.
 */

function refuse(path: string, kind: string, remedy: string): never {
  throw new AxiomError(
    'ENGINE_ERROR',
    `restricted JSON refuses ${kind}`,
    path,
    `restricted JSON refuses ${kind}; ${remedy}`,
  );
}

function refuseDepth(path: string): never {
  const kind = `nesting deeper than ${String(MAX_NESTING_DEPTH)} levels`;
  throw new AxiomError(
    'ENGINE_ERROR',
    `restricted JSON refuses ${kind}`,
    path,
    `restricted JSON refuses ${kind}; flatten the value so nesting stays within ${String(MAX_NESTING_DEPTH)} levels`,
  );
}

/** An own property that cannot be represented as a JSON member or a JSON element. */
function checkObjectShape(value: object, path: string): readonly string[] {
  const violation = objectShapeViolation(value);
  if (violation !== undefined)
    refuse(
      path,
      violation,
      'carry members as enumerable data under string names and without a callable toJSON; the profile admits data records only',
    );
  return Object.getOwnPropertyNames(value);
}

/**
 * A record to fill. A `plain` copy is an ordinary object, because the caller that stores it
 * reads it far more often than the walk writes it and `Object.create(null)` would leave it in
 * dictionary mode; `setOwn` makes that fill safe. A `shielded` record is the serialiser's
 * input and carries no prototype at all, so no inherited member can reach the serialiser.
 */
function emptyRecord(shape: ContainerShape): Record<string, unknown> {
  // `Object.create(null)` is the one expression the standard library types as `any`; the
  // assertion records the record it builds rather than widening the copy's type.
  return shape === 'shielded' ? (Object.create(null) as Record<string, unknown>) : {};
}

/** Whether the value wraps a primitive rather than carrying a plain record. */
function isBoxedPrimitive(value: object): boolean {
  return (
    value instanceof String ||
    value instanceof Number ||
    value instanceof Boolean ||
    value instanceof Symbol ||
    value instanceof BigInt
  );
}

function checkedString(value: string, path: string): string {
  // A lone surrogate has no UTF-8 encoding, so hashing it would hash replacement
  // characters and two distinct values would collide.
  if (hasUnpairedSurrogate(value))
    refuse(
      path,
      'a string with an unpaired surrogate',
      'state the string with paired surrogates or escape the lone unit; the profile admits only strings with UTF-8 form',
    );
  return value;
}

function isArrayValue(value: object): value is readonly unknown[] {
  return Array.isArray(value);
}

function ownValue(value: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor === undefined ? undefined : descriptor.value;
}

function copyArray(
  value: readonly unknown[],
  path: string,
  seen: Set<object>,
  depth: number,
  shape: ContainerShape,
): unknown[] {
  // The bound counts containers, so it is checked where one is opened. Counting values
  // instead would admit an empty innermost container the profile refuses.
  if (tooDeep(depth + 1)) refuseDepth(path);
  // An `Array` subclass carries a prototype whose behaviour a canonical form would not
  // preserve, so it is refused like any other non-plain object.
  if (Reflect.getPrototypeOf(value) !== Array.prototype)
    refuse(
      path,
      'an Array subclass',
      'use a plain array; the profile admits dense arrays with the ordinary prototype and no extra members',
    );
  const names = checkObjectShape(value, path);
  const copy = emptyList();
  for (let index = 0; index < value.length; index += 1) {
    const childPath = `${path}[${String(index)}]`;
    if (!Object.hasOwn(value, index))
      refuse(
        childPath,
        'a sparse array',
        'state every index from 0 to length minus 1; the profile admits dense arrays only',
      );
    copy[index] = copyValue(value[index], childPath, seen, depth + 1, shape);
  }
  if (names.length !== value.length + 1)
    refuse(
      path,
      'a non-index array property',
      'carry only indices and length on an array; the profile admits no extra array members',
    );
  closeList(copy, shape);
  return copy;
}

function copyRecord(
  value: object,
  path: string,
  seen: Set<object>,
  depth: number,
  shape: ContainerShape,
): Record<string, unknown> {
  if (tooDeep(depth + 1)) refuseDepth(path);
  if (value instanceof Decimal)
    refuse(
      path,
      'a Decimal instance',
      'carry a decimal as a string, such as "1.5"; the profile admits strings, not class instances',
    );
  if (isBoxedPrimitive(value))
    refuse(
      path,
      'a boxed primitive',
      'carry the primitive value itself; the profile admits strings, booleans and safe integers, not wrappers',
    );
  // Refuse a custom prototype before reading any of its property behaviour.
  const prototype = prototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    refuse(
      path,
      describePrototype(value),
      'use a plain object or one with no prototype; the profile admits records with Object.prototype or no prototype only',
    );
  }
  const copy = emptyRecord(shape);
  for (const key of checkObjectShape(value, path)) {
    const childPath = `${path}.${key}`;
    setOwn(
      copy,
      checkedString(key, childPath),
      copyValue(ownValue(value, key), childPath, seen, depth + 1, shape),
    );
  }
  return copy;
}

function copyValue(
  value: unknown,
  path: string,
  seen: Set<object>,
  depth: number,
  shape: ContainerShape,
): unknown {
  switch (typeof value) {
    case 'string':
      return checkedString(value, path);
    case 'boolean':
      return value;
    case 'number':
      if (Object.is(value, -0))
        refuse(
          path,
          'negative zero',
          'write 0 instead; the profile admits the integer 0, never negative zero',
        );
      if (!Number.isFinite(value))
        refuse(
          path,
          'NaN or Infinity',
          'state a safe integer or omit the member; the profile admits finite integers only',
        );
      if (!Number.isInteger(value)) {
        // The repair, not only the fact: a host that serialises a decimal as a JSON number hits
        // this on its first document, and the answer is to carry it as a string. The clause
        // stays in the message because the submission boundary reports the message verbatim;
        // the detail adds the admitted set beside it.
        refuse(
          path,
          'a non-integer number — carry a decimal as a string, such as "1.5"',
          'the profile admits safe integers, and decimal text only as strings',
        );
      }
      if (!isSafeInteger(value))
        refuse(
          path,
          'an unsafe integer',
          'keep the integer inside -(2^53 - 1)..(2^53 - 1); the profile admits safe integers only',
        );
      return value;
    case 'bigint':
      return refuse(
        path,
        'BigInt',
        'carry the value as a string or a safe integer; the profile admits no BigInt values',
      );
    case 'undefined':
      return refuse(
        path,
        'undefined',
        'omit the member or state null; the profile admits null, never undefined',
      );
    case 'function':
      return refuse(
        path,
        'a function',
        'omit the member; the profile admits data only, never functions',
      );
    case 'symbol':
      return refuse(
        path,
        'a symbol',
        'use a string instead; the profile admits strings, never symbols',
      );
    case 'object': {
      if (value === null) return null;
      if (seen.has(value))
        refuse(
          path,
          'a cycle',
          'repeat the shared subtree at each place or omit the repeated member; the profile admits trees, never cycles',
        );
      // One ancestor set with backtracking: copying the set per node would make the walk
      // O(nodes x depth) and allocate a set at every level of a nested record.
      seen.add(value);
      const copy = isArrayValue(value)
        ? copyArray(value, path, seen, depth, shape)
        : copyRecord(value, path, seen, depth, shape);
      seen.delete(value);
      return copy;
    }
  }
}

/**
 * A canonical plain copy of `value`: every profile violation is refused with the path and
 * the offending class of value, and the copy is a plain
 * tree that hashing and reporting can consume without a second walk. Callers that read
 * untrusted values use this as the single implementation of the restricted profile.
 */
export function copyRestricted(value: unknown, path = '$'): unknown {
  return copyValue(value, path, new Set(), 0, 'plain');
}

/**
 * The copy the serialiser is handed: the same tree, built on containers with no prototype.
 *
 * The serialiser below reads only own members and array indices, so a host that assigned
 * `Object.prototype.toJSON`, `Array.prototype.toJSON` or any other inherited name cannot
 * replace a container in the document: records carry no prototype at all, and an array is read
 * by index and `length`, so nothing on its prototype contributes to the text. The bytes the
 * engine commits to are a function of the copied data alone. The copy a caller receives keeps
 * its ordinary prototypes, because it is a value rather than a serialisation input.
 */
function shieldedCopy(value: unknown): unknown {
  return copyValue(value, '$', new Set(), 0, 'shielded');
}

/**
 * RFC 8785 text for one shielded value, or `undefined` for a value with no JSON form.
 *
 * The tree the copy built is already restricted: `null`, booleans, safe integers, strings with
 * no unpaired surrogate, dense arrays and records with own enumerable members. So the
 * serializer can be small and total over that tree, and — this is the point — it never reads a
 * prototype method: array elements are read by index, record members by `Object.keys`, and
 * strings and numbers by the platform's JSON-safe spellings.
 *
 * This is hand-rolled for two constraints the adopted `canonicalize` library could not meet.
 * Its 5.x line calls `String.prototype.isWellFormed`, an ES2024 method the ES2023 / Hermes V1
 * target does not provide. Its 4.x line reads `toJSON` through the prototype chain and calls
 * `Array.prototype.map`, so an inherited name on a container — the exact ambient dependence the
 * shielded copy exists to exclude — could decide the bytes. A hard floor and the shield are both
 * non-negotiable, so the serializer lives here and the dependency is gone; `canonical.test.ts`
 * pins the bytes from vectors the serializer did not produce.
 *
 * A number is written with `String`, which is the same ECMAScript number-to-string RFC 8785
 * names; every non-integer, unsafe integer, `-0`, NaN and infinity was refused by the copy.
 * A string is written with `JSON.stringify`, which is the RFC's own quote rule and escapes
 * control characters without escaping non-ASCII. `Object.keys(...).sort()` orders by UTF-16
 * code unit, the order JCS requires, and the copy has already refused a non-index array
 * property and a sparse array.
 */
function serializeShielded(value: unknown, path: string): string | undefined {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'number':
      return String(value);
    case 'boolean':
      return value ? 'true' : 'false';
    case 'object':
      return isArrayValue(value) ? serializeList(value, path) : serializeRecord(value, path);
    default:
      // A value the trusted copy passed through unchanged: no JSON form, refused by the
      // caller with the path that reached it.
      return undefined;
  }
}

function serializeList(items: readonly unknown[], path: string): string | undefined {
  let text = '[';
  for (let index = 0; index < items.length; index += 1) {
    if (index > 0) text += ',';
    const at = `${path}[${String(index)}]`;
    const element = serializeShielded(items[index], at);
    if (element === undefined) throw brokenPromise(at, items[index]);
    text += element;
  }
  return `${text}]`;
}

function serializeRecord(record: object, path: string): string | undefined {
  const names = Object.keys(record).sort();
  let text = '{';
  let first = true;
  for (const name of names) {
    const member: unknown = Reflect.get(record, name);
    const at = `${path}.${name}`;
    const spelled = serializeShielded(member, at);
    if (spelled === undefined) throw brokenPromise(at, member);
    text += first ? '' : ',';
    first = false;
    text += JSON.stringify(name);
    text += ':';
    text += spelled;
  }
  return `${text}}`;
}

/** The class of an owned value with no JSON form, named without quoting the value. */
function refusedKind(value: unknown): string {
  switch (typeof value) {
    case 'undefined':
      return 'undefined';
    case 'function':
      return 'a function';
    case 'symbol':
      return 'a symbol';
    case 'bigint':
      return 'a BigInt value';
    case 'object':
      return 'an unserializable object';
    default:
      return `type ${typeof value}`;
  }
}

/**
 * A nested value with no JSON form. The owned entry's promise is broken here: the refusal
 * names the member path that carried the value and the class the caller promised never to
 * hold, so a host finds the member that broke the promise instead of searching from `$`.
 */
function brokenPromise(path: string, value: unknown): AxiomError {
  return new AxiomError(
    'ENGINE_ERROR',
    `owned value carries ${refusedKind(value)}, which has no canonical form; the caller promised canonical wire values only`,
    path,
  );
}

/**
 * The restricted canonicalisations this process has performed.
 *
 * A measurement hook, never an input: no decision reads it. It exists so a benchmark can state
 * the canonical work one evaluation performs — and fail a count gate when a cache regresses —
 * instead of asserting a wall-clock duration, which is not a property of the code. Its reader is
 * published on `@azx-pbc/axiom-runtime/testing`; the host doors state no counter.
 */
let canonicalisationCount = 0;

/** The number of restricted canonicalisations since the process started. */
export function restrictedCanonicalizations(): number {
  return canonicalisationCount;
}

/**
 * RFC 8785 text for a value that already satisfies the restricted profile, or a
 * refusal naming the path and the offending class of value.
 */
export function canonicalizeRestricted(value: unknown): string {
  const text = serializeShielded(shieldedCopy(value), '$');
  if (text === undefined) {
    throw brokenPromise('$', value);
  }
  canonicalisationCount += 1;
  return text;
}

/** Structured refusal returned by {@link tryCanonicalizeRestricted}. */
export interface CanonicalizeRestrictedRefusal {
  readonly code: DiagnosticCode;
  readonly path: string;
  readonly detail: string;
}

/** Result of canonicalising a value under the restricted profile without throwing. */
export type CanonicalizeRestrictedResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly refusal: CanonicalizeRestrictedRefusal };

/**
 * Non-throwing restricted RFC 8785 canonicaliser. Returns `{ ok: true, text }` on success or
 * `{ ok: false, refusal }` preserving `AxiomError.detail` (including the profile remedy).
 */
export function tryCanonicalizeRestricted(value: unknown): CanonicalizeRestrictedResult {
  try {
    return { ok: true, text: canonicalizeRestricted(value) };
  } catch (error) {
    if (error instanceof AxiomError) {
      return {
        ok: false,
        refusal: {
          code: error.code,
          path: error.path,
          detail: error.detail,
        },
      };
    }
    throw error;
  }
}

/**
 * RFC 8785 text for a value the engine itself built.
 *
 * This is the trusted entry, and `canonicalizeRestricted` above stays the profile's only
 * parser and validator: the caller promises the work is already done.
 *
 * The caller promises all of:
 *
 * - every leaf is a canonical wire value — no `undefined`, no `-0`, no NaN, no non-integer
 *   or unsafe integer, no `BigInt`, no function, no symbol;
 * - every object is a plain object carrying only enumerable own data members, so no
 *   accessor, no symbol key, no callable `toJSON`, no class instance, no `Decimal`;
 * - every array is dense and carries no property other than its indices and `length`;
 * - the tree is acyclic;
 * - no string or member name holds an unpaired surrogate.
 *
 * Each promise is kept by a different authority before a report is assembled: the wire
 * reader copies and validates every record value it hands out, a writer's result is
 * rendered against its target declaration before the overlay holds it, and the artifact's
 * own identifiers were checked by the compiler. `test/fuzz/restricted-json.test.ts` proves the
 * bytes are the ones `canonicalizeRestricted` produces for every generated wire value, and
 * `test/corpus/vector-parity.test.ts` proves them against the shipped vectors.
 */
export function canonicalizeOwned(value: unknown): string {
  // One RFC 8785 implementation serves both entries, so the trusted path cannot drift from
  // the untrusted one, and both hand it a shielded copy. This entry skips the profile's
  // *checks*, which the promise above has already discharged — not the shield.
  const text = serializeShielded(shieldedOwnedCopy(value), '$');
  // `undefined` is the one input the trusted copy passes through unchanged, and a promise that
  // was broken is refused at the member path that carried it rather than at no place at all.
  if (text === undefined) {
    throw brokenPromise('$', value);
  }
  return text;
}

/**
 * The serialiser input for a value the engine owns: the same tree on prototype-less
 * containers, copied without the profile's checks that `canonicalizeOwned`'s caller has
 * already discharged.
 *
 * It still copies for the reason `shieldedCopy` states: a host-installed
 * `Object.prototype.toJSON` (or any other inherited name) must not decide a report's bytes, so
 * an uncopied report body would serialise to whatever that member returned, and two different
 * bodies would seal with one `reportHash`.
 *
 * Own enumerable members are the only ones visited (`Object.keys`), and each is read after
 * its own key is in hand, so an inherited member is never reached and the promise above
 * already excludes an accessor.
 */
function shieldedOwnedCopy(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (isArrayValue(value)) {
    const items = emptyList();
    for (let index = 0; index < value.length; index += 1) {
      items[index] = shieldedOwnedCopy(value[index]);
    }
    return items;
  }
  // An engine value with own enumerable members is a record, and each read below is by that
  // own key, so no inherited member is reached.
  const record = value as Record<string, unknown>;
  const copy = emptyRecord('shielded');
  for (const key of Object.keys(record)) {
    setOwn(copy, key, shieldedOwnedCopy(record[key]));
  }
  return copy;
}

/**
 * Encodes a UTF-16 string into UTF-8 bytes per RFC 3629 without reading a platform `TextEncoder`.
 *
 * Callers validate surrogate pairing before invoking this helper; if an unpaired surrogate still
 * reaches it, U+FFFD is emitted to match RFC 3629. Two passes avoid over-allocating or copying
 * buffers, and pure-ASCII strings take a direct single-byte loop.
 */
function encodeUtf8(text: string): Uint8Array {
  const length = text.length;
  let byteLength = 0;
  for (let index = 0; index < length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit < 0x80) {
      byteLength += 1;
    } else if (unit < 0x800) {
      byteLength += 2;
    } else if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = index + 1 < length ? text.charCodeAt(index + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        byteLength += 4;
        index += 1;
      } else {
        byteLength += 3;
      }
    } else {
      byteLength += 3;
    }
  }
  const out = new Uint8Array(byteLength);
  // Every non-ASCII code unit adds at least one extra byte, so equality proves pure ASCII.
  if (byteLength === length) {
    for (let index = 0; index < length; index += 1) {
      out[index] = text.charCodeAt(index);
    }
    return out;
  }
  let offset = 0;
  for (let index = 0; index < length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit < 0x80) {
      out[offset] = unit;
      offset += 1;
    } else if (unit < 0x800) {
      out[offset] = 0xc0 | (unit >> 6);
      out[offset + 1] = 0x80 | (unit & 0x3f);
      offset += 2;
    } else if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = index + 1 < length ? text.charCodeAt(index + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        const codePoint = 0x10000 + ((unit - 0xd800) << 10) + (next - 0xdc00);
        out[offset] = 0xf0 | (codePoint >> 18);
        out[offset + 1] = 0x80 | ((codePoint >> 12) & 0x3f);
        out[offset + 2] = 0x80 | ((codePoint >> 6) & 0x3f);
        out[offset + 3] = 0x80 | (codePoint & 0x3f);
        offset += 4;
        index += 1;
      } else {
        out[offset] = 0xef;
        out[offset + 1] = 0xbf;
        out[offset + 2] = 0xbd;
        offset += 3;
      }
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      out[offset] = 0xef;
      out[offset + 1] = 0xbf;
      out[offset + 2] = 0xbd;
      offset += 3;
    } else {
      out[offset] = 0xe0 | (unit >> 12);
      out[offset + 1] = 0x80 | ((unit >> 6) & 0x3f);
      out[offset + 2] = 0x80 | (unit & 0x3f);
      offset += 3;
    }
  }
  return out;
}

/** Lower-case hexadecimal SHA-256 of raw bytes. */
export function sha256HexOfBytes(bytes: Uint8Array): string {
  return bytesToHex(sha256(bytes));
}

/**
 * Lower-case hexadecimal SHA-256 of `text`'s UTF-8 bytes. A lone surrogate has no UTF-8
 * encoding — the encoder would substitute a replacement character, making two distinct
 * strings hash alike — so it is refused rather than encoded.
 */
export function sha256Hex(text: string): string {
  if (hasUnpairedSurrogate(text)) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'a string with an unpaired surrogate has no UTF-8 form',
      '',
      'a string with an unpaired surrogate has no UTF-8 form; pair the surrogate or escape the unit so the text has UTF-8 form',
    );
  }
  return sha256HexOfBytes(encodeUtf8(text));
}

/**
 * The UTF-8 bytes of a string, for a caller holding text and a byte contract.
 *
 * `verifyArtifactHash` checks bytes, and a client's only copy of an artifact is usually text.
 * The runtime ships its own encoder rather than reading a platform `TextEncoder`, because the
 * Hermes build the bindings target is not required to provide one.
 */
export function utf8BytesOf(text: string): Uint8Array {
  if (hasUnpairedSurrogate(text)) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'a string with an unpaired surrogate has no UTF-8 form',
      '',
      'a string with an unpaired surrogate has no UTF-8 form; pair the surrogate or escape the unit so the text has UTF-8 form',
    );
  }
  return encodeUtf8(text);
}

/**
 * Lower-case hexadecimal SHA-256 of a value's restricted canonical form.
 *
 * The encoding reads the text directly rather than through `sha256Hex`, which scans for an
 * unpaired surrogate: `canonicalizeRestricted` refused one at every string leaf and every member
 * name (`checkedString`) before the text existed, so the scan would re-walk text the copy just
 * proved clean. The refusal path is unchanged — a value carrying one never reaches this line —
 * and `canonicalHashOwned` hashes its text the same way for the same reason. `sha256Hex` stays
 * the entry for text a caller has not already held to the profile.
 */
export function canonicalHash(value: unknown): string {
  return sha256HexOfBytes(encodeUtf8(canonicalizeRestricted(value)));
}

/**
 * Lower-case hexadecimal SHA-256 of an owned value's canonical form, for a value that keeps
 * every promise `canonicalizeOwned` states.
 *
 * `sha256Hex` scans the text for an unpaired surrogate because the UTF-8 encoder would
 * substitute a replacement character and two distinct values would hash alike. An owned
 * value has no such string — the wire reader refuses one at the boundary — so the scan is
 * a second walk over bytes that were just checked, and this entry hashes them directly.
 */
export function canonicalHashOwned(value: unknown): string {
  return sha256HexOfBytes(encodeUtf8(canonicalizeOwned(value)));
}

export { parseRestrictedJson, tryParseRestrictedJson } from './restricted-json.js';
export type { ParseRestrictedJsonResult, RestrictedJsonRefusal } from './restricted-json.js';
export * from './restricted-value.js';
