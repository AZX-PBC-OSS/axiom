import { canonicalizeRestricted, copyRestricted } from '../canonical/jcs.js';
import {
  objectShapeViolation,
  hasUnpairedSurrogate,
  prototypeOf,
  setOwn,
} from '../canonical/restricted.js';
import {
  asDecimalString,
  asWireDecimalString,
  canonicalizeDecimalText,
  compareDecimalTexts,
} from '../expr/decimal.js';
import { isCanonicalInstant, parseInstant } from '../expr/instant.js';
import { toMoneyValue } from '../expr/money.js';
import { toWireQuantityValue } from '../expr/quantity.js';
import { parsePlainDate, parseWirePlainDate, tryParsePlainDate } from '../expr/plain-date.js';
import { parseClockTime } from './time.js';
import { toDurationValue } from './duration.js';
import { intrinsicMembers, isIntrinsicPrimitive } from './intrinsic.js';
import { INTRINSIC_MEMBERS } from './members.generated.js';
import { AxiomError, LateBoundTypeMismatch } from './errors.js';
import type { BoundaryRefusal } from './errors.js';
import { isRecord, ownDataValue } from './guards.js';
import {
  contextDeclarationProblem,
  formatContextDeclarationProblem,
} from './context-declaration.js';
import {
  declaredContextKeys,
  reservedContextDetail,
  undeclaredContextDetail,
} from './context-roots.js';
import { isSafeInteger } from './integer.js';
import { valueDomainOf } from './domain.js';
import type { ValueDomain } from './domain.js';
import { ARTIFACT_ROOT_MEMBERS } from './artifact-members.js';
import { compositionMemberOutside, isCompositionReport } from './composition.js';
import { AXIOM_VERSION, compareVersions, isVersionText } from '../version.js';
import type { AccessEntry, EvaluationEnv, EvaluationInput, SubmissionAuthority } from './access.js';
import { asAccessVersion, toAccessOverlay } from './access.js';
import { evaluationInputOf, parsedAccessOf } from './input.js';
import type { CompiledSchema } from './schema.js';
import type {
  CompiledField,
  CoordinateValue,
  DatasetColumn,
  FieldRef,
  GateOverride,
  ItemPrimitive,
  LookupPort,
  Primitive,
  TimeslotValue,
  WireRecord,
  WireValue,
} from './types.js';
import {
  CODE_PATTERN,
  COUNTRY_CODE_PATTERN,
  IDENTIFIER_PATTERN,
  isReservedContextRoot,
  isTier,
  MIME_TYPE_PATTERN,
  SHA256_HEX_PATTERN,
  TIERS,
} from './types.js';

/** The tier names as one refusal states them, derived from the vocabulary tuple. */
const TIER_CHOICES = TIERS.map((tier) => `"${tier}"`).join(' or ');

/**
 * Reading an untrusted value into the canonical wire domain.
 *
 * Every value the engine reads from a caller passes through here before it reaches an
 * expression, a report or a hash. Two layers run in order: the restricted canonical
 * profile (`copyRestricted`) refuses anything that could not be hashed reproducibly,
 * and the declared primitive refuses a value of the wrong shape or domain. A value is
 * never repaired, so a stored value and the value the engine reports are one value.
 */

/** What a value is read against: a declared primitive and, for containers, its members. */
export interface WireDeclaration {
  readonly primitive: Primitive;
  /**
   * The declared money domain, `MODEL-2.1.15`. Present together on a `money` declaration and
   * absent otherwise; a value that disagrees with it is refused at the value's own path rather
   * than coerced to either side.
   */
  readonly currency?: string | undefined;
  readonly scale?: number | undefined;
  /**
   * The declared unit domain of a `quantity` field or item, `MODEL-2.1.21`. Present on a
   * quantity declaration and absent otherwise; a value whose `unit` is not a member is
   * refused at the value's path rather than converted to one.
   */
  readonly units?: readonly string[] | undefined;
  /**
   * The declared unit of a `duration` declaration, `MODEL-2.1.24`. Present on a duration field
   * or item and absent otherwise; a value whose `unit` disagrees is refused rather than
   * converted.
   */
  readonly unit?: string | undefined;
  /**
   * Declared members of a `record`, or of an `array`'s record items. Absent means the
   * container is not closed by the artifact — a record-typed context root, for example — so the
   * host supplies a whole object whose members `checkOpenRecordMembers` holds to the published
   * wire contract's member-name grammar.
   */
  readonly fields?: readonly CompiledField[] | undefined;
  /**
   * The item domain of a scalar or attachment array. Absent on a record array, whose items
   * are read through `fields`, so one container never states two item shapes.
   */
  readonly items?:
    | {
        readonly primitive: ItemPrimitive;
        readonly currency?: string | undefined;
        readonly scale?: number | undefined;
        readonly units?: readonly string[] | undefined;
        readonly unit?: string | undefined;
      }
    | undefined;
  /**
   * Whether the array's identity is its canonical item value rather than a declared or
   * host-assigned key. Such an array holds each value at most once, because
   * two equal items would be one identity.
   */
  readonly valueIdentity?: true | undefined;
}

function refuse(path: string, message: string): never {
  throw new AxiomError('ENGINE_ERROR', message, path);
}

/**
 * The reader's declaration of one value domain.
 *
 * The domain is already the one derivation the compiler types and the reader validates
 * (`model/domain.ts`), so this only narrows it into the `WireDeclaration` shape. A duration's
 * unit arrives as `minutes` when the declaration omitted it, and a quantity's scale as `0`,
 * because `valueDomainOf` applies the reader's defaults rather than leaving them to each call.
 */
export function wireDeclarationOfDomain(domain: ValueDomain): WireDeclaration {
  return {
    primitive: domain.primitive,
    ...(domain.currency === undefined ? {} : { currency: domain.currency }),
    ...(domain.scale === undefined ? {} : { scale: domain.scale }),
    ...(domain.units === undefined ? {} : { units: domain.units }),
    ...(domain.unit === undefined ? {} : { unit: domain.unit }),
    ...(domain.fields === undefined ? {} : { fields: domain.fields }),
    ...(domain.items === undefined
      ? {}
      : {
          items: {
            primitive: domain.items.primitive,
            ...(domain.items.currency === undefined ? {} : { currency: domain.items.currency }),
            ...(domain.items.scale === undefined ? {} : { scale: domain.items.scale }),
            ...(domain.items.units === undefined ? {} : { units: domain.items.units }),
            ...(domain.items.unit === undefined ? {} : { unit: domain.items.unit }),
          },
        }),
  };
}

/**
 * The declaration a value of `field` is read against.
 *
 * A record's members come from its nested `fields`; a scalar array's item domain comes from
 * `items`. Both the type checker and the reader reach this one derivation, so a declaration
 * the compiler types is the declaration the boundary validates.
 */
export function wireDeclarationOf(field: CompiledField): WireDeclaration {
  const declaration = wireDeclarationOfDomain(valueDomainOf(field));
  // An item domain with no declared key is the array's identity: the canonical item value.
  return field.items === undefined || field.rowKey !== undefined
    ? declaration
    : { ...declaration, valueIdentity: true };
}

/**
 * The declaration a dataset column's values are read against, `[DATA-1.2.2]`.
 *
 * A column states the same domain members a field does: a `quantity` column may declare the
 * `units` it admits and the fractional `scale` its values are held to. This is the one
 * derivation the installer and the dataset compiler read, so a cell the compiler admits is a
 * cell the store installs. A column of another primitive carries none of them.
 */
export function wireDeclarationOfColumn(column: DatasetColumn): WireDeclaration {
  return wireDeclarationOfDomain({
    primitive: column.primitive,
    ...(column.units === undefined ? {} : { units: column.units }),
    ...(column.scale === undefined ? {} : { scale: column.scale }),
  });
}

/**
 * How a read descends one level into a value.
 *
 * A record's own member comes from its declaration; an intrinsic value's member comes from the
 * registry generated out of the published metaschema (`model/intrinsic.ts`). Both the static
 * checker and the reader descend with this one function, so the member a document type-checks is
 * the member a value is read as.
 * A primitive with neither has no member, which is what makes an undeclared member read a
 * compile error rather than an absent value.
 */
export function memberOf(field: CompiledField, member: string): CompiledField | undefined {
  const members =
    field.fields ??
    intrinsicMembers(field.primitive) ??
    // A value read through a comprehension binder is declared on the array's *element*:
    // `r.minor` over `f_prices` is attributed to `f_prices.minor`, and `walkFieldPath`
    // resolves that declaration here so the binder keeps the element member's declared
    // domain. No source path may descend an array — the compiler refuses that before it asks
    // this function (`EXPR-3.1.3`) — so this arm answers the binder's declaration, never a
    // readable array path.
    (field.primitive === 'array' && field.items !== undefined
      ? intrinsicMembers(field.items.primitive)
      : undefined) ??
    [];
  return members.find((candidate) => candidate.fieldId === member);
}

function expectText(value: unknown, path: string, what: string): string {
  if (typeof value !== 'string') refuse(path, `${what} must be text`);
  return value;
}

function expectRecord(value: unknown, path: string, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    refuse(path, `${what} must be an object`);
  }
  return value as Record<string, unknown>;
}

/** Refuses an undeclared member and a missing required one: both shapes are closed. */
function checkMembers(
  value: Record<string, unknown>,
  path: string,
  required: readonly string[],
  optional: readonly string[],
): void {
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) {
      refuse(path, `undeclared member ${JSON.stringify(key)}`);
    }
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) refuse(path, `missing required member ${JSON.stringify(key)}`);
  }
}

function checkIdentifier(value: unknown, path: string, what: string): string {
  const text = expectText(value, path, what);
  if (!IDENTIFIER_PATTERN.test(text)) refuse(path, `${what} must be a lower-case identifier`);
  return text;
}

function checkCode(value: unknown, path: string, what: string): string {
  const text = expectText(value, path, what);
  if (!CODE_PATTERN.test(text)) refuse(path, `${what} must be an upper-case code`);
  return text;
}

function checkGeo(value: unknown, path: string): void {
  const geo = expectRecord(value, path, 'media_ref.geo');
  checkMembers(geo, path, ['lat', 'lon', 'accuracyM'], []);
  for (const key of ['lat', 'lon', 'accuracyM']) {
    asWireDecimalString(expectText(geo[key], `${path}.${key}`, `geo.${key}`), `${path}.${key}`);
  }
}

