import type {
  CompiledField,
  FieldAccess,
  FieldRef,
  LiteralDomain,
  WireValue,
} from '../model/types.js';
import type { EvaluationInput } from '../model/access.js';
import { AxiomError } from '../model/errors.js';
import { rowKeyToken } from '../model/wire.js';
import { fieldKey, fieldRefFields, permitsReadOf } from './access/projection.js';
import type { SnapshotAccess } from './access/projection.js';
import { windowRowRedactedArrays } from './access/window.js';
import type { AccessWindow } from './access/window.js';
import type { Evaluated, Presence } from './expr/value.js';
import { createDenialLog } from './denials.js';
import type { ReadMark } from './denials.js';
import type { UndecidedBinding } from './undecided.js';
import type { DeclaredPath } from './reader-paths.js';
import { resolvePath, resolveRows, resolveSubmission } from './reader/resolve.js';
import type { PathResolution } from './reader/resolve.js';
import { contextValueFor, rawPresence } from './reader/context-value.js';
import type { ContextSources } from './reader/context-value.js';
import { CoveredTargets } from './reader/covered.js';
import { buildDeclarationPaths, declarationPathOf } from './reader/declarations.js';
import type {
  AccessDeniedSink,
  ComputedValues,
  FieldVisibility,
  RecordIndex,
  Resolved,
  Submitted,
  WithheldFields,
} from './reader/declarations.js';
import { denyUnreadableMember, hasRedactedMember } from './reader/member-access.js';
import { ReadMemo } from './reader/memo.js';
import { ComputedReads } from './reader/overlay.js';
import { canReadPath, isRelevantPath, presenceOf } from './reader/questions.js';
import type { PathQuestions } from './reader/questions.js';
import { evaluatedOf, readValue } from './reader/value-read.js';
import type { ValueRead } from './reader/value-read.js';
import { WithheldTaint } from './reader/withheld.js';

export type {
  AccessDeniedSink,
  ComputedValues,
  ContextRootDeclaration,
  FieldVisibility,
  RecordIndex,
  WithheldFields,
} from './reader/declarations.js';
export {
  NO_VISIBLE_RULES,
  indexContextRoots,
  indexFields,
  isContextRootPath,
  reservedContextValues,
} from './reader/declarations.js';

/**
 * The declared member names of one record declaration, in declaration order.
 *
 * The list is a property of the declaration list, which a compiled artifact keeps immutable,
 * so it is built once per declaration rather than once per read of a record field.
 */
const DECLARED_MEMBERS: WeakMap<
  readonly CompiledField[],
  Readonly<Record<string, LiteralDomain>>
> = new WeakMap();

/**
 * The member names of one declaration, computed once.
 *
 * `read()` attaches this list to every value it returns so `keys`/`values` answer declaration
 * order; the members record is already memoised by the declaration array, so the names ride on
 * the same identity instead of one `Object.keys` per path read.
 */
const DECLARED_MEMBER_NAMES = new WeakMap<object, readonly string[]>();

function memberNames(members: Readonly<Record<string, LiteralDomain>>): readonly string[] {
  const cached = DECLARED_MEMBER_NAMES.get(members);
  if (cached !== undefined) return cached;
  const names = Object.keys(members);
  DECLARED_MEMBER_NAMES.set(members, names);
  return names;
}

function recordMembers(fields: readonly CompiledField[]): Readonly<Record<string, LiteralDomain>> {
  const cached = DECLARED_MEMBERS.get(fields);
  if (cached !== undefined) return cached;
  const members: Record<string, LiteralDomain> = {};
  for (const field of fields) members[field.fieldId] = field.primitive;
  DECLARED_MEMBERS.set(fields, members);
  return members;
}

/**
 * One array read for a rule that answers per row, `ACCESS-1.3.5`.
 *
 * `evaluated` holds the rows with the members this device may not read removed. `rowKeys` names
 * those rows, one key per element, when the read removed a natural key the record still holds: the
 * row is answerable even though the report may spell no key (`ACCESS-1.3.4`). A read whose rows
 * kept their keys states none, so its caller derives the identity it already has.
 */
export interface RowsRead {
  readonly evaluated: Evaluated;
  readonly rowKeys: readonly (string | number)[] | undefined;
}

