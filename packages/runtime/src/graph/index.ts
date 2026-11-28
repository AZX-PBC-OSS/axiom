/**
 * The dependency facts of a compiled artifact, and the one index they are derived against.
 *
 * Four modules, one job each: `record-index` derives the declared shape a path is resolved
 * against, `read-walk` answers what a set of expressions reads, `inspect` turns those reads into
 * a recalculation order or states why there is none, and `freeze` is the one step that makes an
 * artifact safe to cache against. This module is their public surface and holds no behaviour of
 * its own, so a caller reaches one entry point and each rule lives in exactly one file.
 */
export { recordIndexFromDeclarations } from './record-index.js';
export {
  collectReadRefs,
  declaredFieldExpressions,
  declaredFieldReads,
  gateItemReads,
  ruleContextReads,
  ruleExpressions,
  ruleOkTargets,
  ruleReads,
} from './read-walk.js';
export type { CollectedReads, ReadRef } from './read-walk.js';
export { inspectDeps } from './inspect.js';
export type {
  ComputedDependency,
  DependencyInspection,
  DependencyInspectionOptions,
  DependencyProblem,
  DependencyReport,
  RuleDependency,
} from './inspect.js';
