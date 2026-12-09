/**
 * The golden corpus's clause claim.
 *
 * A clause is covered by the corpus only when a vector declares in `witnessClauses` that its
 * witness change is evidence for that clause, and that change flips its outcome or
 * diagnostics. A citation on its own proves nothing — an oracle and an engine that both
 * ignore a clause agree about it — so the witness is applied here through the real runtime
 * and the report's outcome projection is required to move. The hashes stay outside the
 * projection: an edited expression always changes its own `ruleHash`, and a witness that only
 * moved a commitment would discriminate nothing.
 *
 * The required set is the same join the documentation gate uses (`implementedClauses`), plus
 * the sentinel clause the two frozen sentinels rely on. A required clause is satisfied by a
 * witnessing vector or by an `uncovered` entry naming the clause (and the test that owns it)
 * instead; anything else is a hole in the claim.
 */
import { compile } from '@azx-pbc/axiom-compiler';
import { canonicalizeRestricted, evaluate, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  EvaluationReport,
} from '@azx-pbc/axiom-runtime';
import { isEntryPoint, repoRootFrom, runTool } from './cli.js';
import { inspectCorpusManifest, readCorpusFixture } from './corpus-manifest.js';
import type { CorpusVectorFixture, ManifestVector, Witness } from './corpus-manifest.js';
import {
  implementedClauses,
  loadClauseAttribution,
  requiredClauses,
} from './extract-doc-examples.js';
import { isUnknownArray } from './value-guards.js';

/** One environment member a witness may set. */
type EnvironmentMember = 'recordDate' | 'tier' | 'accessVersion';

/** The propagation clause: evidence for it needs an operand state it can propagate. */
const PROPAGATION_CLAUSE = 'EXPR-7.2.1';

const PLAIN_DATE_TEXT = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The report without its commitments: what a witness has to move. */
function outcomeProjection(report: EvaluationReport): string {
  const rules = report.rules.map((rule) => {
    const outcome: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(rule)) {
      if (key !== 'ruleHash') outcome[key] = value;
    }
    return outcome;
  });
  return canonicalizeRestricted({
    status: report.status,
    access: report.access,
    rules,
    diagnostics: report.diagnostics,
    lookups: report.lookups,
    ...(report.gates === undefined ? {} : { gates: report.gates }),
    ...(report.screens === undefined ? {} : { screens: report.screens }),
    ...(report.primaryGateId === undefined ? {} : { primaryGateId: report.primaryGateId }),
    ...(report.primaryScreenId === undefined ? {} : { primaryScreenId: report.primaryScreenId }),
  });
}

/** The typed part one environment witness states, refusing a value the contract cannot carry. */
function environmentMember(member: EnvironmentMember, value: unknown): EvaluationEnv {
  switch (member) {
    case 'recordDate':
      if (typeof value !== 'string' || !PLAIN_DATE_TEXT.test(value)) {
        throw new Error('a recordDate witness must state a plain date');
      }
      return { recordDate: value };
    case 'tier':
      if (value !== 'client' && value !== 'server') {
        throw new Error("a tier witness must state 'client' or 'server'");
      }
      return { tier: value };
    case 'accessVersion':
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new Error('an accessVersion witness must state a non-negative safe integer');
      }
      return { accessVersion: value };
  }
}

/** The environment without one member, stated member by member so no cast crosses the type. */
function withoutEnvironmentMember(env: EvaluationEnv, member: EnvironmentMember): EvaluationEnv {
  return {
    ...(member === 'recordDate' || env.recordDate === undefined
      ? {}
      : { recordDate: env.recordDate }),
    ...(member === 'tier' || env.tier === undefined ? {} : { tier: env.tier }),
    ...(member === 'accessVersion' || env.accessVersion === undefined
      ? {}
      : { accessVersion: env.accessVersion }),
    ...(env.capabilities === undefined ? {} : { capabilities: env.capabilities }),
    ...(env.lookup === undefined ? {} : { lookup: env.lookup }),
  };
}

