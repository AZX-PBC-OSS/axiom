import {
  createEngine,
  evaluatePresentation,
  inspectDeps,
  resolveSchemaLocale,
  ruleTargets,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledRule,
  CompiledSchema,
  Engine,
  EngineCandidate,
  EngineFieldExplanation,
  EngineOperation,
  EvaluationEnv,
  EvaluationInput,
  ExplainFieldOptions,
  FieldRef,
  FormState,
  ReportFacts,
  SessionRefusal,
  SubmissionProjectionOptions,
  WireValue,
  WriteOrigin,
} from '@azx-pbc/axiom-runtime';
import { formatCatalogueMessage } from '@azx-pbc/axiom-runtime/messages';
import type { MessageParam } from '@azx-pbc/axiom-runtime/messages';
import type {
  PreviewCandidate,
  PreviewCandidateDelta,
  PreviewEngine,
  PreviewFieldExplanation,
  PreviewFormSource,
  PreviewFormState,
  PreviewProposal,
  PreviewReportFacts,
} from '@azx-pbc/axiom-react';

/**
 * The producer stand-in for an authoring tool: an opaque draft handle over a runtime engine.
 *
 * The functions below are what a builder must do to satisfy `PreviewFormSource`, and nothing
 * about them is React's: the draft's artifact stays inside this module's closure, every
 * report-bearing answer is narrowed to its digest-free body, and a committed candidate maps back
 * to the engine's own derived state so an apply installs exactly what a host was shown.
 *
 * Lives under `test/support/` because the package-internal preview suites mount it: the React
 * package must never import `@azx-pbc/axiom-builder` (the dependency graph runs builder ->
 * runtime <- react), so its own tests need a producer built from runtime primitives alone. The
 * assembled journey under `test/journey/` mounts the real `compilePreview` output instead, and
 * `test/support/preview-contract.ts` is the one executable contract both producers run against:
 * memoised state identity, a memoised delta behind a released basis, no seal while staging, and
 * every digest withheld.
 */

/** What one draft source states besides the record it was compiled from. */
export interface PreviewSourceOptions {
  readonly sourceHash?: string;
  /** The dataset compilation identity the source states; a fixed stand-in when omitted. */
  readonly datasetHash?: string;
  /** Override the rule reads the source publishes; `undefined` states none. */
  readonly ruleReads?: ReadonlyMap<string, readonly FieldRef[]> | undefined;
}

/** A report body without either digest a build is read from. */
function reportFactsOf(
  report: ReportFacts & { readonly reportHash?: string | undefined },
): PreviewReportFacts {
  const { behaviorHash: _behaviorHash, reportHash: _reportHash, ...facts } = report;
  return facts;
}

/** The derived form state with its report narrowed. */
function formStateOf(form: FormState): PreviewFormState {
  return { ...form, report: reportFactsOf(form.report) };
}

/** The audit trail behind one binding, without either deployment digest. */
function explanationOf(explanation: EngineFieldExplanation): PreviewFieldExplanation {
  const { reportHash: _reportHash, behaviorHash: _behaviorHash, ...facts } = explanation;
  return facts;
}

/**
 * A live preview engine over one runtime engine.
 *
 * The narrowed candidate a host holds is a new object, so the engine's identity check cannot see
 * it: every candidate this door derives is registered here and `commit` hands back the state the
 * engine owns. That is the one place a preview adapter has to keep book, and it is why a preview
 * cannot commit a candidate it did not derive.
 */
