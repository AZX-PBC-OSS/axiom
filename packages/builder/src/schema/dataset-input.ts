import { compileDataset } from '@azx-pbc/axiom-compiler';
import type { CompiledDatasetDeclaration, SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import type { AuthoringDocument } from './document.js';
import { serializeDocument } from './document.js';
import type { AuthoredDatasetDocument } from './dataset.js';

/**
 * The tables a host holds, as a build, a preview or a diff reads them.
 *
 * A document's `datasetRef` states only a table id and the version it pins: the columns, kind and
 * clock binding a rule is checked against live in the table's own document. A host therefore has
 * to hand those documents to every entry that compiles the schema, and the authoring API takes
 * them in the shape the host already has — the authored document, or the store editing it — and
 * compiles them here, once, rather than asking the host to re-implement the pin walk.
 */
export type DatasetInput = AuthoredDatasetDocument | DatasetSource;

/** The only member this module reads from a dataset store, so the store is an input without a cycle. */
export interface DatasetSource {
  getState(): { readonly document: AuthoredDatasetDocument };
}

/** Whether an input is the store editing a table rather than the table document itself. */
function isDatasetSource(input: DatasetInput): input is DatasetSource {
  return 'getState' in input && typeof input.getState === 'function';
}

/** The authored document behind one input. */
function documentOf(input: DatasetInput): AuthoredDatasetDocument {
  return isDatasetSource(input) ? input.getState().document : input;
}

/** The compiled declarations a build may pass to the compiler, or the reason one is not readable. */
export type DatasetDeclarations =
  | { readonly ok: true; readonly declarations: readonly CompiledDatasetDeclaration[] }
  | { readonly ok: false; readonly diagnostic: SchemaDiagnostic };

/**
 * The compiled declarations of the tables this document pins.
 *
 * Selection is the document's own pin list, not the host's whole catalogue: a build compiles the
 * tables the artifact will promise, and a table the document does not pin cannot reach it. An
 * input for another table is ignored rather than refused — a host holds a library, not a defect —
 * while a pinned table the inputs do not carry is left for the compiler, whose
 * `DATASET_DECLARATION_MISSING` names the table and version and is the same refusal a `compile()`
 * caller already reads.
 *
 * An input that is not a table the dataset compiler admits is the one case answered here: its
 * diagnostic would otherwise be lost (the schema compiler trusts declarations), so it is restated
 * as a build diagnostic naming the table and the dataset compiler's own cause.
 */
function datasetDeclarationsFor(
  document: AuthoringDocument,
  inputs: readonly DatasetInput[] | undefined,
): DatasetDeclarations {
  if (inputs === undefined || inputs.length === 0) return { ok: true, declarations: [] };
  const pins = new Map(
    (document.datasets ?? []).map((pin, index) => [pin.tableId, { ...pin, index }]),
  );
  const declarations: CompiledDatasetDeclaration[] = [];
  for (const input of inputs) {
    const table = documentOf(input);
    const pin = pins.get(table.tableId);
    if (pin === undefined) continue;
    const compiled = compileDataset({ format: 'json', text: serializeDocument(table) });
    if (!compiled.ok) {
      const first = compiled.diagnostics[0];
      return {
        ok: false,
        diagnostic: {
          code: 'DATASET_DECLARATION_MISSING',
          path: `$.datasets[${String(pin.index)}]`,
          detail: `table \`${table.tableId}\` version ${String(table.tableVersion)} is not a table the dataset compiler admits${
            first === undefined ? '' : `: ${first.code} at ${first.path} — ${first.detail}`
          }; repair the table before building a schema that pins it`,
        },
      };
    }
    declarations.push(compiled.dataset.declaration);
  }
  return { ok: true, declarations };
}

/** The declarations a caller supplied directly, plus those resolved from its tables. */
export function withDatasetDeclarations(
  document: AuthoringDocument,
  supplied: readonly CompiledDatasetDeclaration[] | undefined,
  inputs: readonly DatasetInput[] | undefined,
): DatasetDeclarations {
  const resolved = datasetDeclarationsFor(document, inputs);
  if (!resolved.ok) return resolved;
  return { ok: true, declarations: [...(supplied ?? []), ...resolved.declarations] };
}