/** The closed `media_ref` shape. */
function checkMediaRef(value: unknown, path: string): WireValue {
  const media = expectRecord(value, path, 'media_ref');
  checkMembers(
    media,
    path,
    ['id', 'sha256', 'mime', 'byteSize', 'tags', 'status'],
    ['capturedAt', 'geo', 'source'],
  );
  checkIdentifier(media['id'], `${path}.id`, 'media_ref.id');
  const sha256 = expectText(media['sha256'], `${path}.sha256`, 'media_ref.sha256');
  if (!SHA256_HEX_PATTERN.test(sha256)) refuse(`${path}.sha256`, 'sha256 must be lower-case hex');
  const mime = expectText(media['mime'], `${path}.mime`, 'media_ref.mime');
  if (!MIME_TYPE_PATTERN.test(mime)) refuse(`${path}.mime`, 'mime must be a media type');
  const byteSize = media['byteSize'];
  if (typeof byteSize !== 'number' || !Number.isSafeInteger(byteSize) || byteSize < 0) {
    refuse(`${path}.byteSize`, 'byteSize must be a non-negative integer');
  }
  if (media['capturedAt'] !== undefined) {
    parseInstant(
      expectText(media['capturedAt'], `${path}.capturedAt`, 'capturedAt'),
      `${path}.capturedAt`,
    );
  }
  if (media['geo'] !== undefined) checkGeo(media['geo'], `${path}.geo`);
  if (media['source'] !== undefined) checkCode(media['source'], `${path}.source`, 'source');
  checkCode(media['status'], `${path}.status`, 'status');
  const tags = media['tags'];
  if (!Array.isArray(tags)) refuse(`${path}.tags`, 'tags must be a list');
  const seen = new Set<string>();
  tags.forEach((tag: unknown, index: number) => {
    const text = expectText(tag, `${path}.tags[${String(index)}]`, 'tag');
    if (text === '') refuse(`${path}.tags[${String(index)}]`, 'tag must not be empty');
    if (seen.has(text)) refuse(`${path}.tags[${String(index)}]`, 'tags must be distinct');
    seen.add(text);
  });
  return media as WireRecord;
}

const SIGNATURE_MEMBERS = [
  'id',
  'mediaRefId',
  'signerRole',
  'signedAt',
  'schemaVersion',
  'coveredTargets',
  'dataHash',
  'status',
] as const;

/** The closed `signature_ref` shape. */
function checkSignatureRef(value: unknown, path: string): WireValue {
  const signature = expectRecord(value, path, 'signature_ref');
  checkMembers(signature, path, SIGNATURE_MEMBERS, []);
  checkIdentifier(signature['id'], `${path}.id`, 'signature_ref.id');
  checkIdentifier(signature['mediaRefId'], `${path}.mediaRefId`, 'signature_ref.mediaRefId');
  checkCode(signature['signerRole'], `${path}.signerRole`, 'signerRole');
  parseInstant(
    expectText(signature['signedAt'], `${path}.signedAt`, 'signedAt'),
    `${path}.signedAt`,
  );
  const schemaVersion = signature['schemaVersion'];
  if (
    typeof schemaVersion !== 'number' ||
    !Number.isSafeInteger(schemaVersion) ||
    schemaVersion < 1
  ) {
    refuse(`${path}.schemaVersion`, 'schemaVersion must be a positive integer');
  }
  const dataHash = expectText(signature['dataHash'], `${path}.dataHash`, 'signature_ref.dataHash');
  if (!SHA256_HEX_PATTERN.test(dataHash))
    refuse(`${path}.dataHash`, 'dataHash must be lower-case hex');
  checkCode(signature['status'], `${path}.status`, 'status');
  const targets = signature['coveredTargets'];
  validateCoveredTargets(targets, `${path}.coveredTargets`);
  return signature as WireRecord;
}

/** Validates a `signature_ref.coveredTargets` array against the closed `coveredTarget` shape. */
function validateCoveredTargets(targets: unknown, path: string): WireValue {
  if (!Array.isArray(targets) || targets.length === 0) {
    refuse(path, 'a signature must cover at least one target');
  }
  targets.forEach((target: unknown, index: number) => {
    const at = `${path}[${String(index)}]`;
    const ref = expectRecord(target, at, 'covered target');
    checkMembers(ref, at, ['fieldId'], ['rowKey']);
    checkIdentifier(ref['fieldId'], `${at}.fieldId`, 'coveredTarget.fieldId');
    checkRowKey(ref['rowKey'], `${at}.rowKey`);
  });
  return targets as WireValue;
}

/** Copies and validates a `signature_ref.coveredTargets` member value read through a path. */
export function toCoveredTargetsWireValue(value: unknown, path: string): WireValue {
  const copied = copyRestricted(value, path);
  if (copied === null) return null;
  return validateCoveredTargets(copied, path);
}

/**
 * The four members a `timeslot` carries, stated once for the reader and the guard below.
 *
 * `localDate` is the service-local civil date the host committed to, which need not be the UTC
 * date of `start`: a window that crosses midnight in the service's zone is one night, not a
 * malformed slot.
 */
const TIMESLOT_MEMBERS = ['slotId', 'localDate', 'start', 'end'] as const;

/** The closed `timeslot` shape, including the `start < end` clause. */
function checkTimeslot(value: unknown, path: string): WireValue {
  const slot = expectRecord(value, path, 'timeslot');
  checkMembers(slot, path, TIMESLOT_MEMBERS, []);
  const slotId = expectText(slot['slotId'], `${path}.slotId`, 'timeslot.slotId');
  if (slotId === '') refuse(`${path}.slotId`, 'timeslot.slotId must not be empty');
  parseWirePlainDate(
    expectText(slot['localDate'], `${path}.localDate`, 'timeslot.localDate'),
    `${path}.localDate`,
  );
  const start = parseInstant(
    expectText(slot['start'], `${path}.start`, 'timeslot.start'),
    `${path}.start`,
  );
  const end = parseInstant(expectText(slot['end'], `${path}.end`, 'timeslot.end'), `${path}.end`);
  // A canonical instant is fixed-width UTC text, so the lexical order is the chronological
  // order and the range needs no timezone database to decide.
  if (start >= end) refuse(`${path}.start`, 'timeslot.start must be before timeslot.end');
  return slot as WireRecord;
}

/**
 * Whether `value` is the canonical `timeslot` record `toWireValue` admits, decided without throwing.
 *
 * A renderer asks this of every untyped value it paints, including scalars, records and row arrays,
 * so the refusal path cannot be the only statement of the shape: constructing an `AxiomError` to answer
 * "no" would make the common answer the expensive one, and validating the value at the boundary
 * would copy a tree the caller only wants a verdict about. The same questions `checkTimeslot` asks
 * are asked here as a decision, so a value this accepts is a value the boundary accepts.
 *
 * The plain-object check and the restricted profile's own object rule run before any member is
 * read: an accessor's getter is code the caller wrote, and a guard that invoked one would let the
 * value decide whether it is a value. `null` is not a slot here even though the wire reads it as
 * the empty `timeslot`, because a caller asking this question holds a record it means to paint.
 */
export function isTimeslotValue(value: unknown): value is TimeslotValue {
  try {
    if (!isRecord(value)) return false;
    const prototype = prototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return false;
    if (objectShapeViolation(value) !== undefined) return false;
    // The profile above proved every own member is enumerable data, so the four keys it names are
    // the whole record: an extra, missing or hidden member cannot pass both clauses.
    if (Object.keys(value).length !== TIMESLOT_MEMBERS.length) return false;
    for (const member of TIMESLOT_MEMBERS) {
      if (!Object.hasOwn(value, member)) return false;
    }
    const slotId = value['slotId'];
    if (typeof slotId !== 'string' || slotId === '' || hasUnpairedSurrogate(slotId)) return false;
    const localDate = value['localDate'];
    if (typeof localDate !== 'string' || tryParsePlainDate(localDate) === undefined) return false;
    const start = value['start'];
    if (typeof start !== 'string' || !isCanonicalInstant(start)) return false;
    const end = value['end'];
    if (typeof end !== 'string' || !isCanonicalInstant(end)) return false;
    return start < end;
  } catch {
    // A Proxy or exotic host object can throw from a reflection trap; it is not a canonical record.
    return false;
  }
}

/**
 * The closed `duration` shape checked against the declared unit, `MODEL-2.1.24`.
 *
 * The amount and unit rules are `toDurationValue`'s, so the wire path is the declaration check
 * rather than a second shape walk. When the declaration states a unit it is the value's unit: a
 * different one is refused, never converted.
 */
function checkDuration(value: unknown, path: string, declaration: WireDeclaration): WireValue {
  const duration = toDurationValue(value, path);
  if (declaration.unit !== undefined && declaration.unit !== duration.unit) {
    refuse(
      `${path}.unit`,
      `duration unit ${duration.unit} disagrees with the declared ${declaration.unit}; v1 defines no unit conversion`,
    );
  }
  return { amount: duration.amount, unit: duration.unit };
}

/** One present address member: text, and non-empty because the shape states a line. */
function addressMember(address: Record<string, unknown>, path: string, member: string): void {
  const text = expectText(address[member], `${path}.${member}`, `address.${member}`);
  if (text === '') refuse(`${path}.${member}`, `address.${member} must not be empty`);
}

/**
 * The closed `address` shape, `MODEL-2.1.25`.
 *
 * Structural only: `line1`, `city` and `country` are required and `line2`, `region` and
 * `postalCode` are optional, and `country` is an upper-case ISO alpha-2 code. A stated postal code
 * must be non-empty because an empty string is a value the host did not supply; a country that
 * issues none omits the member. Axiom validates no world postal format and no subdivision
 * vocabulary; the host does.
 */
function checkAddress(value: unknown, path: string): WireValue {
  const address = expectRecord(value, path, 'address');
  checkMembers(address, path, ['line1', 'city', 'country'], ['line2', 'region', 'postalCode']);
  for (const member of ['line1', 'line2', 'city', 'region', 'postalCode'] as const) {
    if (address[member] === undefined) continue;
    addressMember(address, path, member);
  }
  const country = expectText(address['country'], `${path}.country`, 'address.country');
  if (!COUNTRY_CODE_PATTERN.test(country)) {
    refuse(`${path}.country`, 'address.country must be an upper-case ISO alpha-2 code');
  }
  return address as WireRecord;
}

