import { describe, expect, it } from 'vitest';
import type { AccessEntry, WireValue } from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';
import { HOOKS_ACCESS, HOOKS_SCHEMA, HOOKS_VALUES } from './hooks-fixture.js';

/**
 * `dirty` is a statement about the record, not about what this device may read: it compares the
 * value the record holds now against the value it held when the session was opened, keyed by
 * binding. These cases pin that invariant from every direction, because the two obvious
 * shortcuts — comparing delivered values, or re-baselining whenever a value appears — each broke
 * one side of it.
 */

function open(
  overrides: { access?: readonly AccessEntry[]; values?: Readonly<Record<string, WireValue>> } = {},
): FormStore {
  return new FormStore(
    {
      compiled: HOOKS_SCHEMA,
      initialValues: overrides.values ?? HOOKS_VALUES,
      access: overrides.access ?? HOOKS_ACCESS,
    },
    'test',
  );
}

function widened(): readonly AccessEntry[] {
  return HOOKS_ACCESS.map((entry) =>
    entry.fieldId === 'f_masked' ? { fieldId: 'f_masked', access: 'read_write' } : entry,
  );
}

function dirtyFields(store: FormStore): readonly string[] {
  return store.getFormSummary().dirtyFields;
}

describe('a session that was just opened', () => {
  it('reports no binding dirty, whatever access withholds', () => {
    const store = open();

    expect(store.getFormSummary().isDirty).toBe(false);
    expect(dirtyFields(store)).toEqual([]);
    // The record holds values this device may not read, and none of them is an edit.
    expect(store.getFieldProps('f_secret').value).toBeUndefined();
    expect(store.getFieldProps('f_secret').dirty).toBe(false);
    expect(store.getFieldProps('f_masked').dirty).toBe(false);
    expect(store.getFieldProps('f_hidden').dirty).toBe(false);
  });

  it('never reports a writer-owned field dirty, because the record holds no edit there', () => {
    const store = open();

    store.setValueFor('f_amount')('9');

    expect(store.getFieldProps('f_total').computation).toEqual({ kind: 'value', value: '10' });
    expect(store.getFieldProps('f_total').dirty).toBe(false);
    expect(dirtyFields(store)).not.toContain('f_total');
    expect(store.getFieldProps('f_amount').dirty).toBe(true);
  });
});

describe('a value that becomes readable', () => {
  it('is not an edit: widening a mask over an untouched record stays clean', () => {
    const store = open();
    expect(store.getFieldProps('f_masked').value).toBeUndefined();
    // Until the mask lifts, nothing a hook hands over spells the stored value — the baseline
    // `dirty` compares is read from the record and never reported.
    expect(JSON.stringify(store.getFieldProps('f_masked'))).not.toContain('SENTINEL-MASKED');
    expect(store.getFieldProps('f_masked').initialValue).toBeUndefined();

    store.configure({ access: widened() });

    expect(store.getFieldProps('f_masked').value).toBe('SENTINEL-MASKED');
    expect(store.getFieldProps('f_masked').dirty).toBe(false);
    expect(store.getFormSummary().isDirty).toBe(false);
    // The reported baseline is the one the device could read, so it is still nothing.
    expect(store.getFieldProps('f_masked').initialValue).toBeUndefined();
  });

  it('is an edit once the user writes over it', () => {
    const store = open();
    store.configure({ access: widened() });

    store.setValueFor('f_masked')('typed');

    expect(store.getFieldProps('f_masked').dirty).toBe(true);
    expect(dirtyFields(store)).toContain('f_masked');
  });

  it('is not an edit when the user writes the value the record already held', () => {
    const store = open();
    // A `write_only` control: the stored value is withheld, and typing the same value unlocks
    // it. The record did not move, so the form is still the one it opened with.
    store.setValueFor('f_secret')('SENTINEL-WRITE-ONLY');

    expect(store.getFieldProps('f_secret').value).toBe('SENTINEL-WRITE-ONLY');
    expect(store.getFieldProps('f_secret').dirty).toBe(false);
    expect(store.getFormSummary().isDirty).toBe(false);
  });

  it('is an edit when the user writes a different value into a write_only field', () => {
    const store = open();
    store.setValueFor('f_secret')('TYPED-SECRET');

    expect(store.getFieldProps('f_secret').dirty).toBe(true);
    expect(dirtyFields(store)).toContain('f_secret');
  });
});

describe('a value the user clears', () => {
  it('is an edit when the record held one, and none when it held none', () => {
    const store = open();
    // `f_note` holds no value at all, so clearing it changes nothing.
    store.setValueFor('f_note')(null);
    expect(store.getFieldProps('f_note').dirty).toBe(false);

    store.setValueFor('f_name')(null);
    expect(store.getFieldProps('f_name').dirty).toBe(true);
  });

  it('treats the authored null and an absent value as one empty state', () => {
    // `empty()` semantics: a field that opened empty is not dirty because the value was removed
    // rather than set to null.
    const store = open({ values: { ...HOOKS_VALUES, f_note: null } });
    expect(store.getFieldProps('f_note').dirty).toBe(false);

    store.setValueFor('f_note')('');
    expect(store.getFieldProps('f_note').dirty).toBe(true);

    store.setValueFor('f_note')(null);
    expect(store.getFieldProps('f_note').dirty).toBe(false);
  });

  it('reports an edit whose value this device may no longer read as unmoved', () => {
    const store = open();
    expect(store.setValueFor('f_secret')('TYPED-SECRET')).toBeUndefined();
    expect(store.getFieldProps('f_secret').dirty).toBe(true);

    // The host revokes the field. The device cannot compare a value it may not read, and the
    // submission projection will not carry it either, so the form reports itself as unmoved
    // rather than guessing — the record's own diff at the server is the authority there.
    store.configure({
      access: HOOKS_ACCESS.map((entry) =>
        entry.fieldId === 'f_secret' ? { fieldId: 'f_secret', access: 'hidden' } : entry,
      ),
    });

    expect(store.getFieldProps('f_secret').value).toBeUndefined();
    expect(store.getFieldProps('f_secret').dirty).toBe(false);
  });
});

describe('a row', () => {
  it('is dirty only where the record moved', () => {
    const store = open();

    store.setValueFor('f_row_value', 'r3')('edited');

    expect(store.getFieldProps('f_row_value', 'r3').dirty).toBe(true);
    expect(store.getFieldProps('f_row_value', 'r4').dirty).toBe(false);
    expect(dirtyFields(store)).toContain('f_row_value@string:r3');
    expect(dirtyFields(store)).not.toContain('f_row_value@string:r4');
  });
});
