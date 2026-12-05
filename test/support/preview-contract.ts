import { describe, expect, it } from 'vitest';
import { sealsPerformed } from '@azx-pbc/axiom-runtime/testing';
import type { EngineOperation } from '@azx-pbc/axiom-runtime';
import type { PreviewCandidate, PreviewEngine } from '@azx-pbc/axiom-react';

/**
 * The one executable contract every preview producer states.
 *
 * A preview is narrowed twice: `@azx-pbc/axiom-builder` narrows the engine `compilePreview`
 * opens, and this repository's stand-in under `test/support/preview-source.ts` narrows a runtime
 * engine for the React package's own suites. The two packages cannot share code (the dependency
 * graph runs builder -> runtime <- react), so the thing they must agree on is stated once, here,
 * and run against both: digest-free reports, an identity-stable form state, a delta built on
 * first read and memoised, zero report seals while a host stages a change set, and a foreign
 * candidate refused rather than thrown.
 *
 * The subject supplies a live engine over a fixture its own producer compiled, plus a change set
 * that commits cleanly, so every assertion is about the narrowing and none of them about a
 * particular document.
 */
export interface PreviewContractSubject {
  /** A live preview engine over a record the supplied change sets can move. */
  readonly openEngine: () => PreviewEngine;
  /** A binding the fixture declares, so the audit trail has somewhere to answer about. */
  readonly fieldId: string;
  /** A change set that commits cleanly and moves the record. */
  readonly operations: readonly EngineOperation[];
}

/** Every member name a drill-down of one value reaches, so a withheld digest cannot hide. */
function reachableKeys(value: unknown, seen = new Set<unknown>()): readonly string[] {
  if (typeof value !== 'object' || value === null || seen.has(value)) return [];
  seen.add(value);
  const keys: string[] = [];
  for (const [key, member] of Object.entries(value)) {
    keys.push(key, ...reachableKeys(member, seen));
  }
  return keys;
}

/** Registers the shared preview contract under `name`. */
export function describePreviewContract(name: string, subject: () => PreviewContractSubject): void {
  describe(`${name} narrows a preview`, () => {
    it('states a report, a form state and an explanation with no digest', () => {
      const { openEngine, fieldId } = subject();
      const engine = openEngine();

      const beforeReport = sealsPerformed();
      const report = engine.report();
      expect(sealsPerformed() - beforeReport).toBe(0);
      expect(reachableKeys(report)).not.toContain('reportHash');
      expect(reachableKeys(report)).not.toContain('behaviorHash');

      const form = engine.getFormState();
      expect(reachableKeys(form)).not.toContain('reportHash');
      expect(reachableKeys(form)).not.toContain('behaviorHash');

      const explanation = engine.explainField(fieldId);
      expect(reachableKeys(explanation)).not.toContain('reportHash');
      expect(reachableKeys(explanation)).not.toContain('behaviorHash');
    });

    it('answers the same committed form state object until a commit moves it', () => {
      const { openEngine } = subject();
      const engine = openEngine();

      expect(engine.getFormState()).toBe(engine.getFormState());
    });

    it('previews and commits the change set it showed, sealing no report while staging', () => {
      const { openEngine, operations } = subject();
      const engine = openEngine();
      const before = sealsPerformed();

      const candidate = engine.preview(operations);
      if (candidate.outcome !== 'candidate') throw new Error(`refused: ${candidate.code}`);

      expect(reachableKeys(candidate)).not.toContain('reportHash');
      expect(reachableKeys(candidate)).not.toContain('behaviorHash');
      expect(sealsPerformed() - before).toBe(0);

      // An apply installs exactly the state the host was shown.
      expect(engine.commit(candidate).outcome).toBe('committed');
      expect(engine.getFormState()).toEqual(candidate.form);
    });

    it('states a proposal without either digest and builds its delta once', () => {
      const { openEngine, operations } = subject();
      const engine = openEngine();
      const before = sealsPerformed();

      const proposal = engine.propose(operations);
      if (proposal.outcome !== 'proposed') throw new Error(`refused: ${proposal.code}`);

      // Reading the blockers a host confirms with must not seal either report.
      expect(Array.isArray(proposal.addedBlockers)).toBe(true);
      expect(reachableKeys(proposal.candidate)).not.toContain('reportHash');
      expect(reachableKeys(proposal.candidate)).not.toContain('behaviorHash');
      expect(sealsPerformed() - before).toBe(0);

      const delta = proposal.delta;
      expect(reachableKeys(delta)).not.toContain('baseReportHash');
      expect(reachableKeys(delta)).not.toContain('candidateReportHash');
      // The delta is built on first read and released from there: a repeat read is the same
      // object, so a host that renders a confirmation twice pays for it once.
      const afterFirstRead = sealsPerformed();
      expect(proposal.delta).toBe(delta);
      expect(sealsPerformed() - afterFirstRead).toBe(0);
      expect(reachableKeys(proposal)).not.toContain('reportHash');
      expect(reachableKeys(proposal)).not.toContain('behaviorHash');

      expect(engine.commit(proposal.candidate).outcome).toBe('committed');
    });

    it('refuses a candidate it did not derive rather than throwing', () => {
      const { openEngine } = subject();
      const engine = openEngine();
      const foreign: PreviewCandidate = {
        outcome: 'candidate',
        basis: 0,
        operations: [],
        report: engine.report(),
        form: engine.getFormState(),
      };

      expect(engine.commit(foreign)).toEqual({ outcome: 'refused', code: 'STALE_BASIS', basis: 0 });
    });
  });
}
