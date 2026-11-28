import type { BuiltinOperator } from '@azx-pbc/axiom-runtime';

/**
 * The aggregates whose comprehension argument is a fold, `EXPR-3.1.2`.
 *
 * The parser owns which names take a comprehension and the printer asks the same set, so this
 * lives apart from both: a module that needs the fact reads it here rather than importing the
 * descent (which would make a cycle of the parser and the source walk).
 */

/** How an aggregate built-in interprets its comprehension body. */
type AggregateKind = 'projection' | 'predicate';

/**
 * The single table of built-ins that accept a comprehension argument.
 *
 * Keyed by `BuiltinOperator` so a misspelt or unknown name fails typecheck, and each value
 * classifies the comprehension body as a value projection or a predicate. Object keys are unique
 * by construction, so the repair sentence and the parser's sets cannot drift or repeat a name.
 *
 * `is_unique`'s projection is the comparison key (`is_unique(x in xs: x.f_key)`), so a key that
 * is an expression, not one member path, is spellable. `count_distinct`'s projection is the value
 * whose equality classes it counts (`EXPR-3.1.2`, `EXPR-10.2.5`), and `sum`'s is the amount it
 * totals, so a money list is summed without reading every amount as minor units first. `map`
 * projects a list rather than folding it, so its projection is the produced element
 * (`EXPR-10.2.11`).
 */
const AGGREGATE_TABLE = {
  sum: 'projection',
  count_distinct: 'projection',
  min: 'projection',
  max: 'projection',
  is_unique: 'projection',
  avg: 'projection',
  median: 'projection',
  first: 'projection',
  last: 'projection',
  mode: 'projection',
  map: 'projection',
  filter: 'predicate',
  all: 'predicate',
  any: 'predicate',
  count_where: 'predicate',
} as const satisfies Partial<Record<BuiltinOperator, AggregateKind>>;

type AggregateBuiltin = keyof typeof AGGREGATE_TABLE;

function isAggregateName(name: string): name is AggregateBuiltin {
  return Object.hasOwn(AGGREGATE_TABLE, name);
}

/** The aggregates a comprehension may feed, named in the refusal that explains the form. */
export const COMPREHENSION_AGGREGATES: readonly BuiltinOperator[] =
  Object.keys(AGGREGATE_TABLE).filter(isAggregateName);

/** Aggregates whose comprehension body is a predicate. */
export const PREDICATE_AGGREGATES: ReadonlySet<BuiltinOperator> = new Set(
  COMPREHENSION_AGGREGATES.filter(
    (name): name is AggregateBuiltin =>
      isAggregateName(name) && AGGREGATE_TABLE[name] === 'predicate',
  ),
);

/** Aggregates whose comprehension body is a value projection. */
export const PROJECTION_AGGREGATES: ReadonlySet<BuiltinOperator> = new Set(
  COMPREHENSION_AGGREGATES.filter(
    (name): name is AggregateBuiltin =>
      isAggregateName(name) && AGGREGATE_TABLE[name] === 'projection',
  ),
);

/**
 * Whether a built-in's arguments may be comprehensions, `[EXPR-3.1.2]`. The parser owns which
 * names fold a comprehension, so an emitter asks this rather than restating the set.
 */
export function isAggregateBuiltin(name: string): name is BuiltinOperator {
  return isAggregateName(name);
}
