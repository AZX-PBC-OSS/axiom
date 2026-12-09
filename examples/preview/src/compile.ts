import { readFile } from 'node:fs/promises';
import { compile, compileYaml, documentFormatOf } from '@azx-pbc/axiom-compiler';
import type { CompileWarning, DocumentFormat, SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import type { AccessEntry, CompiledField, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { terminalText } from './terminal';

/**
 * Compiling the draft a preview was pointed at, with no file or terminal work beyond one read.
 *
 * A failure carries every diagnostic the compiler named, so the command can refuse to serve and
 * list all of them rather than the first.
 */
export type CompileOutcome =
  | {
      readonly ok: true;
      readonly artifact: CompiledSchema;
      readonly warnings: readonly CompileWarning[];
    }
  | { readonly ok: false; readonly diagnostics: readonly SchemaDiagnostic[] };

/** One diagnostic as a terminal line: where it is, what it is, and what to change. */
export function formatDiagnostic(diagnostic: SchemaDiagnostic): string {
  return terminalText(`${diagnostic.path}: ${diagnostic.code}: ${diagnostic.detail}`);
}

/**
 * Compiles the document text; a document the compiler refuses states every reason.
 *
 * The format is chosen by the file extension at the caller, never by reading the text. JSON
 * remains the default so an existing caller that hands over a string is unchanged; a preview
 * pointed at a `.yaml` file passes `'yaml'` and gets the same artifact.
 */
export function compileDocumentText(text: string, format: DocumentFormat = 'json'): CompileOutcome {
  const result = format === 'yaml' ? compileYaml(text) : compile(text);
  if (!result.ok) return { ok: false, diagnostics: result.diagnostics };
  return { ok: true, artifact: result.schema, warnings: result.warnings };
}

/** Compiles one document file. A read failure is the caller's to report; a refusal is returned. */
export async function compileDocumentFile(path: string): Promise<CompileOutcome> {
  const text = await readFile(path, 'utf8');
  return compileDocumentText(text, documentFormatOf(path));
}

/** Every declared field of an artifact, a repeating record's members included. */
function visitFields(
  fields: readonly CompiledField[],
  visit: (field: CompiledField) => void,
): void {
  for (const field of fields) {
    visit(field);
    if (field.fields !== undefined) visitFields(field.fields, visit);
  }
}

/**
 * The access answer this preview assumes: an author may write every field of their own draft.
 *
 * The runtime resolves any field an overlay does not mention to `read_only`, so every member of a
 * repeating record is named here too — a member is its own field reference.
 */
export function editableAccess(artifact: CompiledSchema): readonly AccessEntry[] {
  const entries: AccessEntry[] = [];
  visitFields(artifact.fields, (field) => {
    entries.push({ fieldId: field.fieldId, access: 'read_write' });
  });
  return entries;
}
