import type { DatasetDeclaration, LookupTableDocument } from '@azx-pbc/axiom-runtime';

/**
 * The dataset compiler's verdicts (`spec/semantics/datasets-v1.md` §1–3) and internal
 * presentation-label bounding helpers for prose details and CLI output.
 *
 * A dataset problem is located the way an author debugs it: the table row and the column
 * that disagree, plus the document path every compiler diagnostic already uses. A row is
 * the table's own 1-based row number — for a CSV that is the first line after the header
 * — so a JSON row and a CSV row report the same way.
 *
 * `CSV_BOUNDS` and `DATASET_BOUNDS` enforce the unified dataset bounds declared in
 * `datasets/limits.ts` (input bytes, rows or entries, logical columns, and cell bytes) before
 * rows are typed or schema-validated: CSV datasets emit `CSV_BOUNDS` and JSON datasets emit
 * `DATASET_BOUNDS`, naming the row and column or byte offset where the limit was crossed.
 */
export type DatasetDiagnosticCode =
  | 'JSON_INGEST_ERROR'
  | 'DATASET_INVALID'
  | 'DATASET_BOUNDS'
  | 'INVALID_HEADER'
  | 'INVALID_CELL'
  | 'INVALID_ROW'
  | 'CSV_BOUNDS'
  | 'DUPLICATE_IDENTIFIER'
  | 'DUPLICATE_KEY'
  | 'OVERLAPPING_WINDOW';

export interface DatasetDiagnostic {
  readonly code: DatasetDiagnosticCode;
  /** The 1-based table row the problem is in; absent for a table-level problem. */
  readonly row?: number;
  /** The declared column the problem is in, or the header cell that should hold one. */
  readonly column?: string;
  /** Where in the document, as `$.rows[0].key[1]`; `$` for the whole table. */
  readonly path: string;
  readonly detail: string;
}

/** A table that passed every check, with the declared shape an expression is typed against. */
export interface CompiledDataset {
  readonly document: LookupTableDocument;
  readonly declaration: CompiledDatasetDeclaration;
}

/**
 * A compiled declaration, carrying the version of the table it describes.
 *
 * The expression-facing shape (`DatasetDeclaration`) is deliberately version-free: a declaration
 * types a table's kind, binding, columns and hit policy, none of which a version changes. The
 * compile still has to compare the document's `datasetRef` pin with the table the caller supplied,
 * and the pin is a version, so the version travels beside the shape rather than being dropped.
 */
export interface CompiledDatasetDeclaration extends DatasetDeclaration {
  readonly tableVersion: number;
  /**
   * The restricted-JCS SHA-256 of the document this declaration was compiled from, which is the
   * digest the artifact pins and the store records as a resolution's `tableSha256` (`DATA-4.1.2`).
   * It is computed here, where the rows are, because the expression-facing shape deliberately
   * carries no rows and a declaration built without them cannot bind the table's bytes.
   */
  readonly sha256: string;
}

/** One dataset's verdict. */
export type DatasetCompileResult =
  | { readonly ok: true; readonly dataset: CompiledDataset }
  | { readonly ok: false; readonly diagnostics: readonly DatasetDiagnostic[] };

/** Every version of every table a schema ships with, or the reasons it cannot. */
export type DatasetInstallationResult =
  | { readonly ok: true; readonly datasets: readonly CompiledDataset[] }
  | { readonly ok: false; readonly diagnostics: readonly DatasetDiagnostic[] };

const MAX_DIAGNOSTIC_LABEL_CODE_POINTS = 64;
const MAX_DIAGNOSTIC_PATH_CODE_POINTS = 256;

/**
 * Bounds an untrusted identifier or unit label to at most `MAX_DIAGNOSTIC_LABEL_CODE_POINTS`
 * (64) code points for prose or CLI presentation without splitting UTF-16 surrogate pairs.
 *
 * The 64-code-point ceiling matches `spec/metaschema/dataset.v1.json` `$defs.identifier`
 * (`^[a-z][a-z0-9_]{0,63}$`), so legal identifiers are never truncated. Values past the
 * ceiling keep their first 64 code points plus a three-ASCII-dot (`...`) truncation suffix
 * (yielding at most 67 code points).
 */
export function boundedDiagnosticLabel(text: string): string {
  const codePoints = Array.from(text);
  if (codePoints.length <= MAX_DIAGNOSTIC_LABEL_CODE_POINTS) return text;
  return `${codePoints.slice(0, MAX_DIAGNOSTIC_LABEL_CODE_POINTS).join('')}...`;
}

/**
 * Bounds a dataset diagnostic document path for CLI presentation without altering legal paths.
 *
 * Each `.`-separated segment is bounded with `boundedDiagnosticLabel`, and the joined path is
 * capped at `MAX_DIAGNOSTIC_PATH_CODE_POINTS` (256) code points (plus `...` if exceeded) on
 * code-point boundaries so UTF-16 surrogate pairs are never split. Every legal dataset path
 * (such as `$.rows[50000].output.<64-char-id>`) stays unchanged, while oversized member names
 * and pathological dotted keys are strictly bounded in CLI stderr.
 */
export function boundedDiagnosticPath(path: string): string {
  const bounded = path.split('.').map(boundedDiagnosticLabel).join('.');
  const codePoints = Array.from(bounded);
  if (codePoints.length <= MAX_DIAGNOSTIC_PATH_CODE_POINTS) return bounded;
  return `${codePoints.slice(0, MAX_DIAGNOSTIC_PATH_CODE_POINTS).join('')}...`;
}
