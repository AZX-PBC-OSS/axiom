import { compile } from '@azx-pbc/axiom-compiler';
import type { CompileOptions, SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import type { ShapeOfDocument, TypedArtifact } from '@azx-pbc/axiom-runtime';
import { serializeDocument } from './schema/document.js';
import type { AuthoringDocument } from './schema/document.js';

/**
 * One document authored in source, compiled at the definition and remembered in the type.
 *
 * `defineDocument` is the typed front door to an authored literal. The artifact it returns is the
 * compiler's own `CompiledSchema` — the value a `FormProvider` already takes — and the literal's
 * shape rides beside it in the type: the declared field ids, each field's row-key requirement,
 * the record's member types where the primitive makes them knowable, and the declared rule ids.
 * `@azx-pbc/axiom-react`'s typed hooks read that shape, so `useField(def, 'f_total')` names a
 * declared id and a row key is stated only where the declaration holds rows.
 *
 * The document literal is read through the same canonical restricted-JSON text the CLI and the
 * compiler's other doors read, so a definition is held to the closed contract exactly as a stored
 * document is. A refusal is thrown rather than returned: the value is authored in source, the
 * module cannot stand without it, and a build that silently carried on would defer the failure to
 * the first render. Every diagnostic stays attached, so a bundler or test reports the document
 * path and the repair as the compiler stated them.
 */
export class DefinitionError extends Error {
  /** The document's `schemaId`, so a refusal names the definition that failed. */
  readonly schemaId: string;
  /** Every reason the document did not compile, in the compiler's own order. */
  readonly diagnostics: readonly SchemaDiagnostic[];

  constructor(schemaId: string, diagnostics: readonly SchemaDiagnostic[]) {
    const first = diagnostics[0];
    super(
      first === undefined
        ? `schema \`${schemaId}\` did not compile`
        : `schema \`${schemaId}\` did not compile: ${first.code} at ${first.path}: ${first.detail}`,
    );
    this.name = 'DefinitionError';
    this.schemaId = schemaId;
    this.diagnostics = diagnostics;
  }
}

/**
 * Compiles one authored document literal and returns the artifact its typed bindings read.
 *
 * The `const` type parameter is what keeps the literal: without it the field ids would widen to
 * `string` and the artifact would carry no shape worth having. State the document inline, or
 * declare it `as const`, and the returned value narrows every binding to the declarations below.
 */
export function defineDocument<const Document extends AuthoringDocument>(
  document: Document,
  options: CompileOptions = {},
): TypedArtifact<ShapeOfDocument<Document>> {
  const result = compile(serializeDocument(document), options);
  if (!result.ok) throw new DefinitionError(document.schemaId, result.diagnostics);
  return result.schema;
}