/** One coordinate member as canonical decimal text, range-checked against `low`/`high`. */
function coordinateMember(
  coordinate: Record<string, unknown>,
  path: string,
  member: string,
  low: string,
  high: string,
): void {
  const text = asWireDecimalString(
    expectText(coordinate[member], `${path}.${member}`, `coordinate.${member}`),
    `${path}.${member}`,
  );
  if (compareDecimalTexts(text, asDecimalString(low), `${path}.${member}`) < 0) {
    refuse(`${path}.${member}`, `coordinate.${member} must be at least ${low}`);
  }
  if (compareDecimalTexts(text, asDecimalString(high), `${path}.${member}`) > 0) {
    refuse(`${path}.${member}`, `coordinate.${member} must be at most ${high}`);
  }
}

/**
 * The closed `coordinate` shape, `MODEL-2.1.26`.
 *
 * Latitude and longitude are canonical decimal text in their geographic ranges; `accuracy` is an
 * optional non-negative radius in metres. v1 computes no distance and resolves no place from a
 * coordinate, and a coordinate is not a media capture's `geo` member.
 */
function checkCoordinate(value: unknown, path: string): WireValue {
  const coordinate = expectRecord(value, path, 'coordinate');
  checkMembers(coordinate, path, ['latitude', 'longitude'], ['accuracy']);
  coordinateMember(coordinate, path, 'latitude', '-90', '90');
  coordinateMember(coordinate, path, 'longitude', '-180', '180');
  const rawAccuracy = Object.hasOwn(coordinate, 'accuracy') ? coordinate['accuracy'] : undefined;
  if (rawAccuracy !== undefined) {
    const accuracy = asWireDecimalString(
      expectText(rawAccuracy, `${path}.accuracy`, 'coordinate.accuracy'),
      `${path}.accuracy`,
    );
    if (compareDecimalTexts(accuracy, asDecimalString('0'), `${path}.accuracy`) < 0) {
      refuse(`${path}.accuracy`, 'coordinate.accuracy must be at least 0');
    }
  }
  return coordinate as WireRecord;
}

/**
 * The one row spelling the wire contract reserves for the symbolic row, `RULES-6.1.2`.
 *
 * A report's row-key position excludes this literal, because the same bytes name the row an
 * item-scoped owner judged. The symbol is admitted only by `suggestedRef` and `removeRow`, the
 * two compiled members that state it; everywhere else it names no row.
 */
export const RESERVED_ROW_KEY = 'current';

/** A row key on the wire is the natural key's canonical value or a host-assigned id. */
function checkRowKey(raw: unknown, path: string): string | number | undefined {
  if (raw === undefined) return undefined;
  const key = rowKeyOfWire(raw);
  if (key !== undefined) return key;
  // The refusal names the rule that failed, so the four spellings keep their own sentences even
  // though one predicate answers all of them.
  if (typeof raw === 'string') {
    if (raw === '') {
      return refuse(path, 'rowKey must be a non-empty string or a safe integer');
    }
    // The report's row-key position excludes the exact spelling `current` for the same reason:
    // the word is the symbolic row `RULES-6.1.2` states, so a report cannot also carry it as a
    // literal key. The spelling is case-sensitive: `Current` stays a lawful key.
    if (raw === RESERVED_ROW_KEY) {
      return refuse(
        path,
        "rowKey must not be the reserved spelling `current`, which names the row an item-scoped owner judged; state the row's literal key",
      );
    }
    // Well-formed UTF-16 is the other half of that contract: a lone surrogate has no UTF-8 form,
    // so the restricted reader would refuse the report that carried it.
    if (hasUnpairedSurrogate(raw)) {
      return refuse(path, 'rowKey must not carry an unpaired surrogate');
    }
  }
  return refuse(path, 'rowKey must be a non-empty string or a safe integer');
}

/**
 * The row key one wire spelling names once every row-key rule has been applied.
 *
 * A row key is a canonical safe integer (so `-0` is refused) or a non-empty string that is not
 * the reserved `current` and carries no unpaired surrogate. `checkRowKey`, `rowKeyValue` and
 * `assignedRowKeyOf` each map this one answer to their own refusal surface, so the three cannot
 * drift about which spellings a row key admits.
 */
export function rowKeyOfWire(raw: unknown): string | number | undefined {
  if (typeof raw === 'number') return isSafeInteger(raw) ? raw : undefined;
  if (
    typeof raw === 'string' &&
    raw !== '' &&
    raw !== RESERVED_ROW_KEY &&
    !hasUnpairedSurrogate(raw)
  ) {
    return raw;
  }
  return undefined;
}

/** A row key a resolved value must already be: never coerced from another spelling. */
export function rowKeyValue(raw: unknown): string | number | undefined {
  return rowKeyOfWire(raw);
}

/**
 * A row key's identity token: the integer `7` and the text `"7"` are two
 * different keys, so the token carries the wire type as well as the digits.
 */
export function rowKeyToken(key: string | number): string {
  return `${typeof key}:${String(key)}`;
}

/**
 * The member index of one record declaration, built once for the declaration list.
 *
 * A compiled artifact is immutable once parsed — the contract the reader's prepared index
 * relies on and `prepareSchema` freezes into place — so the member list a declaration carries
 * is a stable key. Rebuilding the map for every row of every array was per-row work on a
 * structure that cannot change.
 */
const MEMBER_INDEXES = new WeakMap<readonly CompiledField[], ReadonlyMap<string, CompiledField>>();

function memberIndexOf(fields: readonly CompiledField[]): ReadonlyMap<string, CompiledField> {
  const cached = MEMBER_INDEXES.get(fields);
  if (cached !== undefined) return cached;
  const index: ReadonlyMap<string, CompiledField> = new Map(
    fields.map((field) => [field.fieldId, field]),
  );
  MEMBER_INDEXES.set(fields, index);
  return index;
}

/**
 * The unit-code set of one frozen quantity declaration, built once for the unit list.
 *
 * Frozen unit arrays cannot change, so caching a `Set` per array identity turns repeated
 * `checkQuantity` calls from O(U) scans into O(1) lookups. Mutable caller arrays bypass the
 * cache so edits take effect immediately.
 */
const UNIT_SETS = new WeakMap<readonly string[], ReadonlySet<string>>();

function unitAllowed(units: readonly string[], unit: string): boolean {
  const cached = UNIT_SETS.get(units);
  if (cached !== undefined) return cached.has(unit);
  if (!Object.isFrozen(units)) return units.includes(unit);
  const set: ReadonlySet<string> = new Set(units);
  UNIT_SETS.set(units, set);
  return set.has(unit);
}

/** Whether this wire read owns value-identity refusal or the session's identity boundary does. */
type ValueIdentityMode = 'check' | 'defer';

/**
 * The member-name rule the published wire contract states for a record no declaration closes.
 *
 * A `record` declaration that names no members is the only shape a `record` context root can
 * have (`contextRoot` in the metaschema has no `fields` member), so the host supplies a whole
 * external object. `copyRestricted` cannot close that object, but `spec/metaschema/schema.v1.json`
 * `$defs/wireValue` still constrains a record's member names to the identifier grammar, and a
 * rule may carry the value into a report's `value` or `params`, which reuse the same pattern.
 * Admitting a name outside it would let the runtime seal a report its own published report
 * contract refuses. The walk descends because a nested object is a wire value in turn, so the
 * same rule applies at every depth.
 */
function checkOpenRecordMembers(value: unknown, path: string): void {
  if (Array.isArray(value)) {
    const items: readonly unknown[] = value;
    items.forEach((item, index) => {
      checkOpenRecordMembers(item, `${path}[${String(index)}]`);
    });
    return;
  }
  if (!isRecord(value)) return;
  const entries = Object.entries(value);
  const outsideGrammar = entries.find(([key]) => !IDENTIFIER_PATTERN.test(key));
  if (outsideGrammar === undefined) {
    for (const [key, member] of entries) checkOpenRecordMembers(member, `${path}.${key}`);
    return;
  }
  // The member-name pattern is the *generic* object arm of the published union, and a value whose
  // members are one of the union's own object shapes is admitted by that shape's arm instead:
  // `media_ref`, `signature_ref`, `timeslot` and `address` spell members such as `byteSize` and
  // `postalCode`, which the pattern excludes. The generated registry states each shape's members,
  // so the shape is recognised rather than guessed, and its own reader validates the value — so
  // a malformed `media_ref` keeps its precise refusal instead of being reported as a member name
  // the generic arm happens to exclude.
  const shape = innerShapeOf(entries);
  if (shape !== undefined) {
    checkDeclaration(value, path, { primitive: shape }, 'check');
    return;
  }
  const [key] = outsideGrammar;
  refuse(
    `${path}.${key}`,
    `open record member ${JSON.stringify(key)} is not a lower-case identifier; key the record with names matching ${String(IDENTIFIER_PATTERN)}, or declare its members in \`fields\` so the artifact states their names`,
  );
}

/** The primitives whose value is one of the published union's own object arms. */
const INNER_SHAPE_PRIMITIVES = Object.keys(INTRINSIC_MEMBERS).filter(isIntrinsicPrimitive);

/** Each inner shape's member names, from the registry generated out of the published metaschema. */
const INNER_SHAPE_MEMBERS: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  INNER_SHAPE_PRIMITIVES.flatMap((primitive) => {
    const members = intrinsicMembers(primitive);
    return members === undefined
      ? []
      : [[primitive, new Set(members.map((field) => field.fieldId))] as const];
  }),
);

/**
 * The inner shape an object's members name, or `undefined` when it is a generic record.
 *
 * A shape is recognised by its member names, which are the published `$defs`' own, so an object
 * with a member outside every shape is a generic record and is judged by the name rule above.
 */
function innerShapeOf(entries: readonly (readonly [string, unknown])[]): Primitive | undefined {
  return INNER_SHAPE_PRIMITIVES.find((primitive) => {
    const members = INNER_SHAPE_MEMBERS.get(primitive);
    return members !== undefined && entries.every(([key]) => members.has(key));
  });
}

