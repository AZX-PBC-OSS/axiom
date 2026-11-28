import type { ExprNode, Outcome, WireValue } from '../model/types.js';

/**
 * The answers the presentation-only channel needs from one evaluation, `MODEL-3.1.11`.
 *
 * The channel is its own projection: it asks an evaluation for a field's visibility and
 * access, and it evaluates the layout's expressions through the same reader and evaluator a
 * rule uses. Nothing it reads reaches a report — the evaluation it asks is one this channel
 * owns, and its diagnostics, provenance and considered refs are discarded with it.
 */
export interface PresentationReads {
  /** Whether the `visible` rules leave this field visible; a decided `FAIL` is the only hide. */
  fieldVisible(fieldId: string): boolean;
  /** Whether this field or a record container above it is hidden from the presentation. */
  fieldHidden(fieldId: string): boolean;
  /** The lattice outcome of a chrome predicate, where only a decided `FAIL` hides. */
  outcomeOf(node: ExprNode): Outcome;
  /** The decided canonical value of a readout or message argument, or `undefined`. */
  valueOf(node: ExprNode): WireValue | undefined;
}
