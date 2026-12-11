/**
 * The stateful session over one compiled artifact, `createEngine()`.
 *
 * One engine owns one session: the record, the context, the overlay, the environment and the row
 * identity. This module is the session's implementation (the commit/emit/drain loop that decides
 * what one call changes), and it is deliberately the only place that loop lives. Its contract
 * types are in `./types.ts`, its canonical candidate key in `./candidate-key.ts`, the derived
 * states a candidate retains in `./candidate-store.ts`, and the caches it reads through in
 * `./field-cache.ts`. Every one of those is a leaf this module imports; none of them reaches the
 * session back, so the loop stays readable in one place.
 *
 * `propose` stays an unextracted closure here on purpose. It holds the pre-write state its delta
 * was derived from until that delta is built, and then clears it; routing that through a module of
 * its own would turn a captured `let` into an object every hot prediction allocates, and would
 * spread the one rule that keeps a reentrant host commit from being adopted over an intervening
 * write across two files.
 */

import { AxiomError } from '../../model/errors.js';
import { copyRestricted } from '../../canonical/jcs.js';
import type { AccessOverlay, EvaluationEnv, EvaluationInput } from '../../model/access.js';
import type { CompiledSchema } from '../../model/schema.js';
import { evaluationInputOf, parsedAccessOf } from '../../model/input.js';
import type { EvaluationReport, FieldRef, WireRecord, WireValue } from '../../model/types.js';
import { projectSubmission, projectSubmissionWalk, tryProjectSubmission } from '../submission.js';
import type {
  SubmissionExportResult,
  SubmissionProjectionOptions,
  SubmissionRowIdentity,
  SubmissionSnapshot,
} from '../submission.js';
import { freezeTree, sealReport } from '../seal.js';
import type { ExplainFieldOptions } from '../default-evidence.js';
import { fieldKey, permitsReadOf } from '../access/projection.js';
import { permitsUserWrite } from '../access/write.js';
import type { FormState } from '../state/derive.js';
import { engineGraph } from './deps.js';
import { contributionsWithPreOverrideDefaults } from './explain.js';
import { candidateDelta, identifyBlockers } from './delta.js';
import type { CandidateDelta } from './delta.js';
import { rowKeysOf } from './identity.js';
import { noteDeliveryIndexWalk } from './measurement.js';
import type { EngineOperation, SessionRefusal, WriteOrigin } from './ops.js';
import { declarationFor, freezeOperations } from './ops.js';
import type { EnginePatch } from './patches.js';
import type { EnginePorts } from './ports.js';
import { assertArtifactReceipt } from '../receipt.js';
import { deriveSession, hydrateSession, openSession } from './session.js';
import type { SessionState } from './session.js';
import { bindingKeyOf, fieldIndex, sameData, snapshotOf } from './snapshot.js';
import type { EngineFieldState } from './snapshot.js';
import { EngineSubscriptions } from './subscriptions.js';
import { explainFieldOf, inspectFieldDepsOf } from './trace.js';
import type { EngineFieldDeps, EngineFieldExplanation, LastPass } from './trace.js';
import { createCandidateKeyEncoder } from './candidate-key.js';
import { createCandidateStore } from './candidate-store.js';
import { createFieldSnapshotCache, createIdentityMemo, fieldOf } from './field-cache.js';
import type {
  Engine,
  EngineCandidate,
  EngineConfig,
  EngineOutcome,
  ProposedCandidate,
  QueuedWork,
} from './types.js';

/**
 * The largest number of queued listener operations one commit drains before refusing the rest.
 *
 * Bounding total drained operations rather than rounds lets a finite multi-link listener cascade
 * commit every link cleanly, while stopping a livelocking listener that writes on every
 * notification and reporting the abandoned work with `DRAIN_BUDGET_EXCEEDED`.
 */
const MAX_DRAIN_OPERATIONS = 256;

