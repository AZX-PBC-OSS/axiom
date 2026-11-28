import { JsonIngestError, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import type { JsonIngestReason } from '@azx-pbc/axiom-runtime';
import type { SchemaDiagnostic } from '../schema/diagnostic.js';
import type { YamlRefusalReason } from './yaml.js';

/**
 * The two authoring spellings, and the boundary that reads JSON.
 *
 * A document is written as JSON or as YAML; the artifact is JSON either way. The format is
 * chosen from the file extension and nothing else, so a `.json` file that happens to parse as
 * YAML is still read as JSON and a `.yaml` file is never sniffed. Central input (`-`) has no
 * extension, so it keeps the JSON meaning the command line has always given it.
 *
 * YAML lives in `yaml-document.ts` rather than behind the `format` argument here. `yaml`
 * declares no `sideEffects` flag, so a bundler cannot drop it once this module imports it —
 * even for a caller that only compiles JSON. Keeping the two readers in separate modules is
 * what makes an import of `compile` cost the JSON reader alone; `test/packaging/size-budget`
 * holds the result.
 */
export type DocumentFormat = 'json' | 'yaml';

/** The format a path names, by extension alone. */
export function documentFormatOf(path: string): DocumentFormat {
  const lower = path.toLowerCase();
  return lower.endsWith('.yaml') || lower.endsWith('.yml') ? 'yaml' : 'json';
}

/** One document read into the plain value the restriction profile admits. */
export type IngestedDocument =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly diagnostics: readonly SchemaDiagnostic[] };

/**
 * The repair an ingestion refusal implies, where one form has a second spelling an author
 * reaches for. A number outside the canonical profile is almost always a decimal or a money
 * amount written the way a calculator would show it, so the refusal says how the wire contract
 * spells it instead. The JSON and YAML front doors share this sentence, so one value refused
 * by both reads the same.
 */
export function ingestGuidance(reason: JsonIngestReason | YamlRefusalReason): string {
  return reason === 'integer'
    ? '; write decimals and money minor units as canonical decimal strings, never as JSON numbers'
    : '';
}

function jsonIngestDiagnostic(cause: JsonIngestError): SchemaDiagnostic {
  return {
    code: 'JSON_INGEST_ERROR',
    path: cause.path === '' ? '$' : cause.path,
    detail: `${cause.message}${ingestGuidance(cause.reason)}`,
    offset: cause.offset,
    offsetSource: 'document',
  };
}

/** What a caller supplied instead of document text, named without reading into it. */
function describeSource(source: unknown): string {
  if (source === null) return 'null';
  if (Array.isArray(source)) return 'an array';
  return `a value of type ${typeof source}`;
}

/**
 * The refusal sentence a non-text source earns before any text reader sees it, or `undefined`
 * when the caller supplied a string.
 *
 * The declared type is text, but a JavaScript caller can hand over anything: a request body,
 * a stored value, or the result of a failed read. Every text front door checks this predicate
 * and answers with a tagged diagnostic at `$` rather than letting a reader's `TypeError` escape.
 */
export function nonTextSourceDetail(source: unknown, subject = 'the document'): string | undefined {
  if (typeof source === 'string') return undefined;
  return `${subject} must be supplied as text; received ${describeSource(source)}`;
}

/**
 * The refusal a non-text source earns before either authoring reader sees it.
 */
export function nonTextIngestRefusal(
  source: unknown,
  code: 'JSON_INGEST_ERROR' | 'YAML_INGEST_ERROR',
): IngestedDocument {
  return {
    ok: false,
    diagnostics: [
      {
        code,
        path: '$',
        detail: `the document must be supplied as text; received ${describeSource(source)}`,
      },
    ],
  };
}

/**
 * Ingests one JSON document's text as the plain value the restriction profile admits.
 *
 * A non-text source is refused as ingestion data here, so `compile`'s guard is not the only
 * place the contract is kept: a caller that reads a file and forwards the result crosses the
 * same boundary.
 */
export function ingestJsonDocument(source: string): IngestedDocument {
  if (typeof source !== 'string') return nonTextIngestRefusal(source, 'JSON_INGEST_ERROR');
  try {
    return { ok: true, value: parseRestrictedJson(source) };
  } catch (cause) {
    if (!(cause instanceof JsonIngestError)) throw cause;
    return { ok: false, diagnostics: [jsonIngestDiagnostic(cause)] };
  }
}
