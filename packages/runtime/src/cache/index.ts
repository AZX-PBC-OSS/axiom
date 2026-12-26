import {
  canonicalHash,
  canonicalizeRestricted,
  sha256HexOfBytes,
  utf8BytesOf,
} from '../canonical/jcs.js';
import { daysFromCivil, parsePlainDate } from '../expr/plain-date.js';
import { declaredFieldExpressions, ruleExpressions } from '../graph/read-walk.js';
// The comparison and its mismatch shape are the lookup seam's, so this door and the evaluation
// path cannot disagree about what a mismatch is or how it is spelled.
import { datasetDigestMismatch } from '../lookup/digest.js';
import type { DatasetDigestMismatch } from '../lookup/digest.js';
import { AxiomError } from '../model/errors.js';
import type { CompiledSchema, DatasetRef } from '../model/schema.js';
import { DATASET_BUILTINS } from '../model/types.js';
import type { ExprNode, LookupTableDocument, TableBinding } from '../model/types.js';

export type { DatasetDigestMismatch } from '../lookup/digest.js';

/**
 * The store a host persists offline bytes in, and the reference implementation tests use.
 *
 * Admission answers *whether* a device's bytes may be evaluated. This door also states *where*
 * those bytes and the device's drafts, reports and queued submissions live, so a host that
 * implements the contract serves `admitOfflineArtifact` from the same store it writes to. See
 * `./offline/index.ts` for the two operations that must be atomic.
 */
export * from '../offline/index.js';

/**
 * Pure offline readiness, `spec/semantics/canonical-v1.md` section 5.
 *
 * This module exposes data and two total functions. It stores nothing, signs nothing
 * and reads no clock: the caller supplies the artifact bytes, the hashes it holds and
 * the date range it needs, so the answer is reproducible and testable. The store contract
 * beside them says where a host keeps those bytes between sessions; it too reads no clock,
 * and its reference implementation holds only what a caller put in it.
 */

/**
 * A required artifact: the identity and version the evaluation needs, and the digest the
 * match is filed under.
 *
 * `sha256` is part of the match key beside `artifactId` and `artifactVersion`, so a
 * requirement states the copy it is asking for. `admitOfflineArtifact` builds each requirement
 * from the artifact's own pin and verifies the held document against it before this fold runs,
 * so on that path the digest is an integrity check of the table's content, not only an identity
 * check.
 */
export interface ArtifactRequirement {
  readonly artifactId: string;
  readonly artifactVersion: number;
  readonly sha256: string;
}

/**
 * An artifact the caller holds. A data-bound artifact declares its half-open
 * `[effectiveFrom, effectiveTo)` window; a behavior artifact pins to
 * the case and declares none.
 */
export interface AvailableArtifact {
  readonly artifactId: string;
  readonly artifactVersion: number;
  readonly sha256: string;
  /**
   * The table's clock binding, when the caller knows it. A `data` artifact must carry a
   * window to be verifiable; a `behavior` artifact pins to the case and carries none.
   */
  readonly binding?: 'behavior' | 'data' | undefined;
  readonly effectiveFrom?: string | undefined;
  readonly effectiveTo?: string | undefined;
}

/** The inclusive date range an evaluation is being prepared for. */
export interface RequiredDateRange {
  readonly from: string;
  readonly to: string;
}

/**
 * Every requirement appears in exactly one bucket. `missing` also
 * holds a requirement whose held copy cannot be verified, because an unverifiable
 * artifact must not be assumed present.
 */
export interface ReadinessReport {
  readonly available: readonly ArtifactRequirement[];
  readonly missing: readonly ArtifactRequirement[];
  readonly stale: readonly ArtifactRequirement[];
}

/** The artifact bytes a caller is asking about. */
export interface ArtifactBytes {
  readonly bytes: Uint8Array;
}

/**
 * Whether an artifact's bytes hash to the expected digest. A mismatch
 * returns `false` rather than throwing, and the artifact is never mutated.
 */
