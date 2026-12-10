import { ProvenanceLedger } from '../../lookup/pass.js';
import type { EvaluationEnv, EvaluationInput } from '../../model/access.js';
import type { CompiledField, CompiledRule } from '../../model/types.js';
import type { CompiledSchema } from '../../model/schema.js';
import { toEvaluationContext, toLookupPort } from '../../model/wire.js';
import { budgetForSchema } from '../budget.js';
import { computedOverlay } from '../computed.js';
import type { ComputedOverlay } from '../computed.js';
import { ExpressionEvaluator } from '../expression.js';
import { declaredColumnsOf } from '../expr/host.js';
import { RecordReader, reservedContextValues } from '../reader.js';
import { createAccessWindow } from '../access/window.js';
import type { AccessWindow } from '../access/window.js';
import { stillRedacted } from '../access/projection.js';
import { noBlockingFor, outcomeOfRuleId } from './execution.js';
import { noBlockingIn, outcomeOfStep, requiredIn } from './steps.js';
import { pinnedLookup, prepareSchema } from './prepare.js';
import { recordDiagnostic } from './diagnostics.js';
import type { EvaluationState } from './state.js';
import { isFieldVisible, isWithheldField } from './visibility.js';

/**
 * What a caller may hand one evaluation beyond its inputs.
 *
 * A session that owns several passes supplies the computed overlay it retains between them,
 * so a writer outside one pass's closure keeps the value its own last evaluation produced
 * instead of falling back to the submission. The observer is how a counted pass trace sees
 * rule evaluations without a private counter.
 */
export interface EvaluationOptions {
  readonly computed?: ComputedOverlay;
  readonly onRuleEvaluated?: (ruleId: string) => void;
  /**
   * The committed ids of a host-assigned array, so an item rule or a row-addressed read names
   * the row the session minted rather than a position, `[IDENT-2.1.4]`.
   */
  readonly assignedRowKeys?: (fieldId: string) => readonly (string | number)[] | undefined;
  /**
   * The access answer a boundary already resolved for this input and environment.
   *
   * `evaluateSubmission` resolves it inside its own catch so a body that supplies both an
   * overlay and a projection — or an `accessVersion` its overlay never had — is answered as a
   * refusal rather than thrown after the boundary; handing that window in keeps the check and
   * the evaluation reading one answer instead of resolving the overlay twice.
   */
  readonly accessWindow?: AccessWindow;
  /**
   * Evaluate an overridden `defaultCompute`'s own expression on an isolate and report what the
   * default would have produced (`RULES-2.1.8`).
   *
   * Explanation-only and off by default, so a sealed report pays nothing for it. The explanation
   * doors reach it here; the writer overlay it reads is forked, so the isolate's reads never
   * write back into the pass the report is assembled from.
   */
  readonly includePreOverrideDefaults?: boolean | undefined;
  /**
   * Restricts `item`-scoped evaluation for the named rule to the exact matching row key while
   * preserving full-array binder indices (`$i`, `$prev`, `$next`). Never forwarded to isolates.
   */
  readonly targetRow?:
    | { readonly rule: CompiledRule; readonly rowKey: string | number }
    | undefined;
  /**
   * The disclosure authority for an evidence expression isolate. Its own visibility rules would
   * see the writer point being explained; this predicate instead answers from the completed
   * visibility isolate without replacing the expression's computed overlay.
   */
  readonly isWithheld?: ((fieldId: string) => boolean) | undefined;
}

/**
 * Whether any declaration in this evaluation can be refused by the quoting check.
 *
 * Quoting refuses only a field hidden with `onHide: 'exclude'`, a redacted reference, an entry
 * outside `read_write`/`read_only`, or a duplicate field id whose declaration path fails closed.
 * Computing this once per evaluation lets unrestricted item-rule hot paths skip per-read quoting
 * walks without weakening any withholding rule.
 */
function hasUnquotableAccess(
  accessWindow: AccessWindow,
  redactedCount: number,
  fieldsByPath: ReadonlyMap<string, CompiledField>,
): boolean {
  if (redactedCount > 0 || accessWindow.redactedFields().size > 0) return true;
  const { access } = accessWindow.snapshotAccess();
  for (const level of access.entries.values()) {
    if (level !== 'read_write' && level !== 'read_only') return true;
  }
  if (access.rowDefaults !== undefined) {
    for (const level of access.rowDefaults.values()) {
      if (level !== 'read_write' && level !== 'read_only') return true;
    }
  }
  for (const rows of access.rowEntries.values()) {
    if (rows.some((row) => row.access !== 'read_write' && row.access !== 'read_only')) return true;
  }
  const seen = new Set<string>();
  for (const field of fieldsByPath.values()) {
    if (seen.has(field.fieldId)) return true;
    seen.add(field.fieldId);
  }
  return false;
}

/**
 * One evaluation's state: its reader, its evaluator and the streams they record into.
 *
 * Building the state is separated from `Evaluation` so a pass can open a second one over the
 * same inputs, access answer and writer overlay when it needs reads that must not enter the
 * report — an option's availability condition, a rule's alternatives. Those readers answer the
 * same questions as the report's, and their diagnostics, provenance and considered reads are
 * discarded with them (`RULES-7.1.2`).
 */
