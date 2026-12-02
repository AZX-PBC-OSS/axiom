// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FIXTURES, readVector } from '@azx-pbc/example-shared/fixtures';
import { App } from '../App';
import { clearHostState, openFixture } from './open-fixture';

/**
 * Review probe: what the page tells a reader when the submission does not reach the server.
 *
 * The served page publishes a device-sealed report when the submit request fails, and the
 * receipt that report paints is the only thing the reader sees. This probe states the claim the
 * receipt has to keep: a record the server never received is never announced as sent.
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

/** Every declared field granted `read_write`, so the form opens editable. */
function readWriteOverlay(): { accessVersion: number; defaultAccess: string; rules: unknown[] } {
  const artifact = signupFixture().artifact as { fields: { fieldId: string }[] };
  return {
    accessVersion: 1,
    defaultAccess: 'read_only',
    rules: artifact.fields.map((field) => ({
      kind: 'exact',
      match: field.fieldId,
      access: 'read_write',
    })),
  };
}

describe('a submission that never reaches the server', () => {
  it('is not announced as sent', async () => {
    markServed();
    const vector = readVector(signupFixture().vector, 'signup/vector.json');
    const record = {
      values: vector.input.values,
      context: {},
      env: { ...vector.env, tier: 'client' },
      overlay: readWriteOverlay(),
      redacted: [],
      withheld: [],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input: RequestInfo | URL) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.endsWith('/api/session')) {
          return Promise.resolve(new Response(JSON.stringify({ ok: true })));
        }
        if (url.includes('/submissions')) {
          // The record is served; the submission does not get through.
          return Promise.reject(new TypeError('Failed to fetch'));
        }
        if (url.endsWith('/api/principals')) {
          return Promise.resolve(new Response(JSON.stringify({ principals: ['default'] })));
        }
        return Promise.resolve(new Response(JSON.stringify(record)));
      }),
    );

    render(<App />);
    openFixture('signup');
    // The record landed: the form is painted.
    await screen.findAllByText('Budget');

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => {
      expect(document.querySelector('[data-receipt]')).not.toBeNull();
    });
    const heading = document.querySelector('[data-receipt] h2');
    if (heading === null) throw new Error('the receipt painted no heading');
    const outcome = document.querySelector('[data-receipt-outcome]');
    const origin = document.querySelector('[data-report-origin]');
    // The receipt says where the record came from: this one the device sealed.
    expect(origin?.getAttribute('data-report-origin')).toBe('offline');
    // A record the server never received is not "sent", and nothing was recorded by anyone.
    expect(heading.textContent).not.toBe('Your form was sent');
    expect(outcome?.getAttribute('data-receipt-outcome')).toBe('deferred');
    expect(outcome?.textContent).not.toBe('Your answers have been recorded.');
  });

  it.each([
    ['503 server error', () => Promise.resolve(new Response('unavailable', { status: 503 }))],
    [
      'malformed 200 without a report',
      () => Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 })),
    ],
  ])('shows saved-on-device copy instead of sent on %s', async (_label, submitResponse) => {
    markServed();
    const vector = readVector(signupFixture().vector, 'signup/vector.json');
    const record = {
      values: vector.input.values,
      context: {},
      env: { ...vector.env, tier: 'client' },
      overlay: readWriteOverlay(),
      redacted: [],
      withheld: [],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input: RequestInfo | URL) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.endsWith('/api/session')) {
          return Promise.resolve(new Response(JSON.stringify({ ok: true })));
        }
        if (url.includes('/submissions')) {
          return submitResponse();
        }
        if (url.endsWith('/api/principals')) {
          return Promise.resolve(new Response(JSON.stringify({ principals: ['default'] })));
        }
        return Promise.resolve(new Response(JSON.stringify(record)));
      }),
    );

    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => {
      expect(document.querySelector('[data-receipt]')).not.toBeNull();
    });
    const heading = document.querySelector('[data-receipt] h2');
    const outcome = document.querySelector('[data-receipt-outcome]');
    const origin = document.querySelector('[data-report-origin]');
    expect(origin?.getAttribute('data-report-origin')).toBe('offline');
    expect(heading?.textContent).toBe('Saved on this device');
    expect(outcome?.getAttribute('data-receipt-outcome')).toBe('deferred');
    expect(outcome?.textContent).not.toBe('Your answers have been recorded.');
  });

  it('announces a server refusal via role="alert" without stealing keyboard focus', async () => {
    markServed();
    const vector = readVector(signupFixture().vector, 'signup/vector.json');
    const record = {
      values: vector.input.values,
      context: {},
      env: { ...vector.env, tier: 'client' },
      overlay: readWriteOverlay(),
      redacted: [],
      withheld: [],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input: RequestInfo | URL) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.endsWith('/api/session')) {
          return Promise.resolve(new Response(JSON.stringify({ ok: true })));
        }
        if (url.includes('/submissions')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                refused: { reason: 'write_forbidden', fieldId: 'f_budget', by: 'server' },
              }),
              { status: 403 },
            ),
          );
        }
        if (url.endsWith('/api/principals')) {
          return Promise.resolve(new Response(JSON.stringify({ principals: ['default'] })));
        }
        return Promise.resolve(new Response(JSON.stringify(record)));
      }),
    );

    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');

    const submitButton = screen.getByRole('button', { name: 'Submit' });
    submitButton.focus();
    fireEvent.click(submitButton);

    const errorAlert = await waitFor(() => {
      const node = document.getElementById('submission-error');
      if (node === null) throw new Error('expected #submission-error');
      return node;
    });
    expect(errorAlert.getAttribute('role')).toBe('alert');
    expect(errorAlert.getAttribute('tabindex')).toBeNull();
    expect(document.activeElement).not.toBe(errorAlert);
  });
});
