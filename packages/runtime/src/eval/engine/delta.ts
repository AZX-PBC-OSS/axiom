import { assertNever } from '../../model/errors.js';
import { canonicalizeRestricted } from '../../canonical/jcs.js';
import type { CompiledField, FieldRef, WireValue } from '../../model/types.js';
import type { CompiledSchema } from '../../model/schema.js';
import { isWireArray, sameWireValue } from '../../model/values.js';
import { rowKeyToken } from '../../model/wire.js';
import { fieldKey } from '../access/projection.js';
import type { FieldComputation, FormRowState } from '../state/field-state.js';
import type { ValueState } from '../state/value-state.js';
import type { FormBlocker } from '../state/readiness.js';
import { declarationFor, heldValueOf } from './ops.js';
import type { EngineOperation, StructuralWrite } from './ops.js';
import type { SessionState } from './session.js';
import { noteBlockerIdentity } from '../state/measurement.js';
import { rowKeyOfItem } from '../addressing.js';
import { fieldIndex, rowStateOf } from './snapshot.js';

/**
 * What a proposed change set would move, stated as data, `[ENGINE-8.2.1]`.
 *
 * It is a pure fact about two derived states: the committed one the candidate was derived from
 * and the one the candidate shows. Nothing here is a second evaluation — every member is read
 * from those states and the operations the caller proposed — so a host
 * can show a confirmation before applying, and the applying commit is the same one a keystroke
 * performs.
 *
 * The two digest members name the reports the two states decided, so a host can tell a delta
 * that changed nothing from one whose report moved without sealing either report itself.
 */
export interface CandidateDelta {
  readonly baseReportHash: string;
  readonly candidateReportHash: string;
  /** Blockers the candidate states that committed state does not. */
  readonly addedBlockers: readonly FormBlocker[];
  /** Blockers committed state states that the candidate does not. */
  readonly clearedBlockers: readonly FormBlocker[];
  /** Every system-computed value the change set moved, or that it left unreadable. */
  readonly changedComputations: readonly ChangedComputation[];
  /** Checks the change set left this device unable to decide. */
  readonly pendingChecks: readonly PendingCheck[];
  /** Every value, `null` or `remove` target whose committed value the change set replaces. */
  readonly overwrittenValues: readonly FieldRef[];
  /** Every row the change set appended or removed, with the identity the array addresses it by. */
  readonly structuralChanges: readonly StructuralWrite[];
  /**
   * Every host option source whose domain the change set makes stale.
   *
   * A written field reaches its declared ancestors and, because writing a container replaces the
   * members below it, its declared descendants. A write of the value committed state already
   * holds stales a dependent page too: the page is answered for the state it was loaded against,
   * and retaining it on a no-op write would be the open direction. The conservative answer is
   * the safe one.
   */
  readonly staleDomains: readonly string[];
}

/**
 * One system-computed value the change set moved.
 *
 * `withheld` is stated instead of the two sides whenever the access answer keeps either of them
 * from this reader, so a delta never carries a value the device may not show. A side that holds
 * no value at all (a writer that has not decided) is simply absent.
 */
export interface ChangedComputation {
  readonly fieldId: string;
  readonly rowKey?: string | number;
  readonly before?: WireValue;
  readonly after?: WireValue;
  readonly withheld?: true;
}

/** One check a change set left undecided, named by the rule that could not decide it. */
export interface PendingCheck {
  readonly ruleId: string;
  readonly status: 'DEFERRED' | 'UNKNOWN';
}

/** The two derived states a delta describes, the change set between them, and their digests. */
export interface DeltaChange {
  readonly operations: readonly EngineOperation[];
  readonly structuralWrites: readonly StructuralWrite[];
  readonly baseReportHash: string;
  readonly candidateReportHash: string;
  /** Both blocker lists, already identified once by the caller that derived the candidate. */
  readonly blockers: IdentifiedBlockers;
}

/**
 * The identity one blocker is compared by, `[ENGINE-8.2.2]`.
 *
 * Two blockers with the same identity are the same failure of the same binding, so a change set
 * that leaves one standing neither adds nor clears it. The members are the ones the contract
 * names: the kind, the rule, gate or screen that decided it, the field, the row and the message.
 * An `unavailableOption` also carries the held code, so replacing unavailable code A with code B
 * is one cleared blocker and one added one even when the reason is identical or absent; an
 * `invalidOption` carries the refused value or path for the same reason. A message payload
 * (`params`) is not identity: the failure is the same failure when its sentence's arguments move.
 *
 * The canonical text is the key, so an integer row key and its text spelling never collide and a
 * record-shaped refused value compares by its bytes.
 */
