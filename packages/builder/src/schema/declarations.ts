import { recordIndexFromDeclarations } from '@azx-pbc/axiom-runtime';
import type { CompiledField, FieldOption, RecordIndex } from '@azx-pbc/axiom-runtime';
import type { AuthoringDocument, AuthoringField, AuthoringOption } from './document.js';

/**
 * One authored option as the index reads it.
 *
 * The index decides which codes a field's domain offers and what each one's label is; a code's
 * availability, its reason and its alternatives are decided at evaluation, so they are dropped here
 * rather than forcing the authored source text and the compiled AST into one type (see
 * `indexableField` for the same split on `rowsFrom`).
 */
function indexableOption(option: AuthoringOption): FieldOption {
  return {
    code: option.code,
    labelKey: option.labelKey,
    ...(option.deprecated === undefined ? {} : { deprecated: option.deprecated }),
  };
}

/**
 * One authored declaration as the index reads it.
 *
 * A draft's `rowsFrom` is the Expr v1 source an author wrote, while the artifact's `rowsFrom` is
 * the AST the compiler derives from it; the reader index never consults the member, so it is
 * dropped here rather than forcing the two representations into one type. Every other member is
 * shared with the compiled declaration.
 */
function indexableField(field: AuthoringField): CompiledField {
  const { rowsFrom: _rowsFrom, fields: members, options, ...rest } = field;
  return {
    ...rest,
    ...(options === undefined ? {} : { options: options.map(indexableOption) }),
    ...(members === undefined ? {} : { fields: members.map(indexableField) }),
  };
}

/**
 * The index a draft's expressions are read against.
 *
 * A draft may not compile, so the index is derived from the declarations it holds rather than
 * from an artifact. It is the runtime's own reader index — the fields by dotted path and the
 * context roots a path may name — so a projection, an impact report and an evaluation resolve a
 * path to the same declaration instead of each carrying a resolver.
 *
 * The root set carries the reserved `record_date` and `schema_version` the runtime always
 * resolves, so a rule may read `context.record_date` without the document declaring it.
 */
export function documentIndex(document: AuthoringDocument): RecordIndex {
  return recordIndexFromDeclarations(document.fields.map(indexableField), document.context?.roots);
}