function checkRecord(
  value: unknown,
  path: string,
  fields: readonly CompiledField[] | undefined,
  identityMode: ValueIdentityMode,
): WireValue {
  const record = expectRecord(value, path, 'record');
  if (fields === undefined) {
    checkOpenRecordMembers(record, path);
    return record as WireRecord;
  }
  const members = memberIndexOf(fields);
  const checked: Record<string, WireValue> = {};
  for (const [key, member] of Object.entries(record)) {
    const declared = members.get(key);
    if (declared === undefined) refuse(path, `undeclared member ${JSON.stringify(key)}`);
    // A member named `__proto__` is a legal declared name in a hand-written artifact; a plain
    // assignment would run the inherited accessor and drop the value (or adopt an object as the
    // record's prototype), so every untrusted key is written as an own data property.
    setOwn(
      checked,
      key,
      readWireValue(member, `${path}.${key}`, wireDeclarationOf(declared), identityMode),
    );
  }
  return checked;
}

function checkArray(
  value: unknown,
  path: string,
  itemFields: readonly CompiledField[] | undefined,
  itemDomain: WireDeclaration['items'],
  valueIdentity: boolean,
  identityMode: ValueIdentityMode,
): WireValue {
  if (!Array.isArray(value)) refuse(path, 'array value must be a list');
  const items: readonly unknown[] = value;
  if (itemDomain !== undefined) {
    const checked = items.map((item: unknown, index: number) =>
      readWireValue(item, `${path}[${String(index)}]`, itemDomain, 'check'),
    );
    if (valueIdentity && identityMode === 'check') refuseDuplicateItems(checked, path);
    return checked;
  }
  return items.map((item: unknown, index: number) => {
    const at = `${path}[${String(index)}]`;
    if (itemFields !== undefined) return checkRecord(item, at, itemFields, 'check');
    // An untyped wire array still holds wire values: without a declared item shape, each record
    // is open and its member names follow the same published grammar as an open record root.
    checkOpenRecordMembers(item, at);
    return item as WireValue;
  });
}

/**
 * A money value checked against the field's declared `(currency, scale)`.
 *
 * The declaration and the value must agree exactly: a `NZD` amount in an `AUD`-declared field
 * is an authoring defect, not a conversion, so it is refused at the value's path. A declaration
 * that names neither leaves the value self-describing, which is what a dataset column is.
 */
function checkMoney(value: unknown, path: string, declaration: WireDeclaration): WireValue {
  const money = toMoneyValue(value, path);
  const { currency, scale } = declaration;
  if (currency !== undefined && money.currency !== currency) {
    refuse(path, `money currency ${money.currency} disagrees with the declared ${currency}`);
  }
  if (scale !== undefined && money.scale !== scale) {
    refuse(path, `money scale ${String(money.scale)} disagrees with the declared ${String(scale)}`);
  }
  return money;
}

/**
 * A quantity value checked against the field's declared unit domain and scale, `MODEL-2.1.21`.
 *
 * The shape, member set, unit code and canonical decimal are `readQuantity`'s, through the
 * wire-safe constructor, so this is the declaration check rather than a second copy of the shape
 * rules. The declaration and the value must agree: a unit the field does not admit is refused
 * rather than converted, because v1 defines no conversion, and a value with more fractional
 * digits than the declared scale is refused rather than rounded, because rounding is the
 * author's explicit `round(q.value, …)` and never a hidden default.
 */
function checkQuantity(value: unknown, path: string, declaration: WireDeclaration): WireValue {
  const quantity = toWireQuantityValue(value, path);
  const units = declaration.units;
  if (units !== undefined && !unitAllowed(units, quantity.unit)) {
    const cached = UNIT_SETS.get(units);
    const allowed = cached === undefined ? units.join(', ') : Array.from(cached).join(', ');
    refuse(
      `${path}.unit`,
      `quantity unit ${quantity.unit} is not one of the declared units ${allowed}`,
    );
  }
  const scale = declaration.scale ?? 0;
  const dot = quantity.value.indexOf('.');
  const fraction = dot < 0 ? 0 : quantity.value.length - dot - 1;
  if (fraction > scale) {
    refuse(
      `${path}.value`,
      `quantity value has ${String(fraction)} fractional digits; the declaration admits at most ${String(scale)}`,
    );
  }
  return { value: quantity.value, unit: quantity.unit };
}

/**
 * Refuses two equal items of a value-identified array.
 *
 * The item value *is* the row's identity, so an array holding one value twice names two rows
 * with one identity. `null` is the authored empty value rather than a code, so it is not one.
 */
function refuseDuplicateItems(items: readonly WireValue[], path: string): void {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    if (item === null) return;
    // Canonical text covers record items as well as scalars, and the wire type is part of
    // the token, so `7` and `"7"` are two values, not one.
    const token = `${typeof item}:${canonicalizeRestricted(item)}`;
    if (!seen.has(token)) {
      seen.add(token);
      return;
    }
    refuse(`${path}[${String(index)}]`, 'a value-identified array holds each value at most once');
  });
}

/**
 * The domain a value actually carries, as the late-bound diagnostic names it.
 *
 * Only the distinction the boundary needs is made: a safe integer is `integer`, any other
 * finite number is `decimal`, and a record-shaped measurement keeps its own name. The value is
 * never inspected beyond its shape, so a refusal cannot echo what the host supplied.
 */
function receivedDomainOf(value: unknown): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
      return 'string';
    case 'boolean':
      return 'boolean';
    case 'number':
      return Number.isSafeInteger(value) ? 'integer' : 'decimal';
    case 'object':
      if (Array.isArray(value)) return 'array';
      if (isRecord(value)) {
        const minor = ownDataValue(value, 'minor');
        const currency = ownDataValue(value, 'currency');
        const scale = ownDataValue(value, 'scale');
        if (
          typeof minor === 'string' &&
          typeof currency === 'string' &&
          typeof scale === 'number'
        ) {
          return 'money';
        }
        const amount = ownDataValue(value, 'value');
        const unit = ownDataValue(value, 'unit');
        if (typeof amount === 'string' && typeof unit === 'string') return 'quantity';
        const wholeAmount = ownDataValue(value, 'amount');
        if (typeof wholeAmount === 'number' && typeof unit === 'string') return 'duration';
        return 'record';
      }
      return 'unknown';
    default:
      return 'unknown';
  }
}

/** How a declaration's domain reads in the late-bound diagnostic. */
function declaredDomainOf(declaration: WireDeclaration): string {
  switch (declaration.primitive) {
    case 'money':
      return declaration.currency === undefined || declaration.scale === undefined
        ? 'money'
        : `money<${declaration.currency}, ${String(declaration.scale)}>`;
    case 'quantity':
      return declaration.units === undefined
        ? 'quantity'
        : `quantity<${declaration.units.join('|')}>`;
    case 'duration':
      return declaration.unit === undefined ? 'duration' : `duration<${declaration.unit}>`;
    default:
      return declaration.primitive;
  }
}

/** Whether text is decimal-looking, canonical or not, so a non-canonical spelling stays its own refusal. */
const DECIMAL_LOOKING = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/u;

/**
 * Whether a value is grossly outside the shape a declaration states.
 *
 * This is the check that distinguishes a host supplying the wrong domain from a value of the
 * right domain with a wrong spelling: `42` for a `string` is the former, `"1.50"` for a
 * `decimal` is the latter and keeps its canonical-spelling refusal. A declaration that admits
 * every string shape (`date`, `instant`, `time`) is not judged beyond text here for exactly
 * that reason: the calendar or clock check remains the specific refusal it already was.
 */
function outsideDeclaredShape(value: unknown, declaration: WireDeclaration): boolean {
  if (value === null) return false;
  switch (declaration.primitive) {
    case 'string':
      return typeof value !== 'string';
    case 'boolean':
      return typeof value !== 'boolean';
    case 'integer':
      return typeof value !== 'number';
    case 'decimal':
      return !(
        typeof value === 'number' ||
        (typeof value === 'string' && DECIMAL_LOOKING.test(value))
      );
    case 'date':
    case 'instant':
    case 'time':
      return typeof value !== 'string';
    case 'record':
    case 'money':
    case 'quantity':
    case 'duration':
    case 'address':
    case 'coordinate':
    case 'media_ref':
    case 'signature_ref':
    case 'timeslot':
      return !isRecord(value);
    case 'array':
      return !Array.isArray(value);
  }
}

/** Refuses a declaration outside this build's primitive vocabulary at the value being read. */
function refuseUnsupportedPrimitive(path: string, primitive: never): never {
  return refuse(
    path,
    `the artifact declares the primitive ${spellArtifactMember(primitive)}, which this runtime does not implement; recompile the artifact with this release, or state a primitive \`spec/semantics/model-v1.md\` section 2 defines`,
  );
}

function checkDeclaration(
  value: unknown,
  path: string,
  declaration: WireDeclaration,
  identityMode: ValueIdentityMode,
): WireValue {
  if (value === null) {
    // Null is the empty value of every primitive this build implements, not evidence that an
    // unknown declaration is readable. Prove the vocabulary before taking that fast path.
    switch (declaration.primitive) {
      case 'string':
      case 'boolean':
      case 'integer':
      case 'decimal':
      case 'date':
      case 'instant':
      case 'time':
      case 'money':
      case 'quantity':
      case 'duration':
      case 'address':
      case 'coordinate':
      case 'media_ref':
      case 'signature_ref':
      case 'timeslot':
      case 'record':
      case 'array':
        return null;
      default:
        return refuseUnsupportedPrimitive(path, declaration.primitive);
    }
  }
  switch (declaration.primitive) {
    case 'string':
      return expectText(value, path, 'string value');
    case 'boolean':
      if (typeof value !== 'boolean') refuse(path, 'boolean value must be true or false');
      return value;
    case 'integer':
      if (typeof value !== 'number' || !isSafeInteger(value)) {
        refuse(path, 'integer value must be a safe integer');
      }
      return value;
    case 'decimal':
      return asWireDecimalString(expectText(value, path, 'decimal value'), path);
    case 'date': {
      const text = expectText(value, path, 'date value');
      parseWirePlainDate(text, path);
      return text;
    }
    case 'instant':
      return parseInstant(expectText(value, path, 'instant value'), path);
    case 'time': {
      const text = expectText(value, path, 'time value');
      parseClockTime(text, path);
      return text;
    }
    case 'money':
      return checkMoney(value, path, declaration);
    case 'quantity':
      return checkQuantity(value, path, declaration);
    case 'duration':
      return checkDuration(value, path, declaration);
    case 'address':
      return checkAddress(value, path);
    case 'coordinate':
      return checkCoordinate(value, path);
    case 'media_ref':
      return checkMediaRef(value, path);
    case 'signature_ref':
      return checkSignatureRef(value, path);
    case 'timeslot':
      return checkTimeslot(value, path);
    case 'record':
      return checkRecord(value, path, declaration.fields, identityMode);
    case 'array':
      return checkArray(
        value,
        path,
        declaration.fields,
        declaration.items,
        declaration.valueIdentity === true,
        identityMode,
      );
    default: {
      // Every member of `Primitive` has an arm above, so the only declaration that reaches this
      // arm names a primitive this build does not implement: a retained artifact compiled by a
      // release whose vocabulary differs, or storage written by hand. Refusing it at the value's
      // own path is what keeps an unreadable member out of the record — a member stored as
      // `undefined` is indistinguishable from a decided empty value, and a report would say
      // `PASS` over a value nobody wrote. The `never` proof makes a primitive added to the union
      // fail typecheck until it has an arm.
      const unsupported: never = declaration.primitive;
      return refuseUnsupportedPrimitive(path, unsupported);
    }
  }
}