export function verifyArtifactHash(artifact: ArtifactBytes, expectedHash: string): boolean {
  return sha256HexOfBytes(artifact.bytes) === expectedHash;
}

/**
 * Days since the epoch for a plain date, or `undefined` when the text is not one. A
 * malformed date makes an artifact's window unverifiable, which `covers` reports as
 * not covered rather than assuming it; the parse error carries nothing further the
 * caller can act on.
 */
function dayOf(text: string): number | undefined {
  try {
    const date = parsePlainDate(text);
    return daysFromCivil(date.year, date.month, date.day);
  } catch (error) {
    // Only a refusal says the text is not a date; anything else is a defect that must
    // not be reported as an unverifiable artifact window.
    if (!(error instanceof AxiomError)) throw error;
    return undefined;
  }
}

/**
 * The identity a requirement and a held artifact are matched on. The three fields are
 * the whole match, so one map lookup replaces a linear scan per requirement.
 */
function artifactKey(artifact: ArtifactRequirement): string {
  return `${artifact.artifactId}\u0000${String(artifact.artifactVersion)}\u0000${artifact.sha256}`;
}

/** The required range, parsed once rather than once per requirement. */
interface DayRange {
  readonly from: number | undefined;
  readonly to: number | undefined;
}

/** The members a coverage question reads: the clock binding and, for a data table, its window. */
interface ClockShape {
  readonly binding?: TableBinding | undefined;
  readonly effectiveFrom?: string | undefined;
  readonly effectiveTo?: string | undefined;
}

/**
 * Whether a copy needs no date at all to prove its coverage.
 *
 * Exactly one shape does: a copy that pins to the case and declares neither bound
 * (`DATA-2.1.2`). A declared window is read whatever the binding claims, because a copy whose
 * stated bounds disagree with its binding is windowed in fact, and choosing its cheaper half
 * would admit a window no date was tested against.
 */
function isDateFree(copy: ClockShape): boolean {
  return (
    copy.binding === 'behavior' &&
    copy.effectiveFrom === undefined &&
    copy.effectiveTo === undefined
  );
}

/**
 * Whether a held artifact's window covers the required range.
 *
 * A copy that pins to the case and declares no window covers every date — including a range the
 * caller could not parse. That branch precedes the range guard because a
 * table which never reads a date must not become unverifiable when the date it ignores is
 * malformed. A data-bound artifact versions independently, so its half-open window is part of
 * what it must carry; without one its coverage cannot be verified and it is stale rather than
 * assumed to cover everything. An artifact whose clock binding the caller did not state is not
 * read as behavior-bound when it carries no window: that would let a data table which lost its
 * window cover every date.
 */
function covers(held: AvailableArtifact, range: DayRange): boolean {
  if (isDateFree(held)) return true;
  const { from, to } = range;
  if (from === undefined || to === undefined) return false;
  // A range whose end precedes its start is not a range any window can cover.
  if (from > to) return false;
  const heldFrom = held.effectiveFrom === undefined ? undefined : dayOf(held.effectiveFrom);
  const heldTo = held.effectiveTo === undefined ? undefined : dayOf(held.effectiveTo);
  if (heldFrom === undefined || heldTo === undefined) return false;
  return heldFrom <= from && to < heldTo;
}

/**
 * Reports which required artifacts are available, missing or stale for a required date
 * range. A requirement is matched on its identity, version and digest together, so a held
 * copy filed at the same id and version but under another digest is missing, not available;
 * a table whose window does not cover the range is stale, not missing. No clock is read.
 *
 * This function checks the digest the caller states. `admitOfflineArtifact` states the digest
 * the artifact pins and verifies the held document against it first, so a same-version
 * republished table is a `table_digest_mismatch` refusal there rather than a stale or missing
 * entry here.
 */