/** The request a witnessed input, context or environment change produces. */
function witnessedRequest(
  fixture: CorpusVectorFixture,
  witness: Exclude<Witness, { kind: 'expression' }>,
): { readonly input: EvaluationInput; readonly env: EvaluationEnv } {
  const values = { ...fixture.input.values };
  const context = { ...(fixture.input.context ?? {}) };
  switch (witness.kind) {
    case 'value':
      return {
        input: { ...fixture.input, values: { ...values, [witness.fieldId]: witness.value } },
        env: fixture.env,
      };
    case 'removeValue': {
      const remaining = Object.fromEntries(
        Object.entries(values).filter(([fieldId]) => fieldId !== witness.fieldId),
      );
      return { input: { ...fixture.input, values: remaining }, env: fixture.env };
    }
    case 'context':
      return {
        input: { ...fixture.input, context: { ...context, [witness.path]: witness.value } },
        env: fixture.env,
      };
    case 'removeContext': {
      const remaining = Object.fromEntries(
        Object.entries(context).filter(([root]) => root !== witness.path),
      );
      return { input: { ...fixture.input, context: remaining }, env: fixture.env };
    }
    case 'env':
      return {
        input: fixture.input,
        env: { ...fixture.env, ...environmentMember(witness.member, witness.value) },
      };
    case 'removeEnv':
      return { input: fixture.input, env: withoutEnvironmentMember(fixture.env, witness.member) };
    case 'access': {
      const entries = (fixture.input.access ?? []).filter(
        (entry) => entry.fieldId !== witness.fieldId,
      );
      const { overlay: _overlay, access: _access, ...base } = fixture.input;
      return {
        input: {
          ...base,
          access: [...entries, { fieldId: witness.fieldId, access: witness.access }],
        },
        env: fixture.env,
      };
    }
    case 'redact':
      return {
        input: {
          ...fixture.input,
          redacted: [
            ...(fixture.input.redacted ?? []).filter((ref) => ref.fieldId !== witness.fieldId),
            { fieldId: witness.fieldId },
          ],
        },
        env: fixture.env,
      };
    case 'unredact':
      return {
        input: {
          ...fixture.input,
          redacted: (fixture.input.redacted ?? []).filter((ref) => ref.fieldId !== witness.fieldId),
        },
        env: fixture.env,
      };
  }
}

/**
 * The artifact an expression witness produces: the authored document with that one rule's
 * expression replaced and compiled again. A document the compiler refuses is a problem with
 * the witness, so it is reported rather than read as an evaluation failure.
 */
function witnessedArtifact(fixture: CorpusVectorFixture, witness: Witness): CompiledSchema {
  if (witness.kind !== 'expression') throw new Error('an artifact witness names an expression');
  if (fixture.authored === undefined) {
    throw new Error(`${fixture.vectorId}: an expression witness needs an authored schema.json`);
  }
  const authored = parseRestrictedJson(fixture.authored);
  if (!isRecord(authored) || !isUnknownArray(authored['rules'])) {
    throw new Error(`${fixture.vectorId}: schema.json declares no rules`);
  }
  let replaced = false;
  const rules = authored['rules'].map((rule) => {
    if (!isRecord(rule) || rule['ruleId'] !== witness.ruleId) return rule;
    replaced = true;
    return { ...rule, expr: witness.value };
  });
  if (!replaced) {
    throw new Error(`${fixture.vectorId}: schema.json declares no rule ${witness.ruleId}`);
  }
  const result = compile(JSON.stringify({ ...authored, rules }));
  if (!result.ok) {
    const findings = result.diagnostics.map((entry) => `${entry.code} ${entry.path}`).join(', ');
    throw new Error(`${fixture.vectorId}: the witnessed expression does not compile (${findings})`);
  }
  return result.schema;
}

/** The report one vector produces, the report its witness produces, and the fixture between them. */
async function witnessedReports(
  root: string,
  entry: ManifestVector,
): Promise<{
  readonly fixture: CorpusVectorFixture;
  readonly baseline: EvaluationReport;
  readonly mutated: EvaluationReport;
}> {
  const fixture = await readCorpusFixture(root, entry.path);
  const baseline = evaluate(fixture.artifact, fixture.input, fixture.env);
  if (entry.witness.kind === 'expression') {
    const artifact = witnessedArtifact(fixture, entry.witness);
    return { fixture, baseline, mutated: evaluate(artifact, fixture.input, fixture.env) };
  }
  const request = witnessedRequest(fixture, entry.witness);
  return {
    fixture,
    baseline,
    mutated: evaluate(fixture.artifact, request.input, request.env),
  };
}

/** Whether a request states an operand state `EXPR-7.2.1` can propagate. */
function statesUndeterminedOperand(
  fixture: CorpusVectorFixture,
  input: EvaluationInput,
  env: EvaluationEnv,
): boolean {
  if ((input.redacted ?? []).length > 0) return true;
  if ((input.access ?? []).some((entry) => entry.access !== 'read_write')) return true;
  if (Object.values(input.values).some((value) => value === null)) return true;
  if (env.tier === 'server') return true;
  // A declared field the record does not carry is an absent operand, not a decided one.
  return fixture.artifact.fields.some((field) => !Object.hasOwn(input.values, field.fieldId));
}

