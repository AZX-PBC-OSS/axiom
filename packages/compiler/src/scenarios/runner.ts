import {
  artifactBehaviour,
  AxiomError,
  compareCodePoints,
  DEFAULT_EVIDENCE_TIER,
  deriveFormState,
  evaluateForm,
  explain,
  isArtifactBehaviourOf,
  isTier,
  sealReport,
} from '@azx-pbc/axiom-runtime';
import type {
  ArtifactBehaviour,
  CompiledSchema,
  EvaluationEnv,
  ReportFacts,
  StaleLookupProvenance,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { ResolvedDatasetPin } from '@azx-pbc/axiom-runtime/lookup';
import type { LookupPort, LookupTableDocument } from '@azx-pbc/axiom-runtime';
import { classifyScenario } from './classifier.js';
import { readDataIdentity } from './data-identity.js';
import type { DeclaredEnvironment, Scenario, ScenarioSuiteDocument } from './document.js';
import { normalizeEnvironment, resolveRunEnvironment } from './environment.js';
import type { CommittedEnvironment, DeclaredEnvironmentInput } from './environment.js';
import { projectScenarioSubmission } from './evidence.js';
import { validateReferences } from './references.js';
import type { ScenarioDiagnostic, ScenarioResult, ScenarioSuiteReport } from './report.js';

/**
 * Running a scenario suite over a compiled artifact.
 *
 * A scenario's assertions read one `evaluateForm` answer: the report, the access answer and the
 * writer overlay; the derived form state and the submission projection read that same answer, so
 * no two answers can disagree. A failed scenario's `explain()` trace is a separate, explicit pass.
 * The report binds each assertion to the artifact's behaviour hash and the table versions the run
 * resolved, and it carries no second copy of the report it judged.
 *
 * Nothing here touches a clock, a locale database or a Node built-in, so a browser preview and a
 * CI build run the same suite to the same bytes.
 */

/** What a run needs that a suite cannot carry: the table documents its exposures name. */
export interface ScenarioSuiteOptions {
  /**
   * The table documents a run may install, usually every document the host holds for the
   * artifact. A document for a table the artifact does not pin cannot change the run's data
   * identity, so it is not installed; a catalogue for a pinned table that no installation can
   * represent refuses the run rather than throwing.
   */
  readonly datasets?: readonly LookupTableDocument[] | undefined;
  /**
   * The environment a scenario starts from where its own document states nothing.
   *
   * The suite's own `given`/defaults win member by member: a scenario that names its record date
   * judges under that date. The baseline exists so a publisher that declares the environment it
   * is publishing against executes the suite under it rather than under an accidental absence.
   */
  readonly environment?: DeclaredEnvironmentInput | undefined;
  /**
   * The artifact's behaviour identity, when the caller already derived it.
   *
   * A publisher that verifies several suites over one artifact derives it once and states it
   * here; a caller that runs a suite on its own lets this module derive it, which re-hashes every
   * rule and the artifact around them. It must be the exact immutable value derived for `compiled`;
   * an identity from another artifact, or an edited copy, throws before anything runs.
   */
  readonly behaviour?: ArtifactBehaviour | undefined;
}

/** The artifact's data identity for one run, or the reason it cannot be stated. */
type DatasetPins =
  | { readonly ok: true; readonly pins: readonly ResolvedDatasetPin[] }
  | { readonly ok: false; readonly diagnostic: ScenarioDiagnostic };

/** One scenario bound to the environment and lookup store its claims run under. */
interface PreparedScenario {
  readonly scenario: Scenario;
  readonly env: EvaluationEnv;
  /** The environment the evaluation actually used, after the scenario's own override. */
  readonly environment: CommittedEnvironment;
}

/**
 * Runs every scenario in a suite.
 *
 * A suite that names a rule, field, gate item or table the artifact does not declare — or whose
 * values the artifact's declarations refuse — is refused before anything runs: an `invalid`
 * report carries every reason and no results, because a run against a reference that does not
 * exist would compare a claim with nothing. A table set the artifact pins and no installation
 * can represent is refused the same way: a report that cannot name the data it judged has no
 * identity to bind its evidence to.
 */
export function runScenarioSuite(
  compiled: CompiledSchema,
  suite: ScenarioSuiteDocument,
  options: ScenarioSuiteOptions = {},
): ScenarioSuiteReport {
  const documents = options.datasets ?? [];
  if (options.behaviour !== undefined && !isArtifactBehaviourOf(compiled, options.behaviour)) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'the supplied behaviour identity was not derived for this artifact',
      compiled.schemaId,
    );
  }
  // One environment authority: the run's declaration and the suite's defaults must agree on every
  // member they both name, and an unknown tier is refused rather than rewritten. A scenario's
  // own `given` may still override a member, and each result commits the environment it used.
  const resolvedRun = resolveRunEnvironment(options.environment, [suite]);
  if (!resolvedRun.ok) {
    return {
      status: 'invalid',
      diagnostics: [
        {
          code: 'SCENARIOS_INVALID',
          // The resolver reports a suite at its publish path; this door runs one suite, so the
          // author-facing location is the document they hold.
          path: resolvedRun.path?.replace(/^\$\.suites\[0\]/u, '$') ?? '$',
          detail: resolvedRun.detail,
        },
      ],
    };
  }
  const environment: DeclaredEnvironment = resolvedRun.environment;
  const baseline: DeclaredEnvironment = environment;
  const storeFor = storeCache(documents);
  const prepared = suite.scenarios.map((scenario, index) =>
    prepare(scenario, index, storeFor, environment),
  );
  const diagnostics = [
    ...validateReferences(compiled, suite),
    ...prepared.flatMap((entry) => entry.diagnostics),
  ];
  if (diagnostics.length > 0) return { status: 'invalid', diagnostics };
  // A catalogue the artifact pins and no installation can represent leaves the run unable to
  // state what it judged, so it is refused before a record is evaluated: a throw here would
  // escape a call whose contract is a report, and results would be judged against data the
  // report cannot name.
  const pins = datasetPins(compiled, documents);
  if (!pins.ok) return { status: 'invalid', diagnostics: [pins.diagnostic] };
  const scenarios = prepared.map((entry) => runOne(compiled, entry));
  return {
    status: scenarios.every((scenario) => scenario.status === 'passed') ? 'passed' : 'failed',
    behaviorHash: (options.behaviour ?? artifactBehaviour(compiled)).behaviorHash,
    datasetHashes: pins.pins,
    environment: normalizeEnvironment(baseline),
    scenarios,
  };
}

