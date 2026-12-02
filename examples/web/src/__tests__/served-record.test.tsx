// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { clearHostState, openFixture } from './open-fixture';
import { FIXTURES } from '@azx-pbc/example-shared/fixtures';
import { readVector } from '@azx-pbc/example-shared/fixtures';

/**
 * The served record is untrusted input in two ways: a value it omits may be one the server
 * withheld, and a value it carries may be one the wire contract refuses. The first is wired by
 * `App` as `redacted` on the provider; the second must paint a failure screen rather than throw
 * from a render.
 *
 * The `redacted` wiring itself is asserted where a reader meets it: a withheld value states the
 * deferral and carries no required mark (`packages/web/src/__tests__/withheld-controls.test.tsx`),
 * and the served handoff is proved end to end by `e2e/access.spec.ts`. This file covers the two
 * paths that are about the record's own shape: a value the declaration refuses, and a masked
 * value the host paints with its stand-in.
 */

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.querySelector('meta[name="axiom-api"]')?.remove();
  clearHostState();
});

function markServed(): void {
  const marker = document.createElement('meta');
  marker.setAttribute('name', 'axiom-api');
  marker.setAttribute('content', '/api');
  document.head.append(marker);
}

function signupFixture(): (typeof FIXTURES)[number] {
  const source = FIXTURES.find((fixture) => fixture.name === 'signup');
  if (source === undefined) throw new Error('no signup fixture');
  return source;
}

/** Every declared field granted `access`, so nothing is hidden by the access answer. */
function overlayWith(accessOf: (fieldId: string) => 'read_write' | 'masked'): {
  accessVersion: number;
  defaultAccess: string;
  rules: unknown[];
} {
  const artifact = signupFixture().artifact as { fields: { fieldId: string }[] };
  return {
    accessVersion: 1,
    defaultAccess: 'read_only',
    rules: artifact.fields.map((field) => ({
      kind: 'exact',
      match: field.fieldId,
      access: accessOf(field.fieldId),
    })),
  };
}

function readWriteOverlay(): ReturnType<typeof overlayWith> {
  return overlayWith(() => 'read_write');
}

function stubFetch(answer: () => Response): void {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(answer())),
  );
}

describe('a served record the wire contract refuses', () => {
  it('paints the failure screen instead of throwing from render', async () => {
    markServed();
    stubFetch(
      () =>
        new Response(
          JSON.stringify({
            // `f_budget` is money: the declaration admits an object, not a string.
            values: { f_budget: 'not-a-money-value' },
            context: {},
            env: { tier: 'client' },
            overlay: readWriteOverlay(),
            withheld: [],
          }),
        ),
    );

    render(<App />);
    openFixture('signup');

    const failure = await screen.findByText('The saved answers do not fit this form');
    expect(failure.closest('[data-served="failed"]')).not.toBeNull();
    expect(document.querySelectorAll('[data-render-tree]')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();
  });
});

describe('a served field the decision masks', () => {
  it('paints the host stand-in the page supplies, not an empty box', async () => {
    markServed();
    const source = signupFixture();
    const vector = readVector(source.vector, 'signup');
    stubFetch(
      () =>
        new Response(
          JSON.stringify({
            values: vector.input.values,
            context: {},
            env: { ...vector.env, tier: 'client' },
            overlay: overlayWith((fieldId) => (fieldId === 'f_budget' ? 'masked' : 'read_write')),
            withheld: [],
          }),
        ),
    );

    render(<App />);
    openFixture('signup');

    const labels = await screen.findAllByText('Budget');
    const control =
      labels.map((label) => label.closest('[data-binding]')).find((entry) => entry !== null) ??
      null;
    if (control === null) throw new Error('the masked field painted no control');
    const shown = control.querySelector('output');
    expect(shown?.textContent).toContain('••••');
    // The placeholder is visible text; the withholding itself is announced beside it.
    expect(shown?.querySelector('[data-withheld]')?.textContent?.trim()).toBe(
      'The server did not send this value.',
    );
    expect(control.querySelector('input')).toBeNull();
  });
});
