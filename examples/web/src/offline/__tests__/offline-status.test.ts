// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountStatusLine } from '../status';
import type { StatusView } from '../status';

/**
 * The line is where the queue is shown, so it is where the user can remove what it reports.
 *
 * The action deletes terminal refusals and quarantined rows, never a record still waiting to
 * send, and it is absent when there is nothing removable.
 */

const BASE: StatusView = {
  online: true,
  pending: 0,
  failed: 0,
  unreadable: 0,
  shell: 'ready',
  queue: 'ready',
};

afterEach(() => {
  document.querySelector('[data-offline-status]')?.remove();
  document.getElementById('axiom-offline-status-style')?.remove();
});

describe('the status line remove action', () => {
  it('appears for a failed or unreadable entry and calls the remover', () => {
    const onRemove = vi.fn();
    const line = mountStatusLine({ onRemoveFromDevice: onRemove });
    const button = document.querySelector<HTMLButtonElement>('[data-offline-remove]');
    if (button === null) throw new Error('the remove action did not mount');

    line.update({ ...BASE, pending: 1 });
    expect(button.hidden).toBe(true);

    line.update({ ...BASE, failed: 1 });
    expect(button.hidden).toBe(false);
    expect(button.getAttribute('aria-label')).toContain('failed submissions');
    button.click();
    expect(onRemove).toHaveBeenCalledTimes(1);

    line.update({ ...BASE, unreadable: 1 });
    expect(button.hidden).toBe(false);
    expect(button.getAttribute('aria-label')).toContain('unreadable');
    expect(document.querySelector('[data-offline-status]')?.textContent).toContain(
      'could not be read',
    );
  });
});
