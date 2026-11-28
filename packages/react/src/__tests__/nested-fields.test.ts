import { describe, expect, it } from 'vitest';
import type { AccessEntry, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';

/**
 * a `write_only` value is delivered to the UI and read by the rules once
 * it was written in the current session. A record control writes its members inside the
 * container's value, so a `write_only` member the user just supplied was written in this
 * session in exactly the sense the clause names.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'red_team_container_write_only',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_profile',
      primitive: 'record',
      fields: [
        { fieldId: 'f_name', primitive: 'string', control: 'text' },
        { fieldId: 'f_iban', primitive: 'string', control: 'text' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_iban_format',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_iban',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.iban_format',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'f_profile.f_iban' },
          { kind: 'literal', domain: 'string', value: 'DE00' },
        ],
      },
    },
  ],
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_profile', access: 'read_write' },
  { fieldId: 'f_name', access: 'read_write' },
  { fieldId: 'f_iban', access: 'write_only' },
];

function open(): FormStore {
  return new FormStore(
    {
      compiled: SCHEMA,
      initialValues: { f_profile: { f_name: 'name', f_iban: 'STORED-IBAN' } },
      access: ACCESS,
    },
    'test',
  );
}

describe('a write_only member written inside its container', () => {
  it('delivers the record the user just wrote, and lets a rule read the typed member', () => {
    const store = open();
    // A stored value is never shown and never read, so the container that
    // carries it is withheld whole.
    expect(store.getFieldProps('f_profile').value).toBeUndefined();
    expect(store.getFieldProps('f_iban').messages).toEqual([
      {
        ruleId: 'r_iban_format',
        severity: 'block',
        status: 'UNKNOWN',
        messageKey: 'validate.iban_format',
      },
    ]);

    store.setValueFor('f_profile')({ f_name: 'name', f_iban: 'DE00' });

    // The record control cannot render a value it may not read, and the stored IBAN is gone:
    // every member of this record was written by the control in this session.
    expect(store.getFieldProps('f_profile').value).toEqual({ f_name: 'name', f_iban: 'DE00' });
    // a format check on a newly typed value still runs.
    expect(store.getFieldProps('f_iban').messages).toEqual([]);
  });

  it('keeps a write_only member the written record does not carry withheld', () => {
    const store = open();

    // A partial record write is legal (`checkRecord` accepts absent members), and it says
    // nothing about the member it omits: the stored IBAN must stay withheld.
    store.setValueFor('f_profile')({ f_name: 'other' });

    expect(store.getFieldProps('f_profile').value).toBeUndefined();
    expect(store.getFieldProps('f_iban').value).toBeUndefined();
  });
});