/** The field, row or root one operation names, for the refusal a dropped queued write states. */
function operationRef(operation: EngineOperation): {
  readonly fieldId?: string;
  readonly rowKey?: string | number;
  readonly root?: string;
} {
  switch (operation.kind) {
    case 'value':
    case 'null':
    case 'remove':
      return {
        fieldId: operation.ref.fieldId,
        ...(operation.ref.rowKey === undefined ? {} : { rowKey: operation.ref.rowKey }),
      };
    case 'append':
    case 'insert':
      return { fieldId: operation.fieldId };
    case 'removeRow':
    case 'move':
      return { fieldId: operation.fieldId, rowKey: operation.rowKey };
    case 'context':
      return { root: operation.root };
    case 'env':
    case 'access':
      return {};
  }
}

/**
 * Opens one stateful session over a compiled artifact, `createEngine()`.
 *
 * The record and context cross the artifact's boundary before any rule reads them, and an
 * identity the artifact cannot support raises `SessionRefusedError` carrying the structured
 * code — no report is ever produced for it. A malformed value raises the runtime's own refusal
 * with its path. A payload that arrives with its identity manifest opens against those ids.
 *
 * A cost budget refused while a pass derives — an item rule's source cap, the availability row
 * walk, the node or decision ceiling — escapes as the `AxiomError` whose code is
 * `COST_BUDGET_EXCEEDED`. The pass stops and committed state is unchanged: a commit adopts one
 * whole derived state and never a partially derived one, so the record a caller read before the
 * call is the record it reads after.
 */
