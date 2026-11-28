/**
 * The Node server harness, end to end: four business-process fixtures, then the claims that
 * span them.
 *
 * This module owns ordering and nothing else. Each fixture's substance lives in one module
 * under `./e2e/` — a module per claim, so deleting one removes a named assertion instead of
 * quietly shrinking a file — and this file loads the fixtures once, runs each proof against the
 * committed artifact and dataset, prints one line per fixture, and reports whether every claim
 * held.
 *
 * Run it with `pnpm --dir examples/engine-node run e2e`; it exits non-zero if a claim does not
 * hold, so a claim that stopped being true cannot pass as a printed line.
 */
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { Fixture, FixtureName } from './artifacts.js';
import { FIXTURE_NAMES, loadFixtures } from './artifacts.js';
import type { ClaimResult } from './claim.js';
import { claim, failedClaims } from './claim.js';
import { proveAgent } from './e2e/agent.js';
import type { AgentProof } from './e2e/agent.js';
import { proveEvolution } from './e2e/evolution.js';
import type { EvolutionProof } from './e2e/evolution.js';
import { proveGuards } from './e2e/guards.js';
import type { GuardsProof } from './e2e/guards.js';
import { CLOSE_OUT_PARTS, proveInspection } from './e2e/inspection.js';
import type { InspectionProof } from './e2e/inspection.js';
import { proveLocales } from './e2e/locales.js';
import type { LocalesProof } from './e2e/locales.js';
import { proveReplay } from './e2e/replay.js';
import type { ReplayProof } from './e2e/replay.js';
import { proveReportContract } from './e2e/report-contract.js';
import type { ReportContractProof } from './e2e/report-contract.js';
import { proveRequestInfo } from './e2e/request-info.js';
import type { RequestInfoProof } from './e2e/request-info.js';
import { proveScheduling } from './e2e/scheduling.js';
import type { SchedulingProof } from './e2e/scheduling.js';
import { proveSignup } from './e2e/signup.js';
import type { SignupProof } from './e2e/signup.js';
import { isEntryPoint } from './entry-point.js';

/** What every fixture module's proof has in common: its claims and the report it produced. */
export interface ReportProof {
  readonly claims: readonly ClaimResult[];
  readonly reportHash: string;
  readonly reportJson: string;
}

/** One fixture's proof, tied to the fixture it belongs to. */
export interface FixtureProof {
  readonly name: FixtureName;
  readonly proof: ReportProof;
}

/** Everything one run observed. */
export interface E2eResult {
  readonly fixtures: readonly FixtureProof[];
  readonly signup: SignupProof;
  readonly scheduling: SchedulingProof;
  readonly inspection: InspectionProof;
  readonly requestInfo: RequestInfoProof;
  readonly guards: GuardsProof;
  readonly agent: AgentProof;
  readonly replay: ReplayProof;
  readonly evolution: EvolutionProof;
  readonly locales: LocalesProof;
  readonly reportContract: ReportContractProof;
  /** Every claim the run made, in the order it made them. */
  readonly claims: readonly ClaimResult[];
  /** The printed summary: one line per fixture, then the claim count. */
  readonly lines: readonly string[];
}

/** Whether a fixture's report is the one its vector commits to, byte for byte. */
function conforms(fixture: Fixture, proof: ReportProof): ClaimResult {
  return claim(
    `${fixture.name}: the report is the committed vector, byte for byte`,
    proof.reportJson === canonicalizeRestricted(fixture.vector.expectedReport),
  );
}

/** The fixture whose claim a cross-cutting proof needs, refused rather than skipped. */
function fixtureNamed(fixtures: readonly Fixture[], name: FixtureName): Fixture {
  const found = fixtures.find((fixture) => fixture.name === name);
  if (found === undefined) throw new Error(`the corpus holds no ${name} fixture`);
  return found;
}

export async function runE2e(): Promise<E2eResult> {
  const fixtures = await loadFixtures();
  const named = (name: FixtureName): Fixture => fixtureNamed(fixtures, name);

  const signupFixture = named('signup');
  const schedulingFixture = named('scheduling');
  const inspectionFixture = named('home-inspection');
  const requestInfoFixture = named('request-info');

  const signup = proveSignup(signupFixture);
  const scheduling = proveScheduling(schedulingFixture);
  const inspection = proveInspection(inspectionFixture);
  const requestInfo = proveRequestInfo(requestInfoFixture);

  // One entry per fixture, so a fixture with no module is a missing line rather than a
  // silently shorter run.
  const proven: readonly FixtureProof[] = [
    { name: 'signup', proof: signup },
    { name: 'scheduling', proof: scheduling },
    { name: 'home-inspection', proof: inspection },
    { name: 'request-info', proof: requestInfo },
  ];

  const guards = proveGuards(schedulingFixture, inspectionFixture);
  const agent = proveAgent(requestInfoFixture);
  const replay = proveReplay(schedulingFixture, inspectionFixture);
  const evolution = proveEvolution(inspectionFixture);
  const locales = proveLocales(signupFixture);
  const reportContract = proveReportContract(inspectionFixture);

  const claims: ClaimResult[] = [
    ...proven.flatMap((entry) => [conforms(named(entry.name), entry.proof), ...entry.proof.claims]),
    ...guards.claims,
    ...agent.claims,
    ...replay.claims,
    ...evolution.claims,
    ...locales.claims,
    ...reportContract.claims,
    claim(
      `the close-out gate reports exactly its ${String(CLOSE_OUT_PARTS.length)} parts, and every fixture is proven through its own module`,
      proven.length === FIXTURE_NAMES.length &&
        inspection.parts.length === CLOSE_OUT_PARTS.length &&
        inspection.parts.every((part, index) => part.id === CLOSE_OUT_PARTS[index]),
    ),
  ];

  const lines = [
    ...proven.map((entry) => `fixture ${entry.name} reportHash ${entry.proof.reportHash}`),
    `claims ${String(claims.filter((entry) => entry.holds).length)}/${String(claims.length)} hold`,
  ];

  return {
    fixtures: proven,
    signup,
    scheduling,
    inspection,
    requestInfo,
    guards,
    agent,
    replay,
    evolution,
    locales,
    reportContract,
    claims,
    lines,
  };
}

/** The printed run: one line per fixture, then the claim count. */
export function formatE2e(result: E2eResult): string {
  return `${result.lines.join('\n')}\n`;
}

/** The claims that did not hold, one per line, for a run that must fail loudly. */
export function formatFailures(result: E2eResult): string {
  return failedClaims(result.claims)
    .map((text) => `claim did not hold: ${text}\n`)
    .join('');
}

async function main(): Promise<void> {
  const result = await runE2e();
  process.stdout.write(formatE2e(result));
  const failures = formatFailures(result);
  if (failures === '') return;
  process.stderr.write(failures);
  process.exitCode = 1;
}

if (isEntryPoint(import.meta.url)) {
  await main();
}
