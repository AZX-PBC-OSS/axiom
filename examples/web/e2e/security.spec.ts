import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { actAs, control, input, openFixture } from './journeys.js';

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '../../..');

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The schema version the served artifact declares, read from the committed corpus. */
async function artifactVersionOf(fixture: string): Promise<number> {
  const raw: unknown = JSON.parse(
    await readFile(
      path.join(REPOSITORY_ROOT, `spec/corpus/business-process/${fixture}/artifact.json`),
      'utf8',
    ),
  );
  if (!isRecord(raw) || typeof raw['schemaVersion'] !== 'number') {
    throw new Error(`${fixture}/artifact.json states no version`);
  }
  return raw['schemaVersion'];
}

/** One direct submission body with a key of its own and the artifact's declared version. */
async function submission(
  fixture: string,
  values: Readonly<Record<string, unknown>>,
): Promise<{
  readonly clientId: string;
  readonly artifactVersion: number;
  readonly values: Readonly<Record<string, unknown>>;
}> {
  return { clientId: randomUUID(), artifactVersion: await artifactVersionOf(fixture), values };
}

/** How many records this process holds for one fixture and the session's principal. */
async function recordCount(page: Page, fixture: string): Promise<number> {
  const response = await page.request.get(`/api/records?fixture=${encodeURIComponent(fixture)}`);
  const body: unknown = await response.json();
  if (
    typeof body !== 'object' ||
    body === null ||
    !Array.isArray((body as { records?: unknown }).records)
  ) {
    throw new Error('the records endpoint did not answer a list');
  }
  return (body as { records: readonly unknown[] }).records.length;
}

/**
 * The server boundary the client cannot prove, asserted where it runs.
 *
 * The device is untrusted (`[ACCESS-7.1.1]`): these four tests drive the HTTP surface directly as
 * well as through the page, and each fails if the server trusts the client's copy of a decision.
 */
test.describe('the server boundary', () => {
  test('redacts on read: a field the principal may not read is absent, not hidden', async ({
    page,
  }) => {
    await actAs(page, 'auditor');
    const response = await page.request.get('/api/fixtures/signup');
    const body = (await response.json()) as {
      values: Record<string, unknown>;
      redacted: { fieldId: string }[];
      withheld: { fieldId: string }[];
    };
    // The value is not in the payload at all, and the projection names it in neither handoff
    // list: an overlay that hides a field does not deliver it, so saying which fields it hid
    // would be the existence oracle `[ACCESS-1.3.3]` refuses.
    expect(Object.keys(body.values)).not.toContain('f_email');
    expect(Object.keys(body.values)).not.toContain('f_phone');
    expect(body.redacted).toEqual([]);
    expect(body.withheld).toEqual([]);

    // And the page the auditor opens renders no control for them.
    await openFixture(page, 'signup', 'auditor');
    await expect(control(page, 'f_full_name')).toBeVisible();
    await expect(control(page, 'f_email')).toHaveCount(0);
    await expect(page.locator('input[value="ada@example.com"]')).toHaveCount(0);
  });

  test('rejects on write: the server refuses a field the client was told it may change', async ({
    page,
  }) => {
    // The projection served to this principal says `read_write` for the budget …
    await actAs(page, 'drifted');
    const served = await page.request.get('/api/fixtures/signup');
    const payload = (await served.json()) as {
      overlay: { rules: { match: string; access: string }[] };
    };
    expect(payload.overlay.rules.find((rule) => rule.match === 'f_budget')?.access).toBe(
      'read_write',
    );

    // … and the server refuses a write to it anyway.
    const refused = await page.request.post('/api/fixtures/signup/submissions', {
      data: await submission('signup', {
        f_budget: { minor: '1', currency: 'AUD', scale: 2 },
      }),
    });
    expect(refused.status()).toBe(403);
    const refusal = (await refused.json()) as { refused: { reason: string; fieldId: string } };
    expect(refusal.refused).toEqual({
      reason: 'write_forbidden',
      fieldId: 'f_budget',
      by: 'server',
    });

    // The page shows the server's refusal, not its own overlay's answer.
    await openFixture(page, 'signup', 'drifted');
    await input(page, 'f_budget').fill('1.00');
    await page.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText(
      'The server refused the submission, so nothing was sent.',
    );
  });

  test('does not let omission delete a field the principal may not write', async ({ page }) => {
    await actAs(page, 'drifted');
    const record = await page.request.get('/api/fixtures/signup');
    const { values } = (await record.json()) as { values: Record<string, unknown> };
    // The default principal has the same record and overlay but may submit the budget.
    await actAs(page, 'default');
    const honest = await page.request.post('/api/fixtures/signup/submissions', {
      data: await submission('signup', values),
    });
    const omitted = { ...values };
    delete omitted['f_budget'];
    await actAs(page, 'drifted');
    const answered = await page.request.post('/api/fixtures/signup/submissions', {
      data: await submission('signup', omitted),
    });

    expect(answered.status()).toBe(200);
    const left = (await honest.json()) as { report: string };
    const right = (await answered.json()) as { report: string };
    expect(right.report).toBe(left.report);
  });

  test('accepts no client evidence: a forged report hash changes nothing', async ({ page }) => {
    const record = await page.request.get('/api/fixtures/signup');
    const { values } = (await record.json()) as { values: Record<string, unknown> };

    const honest = await page.request.post('/api/fixtures/signup/submissions', {
      data: await submission('signup', values),
    });
    const tampered = await page.request.post('/api/fixtures/signup/submissions', {
      data: {
        ...(await submission('signup', values)),
        // A device claiming its own answer: none of these members is read.
        reportHash: 'f'.repeat(64),
        gate: { status: 'PASS' },
        projection: { values: {} },
        access: [{ fieldId: 'f_email', access: 'read_write' }],
        overlay: { accessVersion: 99, defaultAccess: 'read_write', rules: [] },
      },
    });

    const left = (await honest.json()) as { report: string };
    const right = (await tampered.json()) as { report: string };
    expect(right.report).toBe(left.report);
  });

  test('derives the overlay from its own decision, never from the request', async ({ page }) => {
    await actAs(page, 'guest');
    const response = await page.request.get('/api/fixtures/signup');
    const body = (await response.json()) as {
      overlay: { rules: { match: string; access: string }[] };
    };
    // The guest's overlay comes from the server's policy: the staff fields are hidden.
    const staff = body.overlay.rules.filter((rule) => rule.match.startsWith('f_staff'));
    expect(staff.map((rule) => rule.access)).toEqual(['hidden', 'hidden']);
  });
});

