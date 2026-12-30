import { AxiomError } from '../../model/errors.js';
import { isRecord } from '../../model/values.js';
import { toAccessOverlay } from '../../model/access.js';
import type { EvaluationEnv, EvaluationInput } from '../../model/access.js';
import { evaluationInputOf, parsedAccessOf } from '../../model/input.js';
import type { CompiledSchema } from '../../model/schema.js';
import type { FieldRef, ReportFacts, RuleResult, WireValue } from '../../model/types.js';
import { ruleTargets, toContextRootKey } from '../../model/types.js';
import { compareCodePoints } from '../../expr/strings.js';
import {
  toAccessEntry,
  toFieldRef,
  toSessionWireValue,
  toHostWireValue,
  wireDeclarationOf,
} from '../../model/wire.js';
import { conditionedAvailabilityFields, Evaluation } from '../rule/runner.js';
import { freezeTree } from '../seal.js';
import type { RuleContribution } from '../report/assemble.js';
import { createAccessWindow } from '../access/window.js';
import type { AccessWindow } from '../access/window.js';
import { fieldKey } from '../access/projection.js';
import { computedOverlay } from '../computed.js';
import type { ComputedOverlay } from '../computed.js';
import { deriveFormState } from '../state/derive.js';
import type { FormState } from '../state/derive.js';
import { noteAvailabilityMapCopy } from '../state/measurement.js';
import type { FormFieldState } from '../state/field-state.js';
import { factoryRefusal, identityOptions, hydrateIdentity, openIdentity } from './identity.js';
import type { IdentityOutcome } from './identity.js';
import { closureOf, NO_CHANGES } from './deps.js';
import type { EngineGraph, PassChanges } from './deps.js';
import { engineGraph } from './deps.js';
import { optionDomainDiagnostics } from '../options-boundary.js';
import { applyOperation, copyEnvironment, identityRefusalOf, sessionRefusalRepair } from './ops.js';
import type { EngineOperation, SessionRefusal, StructuralWrite, WorkingState } from './ops.js';
import { patchesBetween } from './patches.js';
import type { EnginePatch } from './patches.js';
import { bindingKeyOf, differingBindings, sameData, refOfBindingKey } from './snapshot.js';
import { EMPTY_PASS } from './trace.js';
import type { LastPass } from './trace.js';
import type { EnginePorts } from './ports.js';
import type { OptionAvailabilityBinding } from '../state/answers.js';
import type { UndecidedBinding } from '../undecided.js';

/**
 * One committed session state and the pass that produced it.
 *
 * Everything derived from a commit lives here together: the report body, the derived form
 * state, the contribution cache the next pass replays, the computed overlay and the counted
 * trace. A session is immutable — a commit derives the next state and adopts it whole, so a
 * refused batch or an abandoned preview cannot leave a half-applied record behind.
 */
export interface SessionState {
  /** The assembled report body; the digest is sealed on demand by `report()`. */
  readonly report: ReportFacts;
  readonly form: FormState;
  readonly access: AccessWindow;
  readonly contributions: ReadonlyMap<string, RuleContribution>;
  readonly computed: ComputedOverlay;
  readonly working: WorkingState;
  readonly trace: LastPass;
  /**
   * Every declared option's availability as this state derived it.
   *
   * A pass evaluates only the declarations its change set could move, so the answer it passes to
   * derivation is this map with those declarations replaced. Retaining the whole map is what lets
   * an unchanged declaration keep an answer no condition was run to rebuild.
   *
   * The map is never mutated after the state is built. A pass whose scope names no conditioned
   * field states the committed map by identity, and one that does builds a fresh map from it, so
   * the previous state's answer cannot move under a candidate derived from it. The `ReadonlyMap`
   * type is the contract every reader sees; the `Map` a derivation returns is private and released
   * once the state holding it is replaced.
   */
  readonly optionAvailability: ReadonlyMap<string, OptionAvailabilityBinding>;
  /**
   * Why each rule binding that came back `UNKNOWN` did, `RULES-2.1.1`.
   *
   * A pass evaluates only the rules a change reaches, so this is committed state's map with the
   * evaluated rules replaced. It is never mutated after the state is built, and a snapshot a
   * candidate derives from reads it as it stood.
   */
  readonly undecided: ReadonlyMap<string, readonly UndecidedBinding[]>;
  /**
   * Whether the transition that produced this state could have revoked a previously delivered
   * binding (overlay change, hydration, structural or row-identity change, or an array/key
   * writer re-evaluation). False on plain value edits whose access and row membership did not
   * change, letting `evictRevoked` skip full-form delivery indexing in O(1).
   */
  readonly mayRevokeBindings: boolean;
}

