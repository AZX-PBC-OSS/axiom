import { compileDataset } from '@azx-pbc/axiom-compiler';
import type { DatasetDiagnostic } from '@azx-pbc/axiom-compiler';
import type { AuthoredDatasetDocument } from '../schema/dataset.js';
import { serializeDocument } from '../schema/document.js';
import { authoringRefusal, datasetDiagnosticRefusal } from './refusals.js';
import type { AuthoringRefusal } from './refusals.js';

/**
 * The gate a candidate dataset passes before it becomes the dataset store's state.
 *
 * The dataset compiler is the authority: its restricted-JSON ingestion, closed metaschema and
 * semantic checks all run over the exact text the store would hand a build, so a state the store
 * commits is a table the compiler admits. The refusals re-state the compiler's answer in the
 * store's vocabulary; nothing here is a second copy of a rule.
 *
 * The store's starting document is the one exception: `createDatasetTable` returns a draft with no
 * `values` or `columns` yet, so its diagnostics are reported on the state rather than refusing an
 * open. Every dispatch that follows is held to the full gate.
 */

/** Whether a candidate dataset may become the store's state, and why it may not. */
export type DatasetCandidateCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

/** The first reason the compiler refuses one document, as the store's refusal. */
function refused(diagnostics: readonly DatasetDiagnostic[]): DatasetCandidateCheck {
  const first = diagnostics[0];
  if (first === undefined) {
    return {
      ok: false,
      refusal: authoringRefusal(
        'INVALID_STRUCTURE',
        '$',
        'the dataset compiler refused the document and stated no reason',
      ),
    };
  }
  return { ok: false, refusal: datasetDiagnosticRefusal(first) };
}

/** Checks one candidate table against the dataset compiler. */
export function checkDatasetCandidate(document: AuthoredDatasetDocument): DatasetCandidateCheck {
  const compiled = compileDataset({ format: 'json', text: serializeDocument(document) });
  return compiled.ok ? { ok: true } : refused(compiled.diagnostics);
}

/**
 * The diagnostics a starting table reports.
 *
 * A caller may hand the store a draft it built itself; the state has to describe what a build would
 * say about it, so the compiler's whole verdict is read here rather than only on the first dispatch
 * that is refused.
 */
export function initialDatasetDiagnostics(
  document: AuthoredDatasetDocument,
): readonly DatasetDiagnostic[] {
  const compiled = compileDataset({ format: 'json', text: serializeDocument(document) });
  return compiled.ok ? [] : compiled.diagnostics;
}
