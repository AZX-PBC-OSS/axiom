/**
 * The field view the reference picker reads.
 *
 * The picker is a controlled component over a host-built list: a form-builder host already holds
 * the declared fields and their translated labels, so this module asks for the labels and the
 * grouping rather than reading a store, a document or a message catalogue. A field outside a
 * page or a section is shown in one ungrouped list.
 */
export interface ReferableField {
  /** The declared identifier an expression names, such as `f_total_area_sqm`. */
  readonly fieldId: string;
  /** The translated label the author recognises. */
  readonly label: string;
  /** A stable page identity; fields sharing it are grouped together. */
  readonly pageId?: string | undefined;
  /** The translated page name shown as the group heading. */
  readonly pageLabel?: string | undefined;
  /** A stable section identity within the page. */
  readonly sectionId?: string | undefined;
  /** The translated section name shown as the subgroup heading. */
  readonly sectionLabel?: string | undefined;
}

/** One field as an expression reference: the token, the id, and the label both stand for. */
export interface FieldReference {
  readonly fieldId: string;
  readonly label: string;
  readonly token: string;
  readonly pageLabel?: string | undefined;
  readonly sectionLabel?: string | undefined;
}

/**
 * The two directions of the token mapping, built once from an ordered field list.
 *
 * `ordered` is the list the picker renders and the index every token is drawn from, so a token
 * and a row can never disagree about which field they mean. Tokens are positional (`$F1`, `$F2`,
 * …) because that is the short spelling an author points at; the declared id stays the value an
 * expression stores and compiles.
 */
export interface ReferenceIndex {
  readonly ordered: readonly FieldReference[];
  readonly byId: ReadonlyMap<string, FieldReference>;
  readonly byToken: ReadonlyMap<string, FieldReference>;
}

/** A text edit a picked reference makes: the inserted text and the caret after it. */
export interface ReferenceInsertion {
  readonly value: string;
  readonly caret: number;
}
