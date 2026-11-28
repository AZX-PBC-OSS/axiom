import { describe, expect, it } from 'vitest';
import {
  canonicalizeRestricted,
  createEngine,
  describeFormState,
  sealReport,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
} from '@azx-pbc/axiom-runtime';

/**
 * An atomic mid-session revocation, `[ACCESS-4.1.1]`–`[ACCESS-4.1.4]`.
 *
 * `setAccess` is one commit, and nothing derived before it may answer for the field it
 * downgraded afterwards: the value, the write guard, the message arguments a rule carried, the
 * option domain another field read, a gate item's verdict, the report's projection and the
 * submission are all re-derived from the new overlay in the same turn. The record itself keeps
 * the value — the session holds client state (`[ACCESS-7.1.1]`), and `values()` says so — but no
 * projection of it may.
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const str = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });
const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

const OPEN: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };

function schema(
  fields: readonly CompiledField[],
  rules: readonly CompiledRule[] = [],
): CompiledSchema {
  return { schemaId: 'access_revocation', schemaVersion: 1, exprVersion: 1, fields, rules };
}

/** The overlay that hides one field and leaves the rest writable. */
function hide(fieldId: string): AccessOverlay {
  return {
    accessVersion: 1,
    defaultAccess: 'read_write',
    rules: [{ kind: 'exact', match: fieldId, access: 'hidden' }],
  };
}

const SECRET = 'SENTINEL-REVOKED-1';