export function checkReadiness(
  required: readonly ArtifactRequirement[],
  availableHashes: readonly AvailableArtifact[],
  requiredDateRange: RequiredDateRange,
): ReadinessReport {
  const held = new Map<string, AvailableArtifact>();
  for (const artifact of availableHashes) {
    const key = artifactKey(artifact);
    // The first declaration wins, as the linear scan this replaces did.
    if (!held.has(key)) held.set(key, artifact);
  }
  const range: DayRange = {
    from: dayOf(requiredDateRange.from),
    to: dayOf(requiredDateRange.to),
  };
  const available: ArtifactRequirement[] = [];
  const missing: ArtifactRequirement[] = [];
  const stale: ArtifactRequirement[] = [];
  for (const requirement of required) {
    const match = held.get(artifactKey(requirement));
    if (match === undefined) {
      missing.push(requirement);
      continue;
    }
    if (!covers(match, range)) {
      stale.push(requirement);
      continue;
    }
    available.push(requirement);
  }
  return { available, missing, stale };
}

/** What a device holds when it asks whether it may evaluate a compiled artifact offline. */
export interface OfflineArtifactRequest {
  /** The parsed artifact document, which is also the value the digest covers. */
  readonly artifact: CompiledSchema;
  /**
   * The digest the artifact's canonical restricted-JSON text must hash to.
   *
   * The digest is over the canonical text rather than the file's bytes because a client
   * rehydrates the document from a module loader that keeps no bytes: the same artifact arrives
   * through Vite, Metro and `readFile` without sharing a byte sequence, and all three must reach
   * the same admission answer.
   */
  readonly expectedSha256: string;
  /**
   * The table documents this device holds. Their identity, version, canonical digest and
   * effective window are what the gate checks: the digest is recomputed from the document here
   * and compared with the one the artifact pins, so a republished table under the same version
   * is refused rather than resolved.
   */
  readonly tables: readonly LookupTableDocument[];
  /**
   * The record date the evaluation is being prepared for, when the record states one.
   *
   * Demanded only where a pinned copy's coverage reads it: a data-bound table resolves against its
   * half-open window (`DATA-2.1.4`), and a copy that states a window is tested against it. A
   * behavior-bound copy declares no window and covers every date (`DATA-2.1.2`), so a device that
   * holds only those is admitted without a date rather than inventing one it does not have.
   */
  readonly recordDate: string | undefined;
}

/** A pin that names a table version but carries no digest, so its bytes cannot be verified. */
export interface UnboundDatasetPin {
  readonly tableId: string;
  readonly tableVersion: number;
}

/**
 * A table pin in a complete pin set. `sha256` is optional so an unbound pin is representable
 * without a cast and cannot be admitted unverified.
 */
export interface PinnedDatasetPin {
  readonly tableId: string;
  readonly tableVersion: number;
  readonly sha256?: string | undefined;
}

/** A complete set of table pins to admit against the documents and record date a host holds. */
export interface PinnedDatasetRequest {
  readonly pins: readonly PinnedDatasetPin[];
  readonly tables: readonly LookupTableDocument[];
  readonly recordDate: string | undefined;
}

/** Why a table pin cannot be admitted, with the tables it names. */
export type DatasetRefusal =
  | {
      readonly kind: 'refused';
      /**
       * A pinned table whose coverage needs a record date and the device supplied none.
       * `tables` names those tables only: a behavior-bound copy that declares no window needs no
       * date, and a pin the device holds no copy of is named because its binding cannot be read.
       */
      readonly reason: 'no_record_date';
      readonly tables: readonly string[];
    }
  | {
      readonly kind: 'refused';
      /** A pin that names a version but no bytes: the table cannot be verified at all. */
      readonly reason: 'table_digest_missing';
      readonly tables: readonly UnboundDatasetPin[];
    }
  | {
      readonly kind: 'refused';
      /** A held document at the pinned version whose canonical digest differs from the pin. */
      readonly reason: 'table_digest_mismatch';
      readonly tables: readonly DatasetDigestMismatch[];
    }
  | {
      readonly kind: 'refused';
      readonly reason: 'table_missing' | 'table_stale';
      readonly missing: readonly ArtifactRequirement[];
      readonly stale: readonly ArtifactRequirement[];
    };

