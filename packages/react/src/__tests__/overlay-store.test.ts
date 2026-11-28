import { describe, expect, it } from 'vitest';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';

/**
 * The store resolves the host's 4-level overlay through the runtime, so a control's access,
 * delivery and write guard are the answers `resolveOverlay` gave rather than a second
 * derivation inside the React layer.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'react_overlay_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_name', primitive: 'string', control: 'text' },
    { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    { fieldId: 'f_masked', primitive: 'string', control: 'text' },
  ],
  rules: [],
};

describe('a store over an access overlay', () => {
  it('delivers by the overlay and refuses a withheld write', () => {
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: { f_name: 'Ada', f_secret: 'stored-secret', f_masked: 'stored-masked' },
        overlay: {
          accessVersion: 7,
          defaultAccess: 'read_only',
          rules: [
            { kind: 'exact', match: 'f_name', access: 'read_write' },
            { kind: 'exact', match: 'f_secret', access: 'write_only' },
            { kind: 'exact', match: 'f_masked', access: 'masked' },
          ],
        },
      },
      'test',
    );

    expect(store.getFieldProps('f_name').access).toBe('read_write');
    expect(store.getFieldProps('f_name').enabled).toBe(true);
    // A stored `write_only` value is not delivered, but the field is still fillable.
    expect(store.getFieldProps('f_secret').value).toBeUndefined();
    expect(store.getFieldProps('f_secret').enabled).toBe(true);
    // A masked value is neither delivered nor writable.
    expect(store.getFieldProps('f_masked').value).toBeUndefined();
    expect(store.getFieldProps('f_masked').enabled).toBe(false);

    store.setValueFor('f_secret')('typed-secret');
    // The write this session made unlocks the field's own value.
    expect(store.getFieldProps('f_secret').value).toBe('typed-secret');
  });

  it('stops applying an overlay prop when a later configuration omits it', () => {
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: { f_name: 'Ada' },
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
      'test',
    );
    expect(store.getFieldProps('f_name').access).toBe('read_write');

    store.configure({});

    // The prop was never an imperative session input. With no prop and no setAccess call, the
    // runtime's fail-closed default answers instead of the removed prop sticking forever.
    expect(store.getFieldProps('f_name').access).toBe('read_only');
  });
});