test.describe('the agent hand-off', () => {
  test('refuses the agent route to a caller without the capability', async ({ page }) => {
    // Acting as the agent is a capability. The guest holds none of it, so the request is
    // forbidden whatever the caller's session names.
    await actAs(page, 'guest');
    const refused = await page.request.post('/api/fixtures/signup/agent', {
      data: { fieldId: 'f_email', value: 'agent@example.com' },
    });
    expect(refused.status()).toBe(403);
    const body = (await refused.json()) as { refused: { reason: string } };
    expect(body.refused.reason).toBe('agent_capability_required');
  });

  test('sends the agent no field the agent capability does not gate', async ({ page }) => {
    // The agent holds the one capability that names its act, and nothing else. The artifact
    // hides the staff fields from a principal without `staff_notes`, and the guest — which has
    // no capabilities — is not sent them, so the agent must not be either.
    await actAs(page, 'agent');
    const response = await page.request.get('/api/fixtures/signup');
    const body = (await response.json()) as {
      values: Record<string, unknown>;
      redacted: { fieldId: string }[];
      withheld: { fieldId: string }[];
      env: { capabilities: string[] };
    };
    expect(body.env.capabilities).toEqual(['agent_fill']);
    expect(Object.keys(body.values)).not.toContain('f_staff_notes');
    expect(Object.keys(body.values)).not.toContain('f_staff_ref');
    // The overlay grants this principal a read of none of the four, so each is redacted: the
    // server names what it holds and did not send, and withholds nothing of its own.
    expect(body.redacted.map((entry) => entry.fieldId).sort()).toEqual([
      'f_email',
      'f_phone',
      'f_staff_notes',
      'f_staff_ref',
    ]);
    expect(body.withheld).toEqual([]);

    // The answer to a fill carries no value for a field the record does not show this principal.
    const filled = await page.request.post('/api/fixtures/signup/agent', {
      data: { fieldId: 'f_email', value: 'agent@example.com' },
    });
    const answer = (await filled.json()) as { fields: { fieldId: string; value?: unknown }[] };
    expect(answer.fields.find((field) => field.fieldId === 'f_staff_notes')?.value).toBeUndefined();
    expect(answer.fields.find((field) => field.fieldId === 'f_staff_ref')?.value).toBeUndefined();
  });
});

test.describe('the answer a redacted principal gets', () => {
  test('carries no value the principal may not read, in the report it returns', async ({
    page,
  }) => {
    // The page paints the report the server returns, so a report evaluated under a wider overlay
    // would print the withheld value even though the payload never carried it.
    const everything = await page.request.get('/api/fixtures/signup');
    const { values: all } = (await everything.json()) as { values: Record<string, unknown> };
    const withheldValues = [all['f_email'], all['f_phone']].map((value) => JSON.stringify(value));
    expect(withheldValues.every((value) => value !== undefined)).toBe(true);

    await actAs(page, 'auditor');
    const record = await page.request.get('/api/fixtures/signup');
    const { values } = (await record.json()) as { values: Record<string, unknown> };
    expect(Object.keys(values)).not.toContain('f_email');

    const submitted = await page.request.post('/api/fixtures/signup/submissions', {
      data: await submission('signup', values),
    });
    expect(submitted.status()).toBe(200);
    const { report } = (await submitted.json()) as { report: string };
    for (const value of withheldValues) expect(report).not.toContain(value);
    // The report states the refusal rather than a value: the field is `hidden` for this reader.
    expect(report).toContain('"access":"hidden"');
  });
});

