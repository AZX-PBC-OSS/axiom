import { expect, test } from '@playwright/test';
import { actAs, control, input, openFixture, openSettings, report, submit } from './journeys.js';

/**
 * **signup** — identity and contact, every validation class, a capability-gated section, localized
 * labels, and the server's report.
 *
 * The capability is not a client toggle: the server answers for a principal, and a principal
 * without the capability is never sent the staff fields — so removing the capability removes the
 * values from the payload and the controls from the page, which is what this journey asserts.
 */
test.describe('signup', () => {
  test('captures identity, refuses a malformed address, and submits to the server', async ({
    page,
  }) => {
    await openFixture(page, 'signup');

    await expect(page.getByRole('heading', { name: 'Your details' })).toBeVisible();
    await input(page, 'f_full_name').fill('Ada Lovelace');
    await input(page, 'f_email').fill('not-an-email');

    // The validation class is an artifact rule, revealed by the control that owns it.
    await expect(control(page, 'f_email')).toContainText(
      'Enter an email address like name@example.com.',
    );
    await expect(page.getByRole('alert')).toContainText(
      'Enter an email address like name@example.com.',
    );

    await input(page, 'f_email').fill('ada@example.com');
    await expect(page.getByRole('alert')).toHaveCount(0);

    // Required and non-blocking validation are distinct classes in the same journey. Clearing a
    // required value states the blocker immediately and withholds the submit control, so the
    // user repairs the record rather than clicking a control that cannot succeed.
    await input(page, 'f_full_name').fill('');
    await expect(page.getByRole('button', { name: 'Submit', exact: true })).toBeDisabled();
    await expect(page.getByRole('alert')).toContainText('Full name is required');
    await input(page, 'f_full_name').fill('Ada Lovelace');
    await input(page, 'f_site').fill('not-a-url');
    await expect(control(page, 'f_site')).toContainText('This is not a website address.');
    await input(page, 'f_site').fill('https://example.com/ada');

    await submit(page);
    const served = await report(page);
    expect(served['schemaId']).toBe('s_signup');
    expect(served['reportHash']).toMatch(/^[0-9a-f]{64}$/);
    expect(served['status']).toBe('PASS');
  });

  test('switches locale without recompiling the artifact', async ({ page }) => {
    await openFixture(page, 'signup');
    const before = await page.getByRole('heading', { level: 2 }).first().textContent();
    await openSettings(page);
    await page
      .getByRole('navigation', { name: 'Language' })
      .getByRole('button', { name: 'es' })
      .click();
    await expect(page.getByRole('heading', { level: 2 }).first()).not.toHaveText(before ?? '');
    await expect(page.getByRole('heading', { name: 'Tus datos' })).toBeVisible();
    // The locale is painted on the form's own container: `lang` voices the text in Spanish and
    // `dir` (from the bindings' `useDirection`) is the direction the layout mirrors for.
    const shell = page.locator('[data-locale="es"]');
    await expect(shell).toHaveAttribute('lang', 'es');
    await expect(shell).toHaveAttribute('dir', 'ltr');
    // The rule's own message is localized too.
    await input(page, 'f_email').fill('bad');
    await expect(control(page, 'f_email')).toContainText(
      'Introduce una dirección de correo como nombre@ejemplo.com.',
    );
  });

  test('an Arabic document declares Arabic on the page and the form, and runs right to left', async ({
    page,
  }) => {
    await openFixture(page, 'signup');
    await openSettings(page);
    await page
      .getByRole('navigation', { name: 'Language' })
      .getByRole('button', { name: 'ar' })
      .click();

    // The form root states both facts: Arabic text, right-to-left layout.
    const shell = page.locator('[data-locale="ar"]');
    await expect(shell).toHaveAttribute('lang', 'ar');
    await expect(shell).toHaveAttribute('dir', 'rtl');
    await expect(page.getByRole('heading', { name: 'قبل أن تبدأ' })).toBeVisible();

    // And so does the page: an Arabic document is not declared English at the root.
    const root = page.locator('html');
    await expect(root).toHaveAttribute('lang', 'ar');
    await expect(root).toHaveAttribute('dir', 'rtl');

    // The English application chrome inside the Arabic page keeps its own language, so a screen
    // reader voices the form as Arabic and the host's title as English.
    await expect(page.locator('header.app-bar')).toHaveAttribute('lang', 'en');
  });

  test('removing the capability removes the staff fields from the payload and the page', async ({
    page,
  }) => {
    // The default principal has the capability.
    const granted = await page.request.get('/api/fixtures/signup');
    const grantedBody = (await granted.json()) as { values: Record<string, unknown> };
    expect(Object.keys(grantedBody.values)).toContain('f_staff_notes');

    // A principal without it is not sent the value at all.
    await actAs(page, 'guest');
    const guest = await page.request.get('/api/fixtures/signup');
    const guestBody = (await guest.json()) as {
      values: Record<string, unknown>;
      overlay: { rules: { match: string; access: string }[] };
    };
    expect(Object.keys(guestBody.values)).not.toContain('f_staff_notes');
    expect(Object.keys(guestBody.values)).not.toContain('f_staff_ref');
    expect(
      guestBody.overlay.rules
        .filter((rule) => rule.match.startsWith('f_staff'))
        .map((rule) => rule.access),
    ).toEqual(['hidden', 'hidden']);

    // And the page the guest opens paints no staff control.
    await openFixture(page, 'signup', 'guest');
    await expect(control(page, 'f_full_name')).toBeVisible();
    await expect(control(page, 'f_staff_notes')).toHaveCount(0);
  });
});
