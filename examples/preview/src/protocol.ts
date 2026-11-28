import { readArtifact } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * What the preview server hands the page: one compiled draft, the access answer it assumes, and
 * where the draft came from.
 *
 * The access answer is the server's decision, not the document's. This preview is an author's own
 * draft, so every declared field — a repeating record's members included — is `read_write`.
 */
export interface PreviewDocument {
  readonly documentPath: string;
  readonly artifact: CompiledSchema;
  readonly access: readonly AccessEntry[];
}

/** The server's answer to one submit: the canonical report, or why it could not be decided. */
export type SubmitAnswer =
  | {
      readonly kind: 'report';
      /** The restricted canonical spelling of the evaluation report. */
      readonly report: string;
      /** The report's status: `PASS`, `FAIL`, `UNKNOWN` or `DEFERRED`. */
      readonly verdict: string;
    }
  | { readonly kind: 'refused'; readonly detail: string };

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The access entries the page is allowed to see.
 *
 * A malformed entry is dropped rather than widening the page's writes: the preview only ever
 * sends `read_write`, so anything else is an answer the host did not state.
 */
function readAccess(value: unknown): readonly AccessEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: AccessEntry[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const fieldId = entry['fieldId'];
    if (typeof fieldId === 'string' && entry['access'] === 'read_write') {
      entries.push({ fieldId, access: 'read_write' });
    }
  }
  return entries;
}

/**
 * The document the server embedded in the page, read back through the runtime's own artifact
 * door. The page trusts its own origin, not the bytes: an artifact the runtime refuses is named
 * here rather than painted.
 */
export function readPreviewDocument(value: unknown): PreviewDocument {
  if (!isRecord(value)) throw new Error('the preview data is not an object');
  const documentPath = value['documentPath'];
  if (typeof documentPath !== 'string') throw new Error('the preview data names no document');
  const admission = readArtifact(value['artifact']);
  if (!admission.ok) {
    throw new Error(`the preview artifact ${admission.refusal.path}: ${admission.refusal.detail}`);
  }
  return {
    documentPath,
    artifact: admission.artifact,
    access: readAccess(value['access']),
  };
}

/** One answer to a submit, as the page reads it from JSON. */
export function readSubmitAnswer(value: unknown): SubmitAnswer {
  if (!isRecord(value)) return { kind: 'refused', detail: 'the server sent no answer' };
  if (value['kind'] === 'report' && typeof value['report'] === 'string') {
    return {
      kind: 'report',
      report: value['report'],
      verdict: typeof value['verdict'] === 'string' ? value['verdict'] : 'UNKNOWN',
    };
  }
  return {
    kind: 'refused',
    detail: typeof value['detail'] === 'string' ? value['detail'] : 'the server refused the submit',
  };
}
