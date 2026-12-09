import { andAll } from '../expr/logic.js';
import { compareCodePoints } from '../expr/strings.js';
import { AxiomError } from '../model/errors.js';
import { isRecord, isWireArray, wireMembers } from '../model/values.js';
import {
  refusalOf,
  rowKeyToken,
  rowKeyValue,
  toWireValue,
  wireDeclarationOf,
} from '../model/wire.js';
import type { BoundaryRefusal } from '../model/wire.js';
import type {
  CompiledField,
  CompiledRule,
  ComputedValue,
  ReportFacts,
  FieldRef,
  OnHidePolicy,
  Outcome,
  RuleResult,
  WireRecord,
  WireValue,
} from '../model/types.js';
import type { EvaluationInput } from '../model/access.js';
import type { CompiledSchema } from '../model/schema.js';
import { DEFERRED, UNKNOWN } from '../model/types.js';
import { fieldKey, mayRead, resolveProjectedAccess } from './access/projection.js';
import type { SnapshotAccess } from './access/projection.js';
import { createRedactionPredicate, mayQuoteProjected } from './access/window.js';
import type { AccessWindow } from './access/window.js';
import { permitsUserWrite } from './access/write.js';
import { assignedRowKeyOf, rowKeyOfItem } from './addressing.js';
import { assertArtifactReceipt } from './receipt.js';
import { artifactVisibility, isHiddenBy } from './visibility.js';

/**
 * The submission projection, `spec/semantics/canonical-v1.md` section 6.
 *
 * A projection reads one evaluated snapshot and decides, per target, whether the submission
 * carries it. Three policies meet here and none of them may be guessed:
 *
 * access: a value the device may not read is never exported, and the
 *   decision runs before the payload is touched so a withheld member's shape cannot leak;
 * visibility and `onHide`: a hidden field keeps its captured value unless
 *   the field's own policy — or the document's — is `exclude`;
 * signature coverage: a signature that travels must not outlive a value it
 *   binds, so exclusion is preflighted over the whole projection rather than noticed in
 *   field order.
 */

/** The evaluated snapshot one projection reads. */
export interface SubmissionSnapshot {
  /** The report the projection's visibility answer comes from. */
  readonly report: ReportFacts;
  /** The access projection that report rendered, so the two cannot disagree. */
  readonly access: SnapshotAccess;
  /**
   * The access window that produced `access`, when available.
   *
   * Supplies the single redaction (`isRedacted`) and `[ACCESS-1.3.4]` `mayQuote` authorities
   * directly; callers that construct `SnapshotAccess` directly may omit it, and the projection
   * falls back to the same underlying `createRedactionPredicate` and `mayQuoteProjected` helpers
   * over `input` and `access`.
   */
  readonly window?: AccessWindow | undefined;
  /**
   * The session's assigned-row manifest, when the record has identity the values do not carry.
   *
   * This is a projection's only channel for that manifest: the stateless export door states one
   * manifest for both its evaluation and this snapshot, and a session states its own committed
   * one, so neither can project rows an evaluation did not resolve.
   */
  readonly assignedRowKeys?:
    | ((fieldId: string) => readonly (string | number)[] | undefined)
    | undefined;
}

/** How a caller wants one evaluated snapshot projected. */
export interface SubmissionProjectionOptions {
  /**
   * Export exactly the values the principal may write: the body a client sends to the accept
   * door, where a non-writable binding is the server's stored record rather than the client's
   * claim.
   *
   * The default (`false`) is the full readable projection — the record this process would store,
   * including a `read_only` value it may read. The writable projection additionally carries a
   * natural row-key member (it is the row's identity, not a claim about its value) and a
   * `signature_ref` (system-origin evidence the door verifies against a capture), and it does not
   * withhold a covered value merely because it is not writable: the server holds that value, and
   * a signature the client sends is verified against the merged record.
   */
  readonly writableOnly?: boolean | undefined;
}

/**
 * How a stateless caller wants its record exported: the door that evaluates and then projects.
 *
 * A stateless call has no session to hold the identity of a host-assigned array, so it states that
 * manifest here and `exportSubmission` forwards it to the evaluation and to the snapshot it
 * projects. A projection of an already-evaluated snapshot takes `SubmissionProjectionOptions` and
 * reads the manifest from its snapshot, because the rows one evaluation named are the rows its
 * projection must resolve.
 */
export interface SubmissionExportOptions extends SubmissionProjectionOptions {
  /**
   * The committed ids of a host-assigned array, so a row-addressed rule, access entry or covered
   * signature names the row the session minted rather than a list position (`[IDENT-2.1.4]`).
   */
  readonly assignedRowKeys?:
    | ((fieldId: string) => readonly (string | number)[] | undefined)
    | undefined;
}

/**
 * The non-throwing outcome of projecting or exporting a submission.
 *
 * The `ok: true` arm carries the projected `WireRecord`, the aligned assigned-row `rowManifest`,
 * and the deduplicated, code-point-sorted `withheld` references (with natural-key values collapsed
 * per `[ACCESS-1.3.4]`). The `ok: false` arm carries the structured `BoundaryRefusal` that the
 * throwing doors raise as `AxiomError`.
 */
export type SubmissionExportResult =
  | {
      readonly ok: true;
      readonly values: WireRecord;
      readonly rowManifest: Readonly<Record<string, readonly string[]>>;
      readonly withheld: readonly string[];
    }
  | {
      readonly ok: false;
      readonly refusal: BoundaryRefusal;
    };