/** The refusal a session's open or hydrate raises, carrying the structured code. */
export class SessionRefusedError extends Error {
  readonly refusal: SessionRefusal;

  constructor(refusal: SessionRefusal) {
    super(
      `the session was refused with ${refusal.code}${named(refusal)}; ${sessionRefusalRepair(refusal.code)}`,
    );
    this.name = 'SessionRefusedError';
    this.refusal = refusal;
  }
}

/** The field or row a refusal named, for its message and never for its value. */
function named(refusal: SessionRefusal): string {
  if (refusal.fieldId !== undefined) {
    return refusal.rowKey === undefined
      ? ` at ${refusal.fieldId}`
      : ` at ${refusal.fieldId}@${String(refusal.rowKey)}`;
  }
  return refusal.root === undefined ? '' : ` at context.${refusal.root}`;
}

/** Whether the declaration supplying a row identity may deliver its value to this caller. */
function identityFieldReadable(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv,
  fieldId: string,
  rowKey: string | number,
): boolean {
  return createAccessWindow(compiled.fields, input, env).enclosingDelivers({ fieldId, rowKey });
}

/**
 * The references the caller states this session already wrote.
 *
 * The input contract carries them beside the record (`EvaluationInput.sessionWrites`), and a
 * `write_only` value they name is readable for the session exactly as one the session writes
 * later is. A session that dropped them would answer a different record than the same input
 * evaluated with `evaluateForm`, so the two entry points would disagree about a stored value
 * the host said is already the user's.
 */
function openedSessionWrites(input: EvaluationInput): ReadonlyMap<string, FieldRef> {
  const writes = new Map<string, FieldRef>();
  for (const [index, raw] of (input.sessionWrites ?? []).entries()) {
    const ref = toFieldRef(raw, `$.sessionWrites[${String(index)}]`);
    const key = fieldKey(ref);
    if (!writes.has(key)) writes.set(key, ref);
  }
  return writes;
}

/**
 * The record a caller supplied, validated against the artifact's declarations.
 *
 * A record is untrusted input at both boundaries — open and hydrate — so a payload that is not
 * an object at all is the runtime's own refusal with a path, never a `TypeError` from reading
 * `Object.keys` of `null`.
 */
function validateRecord(
  compiled: CompiledSchema,
  values: unknown,
): Readonly<Record<string, WireValue>> {
  if (!isRecord(values)) {
    throw new AxiomError('ENGINE_ERROR', 'the record must be an object', '$.values');
  }
  const declared = new Set(compiled.fields.map((field) => field.fieldId));
  for (const key of Object.keys(values)) {
    if (declared.has(key)) continue;
    throw new AxiomError(
      'ENGINE_ERROR',
      `the record holds undeclared field ${key}`,
      `$.values.${key}`,
    );
  }
  const validated: Record<string, WireValue> = {};
  for (const field of compiled.fields) {
    if (!Object.hasOwn(values, field.fieldId)) continue;
    const raw = values[field.fieldId];
    // Shape validation and identity admission have different owners, including through record
    // containers. SessionIdentity names the duplicate key rather than a generic wire error.
    validated[field.fieldId] = toSessionWireValue(
      raw,
      `$.values.${field.fieldId}`,
      wireDeclarationOf(field),
    );
  }
  return validated;
}

/** The context a caller opened the session with, validated against the declared roots. */
function validateContext(
  compiled: CompiledSchema,
  context: Readonly<Record<string, unknown>> | undefined,
): Readonly<Record<string, WireValue>> {
  if (context === undefined) return {};
  const roots = new Map(
    (compiled.context?.roots ?? []).map((root) => [toContextRootKey(root.path), root] as const),
  );
  const validated: Record<string, WireValue> = {};
  for (const [key, raw] of Object.entries(context)) {
    const root = roots.get(key);
    if (root === undefined) {
      throw new AxiomError('ENGINE_ERROR', `undeclared context root ${key}`, `$.context.${key}`);
    }
    validated[key] = toHostWireValue(raw, `$.context.${key}`, {
      primitive: root.primitive,
      ...(root.items === undefined ? {} : { items: root.items }),
    });
  }
  return validated;
}

