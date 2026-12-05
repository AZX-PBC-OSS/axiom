import {
  createEngine,
  evaluatePresentation,
  inspectDeps,
  resolveSchemaLocale,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  Engine,
  EngineCandidate,
  EngineFieldExplanation,
  EngineOperation,
  EvaluationEnv,
  EvaluationInput,
  FieldRef,
  FormState,
  ReportFacts,
  SessionRefusal,
} from '@azx-pbc/axiom-runtime';
import { formatCatalogueMessage } from '@azx-pbc/axiom-runtime/messages';
import type { MessageParam } from '@azx-pbc/axiom-runtime/messages';
import type {
  PreviewCandidate,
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
 * assembled journey under `test/journey/` mounts the real `compilePreview` output instead, which
 * is what proves the builder's handle satisfies this contract. The memoised `getFormState`
 * identity and the `STALE_BASIS` refusal are contract, so the stand-in states them too.
 */

/** What one draft source states besides the record it was compiled from. */
export interface PreviewSourceOptions {
  readonly sourceHash?: string;
  /** Override the rule reads the source publishes; `undefined` states none. */
  readonly ruleReads?: ReadonlyMap<string, readonly FieldRef[]> | undefined;
}

/** A report body without either digest a build is read from. */
function reportFactsOf(report: ReportFacts & { readonly reportHash?: string }): PreviewReportFacts {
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
    const narrowed: PreviewCandidate = {
      outcome: candidate.outcome,
      basis: candidate.basis,
      operations: candidate.operations,
      report: reportFactsOf(candidate.report),
      form: formStateOf(candidate.form),
    };
    owned.set(narrowed, candidate);
    return narrowed;
  };
  return {
    ...engine,
    report: () => reportFactsOf(engine.report()),
    getFormState: currentForm,
    preview: (operations: readonly EngineOperation[]): PreviewCandidate | SessionRefusal => {
      const previewed = engine.preview(operations);
      return previewed.outcome === 'refused' ? previewed : narrow(previewed);
    },
    propose: (operations: readonly EngineOperation[]): PreviewProposal | SessionRefusal => {
      const proposed = engine.propose(operations);
      if (proposed.outcome === 'refused') return proposed;
      const candidate = narrow(proposed.candidate);
      const proposal: PreviewProposal = {
        outcome: 'proposed',
        candidate,
        addedBlockers: proposed.addedBlockers,
        get delta() {
          const {
            baseReportHash: _base,
            candidateReportHash: _candidate,
            ...delta
          } = proposed.delta;
          return delta;
        },
      };
      return proposal;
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
    explainField: (fieldId: string, rowKey?: string | number) =>
      explanationOf(engine.explainField(fieldId, rowKey)),
  };
}

/** Every rule's declared reads, or `undefined` when the draft's own inspection refuses. */
function ruleReadsOf(
  compiled: CompiledSchema,
): ReadonlyMap<string, readonly FieldRef[]> | undefined {
  const inspection = inspectDeps(compiled);
  if (!inspection.ok) return undefined;
  return new Map(inspection.report.rules.map((rule) => [rule.ruleId, rule.reads] as const));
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
    schemaId: compiled.schemaId,
    fields: compiled.fields,
    ...(compiled.locales === undefined ? {} : { locales: compiled.locales }),
    ...(compiled.defaultLocale === undefined ? {} : { defaultLocale: compiled.defaultLocale }),
    ...(compiled.primaryGateId === undefined ? {} : { primaryGateId: compiled.primaryGateId }),
    ...(compiled.context?.roots === undefined ? {} : { contextRoots: compiled.context.roots }),
    ...(reads === undefined ? {} : { ruleReads: reads }),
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