function blockerIdentity(blocker: FormBlocker): string {
  noteBlockerIdentity();
  const row = 'rowKey' in blocker ? (blocker.rowKey ?? null) : null;
  switch (blocker.kind) {
    case 'rule':
      return canonicalizeRestricted([
        'rule',
        blocker.ruleId,
        blocker.fieldId ?? null,
        row,
        blocker.messageKey,
      ]);
    case 'required':
      return canonicalizeRestricted(['required', blocker.fieldId, row, blocker.messageKey ?? null]);
    case 'gate':
      return canonicalizeRestricted(['gate', blocker.gateId, blocker.itemId, blocker.messageKey]);
    case 'cardinality':
      return canonicalizeRestricted(['cardinality', blocker.fieldId, blocker.bound]);
    case 'scale':
      return canonicalizeRestricted(['scale', blocker.fieldId, row, blocker.member]);
    case 'media':
      return canonicalizeRestricted([
        'media',
        blocker.fieldId,
        row,
        blocker.index ?? null,
        blocker.member,
      ]);
    case 'rowCount':
      return canonicalizeRestricted(['rowCount', blocker.fieldId]);
    case 'invalidOption':
      return canonicalizeRestricted([
        'invalidOption',
        blocker.fieldId,
        row,
        blocker.path ?? null,
        blocker.value ?? null,
      ]);
    case 'screen':
      return canonicalizeRestricted(['screen', blocker.screenId, blocker.messageKey ?? null]);
    case 'unavailableOption':
      return canonicalizeRestricted([
        'unavailableOption',
        blocker.fieldId,
        row,
        blocker.code,
        blocker.messageKey ?? null,
      ]);
    default:
      // A new blocker kind must state the identity it is compared by, not share one silently.
      return assertNever(blocker);
  }
}

/** One blocker beside the canonical identity it is compared by. */
interface IdentifiedBlocker {
  readonly blocker: FormBlocker;
  readonly identity: string;
}

/**
 * Both blocker lists one delta compares, identified once.
 *
 * The added and cleared sets each test the other side, so building the identity inside both
 * filters canonicalised every blocker twice per delta. This pair makes one canonicalisation per
 * blocker the answer of the whole comparison, and the added and cleared answers derived from it
 * are frozen so the eager answer `propose` states and `delta.addedBlockers` can be one instance.
 * Only the two answers are retained: the identity entries themselves are the comparison's
 * working set and are released with `identifyBlockers`.
 */
export interface IdentifiedBlockers {
  /** The candidate's blockers committed state does not state, in the candidate's order. */
  readonly added: readonly FormBlocker[];
  /** Committed state's blockers the candidate does not state, in committed state's order. */
  readonly cleared: readonly FormBlocker[];
}

/**
 * Builds the blocker pair one candidate needs, exactly once.
 *
 * A `propose` reads the added set eagerly and the whole delta lazily, so a second pass here would
 * canonicalise the same blockers again. The pair is the shared answer both read.
 */
export function identifyBlockers(base: SessionState, candidate: SessionState): IdentifiedBlockers {
  const baseEntries = identified(base.form.blockers);
  const candidateEntries = identified(candidate.form.blockers);
  const baseIdentities = identitiesOf(baseEntries);
  const candidateIdentities = identitiesOf(candidateEntries);
  return Object.freeze({
    added: Object.freeze(blockersOnlyIn(candidateEntries, baseIdentities)),
    cleared: Object.freeze(blockersOnlyIn(baseEntries, candidateIdentities)),
  });
}

/**
 * Every blocker on one side of a delta, with its identity built once.
 *
 * The added and cleared sets each test the other side, so building the identity inside both
 * filters canonicalised every blocker twice per delta. The pairs make one canonicalisation per
 * blocker the answer of the whole comparison.
 */
function identified(blockers: readonly FormBlocker[]): readonly IdentifiedBlocker[] {
  return blockers.map((blocker) => ({ blocker, identity: blockerIdentity(blocker) }));
}

