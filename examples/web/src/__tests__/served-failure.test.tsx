// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { clearHostState, openFixture } from './open-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.querySelector('meta[name="axiom-api"]')?.remove();
  clearHostState();
});

describe('a served record that cannot be loaded', () => {
  it.each([
    ['the API rejects', () => Promise.reject(new Error('connection refused'))],
    ['the API has no fixture route', () => Promise.resolve(new Response(null, { status: 404 }))],
    ['the API answers malformed JSON', () => Promise.resolve(new Response('not json'))],
    [
      'the API answers an invalid decision',
      () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              values: {},
              env: { tier: 'elsewhere' },
              overlay: { accessVersion: 0, rules: [] },
            }),
          ),
        ),
    ],
  ])('%s', async (_name, answer) => {
    const marker = document.createElement('meta');
    marker.setAttribute('name', 'axiom-api');
    marker.setAttribute('content', '/api');
    document.head.append(marker);
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockImplementation(answer));

    render(<App />);
    openFixture('signup');

    const failure = await screen.findByText('The form could not be opened');
    expect(failure.closest('[data-served="failed"]')).not.toBeNull();
    expect(document.querySelectorAll('[data-render-tree]')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();

    // A server outage is not a dead end: the same fixture opens from the bundled seed offline.
    fireEvent.click(screen.getByRole('button', { name: 'Open the bundled record offline' }));
    await waitFor(() => expect(document.querySelectorAll('[data-render-tree]')).toHaveLength(1));
    expect(document.querySelector('main[data-offline="true"]')).not.toBeNull();
  });
});