describe('a revocation re-derives every surface it downgraded', () => {
  const FIELDS: readonly CompiledField[] = [
    { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
  ];
  const RULES: readonly CompiledRule[] = [
    {
      ruleId: 'r_note',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_note',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.note',
      // A message argument that quotes the secret before the revocation.
      params: { secret: path('f_secret') },
      expr: TRUE,
    },
  ];

  function revoked() {
    const session = createEngine(schema(FIELDS, RULES), {
      input: { values: { f_secret: SECRET, f_note: 'n' }, overlay: OPEN },
      ports: {},
    });
    expect(session.report().rules[0]?.params).toEqual({ secret: SECRET });
    const outcome = session.setAccess(hide('f_secret'));
    if (outcome.outcome !== 'committed') throw new Error('the revocation was refused');
    return { session, patches: outcome.patches };
  }

  it('stops delivering the value and refuses a write from that moment', () => {
    const { session } = revoked();
    expect(session.getField('f_secret').value).toEqual({ kind: 'withheld', reason: 'hidden' });
    expect(
      session.getFormState().fields.find((field) => field.fieldId === 'f_secret')?.value,
    ).toEqual({ kind: 'withheld', reason: 'hidden' });
    expect(session.setValue({ fieldId: 'f_secret' }, 'later', 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
    });
    expect(session.values()['f_secret']).toBe(SECRET);
  });

  it('re-derives the report, its message arguments and the access version', () => {
    const { session } = revoked();
    const report = session.report();
    expect(report.accessVersion).toBe(2);
    expect(report.access).toContainEqual({ fieldId: 'f_secret', access: 'hidden' });
    expect(report.rules.find((rule) => rule.ruleId === 'r_note')?.params).toBeUndefined();
    expect(JSON.stringify(report)).not.toContain(SECRET);
    expect(JSON.stringify(session.getFormState())).not.toContain(SECRET);
    expect(JSON.stringify(session.exportSubmission())).not.toContain(SECRET);
  });

  it('emits no patch carrying the value it revoked', () => {
    // A transition into a withheld state is delivered by the binding's change notification,
    // never by a patch that spells or implies the value (`[ENGINE-4.1.2]`).
    const { patches } = revoked();
    expect(JSON.stringify(patches)).not.toContain(SECRET);
    expect(
      patches.filter((patch) => patch.kind === 'value' && patch.fieldId === 'f_secret'),
    ).toEqual([]);
  });

  it('re-derives a gate item the refusal made undecided', () => {
    const compiled: CompiledSchema = {
      ...schema(
        [{ fieldId: 'f_secret', primitive: 'string', control: 'text' }],
        [
          {
            ruleId: 'r_gate',
            kind: 'gate',
            scope: 'record',
            evaluateOn: 'client',
            severity: 'block',
            messageKey: 'gate.secret',
            expr: TRUE,
            gate: {
              hard: false,
              items: [
                {
                  itemId: 'i_secret',
                  messageKey: 'gate.secret',
                  expr: {
                    kind: 'compare',
                    op: '==',
                    args: [path('f_secret'), str('ok')],
                  },
                },
              ],
            },
          },
        ],
      ),
      primaryGateId: 'r_gate',
    };
    const session = createEngine(compiled, {
      input: { values: { f_secret: 'ok' }, overlay: OPEN },
      ports: {},
    });
    expect(session.getFormState().verdict).toBe('SUBMIT');

    expect(session.setAccess(hide('f_secret')).outcome).toBe('committed');
    // The read the item made is refused, so the item is undecided and the gate's default
    // policy blocks it. A cached `PASS` would leave the form submittable over a value the
    // device can no longer check.
    const gate = session.getFormState().gates.find((entry) => entry.gateId === 'r_gate');
    expect(gate?.items).toEqual([
      expect.objectContaining({ itemId: 'i_secret', status: 'UNKNOWN' }),
    ]);
    expect(session.getFormState().verdict).toBe('BLOCKED');
    expect(session.report().status).not.toBe('PASS');
  });

  it('drops an option refusal a field built from the revoked source', () => {
    const compiled = schema([
      {
        fieldId: 'f_options',
        primitive: 'array',
        items: { primitive: 'string' },
        control: 'multiselect',
      },
      {
        fieldId: 'f_pick',
        primitive: 'string',
        control: 'select',
        optionSource: { kind: 'field', fieldId: 'f_options' },
      },
    ]);
    const session = createEngine(compiled, {
      input: { values: { f_options: ['a', 'b'], f_pick: 'z' }, overlay: OPEN },
      ports: {},
    });
    // Before: the source is readable and its domain refuses the selection.
    expect(session.getField('f_pick').invalidValue).toBe('z');
    expect(session.setAccess(hide('f_options')).outcome).toBe('committed');
    // After: the device may not read the domain, so it cannot judge the selection either.
    expect(session.getField('f_pick').invalidValue).toBeUndefined();
    expect(session.getFormState().verdict).toBe('SUBMIT');
  });

  it('withholds a computed target the revocation now hides', () => {
    const compiled = schema(
      [
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
      ],
      [
        {
          ruleId: 'r_total',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_total',
          evaluateOn: 'client',
          expr: {
            kind: 'call',
            op: '*',
            args: [path('f_qty'), { kind: 'literal', domain: 'integer', value: 2 }],
          },
        },
      ],
    );
    const session = createEngine(compiled, {
      input: { values: { f_qty: 3 }, overlay: OPEN },
      ports: {},
    });
    expect(session.getField('f_total').value).toEqual({ kind: 'value', value: 6 });

    expect(session.setAccess(hide('f_total')).outcome).toBe('committed');
    const total = session.getField('f_total');
    expect(total.value).toEqual({ kind: 'withheld', reason: 'hidden' });
    expect(total.computation).toEqual({ kind: 'withheld' });
    expect(canonicalizeRestricted(session.getFormState())).not.toContain('"value":6');
  });
});

describe('the derivation agrees with the stateless door after a revocation', () => {
  it('states one answer for the record, the overlay and the environment', () => {
    const compiled = schema(
      [
        { fieldId: 'f_secret', primitive: 'string', control: 'text' },
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      ],
      [
        {
          ruleId: 'r_qty',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_qty',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.qty',
          expr: {
            kind: 'compare',
            op: '>=',
            args: [path('f_qty'), { kind: 'literal', domain: 'integer', value: 0 }],
          },
        },
      ],
    );
    const values = { f_secret: SECRET, f_qty: 1 };
    const session = createEngine(compiled, {
      input: { values, overlay: OPEN },
      ports: {},
    });
    expect(session.setAccess(hide('f_secret')).outcome).toBe('committed');

    // The session owns the version, so the second answer is version 2 whatever the caller
    // stamped on the overlay it supplied.
    const revokedOverlay: AccessOverlay = {
      accessVersion: 2,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_secret', access: 'hidden' }],
    };
    const stateless = describeFormState(compiled, { values, overlay: revokedOverlay }, {});
    expect(canonicalizeRestricted(session.getFormState())).toBe(canonicalizeRestricted(stateless));
    expect(session.report().reportHash).toBe(sealReport(stateless.report).reportHash);
  });
});
