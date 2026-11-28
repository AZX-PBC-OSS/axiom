import { expect, test } from '@playwright/test';
import {
  control,
  enterFixture,
  goToStep,
  input,
  openFixture,
  readiness,
  rowKeys,
  saveDraft,
} from './journeys.js';

/**
 * **A draft survives a reload, and a retained version can be adopted over it.**
 *
 * The two facts an adopter relies on most are not the happy-path submit: a saved draft must
 * reopen with the same values, the same row identities, the same blockers and the same verdict,
 * and a newer published artifact must not silently re-judge that draft (`[EVOL-5.1.2]`). The
 * recorded version is always reported first; the newest appears beside it only when the host
 * says it adopts the in-flight draft (`[EVOL-5.1.4]`).
 *
 * The fixture is `home-inspection`, which retains version 2 of its artifact. Version 2 moves
 * `f_reading` into the record `f_readings`, so the journey can prove the record itself moved and
 * that no stale top-level copy survived.
 */
test.describe('a saved draft, reopened and upgraded', () => {
  test('reopens with the same values, rows, blockers and verdict, then adopts version 2', async ({
    page,
  }) => {
    await openFixture(page, 'home-inspection');

    // Distinguish the draft from the fixture's own record: a changed reference, a changed
    // baseline, a renamed natural row key, and a note on the last step.
    await input(page, 'f_property_ref').fill('PROP-99');
    await goToStep(page, 'Safety checks');
    await goToStep(page, 'Measures');
    await input(page, 'f_baseline').fill('11');
    const measures = page.locator('[data-records="f_measures"] [data-row]');
    await expect(measures.first()).toHaveAttribute('data-row', 'kitchen');
    await measures.first().locator('[data-binding="f_measure_label"] input').fill('kitchen island');
    await expect(measures.first()).toHaveAttribute('data-row', 'kitchen island');
    const rowsBefore = await rowKeys(page, 'f_measures');
    const baselineBefore = await input(page, 'f_baseline').inputValue();

    await goToStep(page, 'Evidence and readings');
    await control(page, 'f_closeout_note').locator('textarea').fill('Reopen this draft.');
    const noteBefore = await control(page, 'f_closeout_note').locator('textarea').inputValue();

    // Clear a required value so the reopened page has a blocker to preserve, not only values.
    await goToStep(page, 'Intake');
    await input(page, 'f_property_ref').fill('');
    await expect(readiness(page)).toHaveAttribute('data-readiness', 'BLOCKED');
    await expect(page.locator('[data-error-summary]')).toContainText(
      'Property reference is required',
    );

    await saveDraft(page);

    const before = {
      verdict: await readiness(page).getAttribute('data-readiness'),
      blockers: await readiness(page).getAttribute('data-blocker-count'),
      missing: await readiness(page).getAttribute('data-missing-required'),
    };
    expect(rowsBefore).toEqual(['kitchen island', 'garage']);
    expect(noteBefore).toBe('Reopen this draft.');
    expect(baselineBefore).toBe('11');

    // A real reload: the session is gone, and only the stored draft remains.
    await page.reload();
    await enterFixture(page, 'home-inspection');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    await expect(page.locator('[data-draft="restored"]')).toContainText('version 1');

    const after = {
      verdict: await readiness(page).getAttribute('data-readiness'),
      blockers: await readiness(page).getAttribute('data-blocker-count'),
      missing: await readiness(page).getAttribute('data-missing-required'),
    };
    expect(after).toEqual(before);
    expect(after.verdict).toBe('BLOCKED');
    // A reload does not preserve which controls the reader had visited, so the summary states
    // the missing required field as unanswered rather than as a touched-control rule failure.
    await expect(page.locator('[data-error-summary]')).toContainText(
      'Property reference still needs an answer.',
    );

    // The page states per-page readiness: while the Intake page has a blocking reason, the steps
    // ahead are disabled. Restoring the required value is what makes the rest of the draft
    // reachable, and the blocker was already observed above.
    await input(page, 'f_property_ref').fill('PROP-99');

    // The rows, their natural keys and the last step's note are the saved record's, not the
    // fixture's: each is read where the wizard paints it, in the same order as before.
    await goToStep(page, 'Safety checks');
    await goToStep(page, 'Measures');
    expect(await rowKeys(page, 'f_measures')).toEqual(rowsBefore);
    expect(await input(page, 'f_baseline').inputValue()).toBe(baselineBefore);
    await goToStep(page, 'Evidence and readings');
    expect(await control(page, 'f_closeout_note').locator('textarea').inputValue()).toBe(
      noteBefore,
    );

    // The retained version is offered beside the recorded one, and the adoption is a decision
    // the host states rather than one the page makes on the draft's behalf.
    await expect(page.locator('[data-recorded-version-note]')).toContainText('version 1');
    await page.getByRole('button', { name: 'Load version 2' }).click();
    const selection = page.locator('[data-version-selection]');
    await expect(selection).toHaveAttribute('data-adoption', 'pinned');
    await expect(selection).toHaveAttribute('data-recorded-version', '1');
    await expect(selection).not.toHaveAttribute('data-newest-version', /.*/);
    await expect(selection).toHaveAttribute('data-upcast', 'upcasted');
    await expect(selection).toContainText('Recorded version 1; no newer version is applied.');

    await page.locator('[data-adopt-in-flight]').check();
    await expect(selection).toHaveAttribute('data-adoption', 'adopted');
    await expect(selection).toHaveAttribute('data-recorded-version', '1');
    await expect(selection).toHaveAttribute('data-newest-version', '2');
    await expect(selection).toContainText(
      'Recorded version 1; version 2 is adopted for this in-flight draft.',
    );

    // The upcast moved the reading into the version-2 record and left no stale top-level copy.
    const carried = JSON.parse(
      (await page.locator('[data-upcast-values]').innerText()) as string,
    ) as Record<string, unknown>;
    expect(carried).not.toHaveProperty('f_reading');
    expect(carried['f_readings']).toMatchObject({ f_reading: '0.4' });

    // And the version-2 artifact renders that record, with the saved draft's values loaded.
    await expect(page.locator('[data-version-preview]')).toHaveText('Version 2 record');
    const readings = page.locator('[data-version-selection] [data-record="f_readings"]');
    await expect(readings).toBeVisible();
    await expect(readings.locator('[data-binding="f_reading"] input')).toHaveValue('0.4');
    await expect(page.locator('[data-version-selection] [data-binding="f_readings"]')).toHaveCount(
      0,
    );
  });
});