/**
 * Reads `raw` as a canonical value of `declaration`'s domain, or refuses it with the
 * path and the cause. The returned value is a plain canonical copy, so a value the
 * engine accepted can always be hashed and reported unchanged.
 */
function readWireValue(
  raw: unknown,
  path: string,
  declaration: WireDeclaration,
  identityMode: ValueIdentityMode,
): WireValue {
  wireValidationCount += 1;
  return checkDeclaration(copyRestricted(raw, path), path, declaration, identityMode);
}

export function toWireValue(raw: unknown, path: string, declaration: WireDeclaration): WireValue {
  return readWireValue(raw, path, declaration, 'check');
}

/**
 * Canonicalises decimal text a host holds into a `CoordinateValue`, `MODEL-2.1.26`.
 *
 * A device API or a geocoder states a fixed-precision reading such as `"51.454500000"`, which is
 * the same number as `"51.4545"` but not the spelling the wire admits. This is the one conversion
 * a host needs and the one place it is written: each member is canonicalised through
 * `canonicalizeDecimalText`, then the result is read by `toWireValue` as a coordinate, so the
 * closed shape, the geographic ranges and the non-negative accuracy are the wire reader's own and
 * a returned value is a value the boundary accepts. A member outside those rules throws
 * `AxiomError` rather than being clamped.
 */
export function toCoordinateValue(
  input: {
    readonly latitude: string;
    readonly longitude: string;
    readonly accuracy?: string | undefined;
  },
  path = '',
): CoordinateValue {
  const source = expectRecord(input, path, 'coordinate');
  const prototype = prototypeOf(source);
  if (prototype !== Object.prototype && prototype !== null) {
    refuse(path, 'coordinate must be a plain object');
  }
  const violation = objectShapeViolation(source);
  if (violation !== undefined) {
    refuse(path, `coordinate carries ${violation}`);
  }
  checkMembers(source, path, ['latitude', 'longitude'], ['accuracy']);
  const latitude = Object.hasOwn(source, 'latitude') ? source['latitude'] : undefined;
  const longitude = Object.hasOwn(source, 'longitude') ? source['longitude'] : undefined;
  const accuracy = Object.hasOwn(source, 'accuracy') ? source['accuracy'] : undefined;
  const coordinate: CoordinateValue = {
    latitude: canonicalizeDecimalText(
      expectText(latitude, `${path}.latitude`, 'coordinate.latitude'),
      `${path}.latitude`,
    ),
    longitude: canonicalizeDecimalText(
      expectText(longitude, `${path}.longitude`, 'coordinate.longitude'),
      `${path}.longitude`,
    ),
    ...(accuracy === undefined
      ? {}
      : {
          accuracy: canonicalizeDecimalText(
            expectText(accuracy, `${path}.accuracy`, 'coordinate.accuracy'),
            `${path}.accuracy`,
          ),
        }),
  };
  toWireValue(coordinate, path, { primitive: 'coordinate' });
  return coordinate;
}

/**
 * Reads a value a host supplies into a typed slot: a context root, a dataset column or an
 * option domain.
 *
 * A value whose domain is not the declared one is the host's bug, so it earns the catchable
 * `LATE_BOUND_TYPE_MISMATCH` with both domains instead of the generic wire refusal. The check
 * is the top-level shape only: a value of the right domain with a wrong spelling keeps the
 * specific canonical, date or measurement refusal it already had.
 */
export function toHostWireValue(
  raw: unknown,
  path: string,
  declaration: WireDeclaration,
): WireValue {
  if (outsideDeclaredShape(raw, declaration)) {
    throw new LateBoundTypeMismatch(path, declaredDomainOf(declaration), receivedDomainOf(raw));
  }
  return toWireValue(raw, path, declaration);
}

/**
 * Reads a session boundary, leaving value-identity duplicates outside other arrays to
 * `SessionIdentity`, which returns the structured `ROW_KEY_DUPLICATE` and offending key. Rows
 * inside another array still check locally because v1 has no composite session key for them.
 */
export function toSessionWireValue(
  raw: unknown,
  path: string,
  declaration: WireDeclaration,
): WireValue {
  return readWireValue(raw, path, declaration, 'defer');
}

/**
 * The wire values this process has validated.
 *
 * A measurement hook, never an input: no decision reads it. Like
 * `restrictedCanonicalizations`, it exists so a benchmark and a counted budget test can state how
 * much of a pass re-derives a value the record already holds, instead of asserting a wall-clock
 * duration, which is not a property of the code. Its reader is published on
 * `@azx-pbc/axiom-runtime/testing`; the host doors state no counter.
 */
let wireValidationCount = 0;

/** The number of canonical wire values validated since the process started. */
export function wireValidations(): number {
  return wireValidationCount;
}

/**
 * A host-supplied reference (`redacted`, `sessionWrites`), validated so a report cannot be
 * built from a member the artifact never declared.
 */
export function toFieldRef(raw: unknown, path: string): FieldRef {
  const ref = expectRecord(raw, path, 'field reference');
  checkMembers(ref, path, ['fieldId'], ['rowKey']);
  const fieldId = checkIdentifier(ref['fieldId'], `${path}.fieldId`, 'fieldId');
  const rowKey = checkRowKey(ref['rowKey'], `${path}.rowKey`);
  return rowKey === undefined ? { fieldId } : { fieldId, rowKey };
}

/** Result of reading a `FieldRef` without throwing. */
export type FieldRefResult =
  | { readonly ok: true; readonly ref: FieldRef }
  | { readonly ok: false; readonly refusal: BoundaryRefusal };

/**
 * Non-throwing counterpart to {@link toFieldRef}. Returns `{ ok: true, ref }` when `raw` is a
 * valid field reference, or `{ ok: false, refusal }` for any boundary refusal.
 */
export function tryFieldRef(raw: unknown, path = '$'): FieldRefResult {
  try {
    return { ok: true, ref: toFieldRef(raw, path) };
  } catch (error) {
    if (error instanceof AxiomError) {
      return { ok: false, refusal: refusalOf(error) };
    }
    throw error;
  }
}

/** A host-supplied access entry. */
export function toAccessEntry(raw: unknown, path: string): AccessEntry {
  const entry = expectRecord(raw, path, 'access entry');
  checkMembers(entry, path, ['fieldId', 'access'], ['rowKey']);
  const fieldId = checkIdentifier(entry['fieldId'], `${path}.fieldId`, 'fieldId');
  const rowKey = checkRowKey(entry['rowKey'], `${path}.rowKey`);
  const ref: FieldRef = rowKey === undefined ? { fieldId } : { fieldId, rowKey };
  const access = entry['access'];
  switch (access) {
    case 'read_write':
    case 'read_only':
    case 'write_only':
    case 'masked':
    case 'hidden':
      return { ...ref, access };
    default:
      return refuse(
        path,
        'access must be one of read_write, read_only, write_only, masked, hidden',
      );
  }
}

/**
 * A host-supplied gate override, read into the closed `GateOverride` shape.
 *
 * Axiom never approves an override: the record arrives from the host's approval step, so it
 * is read here like any other untrusted input — undeclared members, a missing one, a hash that
 * is not a digest, and an actor that is empty or not well-formed text are each refused with the
 * path that names them. An approval-state member is undeclared, so a record that states one is
 * refused rather than read as the engine's verdict. The value returned is this reader's own
 * frozen record, so a host that keeps writing to its copy cannot rewrite a decision a report
 * already binds.
 */
export function toGateOverride(raw: unknown, path: string): GateOverride {
  const record = expectRecord(raw, path, 'a gate override');
  checkMembers(
    record,
    path,
    ['gateId', 'actor', 'reasonCode', 'inputHash', 'ruleHash', 'behaviorHash'],
    [],
  );
  const gateId = checkIdentifier(record['gateId'], `${path}.gateId`, 'gateId');
  const actor = checkActor(record['actor'], `${path}.actor`);
  const reasonCode = checkCode(record['reasonCode'], `${path}.reasonCode`, 'reasonCode');
  const inputHash = checkDigest(record['inputHash'], `${path}.inputHash`, 'inputHash');
  const ruleHash = checkDigest(record['ruleHash'], `${path}.ruleHash`, 'ruleHash');
  const behaviorHash = checkDigest(record['behaviorHash'], `${path}.behaviorHash`, 'behaviorHash');
  return Object.freeze({
    gateId,
    actor,
    reasonCode,
    inputHash,
    ruleHash,
    behaviorHash,
  });
}

/** Text that names the human an approval came from: non-empty and well-formed UTF-16. */
function checkActor(value: unknown, path: string): string {
  const text = expectText(value, path, 'actor');
  if (text.trim() === '') refuse(path, 'actor must not be empty');
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0xd800 || code > 0xdfff) continue;
    const next = text.charCodeAt(index + 1);
    const paired = code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff;
    if (!paired) refuse(path, 'actor must not carry an unpaired surrogate');
    index += 1;
  }
  return text;
}

/** A SHA-256 digest as the report and the approval both spell it. */
function checkDigest(value: unknown, path: string, what: string): string {
  const text = expectText(value, path, what);
  if (!SHA256_HEX_PATTERN.test(text)) refuse(path, `${what} must be a lower-case SHA-256 digest`);
  return text;
}

