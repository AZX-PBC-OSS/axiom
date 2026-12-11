/**
 * The derived states a session's candidates retain, so a commit adopts the state the host was
 * shown instead of staging the same operations a second time.
 *
 * Two lookups answer one question ("which derived state does this candidate install?"), and a
 * commit accepts either. A live candidate reference resolves in O(1) through an identity map. A
 * candidate a host carried by value (spread or cloned across a boundary) has no identity left, so
 * it resolves through the canonical operation digest the `CandidateKeyEncoder` computes, and the
 * bucket for that digest is compared against the states retained on the current basis. Matching
 * inside the bucket installs the exact state displayed without asking the host's `idFactory` a
 * second time, so a committed append never mints a row key its preview did not display.
 *
 * Retention is bounded and cleared whenever the basis advances, which keeps repeated `preview()`
 * and `propose()` calls on one basis O(1) in memory and insert cost.
 *
 * Nothing here imports `create-engine.ts`: the store is state plus lookups, and the session that
 * owns the basis and the form passes both in.
 */

import { isRecord } from '../../model/values.js';
import { sealReport } from '../seal.js';
import type { CandidateKeyEncoder } from './candidate-key.js';
import { manifestKey } from './candidate-key.js';
import { sameOperations } from './ops.js';
import type { EngineCandidate, DerivedCandidateRecord, ResolvedCandidate } from './types.js';
import type { SessionState } from './session.js';
import { fieldIndex, sameData } from './snapshot.js';

/**
 * The maximum number of recent derived candidates retained for by-value `commit()` lookup on the
 * current committed basis.
 *
 * Bounding retention keeps repeated `preview()` and `propose()` calls on one basis O(1) in both
 * memory and insert cost while still allowing recent by-value copies to commit with their exact
 * displayed row keys (`[ENGINE-8.2.3]`). Live candidate references still resolve in O(1) through
 * the identity map regardless of this window.
 */
const MAX_BASIS_CANDIDATES = 32;

/**
 * Whether a derived state carries an assigned-row manifest that changed from committed state and
 * whose keys are not all visible in `form`.
 */
function hasHiddenManifest(
  derived: SessionState,
  committedManifests: ReadonlyMap<string, readonly string[]>,
): boolean {
  const { manifests } = derived.working.identity;
  if (manifests.size === 0) return false;
  const fieldsById = fieldIndex(derived.form);
  for (const [fieldId, ids] of manifests) {
    if (ids.length === 0) continue;
    const committed = committedManifests.get(fieldId);
    if (
      committed !== undefined &&
      committed.length === ids.length &&
      committed.every((id, index) => id === ids[index])
    ) {
      continue;
    }
    const visibleKeys = fieldsById.get(fieldId)?.addressableRows;
    if (
      visibleKeys === undefined ||
      visibleKeys.length !== ids.length ||
      visibleKeys.some((key, index) => key !== ids[index])
    ) {
      return true;
    }
  }
  return false;
}

/** The derived candidates one session retains while its basis stands. */
export interface CandidateStore {
  /**
   * Retains the state a candidate installs, and indexes it on the current basis for by-value
   * lookup. A candidate derived on an earlier basis is still remembered by identity (a host may
   * hold it), but never enters the window the current basis resolves against.
   */
  remember(candidate: EngineCandidate, derived: SessionState, derivedBasis: number): void;
  /**
   * The derived state a candidate installs, or `undefined` when no retained state matches it and
   * the session must refuse it as stale rather than re-deriving different row keys.
   */
  resolve(
    candidate: EngineCandidate,
    committedManifests: ReadonlyMap<string, readonly string[]>,
  ): ResolvedCandidate | undefined;
  /** Releases a candidate's derived state once it has been committed. */
  forget(candidate: EngineCandidate): void;
  /** Drops everything derived on the basis that just ended. */
  reset(): void;
}

