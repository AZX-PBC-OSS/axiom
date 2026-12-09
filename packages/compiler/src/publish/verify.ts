import {
  artifactBehaviour,
  assertNever,
  canonicalHash,
  DEFAULT_EVIDENCE_TIER,
  isTier,
} from '@azx-pbc/axiom-runtime';
import type {
  ArtifactBehaviour,
  CompiledSchema,
  EvaluationEnv,
  LookupTableDocument,
  RuleKind,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { BoundDatasetPin, ResolvedDatasetPin } from '@azx-pbc/axiom-runtime/lookup';
import { isDeferredStub } from '../compile/rules.js';
import { missedPinDetail, readDataIdentity } from '../scenarios/data-identity.js';
import { runScenarioSuite } from '../scenarios/runner.js';
import type { ScenarioSuiteDocument } from '../scenarios/document.js';
import { describeTarget } from '../scenarios/report.js';
import type { AssertionTarget, ScenarioSuiteReport } from '../scenarios/report.js';
import type { BranchRefusal } from '../scenarios/branch.js';
import { writerRulesOf } from '../scenarios/evidence.js';
import { environmentHashOf, normalizeEnvironment } from '../scenarios/environment.js';
import type { DeclaredEnvironmentInput } from '../scenarios/environment.js';
import { resolveRunEnvironment } from './environment.js';
import type { PublishEnvironment } from './environment.js';
import { evidencePathOf, readinessGaps } from './readiness.js';
import type { DeclaredRuleOrigin, PublishEvidence, PublishGap, RuleCoverage } from './readiness.js';
import { runEmbeddedVectors } from './vectors.js';
import type { EmbeddedVector } from './vectors.js';

/**
 * Executing the evidence a publisher is asked for, and deriving one verdict from it.
 *
 * Publishing credit is only ever granted to something this call ran: the artifact's embedded
 * vectors, replayed here, and each supplied scenario suite passed through the one runner. No
 * caller-supplied coverage summary, stored pass or foreign report is a parameter, so there is no
 * path by which a claim nobody executed becomes evidence.
 *
 * The run binds itself to the artifact's identity — `artifactBehaviour(compiled)` — and to the
 * table versions the supplied documents resolve. A pinned table with no resolvable version leaves
 * the run unable to state what it judged, and a scenario or vector that did not hold is reported
 * as the gap it is, so the verdict is fail-closed on every path.
 */

/** What a verification needs that the artifact cannot carry: the suites to run and the tables they read. */
export interface PublishVerificationOptions {
  /** Scenario suites to execute beside the artifact's own vectors, in the order given. */
  readonly suites?: readonly ScenarioSuiteDocument[] | undefined;
  /**
   * The table documents a run may install. A table this artifact pins and no document answers
   * with the pinned version is a miss, and a miss is a gap: a publisher cannot bind evidence to
   * data it does not hold.
   */
  readonly datasets?: readonly LookupTableDocument[] | undefined;
  /**
   * The baseline environment the run judges under: the tier, record date and capability flags its
   * vectors start from and its suites inherit where their own defaults state nothing. A vector
   * case or a scenario's own `given` may override a member; that case's result commits the
   * environment it actually used, so the baseline never labels a decision taken under another.
   *
   * The report commits this baseline, so two runs that differ only in a member nobody read —
   * a record date no table resolves against, a capability no rule asks about — are two decisions
   * taken in two environments and say so. A suite may declare the same members; the run refuses
   * declarations that contradict each other rather than preferring one.
   */
  readonly environment?: DeclaredEnvironmentInput | undefined;
  /**
   * The declaration each compiler-synthesised rule came from, as `compile()` reports it.
   *
   * A rule a field declaration compiles to belongs to the artifact, but its id belongs to the
   * compiler. Supplying the origins lets a gap name the field and member the author can repair
   * instead of an id their document does not contain. Omitted — a replay over bare artifact
   * bytes — the gap names the rule id, which is all that artifact states.
   */
  readonly declarations?: readonly DeclaredRuleOrigin[] | undefined;
}

/**
 * Something the run observed that grants no publish credit, and why.
 *
 * Kept apart from the coverage it does not contribute to, because it is a hint about evidence the
 * suite could have stated — an assertion that passed while proving nothing about its rule, or a
 * firing no assertion covered — never credit.
 */
export interface ObservedOnly {
  readonly target: AssertionTarget;
  readonly refusal: BranchRefusal;
}

/**
 * The verdict and the evidence it rests on: what `--out` stores beside the artifact.
 *
 * This is the shape `spec/semantics/rules-v1.md` `RULES-3.1.2` names as publishing evidence. Its
 * `gaps` are bounded by the artifact's rule list and the suites the run named — a rule's failing
 * vectors and a suite each state one gap however many of their claims failed — rather than by how
 * much failed. The run transcript — every vector, every assertion, every failed scenario's
 * `explain()` trace — is what a terminal reads under `--max-diagnostics`; storing it would make a
 * publish report as large as the failure it records.
 *
 * A stored report is an unauthenticated proposal, never an authorisation and never an input: no
 * exported entry accepts one, so a gate re-derives the verdict by running `verifyPublishReadiness`
 * over the artifact it serves rather than trusting bytes beside it. Editing `ready` in the file
 * therefore changes nothing but the file.
 */
interface PublishReportEvidence {
  readonly behaviorHash: string;
  /**
   * The baseline environment the run and its vectors started from, normalized: the tier always,
   * and the record date and capability flags exactly when a declaration named them
   * (`publish/environment.ts`).
   *
   * A decision is a function of its environment, so an archived report that omitted it could not
   * say which record date or tier it was taken at. A vector or scenario may override a member;
   * `evidenceHash` commits each case's effective environment as well, so this member is never a
   * claim about a case that judged under another. `capabilities` is committed as a set.
   */
  readonly environment: PublishEnvironment;
  /**
   * The digest of `environment`, so a stored report can hand its environment to a replay and a
   * gate can tell an environment edited beside the digest from the one that was judged.
   * `environmentHashOf(environment)` is the one derivation.
   */
  readonly environmentHash: string;
  /**
   * The digest of the evidence the run executed: the artifact's behaviour hash, the baseline
   * environment it judged under, the table pins it resolved, every vector's verdict in its own
   * effective environment, and every suite's assertions, stale cases and unasserted observations.
   *
   * Two runs that judged two different suites, the same suite against another table version, or
   * the same evidence in another environment are different pieces of evidence and say so; a stored
   * report names the evidence it rests on rather than only the artifact it was judged against.
   * `behaviorHash` excludes `testCases` by contract (`RULES-5.1.2`), so it alone would let three
   * different suites produce one report.
   *
   * The verdict the digest accompanies — `ready`, `gaps`, `coverage` and `observedOnly` — is not
   * folded into it. Those members are a pure function of the folded evidence and the artifact's
   * rules (which `behaviorHash` commits), so equal digests derived from equal evidence yield equal
   * verdicts; folding them would restate the same facts in a second form. What the digest does not
   * do is authenticate them: a stored report is a proposal, and a member edited beside the digest
   * is a claim no gate reads, because a gate re-derives the verdict rather than trusting the file
   * (`PublishReport`). A consumer that must know a report's members came from one run compares the
   * digest a fresh verification derives, not the members alone.
   */
  readonly evidenceHash: string;
  readonly coverage: readonly RuleCoverage[];
  readonly observedOnly: readonly ObservedOnly[];
}

export type PublishReport = PublishReportEvidence &
  (
    | {
        readonly ready: true;
        /** Every pinned table resolved to its compiled version and SHA-256 digest. */
        readonly datasetHashes: readonly BoundDatasetPin[];
      }
    | {
        readonly ready: false;
        readonly gaps: readonly PublishGap[];
        /** Every pinned table stated by the artifact, including misses that blocked readiness. */
        readonly datasetHashes: readonly ResolvedDatasetPin[];
      }
  );

/**
 * The verdict, the executed evidence behind it, and the run detail an operator reads.
 *
 * It is a `PublishReport` and nothing else about the verdict: `publishReport` narrows it to the
 * stored shape, so a report cannot state one verdict and carry another. The extra members are
 * what a terminal prints.
 */
export type PublishVerification = PublishReport & {
  readonly vectors: readonly EmbeddedVector[];
  readonly suites: readonly ScenarioSuiteReport[];
};

/** The stored form of a verification: the report, without the run detail a terminal reads. */
export function publishReport(verification: PublishVerification): PublishReport {
  const evidence: PublishReportEvidence = {
    behaviorHash: verification.behaviorHash,
    environment: verification.environment,
    environmentHash: verification.environmentHash,
    evidenceHash: verification.evidenceHash,
    coverage: verification.coverage,
    observedOnly: verification.observedOnly,
  };
  return verification.ready
    ? { ready: true, datasetHashes: verification.datasetHashes, ...evidence }
    : {
        ready: false,
        gaps: verification.gaps,
        datasetHashes: verification.datasetHashes,
        ...evidence,
      };
}

/** A coverage tally while the run is still accumulating it. */
interface CoverageTally {
  readonly kind: RuleKind;
  attempts: number;
  firing: boolean;
  nonFiring: boolean;
}

/** The artifact's pinned table digests, or the reason the supplied documents cannot state them. */
type DatasetPins =
  | { readonly ok: true; readonly pins: readonly BoundDatasetPin[] }
  | {
      readonly ok: false;
      /** Every pin the artifact states, misses included, so a report still names what it judged. */
      readonly pins: readonly ResolvedDatasetPin[];
      readonly gap: PublishGap;
    };

/**
 * The artifact's data identity for this run, or the one gap that stops it being stated.
 *
 * An uninstallable catalogue and a table no document answers with the pinned version are the same
 * kind of fact: the artifact depends on that version whether or not a rule happened to read it, so
 * the run has no identity to bind its evidence to. The read itself is `data-identity.ts`, which a
 * suite run uses too, so the sentence and the miss list are stated once.
 */
function datasetPins(
  compiled: CompiledSchema,
  documents: readonly LookupTableDocument[],
): DatasetPins {
  const read = readDataIdentity(compiled, documents);
  if (!read.ok) {
    return {
      ok: false,
      pins: [],
      gap: { kind: 'stale_dataset', path: '$.datasets', detail: read.detail },
    };
  }
  const { pins, bound, misses } = read.identity;
  if (misses.length === 0) return { ok: true, pins: bound };
  return {
    ok: false,
    pins,
    gap: { kind: 'stale_dataset', path: '$.datasets', detail: missedPinDetail(misses) },
  };
}

/**
 * The rule a target names directly, for crediting a claim that failed or proved nothing.
 *
 * A target that names its rule can be counted as an attempt even when it earns no credit, so the
 * verdict says "no case where it fires" rather than "no case at all". A field- or export-shaped
 * target names no rule, and the credit it would earn already names the rule it is evidence about.
 * A `computed` target names a field, whose one field-scope writer is the rule that produced it,
 * so the attempt is counted against the writer exactly as the vector path counts it.
 */
function ruleIdOf(target: AssertionTarget, compiled: CompiledSchema): string | undefined {
  switch (target.kind) {
    case 'rule':
    case 'gateItem':
    case 'gateStatus':
    case 'gateOutcome':
    case 'gateUndeterminedItem':
    case 'screenOutcome':
    case 'screenReason':
      return target.ruleId;
    case 'computed': {
      const writers = writerRulesOf(compiled, target.fieldId);
      return writers.length === 1 ? writers[0]?.ruleId : undefined;
    }
    case 'ready':
    case 'fieldVisible':
    case 'fieldHidden':
    case 'fieldRequired':
    case 'fieldMissingRequired':
    case 'fieldDisabled':
    case 'rowFact':
    case 'exportIncludes':
    case 'exportExcludes':
    case 'exportValue':
    case 'exportRefused':
      return undefined;
    default:
      return assertNever(target);
  }
}

/** The vector env: every pinned table the supplied documents can install. */
function vectorEnv(
  compiled: CompiledSchema,
  documents: readonly LookupTableDocument[],
  environment: PublishEnvironment,
): EvaluationEnv {
  const pinned = new Set((compiled.datasets ?? []).map((ref) => ref.tableId));
  const tables = documents.filter((document) => pinned.has(document.tableId));
  return {
    tier: environment.tier,
    ...(environment.recordDate === undefined ? {} : { recordDate: environment.recordDate }),
    ...(environment.capabilities === undefined ? {} : { capabilities: environment.capabilities }),
    ...(tables.length === 0 ? {} : { lookup: new MemoryLookupStore(tables) }),
  };
}

/**
 * The rules a device artifact carries in place of server logic, which prove nothing here.
 *
 * A client artifact states its target and is refused before this is read; this catches the same
 * artifact with its target stripped, and an artifact assembled by hand from one. The shape is the
 * compiler's own `isDeferredStub`, so the producer and this reading cannot disagree about what a
 * stub is.
 *
 * `target` is packaging, and packaging is whatever the holder of the bytes says it is: a caller
 * that relabels a device artifact `server` must not turn its deferred stubs into decided checks,
 * so the shape is read whatever the label says. A genuine server artifact is unaffected — the
 * compiler never emits a stub for one, and an authored server rule whose expression is the
 * deferred marker with no embedded case is the one shape the two cannot be told apart by, which
 * is already how a server artifact's rule of that shape reads.
 */
function stubRuleIds(compiled: CompiledSchema): ReadonlySet<string> {
  const stubs = new Set<string>();
  for (const rule of compiled.rules ?? []) {
    if (isDeferredStub(rule)) stubs.add(rule.ruleId);
  }
  return stubs;
}

/**
 * Verifies that an artifact's executed evidence satisfies the publishing rule.
 *
 * `ready` is `true` only when every rule has a passing case on each branch its expression can
 * reach among the vectors and suites this call ran, every one of those claims held, and every table
 * the artifact pins resolves to the version it was compiled against. Everything else is a gap
 * naming the rule, the location and the reason.
 */
export function verifyPublishReadiness(
  compiled: CompiledSchema,
  options: PublishVerificationOptions = {},
): PublishVerification {
  // One derivation per verification: the run, each suite report and the verdict all state this
  // identity, and re-deriving it per suite would re-hash every rule of the artifact.
  const behaviour = artifactBehaviour(compiled);
  const behaviorHash = behaviour.behaviorHash;
  const documents = options.datasets ?? [];
  const suiteDocuments = options.suites ?? [];
  const declarations = options.declarations ?? [];
  const tallies = new Map<string, CoverageTally>(
    (compiled.rules ?? []).map((rule) => [
      rule.ruleId,
      { kind: rule.kind, attempts: 0, firing: false, nonFiring: false },
    ]),
  );
  const environment = resolveRunEnvironment(
    options.environment,
    suiteDocuments.map((suite) => ({
      // The parser runs a scenario at the evidence default tier when its document names none, so a
      // suite always judges at a tier; declaring the effective one keeps a caller's `client`
      // environment from silently disagreeing with it.
      defaults: {
        tier: suite.defaults.tier ?? DEFAULT_EVIDENCE_TIER,
        ...(suite.defaults.recordDate === undefined
          ? {}
          : { recordDate: suite.defaults.recordDate }),
        ...(suite.defaults.capabilities === undefined
          ? {}
          : { capabilities: suite.defaults.capabilities }),
      },
    })),
  );
  if (!environment.ok) {
    // One run states one environment, so declarations that contradict each other are refused
    // rather than resolved by precedence: nothing executes, and the report states the baseline
    // the caller asked for while the gap names the contradiction.
    return refusedRun(
      behaviorHash,
      refusalBaseline(options.environment),
      [
        {
          kind: 'conflicting_environment',
          path: environment.path ?? '$.environment',
          detail: environment.detail,
        },
      ],
      tallies,
      [],
    );
  }
  const committed = environment.environment;
  if (compiled.target === 'client') {
    // A device artifact is not the artifact a publisher's evidence ran against: every
    // server-tier rule is a deferred stub and the embedded cases were stripped, so executing
    // anything here would report a stub's branch as the authored check's. The refusal comes
    // before any run, and names the artifact that can be verified.
    return refusedRun(
      behaviorHash,
      committed,
      [
        {
          kind: 'client_artifact',
          path: '$',
          detail:
            'this artifact was compiled for a device: its server-tier rules are deferred stubs and its embedded cases do not travel, so no evidence can be executed against it; verify the server artifact the same document compiles to',
        },
      ],
      tallies,
      [],
    );
  }
  // A server-tier rule whose expression is the compiler's deferred marker with no embedded case
  // is a stub whatever the artifact's `target` says, so it is observed and never credited.
  const stubs = stubRuleIds(compiled);
  const pins = datasetPins(compiled, documents);
  const failures: PublishGap[] = [];
  const observed: ObservedOnly[] = [];
  if (!pins.ok) {
    // Without a data identity nothing installed can be bound, so no claim is executed at all and
    // the one reason is the whole verdict. Folding evidence that states nothing would add a
    // per-rule "no embedded vector and no scenario assertion" gap for rules whose vectors this run
    // never read, which is not a fact it established; `coverage` still names every rule as
    // unexamined, and the verdict stays fail-closed.
    return refusedRun(behaviorHash, committed, [pins.gap], tallies, pins.pins);
  }

  const vectors = runEmbeddedVectors(compiled, vectorEnv(compiled, documents, committed));
  // A rule's failed vectors are one reason, not one reason per case: a 500-case matrix must not
  // make the stored report as large as the failure it records. The first case names the repair.
  const failedVectors = new Map<
    string,
    {
      readonly kind: 'failed_vector' | 'unreadable_expectation' | 'stale_dataset';
      readonly ruleId: string;
      readonly path: string;
      readonly first: string;
      count: number;
    }
  >();
  for (const vector of vectors) {
    const tally = tallies.get(vector.ruleId);
    if (tally !== undefined) tally.attempts += 1;
    if (stubs.has(vector.ruleId)) {
      // The rule is the literal stub a device artifact carries, so the case observed the stub
      // rather than the authored check and proves no branch of it.
      observed.push({
        target: { kind: 'rule', ruleId: vector.ruleId },
        refusal: 'undecided',
      });
      continue;
    }
    if (vector.verdict.ok) {
      if (tally === undefined) continue;
      const credit = vector.verdict.credit;
      if (!credit.coverageEligible) {
        // Observed, never evidence: the rule deferred, or decided neither branch. The hint names
        // the same refusal a suite assertion earns for the same fact.
        observed.push({
          target: { kind: 'rule', ruleId: vector.ruleId },
          refusal: credit.refusal,
        });
        continue;
      }
      if (credit.fired) tally.firing = true;
      else tally.nonFiring = true;
      continue;
    }
    // A case that ran and did not hold, or that was judged against a stale table, names its
    // case; an unreadable expectation states the one sentence both entries give it, so a compile
    // and a verification name that defect alike.
    const named =
      vector.verdict.kind === 'failed_vector' || vector.verdict.kind === 'stale_dataset';
    const text =
      named && vector.caseId !== undefined
        ? `case \`${vector.caseId}\`: ${vector.verdict.detail}`
        : vector.verdict.detail;
    const key = `${vector.verdict.kind}\u0000${vector.ruleId}`;
    const group = failedVectors.get(key);
    if (group === undefined) {
      failedVectors.set(key, {
        kind: vector.verdict.kind,
        ruleId: vector.ruleId,
        // A generated rule's case sits on the declaration that produced it, so a failed vector
        // names that member rather than the artifact slot the author never wrote.
        path: evidencePathOf(declarations, vector.ruleId, vector.path),
        first: text,
        count: 1,
      });
      continue;
    }
    group.count += 1;
  }
  for (const group of failedVectors.values()) {
    failures.push({
      kind: group.kind,
      ruleId: group.ruleId,
      path: group.path,
      detail:
        group.count === 1
          ? group.first
          : group.kind === 'stale_dataset'
            ? `${String(group.count)} cases were judged against a table that could not answer; the first is ${group.first}`
            : `${String(group.count)} cases did not hold; the first is ${group.first}`,
    });
  }

  const suites = suiteDocuments.map((suite) =>
    runScenarioSuite(compiled, suite, { datasets: documents, environment: committed, behaviour }),
  );
  const suiteFailures = suites.flatMap((report, suiteIndex) =>
    judgeSuite(report, suiteIndex, tallies, observed, compiled, stubs),
  );
  failures.push(...suiteFailures);

  return finish(
    compiled,
    {
      behaviour,
      environment: committed,
      datasetHashes: pins.pins,
      coverage: coverageOf(tallies),
      observedOnly: dedupeObserved(observed),
      vectors,
      suites,
      failures,
    },
    declarations,
  );
}

/**
 * The hint list without repeats: one entry per target and reason, however many scenarios showed
 * it. A hint says "assert this", so a run that observed it twice still has one thing to write.
 */
function dedupeObserved(observed: readonly ObservedOnly[]): readonly ObservedOnly[] {
  const seen = new Set<string>();
  return observed.filter((entry) => {
    const key = JSON.stringify([entry.refusal, entry.target]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** One claim a suite made that did not hold, kept so the suite states one gap and names the first. */
interface FailedClaim {
  readonly scenarioIndex: number;
  readonly ruleId: string | undefined;
  /** The claim as the run states it: its scenario, its target and what was observed instead. */
  readonly text: string;
}

/**
 * Judges one suite against the artifact: its stale cases, its failed claims, and the credit that
 * counts.
 *
 * A suite states one gap however many of its claims failed, naming the count and the first. A gap
 * per claim would make a stored report as large as the failure it records — the thing the report's
 * shape exists to avoid — and would print the same matrix the command already prints under
 * `--max-diagnostics`. Every claim stays in the run's transcript and in those capped lines. The
 * same bound holds for stale cases: one scenario's stale table is usually every scenario's, so
 * the suite names the first case and the count.
 */
function judgeSuite(
  report: ScenarioSuiteReport,
  suiteIndex: number,
  tallies: Map<string, CoverageTally>,
  observed: ObservedOnly[],
  compiled: CompiledSchema,
  stubs: ReadonlySet<string>,
): readonly PublishGap[] {
  const suitePath = `$.suites[${String(suiteIndex)}]`;
  if (report.status === 'invalid') {
    // A refused suite ran nothing, so it contributes no coverage and its reasons are one gap; the
    // report's own diagnostics carry every reason, and the command prints them under the cap.
    const [first] = report.diagnostics;
    if (first === undefined) {
      throw new Error('the scenario runner reported an invalid suite with no diagnostic');
    }
    return [
      {
        kind: 'invalid_suite',
        path: suitePath,
        detail:
          report.diagnostics.length === 1
            ? `the suite was refused: ${first.path}: ${first.detail}`
            : `the suite was refused for ${String(report.diagnostics.length)} reasons; the first is ${first.path}: ${first.detail}`,
      },
    ];
  }
  const gaps: PublishGap[] = [];
  const stale = report.scenarios.flatMap((scenario, scenarioIndex) =>
    scenario.stale === undefined ? [] : [{ scenario, scenarioIndex, first: scenario.stale[0] }],
  );
  const [firstStale] = stale;
  if (firstStale !== undefined) {
    const table = firstStale.first;
    const text =
      table === undefined
        ? ''
        : `table \`${table.tableId}\` could not answer at the pinned version (${table.reason})`;
    gaps.push({
      kind: 'stale_dataset',
      path: `${suitePath}.scenarios[${String(firstStale.scenarioIndex)}]`,
      detail:
        stale.length === 1
          ? `scenario \`${firstStale.scenario.scenarioId}\`: ${text}`
          : `${String(stale.length)} scenarios were judged against a table that could not answer; the first is scenario \`${firstStale.scenario.scenarioId}\`: ${text}`,
    });
  }
  const failed: FailedClaim[] = [];
  for (const [scenarioIndex, scenario] of report.scenarios.entries()) {
    for (const assertion of scenario.assertions) {
      const named = ruleIdOf(assertion.target, compiled);
      if (!assertion.passed) {
        const tally = named === undefined ? undefined : tallies.get(named);
        if (tally !== undefined) tally.attempts += 1;
        failed.push({
          scenarioIndex,
          ruleId: named,
          text: `scenario \`${scenario.scenarioId}\`: ${describeTarget(assertion.target)}: ${assertion.detail}`,
        });
        continue;
      }
      if (!assertion.credit.coverageEligible) {
        if (named !== undefined) {
          const tally = tallies.get(named);
          if (tally !== undefined) tally.attempts += 1;
        }
        observed.push({ target: assertion.target, refusal: assertion.credit.refusal });
        continue;
      }
      // A coverage-eligible subject names the rule its evidence is about, but only a rule's own
      // observation proves one of its branches: a gate item's `PASS` does not imply its gate
      // passed, so counting it as the gate's non-firing branch would let a suite satisfy a gate no
      // case ever observed opening. The attempt still counts, so a gate covered only through its
      // items is told the branch is missing rather than that nothing mentioned the rule.
      const tally = tallies.get(assertion.credit.subject.ruleId);
      if (tally === undefined) continue;
      tally.attempts += 1;
      if (assertion.credit.subject.kind === 'gateItem') continue;
      if (stubs.has(assertion.credit.subject.ruleId)) {
        // The rule is the literal stub a device artifact carries: the case observed the stub, not
        // the authored check, so it proves no branch of it.
        observed.push({ target: assertion.target, refusal: 'undecided' });
        continue;
      }
      if (assertion.credit.fired) tally.firing = true;
      else tally.nonFiring = true;
    }
    for (const observation of scenario.unasserted) {
      observed.push({ target: observation.target, refusal: observation.credit.refusal });
    }
  }
  const [first] = failed;
  if (first !== undefined) {
    gaps.push({
      kind: 'failed_scenario',
      ...(first.ruleId === undefined ? {} : { ruleId: first.ruleId }),
      path: `${suitePath}.scenarios[${String(first.scenarioIndex)}]`,
      detail:
        failed.length === 1
          ? first.text
          : `${String(failed.length)} assertions did not hold; the first is ${first.text}`,
    });
  }
  return gaps;
}

/** The tallies as the ordered coverage the report states, in artifact rule order. */
function coverageOf(tallies: ReadonlyMap<string, CoverageTally>): readonly RuleCoverage[] {
  return [...tallies].map(([ruleId, tally]) => ({
    ruleId,
    kind: tally.kind,
    attempts: tally.attempts,
    firing: tally.firing,
    nonFiring: tally.nonFiring,
  }));
}

/**
 * The baseline a refused run states: the caller's declaration, minus a tier no run may judge at.
 *
 * The declaration is the one member a refusal still reports, and it must be a value the
 * `PublishEnvironment` contract admits: an invalid tier is named by the gap instead, and the
 * report falls back to `DEFAULT_EVIDENCE_TIER` for the member no run could have used.
 */
function refusalBaseline(declared: DeclaredEnvironmentInput | undefined): PublishEnvironment {
  if (declared === undefined) return normalizeEnvironment({});
  return normalizeEnvironment({
    ...(declared.tier === undefined || !isTier(declared.tier) ? {} : { tier: declared.tier }),
    ...(declared.recordDate === undefined ? {} : { recordDate: declared.recordDate }),
    ...(declared.capabilities === undefined ? {} : { capabilities: declared.capabilities }),
  });
}

/**
 * A run that was refused before executing anything, with the environment it states.
 *
 * A stored report always names the environment it was asked to judge under, so the refusal paths
 * state the same members a completed run does; nothing is credited, and the gap says why.
 */
function refusedRun(
  behaviorHash: string,
  environment: PublishEnvironment,
  gaps: readonly PublishGap[],
  tallies: ReadonlyMap<string, CoverageTally>,
  datasetHashes: readonly ResolvedDatasetPin[],
): PublishVerification {
  const environmentHash = environmentHashOf(environment);
  return {
    ready: false,
    gaps,
    behaviorHash,
    environment,
    environmentHash,
    evidenceHash: evidenceHashOf({
      behaviorHash,
      environmentHash,
      datasetHashes,
      vectors: [],
      suites: [],
    }),
    datasetHashes,
    coverage: coverageOf(tallies),
    observedOnly: [],
    vectors: [],
    suites: [],
  };
}

/** Derives the verdict from the run and attaches the executed evidence to it. */
function finish(
  compiled: CompiledSchema,
  run: {
    readonly behaviour: ArtifactBehaviour;
    readonly environment: PublishEnvironment;
    readonly datasetHashes: readonly BoundDatasetPin[];
    readonly coverage: readonly RuleCoverage[];
    readonly observedOnly: readonly ObservedOnly[];
    readonly vectors: readonly EmbeddedVector[];
    readonly suites: readonly ScenarioSuiteReport[];
    readonly failures: readonly PublishGap[];
  },
  declarations: readonly DeclaredRuleOrigin[],
): PublishVerification {
  const behaviorHash = run.behaviour.behaviorHash;
  const evidence: PublishEvidence = {
    behaviorHash,
    coverage: run.coverage,
    failures: run.failures,
  };
  const verdict = readinessGaps(compiled, evidence, run.behaviour, declarations);
  const environmentHash = environmentHashOf(run.environment);
  // The failures are the fold's input and are stated once, as gaps; the report carries what the
  // run executed and what it proved, not a second copy of why it is not ready.
  const executed = {
    behaviorHash,
    environment: run.environment,
    environmentHash,
    evidenceHash: evidenceHashOf({
      behaviorHash,
      environmentHash,
      datasetHashes: run.datasetHashes,
      vectors: run.vectors,
      suites: run.suites,
    }),
    datasetHashes: run.datasetHashes,
    coverage: run.coverage,
    observedOnly: run.observedOnly,
    vectors: run.vectors,
    suites: run.suites,
  };
  return verdict.ready
    ? { ready: true, ...executed }
    : { ready: false, gaps: verdict.gaps, ...executed };
}

/**
 * The digest of the evidence a run executed, bound to the artifact, the environment and the
 * table versions.
 *
 * The run's own transcript is projected rather than hashed whole: a report's identity is which
 * vectors and which assertions ran, what each proved, in which environment and against which
 * pins, not the prose of a failed scenario's trace. `behaviorHash` alone cannot distinguish two
 * suites — `testCases` are presentation to it (`RULES-5.1.2`) — and a decision is a function of
 * its environment, so the digest covers the baseline and every vector's and scenario's own
 * effective environment. A case that overrode the baseline with another record date, tier or
 * capability set is a different decision even when every verdict reads the same, and a gate that
 * stores a report names the evidence rather than only the artifact.
 *
 * Deliberately not folded: `ready`, `gaps`, `coverage` and `observedOnly`. Each is derived from
 * this evidence by `readinessGaps` over the same artifact and its rules, which `behaviorHash`
 * commits, so a run that folds to one digest cannot fold to two verdicts. The digest commits what
 * executed, not the conclusion drawn from it.
 */
function evidenceHashOf(run: {
  readonly behaviorHash: string;
  readonly environmentHash: string;
  readonly datasetHashes: readonly ResolvedDatasetPin[];
  readonly vectors: readonly EmbeddedVector[];
  readonly suites: readonly ScenarioSuiteReport[];
}): string {
  return canonicalHash({
    behaviorHash: run.behaviorHash,
    environmentHash: run.environmentHash,
    datasetHashes: run.datasetHashes,
    vectors: run.vectors.map((vector) => ({
      ruleId: vector.ruleId,
      path: vector.path,
      position: vector.position,
      caseId: vector.caseId ?? null,
      environment: vector.environment ?? null,
      verdict: vector.verdict.ok
        ? { ok: true, credit: vector.verdict.credit }
        : { ok: false, kind: vector.verdict.kind, detail: vector.verdict.detail },
    })),
    suites: run.suites.map((suite) =>
      suite.status === 'invalid'
        ? { status: suite.status, diagnostics: suite.diagnostics }
        : {
            status: suite.status,
            behaviorHash: suite.behaviorHash,
            datasetHashes: suite.datasetHashes,
            environment: suite.environment,
            scenarios: suite.scenarios.map((scenario) => ({
              scenarioId: scenario.scenarioId,
              status: scenario.status,
              environment: scenario.environment,
              reportHash: scenario.reportHash,
              assertions: scenario.assertions.map((assertion) =>
                assertion.passed
                  ? { target: assertion.target, passed: true, credit: assertion.credit }
                  : { target: assertion.target, passed: false, detail: assertion.detail },
              ),
              unasserted: scenario.unasserted,
            })),
          },
    ),
  });
}
