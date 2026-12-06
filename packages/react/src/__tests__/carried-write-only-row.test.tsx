// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AccessEntry, AccessOverlay, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField } from '@azx-pbc/axiom-react';
import type { FieldProps } from '@azx-pbc/axiom-react';
import { FormStore } from '../form-store.js';

afterEach(cleanup);

/**
 * An addressable list carrying a `write_only` column: a repeater of dependants whose account
 * number a user types but a later read may not repeat (`[ACCESS-1.3.1]`).
 */
const SCHEMA: CompiledSchema = {
  schemaId: 'react_carried_row_write_only',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_row_secret', primitive: 'string', control: 'text' },
      ],
    },
  ],
  rules: [],
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_key', access: 'read_only' },
  { fieldId: 'f_row_secret', access: 'write_only' },
];

/** Two rows, so one row's write can be asked whether it carries the other row's stored value. */
const SIBLING_STORED = 'STORED-SIBLING-SECRET';
const OWN_STORED = 'STORED-OWN-SECRET';
const VALUES: Readonly<Record<string, WireValue>> = {
  f_rows: [
    { f_row_key: 'r0', f_row_secret: OWN_STORED },
    { f_row_key: 'r1', f_row_secret: SIBLING_STORED },
  ],
};

/** The value a control writes, which carries the row's own secret. */
const TYPED = 'TYPED-ROW-SECRET';

interface Log {
  readonly fields: Map<string, FieldProps>;
}

function ListReader({ log }: { readonly log: Log }): ReactElement {
  log.fields.set('container', useField('f_rows'));
  log.fields.set('rowElement', useField('f_rows', 'r0'));
  log.fields.set('own', useField('f_row_secret', 'r0'));
  log.fields.set('sibling', useField('f_row_secret', 'r1'));
  return <span data-testid="list" />;
}

function Harness({ log }: { readonly log: Log }): ReactElement {
  return (
    <FormProvider compiled={SCHEMA} initialValues={VALUES} access={ACCESS}>
      <ListReader log={log} />
    </FormProvider>
  );
}

function fieldOf(log: Log, key: string): FieldProps {
  const field = log.fields.get(key);
  if (field === undefined) throw new Error(`${key} never rendered`);
  return field;
}

/** Whether a delivered value spells a secret anywhere in its bytes. */
function carries(field: FieldProps, secret: string): boolean {
  return JSON.stringify(field.value ?? null).includes(secret);
}

describe('a write whose value carries a write_only member', () => {
  it('delivers no stored sibling value through the container', () => {
    const log: Log = { fields: new Map() };
    render(<Harness log={log} />);

    // Both stored row secrets are withheld from their own bindings, and the container that
    // holds them is withheld whole.
    expect(fieldOf(log, 'own').value).toBeUndefined();
    expect(fieldOf(log, 'sibling').value).toBeUndefined();
    expect(fieldOf(log, 'container').value).toBeUndefined();

    act(() => {
      // One row control writes its row, carrying the row's own secret. Nothing names r1.
      fieldOf(log, 'rowElement').setValue({ f_row_key: 'r0', f_row_secret: TYPED });
    });

    // `[ACCESS-1.3.1]`: a stored `write_only` value is never shown, and this session never
    // wrote r1's. The container is one read of the whole list, so delivering it would hand
    // the device the sibling's stored secret it may not read.
    expect(carries(fieldOf(log, 'container'), SIBLING_STORED)).toBe(false);
    expect(fieldOf(log, 'sibling').value).toBeUndefined();
    // The row this write named is the one that may now read its value.
    expect(fieldOf(log, 'own').value).toBe(TYPED);
  });

  it('never delivers a row member the row binding withholds', () => {
    const log: Log = { fields: new Map() };
    render(<Harness log={log} />);

    act(() => {
      // A list control writes its whole value, which is the only write a member of a
      // `write_only` column receives from a control that renders the list.
      fieldOf(log, 'container').setValue([
        { f_row_key: 'r0', f_row_secret: TYPED },
        { f_row_key: 'r1' },
      ]);
    });

    // `[ENGINE-4.1.2]`: a delivered value must not carry a `write_only` value its binding may
    // not receive. A container write names no row, so whichever answer the engine gives, both
    // surfaces state it: a container that carries the member's bytes requires the row binding
    // to deliver them, and a row binding that withholds them requires the container to
    // withhold them too.
    expect(carries(fieldOf(log, 'container'), TYPED)).toBe(fieldOf(log, 'own').value === TYPED);
  });

  it('keeps a session write through an access operation in an atomic batch', () => {
    const open = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_row_secret', access: 'write_only' }],
    } as const satisfies AccessOverlay;
    const store = new FormStore({ compiled: SCHEMA, initialValues: VALUES, overlay: open }, 'test');
    store.setValueFor('f_row_secret', 'r0')(TYPED);

    const outcome = store.handle().batch([
      {
        kind: 'access',
        overlay: {
          accessVersion: 2,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_row_secret', access: 'hidden' }],
        },
      },
    ]);
    expect(outcome.outcome).toBe('committed');
    store.configure({ overlay: { ...open, accessVersion: 3 } });

    expect(store.getFieldProps('f_row_secret', 'r0').value).toBe(TYPED);
  });

  it('replays a session write at its re-keyed row, never at a row reusing the old key', () => {
    const access = ACCESS.map(
      (entry): AccessEntry =>
        entry.fieldId === 'f_row_key' ? { ...entry, access: 'read_write' } : entry,
    );
    const store = new FormStore({ compiled: SCHEMA, initialValues: VALUES, access }, 'test');
    store.setValueFor('f_row_secret', 'r0')(TYPED);

    // The engine moves the unlock with row identity. The old key is then deliberately reused
    // for the sibling whose stored secret this session never wrote.
    store.setValueFor('f_row_key', 'r0')('r2');
    store.setValueFor('f_row_key', 'r1')('r0');
    store.configure({ access: [...access] });

    expect(store.getFieldProps('f_row_secret', 'r2').value).toBe(TYPED);
    expect(store.getFieldProps('f_row_secret', 'r0').value).toBeUndefined();
    expect(JSON.stringify(store.getFieldProps('f_rows').value ?? null)).not.toContain(
      SIBLING_STORED,
    );
  });
});