/**
 * Resolves the paths of one record and context, `spec/semantics/context-v1.md`.
 *
 * The reader owns the trust boundary between a caller's values and an expression: it
 * applies the access projection, redaction, absence and the canonical wire reader, and
 * it answers presence and relevance without pretending either is a value. Expressions
 * read through it; no construct reaches around it.
 */
export class RecordReader implements PathResolution, PathQuestions, ContextSources, ValueRead {
  readonly index: RecordIndex;
  readonly input: EvaluationInput;
  private readonly onAccessDenied: AccessDeniedSink;
  /** The rule whose expression is being evaluated, so a refusal is attributed to its reader. */
  private readonly ruleIdOf: () => string | undefined;
  private readonly capabilities: ReadonlySet<string>;
  readonly access: AccessWindow;
  /**
   * The fields the host named as redacted, whatever row it named: a container read carries every
   * row.
   *
   * It is the host's own statement, so it is the set a read is refused by. The derived inheritance
   * (`AccessWindow.redactedFields`, which also carries every descendant of a named declaration) is
   * a different question and is asked where a value's presence is stated; this one stays exact
   * because a read of a declaration the host did not name is not a redacted read.
   */
  readonly redactedFields: ReadonlySet<string>;
  readonly sessionWriteKeys: ReadonlySet<string>;
  private readonly deniedReads = new Set<string>();
  private readonly consideredRefs = new Map<string, FieldRef>();
  /**
   * The same reads attributed to the rule in force when each one happened, so one rule's
   * report contribution states exactly the fields that rule considered and a replay of two
   * contributions unions to the report's access projection.
   */
  private readonly consideredByRule = new Map<string, Map<string, FieldRef>>();
  readonly visibility: FieldVisibility;
  readonly computed: ComputedValues | undefined;
  private readonly resolvedCache = new Map<string, Resolved>();
  private readonly readCache = new Map<string, Evaluated>();
  /**
   * The validated submission of every path a computed writer can still change.
   *
   * The record cannot change while an evaluation runs, so the part of a read that copies and
   * checks the submitted value is derivable once per path; only the overlay over it moves.
   */
  private readonly submittedCache = new Map<string, Submitted>();
  /** The path, domain and context-root answers memoised for this pass. */
  private readonly memo: ReadMemo;
  /** Leaf `fieldId` to the declaration paths naming it. */
  private readonly declarationPaths: ReadonlyMap<string, readonly string[]>;
  private readonly withheldTaint: WithheldTaint;
  private readonly overlay: ComputedReads;
  private readonly covered: CoveredTargets;

  constructor(
    index: RecordIndex,
    input: EvaluationInput,
    access: AccessWindow,
    capabilities: ReadonlySet<string>,
    onAccessDenied: AccessDeniedSink,
    visibility: FieldVisibility,
    ruleIdOf: () => string | undefined = () => undefined,
    withheld?: WithheldFields,
    computed?: ComputedValues,
    currentRowKey: () => string | number | undefined = () => undefined,
  ) {
    this.index = index;
    this.input = input;
    this.capabilities = capabilities;
    this.onAccessDenied = onAccessDenied;
    this.visibility = visibility;
    this.ruleIdOf = ruleIdOf;
    this.currentRowKey = currentRowKey;
    this.computed = computed;
    this.declarationPaths = buildDeclarationPaths(index.fieldsByPath);
    this.memo = new ReadMemo(index);
    // The declarations a session write unlocks for delivery and not for quoting. Resolving it once
    // keeps the per-read answer a set hit, and it is the one way a delivered array cell can carry
    // a value a payload must not state.
    const sessionWrittenUnquotable = new Set<string>();
    for (const ref of input.sessionWrites ?? []) {
      if (!access.mayQuote(ref)) sessionWrittenUnquotable.add(ref.fieldId);
    }
    this.withheldTaint = new WithheldTaint(
      withheld,
      (path) => this.walked(path),
      // Delivery is the resolved access, never `mayRead`: `allowMaskedRead` lifts a mask for
      // expression reads and never widens what may be stated, so the taint records a masked or
      // hidden read whether or not the window unlocked it.
      (fieldId) => {
        const ref: FieldRef = { fieldId };
        return !permitsReadOf(access.accessFor(ref), fieldKey(ref), access.sessionWriteKeys);
      },
      // Quoting refuses a `write_only` value this session wrote, and nothing `allowMaskedRead`
      // lifts. A redacted field stays off this stream because its value travels as `DEFERRED` on
      // the value channel, which every quoting caller already refuses.
      (fieldId) => !access.isRedacted({ fieldId }) && !access.mayQuote({ fieldId }),
      (fieldId) => sessionWrittenUnquotable.has(fieldId),
    );
    this.overlay = new ComputedReads(computed, this.declarationPaths, (fieldId) =>
      this.index.assignedRowKeys?.(fieldId),
    );
    this.covered = new CoveredTargets(
      index,
      (path) => this.read(path),
      (fieldId) => this.declarationPathOf(fieldId),
    );
    // The window is resolved once, at the boundary, and every read asks the same answer:
    // a malformed overlay has already been refused, and the reader keeps no access
    // bookkeeping of its own.
    this.access = access;
    this.redactedFields = fieldRefFields(input.redacted, '$.redacted');
    this.sessionWriteKeys = access.sessionWriteKeys;
  }

