/**
 * `@azx-pbc/axiom-compiler/testing` — the repository's own walk and measurement surface.
 *
 * **Not a host API.** Nothing here carries a compatibility guarantee: `MESSAGE_SLOTS` is the
 * compiler's own walk of the document members that name a message, compared against the
 * metaschema by a drift gate; `declarationDiagnostics` is the declaration walk a counted budget
 * calls; and `metaschemaValidations` and `writerComparisons` are process-lifetime counters those
 * budgets read. All are consumed by this repository's gates and benches, and none is exported from
 * `.`: a published name here would be a semver obligation with no consumer.
 *
 * The names are pinned by `test/package-entry-surface.test.ts`, so a name added or removed here
 * fails that test until the list is updated.
 */
export { MESSAGE_SLOTS } from './messages/slots.js';
export type { MessageSlot } from './messages/slots.js';
// The metaschema validations this process performed, so a counted budget can state that a
// dispatch validates its authored document once rather than once per stage.
export { metaschemaValidations } from './schema/measurement.js';
// The writer visits the duplicate-writer check made, so a counted budget can state the check is
// linear in the writers rather than the writers squared.
export { writerComparisons } from './schema/measurement.js';
// The declaration walk itself, so a counted budget calls the same built module the counter lives
// in. Importing the walk from `src` beside a `dist` counter reads two module instances and the
// count stays zero.
export { declarationDiagnostics } from './schema/declarations.js';
// The built-in arity table, so the frozen-grammar gate compares a published production with the
// same bounds the typechecker enforces rather than restating them in a test.
export { builtinArity } from './expr/typecheck/arity.js';
export type { Arity } from './expr/typecheck/arity.js';
