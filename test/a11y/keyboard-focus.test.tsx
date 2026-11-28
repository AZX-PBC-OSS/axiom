// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { FormProvider, useBufferedInput } from '@azx-pbc/axiom-react';
import {
  ACCESS,
  SCHEMA,
  VALUES,
  WIZARD_SCHEMA,
  act,
  cleanup,
  e,
  fireEvent,
  render,
  screen,
} from './support.js';
import { FieldRows, WizardHost } from './host.js';

afterEach(cleanup);

/**
 * Focus and the tab order while a list and a wizard change under the user.
 *
 * The library owns the identities a React key is built from; the host owns the DOM. These cases
 * assert the identities survive an add or a remove (so React keeps the node the user was in),
 * that a buffered control never replaces its own input mid-entry, that a hidden wizard step is
 * skipped, and that the tab order the library's bindings lead a host to paint is the native one.
 */

function Buffered(): ReactElement {
  const buffered = useBufferedInput('f_qty', { kind: 'integer' });
  return e(
    'div',
    null,
    e('label', { htmlFor: 'amount' }, 'Amount'),
    e('input', {
      id: 'amount',
      value: buffered.text,
      onChange: (event: { readonly target: { readonly value: string } }) => {
        buffered.setText(event.target.value);
      },
      onBlur: buffered.onBlur,
    }),
  );
}

function IntegerRows(): ReactElement {
  return e(FieldRows, {
    fieldId: 'f_rows',
    idMember: 'f_row_id',
    valueMember: 'f_row_qty',
    newRow: () => ({ f_row_id: 'new-row' }),
  });
}

describe('a row list changed under the user', () => {
  it('keeps the focused control’s node and focus when a sibling row is removed', () => {
    const { container } = render(
      e(
        FormProvider,
        { compiled: SCHEMA, initialValues: VALUES, access: ACCESS, idPrefix: 'p' },
        e(IntegerRows, null),
      ),
    );
    const inputs = [...container.querySelectorAll('input')];
    expect(inputs).toHaveLength(2);
    const kept = inputs[1];
    expect(kept).toBeDefined();
    kept?.focus();
    expect(document.activeElement).toBe(kept);

    act(() => {
      const remove = container.querySelector('[data-remove="r1"]');
      expect(remove).not.toBeNull();
      (remove as HTMLButtonElement).click();
    });

    expect([...container.querySelectorAll('input')]).toContain(kept);
    expect(document.activeElement).toBe(kept);
    expect(container.querySelectorAll('input')).toHaveLength(1);
  });

  it('does not move focus to the new row when one is appended', () => {
    const { container } = render(
      e(
        FormProvider,
        { compiled: SCHEMA, initialValues: VALUES, access: ACCESS, idPrefix: 'p' },
        e(IntegerRows, null),
      ),
    );
    const add = container.querySelector('[data-append]') as HTMLButtonElement;
    add.focus();
    expect(document.activeElement).toBe(add);

    act(() => {
      add.click();
    });

    expect(container.querySelectorAll('input')).toHaveLength(3);
    expect(document.activeElement).toBe(add);
  });
});

describe('a buffered control', () => {
  it('never replaces its input or steals focus while an entry is being typed', () => {
    const { container } = render(
      e(
        FormProvider,
        { compiled: SCHEMA, initialValues: VALUES, access: ACCESS, idPrefix: 'p' },
        e(Buffered, null),
      ),
    );
    const input = container.querySelector('#amount') as HTMLInputElement;
    input.focus();
    for (const entry of ['1', '12', '12.', '12.5']) {
      act(() => {
        fireEvent.change(input, { target: { value: entry } });
      });
      expect(container.querySelector('#amount')).toBe(input);
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe(entry);
    }
  });

  it('keeps focus on the same node when the last entry writes the value', () => {
    const { container } = render(
      e(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: { ...VALUES, f_qty: 7 },
          access: ACCESS,
          idPrefix: 'p',
        },
        e(Buffered, null),
      ),
    );
    const input = container.querySelector('#amount') as HTMLInputElement;
    input.focus();
    act(() => {
      fireEvent.change(input, { target: { value: '8' } });
    });
    // The write commits a new value and the binding publishes new props; the element the user
    // is typing in must survive both.
    expect(container.querySelector('#amount')).toBe(input);
    expect(document.activeElement).toBe(input);
  });
});

describe('a wizard whose middle step is hidden', () => {
  it('skips the hidden step in both directions', () => {
    const { container } = render(
      e(
        FormProvider,
        {
          compiled: WIZARD_SCHEMA,
          initialValues: { f_name: 'started' },
          access: [{ fieldId: 'f_name', access: 'read_write' }],
          idPrefix: 'p',
        },
        e(WizardHost, null),
      ),
    );
    const cursor = (): string | null | undefined =>
      container.querySelector('[data-cursor]')?.textContent;
    expect(cursor()).toBe('s_one');

    act(() => {
      (container.querySelector('[data-next]') as HTMLButtonElement).click();
    });
    expect(cursor()).toBe('s_three');

    act(() => {
      (container.querySelector('[data-previous]') as HTMLButtonElement).click();
    });
    expect(cursor()).toBe('s_one');
  });

  it('announces one step change with one mutation of the live region', async () => {
    const { container } = render(
      e(
        FormProvider,
        {
          compiled: WIZARD_SCHEMA,
          initialValues: { f_name: 'started' },
          access: [{ fieldId: 'f_name', access: 'read_write' }],
          idPrefix: 'p',
        },
        e(WizardHost, null),
      ),
    );
    const status = container.querySelector('[data-step]') as HTMLElement;
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent).toBe('Start');

    let changes = 0;
    const observer = new MutationObserver((records) => {
      changes += records.length;
    });
    observer.observe(status, { subtree: true, childList: true, characterData: true });

    act(() => {
      (container.querySelector('[data-next]') as HTMLButtonElement).click();
    });
    await Promise.resolve();
    expect(status.textContent).toBe('Finish');

    act(() => {
      (container.querySelector('[data-previous]') as HTMLButtonElement).click();
    });
    await Promise.resolve();
    expect(status.textContent).toBe('Start');

    // One text change per step move; a keystroke in the step's own control does not re-announce.
    expect(changes).toBe(2);
    observer.disconnect();
  });
});

describe('the tab order a binding leads a host to paint', () => {
  it('contains no positive tab index and no focusable element hidden from assistive technology', () => {
    const { container } = render(
      e(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: VALUES,
          access: ACCESS,
          idPrefix: 'p',
        },
        e('div', null, e(IntegerRows, null), e(Buffered, null)),
      ),
    );
    const focusable = [
      ...container.querySelectorAll('a, button, input, select, textarea, [tabindex]'),
    ];
    expect(focusable.length).toBeGreaterThan(0);
    for (const element of focusable) {
      expect(element.getAttribute('tabindex') ?? '').not.toMatch(/^[1-9]/);
      expect(element.closest('[aria-hidden="true"]')).toBeNull();
      // No control may swallow Tab; a keydown handler that calls `preventDefault` is the shape
      // of a keyboard trap, and neither the library nor this host installs one.
      expect(fireEvent.keyDown(element, { key: 'Tab' })).toBe(true);
    }
    // Every control is reachable: focusing the last one does not require leaving the container.
    const last = container.querySelector('#amount') as HTMLInputElement;
    last.focus();
    expect(document.activeElement).toBe(last);
    expect(screen.getByLabelText('Amount')).toBe(last);
  });
});