  /** Every field the expression has considered, in the order its report states them. */
  considered(): readonly FieldRef[] {
    return [...this.consideredRefs.values()];
  }

  /** The fields one rule considered, in the order its evaluation first read them. */
  consideredFor(ruleId: string): readonly FieldRef[] {
    const refs = this.consideredByRule.get(ruleId);
    return refs === undefined ? [] : [...refs.values()];
  }

  /** Records that the expression read this field. */
  markConsidered(fieldId: string): void {
    const ref: FieldRef = { fieldId };
    this.consideredRefs.set(fieldKey(ref), ref);
    const ruleId = this.readingFor;
    if (ruleId === undefined) return;
    const forRule = this.consideredByRule.get(ruleId);
    if (forRule === undefined) this.consideredByRule.set(ruleId, new Map([[fieldId, ref]]));
    else forRule.set(fieldId, ref);
  }

  /**
   * The access projection this reader resolves against, with the session writes it applies,
   * so a projection of the same evaluation reads one answer.
   */
  snapshotAccess(): SnapshotAccess {
    return this.access.snapshotAccess();
  }

  /** The refusals this evaluation's reads observed, with the fields each path was denied. */
  private readonly denials = createDenialLog();

  /** The references each unreadable path refused, recorded when the path first resolves. */
  private readonly unreadableFields = new Map<string, readonly FieldRef[]>();
  /**
   * The members each array read withheld, per path and row, in array order. The path's value
   * tree no longer carries them, so this is the only place the binder can learn that a member
   * is withheld rather than absent.
   */
  private readonly withheldMembers = new Map<string, readonly (readonly string[])[]>();
  /** The same rows indexed by canonical key, built once per path when a row is asked about. */
  private readonly withheldByRow = new Map<string, ReadonlyMap<string, readonly string[]>>();
  /** The members each array read redacted, per path and row, in array order. */
  private readonly deferredMembers = new Map<string, readonly (readonly string[])[]>();

  /** The rule whose expression is being evaluated, so a refusal belongs to the rule that made it. */
  private readingFor: string | undefined;
  /** Payload owners whose reads must not become their own rule's undecided cause. */
  private readonly payloadRules: (string | undefined)[] = [];
  /** The row in force, so one row's refusal is not attributed to a readable sibling. */
  private readonly currentRowKey: () => string | number | undefined;

  /**
   * States the rule the reads that follow belong to. The evaluation moves it with the rule it
   * is evaluating, so a rule pulled in by `is_relevant` or `rule_ok` reads under its own
   * identity rather than the one that asked.
   */
  enterRule(ruleId: string | undefined): void {
    this.readingFor = ruleId;
  }

  /** Starts message payload evaluation without changing the rule's considered-read identity. */
  enterPayload(): void {
    this.payloadRules.push(this.readingFor);
  }

  /** Ends the innermost message payload evaluation. */
  exitPayload(): void {
    this.payloadRules.pop();
  }

  /** Payload is not its owner's decision; a nested rule still owns its own decision reads. */
  private decisionRule(): string | undefined {
    return this.payloadRules.includes(this.readingFor) ? undefined : this.readingFor;
  }

  /** Marks the current position in this evaluation's read stream. */
  readMark(): ReadMark {
    return this.denials.mark();
  }

  /** Marks the current position in the disclosure-taint stream. */
  taintMark(): number {
    return this.withheldTaint.mark();
  }