/** The admission answer for a table pin set: every pin admitted, or the refusal to render. */
export type DatasetAdmission = { readonly kind: 'admitted' } | DatasetRefusal;

/** Why a device may not evaluate an artifact offline, with the artifacts it names. */
export type OfflineRefusal =
  | {
      readonly kind: 'refused';
      readonly reason: 'artifact_hash';
      readonly expected: string;
      readonly actual: string;
    }
  | DatasetRefusal;

/** The admission answer: evaluate, or the refusal a device renders instead of evaluating. */
export type OfflineAdmission = { readonly kind: 'admitted' } | OfflineRefusal;

/**
 * The identity a held copy is filed under: a device caches versions side by side, and the
 * digest of the version the artifact pins is not the digest of the newest one beside it.
 */
function tableVersionKey(tableId: string, tableVersion: number): string {
  return `${tableId}\u0000${String(tableVersion)}`;
}

/**
 * The first held document at each `(tableId, tableVersion)`, matching `checkReadiness`'s
 * first-declaration-wins rule.
 *
 * Versioning is why this is not keyed by `tableId` alone: an installation that holds v1 and the
 * v2 it downloaded later must still admit an artifact that pins v1.
 */
function heldDocuments(
  tables: readonly LookupTableDocument[],
): ReadonlyMap<string, LookupTableDocument> {
  const documents = new Map<string, LookupTableDocument>();
  for (const table of tables) {
    const key = tableVersionKey(table.tableId, table.tableVersion);
    if (!documents.has(key)) documents.set(key, table);
  }
  return documents;
}

/**
 * The tables an artifact's rules and declared field expressions can reach. A client artifact's
 * rule reachability is its client-tier rules: every server-tier rule became a deferred stub, and
 * even an artifact that still carries an authored server expression never resolves a table for it
 * on the device. A server artifact runs every rule it carries, so every rule counts. A declared
 * field's own expressions (`rowsFrom`, option availability, reason parameters and alternatives)
 * run on the device in both tiers, so tables they read are reachable in both tiers.
 *
 * Walking `ruleExpressions` and `declaredFieldExpressions` uses the same slot walk the compiler
 * and submission door read.
 */
function readableTables(artifact: CompiledSchema): ReadonlySet<string> {
  const clientOnly = artifact.target === 'client';
  const tables = new Set<string>();
  for (const rule of artifact.rules ?? []) {
    if (clientOnly && rule.evaluateOn !== 'client') continue;
    for (const node of ruleExpressions(rule)) collectTables(node, tables);
  }
  for (const slot of declaredFieldExpressions(artifact.fields)) {
    collectTables(slot.node, tables);
  }
  return tables;
}

/** Every table id a dataset built-in in this expression names, into `into`. */
function collectTables(node: ExprNode, into: Set<string>): void {
  switch (node.kind) {
    case 'literal':
    case 'path':
      return;
    case 'list':
      for (const item of node.items) collectTables(item, into);
      return;
    case 'comprehension':
      collectTables(node.source, into);
      if (node.valueExpr !== undefined) collectTables(node.valueExpr, into);
      if (node.predicate !== undefined) collectTables(node.predicate, into);
      return;
    case 'call': {
      if (DATASET_BUILTINS.has(node.op)) {
        const [table] = node.args;
        if (table?.kind === 'path') into.add(table.path);
      }
      for (const arg of node.args) collectTables(arg, into);
      return;
    }
    default:
      for (const arg of node.args) collectTables(arg, into);
  }
}

/**
 * The pins a device must satisfy: only the tables the artifact's own rules or declared field
 * expressions can reach.
 *
 * A pin no reachable rule or declared field expression can read is not a fact the device must
 * carry: it cannot affect a decision, and requiring it would make an offline session depend on
 * data no evaluation can use (`DATA-4.1.6`). A client artifact narrows rule reachability to its
 * client-tier rules, so a table only a server rule reads is not a device requirement either.
 */
