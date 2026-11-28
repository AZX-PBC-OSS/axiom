import type { CompareNode, LiteralNode, PathNode } from '@azx-pbc/axiom-runtime';

/**
 * The closed visual vocabulary a When/Then rule editor shows.
 *
 * A visual expression is the parsed AST's own shape under a narrower type: every leaf family
 * carries the AST nodes it stands for, never text and never a second spelling of one. Emission
 * is therefore exact by construction — a `ScalarVisualValue` is a literal or a path, so
 * rebuilding the tree returns the very nodes the projection read.
 *
 * This module is data only: it declares the union, the closed operator vocabularies and the
 * predicates that read one token as a member of one, and defines no traversal and no spelling.
 * `project.ts` recognises a tree as one of these forms, `emit.ts` turns one back into a tree, and
 * `parse.ts` narrows an untrusted value at the store's command boundary.
 */

/** The comparison operators that compare one value; `in` compares against a list instead. */
export type OrderedComparison = Exclude<CompareNode['op'], 'in'>;

/** A literal or a declared path: what a comparison, a check or a window operand may be. */
export type ScalarVisualValue = LiteralNode | PathNode;

/** A list of scalar values, which is the `in` operator's right-hand side. */
export interface VisualList {
  readonly kind: 'list';
  readonly items: readonly ScalarVisualValue[];
}

/** Every value position: a literal, a declared path, or a closed list of them. */
export type VisualValue = ScalarVisualValue | VisualList;

/** Two or more operands: the printer has no source for a one-operand connective. */
type ConnectiveOperands = readonly [VisualExpr, VisualExpr, ...VisualExpr[]];

/** Every form a rule's expression may take in the visual editor. */
export type VisualExpr =
  | { readonly kind: 'and'; readonly args: ConnectiveOperands }
  | { readonly kind: 'or'; readonly args: ConnectiveOperands }
  | { readonly kind: 'not'; readonly operand: VisualExpr }
  | {
      readonly kind: 'comparison';
      readonly op: OrderedComparison;
      readonly left: ScalarVisualValue;
      readonly right: ScalarVisualValue;
    }
  | {
      readonly kind: 'membership';
      readonly left: ScalarVisualValue;
      readonly candidates: VisualList;
    }
  | {
      readonly kind: 'text_match';
      readonly op: TextMatchOperator;
      readonly subject: ScalarVisualValue;
      readonly text: ScalarVisualValue;
    }
  | { readonly kind: 'check'; readonly check: PresenceCheck; readonly path: PathNode }
  | {
      readonly kind: 'format_check';
      readonly check: FormatCheck;
      readonly value: ScalarVisualValue;
    }
  | { readonly kind: 'unique_value'; readonly array: PathNode }
  | { readonly kind: 'unique_member'; readonly array: PathNode; readonly member: PathNode }
  | {
      readonly kind: 'count';
      readonly path: PathNode;
      readonly op: OrderedComparison;
      readonly count: ScalarVisualValue;
    }
  | {
      readonly kind: 'date_window';
      readonly span: DateSpan;
      readonly op: OrderedComparison;
      readonly from: ScalarVisualValue;
      readonly to: ScalarVisualValue;
      readonly amount: ScalarVisualValue;
    }
  | { readonly kind: 'capability'; readonly cap: string };

/**
 * A rule's expression as an editor holds it.
 *
 * A rule inside the vocabulary is shown as the visual form. A rule outside it — a `defaultCompute`
 * writer, an aggregate, a comprehension, arithmetic, or source that does not parse — is the
 * advanced arm carrying the source the author stored, unchanged, which is what makes a visual
 * edit unable to rewrite an advanced formula.
 */
export type RuleExpression =
  | { readonly mode: 'visual'; readonly visual: VisualExpr }
  | { readonly mode: 'advanced'; readonly source: string };

/** The operators a text match may state, as the runtime's call vocabulary spells them. */
export const TEXT_MATCH_OPERATORS = [
  'contains',
  'starts_with',
  'ends_with',
  'ascii_match',
] as const;
export type TextMatchOperator = (typeof TEXT_MATCH_OPERATORS)[number];

/** The one-path presence checks the vocabulary states. */
export const PRESENCE_CHECKS = ['empty', 'present', 'absent'] as const;
export type PresenceCheck = (typeof PRESENCE_CHECKS)[number];

/** The format checks a declared string value may carry. */
export const FORMAT_CHECKS = ['is_email', 'is_phone', 'is_url'] as const;
export type FormatCheck = (typeof FORMAT_CHECKS)[number];

/** The span a date window measures. */
export const DATE_SPANS = ['days_between', 'months_between'] as const;
export type DateSpan = (typeof DATE_SPANS)[number];

/** The ordered comparisons, so a boundary read and the projection share one list. */
export const ORDERED_COMPARISONS = ['==', '!=', '<', '<=', '>', '>='] as const;

/** Whether a call operator names one of the presence checks. */
export function isPresenceCheck(value: string): value is PresenceCheck {
  return PRESENCE_CHECKS.some((check) => check === value);
}

/** Whether a call operator names one of the format checks. */
export function isFormatCheck(value: string): value is FormatCheck {
  return FORMAT_CHECKS.some((check) => check === value);
}

/** Whether a call operator names one of the text matches. */
export function isTextMatchOperator(value: string): value is TextMatchOperator {
  return TEXT_MATCH_OPERATORS.some((op) => op === value);
}

/** Whether a call operator names one of the date spans. */
export function isDateSpan(value: string): value is DateSpan {
  return DATE_SPANS.some((span) => span === value);
}