  /**
   * The withheld fields a read since `mark` touched, deduplicated and in read order. An empty
   * list means no value the report must withhold was read: a hidden-and-excluded field, a field
   * whose resolved access withholds delivery, or a `write_only` value this session wrote, which
   * delivery unlocks and quoting does not.
   */
  taintedSince(mark: number): readonly string[] {
    return this.withheldTaint.since(mark);
  }

  /**
   * The fields a read since `mark` touched whose value *delivery* withholds.
   *
   * It is the same stream as {@link taintedSince} without the quote-only entries, so a caller that
   * decides a boolean condition rather than stating a payload keeps the answer a session write
   * unlocks (`[ACCESS-1.3.1]`).
   */
  deliveryTaintedSince(mark: number): readonly string[] {
    return this.withheldTaint.deliverySince(mark);
  }

  /** Records the withheld fields one path's read touched, with the sideband it removed. */
  noteWithheld(path: string, withheldRows?: readonly (readonly string[])[]): void {
    // A caller that hands only a path reads the access sideband the resolution recorded.
    this.withheldTaint.note(path, withheldRows ?? this.withheldMembers.get(path));
  }

  /** Records one field, when it is a field whose value the report may not state. */
  noteWithheldField(fieldId: string): void {
    this.withheldTaint.noteField(fieldId);
  }

  /**
   * The fields `ruleId`'s own reads since `mark` were refused, deduplicated and in the order
   * the reads reached them. An empty list means every read that rule made was permitted.
   *
   * `ruleId` is `undefined` for work an isolated evaluation does under no rule's identity: an
   * option's availability condition, a rule's alternatives. Its refusals are that work's own and
   * name no rule, so the question is asked the same way a rule's is.
   */
  deniedSince(mark: ReadMark, ruleId: string | undefined): readonly string[] {
    return this.denials.since(mark, ruleId);
  }

  /** Records the refusals one read observed, whether its value came fresh or from the cache. */
  noteReadDenials(path: string): boolean {
    // A permitted read is the common case and records nothing, so the row and rule questions are
    // asked only for a path some resolution refused.
    const denied = this.unreadableFields.get(path);
    if (denied === undefined) return false;
    for (const ref of denied) {
      this.denials.note(this.decisionRule(), ref.rowKey ?? this.currentRowKey(), [ref.fieldId]);
    }
    return true;
  }

  /**
   * Records that the rule in force read an input that held no decided value, `RULES-2.1.1`.
   *
   * The reader answers this for a value read that resolved to an absent path or to an
   * undetermined value no refusal explains; the evaluator answers it for a binder read of a row
   * member the row does not carry. Together they are the complement of `noteReadDenials`, and
   * the pair is what lets readiness skip an access-caused check without skipping a genuine gap.
   */
  noteMissingInput(): void {
    this.denials.noteMissing(this.decisionRule(), this.currentRowKey());
  }

  /** Records a binder's withheld member against the rule instance that consumed it. */
  noteRefusedInput(fieldId: string): void {
    this.denials.note(this.decisionRule(), this.currentRowKey(), [fieldId]);
  }

  /** Records an error evaluating the decision in force, not a message payload error. */
  noteDecisionError(): void {
    this.denials.noteDecisionError(this.decisionRule(), this.currentRowKey());
  }

  /**
   * Records that the rule in force read a value the server holds, `[ACCESS-3.1.2]`.
   *
   * A redacted read answers `DEFERRED`, and a connective folds it into `UNKNOWN`, so the stream this
   * writes is what a rule's own decision asks about through `deferredSince` before it states a
   * handoff.
   */
  noteDeferredInput(): void {
    this.denials.noteDeferred(this.decisionRule(), this.currentRowKey());
  }

  /** Records that a read resolved to a host-redacted binding (`[ACCESS-3.1.2]`). */
  noteRedactedInput(): void {
    this.denials.noteRedacted();
  }

  /** Whether the cached resolution for `path` was a host-redacted binding. */
  isRedactedRead(path: string): boolean {
    return this.resolvedCache.get(path)?.kind === 'redacted';
  }

