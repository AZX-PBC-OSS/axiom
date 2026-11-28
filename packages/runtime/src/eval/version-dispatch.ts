/**
 * The Expr version seam: which evaluator a stored artifact is answered by.
 *
 * `EXPR-1.1.4` requires a v1 evaluator while a v1 artifact remains in any retention window. That
 * obligation is only a guarantee if the entry *reads* the version and chooses by it, rather than
 * reading the members it recognises and assuming v1. This module holds that choice: one table
 * keyed by the `exprVersion` an artifact states, a refusal for a version no arm implements, and
 * nothing else. It is pure and takes the table as an argument so the seam is provable with a
 * second arm in a test — a v2 arm added to a table must not be reachable from a v1 artifact.
 *
 * The table is keyed, never "the latest": `{ 1: v1, 2: v2 }` answers a version-1 artifact with
 * `v1`, so landing a v2 evaluator cannot silently change what a retained v1 artifact means.
 */
import type { EvaluationEnv, EvaluationInput } from '../model/access.js';
import type { CompiledSchema } from '../model/schema.js';
import type { EvaluationReport } from '../model/types.js';
import type { FormStateOptions } from './state/options.js';

/** One language version's evaluator: the whole v1 path behind the seam. */
export type ArtifactEvaluator = (
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv,
  options?: FormStateOptions,
) => EvaluationReport;

/** The evaluators this build implements, keyed by the `expressionVersion` they answer. */
export type EvaluatorTable = Readonly<Record<number, ArtifactEvaluator>>;

/**
 * How a refusal spells the version value it read.
 *
 * The receipt's spelling rules apply here for the same reason: `JSON.stringify` on a string keeps
 * `"2"` distinct from `2`, and every other non-number is named by class rather than printed, so a
 * refusal cannot echo a structure it read from untrusted storage.
 */
function spellVersion(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'number':
    case 'boolean':
    case 'bigint':
      return String(value);
    case 'function':
    case 'symbol':
      return `a ${typeof value}`;
    case 'object':
      return value === null ? 'null' : Array.isArray(value) ? 'a list' : 'an object';
    case 'undefined':
      return 'no exprVersion';
  }
}

/** The versions a table answers, in ascending order, for a refusal that names them. */
function implementedVersions(table: EvaluatorTable): string {
  return Object.keys(table)
    .map((key) => Number(key))
    .filter((version) => Number.isSafeInteger(version) && version >= 0)
    .sort((left, right) => left - right)
    .join(', ');
}

/**
 * Reads the version member an artifact states, without trusting the artifact's type.
 *
 * A host that rehydrated storage may hand this entry anything; the dispatch must refuse a value
 * that is not an object with the same message it refuses an unknown version with, rather than
 * reading a member off a primitive.
 */
export function readArtifactVersion(compiled: unknown): unknown {
  if (typeof compiled !== 'object' || compiled === null || Array.isArray(compiled)) {
    return undefined;
  }
  return Reflect.get(compiled, 'exprVersion');
}

/**
 * The evaluator for one stated version, or the refusal naming the version and this build's.
 *
 * A version the table does not key is refused here, before any rule runs. That is the security
 * shape the receipt exists for: a v2 `validate` expression whose meaning changed must not be
 * decided by v1 and reported as a verdict.
 */
export function evaluatorFor(table: EvaluatorTable, version: unknown): ArtifactEvaluator {
  if (typeof version === 'number' && Number.isSafeInteger(version)) {
    const evaluator = table[version];
    if (evaluator !== undefined) return evaluator;
  }
  throw new TypeError(
    `Axiom: the artifact states exprVersion ${spellVersion(version)}; this runtime implements ${implementedVersions(table)}`,
  );
}
