import { describe, expect, it } from 'vitest';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import { FIXTURES } from '../artifacts';
import { admitFixture, evaluateAdmitted } from '../readiness';
import type { AdmittedFixture } from '../readiness';

/**
 * Report parity on the device lane: the canonical report text equals the committed vector byte
 * for byte. A matching hash would not be the same assertion — two different reports can share a
 * digest only by collision, while a drifted report with a re-pinned hash would pass a hash check
 * and fail this one.
 */

function admitted(name: string): AdmittedFixture {
  const source = FIXTURES.find((fixture) => fixture.name === name);
  if (source === undefined) throw new Error(`no ${name} fixture`);
  const admission = admitFixture(source);
  if (admission.kind === 'refused') {
    throw new Error(`${name} was refused: ${admission.refusal.reason}`);
  }
  if (admission.kind === 'malformed') {
    throw new Error(`${name} is not readable: ${admission.detail}`);
  }
  return admission;
}

describe('report parity', () => {
  it.each(['signup', 'scheduling', 'home-inspection', 'request-info'])(
    '%s: the device report equals the committed vector',
    (name) => {
      const fixture = admitted(name);
      expect(evaluateAdmitted(fixture, fixture.vector.input.values)).toBe(
        canonicalizeRestricted(fixture.vector.expectedReport),
      );
    },
  );

  it('states the report hash the vector records', () => {
    for (const name of ['signup', 'scheduling', 'home-inspection', 'request-info']) {
      const fixture = admitted(name);
      const report = JSON.parse(evaluateAdmitted(fixture, fixture.vector.input.values)) as {
        readonly reportHash?: unknown;
      };
      expect(report.reportHash).toBe(fixture.vector.expectedReport['reportHash']);
    }
  });
});