  /**
   * Records that a rule did not decide and read a value the server holds, `RULES-2.1.1`.
   *
   * It is stated by the rule's own evaluation rather than derived from its result: a permissive gate
   * policy turns an undecided verdict into `PASS`, and readiness still has to tell the server the
   * input is its to settle.
   */
  noteHandoff(ruleId: string, rowKey: string | number | undefined): void {
    this.denials.noteHandoff(ruleId, rowKey);
  }

  /** The position in the unfilled-input stream, so an isolated evaluation can scope its own. */
  missingMark(): number {
    return this.denials.missingMark();
  }

  /** Whether an input the rule in force read since `mark` held no decided value. */
  missingSince(mark: number): boolean {
    return this.denials.missingSince(mark);
  }

  /** The position in the deferred-input stream, so an isolated evaluation can scope its own. */
  deferredMark(): number {
    return this.denials.deferredMark();
  }

  /** Whether a read since `mark` held a server value, optionally only for one rule. */
  deferredSince(mark: number, ruleId?: string): boolean {
    return this.denials.deferredSince(mark, ruleId);
  }

  /** The position in the redacted-read counter, for message-parameter withholding. */
  redactedMark(): number {
    return this.denials.redactedMark();
  }

  /** Whether a read since `mark` resolved to a host-redacted binding. */
  redactedSince(mark: number): boolean {
    return this.denials.redactedSince(mark);
  }

  /** Every rule binding this evaluation could not decide from, refused or unfilled. */
  undecidedCauses(): ReadonlyMap<string, readonly UndecidedBinding[]> {
    return this.denials.causes();
  }

  /**
   * One array's rows read for a rule that answers per row, `ACCESS-1.3.1`.
   *
   * An item rule asks one row at a time, so a row-exact restriction is that row's answer rather
   * than the list's. The path is not cached: the row walk is the answer, and a cached container
   * value would be the stricter expression contract.
   */
  readRows(path: string): RowsRead {
    const walked = this.walked(path);
    if (walked === undefined) {
      throw new AxiomError('ENGINE_ERROR', `undeclared field: ${path}`, path);
    }
    const resolved = resolveRows(this, walked, path.split('.'));
    if (resolved.kind === 'redacted') this.noteRedactedInput();
    return {
      evaluated: evaluatedOf(this, path, resolved),
      rowKeys: resolved.kind === 'value' ? resolved.rowKeys : undefined,
    };
  }

  /** Matches the `ExpressionHost` seam. */
  read(path: string): Evaluated {
    const evaluated = readValue(this, path);
    // A declared record's members are a property of the declaration, not of what this record
    // happened to submit: attach them so `keys`/`values` can answer deterministically and an
    // open record root stays distinguishable from a closed one.
    if (evaluated.kind !== 'value' || evaluated.closedMembers !== undefined) return evaluated;
    const members = this.recordMembersOf(path);
    if (members === undefined) return evaluated;
    const complete = { ...evaluated, closedMembers: memberNames(members) };
    // The cached value is the decorated one, so a second read of the same path is a hit rather
    // than a fresh keys array. A path a writer can still change is never cached.
    if (!this.isComputedAffected(path)) this.rememberRead(path, complete);
    return complete;
  }

  /** The declared members of a record path, with their domains; `undefined` when open. */
  recordMembersOf(path: string): Readonly<Record<string, LiteralDomain>> | undefined {
    const field = this.index.fieldsByPath.get(path);
    if (field === undefined || field.primitive !== 'record' || field.fields === undefined) {
      return undefined;
    }
    return recordMembers(field.fields);
  }

  /** The declared members of a record array's rows, with their domains; `undefined` when open. */
  recordItemMembersOf(path: string): Readonly<Record<string, LiteralDomain>> | undefined {
    const field = this.index.fieldsByPath.get(path);
    if (field === undefined || field.primitive !== 'array' || field.fields === undefined) {
      return undefined;
    }
    return recordMembers(field.fields);
  }
  /** The value a path already resolved to, when this evaluation cached it. */
  cachedRead(path: string): Evaluated | undefined {
    return this.readCache.get(path);
  }
  /** Caches one path's value when no computed writer can still change it. */
  rememberRead(path: string, evaluated: Evaluated): void {
    this.readCache.set(path, evaluated);
  }

  /** The declared element domain of a list path, memoised for this pass. */
  elementDomainOf(path: string): LiteralDomain | undefined {
    return this.memo.elementDomainOf(path);
  }

