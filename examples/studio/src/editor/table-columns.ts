import type {
  AuthoringDocument,
  AuthoringField,
  FieldPrimitiveSpec,
  MemberFieldSpec,
} from '@azx-pbc/axiom-builder';
import type { GeneratedNames } from '../copy.js';

/**
 * The vocabulary a table of rows is authored with.
 *
 * A table's columns are its members, so a column type is a `(primitive, control)` pair the
 * compiler's matrix pairs, not a second shape language. The set is deliberately the five kinds a
 * line-item table needs — text, number, money, date, yes/no — and it is the same set the rail's
 * column editor offers after the table exists. A type the store refuses (an option-bearing
 * control with no domain, a signature with no coverage) is not offered, because a column's
 * domain is the author's and this sheet is where it is stated.
 */

/** One column kind an author can choose. */
export type TableColumnType = 'text' | 'number' | 'money' | 'date' | 'boolean';

/** One column while it is being authored, before the store has minted its id. */
export interface TableColumnDraft {
  /** Stable in the editor, so reorder and removal keep each row's inputs. */
  readonly id: string;
  readonly name: string;
  readonly type: TableColumnType;
}

/** The column kinds, in the order the sheet lists them. */
export const TABLE_COLUMN_TYPES: readonly TableColumnType[] = [
  'text',
  'number',
  'money',
  'date',
  'boolean',
];

/** A module counter for draft identities; it never reaches the document. */
let nextColumnId = 1;

/** A fresh draft identity, unique for the life of the page. */
export function freshColumnId(): string {
  const id = `column_${String(nextColumnId)}`;
  nextColumnId += 1;
  return id;
}

/**
 * A new column row, named in the document's own language.
 *
 * The name becomes the column's label text, and the store files a minted label under the
 * document's default language, so `names` is the document's, never the page's.
 */
export function newColumn(
  index: number,
  names: Pick<GeneratedNames, 'column'>,
  type: TableColumnType = 'text',
): TableColumnDraft {
  return { id: freshColumnId(), name: names.column(index), type };
}

/**
 * The ids already spoken for: every declared field, plus the first segment of every message key
 * filed under `trail`.
 *
 * A removed declaration leaves its label text in the catalogue. The store mints a label key from
 * a declaration's trail, so reusing the id would mint a key that already exists and be refused
 * as a duplicate. A `suggestFieldId` that only read the live declarations would therefore offer
 * an id the store cannot take, which is the trap this closes.
 */
export function idsTaken(
  document: AuthoringDocument,
  declared: readonly string[],
  trail: readonly string[],
): readonly string[] {
  const taken = new Set(declared);
  const prefix = trail.length === 0 ? 'field.' : `field.${trail.join('.')}.`;
  for (const key of Object.keys(document.messages)) {
    if (!key.startsWith(prefix)) continue;
    const id = key.slice(prefix.length).split('.')[0];
    if (id !== undefined && id !== '') taken.add(id);
  }
  return [...taken];
}

/** The column kind a declared member is edited as. */
export function columnTypeOf(field: AuthoringField): TableColumnType {
  if (field.primitive === 'money') return 'money';
  if (field.primitive === 'date') return 'date';
  if (field.primitive === 'boolean') return 'boolean';
  if (field.primitive === 'integer' || field.primitive === 'decimal') return 'number';
  return 'text';
}

/**
 * The value domain of one column, in the vocabulary `setFieldPrimitive` reads.
 *
 * It states only the members a primitive command admits: a member field's id and label belong to
 * the declaration, and the primitive command's parser refuses an unknown member rather than
 * ignoring it.
 */
export function primitiveForColumn(type: TableColumnType): FieldPrimitiveSpec {
  switch (type) {
    case 'text':
      return { primitive: 'string', control: 'text' };
    case 'number':
      return { primitive: 'decimal', control: 'decimal' };
    case 'money':
      return { primitive: 'money', control: 'money', currency: 'AUD', scale: 2 };
    case 'date':
      return { primitive: 'date', control: 'date' };
    case 'boolean':
      return { primitive: 'boolean', control: 'switch' };
  }
}

/**
 * The member declaration one column becomes.
 *
 * `label` is the literal the store files under the member's minted key; `fieldId` is minted by
 * the caller from every id already taken, so two columns called "Amount" cannot collide. A money
 * column states its currency and scale here because the metaschema requires them on the
 * declaration that holds the amount.
 */
export function memberForColumn(
  type: TableColumnType,
  fieldId: string,
  label: string,
): MemberFieldSpec {
  return { ...primitiveForColumn(type), fieldId, label };
}
