// @vitest-environment jsdom
import { admitFixture, FIXTURES } from '@azx-pbc/example-shared/fixtures';
import { afterEach, describe, expect, it } from 'vitest';
import {
  forgetOfflineSubmission,
  rememberOfflineSubmission,
  submissionValuesOf,
} from '../offline/receipt';
import { clearHostState } from './open-fixture';

const REPORT_HASH = 'a'.repeat(64);

afterEach(() => {
  // Keep a failed assertion in this probe from becoming input to the next shared-worker file.
  for (const fixture of FIXTURES) forgetOfflineSubmission(fixture.name);
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState({}, '', '/');
});

describe('the shared application host teardown', () => {
  it('resets storage, navigation, and remembered submissions for every fixture', () => {
    window.localStorage.setItem('axiom.example.web.draft.signup', 'draft');
    window.sessionStorage.setItem('axiom.example.gallery-scroll', '120');
    window.history.replaceState({}, '', '/gallery?fixture=signup&tab=form#receipt');

    for (const fixture of FIXTURES) {
      const admitted = admitFixture(fixture);
      if (admitted.kind !== 'ready') throw new Error(`${fixture.name} was not admitted`);
      rememberOfflineSubmission(fixture.name, REPORT_HASH, {
        schemaId: admitted.artifact.schemaId,
        schemaVersion: admitted.artifact.schemaVersion,
        values: admitted.vector.input.values,
      });
      expect(
        submissionValuesOf(
          fixture.name,
          admitted.artifact.schemaId,
          admitted.artifact.schemaVersion,
          {
            reportHash: REPORT_HASH,
            allowStorageFallback: false,
          },
        )?.values,
      ).toBe(admitted.vector.input.values);
    }

    clearHostState();

    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(window.location.pathname).toBe('/');
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('');
    for (const fixture of FIXTURES) {
      const admitted = admitFixture(fixture);
      if (admitted.kind !== 'ready') throw new Error(`${fixture.name} was not admitted`);
      expect(
        submissionValuesOf(
          fixture.name,
          admitted.artifact.schemaId,
          admitted.artifact.schemaVersion,
          {
            reportHash: REPORT_HASH,
            allowStorageFallback: false,
          },
        ),
      ).toBeUndefined();
    }
  });
});
