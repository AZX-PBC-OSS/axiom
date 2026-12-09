import { inspectDatasetText, installationDiagnostics } from './document.js';
import { compileCsvDataset } from './csv.js';
import type { CsvDatasetDeclaration } from './csv.js';
import { isRecord } from '@azx-pbc/axiom-runtime';
import { isUnknownArray } from '../compile/document.js';
import type {
  CompiledDataset,
  DatasetCompileResult,
  DatasetDiagnostic,
  DatasetInstallationResult,
} from './diagnostics.js';

/**
 * Supporting dataset compilation, specified in `spec/semantics/datasets-v1.md` (`[DATA-1.1.1]`–`[DATA-1.2.5]`).
 *
 * Two front-ends produce one compiled table: a JSON document, which states everything about
 * itself, and a CSV file plus the declaration a CSV cannot carry. Both pass the same
 * metaschema and semantic checks, so the format an author chooses changes only how the rows
 * are spelled.
 *
 * A schema ships a *set* of versions — a `data` table is append-only and a resolution picks
 * the version whose half-open window covers the record date — so the installation entry
 * point refuses two versions with overlapping windows or a repeated version number. That is
 * the same check the store applies when it is constructed: the compiler is where an operator
 * learns it, not the device.
 */

export type {
  CompiledDataset,
  CompiledDatasetDeclaration,
  DatasetCompileResult,
  DatasetDiagnostic,
  DatasetDiagnosticCode,
  DatasetInstallationResult,
} from './diagnostics.js';
export { diffDatasets } from './diff.js';
export type { DatasetDiff, DatasetDiffResult } from './diff.js';
export { narrowCsvDatasetDeclaration } from './declaration.js';
export type { DeclarationNarrowing } from './declaration.js';
export type { CsvDatasetDeclaration, DatasetColumnInput } from './csv.js';

/** Where one dataset document comes from. */
export type DatasetSource =
  | { readonly format: 'json'; readonly text: string }
  | {
      readonly format: 'csv';
      readonly text: string;
      /** The metadata and columns a CSV file cannot state about itself. */
      readonly declaration: CsvDatasetDeclaration;
    };

/** What a caller supplied instead of a dataset source or format, named without reading into it. */
function describeSourceValue(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  if (typeof value === 'string') return JSON.stringify(value);
  return `a value of type ${typeof value}`;
}

function invalidSource(detail: string): {
  readonly ok: false;
  readonly diagnostics: readonly DatasetDiagnostic[];
} {
  return {
    ok: false,
    diagnostics: [{ code: 'DATASET_INVALID', path: '$', detail }],
  };
}

/** Compiles one dataset document in whichever format it is written. */
export function compileDataset(source: DatasetSource): DatasetCompileResult {
  // The declared type is a closed union, but a JavaScript caller can hand over anything. This
  // door's contract is that a refusal is data, so a non-object or unknown format is answered with
  // a structured diagnostic instead of throwing a raw `TypeError`.
  if (!isRecord(source)) {
    return invalidSource(
      `the dataset source must be an object with \`format\` ("json" or "csv") and \`text\`; received ${describeSourceValue(source)}`,
    );
  }
  switch (source.format) {
    case 'json':
      return inspectDatasetText(source.text);
    case 'csv':
      return compileCsvDataset(source.text, source.declaration);
    default: {
      const unexpected: never = source;
      return invalidSource(
        `the dataset source \`format\` must be "json" or "csv"; received ${describeSourceValue(Reflect.get(unexpected, 'format'))}`,
      );
    }
  }
}

/**
 * Compiles every version of every table a schema ships, as one installation.
 *
 * A document that fails on its own is reported with its own diagnostics; a set of documents
 * that is individually valid but cannot be installed together is reported with the
 * invariant it breaks.
 */
export function compileDatasetInstallation(
  sources: readonly DatasetSource[],
): DatasetInstallationResult {
  // The declared type is a list, but a JavaScript caller can hand over anything: this door's
  // contract is that a refusal is data, so a non-list is answered with a structured diagnostic
  // instead of throwing from the walk below.
  if (!isUnknownArray(sources)) {
    return invalidSource(
      `dataset installation sources must be an array; received ${describeSourceValue(sources)}`,
    );
  }
  const datasets: CompiledDataset[] = [];
  const diagnostics: DatasetDiagnostic[] = [];
  for (const source of sources) {
    const compiled = compileDataset(source);
    if (compiled.ok) datasets.push(compiled.dataset);
    else diagnostics.push(...compiled.diagnostics);
  }
  if (diagnostics.length > 0) return { ok: false, diagnostics };
  const admission = installationDiagnostics(datasets.map((dataset) => dataset.document));
  if (admission.length > 0) return { ok: false, diagnostics: admission };
  return { ok: true, datasets };
}