/** Omits a value the projection does not permit, without ever reading the value. */
const OMITTED: unique symbol = Symbol('omitted');

/**
 * One projection's state: the targets it withheld, the aligned assigned-row manifest, and every
 * signature it carries.
 *
 * A withheld target is recorded whichever policy withheld it, because signature coverage asks
 * whether a covered value travels, not why it did not.
 */
interface ProjectionState {
  /** Every reference the input held and the projection does not carry whole, by `fieldKey`. */
  readonly withheld: Map<string, FieldRef>;
  /** Public withheld keys with `[ACCESS-1.3.4]` natural-key collapse applied during the walk. */
  readonly publicWithheld: Set<string>;
  /** Assigned-row manifests aligned 1:1 with the exported rows of each assigned array. */
  readonly rowManifest: Record<string, readonly string[]>;
  /** Every signature reference the projection carries, with the path it is projected at. */
  readonly signatures: ProjectedSignature[];
}

/** Enclosing row context carried through the projection walk for `[ACCESS-1.3.4]` collapse. */
interface RowContext {
  readonly rowKey: string | number | undefined;
  /** The natural-key member `fieldId` of the enclosing array, when inside a natural-key row. */
  readonly naturalKeyFieldId: string | undefined;
  /** Whether the enclosing row's natural key may be stated in public `withheld` output. */
  readonly naturalKeyStateable: boolean;
  /** Whether the walk is currently inside an enclosing array row. */
  readonly insideArray: boolean;
}

const TOP_LEVEL_ROW: RowContext = {
  rowKey: undefined,
  naturalKeyFieldId: undefined,
  naturalKeyStateable: true,
  insideArray: false,
};

interface ProjectedSignature {
  readonly fieldId: string;
  readonly value: WireRecord;
  readonly path: string;
}

/** Everything one projection resolves against, including the document's hiding policy. */
interface Policies {
  readonly snapshot: SubmissionSnapshot;
  readonly document: OnHidePolicy;
  readonly isHidden: (fieldId: string) => boolean;
  /** Single redaction authority shared with `AccessWindow.isRedacted`. */
  readonly isRedacted: (ref: FieldRef) => boolean;
  /** Single `[ACCESS-1.3.4]` quoting authority delegated from `AccessWindow.mayQuote`. */
  readonly mayQuote: (ref: FieldRef) => boolean;
  /** The computed targets this projection carries, derived from the report it reads. */
  readonly computed: ReadonlyMap<string, ComputedTarget>;
  /** The row-scoped computed targets, keyed by the member one row owns. */
  readonly rowComputed: ReadonlyMap<string, RowComputedTarget>;
  /** Whether to carry only the values the principal may write: the body a client submits. */
  readonly writableOnly: boolean;
  /** The natural row-key members: a row's identity travels with the row it names. */
  readonly identityFields: ReadonlySet<string>;
}

/**
 * One computed target the projection carries.
 *
 * `sole` says a `compute` owns the field outright, so an undetermined entry omits the stored
 * value. A `defaultCompute` is not sole: while an override is active its stored value is the
 * field's value, and an undetermined default leaves that value in place.
 */
interface ComputedTarget {
  readonly entry: ComputedValue;
  readonly sole: boolean;
}

/**
 * A row-scoped computed target: one writer's entries for the rows it wrote, keyed by each
 * row's natural or assigned `rowKey` token. A row with no entry is still a target: a `compute`
 * omits the submitted member there, because the writer's answer is absent rather than the caller's.
 */
interface RowComputedTarget {
  readonly rows: ReadonlyMap<string, ComputedValue>;
  readonly sole: boolean;
}

/** An input target the caller did not supply, which the projection may still fill from a writer. */
const ABSENT_INPUT: unique symbol = Symbol('absent input');

/**
 * Refuses the export door's row-identity option at a projection, which takes that fact from its
 * snapshot.
 *
 * One manifest has to govern both halves of a call. Ignoring a stated manifest would project rows
 * the caller's evaluation never resolved, and reading it beside the snapshot's would let the two
 * disagree inside one call, so a caller that reaches for it here is told where it belongs instead
 * of receiving a projection that quietly answers for another row set.
 */
function assertProjectionOptions(options: object): void {
  // Options are structural: a class may state this member on its prototype, just as it may state
  // `writableOnly` there. Checking only own properties would silently drop that manifest.
  if (!('assignedRowKeys' in options)) return;
  throw new AxiomError(
    'ENGINE_ERROR',
    'a projection reads assignedRowKeys from its snapshot; state the manifest on the snapshot, or call exportSubmission, which forwards one manifest to the evaluation and the snapshot',
  );
}

function refFor(fieldId: string, rowKey: string | number | undefined): FieldRef {
  return rowKey === undefined ? { fieldId } : { fieldId, rowKey };
}

/**
 * The computed values one report states, keyed by the field each writer owns.
 *
 * The report is the record of what the evaluation produced, so the projection reads its
 * answers rather than resolving the overlay again: the computed `value` a rule result carries
 * is the same value a read of that field returned. A result that is `PASS` is decided — `null`
 * included, since it is the empty value of every domain — and `UNKNOWN`/`DEFERRED` are the two
 * sentinels an undetermined write records.
 */