/** Each member of a host-supplied list, read by the same rules a single entry is. */
function toList<T>(
  value: unknown,
  path: string,
  what: string,
  read: (item: unknown, at: string) => T,
): readonly T[] {
  if (!Array.isArray(value)) refuse(path, `${what} must be an array`);
  const items: readonly unknown[] = value;
  return items.map((item, index) => read(item, `${path}[${String(index)}]`));
}

/**
 * Refuses an access overlay and a flattened projection supplied together.
 *
 * The two are alternatives rather than a precedence order, so a call that states both has one
 * stale answer and no reader can tell which. The access window states the same refusal at the
 * same path, so a caller that reaches either boundary sees one fault with one spelling.
 */
function refuseAccessPair(overlay: unknown, access: unknown, path: string): void {
  if (overlay !== undefined && access !== undefined) {
    refuse(
      path,
      'an evaluation supplies either an access overlay or a flattened access projection, never both',
    );
  }
}

/**
 * Reads a request document into the evaluator's input contract. A host that
 * stores or replays a projection — a corpus vector, a persisted record — hands over the same
 * closed shape the evaluator validates at its own boundary, so the reader composes those
 * checks instead of stating a second, weaker set that could drift from them.
 *
 * This reader admits every member the projection can carry, including the host's access answer
 * and the server's context. It is therefore for a *stored or constructed* record, not for an
 * untrusted body: `toSubmissionInput` is the door a client's request crosses, and it refuses
 * those members by name.
 */
export function toEvaluationInput(value: unknown): EvaluationInput {
  const source = expectRecord(value, '$', 'an evaluation input');
  checkMembers(
    source,
    '$',
    ['values'],
    ['context', 'overlay', 'access', 'redacted', 'sessionWrites'],
  );
  const context = source['context'];
  const overlay = source['overlay'];
  const access = source['access'];
  const redacted = source['redacted'];
  const sessionWrites = source['sessionWrites'];
  // The pair is refused before either is parsed: a TypeScript caller cannot state it, so this is
  // the JavaScript caller's refusal.
  refuseAccessPair(overlay, access, '$.access');
  const parsedOverlay = overlay === undefined ? undefined : toAccessOverlay(overlay, '$.overlay');
  const parsedAccess =
    access === undefined ? undefined : toList(access, '$.access', 'access', toAccessEntry);
  return evaluationInputOf(
    {
      values: expectRecord(source['values'], '$.values', 'values'),
      ...(context === undefined ? {} : { context: expectRecord(context, '$.context', 'context') }),
      ...(redacted === undefined
        ? {}
        : { redacted: toList(redacted, '$.redacted', 'redacted', toFieldRef) }),
      ...(sessionWrites === undefined
        ? {}
        : { sessionWrites: toList(sessionWrites, '$.sessionWrites', 'sessionWrites', toFieldRef) }),
    },
    parsedAccessOf(parsedOverlay, parsedAccess),
  );
}

/**
 * The members only the host may state about a submission, named so the refusal names them.
 *
 * A generic "undeclared member" would leave a host debugging why a client's overlay was ignored
 * when the right answer is that a client may never send one.
 */
const HOST_ONLY_SUBMISSION_MEMBERS = [
  'context',
  'overlay',
  'access',
  'redacted',
  'sessionWrites',
] as const;

/**
 * One member only the host may state about a submission.
 *
 * The tuple above owns the set: the runtime refusal below iterates it and the type gate on
 * `evaluateSubmission`'s body parameter reads this alias, so a member added to one cannot be
 * refused by one door and admitted by the other.
 */
export type HostOnlySubmissionMember = (typeof HOST_ONLY_SUBMISSION_MEMBERS)[number];

/**
 * The authority is the typed value the host already holds, but JavaScript can pass anything.
 * Every member read below assumes an object, and `Object.hasOwn` on `null` is a bare `TypeError`,
 * so the door refuses a non-object with the member it names.
 */
function expectAuthority(authority: unknown): SubmissionAuthority {
  if (!isRecord(authority)) refuse('authority', 'a submission authority must be an object');
  return authority as SubmissionAuthority;
}

/**
 * Every member `SubmissionAuthority` states, beside the one it refuses by name.
 *
 * The set is read by the boundary reader, so a JavaScript caller's stale or misspelt member is
 * refused rather than ignored — the authority decides what the door may trust, and an unread
 * member is a trust the caller believes it stated.
 */
const AUTHORITY_MEMBERS: ReadonlySet<string> = new Set([
  'context',
  'overlay',
  'access',
  'redacted',
  'sessionWrites',
  'heldValues',
  'lookup',
  'values',
]);

/**
 * Shared reader for untrusted submission bodies and host authority.
 *
 * Keeps public `toSubmissionInput` strictly `values`-only while letting the internal admission
 * pipeline read optional untrusted `rowManifest` without weakening host-only member refusals.
 */
function readSubmissionDocumentInternal(
  value: unknown,
  authority: SubmissionAuthority,
  admitRowManifest: boolean,
): { readonly input: EvaluationInput; readonly rawRowManifest: unknown } {
  const source = expectRecord(value, '$', 'a submission body');
  for (const member of HOST_ONLY_SUBMISSION_MEMBERS) {
    if (Object.hasOwn(source, member)) {
      refuse(
        `$.${member}`,
        `\`${member}\` is the host's answer about this submission, never a member of its body`,
      );
    }
  }
  checkMembers(source, '$', ['values'], admitRowManifest ? ['rowManifest'] : []);
  const rawRowManifest =
    admitRowManifest && Object.hasOwn(source, 'rowManifest') ? source['rowManifest'] : undefined;
  const host = expectAuthority(authority);
  // The authority is a closed shape too. Reading a member it does not state is how a typo
  // (`heldValue`, `redact`) becomes a host fact the door silently ignores; naming it here makes
  // the caller's own path the repair.
  for (const key of Object.keys(host)) {
    if (!AUTHORITY_MEMBERS.has(key)) {
      refuse('authority', `undeclared member ${JSON.stringify(key)}`);
    }
  }
  // `values` is the one member a *host* cannot state about a submission: the record travels in
  // the body, and reading a second record from here would answer with values the caller did not
  // submit. The type refuses it, but a JavaScript caller can still build the member, so the door
  // refuses it by name rather than destructuring it away.
  if (Object.hasOwn(host, 'values')) {
    refuse(
      'authority.values',
      '`values` is the submission record, never a member of the authority; this door reads the record from the body alone',
    );
  }
  if (host.heldValues !== undefined) {
    expectRecord(host.heldValues, 'authority.heldValues', 'heldValues');
  }
  const { context, overlay, access, redacted, sessionWrites } = host;
  refuseAccessPair(overlay, access, 'authority.access');
  const parsedOverlay =
    overlay === undefined ? undefined : toAccessOverlay(overlay, 'authority.overlay');
  const parsedAccess =
    access === undefined ? undefined : toList(access, 'authority.access', 'access', toAccessEntry);
  // The authority is read by the same readers as a stored projection, and each one builds a
  // fresh list or record: the success arm promises the input the report was decided from, so a
  // host that keeps writing to the value it passed must not rewrite that input underneath the
  // report, and a JavaScript caller's malformed authority is refused at `authority.<member>`
  // rather than reaching the evaluator as a typed value it never checked.
  const input = evaluationInputOf(
    {
      values: expectRecord(source['values'], '$.values', 'values'),
      ...(context === undefined
        ? {}
        : { context: expectRecord(context, 'authority.context', 'context') }),
      ...(redacted === undefined
        ? {}
        : { redacted: toList(redacted, 'authority.redacted', 'redacted', toFieldRef) }),
      ...(sessionWrites === undefined
        ? {}
        : {
            sessionWrites: toList(
              sessionWrites,
              'authority.sessionWrites',
              'sessionWrites',
              toFieldRef,
            ),
          }),
    },
    parsedAccessOf(parsedOverlay, parsedAccess),
  );
  return { input, rawRowManifest };
}

/**
 * Reads the body of an untrusted submission, and the authority only its host may state.
 *
 * A submission body is the record and nothing else. The access overlay, the hydrated context,
 * the withheld references and the session's own writes decide the questions the record is
 * judged by; reading them from the same untrusted document would let the caller state both the
 * record and the answer. So the body is closed to those five members (each refused by name
 * with its path) and the host passes them as the second argument, where they are already the
 * typed value it holds rather than something a caller could have written.
 *
 * `values` is the one member `toSubmissionInput` admits on the body, and it is still untrusted:
 * the door applies `toEvaluationRecord` against the artifact after this reader returns, so a
 * value the wire cannot carry is refused at `$.values.<fieldId>` exactly as the export refuses
 * it. The authority may not state `values` (it is the record, not a host answer) and a
 * JavaScript caller that supplies it is refused at `authority.values` rather than silently
 * getting the body's record.
 *
 * A host that holds a stored projection rather than an HTTP body reads it through
 * `toEvaluationInput`, which admits every member because a stored projection is not an
 * authority claim by an untrusted caller.
 */
export function toSubmissionInput(
  value: unknown,
  authority: SubmissionAuthority = {},
): EvaluationInput {
  return readSubmissionDocumentInternal(value, authority, false).input;
}

/**
 * Internal submission-door reader admitting optional untrusted `rowManifest` alongside `values`.
 *
 * Host-only members (`context`, `overlay`, `access`, `redacted`, `sessionWrites`) remain refused
 * by name at `$.<member>`, and `rowManifest` is validated against the artifact's top-level
 * assigned arrays by the submission reconciler.
 */
export function readSubmissionInput(
  value: unknown,
  authority: SubmissionAuthority = {},
): { readonly input: EvaluationInput; readonly rawRowManifest: unknown } {
  return readSubmissionDocumentInternal(value, authority, true);
}

/**
 * The four methods a resolution port must answer, `LookupPort` in `model/types.ts`.
 *
 * The type is erased where the library ships, so a JavaScript host's port is a plain object
 * until something calls it. Naming the members here lets the door refuse the partial port
 * rather than letting the first `lookup` call fail with `port.resolve is not a function` deep
 * inside a rule.
 */
const LOOKUP_PORT_METHODS = ['contains', 'resolve', 'decide', 'decideKeys'] as const;