  /** The declared primitive of a path, memoised for this pass. */
  domainOf(path: string): LiteralDomain | undefined {
    return this.memo.domainOf(path);
  }

  canRead(path: string): boolean {
    return canReadPath(this, path);
  }

  presence(path: string): Presence {
    return presenceOf(this, path);
  }

  /**
   * `is_relevant`: relevance is metadata, so it is false for a declared field the overlay
   * masks or hides and for a field a `visible` rule decided `FAIL`. The value is never read.
   */
  isRelevant(path: string): boolean {
    return isRelevantPath(this, path);
  }

  hasCapability(name: string): boolean {
    return this.capabilities.has(name);
  }

  /**
   * The declared path a leaf `fieldId` names. No declaration, or two sharing one identifier,
   * is refused rather than read as a path that happens to spell the identifier.
   */
  declarationPathOf(fieldId: string): string {
    return declarationPathOf(this.declarationPaths, fieldId);
  }

  /** The canonical row key of one item of a declared array. */
  rowKeyOf(arrayPath: string, index: number): string | number | undefined {
    return this.covered.rowKeyOf(arrayPath, index);
  }

  /** Every row key of one declared array in array order, or `undefined` when it has none. */
  rowKeysOf(arrayPath: string): readonly (string | number)[] | undefined {
    return this.covered.rowKeysOf(arrayPath);
  }

  /** Reads the value a covered target names. */
  readCoveredTarget(ref: FieldRef): Evaluated {
    return this.covered.readTarget(ref);
  }

  /** The effective access for one reference under this projection. */
  accessFor(ref: FieldRef): FieldAccess {
    return this.access.accessFor(ref);
  }

  /** The value one context root is supplied with. */
  contextValue(rootPath: string): { readonly present: boolean; readonly value: unknown } {
    return contextValueFor(this, rootPath);
  }

  /** The declaration a path reaches, walked by the one resolver every path question uses. */
  walked(path: string): DeclaredPath | undefined {
    return this.memo.walked(path);
  }

  /** Whether a path reads a context root rather than a declared record field. */
  isContextPath(path: string): boolean {
    return this.memo.isContextPath(path);
  }

  isReadable(ref: FieldRef): boolean {
    return this.access.mayRead(ref);
  }

  /** Whether a container's own value is readable, before a per-row entry narrows it. */
  isReadableOwn(fieldId: string): boolean {
    return this.access.mayReadOwn(fieldId);
  }

  /** Whether one reference is redacted, which the row walk states as `DEFERRED`. */
  isRedacted(ref: FieldRef): boolean {
    return this.access.isRedacted(ref);
  }

  /** The first declared member of a value this device may not read. */
  denyUnreadableMember(field: CompiledField): string | undefined {
    return denyUnreadableMember(this, field);
  }

  /** Whether any declared member of the value is redacted for this device. */
  hasRedactedMember(field: CompiledField): boolean {
    return hasRedactedMember(this, field);
  }

  /** Whether an array declaration directly encloses any row-scoped redaction. */
  hasRowRedactions(fieldId: string): boolean {
    const arrays = windowRowRedactedArrays(this.access);
    return arrays === undefined ? true : arrays.has(fieldId);
  }

  recordDenied(fieldId: string, rowKey?: string | number): void {
    // A refused read is still a read the evaluation considered: `ACCESS-5.1.1` asks the
    // projection to answer for every field it considered, and the host re-checks a
    // `readOnlyDiagnostics` bucket against it (`ACCESS-6.1.4`). A member refused inside a
    // container read never travelled the path loop that marks the containers, so the denial
    // itself records the consideration.
    this.markConsidered(fieldId);
    // The refusal is attributed to the reference the walk refused, so a member withheld in one
    // row is not attributed to the row that holds it and not to a readable sibling.
    this.denials.note(this.decisionRule(), rowKey ?? this.currentRowKey(), [fieldId]);
    if (this.deniedReads.has(fieldId)) return;
    this.deniedReads.add(fieldId);
    this.onAccessDenied('ACCESS_DENIED', fieldId);
  }

  /** A resolved read, memoised for this evaluation: the input cannot change while it runs. */
  resolveCached(path: string): Resolved {
    const cached = this.resolvedCache.get(path);
    if (cached !== undefined) return cached;
    const resolved = resolvePath(this, path);
    // A computed target's entry appears while the overlay is built, so a path that crosses one
    // is resolved afresh rather than served from a value the writer has since replaced. Its
    // validated submission is cached instead (`submittedValue`), which is the part of the read
    // the overlay cannot change.
    if (!this.isComputedAffected(path)) this.resolvedCache.set(path, resolved);
    return resolved;
  }