/** The evaluation inputs one working state reads, `spec/semantics/context-v1.md`. */
function inputOf(working: WorkingState): EvaluationInput {
  return evaluationInputOf(
    {
      values: working.values,
      context: working.context,
      ...(working.redacted === undefined ? {} : { redacted: working.redacted }),
      sessionWrites: [...working.sessionWrites.values()],
    },
    parsedAccessOf(working.overlay, working.access),
  );
}

/** Files one pass's change set into the set a closure reads. */
function mergeChanges(
  into: MutableChanges,
  effect: {
    fields: readonly string[];
    membership: readonly string[];
    contextRoots: readonly string[];
    everything: boolean;
  },
): void {
  for (const field of effect.fields) into.fields.add(field);
  for (const array of effect.membership) into.membership.add(array);
  for (const root of effect.contextRoots) into.contextRoots.add(root);
  if (effect.everything) into.everything = true;
}

/** The change set a fold accumulates between two passes. */
interface MutableChanges {
  readonly fields: Set<string>;
  readonly membership: Set<string>;
  readonly contextRoots: Set<string>;
  everything: boolean;
}

/** A change set that has not been consumed by a pass yet. */
function freshChanges(): MutableChanges {
  return { fields: new Set(), membership: new Set(), contextRoots: new Set(), everything: false };
}

/** The frozen change set a closure reads. */
function changesOf(changes: MutableChanges): PassChanges {
  return {
    fields: changes.fields,
    membership: changes.membership,
    contextRoots: changes.contextRoots,
    everything: changes.everything,
  };
}

/** The fields whose derived entry the pass may have changed. */
const ROW_IDENTITY_TARGETS: WeakMap<CompiledSchema, ReadonlySet<string>> = new WeakMap();

