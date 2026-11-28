/**
 * How an author supplies the compiled declaration a document's `datasets` member pins.
 *
 * A `datasetRef` carries a table id and the version it pins, never the table's kind, columns or
 * bytes, so an expression that reads the table can only be checked once the caller hands over
 * the declaration `compileDataset` produced. The command line and the library are two spellings
 * of that one argument, so the refusal names both and reads as an action whichever caller the
 * author used.
 */
export const DATASET_DECLARATION_CHANNELS =
  '`--dataset <file>` on `check`, `compile` or `test`, or `options.datasets` to `compile()`';