export function createEvaluationState(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv,
  options: EvaluationOptions = {},
): EvaluationState {
  // The lookup port is a behaviour, not JSON, so a JavaScript caller's object is unchecked
  // until something calls it. Read it at the door: a partial port otherwise reaches the first
  // rule that resolves a table and fails there as `port.resolve is not a function`, after the
  // host was told the environment was ready. `toEvaluationEnv` refuses the same object for a
  // submission; this entry is the door for `evaluate` and the session.
  if (env.lookup !== undefined) toLookupPort(env.lookup, '$.lookup');
  const prepared = prepareSchema(compiled);
  const provenance = new ProvenanceLedger();
  // The context record is closed by the artifact's declarations, exactly as the record is
  // closed by its fields. A key the artifact does not declare is a shape mistake — most
  // commonly a root nested under its first segment — and the reader cannot see it: it looks a
  // whole root path up and reports the root `UNKNOWN`, which is also the answer for a root no
  // connector has supplied yet. Refusing here names the key before any rule folds it.
  const checkedContext = toEvaluationContext(compiled, input.context);
  // A reference this session wrote holds the device's own value, so it is no longer the server's
  // to withhold. Resolving it here, at the one boundary that builds the reader and the window,
  // keeps the value, the expression reader, the report's access projection and presence on one
  // answer. A write to a member of a redacted container names no entry the host withheld, so the
  // container's payload and its siblings stay withheld.
  const sessionWrites = input.sessionWrites;
  const checkedInput: EvaluationInput = {
    ...input,
    ...(checkedContext === undefined ? {} : { context: checkedContext }),
    ...(input.redacted === undefined
      ? {}
      : { redacted: stillRedacted(compiled.fields, input.redacted, sessionWrites) }),
  };
  const computed = options.computed ?? computedOverlay(prepared.writerIds);
  const columnsOf = declaredColumnsOf(env.lookup);
  const accessWindow =
    options.accessWindow ?? createAccessWindow(compiled.fields, checkedInput, env);
  const quoteWithholdingActive =
    prepared.withholdable.size > 0 ||
    hasUnquotableAccess(accessWindow, checkedInput.redacted?.length ?? 0, prepared.fieldsByPath);
  // The callbacks below outlive this function's first statements and read the state they are
  // part of: a refusal is recorded against it, and a visibility question asks its rules. It is
  // assigned before any read reaches the reader or the evaluator.
  let state: EvaluationState;
  const isWithheld = options.isWithheld ?? ((fieldId: string) => isWithheldField(state, fieldId));
  const reader = new RecordReader(
    {
      fieldsByPath: prepared.fieldsByPath,
      contextRoots: prepared.contextRoots,
      // The reserved roots read the environment and the artifact, not the record
      //
      reservedRoots: reservedContextValues(env.recordDate, compiled.schemaVersion),
      ...(options.assignedRowKeys === undefined
        ? {}
        : { assignedRowKeys: options.assignedRowKeys }),
    },
    checkedInput,
    accessWindow,
    new Set(env.capabilities ?? []),
    (code, fieldId) => recordDiagnostic(state, code, { fieldId }),
    (fieldId) => isFieldVisible(state, fieldId),
    () => state.currentRule?.ruleId,
    {
      candidates: prepared.withholdable,
      isWithheld,
    },
    computed,
    () => state.currentRowKey,
  );
  const evaluator = new ExpressionEvaluator(
    reader,
    {
      port: pinnedLookup(compiled, env.lookup),
      // The store's column declarations are read from the caller's store, before the
      // version pin replaces it: every output member a resolution returns then carries the
      // primitive its table declares, so a decimal column is a decimal in the expression.
      ...(columnsOf === undefined ? {} : { columnsOf }),
      recordDate: env.recordDate,
      recordProvenance: (entry) => provenance.record(entry, state.currentRule?.ruleId),
      recordStaleData: (tableId, reason) => {
        recordDiagnostic(state, 'STALE_DATA', { params: { tableId, reason } });
      },
    },
    {
      outcomeOf: (ruleId) => outcomeOfRuleId(state, ruleId),
      noBlocking: (kind) => noBlockingFor(state, kind),
      outcomeOfStep: (stepId) => outcomeOfStep(state, stepId, 'rule_ok_in'),
      noBlockingIn: (stepId) => noBlockingIn(state, stepId, 'no_blocking_in'),
      requiredIn: (stepId) => requiredIn(state, stepId, 'required_in'),
    },
    // The budget scales with the rows the record declares and the rules the artifact
    // declares, so a legal large form is not charged against one rule's allowance.
    budgetForSchema(compiled, checkedInput),
  );
  state = {
    compiled,
    env,
    prepared,
    reader,
    input: checkedInput,
    isVisible: (fieldId) => isFieldVisible(state, fieldId),
    isWithheld,
    accessWindow,
    quoteWithholdingActive,
    evaluator,
    diagnostics: [],
    provenance,
    ruleOutcomes: new Map(),
    rulesInProgress: new Set(),
    report: undefined,
    body: undefined,
    currentDiagnostics: undefined,
    ruleDiagnostics: new Map(),
    currentRule: undefined,
    currentRowKey: undefined,
    currentRowStateable: false,
    relevanceDiagnostics: new Set(),
    diagnosticOwners: new Map(),
    gateDenialsByRule: new Map(),
    answeringRelevance: false,
    visibilityInProgress: new Set(),
    computed,
    computedPrepared: false,
    resolvingWriters: false,
    computedUnorderable: false,
    includePreOverrideDefaults: options.includePreOverrideDefaults === true,
    ...(options.targetRow === undefined ? {} : { targetRow: options.targetRow }),
    preOverrideVisibility: undefined,
    onRuleEvaluated: options.onRuleEvaluated,
    // No isolate carries the explanation-only opt-in. A caller that needs an isolated overlay
    // (an evidence read) passes its own fork.
    isolate: (overlay, isWithheld) =>
      createEvaluationState(compiled, checkedInput, env, {
        computed: overlay ?? computed,
        accessWindow,
        ...(options.assignedRowKeys === undefined
          ? {}
          : { assignedRowKeys: options.assignedRowKeys }),
        ...(isWithheld === undefined ? {} : { isWithheld }),
      }),
  };
  return state;
}