/** Every array field and natural-key member whose writer can change derived row membership. */
function rowIdentityTargetsOf(compiled: CompiledSchema): ReadonlySet<string> {
  const cached = ROW_IDENTITY_TARGETS.get(compiled);
  if (cached !== undefined) return cached;
  const targets = new Set<string>();
  const visit = (fields: readonly CompiledSchema['fields'][number][]): void => {
    for (const field of fields) {
      if (field.primitive === 'array') {
        targets.add(field.fieldId);
        if (field.rowKey?.mode === 'natural' && field.rowKey.fieldId !== undefined) {
          targets.add(field.rowKey.fieldId);
        }
      }
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(compiled.fields);
  ROW_IDENTITY_TARGETS.set(compiled, targets);
  return targets;
}

/** Whether any evaluated writer in this pass targets an array or natural-key member. */
function evaluatedArrayOrKeyWriter(
  compiled: CompiledSchema,
  graph: EngineGraph,
  evaluated: readonly RuleContribution[],
): boolean {
  let targets: ReadonlySet<string> | undefined;
  for (const contribution of evaluated) {
    const rule = graph.ruleById.get(contribution.ruleId);
    if (rule === undefined || (rule.kind !== 'compute' && rule.kind !== 'defaultCompute')) continue;
    targets ??= rowIdentityTargetsOf(compiled);
    for (const fieldId of ruleTargets(rule)) {
      if (targets.has(fieldId)) return true;
    }
    if (rule.targetFieldId !== undefined && targets.has(rule.targetFieldId)) return true;
  }
  return false;
}

function affectedFields(
  graph: EngineGraph,
  changes: PassChanges,
  closure: ReadonlySet<string>,
): Set<string> | 'all' {
  if (changes.everything) return 'all';
  const affected = new Set<string>();
  const addSubtree = (fieldId: string): void => {
    affected.add(fieldId);
    for (const descendant of graph.descendants.get(fieldId) ?? []) affected.add(descendant);
    for (const ancestor of graph.ancestors.get(fieldId) ?? []) {
      affected.add(ancestor);
      // Re-keying one member changes the row identity of every sibling member. Re-deriving the
      // container's whole subtree keeps no row list attached to the key it held before the write;
      // structural equality below still reuses every sibling whose actual facts did not change.
      for (const descendant of graph.descendants.get(ancestor) ?? []) affected.add(descendant);
    }
  };
  for (const fieldId of changes.fields) addSubtree(fieldId);
  for (const ruleId of closure) {
    const rule = graph.ruleById.get(ruleId);
    if (rule === undefined) continue;
    // A rule changes the entries of the fields it decides: its target list, the field it
    // names, and for an item rule its target member inside the array it addresses.
    for (const fieldId of ruleTargets(rule)) addSubtree(fieldId);
    if (rule.targetFieldId !== undefined) addSubtree(rule.targetFieldId);
  }
  // A `field` option domain is another field's derived array, an edge no rule expression names.
  // A reader whose source moved must re-derive its eligibility even when no rule reached it; a
  // chain of sources reaches its readers in turn.
  //
  // A declared field's own expressions are the same kind of edge: a `rowsFrom` count and an
  // option's availability condition read the record outside any rule, so a pass that reused
  // their entry would state an answer the record has already moved.
  let propagated = graph.optionSources.size > 0 || graph.fieldExpressionReads.size > 0;
  while (propagated) {
    propagated = false;
    for (const [reader, source] of graph.optionSources) {
      if (affected.has(reader) || !affected.has(source)) continue;
      addSubtree(reader);
      propagated = true;
    }
    for (const [reader, sources] of graph.fieldExpressionReads) {
      const contextMoved = sources.contextRoots.some((root) => changes.contextRoots.has(root));
      if (
        affected.has(reader) ||
        (!contextMoved && !sources.fields.some((source) => affected.has(source)))
      ) {
        continue;
      }
      addSubtree(reader);
      propagated = true;
    }
  }
  return affected;
}

/** Sorts one pass's rule counts into a code-point-ordered record. */
function countsRecord(counts: ReadonlyMap<string, number>): Readonly<Record<string, number>> {
  const record: Record<string, number> = {};
  for (const ruleId of [...counts.keys()].sort(compareCodePoints)) {
    const count = counts.get(ruleId);
    if (count !== undefined) record[ruleId] = count;
  }
  return record;
}

/**
 * Runs one four-phase pass, `[ENGINE-3.1.1]`–`[ENGINE-3.1.3]`.
 *
 * Rebuild is the writer subset the closure reaches, produced in the graph's order over the
 * overlay the session retains. Recalculate evaluates the rest of the closure and no other
 * rule. Revalidate is the derivation's fold. Refresh derives the frozen per-binding entries,
 * the patches and the trace, and is the only phase that emits.
 */
function runPass(
  compiled: CompiledSchema,
  graph: EngineGraph,
  base: SessionState | undefined,
  working: WorkingState,
  computed: ComputedOverlay,
  changes: PassChanges,
  ports: EnginePorts,
  // The form state committed state had before this commit. A batch stages one pass per
  // operation, so the last of them sees only its own delta; patches and notifications describe
  // the whole commit and are therefore stated against what a subscriber last observed.
  committed?: FormState,
  mayRevokePrior = false,
): SessionState {
  const counts = new Map<string, number>();
  const evaluation = new Evaluation(compiled, inputOf(working), working.env, {
    computed,
    assignedRowKeys: (fieldId) => working.identity.manifests.get(fieldId),
    onRuleEvaluated: (ruleId) => {
      counts.set(ruleId, (counts.get(ruleId) ?? 0) + 1);
      ports.observer?.onRuleEvaluated(ruleId);
    },
  });
  const closure = closureOf(graph, changes);
  const rules = graph.rules.filter((rule) => closure.has(rule.ruleId));
  const evaluated = evaluation.evaluateRules(rules);
  const contributions = new Map(base?.contributions ?? []);
  for (const contribution of evaluated) contributions.set(contribution.ruleId, contribution);
  // A host-loaded option domain is input, not a rule operand. A value it offers that the
  // field's declaration does not admit is the same late-bound host bug a context root earns,
  // and the report must carry it whether or not a rule's closure moved this pass.
  const optionDiagnostics = optionDomainDiagnostics(compiled.fields, ports.optionDomains);
  const report =
    base === undefined ||
    closure.size > 0 ||
    changes.everything ||
    wroteSession(working, base) ||
    optionDiagnostics.length > 0
      ? evaluation.assembleBody([...contributions.values()], optionDiagnostics)
      : base.report;
  const access = evaluation.accessWindow();
  const freshUndecided = evaluation.undecidedCauses(report);
  const undecided =
    base === undefined
      ? freshUndecided
      : carryUndecided(
          base.undecided,
          freshUndecided,
          evaluated.map((contribution) => contribution.ruleId),
        );
  const previous = base?.form;
  const observed = committed ?? previous;
  // What the pass may have moved decides which derived entries survive. A pass with no base
  // states the opening view and derives every declaration.
  const affected = previous === undefined ? 'all' : affectedFields(graph, changes, closure);
  // Availability is a declared condition rather than a rule, so it is not in the closure: it is
  // scoped by the same set of bindings the change can move. A declaration outside that set keeps
  // the answer committed state already holds; an access or environment change, an open and a
  // hydrate state `all` and evaluate every condition.
  const availabilityScope = affected === 'all' ? undefined : affected;
  const evaluatedAvailability = evaluation.optionAvailability(availabilityScope);
  const optionAvailability =
    availabilityScope === undefined || base === undefined
      ? evaluatedAvailability
      : carryAvailability(
          base.optionAvailability,
          evaluatedAvailability,
          availabilityScope,
          conditionedAvailabilityFields(compiled),
        );
  const overridden = new Set<RuleResult>();
  for (const contribution of contributions.values()) {
    const ruleOverridden = contribution.evaluation.overridden;
    if (ruleOverridden === undefined) continue;
    for (const result of ruleOverridden) overridden.add(result);
  }
  const derived = deriveFormState(
    compiled,
    {
      report,
      access,
      computed: evaluation.computedValues(),
      input: inputOf(working),
      rowCounts: evaluation.rowCounts(),
      optionAvailability,
      undecided,
      layoutHidden: evaluation.layoutHidden(),
      overridden,
    },
    {
      ...identityOptions(working.identity),
      ...(ports.optionDomains === undefined ? {} : { optionDomains: ports.optionDomains }),
    },
    previous === undefined ? undefined : { previous: previous.fields, affected },
  );
  const previousFields = new Map(previous?.fields.map((field) => [field.fieldId, field] as const));
  const observedFields = new Map(observed?.fields.map((field) => [field.fieldId, field] as const));
  const fields: FormFieldState[] = [];
  const notified: string[] = [];
  for (const field of derived.fields) {
    const before = previousFields.get(field.fieldId);
    const untouched = affected !== 'all' && !affected.has(field.fieldId);
    // A `field` option source reads another field's array without a rule expression naming it,
    // so the closure cannot say the entry survived: it is reused only when its facts are equal.
    const derivesOptionDomain = graph.optionSourceReaders.has(field.fieldId);
    // Entry reuse keeps one binding's snapshot identical across a pass its facts survived.
    const carried =
      before !== undefined && ((untouched && !derivesOptionDomain) || sameData(before, field));
    const settled = carried ? before : Object.freeze(field);
    fields.push(settled);
    const seen = observedFields.get(field.fieldId);
    // A binding already holds the object this pass commits, so none of its facts moved. An array
    // a pass did not change would otherwise walk every row to prove it once per comparison.
    if (seen !== undefined && seen !== settled) {
      for (const ref of differingBindings(seen, settled)) notified.push(bindingKeyOf(ref));
    }
  }
  const form: FormState = freezeTree({ ...derived, fields });
  const patches = observed === undefined ? [] : patchesBetween(observed, form);
  const trace: LastPass = freezeTree({
    ruleEvaluations: countsRecord(counts),
    consideredReads: evaluation.considered(),
    consideredContextReads: [
      ...new Set(
        [...closure].flatMap((ruleId) => graph.depsById.get(ruleId)?.watchedContextRoots ?? []),
      ),
    ].sort(compareCodePoints),
    patches,
    notified,
    dropped: [],
    accessVersion: access.version,
  });
  const mayRevokeBindings =
    mayRevokePrior ||
    changes.everything ||
    changes.membership.size > 0 ||
    evaluatedArrayOrKeyWriter(compiled, graph, evaluated);
  return {
    report,
    form,
    access,
    contributions,
    computed,
    working,
    trace,
    optionAvailability,
    undecided,
    mayRevokeBindings,
  };
}

/**
 * The unread causes this pass's derived state reads, over the ones it did not evaluate.
 *
 * A pass evaluates only the rules a change reaches and replays the rest, so a replayed rule's
 * cause is the one committed state stated: without carrying it, a rule nobody re-ran would read
 * as decided by inputs this pass never saw. A rule the pass did evaluate states its own answer
 * whole, so the stale one is dropped before the fresh bindings are written.
 */
function carryUndecided(
  previous: ReadonlyMap<string, readonly UndecidedBinding[]>,
  scoped: ReadonlyMap<string, readonly UndecidedBinding[]>,
  evaluated: readonly string[],
): ReadonlyMap<string, readonly UndecidedBinding[]> {
  const carried = new Map(previous);
  for (const ruleId of evaluated) carried.delete(ruleId);
  for (const [ruleId, bindings] of scoped) carried.set(ruleId, bindings);
  return carried;
}

/**
 * Whether this commit changed the session-written references the report states.
 *
 * Identity, not size: a whole-container replacement can retire one row unlock while recording
 * the container write, leaving the same number of references with a different set.
 */
function wroteSession(working: WorkingState, base: SessionState): boolean {
  return working.sessionWrites !== base.working.sessionWrites;
}

/**
 * One pass's availability answers over the ones it did not evaluate.
 *
 * `scoped` states the declarations this pass evaluated; every binding of another declaration is
 * the answer committed state already held. A declaration's field-level binding and each of its
 * row bindings share one field id, so the old entries are dropped by the id the key names before
 * the fresh answer is written.
 */
function carryAvailability(
  previous: ReadonlyMap<string, OptionAvailabilityBinding>,
  scoped: ReadonlyMap<string, OptionAvailabilityBinding>,
  scope: ReadonlySet<string>,
  conditioned: ReadonlySet<string>,
): ReadonlyMap<string, OptionAvailabilityBinding> {
  // A pass evaluates a declared condition only when its field is in the scope, so a scope naming
  // no conditioned field cannot add, change or remove an answer. The committed map is returned by
  // identity, which is what keeps an unrelated write from allocating a map of every binding on a
  // form with thousands of conditioned rows. A scope that does name one merges even when the
  // scoped answer is empty, because a condition that became true removes the binding it held.
  let touched = false;
  for (const fieldId of scope) {
    if (conditioned.has(fieldId)) {
      touched = true;
      break;
    }
  }
  if (!touched) return previous;
  noteAvailabilityMapCopy();
  const merged = new Map(previous);
  for (const key of previous.keys()) {
    if (scope.has(refOfBindingKey(key).fieldId)) merged.delete(key);
  }
  for (const [key, binding] of scoped) merged.set(key, binding);
  return merged;
}

/**
 * The identity an open states: minted for a new session, or reconciled against the manifest the
 * payload carries.
 *
 * A manifest is read by the same walk `hydrate` uses, so a repeated id, a count the record does
 * not hold and an assigned array the manifest omits get the answer they get mid-session
 * (`IDENTITY_UNSUPPORTED`, left `unsupported`), never a positional pairing. The factory is still
 * required: a later append mints through it.
 */
function openedIdentity(
  compiled: CompiledSchema,
  values: Readonly<Record<string, WireValue>>,
  idFactory: EnginePorts['idFactory'],
  manifest: Readonly<Record<string, readonly string[]>> | undefined,
): IdentityOutcome {
  if (manifest === undefined) return openIdentity(compiled, values, idFactory);
  const missingFactory = factoryRefusal(compiled, idFactory);
  return missingFactory ?? hydrateIdentity(compiled, values, manifest);
}

/**
 * Opens one session, `[ENGINE-1.1.2]`, `[ENGINE-1.1.3]`.
 *
 * The record and the context are validated against the artifact before any rule reads them,
 * and row identity is minted by the host's factory — or reconciled against the manifest a
 * resumed payload carries. A malformed value raises the runtime's own boundary refusal with its
 * path; an identity the artifact cannot support raises `SessionRefusedError` with the structured
 * code, so no report is ever produced for it.
 */
export function openSession(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv,
  ports: EnginePorts,
  manifest?: Readonly<Record<string, readonly string[]>>,
): { readonly graph: EngineGraph; readonly state: SessionState } {
  const graph = engineGraph(compiled);
  const values = validateRecord(compiled, input.values);
  const context = validateContext(compiled, input.context);
  const opened = openedIdentity(compiled, values, ports.idFactory, manifest);
  if (opened.outcome === 'refused') {
    throw new SessionRefusedError(
      identityRefusalOf(compiled, opened, (fieldId, rowKey) =>
        identityFieldReadable(compiled, input, env, fieldId, rowKey),
      ),
    );
  }
  const working: WorkingState = {
    values: opened.values,
    context,
    // The session owns its inputs. Retaining a caller's overlay, projection, redaction list or
    // capability array would let a later mutation change one pass's access without the explicit
    // setAccess/setEnv operation that invalidates the retained contributions.
    overlay: input.overlay === undefined ? undefined : toAccessOverlay(input.overlay),
    access: input.access?.map((entry, index) => toAccessEntry(entry, `$.access[${String(index)}]`)),
    redacted: input.redacted?.map((ref, index) => toFieldRef(ref, `$.redacted[${String(index)}]`)),
    env: copyEnvironment(env),
    identity: opened.identity,
    idFactory: ports.idFactory,
    sessionWrites: openedSessionWrites(input),
  };
  const computed = computedOverlay(
    // Every writer the artifact declares owns its field from the start, so a read of an
    // untouched computed field in the first pass cannot fall through to a submission.
    new Set(
      graph.rules.flatMap((rule) => {
        if (rule.kind !== 'compute' && rule.kind !== 'defaultCompute') return [];
        if (rule.fieldId === undefined) return [];
        return [rule.scope === 'item' ? (rule.targetFieldId ?? rule.fieldId) : rule.fieldId];
      }),
    ),
  );
  const state = runPass(
    compiled,
    graph,
    undefined,
    working,
    computed,
    {
      ...NO_CHANGES,
      everything: true,
    },
    ports,
  );
  // The first pass is the session's opening view, not a commit: it emits no patch and notifies
  // nobody, because no listener exists yet and nothing has changed since the caller opened it.
  return {
    graph,
    state: {
      ...state,
      trace: freezeTree({ ...EMPTY_PASS, accessVersion: state.access.version }),
      mayRevokeBindings: false,
    },
  };
}

/**
 * The `INVALID_VALUE` refusal a hydrated payload returns when the record boundary refuses it,
 * `[ENGINE-2.1.10]`.
 *
 * A stored draft is host data, not a programmer error: an undeclared field, a wrong primitive
 * or a payload that is not an object at all is a refusal the caller branches on and a form shows,
 * so it carries its code and path instead of escaping as an exception.
 */
function invalidPayload(error: unknown): SessionRefusal {
  return {
    outcome: 'refused',
    code: 'INVALID_VALUE',
    ...(error instanceof AxiomError ? { path: error.path } : {}),
  };
}

/**
 * Replaces one session's record from a hydrated payload, `[IDENT-3.1.1]`.
 *
 * The payload's values are validated before anything is read, and its identity is reconciled
 * from the manifest the caller supplies: an assigned array without one stays unsupported, so
 * the session never infers identity from position or value equality. A hydrated payload is
 * stored data, not this session's writes, so the write-only unlock set is cleared.
 */
export function hydrateSession(
  compiled: CompiledSchema,
  graph: EngineGraph,
  base: SessionState,
  values: unknown,
  manifest: Readonly<Record<string, readonly string[]>> | undefined,
  ports: EnginePorts,
): CommitOutcome {
  let validated: Readonly<Record<string, WireValue>>;
  try {
    validated = validateRecord(compiled, values);
  } catch (error) {
    return { outcome: 'refused', refusal: invalidPayload(error), index: 0 };
  }
  const opened = hydrateIdentity(compiled, validated, manifest);
  if (opened.outcome === 'refused') {
    // Hydrated values are not this session's writes, so an old write_only unlock must not make
    // their identity deliverable while the refusal is being formed.
    const input: EvaluationInput = {
      ...inputOf(base.working),
      values: validated,
      sessionWrites: [],
    };
    return {
      outcome: 'refused',
      refusal: identityRefusalOf(compiled, opened, (fieldId, rowKey) =>
        identityFieldReadable(compiled, input, base.working.env, fieldId, rowKey),
      ),
      index: 0,
    };
  }
  const working: WorkingState = {
    ...base.working,
    values: opened.values,
    identity: opened.identity,
    idFactory: ports.idFactory,
    sessionWrites: new Map(),
  };
  const next = runPass(
    compiled,
    graph,
    base,
    working,
    base.computed.fork(),
    changesOf({
      fields: new Set(),
      membership: new Set(),
      contextRoots: new Set(),
      everything: true,
    }),
    ports,
    undefined,
    true,
  );
  return {
    outcome: 'ok',
    state: next,
    patches: next.trace.patches,
    structuralWrites: [],
    operations: [],
  };
}

/** The result of one commit: the next state, or the refusal that stopped the batch. */
export type CommitOutcome =
  | {
      readonly outcome: 'ok';
      readonly state: SessionState;
      readonly patches: readonly EnginePatch[];
      /**
       * The rows the batch gave an array or took away from one, with the identity the array
       * resolves them by. A candidate reports them; a commit that adopts one does not re-stage
       * the operations to learn them a second time.
       */
      readonly structuralWrites: readonly StructuralWrite[];
      /** The validated, owned operation snapshots staged during this derivation. */
      readonly operations: readonly EngineOperation[];
    }
  | { readonly outcome: 'refused'; readonly refusal: SessionRefusal; readonly index: number };

/**
 * Whether one pass's change set states that nothing moved.
 *
 * A no-op operation returns an empty effect — no field, membership, context root or access
 * change — and `[ENGINE-4.1.2]` says such a write evaluates nothing. The report, the derived
 * form and the access answer are therefore the committed ones, and the only fact the commit
 * moves is the working state it retains (a newly recorded session write for a readable value,
 * or the host's id factory).
 */
function emptyChanges(changes: PassChanges): boolean {
  return (
    !changes.everything &&
    changes.fields.size === 0 &&
    changes.membership.size === 0 &&
    changes.contextRoots.size === 0
  );
}

/**
 * Derives the next committed state from a list of operations, `[ENGINE-2.1.3]`.
 *
 * Every operation is staged in issue order against the state the previous ones produced, and
 * a refusal returns before anything is assigned: the caller's committed state is untouched.
 * The final pass is the only one that emits, so an abandoned candidate leaves the committed
 * report, patches and trace byte-identical.
 */
export function deriveSession(
  compiled: CompiledSchema,
  graph: EngineGraph,
  base: SessionState,
  operations: readonly EngineOperation[],
  ports: EnginePorts,
): CommitOutcome {
  let working: WorkingState = { ...base.working, idFactory: ports.idFactory };
  let view = base;
  let computed = base.computed.fork();
  let pending = freshChanges();
  let mayRevoke = false;
  const structuralWrites: StructuralWrite[] = [];
  const normalizedOperations: EngineOperation[] = [];
  for (const [index, operation] of operations.entries()) {
    const applied = applyOperation(compiled, working, view.form, view.access, operation);
    if (applied.outcome === 'refused') return { outcome: 'refused', refusal: applied, index };
    working = applied.working;
    normalizedOperations.push(applied.operation);
    if (applied.structuralWrite !== undefined) structuralWrites.push(applied.structuralWrite);
    if (applied.everything || applied.membership.length > 0) mayRevoke = true;
    mergeChanges(pending, applied);
    if (index < operations.length - 1) {
      const changes = changesOf(pending);
      // A no-op staged before the tail changes no fact a pass could derive, so there is no
      // intermediate view to publish.
      if (!emptyChanges(changes)) {
        view = runPass(
          compiled,
          graph,
          view,
          working,
          computed,
          changes,
          ports,
          undefined,
          mayRevoke,
        );
        if (view.mayRevokeBindings) mayRevoke = true;
        pending = freshChanges();
        computed = view.computed;
      }
    }
  }
  const changes = changesOf(pending);
  // No operation in the batch stated an effect, and no intermediate pass has run: the committed
  // report and form are still the answer, so committing must not re-index the report or
  // re-derive readiness. The pass is still recorded (with no work) and the working state is
  // adopted, because a session write or the id factory may have moved.
  if (view === base && emptyChanges(changes)) {
    const trace = freezeTree({ ...EMPTY_PASS, accessVersion: base.access.version });
    return {
      outcome: 'ok',
      state: {
        ...base,
        working,
        trace,
        mayRevokeBindings: false,
      },
      patches: trace.patches,
      structuralWrites,
      operations: normalizedOperations,
    };
  }
  const next = runPass(
    compiled,
    graph,
    view,
    working,
    computed,
    changes,
    ports,
    // One commit, one patch list: the operations staged before the last one changed committed
    // state too, and a subscriber applies the whole list to the state it last observed.
    base.form,
    mayRevoke,
  );
  return {
    outcome: 'ok',
    state: next,
    patches: next.trace.patches,
    structuralWrites,
    operations: normalizedOperations,
  };
}
