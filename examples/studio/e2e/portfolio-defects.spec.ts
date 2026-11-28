import { expect, test } from '@playwright/test';
import { pageTab } from './journeys.js';

/**
 * The five portfolio defects a working form builder found in thirty minutes.
 *
 * Each case starts from a shipped template and uses only the surface an administrator has: no
 * source patch for the behaviour under test (one case seeds a help text through Source, because
 * that is how the current rail adds one), no engineer.
 */

test.describe('the portfolio defects', () => {
  test('one readiness answer: the header, the Checks summary and the gate agree', async ({
    page,
  }) => {
    await page.goto('/');
    await page.locator('[data-template="site_visit"]').click();

    // One captured suite proves one path; the second is still unproven, which is the case that
    // used to read "All tests passed" beside "1 path still needs a test".
    await pageTab(page, 'Tests').click();
    await page.getByRole('button', { name: 'Save these answers as a test', exact: true }).click();
    await expect(page.locator('[data-run-note]')).not.toHaveText('');
    await page.getByRole('button', { name: 'Run the tests', exact: true }).click();

    const summary = page.locator('[data-evidence-summary]');
    await expect(summary).toContainText(/test|path|proof/i);
    await expect(summary).not.toContainText(/All tests passed/i);

    // The header's check, the readiness row and the Publish action are the same facts.
    await expect(page.locator('[data-studio-header] [data-readiness]')).toHaveAttribute(
      'data-readiness',
      'not_ready',
    );
    await expect(page.locator('[data-check="evidence"]')).toHaveAttribute('data-state', 'fail');
    await expect(page.locator('[data-publish]')).toHaveAttribute('data-publish', 'not-ready');
    await expect(page.locator('[data-publish-action]')).toBeDisabled();
  });

  test('a duplicate keeps required, bounds and help, lands beside its source and is selected', async ({
    page,
  }) => {
    await page.goto('/');
    await page.locator('[data-template="intake_request"]').click();

    // Seed the facts a field can have: a help sentence, and length bounds the rail can edit.
    await pageTab(page, 'Source').click();
    const source = await page.locator('#source-text').inputValue();
    const document_ = JSON.parse(source) as {
      fields: {
        fieldId: string;
        descriptionKey?: string;
        minLength?: number;
        maxLength?: number;
        minLengthMessageKey?: string;
        maxLengthMessageKey?: string;
      }[];
      messages: Record<string, Record<string, string>>;
    };
    const target = document_.fields.find((field) => field.fieldId === 'f_requester_name');
    if (target === undefined) throw new Error('the intake template has no name field');
    target.descriptionKey = 'field.requester_name.help';
    target.minLength = 2;
    target.maxLength = 60;
    target.minLengthMessageKey = 'validate.requester_name_min';
    target.maxLengthMessageKey = 'validate.requester_name_max';
    document_.messages['field.requester_name.help'] = { en: 'Your legal name.' };
    document_.messages['validate.requester_name_min'] = { en: 'Write at least two characters.' };
    document_.messages['validate.requester_name_max'] = { en: 'Write no more than sixty.' };
    await page.locator('#source-text').fill(JSON.stringify(document_));
    await page.getByRole('button', { name: 'Apply changes' }).click();
    await expect(page.locator('[data-source-status="applied"]')).toBeVisible();
    await pageTab(page, 'Questions').click();

    await page.locator('[data-question-row="f_requester_name"] .studio-row__label').click();
    const rail = page.locator('[data-region="rail"]');
    await expect(rail.getByLabel('Minimum length', { exact: true })).toHaveValue('2');
    await expect(rail.getByLabel('Maximum length', { exact: true })).toHaveValue('60');
    await expect(rail.getByLabel('Help text', { exact: true })).toHaveValue('Your legal name.');

    await page.getByRole('button', { name: 'Actions for Your name' }).click();
    await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();

    const copyId = 'f_your_name_copy';
    const rows = page.locator('[data-canvas-row]');
    const ids = await rows.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('data-question-row')),
    );
    expect(ids.indexOf(copyId)).toBe(ids.indexOf('f_requester_name') + 1);

    // The copy is selected, and the rail states the facts it kept.
    await expect(page.locator('[data-region="rail"]')).toContainText('Your name copy');
    await expect(rail.getByLabel('Required', { exact: true })).toBeChecked();
    await expect(rail.getByLabel('Minimum length', { exact: true })).toHaveValue('2');
    await expect(rail.getByLabel('Maximum length', { exact: true })).toHaveValue('60');
    await expect(rail.getByLabel('Help text', { exact: true })).toHaveValue('Your legal name.');

    await pageTab(page, 'Source').click();
    const saved = JSON.parse(await page.locator('#source-text').inputValue()) as {
      fields: {
        fieldId: string;
        required?: boolean;
        minLength?: number;
        descriptionKey?: string;
      }[];
      messages: Record<string, Record<string, string>>;
    };
    const copy = saved.fields.find((field) => field.fieldId === copyId);
    expect(copy?.required).toBe(true);
    expect(copy?.minLength).toBe(2);
    expect(copy?.descriptionKey).toBe(`${copyId}.description`);
    expect(saved.messages[`${copyId}.description`]?.en).toBe('Your legal name.');
  });

  test('adding a question with a question selected inserts after it, inside the same page', async ({
    page,
  }) => {
    await page.goto('/');
    await page.locator('[data-template="intake_request"]').click();
    await page.locator('[data-question-row="f_requester_email"] .studio-row__label').click();
    await page.getByRole('button', { name: 'Date', exact: true }).click();

    await expect(page.locator('[data-question-row="f_date"]')).toBeVisible();
    await expect(page.locator('[data-studio-preview="strict"]')).toBeAttached();
    await expect(page.getByText(/INVALID_LAYOUT/u)).toHaveCount(0);

    await pageTab(page, 'Source').click();
    const document_ = JSON.parse(await page.locator('#source-text').inputValue()) as {
      layout: unknown;
    };
    type Node = { kind?: string; fieldId?: string; children?: Node[] };
    const siblings = (nodes: readonly Node[]): readonly string[] | undefined => {
      if (nodes.some((node) => node.fieldId === 'f_date')) {
        return nodes.flatMap((node) => (node.fieldId === undefined ? [] : [node.fieldId]));
      }
      for (const node of nodes) {
        const found = siblings(node.children ?? []);
        if (found !== undefined) return found;
      }
      return undefined;
    };
    const placed = siblings(document_.layout as Node[]);
    expect(placed).toBeDefined();
    expect(placed?.indexOf('f_date')).toBe((placed?.indexOf('f_requester_email') ?? -2) + 1);
  });

  test('renaming a choice reaches the document and the list reorders by keyboard', async ({
    page,
  }) => {
    await page.goto('/');
    await page.locator('[data-template="intake_request"]').click();
    await page.locator('[data-question-row="f_request_kind"] .studio-row__label').click();

    const choices = page.getByLabel('Choices, one per line');
    await choices.fill('Fix\nInstallation');
    await choices.press('Tab');
    await expect(page.getByRole('list', { name: 'Choice order' })).toContainText('Fix');

    await pageTab(page, 'Source').click();
    const first = JSON.parse(await page.locator('#source-text').inputValue()) as {
      fields: { fieldId: string; options?: { code: string }[] }[];
      messages: Record<string, Record<string, string>>;
    };
    expect(first.messages['option.request_kind.repair']?.en).toBe('Fix');
    expect(
      first.fields
        .find((field) => field.fieldId === 'f_request_kind')
        ?.options?.map((option) => option.code),
    ).toEqual(['repair', 'installation']);

    await pageTab(page, 'Questions').click();
    // A tab change closes the rail; the row is selected again before its order controls are used.
    await page.locator('[data-question-row="f_request_kind"] .studio-row__label').click();
    await page.getByRole('button', { name: 'Move Fix down' }).click();
    await pageTab(page, 'Source').click();
    const moved = JSON.parse(await page.locator('#source-text').inputValue()) as {
      fields: { fieldId: string; options?: { code: string }[] }[];
    };
    expect(
      moved.fields
        .find((field) => field.fieldId === 'f_request_kind')
        ?.options?.map((option) => option.code),
    ).toEqual(['installation', 'repair']);
  });

  test('removing a question a condition reads is refused by name, and leaves no dangling id', async ({
    page,
  }) => {
    await page.goto('/');
    await page.locator('[data-template="intake_request"]').click();
    await page.locator('[data-question-row="f_request_kind"] .studio-row__label').click();
    await page.getByRole('button', { name: 'Actions for What do you need?' }).click();
    await page.getByRole('menuitem', { name: 'Remove', exact: true }).click();

    const refusal = page.locator('#studio-section-fields [data-refusal-code="INVALID_STRUCTURE"]');
    await expect(refusal).toBeVisible();
    await expect(refusal).toContainText('f_site_access');
    await expect(refusal).toContainText('visibleWhen');
    await expect(refusal).toContainText('reads');
    await expect(page.locator('[data-question-row="f_request_kind"]')).toBeVisible();
    await expect(page.getByText(/UNKNOWN_IDENTIFIER/u)).toHaveCount(0);

    await pageTab(page, 'Source').click();
    await expect(page.locator('#source-text')).toHaveValue(/"fieldId":\s*"f_request_kind"/u);
  });
});