  /**
   * The submission's validated answer for one path, remembered for this evaluation.
   *
   * The reader validates a submitted value once and re-applies the computed overlay over it
   * on every read that crosses a writer. `resolvePath` asks for it only after the overlay has
   * declined to answer, so a field a writer owns never validates the value it replaced.
   */
  submittedValue(path: string, walked: DeclaredPath, segments: readonly string[]): Submitted {
    const cached = this.submittedCache.get(path);
    if (cached !== undefined) return cached;
    const submitted = resolveSubmission(this, path, walked, segments);
    this.submittedCache.set(path, submitted);
    return submitted;
  }

  /** Records the references one read was refused. */
  noteUnreadable(path: string, fields: readonly FieldRef[]): void {
    this.unreadableFields.set(path, fields);
  }

  /** Records the members one array read withheld, per row, in array order, `[ACCESS-1.3.3]`. */
  noteWithheldRows(path: string, rows: readonly (readonly string[])[]): void {
    this.withheldMembers.set(path, rows);
    this.withheldByRow.delete(path);
  }

  /** Records the members one array read redacted, per row, so the binder answers `DEFERRED`. */
  noteDeferredRows(path: string, rows: readonly (readonly string[])[]): void {
    this.deferredMembers.set(path, rows);
  }

  /** The members one array read redacted from each row, or `undefined` when it redacted none. */
  deferredRows(path: string): readonly (readonly string[])[] | undefined {
    return this.deferredMembers.get(path);
  }

  /** The members one row of an array withheld, or an empty list when it withheld none. */
  withheldAt(arrayPath: string, rowKey: string | number): readonly string[] {
    return this.withheldIndex(arrayPath)?.get(rowKeyToken(rowKey)) ?? [];
  }

  /**
   * The members each element of an array read withheld, in array order.
   *
   * This is `withheldAt` for every row at once, which is the shape a binder scope needs: its
   * elements and the withheld lists must share one order, and a scope built from a read must
   * not allocate one entry per row. `undefined` means nothing was withheld from this array, so
   * every binder over it can answer from the value alone.
   */
  withheldRows(arrayPath: string): readonly (readonly string[])[] | undefined {
    return this.withheldMembers.get(arrayPath);
  }

  /** The withheld rows of one array by canonical key, built once from the ordered answer. */
  private withheldIndex(arrayPath: string): ReadonlyMap<string, readonly string[]> | undefined {
    const cached = this.withheldByRow.get(arrayPath);
    if (cached !== undefined) return cached;
    const ordered = this.withheldMembers.get(arrayPath);
    if (ordered === undefined) return undefined;
    // The row order is the array's own; a container whose rows cannot be named had nothing
    // withheld per row to report.
    const keys = this.rowKeysOf(arrayPath);
    if (keys === undefined) return undefined;
    const index = new Map<string, readonly string[]>();
    for (const [position, key] of keys.entries()) {
      const members = ordered[position];
      if (members !== undefined && members.length > 0) index.set(rowKeyToken(key), members);
    }
    this.withheldByRow.set(arrayPath, index);
    return index;
  }

  /** The value a computed writer owns at the path being read. */
  overlayAt(walked: DeclaredPath, segments: readonly string[]): Resolved | undefined {
    return this.overlay.overlayAt(walked, segments);
  }

  /** A record value with the computed members the overlay owns merged over the submitted one. */
  mergeRecord(field: CompiledField, raw: WireValue | undefined): Resolved | undefined {
    return this.overlay.mergeRecord(field, raw);
  }

  /** A list value with every row's computed members merged over the submitted ones. */
  mergeRows(field: CompiledField, raw: WireValue | undefined): Resolved | undefined {
    return this.overlay.mergeRows(field, raw);
  }

  /** Whether a read of `path` can be answered differently once the overlay has grown. */
  isComputedAffected(path: string): boolean {
    return this.overlay.isAffected(path);
  }

  /** The record holds a non-`null` value at `path`, before any access decision. */
  rawPresence(path: string): Presence {
    return rawPresence(this, path);
  }
}