function requiredPins(artifact: CompiledSchema): readonly DatasetRef[] {
  const pinned = artifact.datasets ?? [];
  const readable = readableTables(artifact);
  return pinned.filter((ref) => readable.has(ref.tableId));
}

/**
 * The table-pin admission sequence shared by both cache admission doors: every pin is checked
 * for a date dependency, a bound digest, a held copy at the pinned version, a matching canonical
 * digest and a covering window before admission answers. The refusal order and payloads are one
 * implementation, so a server host checking a full pin set and a device checking its reachable
 * pins cannot disagree about what a refusal means.
 */
function admitTablePins(
  pins: readonly PinnedDatasetPin[],
  tables: readonly LookupTableDocument[],
  recordDate: string | undefined,
): DatasetAdmission {
  if (pins.length === 0) return { kind: 'admitted' };
  const held = heldDocuments(tables);
  // A date is only a fact this gate can demand where a copy's coverage would read it. A held copy
  // that pins to the case and declares no window covers every date, so it needs none; every other
  // pin does, and `tables` names those rather than the whole pin list. A pin with no held copy
  // cannot show its binding, so it is counted as date-dependent: the gate does not assume the
  // cheaper answer for a document it cannot read.
  if (recordDate === undefined) {
    const dateDependent = pins.filter((pin) => {
      const document = held.get(tableVersionKey(pin.tableId, pin.tableVersion));
      return document === undefined || !isDateFree(document);
    });
    if (dateDependent.length > 0) {
      return {
        kind: 'refused',
        reason: 'no_record_date',
        tables: dateDependent.map((pin) => pin.tableId),
      };
    }
  }
  // A pin that carries no digest is a defect of the pin set, not of what the device happens to
  // hold, so it is refused before any lookup: the table's bytes could never be verified. The
  // bound list is the narrowed form, so the checks below never cast.
  const unbound: UnboundDatasetPin[] = [];
  const bound: { readonly pin: PinnedDatasetPin; readonly sha256: string }[] = [];
  for (const pin of pins) {
    if (typeof pin.sha256 !== 'string') {
      unbound.push({ tableId: pin.tableId, tableVersion: pin.tableVersion });
      continue;
    }
    bound.push({ pin, sha256: pin.sha256 });
  }
  if (unbound.length > 0) {
    return { kind: 'refused', reason: 'table_digest_missing', tables: unbound };
  }
  const mismatched: DatasetDigestMismatch[] = [];
  const missing: ArtifactRequirement[] = [];
  for (const { pin, sha256 } of bound) {
    const document = held.get(tableVersionKey(pin.tableId, pin.tableVersion));
    if (document === undefined) {
      // No bytes to compare: the table is missing, not unverifiable.
      missing.push({
        artifactId: pin.tableId,
        artifactVersion: pin.tableVersion,
        sha256,
      });
      continue;
    }
    const mismatch = datasetDigestMismatch(
      { tableId: pin.tableId, tableVersion: pin.tableVersion, sha256 },
      canonicalHash(document),
    );
    if (mismatch !== undefined) mismatched.push(mismatch);
  }
  if (missing.length > 0) {
    return { kind: 'refused', reason: 'table_missing', missing, stale: [] };
  }
  if (mismatched.length > 0) {
    return { kind: 'refused', reason: 'table_digest_mismatch', tables: mismatched };
  }
  // Every pin that needed a date was refused above when the device supplied none, so an absent
  // date here means every bound copy is behavior-bound and windowless: there is no window left to
  // ask `covers` about, and passing it an unparsed range would report those copies stale.
  if (recordDate === undefined) return { kind: 'admitted' };
  const available: readonly AvailableArtifact[] = tables.map((table) => ({
    artifactId: table.tableId,
    artifactVersion: table.tableVersion,
    sha256: canonicalHash(table),
    ...(table.binding === undefined ? {} : { binding: table.binding }),
    ...(table.effectiveFrom === undefined ? {} : { effectiveFrom: table.effectiveFrom }),
    ...(table.effectiveTo === undefined ? {} : { effectiveTo: table.effectiveTo }),
  }));
  // Every pin was matched to a held document whose digest equals the pin above, so the
  // requirement's digest is the pin's: `checkReadiness` now answers only the window question.
  const requirements: readonly ArtifactRequirement[] = bound.map(({ pin, sha256 }) => ({
    artifactId: pin.tableId,
    artifactVersion: pin.tableVersion,
    sha256,
  }));
  const report = checkReadiness(requirements, available, {
    from: recordDate,
    to: recordDate,
  });
  if (report.missing.length > 0) {
    return {
      kind: 'refused',
      reason: 'table_missing',
      missing: report.missing,
      stale: report.stale,
    };
  }
  if (report.stale.length > 0) {
    return { kind: 'refused', reason: 'table_stale', missing: report.missing, stale: report.stale };
  }
  return { kind: 'admitted' };
}