/** Whether the change a witness makes can produce an operand state `EXPR-7.2.1` propagates. */
function witnessStatesUndeterminedOperand(witness: Witness): boolean {
  switch (witness.kind) {
    case 'value':
      return witness.value === null;
    case 'removeValue':
    case 'redact':
    case 'unredact':
    case 'removeContext':
    case 'removeEnv':
      return true;
    case 'access':
      return witness.access !== 'read_write';
    case 'context':
      return witness.value === null;
    case 'env':
      return witness.member === 'tier' && witness.value === 'server';
    case 'expression':
      // An expression witness can introduce any state; its own compile and evaluation are
      // checked by the discriminating-witness rule above.
      return true;
  }
}

/**
 * Whether a vector is evidence for the propagation clause.
 *
 * `EXPR-7.2.1` is about an undetermined operand — null, absent, redacted or unreadable — so a
 * vector whose record and witness both leave every operand decided cannot witness it, however
 * many built-ins it cites.
 */
function exercisesPropagation(fixture: CorpusVectorFixture, entry: ManifestVector): boolean {
  if (statesUndeterminedOperand(fixture, fixture.input, fixture.env)) return true;
  if (witnessStatesUndeterminedOperand(entry.witness)) return true;
  if (entry.witness.kind === 'expression') return false;
  const request = witnessedRequest(fixture, entry.witness);
  return statesUndeterminedOperand(fixture, request.input, request.env);
}

function hasEngineError(report: EvaluationReport): boolean {
  return report.diagnostics.some((diagnostic) => diagnostic.code === 'ENGINE_ERROR');
}

/**
 * Every problem with the corpus's clause claim: an unregistered or unmarked vector, a
 * non-discriminating witness, a witness that cannot exercise a declared clause, an unwitnessed
 * required clause and an uncovered entry with no owning test. An empty list is the only
 * passing result.
 */
export async function clauseCoverageProblems(root: string): Promise<readonly string[]> {
  const inspection = await inspectCorpusManifest(root);
  const problems: string[] = [...inspection.problems];
  if (problems.length > 0 || inspection.manifest === undefined) return problems;
  const manifest = inspection.manifest;
  const attribution = await loadClauseAttribution(root);
  const required = requiredClauses(implementedClauses(attribution), attribution.sentinels);
  const uncovered = new Set(manifest.uncovered.flatMap((entry) => entry.clauses));
  const witnessed = new Set<string>();
  for (const entry of manifest.vectors) {
    let reports: Awaited<ReturnType<typeof witnessedReports>>;
    try {
      reports = await witnessedReports(root, entry);
    } catch (error) {
      problems.push(`${entry.vectorId}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (outcomeProjection(reports.mutated) === outcomeProjection(reports.baseline)) {
      problems.push(
        `${entry.vectorId}: its witness does not change the report's outcome, so it witnesses nothing`,
      );
      continue;
    }
    // A witness whose change makes the engine fail has stepped outside the language rather
    // than flipped a decision; the refusal is a diagnostic change but it is not evidence about
    // the clause the vector cites. Removing an error the baseline already had is the point of
    // the refusal vectors, so only a newly introduced one is refused here.
    if (hasEngineError(reports.mutated) && !hasEngineError(reports.baseline)) {
      problems.push(
        `${entry.vectorId}: its witness makes the expression fail with ENGINE_ERROR instead of changing its outcome`,
      );
      continue;
    }
    for (const clause of entry.witnessClauses) {
      if (clause === PROPAGATION_CLAUSE && !exercisesPropagation(reports.fixture, entry)) {
        problems.push(
          `${entry.vectorId}: its witness cannot exercise ${clause} because neither the record nor the change states a null, absent, redacted or unreadable operand`,
        );
        continue;
      }
      witnessed.add(clause);
    }
  }
  for (const clause of required) {
    if (witnessed.has(clause) || uncovered.has(clause)) continue;
    problems.push(`${clause}: no vector witnesses it and no uncovered entry excuses it`);
  }
  return problems;
}

const moduleUrl = import.meta.url;
const repoRoot = repoRootFrom(moduleUrl);

if (isEntryPoint(moduleUrl)) {
  await runTool({
    name: 'clause-coverage',
    root: repoRoot,
    write: async () => ({ message: 'clause-coverage has nothing to write; run --check' }),
    check: async () => ({
      message:
        'every required clause is witnessed by a discriminating vector or recorded as uncovered with its owning test',
      problems: await clauseCoverageProblems(repoRoot),
    }),
  });
}
