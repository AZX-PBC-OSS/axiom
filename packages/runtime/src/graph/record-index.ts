import { indexContextRoots, indexFields } from '../eval/reader.js';
import type { RecordIndex } from '../eval/reader.js';
import type { CompiledField, ContextRoot } from '../model/types.js';
import type { CompiledSchema } from '../model/schema.js';

/**
 * The declared shape a set of expressions is read against: the record's fields by path and the
 * context roots they may name.
 *
 * Two consumers need the same index from different inputs. A compiled artifact derives it from
 * its own declarations, and an authoring tool derives it from a draft that may not compile, so
 * the derivation is stated once here and both callers index the declarations they hold. The
 * index is what the reader resolves a path against and what the derived read walk reports a path
 * in, so a projection and an evaluation cannot disagree about which declaration a path names.
 */
export function recordIndexFromDeclarations(
  fields: readonly CompiledField[],
  contextRoots: readonly ContextRoot[] | undefined,
): RecordIndex {
  return {
    fieldsByPath: indexFields(fields),
    contextRoots: indexContextRoots(contextRoots),
  };
}

const SCHEMA_INDEXES: WeakMap<CompiledSchema, RecordIndex> = new WeakMap();

/**
 * One artifact's index, derived on first use and kept for the artifact's lifetime.
 *
 * Deriving reads and the computed order is input-independent and every rule walk asks for the
 * index again, so one artifact pays for its index once. The cache is keyed by object identity,
 * which is sound only while the object cannot change under it: an artifact is frozen before its
 * first derivation (see `freezeArtifact`), so nothing can.
 */
export function schemaIndex(compiled: CompiledSchema): RecordIndex {
  const cached = SCHEMA_INDEXES.get(compiled);
  if (cached !== undefined) return cached;
  const index = recordIndexFromDeclarations(compiled.fields, compiled.context?.roots);
  SCHEMA_INDEXES.set(compiled, index);
  return index;
}
