/**
 * The runtime boundary of a CSV declaration.
 *
 * `CsvDatasetDeclaration` names the members the CSV front-end reads before the assembled
 * document reaches the closed dataset metaschema. A declaration is authored as JSON, so it
 * arrives as `unknown`; this is the one place that turns it into the type, and it checks only
 * the members the front-end dereferences. Every semantic rule — the identifier grammar, a
 * window on a `data` table only, `collectLimit` under COLLECT, a non-empty key — belongs to
 * the metaschema, which reports it with the same path.
 *
 * The checked object is handed on as it arrived: rebuilding it would drop an undeclared
 * member the closed metaschema still has to refuse.
 */
import { DATASET_SCALAR_PRIMITIVES, isRecord, isScalarPrimitive } from '@azx-pbc/axiom-runtime';
import type { CsvDatasetDeclaration } from './csv.js';

/** How a refusal lists the primitives, derived from the runtime's one registry. */
const SCALAR_PRIMITIVE_LIST: string = DATASET_SCALAR_PRIMITIVES.join(', ');

/** The first member that is not the shape the declaration type states. */
interface DeclarationDefect {
  readonly path: string;
  readonly detail: string;
}

/** A declaration read from untrusted JSON, or the member that is not the shape it declares. */
export type DeclarationNarrowing =
  | { readonly ok: true; readonly declaration: CsvDatasetDeclaration }
  | { readonly ok: false; readonly path: string; readonly detail: string };

/** Walks the members in declaration order and names the first one of the wrong shape. */
function declarationDefect(value: unknown): DeclarationDefect | undefined {
  if (!isRecord(value)) return { path: '$', detail: 'a declaration is a JSON object' };
  if (typeof value['tableId'] !== 'string') {
    return { path: '$.tableId', detail: 'tableId must be text' };
  }
  if (typeof value['tableVersion'] !== 'number') {
    return { path: '$.tableVersion', detail: 'tableVersion is a number' };
  }
  const binding = value['binding'];
  if (binding !== 'behavior' && binding !== 'data') {
    return { path: '$.binding', detail: 'binding is `behavior` or `data`' };
  }
  const kind = value['kind'];
  if (kind !== 'lookup' && kind !== 'decision_table') {
    return {
      path: '$.kind',
      detail: 'a CSV declaration compiles `lookup` or `decision_table`',
    };
  }
  const hitPolicy = value['hitPolicy'];
  if (hitPolicy !== 'UNIQUE' && hitPolicy !== 'FIRST' && hitPolicy !== 'COLLECT') {
    return { path: '$.hitPolicy', detail: 'hitPolicy is `UNIQUE`, `FIRST` or `COLLECT`' };
  }
  const collectLimit = value['collectLimit'];
  if (collectLimit !== undefined && typeof collectLimit !== 'number') {
    return { path: '$.collectLimit', detail: 'collectLimit is a number' };
  }
  const effectiveFrom = value['effectiveFrom'];
  if (effectiveFrom !== undefined && typeof effectiveFrom !== 'string') {
    return { path: '$.effectiveFrom', detail: 'effectiveFrom is a date string' };
  }
  const effectiveTo = value['effectiveTo'];
  if (effectiveTo !== undefined && typeof effectiveTo !== 'string') {
    return { path: '$.effectiveTo', detail: 'effectiveTo is a date string' };
  }
  const columns = value['columns'];
  if (!Array.isArray(columns)) {
    return { path: '$.columns', detail: 'columns is an array of column declarations' };
  }
  for (const [index, column] of columns.entries()) {
    const at = `$.columns[${String(index)}]`;
    if (!isRecord(column)) return { path: at, detail: 'a column is a JSON object' };
    if (typeof column['columnId'] !== 'string') {
      return { path: `${at}.columnId`, detail: 'columnId is a string' };
    }
    const primitive = column['primitive'];
    if (!isScalarPrimitive(primitive)) {
      return {
        path: `${at}.primitive`,
        detail: `primitive is one of ${SCALAR_PRIMITIVE_LIST}`,
      };
    }
    const role = column['role'];
    if (role !== 'key' && role !== 'output') {
      return { path: `${at}.role`, detail: 'role is `key` or `output`' };
    }
  }
  return undefined;
}

/**
 * Whether `value` is a CSV declaration.
 *
 * The predicate is the only unchecked step in the module, and it delegates to the walk above
 * so the two cannot disagree; its purpose is to hand the original object on with every member
 * it arrived with.
 */
function isCsvDatasetDeclaration(value: unknown): value is CsvDatasetDeclaration {
  return declarationDefect(value) === undefined;
}

/**
 * Reads one declaration from untrusted JSON, naming the member that is not the shape the CSV
 * front-end requires. The defect's `path` is a document path, so an author can go to it.
 */
export function narrowCsvDatasetDeclaration(value: unknown): DeclarationNarrowing {
  if (isCsvDatasetDeclaration(value)) return { ok: true, declaration: value };
  // A refusal here is a defect: the predicate above is this same walk, so the fallback exists
  // only to keep the return total without asserting the fact the predicate already proved.
  const defect = declarationDefect(value) ?? {
    path: '$',
    detail: 'a declaration is a JSON object',
  };
  return { ok: false, path: defect.path, detail: defect.detail };
}