function previewEngineOf(engine: Engine): PreviewEngine {
  const owned = new WeakMap<PreviewCandidate, EngineCandidate>();
  let committed: { readonly source: FormState; readonly narrowed: PreviewFormState } | undefined;
  const currentForm = (): PreviewFormState => {
    const source = engine.getFormState();
    if (committed?.source === source) return committed.narrowed;
    const narrowed = formStateOf(source);
    committed = { source, narrowed };
    return narrowed;
  };
  const narrow = (candidate: EngineCandidate): PreviewCandidate => {
    // Reading `candidate.report` seals the candidate's report; `candidate.form.report` carries the
    // same unsealed facts, so narrowing from `form` keeps preview staging zero-seal.
    const form = formStateOf(candidate.form);
    const narrowed: PreviewCandidate = {
      outcome: candidate.outcome,
      basis: candidate.basis,
      operations: candidate.operations,
      report: form.report,
      form,
    };
    owned.set(narrowed, candidate);
    return Object.freeze(narrowed);
  };
  // Forwarded member by member, never spread: a spread would forward whatever the runtime grew,
  // and each arrow keeps the receiver the session's own rather than relying on a detached call.
  return {
    getField: (fieldId: string, rowKey?: string | number) => engine.getField(fieldId, rowKey),
    getFieldOrAbsent: (fieldId: string, rowKey?: string | number) =>
      engine.getFieldOrAbsent(fieldId, rowKey),
    getFormState: currentForm,
    report: () => currentForm().report,
    lastPass: () => engine.lastPass(),
    explainField: (fieldId: string, rowKey?: string | number, options?: ExplainFieldOptions) =>
      explanationOf(engine.explainField(fieldId, rowKey, options)),
    inspectFieldDeps: (fieldId: string) => engine.inspectFieldDeps(fieldId),
    exportSubmission: (options?: SubmissionProjectionOptions) => engine.exportSubmission(options),
    tryExportSubmission: (options?: SubmissionProjectionOptions) =>
      engine.tryExportSubmission(options),
    values: () => engine.values(),
    rowManifest: (options?: { readonly writableOnly?: boolean | undefined }) =>
      engine.rowManifest(options),
    rowIdentity: (options?: SubmissionProjectionOptions) => engine.rowIdentity(options),
    sessionWrites: () => engine.sessionWrites(),
    setValue: (ref: FieldRef, value: WireValue, origin: WriteOrigin) =>
      engine.setValue(ref, value, origin),
    setNull: (ref: FieldRef, origin: WriteOrigin) => engine.setNull(ref, origin),
    removeValue: (ref: FieldRef, origin: WriteOrigin) => engine.removeValue(ref, origin),
    setContext: (root: string, value: WireValue) => engine.setContext(root, value),
    setEnv: (env: EvaluationEnv) => engine.setEnv(env),
    setAccess: (overlay: AccessOverlay) => engine.setAccess(overlay),
    append: (fieldId: string, value: WireValue, origin: WriteOrigin) =>
      engine.append(fieldId, value, origin),
    insert: (fieldId: string, index: number, value: WireValue, origin: WriteOrigin) =>
      engine.insert(fieldId, index, value, origin),
    remove: (fieldId: string, rowKey: string | number, origin: WriteOrigin) =>
      engine.remove(fieldId, rowKey, origin),
    move: (fieldId: string, fromIndex: number, toIndex: number, origin: WriteOrigin) =>
      engine.move(fieldId, fromIndex, toIndex, origin),
    moveRow: (fieldId: string, rowKey: string | number, toIndex: number, origin: WriteOrigin) =>
      engine.moveRow(fieldId, rowKey, toIndex, origin),
    batch: (operations: readonly EngineOperation[]) => engine.batch(operations),
    hydrate: (values: unknown, manifest?: Readonly<Record<string, readonly string[]>>) =>
      engine.hydrate(values, manifest),
    subscribe: (fieldId: string, rowKey: string | number | undefined, listener: () => void) =>
      engine.subscribe(fieldId, rowKey, listener),
    subscribeForm: (listener: () => void) => engine.subscribeForm(listener),
    subscriptionCount: (fieldId: string, rowKey?: string | number) =>
      engine.subscriptionCount(fieldId, rowKey),
    preview: (operations: readonly EngineOperation[]): PreviewCandidate | SessionRefusal => {
      const previewed = engine.preview(operations);
      return previewed.outcome === 'refused' ? previewed : narrow(previewed);
    },
    propose: (operations: readonly EngineOperation[]): PreviewProposal | SessionRefusal => {
      const proposed = engine.propose(operations);
      if (proposed.outcome === 'refused') return proposed;
      const candidate = narrow(proposed.candidate);
      // The narrow delta is a view of the proposal the runtime owns, built on first read and
      // memoised so a repeat read states the same object. Building it releases the runtime's
      // proposal, which holds both sealed reports: a host that never reads the delta keeps none
      // of that, and one that does keeps only the digest-free facts.
      let pending: typeof proposed | undefined = proposed;
      let delta: PreviewCandidateDelta | undefined;
      const deltaOf = (): PreviewCandidateDelta => {
        if (delta !== undefined) return delta;
        if (pending === undefined) {
          throw new Error('preview proposal delta source was released before delta was built');
        }
        const {
          baseReportHash: _base,
          candidateReportHash: _candidate,
          ...narrowed
        } = pending.delta;
        pending = undefined;
        delta = Object.freeze(narrowed);
        return delta;
      };
      const proposal: PreviewProposal = {
        outcome: 'proposed',
        candidate,
        addedBlockers: proposed.addedBlockers,
        get delta(): PreviewCandidateDelta {
          return deltaOf();
        },
      };
      return Object.freeze(proposal);
    },
    commit: (candidate: PreviewCandidate) => {
      const derived = owned.get(candidate);
      // A candidate this engine did not derive is stale by definition: the narrowed view carries
      // no session, so the runtime's identity check cannot see it either. Refusing it keeps the
      // apply door an outcome a host can branch on, exactly as the engine does for a foreign
      // candidate, rather than turning a stale proposal into a thrown error.
      if (derived === undefined) {
        return { outcome: 'refused', code: 'STALE_BASIS', basis: candidate.basis };
      }
      return engine.commit(derived);
    },
  } satisfies PreviewEngine & Record<Exclude<keyof Engine, keyof PreviewEngine>, never>;
}

