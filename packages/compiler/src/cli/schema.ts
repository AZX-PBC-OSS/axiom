/**
 * Reading a schema together with the tables and declarations it names, and compiling the
 * three into one verdict.
 *
 * The steps are separate because their failures have different exit codes: an unreadable
 * file or a mispaired declaration is a misuse (2), while a document the language refuses is a
 * failed compile (1). `loadSchema` carries the code of whichever step refused, so a caller
 * never has to re-derive it.
 */
import type { Tier } from '@azx-pbc/axiom-runtime';
import { compileInspected } from '../compile.js';
import type { CompileOptions, CompileSuccess } from '../compile.js';
import type { CompiledDataset } from '../datasets/index.js';
import { documentFormatOf } from '../ingest/document.js';
import { inspectSchemaDocument } from '../schema/validate.js';
import { inspectYamlDocument } from '../schema/validate-yaml.js';
import type { DiagnosticCap } from './args.js';
import { loadDatasets } from './dataset.js';
import { displayPath, readText } from './read.js';
import { reportCompileWarnings, reportSchemaDiagnostics } from './render.js';
import { EXIT_FAILED } from './usage.js';

export type SchemaLoad =
  | {
      readonly ok: true;
      readonly compiled: CompileSuccess;
      readonly datasets: readonly CompiledDataset[];
    }
  | { readonly ok: false; readonly exitCode: number };

/**
 * Reads a schema and its datasets and compiles them, reporting every reason it could not.
 * A failure carries the exit code of the step that refused, so a misuse stays a misuse
 * instead of being reported as a document that failed to compile.
 */
export async function loadSchema(
  target: string,
  datasetFiles: readonly string[],
  declarationFiles: readonly string[],
  usage: string,
  cap: DiagnosticCap,
  compileTarget?: Tier,
  producerVersion?: string | null,
): Promise<SchemaLoad> {
  const read = await readText(target);
  if (!read.ok) return { ok: false, exitCode: read.exitCode };
  const loaded = await loadDatasets(datasetFiles, declarationFiles, usage);
  if (!loaded.ok) return { ok: false, exitCode: loaded.exitCode };
  const declarations = loaded.datasets.map((dataset) => dataset.declaration);
  // `undefined` stamps the release this compiler was built as; `null` is the caller's explicit
  // opt-out for bytes that measure behaviour rather than release identity, which is what the
  // committed corpus fixtures are. Among the command-line commands only `compile` spells it,
  // because only `compile` writes an artifact whose bytes another gate compares.
  const options: CompileOptions = {
    ...(compileTarget === undefined ? {} : { target: compileTarget }),
    ...(declarations.length === 0 ? {} : { datasets: declarations }),
    ...(producerVersion === undefined ? {} : { producerVersion }),
  };
  // The format is the file's extension and nothing else: a `.yaml`/`.yml` document runs the
  // YAML front door, every other name keeps the JSON meaning `compile()` has always had.
  // Inspecting first lets diagnostic reporting reuse the already-parsed tree for expression
  // excerpts without re-parsing the document.
  const format = documentFormatOf(target);
  const inspection =
    format === 'yaml' ? inspectYamlDocument(read.text) : inspectSchemaDocument(read.text);
  const compiled = compileInspected(inspection, options);
  if (!compiled.ok) {
    reportSchemaDiagnostics(
      displayPath(target),
      read.text,
      compiled.diagnostics,
      cap,
      inspection.ok ? { format, document: inspection.document } : { format },
    );
    return { ok: false, exitCode: EXIT_FAILED };
  }
  if (compiled.warnings.length > 0) reportCompileWarnings(target, compiled.warnings);
  return { ok: true, compiled, datasets: loaded.datasets };
}