export function createEngine(compiled: CompiledSchema, config: EngineConfig): Engine {
  assertArtifactReceipt(compiled);
  const graph = engineGraph(compiled);
  const ports: EnginePorts = config.ports ?? {};
  const opened = openSession(compiled, config.input, config.env ?? {}, ports, config.identity);
  let state = opened.state;
  let basis = 0;
  let emitting = false;
  let queue: QueuedWork[] = [];
  // A failing listener is the host's bug; it is reported to the host and never rolls back the
  // commit `[ENGINE-2.1.8]`. With no channel the registry throws it after delivering the rest,
  // so a host cannot mistake a broken form for a quiet one.
  const subscriptions = new EngineSubscriptions(ports.onListenerError);
  const fields = createFieldSnapshotCache();
  /**
   * The sealed report of one committed state. Sealing canonicalises and hashes the body, which
   * a per-keystroke derivation must not pay for; asking for the report once per commit seals it,
   * and the committed report body's identity is what makes the cache correct.
   */
  const sealedReportOf = createIdentityMemo(
    (body: SessionState['report']): EvaluationReport => sealReport(body),
  );
  const sealedReport = (): EvaluationReport => sealedReportOf(state.report);
  /**
   * The session's writable references as a frozen identity-only view, rebuilt when committed
   * state replaces the underlying map and reused otherwise.
   */
  const frozenSessionWrites = createIdentityMemo(
    (source: ReadonlyMap<string, FieldRef>): readonly FieldRef[] =>
      Object.freeze([...source.values()].map((ref) => Object.freeze({ ...ref }))),
  );
  const sessionWrites = (): readonly FieldRef[] => frozenSessionWrites(state.working.sessionWrites);
  // The store owns the key encoder: the encoder's port tokens are the store's index, and nothing
  // else in the session reads an operation digest.
  const candidates = createCandidateStore(createCandidateKeyEncoder(), () => basis);

  /**
   * Retires the candidates derived on the basis that just ended.
   *
   * A commit moves committed state, so every state derived from the basis before it is stale:
   * a candidate still in the window could otherwise install a view of a record that no longer
   * exists. Live candidate references keep their derived state in the store's identity map, and
   * `commit` refuses them on the basis comparison rather than on their absence here.
   */
  const advanceBasis = (): void => {
    basis += 1;
    candidates.reset();
  };

  /** One immutable candidate over a derived state, frozen so a later edit cannot restate it. */
  const candidateOf = (
    derived: SessionState,
    operations: readonly EngineOperation[],
    candidateBasis: number,
  ): EngineCandidate => {
    // The report is sealed on first read. A preview a host inspects only through `form` and a
    // staged write a host confirms without reading the candidate report both avoid a
    // canonicalisation and hash over the whole report body.
    let report: EvaluationReport | undefined;
    const candidate: EngineCandidate = {
      outcome: 'candidate',
      session: engine,
      basis: candidateBasis,
      get report(): EvaluationReport {
        report ??= sealReport(derived.report);
        return report;
      },
      form: derived.form,
      // `operations` are the validated, owned snapshots staged during derivation, frozen here so
      // a caller editing the original input cannot turn commit into a different operation.
      operations: freezeOperations(operations),
    };
    return Object.freeze(candidate);
  };

  /** The evaluation inputs committed state reads, so a projection resolves the same record. */
  const input = (): EvaluationInput =>
    evaluationInputOf(
      {
        values: state.working.values,
        context: state.working.context,
        ...(state.working.redacted === undefined ? {} : { redacted: state.working.redacted }),
        sessionWrites: [...state.working.sessionWrites.values()],
      },
      parsedAccessOf(state.working.overlay, state.working.access),
    );

  /** The snapshot every submission projection of committed state reads. */
  const submissionSnapshot = (): SubmissionSnapshot => ({
    report: state.report,
    access: state.access.snapshotAccess(),
    window: state.access,
    assignedRowKeys: (fieldId) => state.working.identity.manifests.get(fieldId),
  });

  /** Every binding one state delivers, indexed once rather than scanned once per subscriber. */
  const deliveredBindings = (from: SessionState): ReadonlySet<string> => {
    noteDeliveryIndexWalk();
    const delivered = new Set<string>();
    for (const field of from.form.fields) {
      const ref = { fieldId: field.fieldId };
      if (from.access.field(ref).readable) delivered.add(fieldKey(ref));
      for (const row of field.rows ?? []) {
        const rowRef = { fieldId: field.fieldId, rowKey: row.rowKey };
        if (permitsReadOf(row.access, fieldKey(rowRef), from.access.sessionWriteKeys)) {
          delivered.add(fieldKey(rowRef));
        }
      }
    }
    return delivered;
  };

  /**
   * Evicts the subscriptions a narrowed access or structural removal no longer permits,
   * `[ENGINE-5.1.2]`.
   *
   * A new overlay is one revocation of every binding it withholds, so each undelivered binding
   * is released. Any other commit releases the bindings it stopped delivering (a row removed
   * structurally, a natural key re-keyed, a hydrate that cleared an unlock) and nothing else. A
   * plain value edit with unchanged access and no structural or row-identity change cannot revoke
   * any delivered binding, so it skips the full-form delivery walk in O(1). A `write_only`
   * binding that never delivered keeps its listener, because nothing about it changed.
   */
  const evictRevoked = (previous: SessionState): void => {
    if (!subscriptions.hasBindings()) return;
    const narrowed = state.working.overlay !== previous.working.overlay;
    if (!narrowed && !state.mayRevokeBindings) return;
    // A form may hold thirty thousand row listeners. Index delivery once: resolving every
    // listener through a field/row scan made its first write O(listeners x rows).
    const after = deliveredBindings(state);
    if (narrowed) {
      subscriptions.evict((key) => !after.has(key));
      return;
    }
    const before = deliveredBindings(previous);
    subscriptions.evict((key) => before.has(key) && !after.has(key));
  };

  /** Notifies the changed bindings, then commits whatever the listeners wrote, `[ENGINE-2.1.8]`. */
  const emit = (previous: SessionState, patches: readonly EnginePatch[]): void => {
    const keys = [...new Set(state.trace.notified)];
    // A binding whose facts survived the pass keeps the snapshot it already delivered; only a
    // binding committed state no longer addresses is forgotten here, so a long session cannot
    // accumulate an entry per row it once held.
    fields.prune(state);
    // Eviction is not tied to an access or unlock change: a structural patch removes a binding
    // just as surely, and a listener left on a removed row would fire for the next row that
    // reuses its key.
    evictRevoked(previous);
    // A pass may assemble a body whose bytes are the committed one's — an environment change no
    // rule reads re-evaluates everything and states the same facts. Notification follows the
    // bytes, not the object identity.
    const formChanged =
      keys.length > 0 || patches.length > 0 || !sameData(state.report, previous.report);
    emitting = true;
    try {
      subscriptions.notify(keys, formChanged);
    } finally {
      emitting = false;
    }
  };

  /**
   * Stages one atomic group and publishes it; a refusal drops the group as a whole.
   *
   * `firstIndex` is the group's first position in the batch the door was handed, which the drain
   * needs once it has split one listener batch around an access barrier: the sub-batch begins
   * partway through the original batch, so the refusal is `firstIndex + result.index`. Omitted,
   * the group is the batch and the position speaks for itself.
   */
  const stage = (
    operations: readonly EngineOperation[],
    dropped: SessionRefusal[],
    firstIndex = 0,
  ): void => {
    const previous = state;
    const result = deriveSession(compiled, graph, state, operations, ports);
    if (result.outcome === 'refused') {
      dropped.push({
        ...result.refusal,
        operationIndex: firstIndex + result.index,
        queued: true,
      });
      return;
    }
    state = result.state;
    advanceBasis();
    emit(previous, result.patches);
  };

  /**
   * Discards what an aborted emission queued.
   *
   * A listener failure that escapes the notification aborts the emission, so the writes its
   * listeners had already queued belong to a batch that never committed. Keeping them would let
   * the next unrelated host operation adopt them, attributing one emission's writes to another.
   */
  const abandonQueuedWrites = (): void => {
    queue = [];
  };

  /**
   * Installs the candidate a listener committed while a pass was emitting.
   *
   * The derived state is adopted when the basis it was derived on is still committed state, so
   * the view the host was handed is the one that lands. An earlier piece of queued work that
   * moved committed state makes that basis stale, and `[ENGINE-8.1.2]` refuses the candidate
   * rather than installing state derived from a basis that no longer exists: staging its
   * operations instead would commit row keys the candidate never displayed, which is worse than
   * saying the candidate is stale. The refusal rides the drain's dropped list, as every queued
   * write the session refuses does.
   */
  const commitQueued = (
    work: Extract<QueuedWork, { kind: 'candidate' }>,
    dropped: SessionRefusal[],
  ): void => {
    if (work.basis !== basis) {
      dropped.push({
        outcome: 'refused',
        code: 'STALE_BASIS',
        basis: work.basis,
        queued: true,
      });
      return;
    }
    adopt(state, work.derived, work.derived.trace.patches);
  };

  const workSize = (work: QueuedWork): number => Math.max(1, work.operations.length);

  /**
   * Commits the operations listeners issued while the pass was emitting, `[ENGINE-2.1.8]`.
   *
   * The writes one emission queued are one batch under `[ENGINE-2.1.3]`: they commit together
   * and a refusal abandons the whole group, so a listener cannot publish half a logical turn.
   * An access change is a barrier and commits on its own, because a write it revoked must be
   * dropped with `ACCESS_DENIED` while the new overlay still takes effect. Writes a listener
   * issues in response to the resulting emission belong to the next round.
   */
  const drain = (): void => {
    const dropped: SessionRefusal[] = [];
    let drainedOperations = 0;
    try {
      while (queue.length > 0) {
        let groupOperations = 0;
        for (const work of queue) groupOperations += workSize(work);
        if (drainedOperations + groupOperations > MAX_DRAIN_OPERATIONS) break;
        drainedOperations += groupOperations;
        const basisBefore = basis;
        const group = queue.splice(0);
        let run: EngineOperation[] = [];
        // The first position of the run in the batch the door was handed, and the position the
        // next operation will take. An access operation stages on its own, so the run after it
        // starts at the access operation's position plus one rather than at zero.
        let runFirst = 0;
        let position = 0;
        for (const work of group) {
          if (work.kind === 'candidate') {
            if (run.length > 0) stage(run, dropped, runFirst);
            run = [];
            commitQueued(work, dropped);
            continue;
          }
          for (const operation of work.operations) {
            const at = position;
            position += 1;
            if (operation.kind !== 'access') {
              if (run.length === 0) runFirst = at;
              run.push(operation);
              continue;
            }
            if (run.length > 0) stage(run, dropped, runFirst);
            run = [];
            stage([operation], dropped, at);
          }
        }
        if (run.length > 0) stage(run, dropped, runFirst);
        // Stop if a drain round made no state progress, so queued work cannot spin without bound.
        if (basis === basisBefore) break;
      }
      if (queue.length > 0) {
        // The drain bound exists so a listener that writes on every notification cannot livelock
        // the host. Whatever is still queued is dropped with `DRAIN_BUDGET_EXCEEDED`, rather than
        // vanishing or claiming an access denial. A dropped operation keeps its position in the
        // batch its door was handed.
        for (const work of queue.splice(0)) {
          if (work.kind === 'candidate') {
            const first = work.operations[0];
            dropped.push({
              outcome: 'refused',
              code: 'DRAIN_BUDGET_EXCEEDED',
              queued: true,
              operationIndex: 0,
              ...(first === undefined ? {} : operationRef(first)),
            });
            continue;
          }
          for (const [index, operation] of work.operations.entries()) {
            dropped.push({
              outcome: 'refused',
              code: 'DRAIN_BUDGET_EXCEEDED',
              queued: true,
              operationIndex: index,
              ...operationRef(operation),
            });
          }
        }
      }
    } catch (error) {
      // A listener failure with no error channel escapes here; the batch that was draining did
      // not finish, so nothing it still had queued may be adopted by a later call.
      abandonQueuedWrites();
      throw error;
    }
    if (dropped.length > 0) {
      state = { ...state, trace: freezeTree({ ...state.trace, dropped }) };
    }
  };

  /** Adopts one commit and publishes it; the caller drains the writes it caused. */
  const adopt = (
    previous: SessionState,
    next: SessionState,
    patches: readonly EnginePatch[],
  ): EngineOutcome => {
    state = next;
    advanceBasis();
    try {
      emit(previous, patches);
    } catch (error) {
      // Every entry point — including hydrate — abandons an aborted emission's queue. The commit
      // itself stands, but writes its listeners staged must not leak into the next host operation.
      abandonQueuedWrites();
      throw error;
    }
    return { outcome: 'committed', patches };
  };

  /** Applies operations, or queues them when a listener is being notified. */
  const apply = (operations: readonly EngineOperation[]): EngineOutcome => {
    if (emitting) {
      queue.push({ kind: 'operations', operations });
      return { outcome: 'queued' };
    }
    const previous = state;
    const result = deriveSession(compiled, graph, state, operations, ports);
    if (result.outcome === 'refused') {
      return { ...result.refusal, operationIndex: result.index };
    }
    const outcome = adopt(previous, result.state, result.patches);
    drain();
    return outcome;
  };

  /** The row key at one committed position, refusing a position no row holds. */
  const rowKeyAt = (
    fieldId: string,
    index: number,
    origin: WriteOrigin,
  ): string | number | SessionRefusal => {
    const declared = fieldIndex(state.form).get(fieldId);
    if (declared === undefined || declared.primitive !== 'array') {
      return {
        outcome: 'refused',
        code: 'ACCESS_DENIED',
        origin,
        fieldId,
        operationIndex: 0,
      };
    }
    // An otherwise writable user write may address only rows the derived view delivers. Other
    // origins still reach the ordinary access/enabled guard with its established refusal order.
    const keys =
      origin === 'user' && permitsUserWrite(declared.access) && declared.enabled
        ? declared.addressableRows
        : rowKeysOf(compiled, state.working.identity, state.working.values, fieldId);
    if (keys === undefined) {
      return {
        outcome: 'refused',
        code: 'IDENTITY_UNSUPPORTED',
        fieldId,
        operationIndex: 0,
      };
    }
    const key = keys[index];
    if (key === undefined) {
      return {
        outcome: 'refused',
        code: 'ROW_INDEX_OUT_OF_RANGE',
        fieldId,
        index,
        operationIndex: 0,
      };
    }
    return key;
  };

  const engine: Engine = {
    getField(fieldId: string, rowKey?: string | number): EngineFieldState {
      return fields.read(state, fieldId, rowKey, 'throw');
    },
    getFieldOrAbsent(fieldId: string, rowKey?: string | number): EngineFieldState {
      return fields.read(state, fieldId, rowKey, 'state');
    },
    getFormState(): FormState {
      return state.form;
    },
    report(): EvaluationReport {
      return sealedReport();
    },
    lastPass(): LastPass {
      return state.trace;
    },
    explainField(
      fieldId: string,
      rowKey?: string | number,
      options?: ExplainFieldOptions,
    ): EngineFieldExplanation {
      const field = fieldOf(state, fieldId);
      if (rowKey !== undefined && snapshotOf(field, rowKey) === undefined) {
        // A row key that names no row of committed state is not another row's answer: the
        // explanation states one binding's provenance, and the field accessor refuses it too.
        throw new AxiomError(
          'ENGINE_ERROR',
          `no row ${String(rowKey)} is addressed by ${fieldId}`,
          fieldId,
        );
      }
      // Capture the report before evidence can call a host lookup port. Such a port may commit
      // reentrantly; the field, contributions and hash must all describe the snapshot this call
      // opened with rather than pairing old evidence with the newly committed report.
      const report = sealedReport();
      const contributions =
        options?.includePreOverrideDefaults === true
          ? contributionsWithPreOverrideDefaults(compiled, graph, state, input(), fieldId, rowKey)
          : state.contributions;
      return explainFieldOf(graph, contributions, report, field, rowKey);
    },
    inspectFieldDeps(fieldId: string): EngineFieldDeps {
      declarationFor(compiled, fieldId);
      return inspectFieldDepsOf(compiled, graph, fieldId);
    },
    exportSubmission(options?: SubmissionProjectionOptions): WireRecord {
      return projectSubmission(compiled, input(), submissionSnapshot(), options);
    },
    tryExportSubmission(options?: SubmissionProjectionOptions): SubmissionExportResult {
      return tryProjectSubmission(compiled, input(), submissionSnapshot(), options);
    },
    values(): Readonly<Record<string, WireValue>> {
      // A copy, so a host that keeps the answer cannot mutate committed state through it.
      return copyRestricted(state.working.values) as Readonly<Record<string, WireValue>>;
    },
    rowManifest(options?: {
      readonly writableOnly?: boolean | undefined;
    }): Readonly<Record<string, readonly string[]>> {
      if (options?.writableOnly === true) {
        return projectSubmissionWalk(
          compiled,
          input(),
          submissionSnapshot(),
          { writableOnly: true },
          { includeRowIdentity: false },
        ).rowManifest;
      }
      return Object.fromEntries(
        [...state.working.identity.manifests].map(([fieldId, ids]) => [fieldId, [...ids]]),
      );
    },
    rowIdentity(options?: SubmissionProjectionOptions): SubmissionRowIdentity {
      return projectSubmissionWalk(compiled, input(), submissionSnapshot(), options, {
        includeRowIdentity: true,
      }).rowIdentity;
    },
    sessionWrites(): readonly FieldRef[] {
      return sessionWrites();
    },
    setValue(ref: FieldRef, value: WireValue, origin: WriteOrigin): EngineOutcome {
      return apply([{ kind: 'value', ref, value, origin }]);
    },
    setNull(ref: FieldRef, origin: WriteOrigin): EngineOutcome {
      return apply([{ kind: 'null', ref, origin }]);
    },
    removeValue(ref: FieldRef, origin: WriteOrigin): EngineOutcome {
      return apply([{ kind: 'remove', ref, origin }]);
    },
    setContext(root: string, value: WireValue): EngineOutcome {
      return apply([{ kind: 'context', root, value }]);
    },
    setEnv(env: EvaluationEnv): EngineOutcome {
      return apply([{ kind: 'env', env }]);
    },
    setAccess(overlay: AccessOverlay): EngineOutcome {
      return apply([{ kind: 'access', overlay }]);
    },
    append(fieldId: string, value: WireValue, origin: WriteOrigin): EngineOutcome {
      return apply([{ kind: 'append', fieldId, value, origin }]);
    },
    insert(fieldId: string, index: number, value: WireValue, origin: WriteOrigin): EngineOutcome {
      return apply([{ kind: 'insert', fieldId, index, value, origin }]);
    },
    remove(fieldId: string, rowKey: string | number, origin: WriteOrigin): EngineOutcome {
      return apply([{ kind: 'removeRow', fieldId, rowKey, origin }]);
    },
    move(fieldId: string, fromIndex: number, toIndex: number, origin: WriteOrigin): EngineOutcome {
      const rowKey = rowKeyAt(fieldId, fromIndex, origin);
      if (typeof rowKey !== 'string' && typeof rowKey !== 'number') return rowKey;
      return apply([{ kind: 'move', fieldId, rowKey, toIndex, origin }]);
    },
    moveRow(
      fieldId: string,
      rowKey: string | number,
      toIndex: number,
      origin: WriteOrigin,
    ): EngineOutcome {
      return apply([{ kind: 'move', fieldId, rowKey, toIndex, origin }]);
    },
    batch(operations: readonly EngineOperation[]): EngineOutcome {
      return apply(operations);
    },
    hydrate(
      values: unknown,
      manifest?: Readonly<Record<string, readonly string[]>>,
    ): EngineOutcome {
      if (emitting) {
        return { outcome: 'refused', code: 'EMISSION_IN_PROGRESS' };
      }
      const previous = state;
      const result = hydrateSession(compiled, graph, state, values, manifest, ports);
      if (result.outcome === 'refused') return result.refusal;
      const outcome = adopt(previous, result.state, result.patches);
      drain();
      return outcome;
    },
    subscribe(
      fieldId: string,
      rowKey: string | number | undefined,
      listener: () => void,
    ): () => void {
      const ref = rowKey === undefined ? { fieldId } : { fieldId, rowKey };
      return subscriptions.subscribe(bindingKeyOf(ref), listener);
    },
    subscribeForm(listener: () => void): () => void {
      return subscriptions.subscribeForm(listener);
    },
    subscriptionCount(fieldId: string, rowKey?: string | number): number {
      return subscriptions.count(
        fieldKey(rowKey === undefined ? { fieldId } : { fieldId, rowKey }),
      );
    },
    preview(operations: readonly EngineOperation[]): EngineCandidate | SessionRefusal {
      const candidateBasis = basis;
      const result = deriveSession(compiled, graph, state, operations, ports);
      if (result.outcome === 'refused') {
        return { ...result.refusal, operationIndex: result.index };
      }
      const candidate = candidateOf(result.state, result.operations, candidateBasis);
      candidates.remember(candidate, result.state, candidateBasis);
      return candidate;
    },
    propose(operations: readonly EngineOperation[]): ProposedCandidate | SessionRefusal {
      // Evaluation ports are host code and can commit reentrantly. Keep the state and basis this
      // derivation actually read so such a commit makes the candidate stale instead of letting it
      // adopt its old view over the intervening write. The base *body* is captured rather than
      // its digest: a host that never reads the delta never pays to seal a report it never asked
      // for, and a reentrant commit is answered by comparing the body at read time.
      //
      // The base, its report body and this closure's candidate state are cleared once the delta
      // is built. Until then the closure below holds the pre-write state; afterwards the memoised
      // `delta` is all the getter needs. The session's own candidate record still holds the
      // derived state for `commit`, exactly as it does for a candidate a host never inspects, and
      // the store holds the same committed base while the proposal is pending. A build that
      // throws leaves the references set, so a retry rebuilds from the same basis.
      let base: SessionState | undefined = state;
      let baseBody: SessionState['report'] | undefined = base.report;
      const candidateBasis = basis;
      const result = deriveSession(compiled, graph, base, operations, ports);
      if (result.outcome === 'refused') {
        return { ...result.refusal, operationIndex: result.index };
      }
      let derivedState: SessionState | undefined = result.state;
      // The delta reads only the structural writes from this result, so hold that list rather
      // than the whole result: the closure below otherwise keeps the candidate's full session
      // state alive through `result.state` even after it has cleared its own reference.
      const structuralWrites = result.structuralWrites;
      const candidate = candidateOf(result.state, result.operations, candidateBasis);
      candidates.remember(candidate, result.state, candidateBasis);
      // The staging decision reads only which blockers the change set adds, and the whole delta
      // reads the same two identified lists. Both are built here once: the eager answer is the
      // pair's frozen `added` array, and the delta reuses it rather than canonicalising again.
      const blockers = identifyBlockers(base, result.state);
      const addedBlockers = blockers.added;
      let delta: CandidateDelta | undefined;
      const deltaOf = (): CandidateDelta => {
        if (delta !== undefined) return delta;
        const heldBase = base;
        const heldBody = baseBody;
        const heldCandidate = derivedState;
        if (heldBase === undefined || heldBody === undefined || heldCandidate === undefined) {
          throw new AxiomError(
            'ENGINE_ERROR',
            'the proposal delta was built after its basis was released',
          );
        }
        const baseReportHash = (heldBody === state.report ? sealedReport() : sealReport(heldBody))
          .reportHash;
        const built = freezeTree(
          candidateDelta(compiled, heldBase, heldCandidate, {
            operations: candidate.operations,
            structuralWrites,
            baseReportHash,
            candidateReportHash: candidate.report.reportHash,
            blockers,
          }),
        );
        base = undefined;
        baseBody = undefined;
        derivedState = undefined;
        delta = built;
        return built;
      };
      const proposed: ProposedCandidate = {
        outcome: 'proposed',
        candidate,
        addedBlockers,
        get delta(): CandidateDelta {
          return deltaOf();
        },
      };
      return Object.freeze(proposed);
    },
    commit(candidate: EngineCandidate): EngineOutcome {
      if (candidate.session !== engine || candidate.basis !== basis) {
        return { outcome: 'refused', code: 'STALE_BASIS', basis: candidate.basis };
      }
      const resolved = candidates.resolve(candidate, state.working.identity.manifests);
      // Unknown candidates are refused rather than re-derived, so committing a candidate never
      // falls through to minting different assigned row keys than those displayed (`[ENGINE-8.2.3]`).
      if (resolved === undefined) {
        return { outcome: 'refused', code: 'STALE_BASIS', basis: candidate.basis };
      }
      if (emitting) {
        // A candidate committed from a listener is work the drain performs once the emission
        // finishes, exactly as a listener's write is. Its derived state travels with it so the
        // view the host was handed is the one installed.
        queue.push({
          kind: 'candidate',
          derived: resolved.derived,
          basis: candidate.basis,
          operations: resolved.operations,
        });
        return { outcome: 'queued' };
      }
      candidates.forget(candidate);
      const outcome = adopt(state, resolved.derived, resolved.derived.trace.patches);
      drain();
      return outcome;
    },
  };
  return engine;
}
