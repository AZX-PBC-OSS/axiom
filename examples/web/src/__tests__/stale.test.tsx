// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The stale screen, reached through the application.
 *
 * The four files a device ships are the boundary this module replaces: each fixture below is a
 * committed one with a single fact changed — a doctored digest, an empty cache, a record date
 * moved outside the pinned window, a record that states no date at all. That is the state a
 * stale or tampered installation is in, and the page must paint the reason instead of a form.
 * Nothing on these paths opens a session, so the assertions are that no render tree exists and
 * no control was painted, which is what "never evaluated" looks like from outside.
 *
 * A stale window is produced by moving the record date, never the table's bounds: the table's
 * bytes are pinned, and editing `effectiveFrom`/`effectiveTo` changes its digest, so admission
 * would answer `table_digest_mismatch` before it ever asked about the window.
 *
 * The no-date screen is proved on the committed `home-inspection` fixture, whose client rule
 * really reads `t_jurisdiction_codes`, with only the record date removed. The artifact this
 * module used to hand-build — request-info pinning `t_documents` with no digest — is not a
 * state the compiler can emit: a declared table no rule reads is omitted from the pin list, so
 * no tier reaches it, and a pin that carries no digest is refused at compile time.
 */
// A worker keeps one mock registry across files when isolation is off. Removing this file's mock
// at the end hands the real module to whatever runs next.
afterAll(() => {
  vi.doUnmock('@azx-pbc/example-shared/fixtures');
  vi.resetModules();
});

// The mocked corpus renames two fixtures, so the real names are recorded here: they are what a
// remembered submission is keyed by, and teardown must forget them.
let realFixtureNames: readonly string[] = [];

vi.resetModules();
vi.doMock('@azx-pbc/example-shared/fixtures', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@azx-pbc/example-shared/fixtures')>();
  realFixtureNames = actual.FIXTURES.map((fixture) => fixture.name);

  const source = (name: string) => {
    const fixture = actual.FIXTURES.find((entry) => entry.name === name);
    if (fixture === undefined) throw new Error(`no ${name} fixture`);
    return fixture;
  };

  /** One fixture with only its record date changed; the pinned table bytes are untouched. */
  const withRecordDate = (
    fixture: (typeof actual.FIXTURES)[number],
    recordDate: string | undefined,
  ) => {
    const vector = fixture.vector as { readonly env: Record<string, unknown> };
    return { ...fixture, vector: { ...vector, env: { ...vector.env, recordDate } } };
  };

  const homeInspection = source('home-inspection');

  return {
    ...actual,
    FIXTURES: [
      { ...source('signup'), pin: { artifactCanonicalSha256: '0'.repeat(64) } },
      { ...source('scheduling'), tables: { tables: [] } },
      { ...withRecordDate(homeInspection, '2025-09-10'), name: 'home-inspection-stale' },
      { ...withRecordDate(homeInspection, undefined), name: 'home-inspection-no-date' },
    ],
  };
});

const { App } = await import('../App');
// The same module graph `App` runs in: `clearHostState` must forget submissions from the
// `rememberedSubmissions` map this graph writes, not the one cached before `resetModules`.
const { clearHostState, openFixture } = await import('./open-fixture');

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('lang');
  clearHostState(realFixtureNames);
});

describe.each([
  ['signup', 'artifact_hash', 'not the one this build was pinned to'],
  ['scheduling', 'table_missing', 't_service_catalogue v1'],
  ['home-inspection-stale', 'table_stale', 't_jurisdiction_codes v1'],
  ['home-inspection-no-date', 'no_record_date', 't_jurisdiction_codes'],
] as const)('a refused %s fixture', (name, reason, detail) => {
  it(`paints the stale screen instead of the form (%s)`, () => {
    render(<App />);
    openFixture(name);

    const refused = document.querySelector('[data-readiness="refused"]');
    if (refused === null) throw new Error(`${name} painted no readiness state`);
    expect(refused.getAttribute('role')).toBe('alert');
    expect(
      refused.querySelector('[data-refusal-reason]')?.getAttribute('data-refusal-reason'),
    ).toBe(reason);
    expect(refused.textContent ?? '').toContain(detail);

    // No session opened: there is no tree to paint and nothing to submit.
    expect(document.querySelectorAll('[data-render-tree]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-control]')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();
  });
});

describe('stale screen localization', () => {
  it('renders the refused screen and back button in the document language', () => {
    document.documentElement.setAttribute('lang', 'es');
    render(<App />);
    openFixture('signup');

    const refused = document.querySelector('[data-readiness="refused"]');
    if (refused === null) throw new Error('signup painted no readiness state');
    expect(refused.querySelector('h2')?.textContent).toBe(
      'Este formulario no se puede abrir sin conexión',
    );
    expect(refused.textContent ?? '').not.toContain('This form cannot be opened offline');
    expect(screen.getByRole('heading', { level: 1, name: 'Sign-up' })).toBeDefined();
    expect(document.getElementById('main-content')?.getAttribute('lang')).toBe('es');
    expect(document.querySelector('[data-back-to-fixtures]')?.textContent).toContain(
      'Todos los formularios',
    );
  });
});
