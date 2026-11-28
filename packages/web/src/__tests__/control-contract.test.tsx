// @vitest-environment jsdom
import { cleanup, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CONTROLS } from '@azx-pbc/axiom-runtime';
import { fieldErrorId } from '@azx-pbc/axiom-react';
import { admittedControls, CONTROL_FIXTURES, mountControl } from './control-harness.js';

afterEach(cleanup);

/**
 * The DOM contract every control the reference host admits must satisfy.
 *
 * A table keyed by `Record<Control, …>` makes a control the runtime gains without a place here a
 * typecheck failure, so "every admitted control is labelled, focusable and names its error" is a
 * statement about the closed union rather than about the controls a fixture happened to name.
 * The two host-domain captures are stated as skipped rather than silently omitted; each is a
 * documented capability of this adapter, not a plan. A host-loaded picker (`timeslot`) is in the
 * table and waits for its first page, so its focusability is proved rather than assumed.
 */

/** The controls whose label is a `<legend>` on a `<fieldset>`, not a `<label for>`. */
const GROUPED = new Set(['radio', 'multiselect', 'rank', 'tags', 'rating', 'address', 'map']);

describe('the DOM contract of every admitted control', () => {
  it('states every control in the closed union, admitted or skipped', () => {
    expect(Object.keys(CONTROL_FIXTURES).sort()).toEqual([...CONTROLS].sort());
  });

  it.each([...admittedControls()])(
    '%s is labelled, focusable and names its error',
    async (control, fixture) => {
      const { container } = mountControl(control, fixture);
      const wrapper = container.querySelector<HTMLElement>('[data-binding="f_value"]');
      if (wrapper === null) throw new Error(`${control} painted no field wrapper`);
      // A loader-backed picker is disabled while its first page is in flight; wait for the
      // domain before asking a keyboard to focus the control it paints.
      if (fixture.needsLoader === true) {
        await waitFor(() => expect(wrapper.querySelector('[role="listbox"]')).not.toBeNull());
      }
      const element = wrapper.querySelector<HTMLElement>(
        'input, textarea, select, [role="listbox"], [role="spinbutton"]',
      );
      if (element === null) throw new Error(`${control} painted no focusable control`);
      expect(element.id).not.toBe('');
      // A label either points at the control, wraps it, or names the group through its legend.
      // The grouped controls are a fieldset: pointing a `<label for>` at one option would let a
      // click on the caption answer the question for the user.
      const label = wrapper.querySelector(`label[for="${element.id}"]`) ?? element.closest('label');
      const legend = wrapper.querySelector('fieldset > legend');
      if (GROUPED.has(control)) {
        expect(legend, `${control} paints no group legend`).not.toBeNull();
      } else {
        expect(label, `${control} paints no label`).not.toBeNull();
      }
      element.focus();
      expect(document.activeElement).toBe(element);
      const describedBy = `${element.getAttribute('aria-describedby') ?? ''} ${
        wrapper.querySelector('fieldset')?.getAttribute('aria-describedby') ?? ''
      }`.split(' ');
      expect(describedBy).toContain(fieldErrorId('contract', 'f_value'));
      // The id names a painted element, not a ghost: the failure a control is described by exists.
      expect(
        container.querySelector(`[id="${fieldErrorId('contract', 'f_value')}"]`),
      ).not.toBeNull();
    },
  );
});