/** The blockers one state states that the other does not, in the order its derivation states them. */
function blockersOnlyIn(
  from: readonly IdentifiedBlocker[],
  against: ReadonlySet<string>,
): readonly FormBlocker[] {
  return from.filter((entry) => !against.has(entry.identity)).map((entry) => entry.blocker);
}

/** Every blocker identity one derived state states. */
function identitiesOf(blockers: readonly IdentifiedBlocker[]): ReadonlySet<string> {
  return new Set(blockers.map((entry) => entry.identity));
}

/** The sentinel a binding states when no writer produced a value for it. */
const NO_COMPUTATION: FieldComputation = { kind: 'none' };

/**
 * One side's computation as the binding's delivery states it.
 *
 * A writer that could not decide answers `undetermined` whatever the binding's delivery is, so an
 * access answer that withholds the value never reaches the computation: masking one row of an
 * array leaves its computed member `undetermined` while its delivered value is `withheld`. The
 * delta's contract is about what this reader may be shown, so a side whose value the delivery
 * withholds is a withheld side, and stating it as one keeps the committed value out of the entry
 * exactly as a side the writer already answered `withheld` does.
 */
function deliveredComputation(
  computation: FieldComputation,
  value: ValueState | undefined,
): FieldComputation {
  return computation.kind === 'undetermined' && value?.kind === 'withheld'
    ? { kind: 'withheld' }
    : computation;
}

/** Whether two derived computation answers state the same value. */
function sameComputation(left: FieldComputation, right: FieldComputation): boolean {
  if (left.kind === 'value' && right.kind === 'value') {
    return sameWireValue(left.value, right.value);
  }
  if (left.kind === 'undetermined' && right.kind === 'undetermined') {
    return left.status === right.status;
  }
  return left.kind === right.kind;
}

/**
 * The semantic value behind a withheld delivery, used only to decide whether it moved.
 *
 * A writer's overlay retains the value its access-filtered report and form entry omit. Neither
 * value leaves this comparison.
 */
function computationBehindWithheld(
  compiled: CompiledSchema,
  state: SessionState,
  fieldId: string,
  rowKey: string | number | undefined,
): FieldComputation {
  const computed =
    rowKey === undefined ? state.computed.get(fieldId) : state.computed.getRow(fieldId, rowKey);
  if (computed?.kind === 'decided') return { kind: 'value', value: computed.value };
  if (computed?.kind === 'undetermined') {
    return { kind: 'undetermined', status: computed.sentinel.undetermined };
  }
  // An active `defaultCompute` override deliberately has no overlay entry: the working record
  // is the writer's result then, with an absent current value reported as null by `resolveWriter`.
  const ref = rowKey === undefined ? { fieldId } : { fieldId, rowKey };
  return { kind: 'value', value: heldValueOf(compiled, state.working, ref) ?? null };
}

/**
 * One binding's computation change, or nothing when the derived answer is the same.
 *
 * A `withheld` side states neither value: the access answer keeps it from this reader, and a
 * delta is a view, not a disclosure channel. Two withheld deliveries still compare the semantic
 * values behind them, so a moving secret is a change without becoming a disclosure.
 */
function computationChange(
  compiled: CompiledSchema,
  base: SessionState,
  candidate: SessionState,
  fieldId: string,
  rowKey: string | number | undefined,
  before: FieldComputation,
  after: FieldComputation,
): ChangedComputation | undefined {
  const bothWithheld = before.kind === 'withheld' && after.kind === 'withheld';
  const comparableBefore = bothWithheld
    ? computationBehindWithheld(compiled, base, fieldId, rowKey)
    : before;
  const comparableAfter = bothWithheld
    ? computationBehindWithheld(compiled, candidate, fieldId, rowKey)
    : after;
  if (sameComputation(comparableBefore, comparableAfter)) return undefined;
  const withheld = before.kind === 'withheld' || after.kind === 'withheld';
  return {
    fieldId,
    ...(rowKey === undefined ? {} : { rowKey }),
    ...(withheld
      ? { withheld: true }
      : {
          ...(before.kind === 'value' ? { before: before.value } : {}),
          ...(after.kind === 'value' ? { after: after.value } : {}),
        }),
  };
}

/** The held-row answer for an array whose own delivery states nothing about one row. */
const NO_HELD_ROWS: ReadonlySet<string> = new Set();

