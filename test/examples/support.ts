import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { compile, compileDatasetInstallation } from '@azx-pbc/axiom-compiler';
import type { CompiledDatasetDeclaration } from '@azx-pbc/axiom-compiler';
import {
  canonicalizeRestricted,
  evaluate,
  evaluateReadiness,
  readArtifact,
  sha256Hex,
  toEvaluationEnv,
  toEvaluationInput,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type {
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  EvaluationReport,
  FormFieldState,
  FormState,
  LookupTableDocument,
  Readiness,
  RuleResult,
} from '@azx-pbc/axiom-runtime';

/**
 * The capability examples, read through the same public doors a host uses.
 *
 * One directory under `spec/corpus/example` carries the authored `schema.json`, the compiled
 * `artifact.json`, the pinned dataset documents and the vector whose `expectedReport` the
 * runtime must answer. This module is the only reader, so every test and the invariant sweep
 * agree about what a document is and how it is evaluated.
 */

export const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
export const EXAMPLE_ROOT = path.join(REPO_ROOT, 'spec/corpus/example');

interface ExampleDatasetPin {
  readonly file: string;
  readonly tables: readonly {
    readonly tableId: string;
    readonly tableVersion: number;
    readonly sha256: string;
  }[];
}

interface ExamplePin {
  readonly name: string;
  readonly artifactSha256: string;
  readonly artifactCanonicalSha256: string;
  readonly datasets: readonly ExampleDatasetPin[];
  readonly successor?: {
    readonly source: string;
    readonly artifact: string;
    readonly artifactSha256: string;
    readonly artifactCanonicalSha256: string;
  };
}

export interface LoadedExample {
  readonly name: string;
  readonly directory: string;
  /** The authored document's exact bytes. */
  readonly sourceText: string;
  /** The committed artifact's exact bytes. */
  readonly artifactText: string;
  readonly artifact: CompiledSchema;
  readonly vectorId: string;
  readonly vectorSchema: string;
  readonly input: EvaluationInput;
  readonly env: EvaluationEnv;
  readonly expectedReport: EvaluationReport;
  readonly tables: readonly LookupTableDocument[];
  readonly pin: ExamplePin;
}

export interface ExampleEvaluation {
  readonly report: EvaluationReport;
  readonly readiness: Readiness;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown, at: string): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) throw new Error(`${at} must be a JSON object`);
  return value;
}

function text(value: unknown, at: string): string {
  if (typeof value !== 'string') throw new Error(`${at} must be a string`);
  return value;
}