/**
 * Reads a host's resolution port, refusing a partial one before any rule can call it.
 *
 * Every required member is checked, and the optional `columns` capability is checked when it is
 * stated: a port is a behaviour the host holds, so the value is returned untouched (identity is
 * what makes a per-pass memo and an outcome's `env` name the same store), while a missing or
 * non-callable member is refused with its own path. Members are read through the prototype, so a
 * class instance such as `MemoryLookupStore` is admitted exactly as an object literal is.
 *
 * The cast is the one fact TypeScript cannot state: the member checks in this function are the
 * proof that the value answers the interface, and rebuilding the object would break identity.
 */
export function toLookupPort(value: unknown, path = '$.lookup'): LookupPort {
  // A function is callable *and* may carry members, so it is a structurally valid port too; the
  // type does not refuse one, and this reader must not invent a refusal the type does not state.
  if (
    (typeof value !== 'object' && typeof value !== 'function') ||
    value === null ||
    Array.isArray(value)
  ) {
    refuse(path, 'a lookup port must be an object');
  }
  const port = value as object;
  for (const member of LOOKUP_PORT_METHODS) {
    if (typeof Reflect.get(port, member) !== 'function') {
      refuse(`${path}.${member}`, `a lookup port must implement ${member}()`);
    }
  }
  const columns: unknown = Reflect.get(port, 'columns');
  if (columns !== undefined && typeof columns !== 'function') {
    refuse(`${path}.columns`, 'a lookup port states columns() as a function or omits it');
  }
  return port as LookupPort;
}

/**
 * Reads the tier and overlay version an evaluation runs under, and carries the host's table port.
 *
 * `accessVersion` is bounded like the report member it becomes, so a value the report could not
 * carry is refused here rather than after the evaluation has run. The document is the environment
 * as JSON, so a `lookup` member in it is refused like any other undeclared member: a resolution
 * port is a behaviour, not a value a document can state. A host that holds one passes it as the
 * second argument, and this reader carries that exact object into the environment, where the
 * evaluator and the outcome's `env` read the same port.
 *
 * The port is read through `toLookupPort` first: a partial object is refused at
 * `<lookupPath>.<member>` here, at the door, instead of failing inside the first rule that
 * resolves a table. `lookupPath` names where the caller supplied it — the environment member for
 * a direct call, `authority.lookup` for a submission's host facts.
 */
export function toEvaluationEnv(
  value: unknown,
  lookup?: LookupPort,
  lookupPath = '$.lookup',
): EvaluationEnv {
  const source = expectRecord(value, '$', 'an evaluation environment');
  checkMembers(source, '$', [], ['tier', 'accessVersion', 'capabilities', 'recordDate']);
  const tier = source['tier'];
  if (tier !== undefined && !isTier(tier)) {
    refuse('$.tier', `tier must be ${TIER_CHOICES}`);
  }
  const accessVersion = source['accessVersion'];
  const boundedVersion = accessVersion === undefined ? undefined : asAccessVersion(accessVersion);
  const capabilities = source['capabilities'];
  const recordDate = source['recordDate'];
  if (recordDate !== undefined) {
    if (typeof recordDate !== 'string') refuse('$.recordDate', 'recordDate must be a string');
    // The same civil-date parse the data-bound lookup path uses: a date the table cannot
    // resolve is refused at the boundary rather than at the first `in_set` call.
    parsePlainDate(recordDate, '$.recordDate');
  }
  return {
    ...(tier === undefined ? {} : { tier }),
    ...(boundedVersion === undefined ? {} : { accessVersion: boundedVersion }),
    ...(capabilities === undefined
      ? {}
      : { capabilities: toList(capabilities, '$.capabilities', 'capabilities', expectTextItem) }),
    ...(recordDate === undefined ? {} : { recordDate }),
    ...(lookup === undefined ? {} : { lookup: toLookupPort(lookup, lookupPath) }),
  };
}

/** A list member read as text, so a capability flag is never a coerced value. */
function expectTextItem(value: unknown, path: string): string {
  return expectText(value, path, 'a capability name');
}

export type { BoundaryRefusal } from './errors.js';

/**
 * The data form of one boundary error.
 *
 * `AxiomError.message` is `"<detail> at <path>"` (and the bare detail when the path is empty),
 * so the suffix is stripped rather than the message being re-parsed: a detail that itself ends
 * in ` at …` is left alone because the suffix removed is exactly the one the constructor added.
 */
export function refusalOf(error: AxiomError): BoundaryRefusal {
  const suffix = error.path === '' ? '' : ` at ${error.path}`;
  const detail =
    suffix !== '' && error.message.endsWith(suffix)
      ? error.message.slice(0, error.message.length - suffix.length)
      : error.message;
  return { code: error.code, path: error.path, detail };
}

/**
 * Reads a record's members against the artifact's declarations, for an untrusted submission.
 *
 * Every declared field the record holds is validated by the same reader the evaluator and the
 * submission projection use (`toWireValue`), at `$.values.<fieldId>`, so a body the export would
 * refuse is refused here with the same code and the same path. Two decisions are worth stating:
 *
 * - A member the artifact does not declare is refused. The record is the form's data, not a bag
 *   a caller may extend, and a value nothing can read is exactly the evidence a boundary exists
 *   to reject. (A record that predates a schema version belongs to `upcastRecord`, which names
 *   the version it reads, and never to this door.)
 * - A field the record does not hold is left absent rather than invented, so "not carried" and
 *   "carried as empty" stay the two different facts the model states.
 */
export function toEvaluationRecord(
  compiled: CompiledSchema,
  values: Readonly<Record<string, unknown>>,
  path = '$.values',
): Readonly<Record<string, WireValue>> {
  const declarations = new Map(compiled.fields.map((field) => [field.fieldId, field]));
  const checked: Record<string, WireValue> = {};
  for (const [fieldId, value] of Object.entries(values)) {
    const declaration = declarations.get(fieldId);
    const at = `${path}.${fieldId}`;
    if (declaration === undefined) {
      refuse(
        at,
        `the artifact declares no field \`${fieldId}\`; a submission carries the fields this artifact declares`,
      );
    }
    setOwn(checked, fieldId, toWireValue(value, at, wireDeclarationOf(declaration)));
  }
  return checked;
}

/**
 * Reads a declared context record against the roots an artifact declares, `toEvaluationContext()`.
 *
 * A context record is a flat map from a declared root's path, without the `context.` prefix, to
 * its value. A host that supplies the value nested under the path's first segment (`{ policy: {
 * exposure_cap: 5000000 } }` for a root `policy.exposure_cap`) supplies no value the engine can
 * read: the reader looks the whole path up as one key, finds nothing, and a required root then
 * reads `UNKNOWN` — a state indistinguishable from "the connector has not answered yet". Every
 * rule that read it, and every gate that folded those rules, became `UNKNOWN` with no diagnostic
 * naming the cause. This reader refuses the undeclared key by name, at `$.context.<key>`, with
 * the declared root the key probably meant.
 *
 * **A declared root that is absent is not refused.** `CTX-2.1.4` defines that answer: a required
 * root the host has not supplied reads `UNKNOWN`, an optional one reads absent, and the report
 * names the rules that depend on it (`inspectDeps` names the roots). That is a definite answer
 * for an intermediate state — a connector may legitimately answer later — and refusing it would
 * break incremental hydration. The two states are now distinguishable: a wrong *shape* is a
 * refusal at the boundary, while a root the host has not supplied yet is the `UNKNOWN` verdict
 * the contract promises.
 *
 * A reserved root (`record_date`, `schema_version`) is supplied by the environment, so a record
 * that states one is refused rather than silently ignored. The top-level record is shallow-copied
 * here; nested values are copied and validated when a rule reads them.
 *
 * `path` names the door the record arrived on. A submission's context travels on `authority`, not
 * on the body, so a refusal that said `$.context` would point at a member the caller never sent.
 */
export function toEvaluationContext(
  compiled: Pick<CompiledSchema, 'context'>,
  value: unknown,
  path = '$.context',
): Readonly<Record<string, unknown>> | undefined {
  if (value === undefined) return undefined;
  const source = expectRecord(value, path, 'context');
  const declared = declaredContextKeys(compiled);
  const known = new Set(declared);
  const checked: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(source)) {
    if (isReservedContextRoot(key)) refuse(`${path}.${key}`, reservedContextDetail(key));
    if (!known.has(key)) refuse(`${path}.${key}`, undeclaredContextDetail(key, declared));
    setOwn(checked, key, entry);
  }
  return checked;
}

/**
 * A rehydrated artifact, admitted or refused.
 *
 * The success arm carries the value it was given, narrowed: the door does not copy, freeze or
 * rebuild the document, because its canonical text is what the host's digest covers and a copy
 * would be a second document with the same members. The refusal arm states the same
 * `{ code, path, detail }` the request readers answer with, so a host has one branch for "a
 * document this runtime will not read".
 */
export type ArtifactAdmission =
  | { readonly ok: true; readonly artifact: CompiledSchema }
  | { readonly ok: false; readonly refusal: BoundaryRefusal };

/**
 * The lists an evaluation entry walks before it decides anything, and the noun a refusal names
 * one of their entries by.
 */
const ARTIFACT_MEMBER_LISTS = [
  ['fields', 'field'],
  ['rules', 'rule'],
  ['layout', 'layout'],
  ['datasets', 'dataset'],
] as const;

/** A refusal from the artifact receipt, stated as data with the member it names. */
function artifactRefusal(path: string, detail: string): BoundaryRefusal {
  return { code: 'ENGINE_ERROR', path, detail };
}

/**
 * How a refusal spells the scalar it read, without repeating a structure.
 *
 * `JSON.stringify` would run a `toJSON` the artifact carries and would throw on a cycle, which is
 * a second untrusted-code path inside the check that exists to refuse untrusted artifacts. A
 * scalar is spelled as JSON so `"2"` stays distinct from `2`; anything else is named by class,
 * which is all an operator needs to know the storage is wrong.
 */
function spellArtifactMember(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'number':
    case 'boolean':
    case 'bigint':
      return String(value);
    case 'undefined':
      return 'nothing';
    case 'object':
      return value === null ? 'null' : Array.isArray(value) ? 'a list' : 'an object';
    case 'function':
    case 'symbol':
      return `a ${typeof value}`;
  }
}

/**
 * An own member of an artifact, read as data.
 *
 * `Object.hasOwn` is the existence test, so a member installed on a prototype is never read as
 * the document's own, and the plain-object check that runs first means the value read afterwards
 * is a data property rather than an accessor.
 */
function ownArtifactMember(artifact: object, member: string): unknown {
  return Object.hasOwn(artifact, member) ? Reflect.get(artifact, member) : undefined;
}