/**
 * The artifact's data identity for one run, or the reason the supplied documents cannot state it.
 *
 * An uninstallable catalogue is refused rather than thrown: the run has no data identity to bind
 * its evidence to. A pinned table no document answers is not refused here — a suite may assert the
 * stale data its record was judged under (`references.ts`) — while a publisher states it as a gap,
 * because it cannot bind evidence to data it does not hold. The read itself is `data-identity.ts`,
 * so both callers state the same refusal in the same words.
 */
function datasetPins(
  compiled: CompiledSchema,
  documents: readonly LookupTableDocument[],
): DatasetPins {
  const read = readDataIdentity(compiled, documents);
  if (!read.ok) {
    return {
      ok: false,
      diagnostic: { code: 'SCENARIOS_INVALID', path: '$', detail: read.detail },
    };
  }
  return { ok: true, pins: read.identity.pins };
}

/**
 * The lookup store for each distinct table exposure, installed once.
 *
 * Installing a catalogue prepares every row of every table, so two scenarios over one table
 * share one store. The cache lives for the call: no store outlives the run it was built for. A
 * catalogue that cannot be installed is cached as its refusal, so the reason is stated once and
 * reported per scenario.
 */
function storeCache(
  documents: readonly LookupTableDocument[],
): (exposure: readonly string[]) => LookupPort | AxiomError | undefined {
  const stores = new Map<string, LookupPort | AxiomError>();
  return (exposure) => {
    const exposed = new Set(exposure);
    if (exposed.size === 0) return undefined;
    const key = [...exposed].sort(compareCodePoints).join('\u0000');
    const cached = stores.get(key);
    if (cached !== undefined) return cached;
    const tables = documents.filter((document) => exposed.has(document.tableId));
    let store: LookupPort | AxiomError;
    try {
      store = new MemoryLookupStore(tables);
    } catch (cause) {
      if (!(cause instanceof AxiomError)) throw cause;
      store = cause;
    }
    stores.set(key, store);
    return store;
  };
}