function list(value: unknown, at: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new Error(`${at} must be an array`);
  return value;
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as unknown;
  } catch (error) {
    throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function readText(file: string): string {
  return readFileSync(file, 'utf8');
}

/** Whether a directory under `spec/corpus/example` is a complete capability document. */
function isExampleDirectory(entry: { readonly name: string; isDirectory(): boolean }): boolean {
  if (!entry.isDirectory()) return false;
  try {
    readText(path.join(EXAMPLE_ROOT, entry.name, 'schema.json'));
    readText(path.join(EXAMPLE_ROOT, entry.name, 'artifact.json'));
    readText(path.join(EXAMPLE_ROOT, entry.name, 'vector.json'));
    return true;
  } catch {
    return false;
  }
}

/** Every capability example, in a stable order. */
export function exampleNames(): readonly string[] {
  return readdirSync(EXAMPLE_ROOT, { withFileTypes: true })
    .filter(isExampleDirectory)
    .map((entry) => entry.name)
    .sort();
}

/** The dataset documents a fixture pins, compiled from the same files the compiler reads. */
function compiledTables(
  directory: string,
  pin: ExamplePin,
): {
  documents: readonly LookupTableDocument[];
  declarations: readonly CompiledDatasetDeclaration[];
} {
  if (pin.datasets.length === 0) return { documents: [], declarations: [] };
  const sources = pin.datasets.map((entry) => ({
    format: 'json' as const,
    text: readText(path.join(directory, entry.file)),
  }));
  const installation = compileDatasetInstallation(sources);
  if (!installation.ok) {
    throw new Error(
      `${path.basename(directory)}: its dataset sources do not compile:\n${installation.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
        .join('\n')}`,
    );
  }
  return {
    documents: installation.datasets.map((entry) => entry.document),
    declarations: installation.datasets.map((entry) => entry.declaration),
  };
}

function readPin(directory: string): ExamplePin {
  const value = record(readJson(path.join(directory, 'fixture.json')), 'fixture.json');
  const datasets = list(value['datasets'], 'fixture.json $.datasets').map((entry, index) => {
    const item = record(entry, `fixture.json $.datasets[${String(index)}]`);
    return {
      file: text(item['file'], `fixture.json $.datasets[${String(index)}].file`),
      tables: list(item['tables'], `fixture.json $.datasets[${String(index)}].tables`).map(
        (table, tableIndex) => {
          const row = record(
            table,
            `fixture.json $.datasets[${String(index)}].tables[${String(tableIndex)}]`,
          );
          const version = row['tableVersion'];
          if (typeof version !== 'number') throw new Error('a table pin must state a version');
          return {
            tableId: text(row['tableId'], 'tableId'),
            tableVersion: version,
            sha256: text(row['sha256'], 'sha256'),
          };
        },
      ),
    };
  });
  const successor = value['successor'];
  return {
    name: text(value['name'], 'fixture.json $.name'),
    artifactSha256: text(value['artifactSha256'], 'fixture.json $.artifactSha256'),
    artifactCanonicalSha256: text(
      value['artifactCanonicalSha256'],
      'fixture.json $.artifactCanonicalSha256',
    ),
    datasets,
    ...(isRecord(successor)
      ? {
          successor: {
            source: text(successor['source'], 'successor.source'),
            artifact: text(successor['artifact'], 'successor.artifact'),
            artifactSha256: text(successor['artifactSha256'], 'successor.artifactSha256'),
            artifactCanonicalSha256: text(
              successor['artifactCanonicalSha256'],
              'successor.artifactCanonicalSha256',
            ),
          },
        }
      : {}),
  };
}

function isEvaluationReport(value: unknown): value is EvaluationReport {
  if (!isRecord(value)) return false;
  return (
    typeof value['schemaId'] === 'string' &&
    typeof value['schemaVersion'] === 'number' &&
    value['exprVersion'] === 1 &&
    typeof value['status'] === 'string' &&
    Array.isArray(value['rules']) &&
    Array.isArray(value['diagnostics']) &&
    Array.isArray(value['lookups']) &&
    typeof value['reportHash'] === 'string'
  );
}

/** Loads one capability example through the compiler and the runtime's boundary readers. */
export function loadExample(name: string): LoadedExample {
  const directory = path.join(EXAMPLE_ROOT, name);
  const pin = readPin(directory);
  const tables = compiledTables(directory, pin);
  const sourceText = readText(path.join(directory, 'schema.json'));
  const artifactText = readText(path.join(directory, 'artifact.json'));
  const admission = readArtifact(JSON.parse(artifactText) as unknown);
  if (!admission.ok) {
    throw new Error(`${name}/artifact.json ${admission.refusal.path}: ${admission.refusal.detail}`);
  }
  const vectorValue = record(readJson(path.join(directory, 'vector.json')), 'vector.json');
  const expected = vectorValue['expectedReport'];
  if (!isEvaluationReport(expected)) {
    throw new Error(`${name}/vector.json carries no evaluation report`);
  }
  return {
    name,
    directory,
    sourceText,
    artifactText,
    artifact: admission.artifact,
    vectorId: text(vectorValue['vectorId'], 'vector.json $.vectorId'),
    vectorSchema: text(vectorValue['schema'], 'vector.json $.schema'),
    input: toEvaluationInput(record(vectorValue['input'], 'vector.json $.input')),
    env: toEvaluationEnv(record(vectorValue['env'], 'vector.json $.env')),
    expectedReport: expected,
    tables: tables.documents,
    pin,
  };
}

/** The store these pinned documents install, or `undefined` when the example reads no table. */
export function storeOf(example: LoadedExample): MemoryLookupStore | undefined {
  return example.tables.length === 0 ? undefined : new MemoryLookupStore(example.tables);
}

/** Evaluates one record and the readiness answer a host gates on. */
export function evaluateExample(
  example: LoadedExample,
  input: EvaluationInput = example.input,
  env: EvaluationEnv = example.env,
  store: MemoryLookupStore | undefined = storeOf(example),
): ExampleEvaluation {
  const runtimeEnv: EvaluationEnv = store === undefined ? env : { ...env, lookup: store };
  return {
    report: evaluate(example.artifact, input, runtimeEnv),
    readiness: evaluateReadiness(example.artifact, input, runtimeEnv),
  };
}

/** The canonical bytes of a report, the text every target compares. */
export function canonicalReport(report: EvaluationReport): string {
  return canonicalizeRestricted(report);
}

/** The artifact the authored document compiles to, through the same options the corpus uses. */
export function compileExampleSource(
  example: LoadedExample,
):
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly problems: string } {
  const pin = example.pin;
  const declarations =
    pin.datasets.length === 0
      ? []
      : (() => {
          const installation = compileDatasetInstallation(
            pin.datasets.map((entry) => ({
              format: 'json' as const,
              text: readText(path.join(example.directory, entry.file)),
            })),
          );
          if (!installation.ok) {
            return undefined;
          }
          return installation.datasets.map((entry) => entry.declaration);
        })();
  if (declarations === undefined) return { ok: false, problems: 'dataset refused' };
  const result = compile(example.sourceText, {
    producerVersion: null,
    ...(declarations.length === 0 ? {} : { datasets: declarations }),
  });
  if (!result.ok) {
    return {
      ok: false,
      problems: result.diagnostics
        .map((diagnostic) => `${diagnostic.path}: ${diagnostic.code} ${diagnostic.detail}`)
        .join('\n'),
    };
  }
  return { ok: true, text: `${JSON.stringify(result.schema, null, 2)}\n` };
}

/** One rule result, in report order, refused loudly when the report does not state it. */
export function resultOf(
  report: EvaluationReport,
  ruleId: string,
  rowKey?: string | number,
): RuleResult {
  const found = report.rules.find(
    (result) => result.ruleId === ruleId && (rowKey === undefined || result.rowKey === rowKey),
  );
  if (found === undefined) {
    throw new Error(
      `the report states no ${rowKey === undefined ? '' : `row ${JSON.stringify(rowKey)} of `}${ruleId}`,
    );
  }
  return found;
}

/** Every result one rule stated, in report order. */
export function resultsOf(report: EvaluationReport, ruleId: string): readonly RuleResult[] {
  return report.rules.filter((result) => result.ruleId === ruleId);
}

/** One derived field state, refused loudly when the artifact does not declare it. */
export function fieldOf(state: FormState, fieldId: string): FormFieldState {
  const found = state.fields.find((field) => field.fieldId === fieldId);
  if (found === undefined) throw new Error(`the form state states no field ${fieldId}`);
  return found;
}

/** The raw SHA-256 of a file's bytes. */
export function fileSha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

/** The restricted-JCS SHA-256 of a JSON value. */
export function canonicalSha256(value: unknown): string {
  return sha256Hex(canonicalizeRestricted(value));
}