/** Opens the candidate store one session owns. `basisOf` reads the session's committed basis. */
export function createCandidateStore(
  encoder: CandidateKeyEncoder,
  basisOf: () => number,
): CandidateStore {
  const derivedCandidates = new WeakMap<EngineCandidate, ResolvedCandidate>();
  const basisCandidates = new Set<DerivedCandidateRecord>();
  const basisCandidatesByOp = new Map<string, DerivedCandidateRecord[]>();
  const evictedOpKeys = new Set<string>();

  const removeFromOpIndex = (record: DerivedCandidateRecord): void => {
    const bucket = basisCandidatesByOp.get(record.opKey);
    if (bucket === undefined) return;
    const index = bucket.indexOf(record);
    if (index !== -1) bucket.splice(index, 1);
    if (bucket.length === 0) basisCandidatesByOp.delete(record.opKey);
  };

  const remember = (
    candidate: EngineCandidate,
    derived: SessionState,
    derivedBasis: number,
  ): void => {
    derivedCandidates.set(candidate, { derived, operations: candidate.operations });
    if (derivedBasis !== basisOf()) return;
    const parsed = encoder.operations(candidate.operations, true);
    if (parsed === undefined) return;
    const opKey = parsed.key;
    const manifest = manifestKey(derived.working.identity.manifests);
    const existingBucket = basisCandidatesByOp.get(opKey);
    if (existingBucket !== undefined) {
      const existing = existingBucket.find(
        (record) =>
          record.manifestKey === manifest &&
          (record.derived.form === derived.form || sameData(record.derived.form, derived.form)) &&
          (record.derived.report === derived.report ||
            sameData(record.derived.report, derived.report)),
      );
      if (existing !== undefined) {
        // Refresh recency in LRU order only when the manifest, displayed form, and report match;
        // a stateful lookup port can produce distinct results for the same operations.
        basisCandidates.delete(existing);
        basisCandidates.add(existing);
        return;
      }
    }
    if (basisCandidates.size >= MAX_BASIS_CANDIDATES) {
      const oldest = basisCandidates.values().next();
      if (!oldest.done) {
        basisCandidates.delete(oldest.value);
        removeFromOpIndex(oldest.value);
        evictedOpKeys.add(oldest.value.opKey);
      }
    }
    const record: DerivedCandidateRecord = {
      opKey,
      manifestKey: manifest,
      operations: candidate.operations,
      derived,
    };
    basisCandidates.add(record);
    const bucket = basisCandidatesByOp.get(opKey);
    if (bucket === undefined) {
      basisCandidatesByOp.set(opKey, [record]);
    } else {
      bucket.push(record);
    }
  };

  const resolve = (
    candidate: EngineCandidate,
    committedManifests: ReadonlyMap<string, readonly string[]>,
  ): ResolvedCandidate | undefined => {
    const byIdentity = derivedCandidates.get(candidate);
    if (byIdentity !== undefined) return byIdentity;
    if (basisCandidates.size === 0) return undefined;
    let rawOperations: unknown;
    let candidateForm: unknown;
    try {
      rawOperations = candidate.operations;
      candidateForm = candidate.form;
    } catch {
      return undefined;
    }
    const parsed = encoder.operations(rawOperations, false);
    if (parsed === undefined) return undefined;
    const bucket = basisCandidatesByOp.get(parsed.key);
    if (bucket === undefined) return undefined;
    const matches = bucket.filter((record) => {
      try {
        return (
          sameOperations(record.operations, parsed.operations) &&
          (candidateForm === record.derived.form || sameData(candidateForm, record.derived.form))
        );
      } catch {
        return false;
      }
    });
    if (matches.length === 0) return undefined;
    if (matches.length === 1) {
      const only = matches[0];
      if (only === undefined) return undefined;
      if (evictedOpKeys.has(parsed.key)) {
        // An earlier candidate for this same operation was evicted from the bounded window on this
        // basis. If minted row keys that changed from committed state are hidden from `form`, an
        // evicted candidate and the retained one are indistinguishable by value, so refuse with
        // `STALE_BASIS`; otherwise verify the sealed report matches before committing.
        if (hasHiddenManifest(only.derived, committedManifests)) return undefined;
        let candidateReport: unknown;
        try {
          candidateReport = candidate.report;
        } catch {
          return undefined;
        }
        if (!isRecord(candidateReport)) return undefined;
        try {
          if (!sameData(candidateReport, sealReport(only.derived.report))) return undefined;
        } catch {
          return undefined;
        }
      }
      return { derived: only.derived, operations: only.operations };
    }
    // Multiple retained candidates on this basis share the same operations and visible form
    // (for example, hidden assigned-array rows with distinct manifests). Disambiguate using
    // `candidate.report`; if multiple candidates still match or none match, refuse as
    // `STALE_BASIS` rather than silently committing the wrong minted row key.
    let candidateReport: unknown;
    try {
      candidateReport = candidate.report;
    } catch {
      return undefined;
    }
    if (!isRecord(candidateReport)) return undefined;
    const reportMatches = matches.filter((record) => {
      try {
        return sameData(candidateReport, sealReport(record.derived.report));
      } catch {
        return false;
      }
    });
    if (reportMatches.length !== 1) return undefined;
    const onlyMatch = reportMatches[0];
    if (onlyMatch === undefined) return undefined;
    if (evictedOpKeys.has(parsed.key) && hasHiddenManifest(onlyMatch.derived, committedManifests)) {
      return undefined;
    }
    return { derived: onlyMatch.derived, operations: onlyMatch.operations };
  };

  return {
    remember,
    resolve,
    forget: (candidate: EngineCandidate): void => {
      derivedCandidates.delete(candidate);
    },
    reset: (): void => {
      basisCandidates.clear();
      basisCandidatesByOp.clear();
      evictedOpKeys.clear();
    },
  };
}