/** Every rule's declared reads, or `undefined` when the draft's own inspection refuses. */
function ruleReadsOf(
  compiled: CompiledSchema,
): ReadonlyMap<string, readonly FieldRef[]> | undefined {
  const inspection = inspectDeps(compiled);
  if (!inspection.ok) return undefined;
  return new Map(inspection.report.rules.map((rule) => [rule.ruleId, rule.reads] as const));
}

/** Every rule that decides exactly one binding, by rule id. */
function ruleTargetMapOf(rules: readonly CompiledRule[]): ReadonlyMap<string, string> {
  const targets = new Map<string, string>();
  for (const rule of rules) {
    if (rule.scope === 'item' && rule.targetFieldId !== undefined) {
      targets.set(rule.ruleId, rule.targetFieldId);
      continue;
    }
    const [only, ...rest] = ruleTargets(rule);
    if (only === undefined || rest.length > 0) continue;
    targets.set(rule.ruleId, only);
  }
  return targets;
}

/** The opaque draft handle a `<PreviewFormProvider>` mounts over. */
export function previewSource(
  compiled: CompiledSchema,
  options: PreviewSourceOptions = {},
): PreviewFormSource {
  const reads = 'ruleReads' in options ? options.ruleReads : ruleReadsOf(compiled);
  return {
    previewOnly: true,
    sourceHash: options.sourceHash ?? `draft:${compiled.schemaId}`,
    datasetHash: options.datasetHash ?? `datasets:${compiled.schemaId}`,
    schemaId: compiled.schemaId,
    fields: compiled.fields,
    ...(compiled.locales === undefined ? {} : { locales: compiled.locales }),
    ...(compiled.defaultLocale === undefined ? {} : { defaultLocale: compiled.defaultLocale }),
    ...(compiled.primaryGateId === undefined ? {} : { primaryGateId: compiled.primaryGateId }),
    ...(compiled.context?.roots === undefined ? {} : { contextRoots: compiled.context.roots }),
    ...(reads === undefined ? {} : { ruleReads: reads }),
    ruleTargets: ruleTargetMapOf(compiled.rules ?? []),
    formatMessage: (
      key: string,
      locale?: string,
      params?: Readonly<Record<string, MessageParam>>,
    ) => formatCatalogueMessage(compiled, key, locale, params ?? {}),
    hasMessage: (key: string) =>
      compiled.messages !== undefined && Object.hasOwn(compiled.messages, key),
    resolveLocale: (requested) => resolveSchemaLocale(compiled, requested),
    evaluateLayout: (input: EvaluationInput, env?: EvaluationEnv) =>
      evaluatePresentation(compiled, input, env),
    createPreviewEngine: (config) =>
      previewEngineOf(
        createEngine(compiled, {
          input: config?.input ?? { values: {} },
          ...(config?.env === undefined ? {} : { env: config.env }),
          ...(config?.identity === undefined ? {} : { identity: config.identity }),
          ...(config?.ports === undefined ? {} : { ports: config.ports }),
        }),
      ),
  };
}
