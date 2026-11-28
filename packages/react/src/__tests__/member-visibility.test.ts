import { describe, expect, it } from 'vitest';
import type { AccessEntry } from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';
import { ACCESS, INITIAL_VALUES, SCHEMA } from './form-fixture.js';

/**
 * a `hidden` field is not delivered at all. `f_member` is declared inside
 * the `f_record` record, so it is delivered only through that container's value — and the
 * binding exposes a member as a bindable field (`useField('f_member')` reads and writes
 * through the container). A host that binds a member control and hides the record therefore
 * learns from `visible` whether the control is on the screen at all.
 */
const RECORD_HIDDEN: readonly AccessEntry[] = [
  ...ACCESS.filter((entry) => entry.fieldId !== 'f_member' && entry.fieldId !== 'f_record'),
  { fieldId: 'f_record', access: 'hidden' },
];

function open(access: readonly AccessEntry[]): FormStore {
  return new FormStore({ compiled: SCHEMA, initialValues: INITIAL_VALUES, access }, 'test');
}

describe('a member of a hidden record', () => {
  it('is not on the screen, because nothing about it is delivered', () => {
    const store = open(RECORD_HIDDEN);

    // The container is not delivered, so reading the member through it is refused.
    expect(store.getFieldProps('f_record').visible).toBe(false);
    expect(store.getFieldProps('f_record').value).toBeUndefined();

    const member = store.getFieldProps('f_member');
    expect(member.value).toBeUndefined();
    // A control bound to the member must not be rendered: the record that holds it is
    // hidden, so the member is not on the screen.
    expect(member.visible).toBe(false);
  });

  it('keeps a member of a visible record on the screen', () => {
    const store = open(ACCESS);

    // The guard the repair must not overshoot: only a hidden ancestor hides, and a readable
    // record's member stays visible and delivered.
    expect(store.getFieldProps('f_member').visible).toBe(true);
    expect(store.getFieldProps('f_member').value).toBe('member-one');
  });
});