/**
 * The receipt an artifact document must satisfy, or `undefined` when it does.
 *
 * The checks are the ones every evaluation entry already applies through
 * `assertArtifactReceipt` (`eval/receipt.ts`): the root is an object, the one version this build
 * implements is stated, the identifier and version are present, every list an entry walks is a
 * list of objects, and the two enumerated root members name a member of their vocabulary. The
 * evaluator's copy throws because its caller is a programmer error; this copy returns the facts
 * because its caller rehydrated a document it did not construct.
 */
function artifactProblems(value: unknown): BoundaryRefusal | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return artifactRefusal('$', 'the artifact is not an object');
  }
  // A document is data. A class instance, a synthetic prototype or a prototype-less record is
  // still readable, but only the last two are documents: an inherited member would let a value
  // the loader never read decide a receipt fact.
  const prototype = prototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return artifactRefusal('$', 'the artifact is not a plain object');
  }
  // The restricted profile's own object rule: a symbol key, an accessor or a non-enumerable
  // member is outside a document, and an own callable `toJSON` makes the value code rather than
  // data. Asking the one function the canonical copier asks keeps the two boundaries in step.
  const shape = objectShapeViolation(value);
  if (shape !== undefined) return artifactRefusal('$', `the artifact carries ${shape}`);

  const artifact: object = value;
  const exprVersion = ownArtifactMember(artifact, 'exprVersion');
  if (exprVersion !== 1) {
    return artifactRefusal(
      '$.exprVersion',
      exprVersion === undefined
        ? 'the artifact states no exprVersion; this runtime implements 1'
        : `the artifact states exprVersion ${spellArtifactMember(exprVersion)}; this runtime implements 1`,
    );
  }
  if (typeof ownArtifactMember(artifact, 'schemaId') !== 'string') {
    return artifactRefusal('$.schemaId', 'the artifact states no schemaId');
  }
  const schemaVersion = ownArtifactMember(artifact, 'schemaVersion');
  if (typeof schemaVersion !== 'number' || !Number.isSafeInteger(schemaVersion)) {
    return artifactRefusal('$.schemaVersion', 'the artifact states no integer schemaVersion');
  }
  // A zero or negative edition is not one any compiler can emit. Reading it as the edition the
  // report names would make the answer claim a `schemaVersion` no authority ever issued.
  if (schemaVersion < 1) {
    return artifactRefusal(
      '$.schemaVersion',
      `the artifact states schemaVersion ${spellArtifactMember(schemaVersion)}; this runtime reads a positive safe integer`,
    );
  }
  // The artifact is closed, and the runtime proves it rather than trusting the compiler's
  // metaschema: an unknown root member may be behaviour a later release added, and evaluating
  // around it would answer a question the artifact did not ask.
  const knownMembers = new Set(ARTIFACT_ROOT_MEMBERS);
  for (const member of Object.keys(artifact)) {
    if (knownMembers.has(member)) continue;
    return artifactRefusal(
      `$.${member}`,
      `the artifact carries ${spellArtifactMember(member)}, which exprVersion 1 does not declare`,
    );
  }
  // The producer stamp answers package skew. An artifact produced by a newer release may carry
  // members or semantics this build does not implement, so it is refused with both versions
  // named instead of evaluated against the members that happen to be recognised.
  const producerVersion = ownArtifactMember(artifact, 'producerVersion');
  if (producerVersion !== undefined) {
    if (typeof producerVersion !== 'string' || !isVersionText(producerVersion)) {
      return artifactRefusal(
        '$.producerVersion',
        `the artifact states producerVersion ${spellArtifactMember(producerVersion)}; this runtime reads a release version`,
      );
    }
    // Both sides were just proven versions: `isVersionText` above, and `AXIOM_VERSION` is a
    // literal this module imports. `compareVersions` returns `undefined` only when a side does
    // not parse, so that arm is unreachable here; treating it as "not newer" would fail open on
    // a violated invariant, so it throws instead.
    const precedence = compareVersions(producerVersion, AXIOM_VERSION);
    if (precedence === undefined) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `producerVersion ${producerVersion} or this runtime's ${AXIOM_VERSION} is not a release version; both were just checked, so this is a violated invariant`,
        '$.producerVersion',
      );
    }
    if (precedence > 0) {
      return artifactRefusal(
        '$.producerVersion',
        `the artifact was produced by Axiom ${producerVersion}, which is newer than this runtime's ${AXIOM_VERSION}; this runtime cannot evaluate it`,
      );
    }
  }
  const fields = ownArtifactMember(artifact, 'fields');
  if (!Array.isArray(fields)) {
    return artifactRefusal('$.fields', 'the artifact states no field list');
  }
  for (const [member, entry] of ARTIFACT_MEMBER_LISTS) {
    const list = member === 'fields' ? fields : ownArtifactMember(artifact, member);
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      return artifactRefusal(
        `$.${member}`,
        `the artifact states ${member} as ${spellArtifactMember(list)}; this runtime reads a list`,
      );
    }
    for (const [index, item] of list.entries()) {
      if (isRecord(item)) continue;
      return artifactRefusal(
        `$.${member}[${String(index)}]`,
        `the artifact states a ${entry} entry that is ${spellArtifactMember(item)}; this runtime reads an object`,
      );
    }
  }
  // The tier-pairing refusal reads the target to tell a device artifact from a server one, so a
  // misspelling must be refused rather than silently read as the server default — whose
  // server-tier rules would then be credited from stubs.
  const target = ownArtifactMember(artifact, 'target');
  if (target !== undefined && !isTier(target)) {
    return artifactRefusal(
      '$.target',
      `the artifact states a target outside the two tiers: ${spellArtifactMember(target)}`,
    );
  }
  // Every hiding decision compares this member to `exclude`, so a misspelling would be read as
  // `preserve` and a hidden value the author meant to drop would travel in the submission.
  const onHide = ownArtifactMember(artifact, 'onHide');
  if (onHide !== undefined && onHide !== 'preserve' && onHide !== 'exclude') {
    return artifactRefusal(
      '$.onHide',
      `the artifact states onHide ${spellArtifactMember(onHide)}; this runtime implements "preserve" or "exclude"`,
    );
  }
  // The composition is copied into every report verbatim, so a malformed one would seal a
  // version report the artifact never meant. It is checked before evaluation rather than at
  // assembly, where a report cannot refuse.
  const composition = ownArtifactMember(artifact, 'composition');
  if (composition !== undefined && !isCompositionReport(composition)) {
    const outside = isRecord(composition) ? compositionMemberOutside(composition) : undefined;
    return artifactRefusal(
      '$.composition',
      outside === undefined
        ? 'the artifact states a composition that is not an ordered list of named overlay editions'
        : `the artifact states composition member \`${outside}\`, which the composition contract does not declare`,
    );
  }
  // Every context walker reads these roots before a decision. The check runs through one shared
  // own-data validator so this door and the throwing receipts cannot drift apart.
  const contextProblem = contextDeclarationProblem(artifact, 'context');
  if (contextProblem !== undefined) {
    return artifactRefusal(
      `$.${contextProblem.path}`,
      `the artifact ${formatContextDeclarationProblem(contextProblem, spellArtifactMember)}`,
    );
  }
  return undefined;
}

/**
 * Reads a rehydrated artifact into the runtime's own contract, `readArtifact()`.
 *
 * This is the door for a document a loader parsed — `JSON.parse(...)`, a fixture module, a store
 * that kept bytes — and it is the one place a value becomes a `CompiledSchema` without a cast in
 * the host. A tagged outcome rather than a throw, because rehydrating storage is an expected
 * failure: a host that gets `ok: false` renders or discards one document, and one that gets an
 * exception has no branch for it.
 *
 * **What it proves.** The facts this runtime's own entries depend on before they read an
 * artifact — the same receipt `assertArtifactReceipt` applies in `eval/receipt.ts`: the root is a
 * plain object, `exprVersion` is the one version this build implements, `schemaId` is text,
 * `schemaVersion` is a safe integer, `fields` is present as a list, every list an entry walks
 * (`fields`, `rules`, `layout`, `datasets`) is a list of objects, `context` when stated is an
 * object whose `roots` list holds objects with a string `path`, `target` names a tier and
 * `onHide` names a hiding policy when the document states them. A value an accessor, symbol key,
 * non-enumerable member, `toJSON` method or foreign prototype makes a document only by
 * inheritance is refused with the same words, and never by running its code. The success arm
 * carries the value it was given rather than a copy, so the digest a host pinned still covers it.
 *
 * **What it does not prove.** The compiler's closed-document validation, and nothing here claims
 * to. A field's primitive, a rule's expression, a layout node's text and a message's nodes are
 * the metaschema's, which the runtime cannot run without pulling the compiler onto a device; a
 * re-validating copy here would be a second metaschema that drifts. Those nested declarations are
 * bound to what the compiler emitted by the artifact's digest when the host admits the document
 * through its cache door (`verifyArtifactHash`, `admitOfflineArtifact`), and re-derived by each
 * contract downstream. **An unknown root member is refused.** The runtime carries the closed root
 * list (`ARTIFACT_ROOT_MEMBERS` in `model/artifact-members.ts`, typed against `CompiledSchema`),
 * because the type is erased at run time and a member a later release added to change behaviour
 * would otherwise be ignored: that is a wrong answer rather than a diagnosable refusal. The list
 * is the runtime's own copy of the root contract, not the compiler's metaschema; a root member
 * added to one and not the other fails typecheck or its contract test.
 */
export function readArtifact(value: unknown): ArtifactAdmission {
  let refusal: BoundaryRefusal | undefined;
  try {
    refusal = artifactProblems(value);
  } catch {
    // A document is data. An object whose own traps throw — a `Proxy`, an exotic host object —
    // is not one this runtime can read, and a rehydration door answers that as data rather than
    // letting a value the caller handed in escape as an exception.
    return {
      ok: false,
      refusal: artifactRefusal('$', 'the artifact is not a value this runtime can read'),
    };
  }
  if (refusal !== undefined) return { ok: false, refusal };
  // The receipt facts above are what `CompiledSchema` promises this runtime. The assertion
  // records that proof; it is the one place a rehydrated document becomes the type, and it says
  // nothing about the nested declarations the receipt leaves to the compiler and the digest.
  return { ok: true, artifact: value as CompiledSchema };
}