function computedTargets(
  compiled: CompiledSchema,
  report: ReportFacts,
): ReadonlyMap<string, ComputedTarget> {
  const results = new Map<string, RuleResult[]>();
  for (const result of report.rules) {
    const collected = results.get(result.ruleId);
    if (collected === undefined) results.set(result.ruleId, [result]);
    else collected.push(result);
  }
  const targets = new Map<string, ComputedTarget>();
  for (const rule of compiled.rules ?? []) {
    if (rule.kind !== 'compute' && rule.kind !== 'defaultCompute') continue;
    // An item-scoped writer's values are keyed by row and projected by `rowComputedTargets`.
    if (rule.scope === 'item' || rule.fieldId === undefined) continue;
    const produced = results.get(rule.ruleId);
    if (produced === undefined || produced.length === 0) continue;
    const status = andAll(produced.map((result) => result.status));
    const entry: ComputedValue =
      status === 'PASS'
        ? { kind: 'decided', value: produced[0]?.value ?? null }
        : { kind: 'undetermined', sentinel: status === 'DEFERRED' ? DEFERRED : UNKNOWN };
    targets.set(rule.fieldId, { entry, sole: rule.kind === 'compute' });
  }
  return targets;
}

/**
 * The per-row values an evaluation produced, keyed by the row member each writer owns.
 *
 * A row's result is decided only when that row's own status is `PASS`; `null` is a decided
 * value. A row the writer could not produce has no entry the projection may substitute, so
 * an absent entry is as authoritative as an undetermined one for a sole `compute`.
 */
function rowComputedTargets(
  compiled: CompiledSchema,
  report: ReportFacts,
): ReadonlyMap<string, RowComputedTarget> {
  const results = new Map<string, RuleResult[]>();
  for (const result of report.rules) {
    const collected = results.get(result.ruleId);
    if (collected === undefined) results.set(result.ruleId, [result]);
    else collected.push(result);
  }
  const targets = new Map<string, RowComputedTarget>();
  for (const rule of compiled.rules ?? []) {
    if (rule.kind !== 'compute' && rule.kind !== 'defaultCompute') continue;
    if (rule.scope !== 'item' || rule.targetFieldId === undefined) continue;
    const rows = new Map<string, ComputedValue>();
    for (const result of results.get(rule.ruleId) ?? []) {
      if (result.rowKey === undefined) continue;
      const entry: ComputedValue =
        result.status === 'PASS'
          ? { kind: 'decided', value: result.value ?? null }
          : { kind: 'undetermined', sentinel: result.status === 'DEFERRED' ? DEFERRED : UNKNOWN };
      rows.set(rowKeyToken(result.rowKey), entry);
    }
    targets.set(rule.targetFieldId, { rows, sole: rule.kind === 'compute' });
  }
  return targets;
}

/** Whether a writer owns a member of `field`, at any depth. */
function hasComputedWithin(
  field: CompiledField,
  computed: ReadonlyMap<string, ComputedTarget>,
): boolean {
  return (field.fields ?? []).some(
    (member) => computed.has(member.fieldId) || hasComputedWithin(member, computed),
  );
}

/**
 * The natural row-key members of every declared array, at any depth.
 *
 * A row's key is its identity, not a claim about its value: a client that may not write the key
 * member still states it in the body, because a row without its key addresses nothing. The
 * writable projection therefore carries it with the row, and nothing else it may not write.
 */
function identityFieldsOf(fields: readonly CompiledField[], into: Set<string>): Set<string> {
  for (const field of fields) {
    const key = field.rowKey;
    if (key?.mode === 'natural' && key.fieldId !== undefined) into.add(key.fieldId);
    if (field.fields !== undefined) identityFieldsOf(field.fields, into);
  }
  return into;
}

/**
 * Whether a value is the principal's to submit: a user write the access permits, a natural
 * row-key member (the row's identity), or a `signature_ref` (system-origin evidence the door
 * verifies against a capture, never a user write).
 */
function isWritableValue(field: CompiledField, ref: FieldRef, policies: Policies): boolean {
  if (field.primitive === 'signature_ref') return true;
  if (policies.identityFields.has(field.fieldId)) return true;
  return permitsUserWrite(
    resolveProjectedAccess(
      policies.snapshot.access.access,
      ref,
      policies.snapshot.access.sessionWrites,
    ),
  );
}

/**
 * Whether this declaration's value is withheld.
 *
 * Access first: a value the device may not read is not its to submit. Then the hiding
 * policy, which decides only what a hidden value means: a visible value travels whatever
 * its policy says, and the policy a field declares is its own, so a member of a preserved
 * container is still decided by the member.
 */
function isWithheld(field: CompiledField, ref: FieldRef, policies: Policies): boolean {
  if (policies.isRedacted(ref)) return true;
  if (!mayRead(policies.snapshot.access.access, ref, policies.snapshot.access.sessionWrites)) {
    return true;
  }
  if (!policies.isHidden(field.fieldId)) return false;
  return (field.onHide ?? policies.document) === 'exclude';
}

/**
 * Reconciles a host-assigned manifest against an exported array's length, returning a fresh
 * string id list when every entry is a valid unique assigned row key, or `undefined` otherwise.
 */
