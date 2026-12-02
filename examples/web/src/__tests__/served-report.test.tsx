// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../App';
import { clearHostState, openFixture } from './open-fixture';
import { FIXTURES } from '@azx-pbc/example-shared/fixtures';
import { readVector } from '@azx-pbc/example-shared/fixtures';

/**
 * The report the served page produces, byte for byte.
 *
 * The parity module checks the evaluator against the committed vector; this checks the page. They
 * are different claims: the page reaches the report through the host's starting record, the
 * session's committed values and `useForm().handleSubmit()`, so a value the host dropped or the
 * session rewrote would show up here and nowhere else. The comparison is the canonical text
 * rather than the hash, because a drifted report with a re-pinned hash would pass a hash check.
 */

afterEach(() => {
  cleanup();
  clearHostState();
});

describe('the served page report', () => {
  it.each(['signup', 'scheduling', 'home-inspection', 'request-info'])(
    '%s: submitting the starting record reproduces the committed vector',
    async (name) => {
      const source = FIXTURES.find((fixture) => fixture.name === name);
      if (source === undefined) throw new Error(`no ${name} fixture`);
      const vector = readVector(source.vector, `${name}/vector.json`);

      render(<App />);
      openFixture(name);
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const next = document.querySelector<HTMLElement>('[data-wizard-next]');
        if (next === null) break;
        fireEvent.click(next);
      }
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

      const report = await screen.findByTestId('report', undefined, { timeout: 3000 });
      expect(report.textContent).toBe(canonicalizeRestricted(vector.expectedReport));
    },
  );
});
