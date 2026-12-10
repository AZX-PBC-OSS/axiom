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
 *
 * The shape lives apart from the context that reports it and the fold that produces it, because
 * those two modules import each other's types: the report is part of the checker's surface while
 * the fold reads the context it reports through.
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