/**
 * Which rows a candidate's array still holds, and whether the array itself is withheld.
 *
 * Structural removal and lost addressing both take a row out of the derived view. Only the first
 * is a writer producing no value: an access answer can withhold the array that carries a row's
 * key, and a row can stay in the record while the derived view states no entry for it. The test is
 * therefore the candidate's own delivery: a withheld array, or a readable one that still holds an
 * item this row's key names. That side is withheld, not a printable "after" absence. A readable
 * array whose list no longer holds the key is a writer that produces no such row, which is the
 * absence the delta states by leaving the side out.
 *
 * One answer per writer rather than one per removed row. A change set that removes many rows of a
 * large array would otherwise walk the candidate's item list once for each of them, which is
 * quadratic in the row count while the rest of the delta is linear; the set is built on the first
 * removed row, so a change set that removes none pays nothing.
 */
interface CandidateRowHolding {
  /** Whether the array's own delivery withholds every row, whatever the item list holds. */
  readonly withheld: boolean;
  /** The wire-typed key of every item the candidate's readable list still addresses. */
  readonly held: ReadonlySet<string>;
}

function candidateRowHolding(
  compiled: CompiledSchema,
  candidate: SessionState,
  fieldId: string,
): CandidateRowHolding {
  const arrayFieldId = declarationFor(compiled, fieldId).arrayFieldId ?? fieldId;
  const array = fieldIndex(candidate.form).get(arrayFieldId);
  if (array?.value.kind === 'withheld') return { withheld: true, held: NO_HELD_ROWS };
  if (array?.value.kind !== 'value' || !isWireArray(array.value.value)) {
    return { withheld: false, held: NO_HELD_ROWS };
  }
  const items = array.value.value;
  const declaration = declarationFor(compiled, arrayFieldId).field;
  const manifest = candidate.working.identity.manifests.get(arrayFieldId);
  const held = new Set<string>();
  for (const [index] of items.entries()) {
    const key = rowKeyOfItem(declaration, items, index, manifest);
    if (key !== undefined) held.add(rowKeyToken(key));
  }
  return { withheld: false, held };
}

/** The row changes of one row-scoped writer's member, keyed by the row's own wire key. */
function rowComputationChanges(
  compiled: CompiledSchema,
  base: SessionState,
  candidate: SessionState,
  before: readonly FormRowState[],
  after: readonly FormRowState[],
  fieldId: string,
): ChangedComputation[] {
  const prior = new Map<string, FormRowState>();
  for (const row of before) prior.set(rowKeyToken(row.rowKey), row);
  const changes: ChangedComputation[] = [];
  const candidateKeys = new Set<string>();
  for (const row of after) {
    const key = rowKeyToken(row.rowKey);
    candidateKeys.add(key);
    const priorRow = prior.get(key);
    const change = computationChange(
      compiled,
      base,
      candidate,
      fieldId,
      row.rowKey,
      deliveredComputation(priorRow?.computation ?? NO_COMPUTATION, priorRow?.value),
      deliveredComputation(row.computation, row.value),
    );
    if (change !== undefined) changes.push(change);
  }
  // A removed row has no candidate entry to iterate, but its writer still moved from the value
  // committed state produced to no value at all. State that removal in committed row order. A row
  // that remains in the record but is no longer addressable instead has a withheld after side.
  let holding: CandidateRowHolding | undefined;
  for (const row of before) {
    const token = rowKeyToken(row.rowKey);
    if (candidateKeys.has(token)) continue;
    holding ??= candidateRowHolding(compiled, candidate, fieldId);
    const after: FieldComputation =
      holding.withheld || holding.held.has(token) ? { kind: 'withheld' } : NO_COMPUTATION;
    const change = computationChange(
      compiled,
      base,
      candidate,
      fieldId,
      row.rowKey,
      deliveredComputation(row.computation, row.value),
      after,
    );
    if (change !== undefined) changes.push(change);
  }
  return changes;
}

/**
 * Every system-computed value the change set moved.
 *
 * A writer owns its target, so the derived `computation` is that writer's answer and nothing
 * else: a field nobody computes states `none` on both sides and is skipped, whether the record
 * holds a value at the binding or not.
 */
