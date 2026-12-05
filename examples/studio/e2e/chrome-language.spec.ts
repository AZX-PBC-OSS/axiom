import { expect, test } from '@playwright/test';
import { openFixture, pageTab, speakLocale } from './journeys.js';

/**
 * The studio's own language, in the assembled application.
 *
 * The unit lane proves that every catalogue member is translated; these journeys prove the page
 * an administrator actually uses when it speaks Spanish: the document it states, the check
 * surfaces inside it, the refusal a mistyped language earns, and the prerequisite a blank form
 * states before it can hold a second language.
 *
 * The switch is the preview's language bar because that is the one control the application offers
 * for it, and the assertions are the words painted on screen rather than a catalogue the runner
 * imported.
 */

/** Opens the two-language fixture, then switches the page's own words to Spanish. */
async function openInSpanish(page: import('@playwright/test').Page): Promise<void> {
  await openFixture(page, 'Regional rate lookup');
  await speakLocale(page, 'es');
}

test.describe('the studio speaking Spanish', () => {
  test('states the page language it is voiced in', async ({ page }) => {
    await openInSpanish(page);
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');

    // The chrome around the form is Spanish, not only the form inside it.
    await expect(pageTab(page, 'Preguntas')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Publicar', exact: true })).toBeVisible();

    // The form's own subtree states the same language for its reader, and paints the document's
    // Spanish text rather than its default language's.
    const preview = page.locator('[data-studio-preview="strict"]');
    await expect(preview).toHaveAttribute('lang', 'es');
    await expect(preview).toContainText('Cantidad');
  });

  test('renders the Checks page in Spanish without an English label leaking through', async ({
    page,
  }) => {
    await openInSpanish(page);
    await pageTab(page, 'Comprobaciones').click();
    await expect(page.locator('[data-page="rules"]')).toBeVisible();

    // The rule builder's own controls, from the package's catalogue.
    const template = page.locator('#new-rule-template');
    await expect(template.locator('option').first()).toHaveText('Hacer obligatoria una pregunta');
    await expect(template.locator('option[value="check"]')).toHaveText('Comprobar un valor');

    // The rule list's actions and disclosure, from the package's list catalogue.
    await expect(page.locator('[data-rule-list] [data-rule]')).toHaveCount(2);
    await expect(page.getByRole('button', { name: /^Editar /u })).toHaveCount(2);
    await expect(page.locator('[data-rule-list] summary').first()).toHaveText('Avanzado');

    const text = await page.locator('[data-page="rules"]').innerText();
    for (const spanish of [
      'Comprobación nueva',
      'Comprobar Cantidad',
      'Ingrese al menos dos artículos.',
    ]) {
      expect(text, `the Checks page says ${spanish}`).toContain(spanish);
    }
    for (const english of [
      'Make a question required',
      'Check a value',
      'Add check',
      'Advanced',
      'Submit blocker',
      'Remove',
    ]) {
      expect(text, `the Checks page leaks ${english}`).not.toContain(english);
    }
  });

  test('answers a mistyped language in Spanish, engine detail behind Advanced', async ({
    page,
  }) => {
    await openInSpanish(page);
    await pageTab(page, 'Traducciones').click();
    await page.getByLabel('Añadir un idioma', { exact: true }).fill('Spanish');
    await page.getByRole('button', { name: 'Añadir', exact: true }).click();

    const notice = page.locator('[data-page="translations"] [data-refusal="draft"]');
    await expect(notice).toBeVisible();
    await expect(notice).toContainText('Escribe el idioma como una etiqueta corta');
    // The store's English repair is the developer's material and is not what the page says out
    // loud; the disclosure it sits in is closed until somebody opens it.
    const advanced = notice.locator('details[data-developer-surface]');
    await expect(advanced.locator('summary')).toHaveText('Detalles técnicos');
    await expect(advanced.locator('p').first()).toBeHidden();
    await expect(notice.getByText(/canonical locale tag/u)).toBeHidden();

    await advanced.locator('summary').click();
    await expect(advanced).toContainText('INVALID_LOCALE');
    await expect(advanced.locator('p').first()).toBeVisible();
    await expect(notice.getByText(/canonical locale tag/u)).toBeVisible();
  });

  test('states the missing question before a blank form can hold a second language', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Admin Studio' })).toBeVisible();
    await page.locator('[data-blank]').click();
    await expect(page.locator('[data-region="questions"]')).toBeVisible();

    await pageTab(page, 'Translations').click();
    await page.getByLabel('Add a language', { exact: true }).fill('es');
    await page.getByRole('button', { name: 'Add', exact: true }).click();

    // The prerequisite is stated by the panel that asked, not as a structural store refusal.
    await expect(page.locator('#studio-add-language')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('[data-page="translations"]')).toContainText(
      'Add a question first: a form needs one before it can hold another language.',
    );
    await expect(page.locator('[data-refusal="draft"]')).toHaveCount(0);

    // With a question in place the same declaration lands, and the language is listed.
    await pageTab(page, 'Questions').click();
    await page.locator('[data-tray-item="short_text"]').click();
    await pageTab(page, 'Translations').click();
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.locator('[data-language="es"]')).toHaveText('ES');
    await expect(page.locator('[data-refusal="draft"]')).toHaveCount(0);
  });
});
