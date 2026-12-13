import type { SuggestedRowKey } from '@azx-pbc/axiom-runtime';

/**
 * A declared option and the alternatives a suggestion writes back, `schema.v1.json`.
 *
 * The shapes are the authored document's vocabulary rather than a second language: an option
 * carries the message key its label renders from and the Expr v1 text of its availability
 * condition, and a suggestion is the labelled list of writes a rule or an option offers.
 *
 * They live apart from the document type because the store's refusals read an option while the
 * schema module imports the refusals that build a dataset document. Keeping the option contract a
 * leaf module breaks that cycle without a second declaration of the shape.
 */

/** One declared option: a code and the message key its label renders from (`schema.v1.json`). */
export interface AuthoringOption {
  readonly code: string | number;
  readonly labelKey: string;
  readonly deprecated?: boolean;
  /**
   * The condition under which this option may be chosen, `RULES-7.1.1`, as Expr v1 source.
   *
   * An authored draft stores the text an author writes; the compiler compiles it to the AST the
   * artifact carries. Admitted only on a declared option: a host-loaded domain answers its own
   * availability.
   */
  readonly availableWhen?: string;
  /** The message key of the sentence an unavailable option states. */
  readonly unavailableMessageKey?: string;
  /** The message arguments of `unavailableMessageKey`, each as Expr v1 source. */
  readonly unavailableParams?: Readonly<Record<string, string>>;
  /**
   * The parameter-free sentence the option states when an argument of its reason reads a
   * withheld binding, `RULES-1.1.8`. It binds no arguments of its own.
   */
  readonly unavailableWithheldMessageKey?: string;
  /** The alternatives offered while this option's held code is unavailable, `RULES-7.1.4`. */
  readonly suggests?: readonly AuthoringSuggestion[];
}

/**
 * The binding one suggestion operation writes, `schema.v1.json` `suggestedRef`.
 *
 * A binding names a declared field, and inside an array the row it writes: a wire key, or the
 * reserved spelling `current` for the row an item-scoped rule judged. The reserved spelling is not
 * a separate type, because a natural key is the record's own text and the two are the same bytes
 * (`RULES-6.1.2`).
 */
export interface AuthoringSuggestedRef {
  readonly fieldId: string;
  readonly rowKey?: SuggestedRowKey;
}

/**
 * One write an alternative performs, `schema.v1.json` `suggestionOperation`.
 *
 * Every expression is the Expr v1 source an author writes, as a rule's own `expr` is.
 */
export type AuthoringSuggestionOperation =
  | { readonly kind: 'value'; readonly ref: AuthoringSuggestedRef; readonly value: string }
  | { readonly kind: 'null'; readonly ref: AuthoringSuggestedRef }
  | { readonly kind: 'remove'; readonly ref: AuthoringSuggestedRef }
  | {
      readonly kind: 'append';
      readonly fieldId: string;
      readonly row: Readonly<Record<string, string>>;
    }
  | {
      readonly kind: 'removeRow';
      readonly fieldId: string;
      readonly rowKey: SuggestedRowKey;
    };

/** One alternative a rule or an option declares, `schema.v1.json` `suggestion`. */
export interface AuthoringSuggestion {
  readonly labelKey: string;
  readonly operations: readonly AuthoringSuggestionOperation[];
}
