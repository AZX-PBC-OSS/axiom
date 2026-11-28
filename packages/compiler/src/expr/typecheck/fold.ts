import type { CompiledField, ExprNode } from '@azx-pbc/axiom-runtime';
import type { CheckContext } from './context.js';

/**
 * A value aggregate the checker found legal, folding a list it cannot prove non-empty.
 *
 * `min` and `max` answer `UNKNOWN` over an empty list, and `sum` answers `UNKNOWN` over an
 * empty list of money because money names no currency to total (`EXPR-10.2.2`,
 * `EXPR-7.2.13`). A rule that writes one of them over a list that may be empty submits a form
 * that decides nothing; the finding is not a refusal, and the surface turns it into an
 * `UNDECIDED_AGGREGATE` warning.
 *
 * `sum` over a *numeric* list is not recorded: a present empty list totals decimal `0`
 * (`EXPR-6.1.9`, `EXPR-10.2.2`), so that form is decided and there is nothing an author must
 * repair.
 */
export interface UndecidedFold {
  /** The aggregate that folds the list. A numeric `sum` is never recorded: it is decided. */
  readonly op: 'sum' | 'min' | 'max' | 'avg' | 'median';
  /** The value domain whose empty list has no total: money, or a quantity/duration with no unit. */
  readonly domain?: 'money' | 'quantity' | 'duration';
  readonly offset: number;
  /** The authored list, when it has a source spelling, such as `f_rows`; else `undefined`. */
  readonly list: string | undefined;
  /** The declared member a `minItems` would prove the list non-empty, when one exists. */
  readonly declaration: string | undefined;
}

/**
 * Records an `UNDECIDED_AGGREGATE` finding for one value aggregate, when the fold is undecided.
 *
 * Only facts about the aggregate form and the declaration are read: a list literal's own length,
 * a path's `minItems`, and a comprehension's filter. Nothing here follows a value through the
 * document, so a list the checker cannot prove non-empty from the declaration it names is
 * reported rather than guessed safe.
 *
 * The proof is deliberately conservative around the implicit binders. `$it`, `$prev` and `$next`
 * are rebound by every comprehension, so a declaration a path reaches through them cannot be
 * attributed to the folded list. `$row` is stable, but its members are declared inside an array
 * row, where v1 refuses `minItems`; neither resolves to a declaration, and both stay undecided.
 */
export function noteUndecidedFold(
  ctx: CheckContext,
  call: ExprNode,
  op: UndecidedFold['op'],
  operand: ExprNode | undefined,
  domain?: 'money' | 'quantity' | 'duration',
): void {
  if (operand === undefined) return;
  if (ctx.isInlinedNode(call)) return;
  if (isProvablyNonEmpty(operand, (path) => ctx.fieldAtPath(path))) return;
  const list = foldedList(operand);
  ctx.reportUndecidedFold({
    op,
    ...(domain === undefined ? {} : { domain }),
    offset: ctx.offsetOf(operand),
    list: listName(list),
    declaration: declaredListName(list, ctx),
  });
}

/** The list an aggregate actually folds, for the name and declaration the message states. */
function foldedList(node: ExprNode): ExprNode {
  let current = node;
  while (current.kind === 'comprehension') current = current.source;
  return current;
}

/** The authored spelling of the folded list, when it is a path the author can name. */
function listName(node: ExprNode): string | undefined {
  return node.kind === 'path' ? node.path : undefined;
}

/** The declaration a `minItems: 1` would prove the folded list non-empty, when one exists. */
function declaredListName(node: ExprNode, ctx: CheckContext): string | undefined {
  if (node.kind !== 'path') return undefined;
  const field: CompiledField | undefined = ctx.fieldAtPath(node.path);
  return field?.fieldId;
}

/**
 * Whether the list cannot be empty on any form that passes the declared shape.
 *
 * A non-empty literal is non-empty by construction. A declared array with `minItems` at least
 * one cannot be empty: an absent array counts as zero entries and the declaration folds that
 * into readiness as a blocker (`spec/semantics/model-v1.md` `MODEL-2.1.17`). A comprehension is
 * only as non-empty as its source, and only when it has no filter: a filter may drop every
 * element, so a filtered comprehension is never a proof.
 */
function isProvablyNonEmpty(
  node: ExprNode,
  fieldAtPath: (path: string) => CompiledField | undefined,
): boolean {
  switch (node.kind) {
    case 'list':
      return node.items.length > 0;
    case 'path': {
      const field = fieldAtPath(node.path);
      return field !== undefined && field.primitive === 'array' && (field.minItems ?? 0) >= 1;
    }
    case 'comprehension':
      return node.predicate === undefined && isProvablyNonEmpty(node.source, fieldAtPath);
    default:
      return false;
  }
}