function changedComputations(
  compiled: CompiledSchema,
  base: SessionState,
  candidate: SessionState,
): ChangedComputation[] {
  const before = fieldIndex(base.form);
  const changes: ChangedComputation[] = [];
  for (const field of candidate.form.fields) {
    const prior = before.get(field.fieldId);
    if (prior === undefined) continue;
    if (!prior.systemComputed && !field.systemComputed) continue;
    // A computed array has its own value as well as row entries. A row member's field-level
    // answer is `none`, so this comparison adds nothing there and the row walk states its cells.
    const change = computationChange(
      compiled,
      base,
      candidate,
      field.fieldId,
      undefined,
      deliveredComputation(prior.computation, prior.value),
      deliveredComputation(field.computation, field.value),
    );
    if (change !== undefined) changes.push(change);
    if (field.rows !== undefined || prior.rows !== undefined) {
      changes.push(
        ...rowComputationChanges(
          compiled,
          base,
          candidate,
          prior.rows ?? [],
          field.rows ?? [],
          field.fieldId,
        ),
      );
    }
  }
  return changes;
}

/**
 * The checks the candidate left undecided that committed state had settled.
 *
 * A check is a rule's answer, and `DEFERRED` and `UNKNOWN` are the two answers that are not one.
 * A rule already stating the same undecided answer is not reported: the change set did not make
 * it undecided. The delta names no row — a rule that answers per row states one entry — because
 * the open question is the check's, and readiness names the row it belongs to.
 */
function pendingChecks(base: SessionState, candidate: SessionState): PendingCheck[] {
  const settled = new Set<string>();
  for (const result of base.report.rules) settled.add(`${result.ruleId}\u0000${result.status}`);
  const checks: PendingCheck[] = [];
  const stated = new Set<string>();
  for (const result of candidate.report.rules) {
    if (result.status !== 'DEFERRED' && result.status !== 'UNKNOWN') continue;
    const key = `${result.ruleId}\u0000${result.status}`;
    if (settled.has(key) || stated.has(key)) continue;
    stated.add(key);
    checks.push({ ruleId: result.ruleId, status: result.status });
  }
  return checks;
}

/**
 * Whether the committed view withholds one target's value from this reader.
 *
 * The derived entry is the delivery answer the write guard is rendered from, and it already
 * weighs every declaration the reference sits under, the row it belongs to, a host redaction and
 * the session's `write_only` unlock. Asking it here is the same question `changedComputations`
 * asks of a writer's answer; neither the raw working record nor the proposed value participates.
 */
function committedValueWithheld(base: SessionState, ref: FieldRef): boolean {
  const field = fieldIndex(base.form).get(ref.fieldId);
  if (field === undefined) return false;
  if (ref.rowKey === undefined) return field.value.kind === 'withheld';
  // A row the derived view does not address is not a value this reader was given, even when the
  // private record still holds it. Stating the reference would answer which row moved.
  const row = rowStateOf(field, ref.rowKey);
  return row === undefined || row.value.kind === 'withheld';
}

/**
 * Every value, `null` or `remove` target whose committed value the change set replaces.
 *
 * A target the committed record holds no value at is not overwritten: a write that fills a blank
 * control replaces nothing the user had. A write that stores what the record already holds
 * replaces nothing either, and the session already treats it as no change at all.
 *
 * A target whose committed value delivery withholds is omitted without comparing anything. A
 * `system` write may name such a target, so comparing would let a delta answer whether a secret
 * equals a guess; the presence of a reference would be that answer.
 */
function overwrittenValues(
  compiled: CompiledSchema,
  base: SessionState,
  operations: readonly EngineOperation[],
): readonly FieldRef[] {
  const overwritten: FieldRef[] = [];
  const seen = new Set<string>();
  for (const operation of operations) {
    if (operation.kind !== 'value' && operation.kind !== 'null' && operation.kind !== 'remove') {
      continue;
    }
    if (committedValueWithheld(base, operation.ref)) continue;
    const held = heldValueOf(compiled, base.working, operation.ref);
    if (held === undefined) continue;
    if (operation.kind === 'value' && sameWireValue(held, operation.value)) continue;
    if (operation.kind === 'null' && held === null) continue;
    const key = fieldKey(operation.ref);
    if (seen.has(key)) continue;
    seen.add(key);
    overwritten.push(Object.freeze({ ...operation.ref }));
  }
  return overwritten;
}