test.describe('the demo session is the identity', () => {
  test('a request that names another principal receives the session principal', async ({
    page,
    playwright,
  }) => {
    const baseURL = test.info().project.use.baseURL;
    if (typeof baseURL !== 'string') throw new Error('the lane states no base URL');

    // No session at all: the caller is the process default, whatever the query says.
    const anonymous = await playwright.request.newContext({ baseURL });
    try {
      const response = await anonymous.get('/api/fixtures/signup?principal=withheld');
      expect(response.status()).toBe(200);
      const body = (await response.json()) as {
        values: Record<string, unknown>;
        withheld: { fieldId: string }[];
      };
      // The default principal may read the contact fields; `withheld` may not. Seeing them is
      // the proof that the query member was not the identity.
      expect(Object.keys(body.values)).toContain('f_email');
      expect(body.withheld).toEqual([]);
    } finally {
      await anonymous.dispose();
    }

    // A signed session for the default principal, and the same query: still the default.
    await actAs(page, 'default');
    const named = await page.request.get('/api/fixtures/signup?principal=withheld');
    const namedBody = (await named.json()) as {
      values: Record<string, unknown>;
      withheld: { fieldId: string }[];
    };
    expect(Object.keys(namedBody.values)).toContain('f_email');
    expect(namedBody.withheld).toEqual([]);

    // A cookie the caller wrote itself is not a session this process holds.
    await page.context().addCookies([
      {
        name: 'axiom_demo_session',
        value: '0000000000000000000000000000000000000000000',
        url: baseURL,
      },
    ]);
    const forged = await page.request.get('/api/fixtures/signup');
    const forgedBody = (await forged.json()) as { withheld: { fieldId: string }[] };
    expect(forgedBody.withheld).toEqual([]);
  });

  test("two tabs never inherit each other's session", async ({ page, context }) => {
    // Two tabs share one cookie jar. Each tab must still read as the principal it named, not as
    // whichever tab established a session last.
    const second = await context.newPage();
    try {
      await openFixture(page, 'signup', 'default');
      await openFixture(second, 'signup', 'auditor');

      // The default tab asks the server again, after the second tab changed the cookie.
      await page.getByRole('tab', { name: 'Access' }).click();
      await expect(page.locator('[data-access-matrix] caption')).toContainText(
        'Fields for the default principal',
      );
    } finally {
      await second.close();
    }
  });
});

test.describe('a stored record is one the server accepted', () => {
  test('refuses a record the server cannot submit and stores nothing', async ({ page }) => {
    await actAs(page, 'default');
    const before = await recordCount(page, 'home-inspection');
    const record = await page.request.get('/api/fixtures/home-inspection');
    const { values } = (await record.json()) as { values: Record<string, unknown> };

    const refused = await page.request.post('/api/fixtures/home-inspection/submissions', {
      data: await submission('home-inspection', values),
    });
    // The device offered Submit — the server audit is deferred on this tier — and the server's
    // own pass is the one that refuses: meter reading 48210 is above 12.5 × 1000.
    expect(refused.status()).toBe(409);
    const body = (await refused.json()) as {
      refused: { reason: string; verdict: string; blockers: { ruleId?: string }[] };
    };
    expect(body.refused.reason).toBe('not_submittable');
    expect(body.refused.verdict).toBe('BLOCKED');
    expect(body.refused.blockers.map((blocker) => blocker.ruleId)).toContain('r_server_audit');
    expect(await recordCount(page, 'home-inspection')).toBe(before);
  });

  test('refuses a tampered signature, and the signature the server issued stores one record', async ({
    page,
  }) => {
    await actAs(page, 'default');
    const before = await recordCount(page, 'request-info');
    const record = await page.request.get('/api/fixtures/request-info');
    const { values } = (await record.json()) as { values: Record<string, unknown> };

    const signed = await page.request.post('/api/fixtures/request-info/signature', {
      data: { values },
    });
    expect(signed.status()).toBe(200);
    const { signature } = (await signed.json()) as {
      signature: Record<string, unknown>;
    };

    // A device that edits the blob it was given no longer holds the capture this process made.
    const tampered = await page.request.post('/api/fixtures/request-info/submissions', {
      data: await submission('request-info', {
        ...values,
        f_signature: { ...signature, dataHash: 'f'.repeat(64) },
      }),
    });
    expect(tampered.status()).toBe(400);
    const refusal = (await tampered.json()) as { refused: { reason: string } };
    expect(refusal.refused.reason).toBe('verification_failed');
    expect(await recordCount(page, 'request-info')).toBe(before);

    // The capture the signer returned is accepted, and one request stores exactly one record.
    const accepted = await page.request.post('/api/fixtures/request-info/submissions', {
      data: await submission('request-info', { ...values, f_signature: signature }),
    });
    expect(accepted.status()).toBe(200);
    expect(await recordCount(page, 'request-info')).toBe(before + 1);
  });
});