function reconciledAssignedManifest(
  manifest: readonly (string | number)[] | undefined,
  count: number,
): readonly string[] | undefined {
  if (manifest === undefined || manifest.length !== count) return undefined;
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const entry of manifest) {
    const id = assignedRowKeyOf(entry);
    if (id === undefined || seen.has(id)) return undefined;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/**
 * Whether a natural-key row's identity may be stated in public `withheld` output under
 * `[ACCESS-1.3.4]`: delegates quoting eligibility to `AccessWindow.mayQuote` and layers the
 * projection-specific hidden-with-exclude and undetermined sole-writer checks.
 */
function isNaturalKeyStateable(
  arrayField: CompiledField,
  itemKey: string | number | undefined,
  policies: Policies,
): boolean {
  if (arrayField.rowKey?.mode !== 'natural') return true;
  const keyFieldId = arrayField.rowKey.fieldId;
  if (keyFieldId === undefined || itemKey === undefined) return false;
  const keyField = arrayField.fields?.find((member) => member.fieldId === keyFieldId);
  if (keyField === undefined) return false;
  const fieldRef: FieldRef = { fieldId: keyFieldId };
  const rowRef: FieldRef = { fieldId: keyFieldId, rowKey: itemKey };
  if (!policies.mayQuote(fieldRef) || !policies.mayQuote(rowRef)) return false;
  if (policies.isHidden(keyFieldId) && (keyField.onHide ?? policies.document) === 'exclude') {
    return false;
  }
  const fieldTarget = policies.computed.get(keyFieldId);
  if (fieldTarget !== undefined && fieldTarget.sole && fieldTarget.entry.kind !== 'decided') {
    return false;
  }
  const rowTarget = policies.rowComputed.get(keyFieldId);
  if (rowTarget !== undefined && rowTarget.sole) {
    const entry = rowTarget.rows.get(rowKeyToken(itemKey));
    if (entry?.kind !== 'decided') return false;
  }
  return true;
}

/**
 * Records a withheld reference for both internal signature-coverage checks and the public
 * `withheld` list, collapsing natural keys to `ref.fieldId` whenever stating the key would
 * disclose a withheld or unquotable natural-key value (`[ACCESS-1.3.4]`).
 */
function recordWithheld(
  state: ProjectionState,
  ref: FieldRef,
  rowContext: RowContext,
  collapseRowKey = false,
): void {
  const key = fieldKey(ref);
  state.withheld.set(key, ref);
  if (ref.rowKey === undefined || collapseRowKey) {
    state.publicWithheld.add(ref.fieldId);
    return;
  }
  if (
    rowContext.naturalKeyFieldId !== undefined &&
    (ref.fieldId === rowContext.naturalKeyFieldId || !rowContext.naturalKeyStateable)
  ) {
    state.publicWithheld.add(ref.fieldId);
    return;
  }
  state.publicWithheld.add(key);
}

/** Whether one present member of an unkeyed or nested assigned array row is protected from wholesale replacement. */
function isProtectedMember(field: CompiledField, ref: FieldRef, policies: Policies): boolean {
  if (field.primitive === 'signature_ref') return true;
  if (policies.isRedacted(ref)) return true;
  const access = resolveProjectedAccess(
    policies.snapshot.access.access,
    ref,
    policies.snapshot.access.sessionWrites,
  );
  return !permitsUserWrite(access);
}

/** Whether a record inside a nested assigned/unkeyed array row carries any protected descendant. */
function hasProtectedRecordContent(
  members: readonly CompiledField[],
  record: Readonly<Record<string, unknown>>,
  rowKey: string | number | undefined,
  policies: Policies,
): boolean {
  for (const member of members) {
    if (!Object.hasOwn(record, member.fieldId)) continue;
    const value = record[member.fieldId];
    if (value === undefined) continue;
    const memberRef = refFor(member.fieldId, rowKey);
    if (isProtectedMember(member, memberRef, policies)) return true;
    if (member.primitive === 'record' && isRecord(value)) {
      if (hasProtectedRecordContent(member.fields ?? [], value, rowKey, policies)) return true;
    } else if (member.primitive === 'array' && Array.isArray(value)) {
      if (hasProtectedArrayContent(member, value, policies)) return true;
    }
  }
  return false;
}

/**
 * Whether a nested assigned or unkeyed record array carries any protected row or member
 * (`read_only`, `masked`, `hidden`, redacted, or `signature_ref`) that admission would refuse to
 * replace wholesale under v1's no-nested-composite-identity boundary.
 */
function hasProtectedArrayContent(
  field: CompiledField,
  rows: readonly unknown[],
  policies: Policies,
): boolean {
  const itemFields = field.fields ?? [];
  for (let index = 0; index < rows.length; index += 1) {
    const item = rows[index];
    const rowKey =
      field.rowKey?.mode === 'natural' ? rowKeyOfItem(field, rows, index, undefined) : undefined;
    if (rowKey !== undefined) {
      const rowRef: FieldRef = { fieldId: field.fieldId, rowKey };
      if (policies.isRedacted(rowRef)) return true;
      const access = resolveProjectedAccess(
        policies.snapshot.access.access,
        rowRef,
        policies.snapshot.access.sessionWrites,
      );
      if (!permitsUserWrite(access)) return true;
      if (
        !mayRead(policies.snapshot.access.access, rowRef, policies.snapshot.access.sessionWrites)
      ) {
        return true;
      }
    }
    if (itemFields.length > 0 && isRecord(item)) {
      if (hasProtectedRecordContent(itemFields, item, rowKey, policies)) return true;
    }
  }
  return false;
}

/**
 * Projects one value for submission: access, then the declaration, then the value.
 *
 * A reference the projection may not export is decided before the payload is touched, so a
 * withheld member's shape can never abort the export or reach a diagnostic. A declared member
 * that *is* exported is validated through the wire contract at the leaf, and a member the
 * declaration does not name is refused by name only — silently dropping it would hide
 * invalid input, and reading it would validate what must never leave.
 */
function projectValue(
  field: CompiledField,
  raw: unknown,
  rowContext: RowContext,
  path: string,
  policies: Policies,
  state: ProjectionState,
): WireValue | typeof OMITTED {
  const { rowKey } = rowContext;
  const ref = refFor(field.fieldId, rowKey);
  // Access and `onHide` are decided before the payload — including a computed one — is touched,
  // so a value the device may not export never reaches the projection's output.
  if (isWithheld(field, ref, policies)) {
    recordWithheld(state, ref, rowContext);
    return OMITTED;
  }
  // A writable submission carries only the principal's answers. A non-writable value is the
  // server's record, so it is not this body's claim: it is omitted, and *not* recorded as
  // withheld — the server holds it, and a signature the client sends is verified against the
  // merged record rather than refused for a value the body never had to carry.
  if (policies.writableOnly && !isWritableValue(field, ref, policies)) return OMITTED;
  // A writer's decided result is the field's value. An undetermined `compute` omits the field
  // entirely: falling back to the submitted value is the stale write this projection exists to
  // keep out. A `defaultCompute` keeps the stored value, which may be a user override.
  const target = policies.computed.get(field.fieldId);
  let source = raw;
  if (target !== undefined) {
    if (target.entry.kind === 'decided') source = target.entry.value;
    else if (target.sole) {
      recordWithheld(state, ref, rowContext);
      return OMITTED;
    }
  }
  // A row-scoped writer owns the member in the rows it wrote. Its entry is addressed by the
  // row's natural key, so one row's answer never replaces a sibling's submitted value.
  const rowTarget = policies.rowComputed.get(field.fieldId);
  if (rowTarget !== undefined) {
    const entry = rowKey === undefined ? undefined : rowTarget.rows.get(rowKeyToken(rowKey));
    if (entry?.kind === 'decided') {
      source = entry.value;
    } else if (rowTarget.sole) {
      // No decided entry for this row: the sole writer produced nothing here, so the
      // submitted member is not the field's value and must not travel.
      recordWithheld(state, ref, rowContext);
      return OMITTED;
    }
  }
  if (source === ABSENT_INPUT) {
    // A record absent from the submission may still hold a computed member.
    if (field.primitive === 'record' && hasComputedWithin(field, policies.computed)) {
      return projectMembers(field, {}, rowContext, path, policies, state);
    }
    return OMITTED;
  }
  // A cleared container is a value the form holds: the wire contract admits `null` for every
  // declaration, so it travels as `null` rather than refusing the export a caller cannot avoid.
  if (source === null) return toWireValue(source, path, field);
  if (field.primitive === 'record') {
    if (!isRecord(source)) {
      throw new AxiomError('ENGINE_ERROR', `not a record: ${path}`, path);
    }
    return projectMembers(field, source, rowContext, path, policies, state);
  }
  if (field.primitive === 'array') {
    if (!Array.isArray(source)) {
      throw new AxiomError('ENGINE_ERROR', `not a list: ${path}`, path);
    }
    if (field.items !== undefined) {
      // A scalar or attachment array has no rows to withhold: its items are values, so
      // access is decided for the field itself before any element is exported, and the whole
      // list is read against its item domain in one place.
      const exported = toWireValue(source, path, wireDeclarationOf(field));
      if (rowKey === undefined && field.rowKey?.mode === 'assigned') {
        const reconciled = reconciledAssignedManifest(
          policies.snapshot.assignedRowKeys?.(field.fieldId),
          source.length,
        );
        if (reconciled !== undefined) state.rowManifest[field.fieldId] = reconciled;
      }
      return exported;
    }
    // Nested assigned and unkeyed record arrays have no v1 composite identity: emitting a sparse
    // writable-only replacement body when the held rows contain any protected member would cause
    // admission to refuse its own export. Omit the nested array and record it as withheld so
    // admission preserves the server's held nested rows.
    if (
      policies.writableOnly &&
      rowContext.insideArray &&
      field.rowKey?.mode !== 'natural' &&
      hasProtectedArrayContent(field, source, policies)
    ) {
      recordWithheld(state, ref, rowContext);
      return OMITTED;
    }
    const items: WireValue[] = [];
    const assignedManifest =
      !rowContext.insideArray && field.rowKey?.mode === 'assigned'
        ? policies.snapshot.assignedRowKeys?.(field.fieldId)
        : undefined;
    const reconciled =
      !rowContext.insideArray && field.rowKey?.mode === 'assigned'
        ? reconciledAssignedManifest(assignedManifest, source.length)
        : undefined;
    const exportedIds: string[] | undefined = reconciled === undefined ? undefined : [];
    const naturalKeyFieldId = field.rowKey?.mode === 'natural' ? field.rowKey.fieldId : undefined;
    for (const [index, item] of source.entries()) {
      if (!isRecord(item)) {
        throw new AxiomError('ENGINE_ERROR', `not a record: ${path}[${String(index)}]`, path);
      }
      // The row's own access is decided before any of its members are projected, so a
      // withheld row is dropped whole and its members are never even read. The key is the
      // addressing authority's answer for this list: a natural member, or the manifest's id once
      // it names one per row, never an id paired with a position it does not reconcile with.
      const itemKey = rowKeyOfItem(field, source, index, assignedManifest);
      const rowRef = refFor(field.fieldId, itemKey);
      // A row the server redacted is not this device's to export, even when the caller still
      // holds a stale local copy. Row-scoped array redactions already collapsed to the array
      // declaration above; this check guards any remaining per-row read restriction and records
      // the withheld row so a signature over it refuses to travel.
      if (
        policies.isRedacted(rowRef) ||
        !mayRead(policies.snapshot.access.access, rowRef, policies.snapshot.access.sessionWrites)
      ) {
        // A withheld row of a natural-key array must never spell its natural key (`[ACCESS-1.3.4]`).
        recordWithheld(state, rowRef, rowContext, field.rowKey?.mode === 'natural');
        continue;
      }
      // A row the principal may not write is the server's record, not this body's answer.
      if (policies.writableOnly && !isWritableValue(field, rowRef, policies)) continue;
      const childRowContext: RowContext = {
        rowKey: itemKey,
        naturalKeyFieldId,
        naturalKeyStateable: isNaturalKeyStateable(field, itemKey, policies),
        insideArray: true,
      };
      items.push(
        projectMembers(field, item, childRowContext, `${path}[${String(index)}]`, policies, state),
      );
      if (exportedIds !== undefined) {
        const id = reconciled?.[index];
        if (id !== undefined) exportedIds.push(id);
      }
    }
    if (exportedIds !== undefined) state.rowManifest[field.fieldId] = exportedIds;
    return items;
  }
  const value = toWireValue(source, path, field);
  if (field.primitive === 'signature_ref') {
    const members = wireMembers(value);
    if (members !== undefined) {
      state.signatures.push({ fieldId: field.fieldId, value: members, path });
    }
  }
  return value;
}

/** Every declared, permitted member of one record, validated only once it is exported. */
function projectMembers(
  field: CompiledField,
  record: Record<string, unknown>,
  rowContext: RowContext,
  path: string,
  policies: Policies,
  state: ProjectionState,
): WireRecord {
  const declared = new Set((field.fields ?? []).map((member) => member.fieldId));
  for (const name of Object.keys(record)) {
    if (declared.has(name)) continue;
    throw new AxiomError('ENGINE_ERROR', `undeclared member: ${path}.${name}`, `${path}.${name}`);
  }
  const projected: Record<string, WireValue> = {};
  for (const member of field.fields ?? []) {
    const present = Object.hasOwn(record, member.fieldId) && record[member.fieldId] !== undefined;
    // A member no input supplies can still be written by a computed target or hold one,
    // including a per-row writer's member for this row.
    const rowTarget = policies.rowComputed.get(member.fieldId);
    if (
      !present &&
      !policies.computed.has(member.fieldId) &&
      rowTarget === undefined &&
      !hasComputedWithin(member, policies.computed)
    ) {
      continue;
    }
    const child = present ? record[member.fieldId] : ABSENT_INPUT;
    const next = projectValue(
      member,
      child,
      rowContext,
      `${path}.${member.fieldId}`,
      policies,
      state,
    );
    if (next !== OMITTED) projected[member.fieldId] = next;
  }
  return projected;
}

/** Each rule's outcome in this report, folded the way its own evaluation folded it. */
function ruleStatuses(report: ReportFacts): ReadonlyMap<string, Outcome> {
  const collected = new Map<string, Outcome[]>();
  for (const result of report.rules) {
    const statuses = collected.get(result.ruleId);
    if (statuses === undefined) collected.set(result.ruleId, [result.status]);
    else statuses.push(result.status);
  }
  return new Map([...collected].map(([ruleId, statuses]) => [ruleId, andAll(statuses)]));
}

/**
 * The covered targets one carried signature declares. The value already
 * passed the wire reader's `signature_ref` check, so a member read here is a reference the
 * contract admits; a hand-built value that is not one simply covers nothing.
 */
function coveredTargets(value: WireRecord): readonly FieldRef[] {
  const targets = value['coveredTargets'];
  if (targets === undefined || !isWireArray(targets)) return [];
  const refs: FieldRef[] = [];
  for (const raw of targets) {
    const members = wireMembers(raw);
    const fieldId = members?.['fieldId'];
    if (typeof fieldId !== 'string') continue;
    const rowKey = rowKeyValue(members?.['rowKey']);
    refs.push(rowKey === undefined ? { fieldId } : { fieldId, rowKey });
  }
  return refs;
}

/**
 * Every declared field's path, for the ids this artifact declares exactly once. An id two
 * declarations share is left out, because a reference the artifact answers two ways is not a
 * reference.
 */
function declarationPaths(compiled: CompiledSchema): ReadonlyMap<string, string> {
  const paths = new Map<string, string>();
  const shared = new Set<string>();
  const visit = (members: readonly CompiledField[], prefix: string): void => {
    for (const member of members) {
      const path = prefix === '' ? member.fieldId : `${prefix}.${member.fieldId}`;
      if (paths.has(member.fieldId)) shared.add(member.fieldId);
      paths.set(member.fieldId, path);
      visit(member.fields ?? [], path);
    }
  };
  visit(compiled.fields, '');
  for (const fieldId of shared) paths.delete(fieldId);
  return paths;
}

/**
 * Every withheld reference this process has compared while checking a signature's coverage.
 *
 * A measurement hook, never an input: no decision reads it. A projection's signature check asks,
 * for each covered target, whether some withheld value sits below it. Answering that by walking
 * the withheld set per target is the targets times the withheld references; the index built
 * below answers it from the declarations, so the count is the references once.
 */
let withheldComparisons = 0;

/** The withheld references compared since the process started. */
export function projectionWithheldComparisons(): number {
  return withheldComparisons;
}

/** Where each field's declared value sits, as the ancestor ids that hold it. */
interface WithheldIndex {
  /** Target field ids with a field-wide withheld descendant. */
  readonly fieldWideBelow: ReadonlySet<string>;
  /** Target field id to the row keys withheld below it. */
  readonly rowsBelow: ReadonlyMap<string, ReadonlySet<string>>;
  /** Field ids that carry at least one row-specific withheld reference. */
  readonly fieldsWithRows: ReadonlySet<string>;
}

/**
 * Indexes the withheld references by the declarations above them, built once per projection.
 *
 * A withheld reference below a target is a reference whose declared path the target's path
 * prefixes. Walking the reference's own ancestors once turns that "any descendant?" question
 * into a set membership test per target, so the signature check is linear in the references
 * and the targets rather than their product.
 */
function withheldIndex(
  withheld: ReadonlyMap<string, FieldRef>,
  paths: ReadonlyMap<string, string>,
): WithheldIndex {
  const fieldWideBelow = new Set<string>();
  const rowsBelow = new Map<string, Set<string>>();
  const fieldsWithRows = new Set<string>();
  for (const ref of withheld.values()) {
    withheldComparisons += 1;
    if (ref.rowKey !== undefined) fieldsWithRows.add(ref.fieldId);
    const path = paths.get(ref.fieldId);
    if (path === undefined) continue;
    const segments = path.split('.');
    for (let index = 1; index < segments.length; index += 1) {
      const ancestor = segments[index - 1];
      if (ancestor === undefined) continue;
      if (ref.rowKey === undefined) {
        fieldWideBelow.add(ancestor);
        continue;
      }
      const rows = rowsBelow.get(ancestor);
      if (rows === undefined) rowsBelow.set(ancestor, new Set([rowKeyToken(ref.rowKey)]));
      else rows.add(rowKeyToken(ref.rowKey));
    }
  }
  return { fieldWideBelow, rowsBelow, fieldsWithRows };
}

/**
 * Whether the projection withholds the value a covered target names — the target itself, a
 * container that holds it, or part of the value it binds. A target this artifact does not
 * resolve is not withheld: the projection drops a value only at a declaration it carries, so a
 * target no declaration names never had one to drop.
 */
function withholds(
  target: FieldRef,
  withheld: ReadonlyMap<string, FieldRef>,
  paths: ReadonlyMap<string, string>,
  index: WithheldIndex,
): boolean {
  if (withholdsTarget(target, withheld, paths)) return true;
  return withholdsBelow(target, index);
}

/** The target itself, or any container above it, is withheld — field-wide or for its row. */
function withholdsTarget(
  target: FieldRef,
  withheld: ReadonlyMap<string, FieldRef>,
  paths: ReadonlyMap<string, string>,
): boolean {
  if (withheld.has(fieldKey(target))) return true;
  const path = paths.get(target.fieldId);
  if (path === undefined) return false;
  for (const declared of path.split('.')) {
    if (withheld.has(fieldKey({ fieldId: declared }))) return true;
    if (
      target.rowKey !== undefined &&
      withheld.has(fieldKey({ fieldId: declared, rowKey: target.rowKey }))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Part of the value the target binds is withheld.
 *
 * A covered target binds the value behind it, so a `record` whose member the projection drops,
 * a list whose row it shortens and a row whose member it withholds are all values the digest
 * was not computed over: exporting the signature would leave it describing data the submission
 * does not carry. A target bound to a row binds that row, so only that row's members (or a
 * field-wide withholding across every row) count.
 *
 * The three answers come from the index rather than a walk of the withheld set: a row of the
 * covered list itself, a field-wide withholding below the target, and a row-specific one below
 * it that names the target's row. Each is a set or map hit, so a signature over many targets
 * beside many withheld references is the two counts rather than their product.
 */
function withholdsBelow(target: FieldRef, index: WithheldIndex): boolean {
  if (target.rowKey === undefined && index.fieldsWithRows.has(target.fieldId)) return true;
  if (index.fieldWideBelow.has(target.fieldId)) return true;
  const rows = index.rowsBelow.get(target.fieldId);
  if (rows === undefined) return false;
  return target.rowKey === undefined ? true : rows.has(rowKeyToken(target.rowKey));
}

/**
 * Refuses an export that would carry a signature while withholding a value it binds,
 * The whole projection is walked first and the refusal comes before any
 * value is returned, so the answer cannot depend on which field the walk reached first.
 */
function assertSignaturesCarried(compiled: CompiledSchema, state: ProjectionState): void {
  if (state.signatures.length === 0) return;
  const paths = declarationPaths(compiled);
  const index = withheldIndex(state.withheld, paths);
  for (const signature of state.signatures) {
    for (const target of coveredTargets(signature.value)) {
      if (!withholds(target, state.withheld, paths, index)) continue;
      throw new AxiomError(
        'SIGNATURE_COVER_EXCLUDED',
        `signature field \`${signature.fieldId}\` covers ${fieldKey(target)}, which the submission leaves out or carries only in part; a signature must not travel without the values it binds`,
        signature.path,
      );
    }
  }
}

/**
 * Internal single-walk projection shared by `projectSubmission`, `tryProjectSubmission`, and
 * `Engine.rowManifest({ writableOnly: true })`.
 */
export function projectSubmissionWalk(
  compiled: CompiledSchema,
  input: EvaluationInput,
  snapshot: SubmissionSnapshot,
  options: SubmissionProjectionOptions = {},
): {
  readonly values: WireRecord;
  readonly rowManifest: Readonly<Record<string, readonly string[]>>;
  readonly withheld: readonly string[];
  readonly state: ProjectionState;
} {
  assertProjectionOptions(options);
  // An item-scoped writer that names no row member has nothing the projection can address;
  // refusing keeps a submission from silently dropping the write. A writer that declares
  // `targetFieldId` is projected per row below.
  for (const rule of compiled.rules ?? []) {
    if (
      (rule.kind === 'compute' || rule.kind === 'defaultCompute') &&
      rule.scope === 'item' &&
      rule.targetFieldId === undefined
    ) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `rule \`${rule.ruleId}\` is an item-scoped ${rule.kind} with no targetFieldId, so the submission cannot carry its value`,
        rule.ruleId,
      );
    }
  }
  const visibility = artifactVisibility(compiled);
  const statuses = ruleStatuses(snapshot.report);
  const computed = computedTargets(compiled, snapshot.report);
  const rowComputed = rowComputedTargets(compiled, snapshot.report);
  const window = snapshot.window;
  const isRedacted: (ref: FieldRef) => boolean =
    window !== undefined
      ? (ref) => window.isRedacted(ref)
      : createRedactionPredicate(compiled.fields, input.redacted, input.sessionWrites);
  const mayQuote: (ref: FieldRef) => boolean =
    window !== undefined
      ? (ref) => window.mayQuote(ref)
      : (ref) => mayQuoteProjected(snapshot.access.access, isRedacted, ref);
  const policies: Policies = {
    snapshot,
    isRedacted,
    mayQuote,
    document: compiled.onHide ?? 'preserve',
    isHidden: (fieldId) =>
      isHiddenBy(visibility, (rule: CompiledRule) => statuses.get(rule.ruleId), fieldId),
    computed,
    rowComputed,
    writableOnly: options.writableOnly === true,
    identityFields: identityFieldsOf(compiled.fields, new Set()),
  };
  const state: ProjectionState = {
    withheld: new Map(),
    publicWithheld: new Set(),
    rowManifest: {},
    signatures: [],
  };
  const values: Record<string, WireValue> = {};
  for (const field of compiled.fields) {
    const raw = Object.hasOwn(input.values, field.fieldId)
      ? input.values[field.fieldId]
      : undefined;
    const supplied = raw !== undefined;
    // A field no input supplies is still exported when a writer owns it or a member of it.
    if (!supplied && !computed.has(field.fieldId) && !hasComputedWithin(field, computed)) {
      continue;
    }
    const projected = projectValue(
      field,
      supplied ? raw : ABSENT_INPUT,
      TOP_LEVEL_ROW,
      `$.values.${field.fieldId}`,
      policies,
      state,
    );
    if (projected !== OMITTED) values[field.fieldId] = projected;
  }
  return {
    values,
    rowManifest: state.rowManifest,
    withheld: [...state.publicWithheld].sort(compareCodePoints),
    state,
  };
}

/**
 * The submission projection of one evaluated snapshot: a pure function of
 * the artifact, the caller's values and the report that evaluation produced. It never mutates
 * `input` and never reads a clock; the only port it can reach is the caller's `lookup`, through
 * the evaluation it derives its snapshot from.
 */
export function projectSubmission(
  compiled: CompiledSchema,
  input: EvaluationInput,
  snapshot: SubmissionSnapshot,
  options: SubmissionProjectionOptions = {},
): WireRecord {
  assertArtifactReceipt(compiled);
  const walked = projectSubmissionWalk(compiled, input, snapshot, options);
  // A value the projection withholds — hidden, masked, redacted, or a `write_only` this session
  // did not write — must not be bound by a signature that travels. A value omitted only because
  // the principal may not write it is not withheld: the server holds it, so the server can verify
  // the signature against its own record.
  assertSignaturesCarried(compiled, walked.state);
  return walked.values;
}

/**
 * Non-throwing submission projection of one evaluated snapshot.
 *
 * Computes the projected `WireRecord`, aligned assigned-row `rowManifest`, and deduplicated
 * code-point-sorted `withheld` references (with `[ACCESS-1.3.4]` natural-key collapse) in a single
 * walk over the record and access projection, returning `{ ok: false, refusal }` instead of
 * throwing `AxiomError`. An invalid compiled artifact receipt still throws `TypeError`.
 */
export function tryProjectSubmission(
  compiled: CompiledSchema,
  input: EvaluationInput,
  snapshot: SubmissionSnapshot,
  options: SubmissionProjectionOptions = {},
): SubmissionExportResult {
  assertArtifactReceipt(compiled);
  try {
    const walked = projectSubmissionWalk(compiled, input, snapshot, options);
    assertSignaturesCarried(compiled, walked.state);
    return {
      ok: true,
      values: walked.values,
      rowManifest: walked.rowManifest,
      withheld: walked.withheld,
    };
  } catch (error) {
    if (error instanceof AxiomError) return { ok: false, refusal: refusalOf(error) };
    throw error;
  }
}
