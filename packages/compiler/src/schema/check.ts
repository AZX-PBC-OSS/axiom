import { compile } from '../compile.js';
import type { CompileOptions } from '../compile/types.js';
import type { SchemaCheck } from './diagnostic.js';

/**
 * The document's verdict, in the one state an author can publish: `compile()`'s own answer.
 *
 * This is the call a browser preview makes while an author types, so it must not be cheaper
 * than the verdict it appears to give. It runs the whole compile — ingestion, the closed
 * metaschema, the semantic walkers, the expression language, the message compiler and the
 * cross-checks — and discards the artifact: a document that parses but does not type, or a
 * message that interpolates an unbound parameter, is refused here exactly as `axiom-cli check` and
 * a build step refuse it. A preview that ran only the metaschema would show a typo path or an
 * unbalanced parenthesis as valid until the document reached the command line.
 *
 * The entry lives here rather than beside the document walkers because `compile()` imports
 * those walkers; putting this wrapper in the same module would make the two import each other.
 *
 * It forwards `options` unchanged, so a preview compiled against pinned tables or under a
 * different regex policy answers exactly what the build will. A preview that dropped them
 * refused a document the build accepts, which is the one failure an author cannot diagnose.
 */
export function checkSchema(source: string, options: CompileOptions = {}): SchemaCheck {
  const compiled = compile(source, options);
  if (!compiled.ok) return compiled;
  return {
    ok: true,
    schemaId: compiled.schema.schemaId,
    schemaVersion: compiled.schema.schemaVersion,
  };
}
