import { describe, expect, it } from 'vitest';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import { FIXTURES } from '@azx-pbc/example-shared/fixtures';
import { admitFixture, evaluateAdmitted } from '@azx-pbc/example-shared/fixtures';
import type { AdmittedFixture } from '@azx-pbc/example-shared/fixtures';

/**
 * Report parity in the browser: the canonical report text equals the committed vector byte for
 * byte. A matching hash would not be the same assertion — a drifted report with a re-pinned hash
 * would pass a hash check and fail this one.
 */

function admitted(name: string): AdmittedFixture {
  const source = FIXTURES.find((fixture) => fixture.name === name);
  if (source === undefined) throw new Error(`no ${name} fixture`);
  const admission = admitFixture(source);
  if (admission.kind !== 'ready')
    throw new Error(`${name} was refused: ${admission.refusal.reason}`);
  return admission;
}

describe('report parity', () => {
  it.each(['signup', 'scheduling', 'home-inspection', 'request-info'])(
    '%s: the browser report equals the committed vector',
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
