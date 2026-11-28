/**
 * Executes a documentation *schema vector*: one complete schema document, one record, the
 * environment it is evaluated in, and the members of the result the example claims.
 *
 * The two-line `expr:`/`expect:` notation cannot express `visible`, `onHide`, a gate, a
 * screen or a computed value, because those are properties of a whole document rather than
 * of one expression. A schema vector states the document itself, so the documented pattern
 * is compiled by the compiler and evaluated by the runtime the reader will use; nothing about
 * the claim is restated in prose the gate cannot check.
 *
 * This module compiles the document and evaluates it with the runtime the reader will use;
 * what the block claims, and the one judgement of that claim, live in
 * `tools/schema-expectation.ts`, which the Hermes bundle also carries. It imports the
 * compiler, so it is deliberately not part of the bundle itself.
 */
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import { parseRestrictedJson, toEvaluationInput, toEvaluationEnv } from '@azx-pbc/axiom-runtime';
import {
  checkMembers,
  isRecord,
  parseExpectation,
  refuse,
  schemaVectorProblems,
} from './schema-expectation.js';
import type { SchemaExpectation, SchemaTables, SchemaVectorCase } from './schema-expectation.js';

export type { SchemaExpectation } from './schema-expectation.js';

/** The members a schema-vector block declares. */
export interface SchemaVectorSource {
  /** The authored document, ingested by the compiler exactly as a host would. */
  readonly schema: Readonly<Record<string, unknown>>;
  /** The dataset versions the document names, each a document `compileDataset` accepts. */
  readonly datasets?: readonly Readonly<Record<string, unknown>>[];
  /** The record, in the wire shape `toEvaluationInput` reads. */
  readonly input: Readonly<Record<string, unknown>>;
  /** The environment, in the wire shape `toEvaluationEnv` reads. */
  readonly env?: Readonly<Record<string, unknown>>;
  readonly expect: SchemaExpectation;
}

/** One extracted block, ready to execute. */
export interface SchemaVector {
  /** The block's stable id: its page and heading-scoped anchor, `docs/expr/cookbook.md#anti-pattern-0-on-a-reading/1`. */
  readonly id: string;
  readonly source: SchemaVectorSource;
}

/** Every member a block may declare; anything else is a malformed block, not a comment. */
const VECTOR_MEMBERS = ['schema', 'datasets', 'input', 'env', 'expect'] as const;

/**
 * Reads one schema-vector block. The payload is canonical restricted JSON — no float, no
 * duplicate member — so a vector states the same values the engine accepts.
 */
export function parseSchemaVector(payload: string): SchemaVectorSource {
  let parsed: unknown;
  try {
    parsed = parseRestrictedJson(payload);
  } catch (cause) {
    refuse(
      'the block',
      `is not restricted JSON: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
  if (!isRecord(parsed)) refuse('the block', 'expected an object with the vector member');
  checkMembers(parsed, 'the block', VECTOR_MEMBERS);
  const schema = parsed['schema'];
  if (!isRecord(schema)) refuse('schema', 'expected the authored schema document');
  const input = parsed['input'];
  if (!isRecord(input))
    refuse('input', 'expected the record in the `toEvaluationInput` wire shape');
  const env = parsed['env'];
  if (env !== undefined && !isRecord(env)) {
    refuse('env', 'expected the environment in the `toEvaluationEnv` wire shape');
  }
  const datasets = readDatasets(parsed['datasets']);
  const expect = parsed['expect'];
  if (expect === undefined) refuse('the block', 'states no `expect` member');
  return {
    schema,
    ...(datasets === undefined ? {} : { datasets }),
    input,
    ...(env === undefined ? {} : { env }),
    expect: parseExpectation(expect),
  };
}

/** The dataset documents a vector carries, or `undefined` when it carries none. */
function readDatasets(value: unknown): readonly Readonly<Record<string, unknown>>[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0) {
    refuse('datasets', 'expected a non-empty list of dataset documents');
  }
  const documents: Readonly<Record<string, unknown>>[] = [];
  for (const document of value) {
    if (!isRecord(document)) refuse('datasets', 'each entry must be a dataset document');
    documents.push(document);
  }
  return documents;
}

/** Compiles every dataset the vector carries, naming the one that was refused. */
export function compileTables(
  datasets: readonly Readonly<Record<string, unknown>>[],
): readonly string[] | SchemaTables {
  const declarations: SchemaTables['declarations'] extends readonly (infer T)[] ? T[] : never = [];
  const documents: SchemaTables['documents'] extends readonly (infer T)[] ? T[] : never = [];
  const problems: string[] = [];
  for (const document of datasets) {
    const compiled = compileDataset({ format: 'json', text: JSON.stringify(document) });
    if (!compiled.ok) {
      for (const diagnostic of compiled.diagnostics) {
        problems.push(
          `dataset ${String(document['tableId'])} ${diagnostic.path}: ${diagnostic.code} ${diagnostic.detail}`,
        );
      }
      continue;
    }
    declarations.push(compiled.dataset.declaration);
    documents.push(compiled.dataset.document);
  }
  return problems.length === 0 ? { declarations, documents } : problems;
}

function isProblemList(value: readonly string[] | SchemaTables): value is readonly string[] {
  return Array.isArray(value);
}

/** One vector's compilation: the case a host without a compiler evaluates, or its problems. */
export type CompiledSchemaVector =
  | { readonly ok: true; readonly vector: SchemaVectorCase }
  | { readonly ok: false; readonly problems: readonly string[] };

/**
 * Compiles one vector into the case a host without a compiler evaluates: the artifact, the
 * request, the tables it carries and the claim it makes. Documents are compiled from their
 * text, as a host compiles the document it published: ingestion is the compiler's boundary,
 * not something a caller may skip by handing over an already-parsed tree.
 */
export function compileSchemaVector(vector: SchemaVector): CompiledSchemaVector {
  const source = vector.source;
  const tables = source.datasets === undefined ? undefined : compileTables(source.datasets);
  if (tables !== undefined && isProblemList(tables)) return { ok: false, problems: tables };
  const compiled = compile(
    JSON.stringify(source.schema),
    tables === undefined ? {} : { datasets: tables.declarations },
  );
  if (!compiled.ok) {
    return {
      ok: false,
      problems: compiled.diagnostics.map(
        (diagnostic) => `${diagnostic.path}: ${diagnostic.code} ${diagnostic.detail}`,
      ),
    };
  }
  return {
    ok: true,
    vector: {
      schema: compiled.schema,
      input: toEvaluationInput(source.input),
      env: toEvaluationEnv(source.env ?? {}),
      tables,
      expect: source.expect,
    },
  };
}

/**
 * Executes one vector: compiles its document, evaluates its record, and reports every claim
 * the result does not satisfy. An empty list is a vector that behaved as documented.
 */
export function runSchemaVector(vector: SchemaVector): readonly string[] {
  const compiled = compileSchemaVector(vector);
  return compiled.ok ? schemaVectorProblems(compiled.vector) : compiled.problems;
}

/** Executes every vector, naming each one that did not behave as documented. */
export function executeSchemaVectors(vectors: readonly SchemaVector[]): readonly string[] {
  const failures: string[] = [];
  for (const vector of vectors) {
    for (const problem of runSchemaVector(vector)) failures.push(`${vector.id}: ${problem}`);
  }
  return failures;
}
