import { ingestYamlDocument } from '../ingest/yaml-document.js';
import type { Inspection } from './diagnostic.js';
import type { InspectionScope } from './validate.js';
import { inspectIngested } from './validate.js';

/**
 * Ingests and checks a document authored in YAML.
 *
 * The YAML front door resolves anchors and aliases into a plain value and refuses the syntax
 * JSON cannot express (a custom tag, a merge key, a second document) before the same
 * `inspectParsedDocument` walk the JSON path runs sees it. Nothing downstream knows which
 * spelling the author used.
 *
 * This module exists so `schema/validate.ts` does not import the YAML reader: the entry that
 * compiles JSON must not carry the `yaml` parser, and the parser is reachable only from here.
 */
export function inspectYamlDocument(
  source: string,
  scope: InspectionScope = 'artifact',
): Inspection {
  return inspectIngested(ingestYamlDocument(source), scope);
}
