/**
 * A Node consumer of the two server-side packages: the walking-skeleton schema is
 * compiled once, one record is evaluated against the resulting artifact, and the
 * canonical report — the exact bytes a peer hashes — is printed. The schema and the
 * record are the repository corpus, resolved from the workspace root rather than from
 * this file's depth so the harness does not depend on where it is placed.
 */
import { existsSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  canonicalizeRestricted,
  evaluateForm,
  deriveFormState,
  parseRestrictedJson,
  sealReport,
  toEvaluationEnv,
  toEvaluationInput,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  EvaluationReport,
  FormState,
} from '@azx-pbc/axiom-runtime';

/** The two corpus files one run reads. */
export interface CorpusPaths {
  readonly schema: string;
  readonly vector: string;
}

/** One completed run: the report, its restricted canonical JSON text and the form state. */
export interface WalkingSkeletonRun {
  readonly report: EvaluationReport;
  /** The report in restricted canonical JSON — the bytes a peer would hash. */
  readonly reportJson: string;
  /** The derived form state an agent loop or a headless binding would read. */
  readonly form: FormState;
}

/** The vector's input, environment and independently computed golden report. */
export interface WalkingSkeletonVector {
  readonly input: EvaluationInput;
  readonly env: EvaluationEnv;
  readonly expectedReport: Readonly<Record<string, unknown>>;
  readonly expectedReportHash: string;
}

/** The nearest ancestor holding `pnpm-workspace.yaml`, which is the repository root. */
function workspaceRoot(from: string): string {
  let current = path.resolve(from);
  for (;;) {
    if (existsSync(path.join(current, 'pnpm-workspace.yaml'))) return current;
    const parent = path.dirname(current);
    if (parent === current) {
      throw new Error(`no pnpm-workspace.yaml above ${from}, so the corpus cannot be located`);
    }
    current = parent;
  }
}

const CORPUS_DIRECTORY = path.join(
  workspaceRoot(import.meta.dirname),
  'spec/corpus/walking-skeleton',
);

/** The corpus this harness reads when the caller names no other. */
export const CORPUS_PATHS: CorpusPaths = {
  schema: path.join(CORPUS_DIRECTORY, 'basic.schema.json'),
  vector: path.join(CORPUS_DIRECTORY, 'basic.vector.json'),
};

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown, at: string): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) throw new Error(`${at} must be a JSON object`);
  return value;
}

/**
 * Reads one corpus vector through the restricted-JSON ingestion contract, which refuses
 * a duplicate member name before a value it would silently shadow can be evaluated.
 * The projection and environment are read by the runtime's own readers, so the harness
 * cannot accept a shape the evaluator would refuse.
 */
export function readVector(text: string): WalkingSkeletonVector {
  const source = record(parseRestrictedJson(text), 'the vector');
  const expectedReport = record(source['expectedReport'], '$.expectedReport');
  const expectedReportHash = expectedReport['reportHash'];
  if (typeof expectedReportHash !== 'string') {
    throw new Error('$.expectedReport.reportHash must be a string');
  }
  return {
    input: toEvaluationInput(source['input']),
    env: toEvaluationEnv(source['env']),
    expectedReport,
    expectedReportHash,
  };
}

function compiledSchema(source: string): CompiledSchema {
  const result = compile(source);
  if (!result.ok) {
    const findings = result.diagnostics
      .map((diagnostic) => `  ${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
      .join('\n');
    throw new Error(`the walking-skeleton schema did not compile:\n${findings}`);
  }
  return result.schema;
}

/** Compiles the corpus schema, evaluates the corpus record and canonicalises the report. */
export async function runWalkingSkeleton(
  paths: CorpusPaths = CORPUS_PATHS,
): Promise<WalkingSkeletonRun> {
  const [schemaText, vectorText] = await Promise.all([
    readFile(paths.schema, 'utf8'),
    readFile(paths.vector, 'utf8'),
  ]);
  const vector = readVector(vectorText);
  const compiled = compiledSchema(schemaText);
  // One evaluation feeds both answers: the report a peer hashes and the form state a
  // caller submits through.
  const snapshot = evaluateForm(compiled, vector.input, vector.env);
  const form = deriveFormState(compiled, snapshot);
  // The derived form carries the report body; the walking skeleton states the decision, so it
  // seals the body once and hashes the seal.
  const report = sealReport(snapshot.report);
  return { report, reportJson: canonicalizeRestricted(report), form };
}

/** The report as the harness prints it: canonical JSON, its hash, then the form's readiness. */
export function formatRun(run: WalkingSkeletonRun): string {
  return `${run.reportJson}\nreportHash ${run.report.reportHash}\nready ${String(run.form.ready)}\ndeferred ${String(run.form.hasDeferredChecks)}\n`;
}

async function main(): Promise<void> {
  process.stdout.write(formatRun(await runWalkingSkeleton()));
}

/**
 * True when this module is the file Node ran: both sides go through realpath, so a
 * launcher that invokes a symlink to this file (a `bin` link, a wrapper script) still
 * compares the same underlying file instead of missing it.
 */
function isEntryPoint(moduleUrl: string): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
}

if (isEntryPoint(import.meta.url)) {
  await main();
}
