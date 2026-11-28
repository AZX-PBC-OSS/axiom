import { compile, compileInspected, sourceTextRefusal } from './compile.js';
import type { CompileOptions, CompileResult } from './compile/types.js';
import type { DocumentFormat } from './ingest/document.js';
import { inspectYamlDocument } from './schema/validate-yaml.js';

/**
 * The YAML authoring front door.
 *
 * YAML is a second spelling of the same document, not a second language: the strict reader in
 * `ingest/yaml.ts` resolves anchors and aliases into a plain value and refuses the constructs
 * JSON cannot express, then the same inspection, language and artifact stages `compile()` runs
 * see it. `compile()` keeps its JSON meaning, so an existing caller cannot silently start
 * accepting a different grammar.
 *
 * This module is separate from `compile.ts` on purpose: it is the only place the compiler's
 * compile path reaches `yaml`, so an import of `compile` alone does not carry the parser into a
 * browser or device bundle (`test/packaging/size-budget` holds the measured cost).
 */

export function compileYaml(source: string, options: CompileOptions = {}): CompileResult {
  const refusal = sourceTextRefusal(source, 'YAML_INGEST_ERROR');
  if (refusal !== undefined) return refusal;
  return compileInspected(inspectYamlDocument(source), options);
}

/**
 * Compiles one document by the format its path names. The format is chosen by the caller from
 * the extension, never sniffed from the text, so a `.json` document is always read by the JSON
 * reader and a `.yaml`/`.yml` document by the YAML one.
 */
export function compileDocument(
  source: string,
  format: DocumentFormat,
  options: CompileOptions = {},
): CompileResult {
  return format === 'yaml' ? compileYaml(source, options) : compile(source, options);
}
