import { vi } from 'vitest';
import { FIXTURES, readArtifact, readVector } from '@azx-pbc/example-shared/fixtures';

/**
 * The demo page's served-API double.
 *
 * `markServed` is the one way a suite tells the page which API base to read from its document;
 * every suite that serves the app uses it, so no two files can write a different marker.
 * `servedSignup` is the full journey: it answers the record, session, principals and submit
 * requests a served signup boots into. Those answers are the same in every suite that drives that
 * journey, and the submit answer is the one thing a case supplies, so the record shape and the
 * fetch router live here instead of in each file that needs them.
 */

/** Marks the loaded document as served by an API, replacing any marker an earlier case left. */
export function markServed(base = '/api'): void {
  document.querySelector('meta[name="axiom-api"]')?.remove();
  document.querySelector('meta[name="axiom-offline-api"]')?.remove();
  const marker = document.createElement('meta');
  marker.setAttribute('name', 'axiom-api');
  marker.setAttribute('content', base);
  document.head.append(marker);
}

/**
 * Marks the loaded document as the service worker's offline shell.
 *
 * The stripped shell drops the served marker so the page stays on the device's record, and
 * keeps only the queue's API root under the second marker the worker writes.
 */
export function markOfflineShell(base = '/api'): void {
  document.querySelector('meta[name="axiom-api"]')?.remove();
  document.querySelector('meta[name="axiom-offline-api"]')?.remove();
  const marker = document.createElement('meta');
  marker.setAttribute('name', 'axiom-offline-api');
  marker.setAttribute('content', base);
  document.head.append(marker);
}

/** One fixture record, every declared field writable, as the served API answers it. */
function servedRecord(name: string): Readonly<Record<string, unknown>> {
  const source = FIXTURES.find((fixture) => fixture.name === name);
  if (source === undefined) throw new Error(`no ${name} fixture`);
  const vector = readVector(source.vector, `${name}/vector.json`);
  const artifact = readArtifact(source.artifact, `${name}/artifact.json`);
  return {
    values: vector.input.values,
    context: vector.input.context ?? {},
    env: { ...vector.env, tier: 'client' },
    overlay: {
      accessVersion: 1,
      defaultAccess: 'read_only',
      rules: artifact.fields.map((field) => ({
        kind: 'exact',
        match: field.fieldId,
        access: 'read_write',
      })),
    },
    redacted: [],
    withheld: [],
  };
}

/**
 * A served API whose record loads, whose session is issued, and whose principals are listed.
 *
 * `submissions` is the answer the submit endpoint gives, so one helper serves both the journeys
 * that expect a sealed report and the ones that expect a record the server never received. The
 * principal list carries two entries because the app bar lets a reader switch to the second one,
 * and a submission is then queued under the principal that sent it.
 */
export function servedFixture(
  name: string,
  submissions: (init?: RequestInit) => Promise<Response>,
): void {
  const record = servedRecord(name);
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/session')) {
        return Promise.resolve(new Response(JSON.stringify({ ok: true })));
      }
      if (url.endsWith('/principals')) {
        return Promise.resolve(
          new Response(JSON.stringify({ principals: ['default', 'auditor'] })),
        );
      }
      if (url.includes('/submissions')) return submissions(init);
      return Promise.resolve(new Response(JSON.stringify(record)));
    }),
  );
}

/** Serves the signup journey used by the majority of workspace cases. */
export function servedSignup(submissions: (init?: RequestInit) => Promise<Response>): void {
  servedFixture('signup', submissions);
}
