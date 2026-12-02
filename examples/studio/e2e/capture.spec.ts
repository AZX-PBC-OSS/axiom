import { expect, test } from '@playwright/test';
import { addBlock, binding, openFixture, pageTab } from './journeys.js';

/**
 * The capture questions an author drops from the Media tray, driven to the preview.
 *
 * The studio has no scanner and no microphone, so the reference preview brings its own
 * demonstration ports: the barcode scan writes one equipment-shaped code, and the capture commits
 * a reference of a media type the declaration admits. Both cases read the value the preview binds,
 * not a sentence about it, so a tile that added a field the preview could not write would fail
 * here rather than look finished.
 */

test('a barcode can be scanned, and an audio recording captured, in the preview', async ({
  page,
}) => {
  await openFixture(page, 'Offline assessment');
  await addBlock(page, /^Barcode/u, 'Add barcode', { Label: 'Asset barcode' });
  await addBlock(page, /^Audio recording/u, 'Add audio recording', { Label: 'Site recording' });

  await pageTab(page, 'Preview').click();

  const barcode = binding(page, 'f_barcode');
  await barcode.getByRole('button', { name: 'Scan barcode for Asset barcode' }).click();
  await expect(barcode.locator('input')).toHaveValue('TRF-2026-0142');

  // The recording tile narrowed the capture to `audio/*`, so the stand-in the preview commits is
  // audio; a capture accepting every kind would show the photo stand-in instead.
  const recording = binding(page, 'f_audio_recording');
  await recording.getByRole('button', { name: 'Attach file' }).click();
  await expect(recording.locator('output')).toContainText('M4A');
});