/** Every declared field the change set writes, whatever the operation writes it with. */
function writtenFields(operations: readonly EngineOperation[]): ReadonlySet<string> {
  const written = new Set<string>();
  for (const operation of operations) {
    switch (operation.kind) {
      case 'value':
      case 'null':
      case 'remove':
        written.add(operation.ref.fieldId);
        break;
      case 'append':
      case 'insert':
      case 'removeRow':
      case 'move':
        written.add(operation.fieldId);
        break;
      case 'context':
      case 'env':
      case 'access':
        break;
      default:
        return assertNever(operation);
    }
  }
  return written;
}

/**
 * Every declared field the change set touches, seen through the declaration tree.
 *
 * A written field reaches its declared ancestors, because a value that lives below a record or
 * array container is part of that container's value: a host page loaded for the container is
 * answering a record the write has moved. It also reaches its declared descendants, because
 * writing a container replaces the members below it: a page loaded for one of those members is
 * answering a value the write has replaced. Names that name neither a container nor a member
 * are kept as they are, so a dependency no declaration resolves still compares by its own name.
 */
function touchedFields(
  compiled: CompiledSchema,
  written: ReadonlySet<string>,
): ReadonlySet<string> {
  const parents = new Map<string, string>();
  const children = new Map<string, readonly string[]>();
  const visit = (fields: readonly CompiledField[]): void => {
    for (const field of fields) {
      const members = field.fields ?? [];
      if (members.length > 0)
        children.set(
          field.fieldId,
          members.map((member) => member.fieldId),
        );
      for (const member of members) parents.set(member.fieldId, field.fieldId);
      visit(members);
    }
  };
  visit(compiled.fields);
  const touched = new Set(written);
  for (const fieldId of written) {
    let ancestor = parents.get(fieldId);
    while (ancestor !== undefined && !touched.has(ancestor)) {
      touched.add(ancestor);
      ancestor = parents.get(ancestor);
    }
  }
  for (const fieldId of written) {
    const pending = [...(children.get(fieldId) ?? [])];
    while (pending.length > 0) {
      const memberId = pending.pop();
      if (memberId === undefined) continue;
      if (!touched.has(memberId)) touched.add(memberId);
      pending.push(...(children.get(memberId) ?? []));
    }
  }
  return touched;
}

/**
 * Every host option source whose domain the change set makes stale.
 *
 * A host page is loaded for the values of the fields it declares in `dependsOn`, so writing one
 * of those fields means the page the host holds answers a record that no longer exists. The
 * `dependsOn` names may be a member or the record or array that holds it; the write is expanded
 * through the declaration tree in both directions, so a member write stales a page loaded for
 * its container and a container write stales a page loaded for a member. The member names the
 * `sourceId` the host loads, which is the only name it can reload by; a domain declared twice
 * shares the one entry.
 */
function staleDomains(compiled: CompiledSchema, written: ReadonlySet<string>): readonly string[] {
  const stale: string[] = [];
  const stated = new Set<string>();
  const touched = touchedFields(compiled, written);
  const visit = (fields: readonly CompiledField[]): void => {
    for (const field of fields) {
      const source = field.optionSource;
      if (source?.kind === 'host') {
        const moved = source.dependsOn?.some((fieldId) => touched.has(fieldId)) ?? false;
        if (moved && !stated.has(source.sourceId)) {
          stated.add(source.sourceId);
          stale.push(source.sourceId);
        }
      }
      visit(field.fields ?? []);
    }
  };
  visit(compiled.fields);
  return stale;
}

/**
 * The delta between committed state and one candidate derived from it.
 *
 * The candidate state is the one `preview` and `propose` both derived, so the delta describes
 * exactly the state `commit(candidate)` installs: the two cannot disagree about a blocker, a
 * computed value or a row the change set touched. `change.blockers` is the pair the caller built
 * once, so reading this delta canonicalises no blocker a second time.
 */
export function candidateDelta(
  compiled: CompiledSchema,
  base: SessionState,
  candidate: SessionState,
  change: DeltaChange,
): CandidateDelta {
  return {
    baseReportHash: change.baseReportHash,
    candidateReportHash: change.candidateReportHash,
    addedBlockers: change.blockers.added,
    clearedBlockers: change.blockers.cleared,
    changedComputations: changedComputations(compiled, base, candidate),
    pendingChecks: pendingChecks(base, candidate),
    overwrittenValues: overwrittenValues(compiled, base, change.operations),
    structuralChanges: [...change.structuralWrites],
    staleDomains: staleDomains(compiled, writtenFields(change.operations)),
  };
}
