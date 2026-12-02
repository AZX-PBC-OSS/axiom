// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import meta, { Barcode, BarcodeScan } from './Controls.stories.js';
import type { ControlStoryArgs } from './Controls.stories.js';

/**
 * The two barcode stories, mounted as the review surface mounts them.
 *
 * The axe sweep proves a story paints without a violation, not that its args still reach the
 * control. These cases read the trigger and the write: the plain story is the manual entry a page
 * with no scanner offers, and the scanning story is the same declaration with a host port, whose
 * action writes the code through the binding.
 */

afterEach(cleanup);

/** One control story rendered from the meta's component and one story's args. */
function renderStory(args: Partial<ControlStoryArgs> | undefined): void {
  const { component } = meta;
  if (component === undefined) throw new Error('the Controls meta names no component');
  const merged: ControlStoryArgs = {
    ...meta.args,
    ...Barcode.args,
    ...(args ?? {}),
  };
  render(component(merged));
}

describe('the barcode stories', () => {
  it('paints the manual entry alone when no scanner is supplied', () => {
    renderStory(Barcode.args);
    expect(screen.getByRole('textbox', { name: 'Value' })).toBeDefined();
    expect(screen.queryByRole('button', { name: /^Scan barcode for/u })).toBeNull();
  });

  it('treats a cleared code arg as no scanner, not as a scanner reading nothing', () => {
    renderStory({ ...BarcodeScan.args, scanCode: '' });
    expect(screen.getByRole('textbox', { name: 'Value' })).toBeDefined();
    expect(screen.queryByRole('button', { name: /^Scan barcode for/u })).toBeNull();
  });

  it('paints the scan trigger when the story supplies a scanner, and writes what it reads', async () => {
    renderStory(BarcodeScan.args);
    const trigger = screen.getByRole('button', { name: 'Scan barcode for Value' });
    fireEvent.click(trigger);

    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'Value' })).toHaveProperty(
        'value',
        'TRF-2026-0142',
      );
    });
  });
});