/**
 * Admits a complete set of table pins against the documents a host holds, including server-only
 * pins a client artifact would never require (`DATA-4.1.6` applies only to `admitOfflineArtifact`).
 * Every pin is checked for version, canonical digest and record-date window in the same order and
 * with the same refusal payloads as `admitOfflineArtifact`'s table half, so a server host or a
 * signed all-pin contract can use one admission answer without rebuilding readiness and digest
 * checks itself.
 */
export function admitPinnedDatasets(request: PinnedDatasetRequest): DatasetAdmission {
  return admitTablePins(request.pins, request.tables, request.recordDate);
}

/**
 * One offline admission decision, `DR-AX-05`.
 *
 * Four questions are answered before any rule reads a value: does the artifact's canonical text
 * hash to the digest the device was told to expect, does the artifact pin the bytes of every
 * table the evaluation needs, does the device hold those exact bytes at the pinned version, and
 * do those tables' effective windows cover the record date. A "no" to any of them is a refusal a
 * device renders, never a fallback to a neighbouring table or a plausible default.
 *
 * The table half checks **identity, version, canonical digest and effective window**. A
 * `DatasetRef` carries the restricted-JCS SHA-256 of the document it pins, computed by the same
 * `canonicalHash` the store records as a resolution's `tableSha256` (`DATA-4.1.2`). This gate
 * recomputes that digest over the held document and compares it, so a document republished under
 * the pinned version is refused with both digests rather than resolved. A pin that carries no
 * digest is refused too: a version is a name, and a name is not the bytes the decision was made
 * on.
 *
 * A record date is a question about a copy, not a count of pins. A behavior-bound table pins to
 * the case and declares no window (`DATA-2.1.2`), so a device holding only those is admitted with
 * no date at all. A data-bound table, or any copy that states a window whatever its binding
 * claims, needs the date to test its half-open window; with none, the gate refuses
 * `no_record_date` and names exactly those tables. A pin the device holds no copy of is in that
 * set too: its binding cannot be read, and the date-free answer is not assumed for bytes the gate
 * cannot see.
 *
 * The artifact digest is `verifyArtifactHash` over the artifact's canonical text:
 * `verifyArtifactHash` is a byte check, so the caller's value is made into the one canonical
 * byte sequence rather than each loader inventing its own spelling.
 */
export function admitOfflineArtifact(request: OfflineArtifactRequest): OfflineAdmission {
  const bytes = utf8BytesOf(canonicalizeRestricted(request.artifact));
  if (!verifyArtifactHash({ bytes }, request.expectedSha256)) {
    return {
      kind: 'refused',
      reason: 'artifact_hash',
      expected: request.expectedSha256,
      actual: sha256HexOfBytes(bytes),
    };
  }
  const required = requiredPins(request.artifact);
  if (required.length === 0) return { kind: 'admitted' };
  return admitTablePins(required, request.tables, request.recordDate);
}
