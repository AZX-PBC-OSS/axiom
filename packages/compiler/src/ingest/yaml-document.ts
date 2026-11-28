import type { SchemaDiagnostic } from '../schema/diagnostic.js';
import { ingestGuidance, ingestJsonDocument, nonTextIngestRefusal } from './document.js';
import type { DocumentFormat, IngestedDocument } from './document.js';
import { parseRestrictedYaml } from './yaml.js';
import type { YamlRefusal } from './yaml.js';

/**
 * The YAML front door, and the dispatch that picks a front door by the caller's stated format.
 *
 * This module is deliberately separate from `document.ts`: it is the only compiler module that
 * reaches the `yaml` parser, so a browser bundle whose entry imports `compile` never carries the
 * parser (`test/packaging/size-budget` holds the measured cost). The module is reachable from
 * `compileYaml`, `compileDocument` and the CLI, which all need it.
 */

function yamlIngestDiagnostic(refusal: YamlRefusal): SchemaDiagnostic {
  return {
    code: 'YAML_INGEST_ERROR',
    path: refusal.path,
    detail: `${refusal.detail}${ingestGuidance(refusal.reason)}`,
    ...(refusal.offset === undefined ? {} : { offset: refusal.offset }),
    offsetSource: 'document',
  };
}

/**
 * Ingests one document's text as the plain value the rest of the compiler validates, reading it
 * through the strict YAML profile in `yaml.ts`: anchors and aliases resolve into a plain value,
 * the constructs JSON cannot express are refused, and the value then crosses the same
 * restriction walk the JSON reader applies. Nothing downstream knows which spelling was used.
 */
export function ingestYamlDocument(source: string): IngestedDocument {
  if (typeof source !== 'string') return nonTextIngestRefusal(source, 'YAML_INGEST_ERROR');
  const ingested = parseRestrictedYaml(source);
  if (ingested.ok) return { ok: true, value: ingested.value };
  return { ok: false, diagnostics: [yamlIngestDiagnostic(ingested.refusal)] };
}

/**
 * Ingests one document by the format its caller named. The format comes from a path extension,
 * never from sniffing the text, so a `.json` file is always read by the JSON reader and a
 * `.yaml`/`.yml` file by the YAML one.
 */
export function ingestDocument(source: string, format: DocumentFormat): IngestedDocument {
  return format === 'yaml' ? ingestYamlDocument(source) : ingestJsonDocument(source);
}
