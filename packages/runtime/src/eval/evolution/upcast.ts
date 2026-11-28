import type { UpcastContext, UpcastOutcome, UpcastRequest } from '../../model/evolution.js';
import type { CompiledSchema } from '../../model/schema.js';
import { isSafeInteger } from '../../model/values.js';
import { relocateRecord, unresolvedMembers } from './relocate.js';
import type { RelocationOutcome } from './relocate.js';

/**
 * Upcasting a stored record to a later published version, `spec/semantics/evolution-v1.md`
 * section 2.
 *
 * The transform is total and explicit. Every version between the record's and the requested one
 * must be retained, because each hop reads one version's declarations and writes the next's; a
 * version that is missing, a request for an older version, a value the record holds that no
 * declaration names, and an upcaster that declines a value are all refusals that name what
 * could not be carried. A silent partial transform would produce a record that validates
 * against neither version while looking like it validates against the newer one.
 */

/** Whether a value can name a published version: a positive, safe integer. */
function isVersion(value: number): boolean {
  return isSafeInteger(value) && value >= 1;
}

/** Whether every version from `from` to `to` is retained, counted rather than stepped. */
function hasPath(retained: ReadonlyMap<number, CompiledSchema>, from: number, to: number): boolean {
  let held = 0;
  for (const version of retained.keys()) {
    if (version >= from && version <= to) held += 1;
  }
  // A retained copy per version in the range is what a hop needs; counting the range instead
  // of stepping it keeps a request for a far version from walking versions nobody retains.
  return held === to - from + 1;
}

/** The refusal a hop's outcome states at the request's versions. */
function refusalOf(
  outcome: RelocationOutcome & { readonly kind: 'field_unresolved' | 'value_refused' },
  from: number,
  to: number,
): UpcastOutcome {
  return { kind: outcome.kind, fieldId: outcome.fieldId, from, to, detail: outcome.detail };
}

/**
 * Moves a stored record from the version it was recorded at to a later one.
 *
 * Values are located by `fieldId`, so a field that moved between containers is read where the
 * old declaration put it and written where the new one puts it, and a field inside an array is
 * carried row for row. The record passed in is never mutated: a same-version request is the
 * identity result, and a hop builds a fresh tree. An absent field stays absent, a deprecated one
 * stays declared, and a value whose domain changed without an upcaster is refused instead of
 * being carried into a declaration that never admitted it.
 */
export function upcastRecord(request: UpcastRequest): UpcastOutcome {
  const { values, from, to, catalogue, upcasters, currency } = request;
  if (!isVersion(from)) return { kind: 'version_not_retained', from };
  if (!isVersion(to)) return { kind: 'version_not_retained', from, to };
  // A record already at the requested version needs no declaration walk: it is the record the
  // caller holds, and a no-op hop is what an already-current record deserves. The catalogue is
  // still consulted: `upcasted` says the host can resolve the version it names, and a record
  // from an artifact no host retains is exactly the refusal `selectEffectiveSchema` states
  // (`EVOL-2.1.7`, `EVOL-5.1.5`).
  if (from === to) {
    return catalogue.has(to)
      ? { kind: 'upcasted', values, schemaVersion: to }
      : { kind: 'version_not_retained', from, to };
  }
  if (to < from) return { kind: 'no_path', from, to };
  if (!hasPath(catalogue, from, to)) return { kind: 'version_not_retained', from, to };

  let current: Readonly<Record<string, unknown>> = values;
  for (let version = from; version < to; version += 1) {
    const source = catalogue.get(version);
    const target = catalogue.get(version + 1);
    if (source === undefined || target === undefined) {
      return { kind: 'version_not_retained', from, to };
    }
    const unmatched = unresolvedMembers(source, current);
    if (unmatched !== undefined) return refusalOf(unmatched, from, to);
    const context: UpcastContext = {
      from: version,
      to: version + 1,
      ...(currency === undefined ? {} : { currency }),
    };
    const relocated = relocateRecord(source, target, current, {
      upcasters: upcasters.get(version),
      context,
    });
    if (relocated.kind !== 'relocated') return refusalOf(relocated, from, to);
    current = relocated.values;
  }
  return { kind: 'upcasted', values: current, schemaVersion: to };
}