/** One scenario bound to its lookup store, or the reasons it could not be. */
function prepare(
  scenario: Scenario,
  index: number,
  storeFor: (exposure: readonly string[]) => LookupPort | AxiomError | undefined,
  environment: DeclaredEnvironment,
): PreparedScenario & { readonly diagnostics: readonly ScenarioDiagnostic[] } {
  // The scenario's own declarations win member by member: a suite that names its record date
  // judges under that date, and a baseline only fills a member the document leaves absent.
  // This is the evidence door, so an omitted tier is the evidence default rather than the
  // local evaluation default.
  const inherited: EvaluationEnv = { ...environment, ...scenario.env };
  const tier = inherited.tier ?? DEFAULT_EVIDENCE_TIER;
  if (!isTier(tier)) {
    // `resolveRunEnvironment` validates the run's and the suite's declarations, but a scenario's
    // own `given` is a member the resolver never sees. A JavaScript caller can hand this door a
    // tier outside the pair, and the contract here is a report rather than a throw: the run is
    // refused with the reason, and the committed environment is the baseline it would have used.
    return {
      scenario,
      env: { ...inherited, tier: DEFAULT_EVIDENCE_TIER },
      environment: normalizeEnvironment(environment),
      diagnostics: [
        {
          code: 'SCENARIOS_INVALID',
          path: `$.scenarios[${String(index)}].given.tier`,
          detail: `\`${String(tier)}\` is not a tier: a run judges at \`server\` or \`client\``,
        },
      ],
    };
  }
  const resolved: EvaluationEnv = { ...inherited, tier };
  const environmentOf = normalizeEnvironment(resolved);
  const store = storeFor(scenario.datasets);
  if (store === undefined) {
    return { scenario, env: resolved, environment: environmentOf, diagnostics: [] };
  }
  if (store instanceof AxiomError) {
    return {
      scenario,
      env: resolved,
      environment: environmentOf,
      diagnostics: [
        {
          code: 'SCENARIOS_INVALID',
          path: `$.scenarios[${String(index)}].given.datasets`,
          detail: `the tables this scenario exposes cannot be installed: ${store.message}`,
        },
      ],
    };
  }
  return {
    scenario,
    env: { ...resolved, lookup: store },
    environment: environmentOf,
    diagnostics: [],
  };
}

/** One scenario judged against one evaluation, with a separate explanation pass on failure. */
function runOne(compiled: CompiledSchema, prepared: PreparedScenario): ScenarioResult {
  const { scenario, env } = prepared;
  const snapshot = evaluateForm(compiled, scenario.input, env);
  const state = deriveFormState(compiled, snapshot);
  const evidence = { compiled, input: scenario.input, snapshot, state };
  // The projection runs once per scenario because the submission is part of what the record
  // decided. A refusal it reports is only examined by `exportSubmission`/`exportRefused`
  // assertions: a suite that says nothing about the submission claims nothing about it.
  const projection = projectScenarioSubmission(evidence);
  const classification = classifyScenario(evidence, scenario.assertions, projection);
  const status = classification.assertions.every((assertion) => assertion.passed)
    ? 'passed'
    : 'failed';
  const stale = staleLookupsOf(snapshot.report.lookups);
  return {
    scenarioId: scenario.scenarioId,
    status,
    environment: prepared.environment,
    reportHash: sealReport(snapshot.report).reportHash,
    assertions: classification.assertions,
    unasserted: classification.unasserted,
    ...(stale.length === 0 ? {} : { stale }),
    ...(status === 'failed' ? { explanation: explain(compiled, scenario.input, env) } : {}),
  };
}

/** The report's lookups that state a table which could not answer, in canonical order. */
function staleLookupsOf(lookups: ReportFacts['lookups']): readonly StaleLookupProvenance[] {
  return lookups.filter(isStaleLookup);
}

/** Whether a report's lookup entry states a table that could not answer. */
function isStaleLookup(entry: ReportFacts['lookups'][number]): entry is StaleLookupProvenance {
  return 'reason' in entry;
}
