/**
 * Attack 5 — the access algebra and the session guards.
 *
 * The 5×5 meet and the four specificity levels are the whole of read/write policy, so this
 * suite compares them with the published table, walks the precedence order in both directions,
 * and then attacks the two things a client can supply: a malformed overlay and a replayed gate
 * approval.
 */
import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  accessFor,
  createAccessWindow,
  evaluate,
  evaluateGate,
  fieldKey,
  gateInputHash,
  meetAccess,
  permitsUserWrite,
  resolveOverlay,
  toAccessOverlay,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledField,
  EvaluationInput,
  FieldAccess,
  FieldRef,
} from '@azx-pbc/axiom-runtime';
import { compiled, exact, overlay } from './support.js';

const STATES: readonly FieldAccess[] = [
  'read_write',
  'read_only',
  'write_only',
  'masked',
  'hidden',
];

/** The 5×5 table from `spec/semantics/access-v1.md` `[ACCESS-2.1.5]`, restated independently. */
const MEET_TABLE: Readonly<Record<FieldAccess, readonly FieldAccess[]>> = {
  read_write: ['read_write', 'read_only', 'write_only', 'masked', 'hidden'],
  read_only: ['read_only', 'read_only', 'hidden', 'masked', 'hidden'],
  write_only: ['write_only', 'hidden', 'write_only', 'hidden', 'hidden'],
  masked: ['masked', 'masked', 'hidden', 'masked', 'hidden'],
  hidden: ['hidden', 'hidden', 'hidden', 'hidden', 'hidden'],
};

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_top', primitive: 'string', control: 'text' },
  {
    fieldId: 'f_record',
    primitive: 'record',
    fields: [
      {
        fieldId: 'f_child',
        primitive: 'string',
        control: 'text',
        annotations: { sectionId: 'sec_alpha' },
      },
      {
        fieldId: 'f_array',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_cell', primitive: 'string', control: 'text' },
        ],
      },
    ],
  },
];

/** The access one reference resolves to under one overlay. */
function resolved(
  rules: AccessOverlay['rules'],
  ref: FieldRef,
  defaultAccess: FieldAccess = 'read_write',
): FieldAccess {
  return accessFor(
    resolveOverlay(FIELDS, { accessVersion: 1, defaultAccess, rules }),
    ref,
    new Set(),
  );
}

describe('the meet is the published table', () => {
  it.each(STATES)('row %s matches every cell', (left) => {
    const expected = MEET_TABLE[left];
    STATES.forEach((right, index) => {
      expect([left, right, meetAccess(left, right)]).toEqual([left, right, expected[index]]);
    });
  });

  it('is commutative and idempotent and never widens a read', () => {
    for (const left of STATES) {
      expect(meetAccess(left, left)).toBe(left);
      for (const right of STATES) {
        expect(meetAccess(left, right)).toBe(meetAccess(right, left));
      }
    }
    // A read is only granted by a pair that granted it before.
    for (const left of STATES) {
      for (const right of STATES) {
        const met = meetAccess(left, right);
        if (met === 'read_write' || met === 'read_only') {
          expect(
            [left, right].every((state) => state === 'read_write' || state === 'read_only'),
          ).toBe(true);
        }
        expect(permitsUserWrite(met) && !permitsUserWrite(left)).toBe(false);
        expect(permitsUserWrite(met) && !permitsUserWrite(right)).toBe(false);
      }
    }
  });
});

describe('specificity runs exact > template > container > section > default', () => {
  it('lets an exact rule beat a container grant', () => {
    expect(
      resolved(
        [
          exact('f_child', 'hidden'),
          { kind: 'container', match: 'f_record', access: 'read_write' },
        ],
        { fieldId: 'f_child' },
      ),
    ).toBe('hidden');
  });

  it('lets a container rule beat a section grant', () => {
    expect(
      resolved(
        [
          { kind: 'container', match: 'f_record', access: 'hidden' },
          { kind: 'section', match: 'sec_alpha', access: 'read_write' },
        ],
        { fieldId: 'f_child' },
      ),
    ).toBe('hidden');
  });

  it('lets a section grant beat the fail-closed default', () => {
    expect(
      resolved(
        [{ kind: 'section', match: 'sec_alpha', access: 'read_write' }],
        { fieldId: 'f_child' },
        'hidden',
      ),
    ).toBe('read_write');
  });

  it('lets a template rule beat a container rule for one row', () => {
    expect(
      resolved(
        [
          { kind: 'template', match: 'f_array@*', access: 'masked' },
          { kind: 'container', match: 'f_record', access: 'read_write' },
        ],
        { fieldId: 'f_array', rowKey: 'k1' },
      ),
    ).toBe('masked');
  });

  it('lets a row rule narrow the field-wide exact rule, never widen it', () => {
    expect(
      resolved([exact('f_array', 'masked'), exact('f_array@string:k1', 'read_write')], {
        fieldId: 'f_array',
        rowKey: 'k1',
      }),
    ).toBe('masked');
  });

  it('lets an exact field rule beat a template rule for every row', () => {
    expect(
      resolved(
        [
          exact('f_array', 'read_write'),
          { kind: 'template', match: 'f_array@*', access: 'masked' },
        ],
        { fieldId: 'f_array', rowKey: 'k1' },
      ),
    ).toBe('read_write');
  });

  it('withholds a container whose rows a template rule masks, and refuses a template on a scalar', () => {
    const rules: AccessOverlay['rules'] = [
      { kind: 'template', match: 'f_array@*', access: 'masked' },
    ];
    // A container read carries every row it holds, so masked rows withhold the container.
    expect(resolved(rules, { fieldId: 'f_array' })).toBe('hidden');
    // A template names every row of one array; a declaration with no rows is refused, so an
    // author cannot believe a scalar was masked.
    const scalarTemplate = toAccessOverlay({
      accessVersion: 1,
      rules: [{ kind: 'template', match: 'f_top@*', access: 'masked' }],
    });
    expect(() => resolveOverlay(FIELDS, scalarTemplate)).toThrow(/which is not an array/);
  });

  it('fails closed to read_only when the overlay states no default', () => {
    const parsed = toAccessOverlay({ accessVersion: 1, rules: [] });
    expect(parsed.defaultAccess).toBe('read_only');
    const resolvedAccess = resolveOverlay(FIELDS, parsed);
    expect(accessFor(resolvedAccess, { fieldId: 'f_top' }, new Set())).toBe('read_only');
  });

  it('keys a session unlock by wire type, so integer 1 and text "1" stay two rows', () => {
    const input: EvaluationInput = {
      values: { f_record: { f_array: [{ f_key: '1' }, { f_key: '2' }] } },
      overlay: overlay([{ kind: 'template', match: 'f_array@*', access: 'write_only' }]),
    };
    const window = createAccessWindow(FIELDS, input, {});
    expect(window.field({ fieldId: 'f_array', rowKey: 1 }).readable).toBe(false);
    expect(window.field({ fieldId: 'f_array', rowKey: '1' }).readable).toBe(false);
    const written = createAccessWindow(
      FIELDS,
      { ...input, sessionWrites: [{ fieldId: 'f_array', rowKey: 1 }] },
      {},
    );
    expect(fieldKey({ fieldId: 'f_array', rowKey: 1 })).not.toBe(
      fieldKey({ fieldId: 'f_array', rowKey: '1' }),
    );
    expect(written.field({ fieldId: 'f_array', rowKey: 1 }).readable).toBe(true);
    expect(written.field({ fieldId: 'f_array', rowKey: '1' }).readable).toBe(false);
  });
});

describe('a malformed overlay is refused before it decides a read', () => {
  it('refuses a template match that is not `fieldId@*`', () => {
    expect(() =>
      toAccessOverlay({
        accessVersion: 1,
        rules: [{ kind: 'template', match: 'f_top', access: 'masked' }],
      }),
    ).toThrow(AxiomError);
  });

  it('refuses `@*` on a level other than template', () => {
    expect(() =>
      toAccessOverlay({
        accessVersion: 1,
        rules: [{ kind: 'exact', match: 'f_top@*', access: 'masked' }],
      }),
    ).toThrow(AxiomError);
  });

  it('refuses a row match without a wire-typed token', () => {
    const parsed = toAccessOverlay({
      accessVersion: 1,
      rules: [{ kind: 'exact', match: 'f_array@7', access: 'masked' }],
    });
    expect(() => resolveOverlay(FIELDS, parsed)).toThrow(/fieldId@<rowKeyToken>/);
  });

  it('refuses a row rule on a declaration that has no rows', () => {
    const parsed = toAccessOverlay({
      accessVersion: 1,
      rules: [{ kind: 'exact', match: 'f_top@string:x', access: 'masked' }],
    });
    expect(() => resolveOverlay(FIELDS, parsed)).toThrow(/which is not an array/);
  });

  it.each([-1, -0, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    'refuses accessVersion %s',
    (accessVersion) => {
      expect(() => toAccessOverlay({ accessVersion, rules: [] })).toThrow(AxiomError);
    },
  );

  it('refuses a call that supplies both an overlay and a flattened projection', () => {
    // @ts-expect-error an evaluation states one access source, never a pair
    const input: EvaluationInput = {
      values: { f_top: 'x' },
      overlay: overlay([]),
      access: [{ fieldId: 'f_top', access: 'read_write' }],
    };
    expect(() =>
      evaluate({ schemaId: 's', schemaVersion: 1, exprVersion: 1, fields: FIELDS }, input, {}),
    ).toThrow(/either an access overlay or a flattened access projection/);
  });

  it('refuses an environment version that disagrees with the overlay', () => {
    const input: EvaluationInput = {
      values: { f_top: 'x' },
      overlay: overlay([], { accessVersion: 7 }),
    };
    expect(() =>
      evaluate({ schemaId: 's', schemaVersion: 1, exprVersion: 1, fields: FIELDS }, input, {
        accessVersion: 8,
      }),
    ).toThrow(/disagrees with the overlay/);
  });
});

describe('a gate approval belongs to the record it judged', () => {
  const document = (hard: boolean): Record<string, unknown> => ({
    schemaId: 'override_contract',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_a', primitive: 'integer', control: 'integer' }],
    messages: { g: { en: 'blocked' }, gi: { en: 'item' } },
    primaryGateId: 'r_gate',
    rules: [
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'g',
        expr: 'true',
        gate: {
          hard,
          items: [{ itemId: 'i1', expr: 'f_a > 10', messageKey: 'gi' }],
        },
      },
    ],
  });

  /** A well-formed override for one record and artifact. */
  function overrideFor(
    artifact: ReturnType<typeof compiled>,
    input: EvaluationInput,
  ): Record<string, unknown> {
    const report = evaluate(artifact, input, {});
    const gate = report.rules.find((rule) => rule.ruleId === 'r_gate');
    if (gate === undefined) throw new Error('the gate rule did not evaluate');
    return {
      gateId: 'r_gate',
      actor: 'reviewer:one',
      reasonCode: 'APPROVED',
      inputHash: gateInputHash(artifact, input, {}, report, 'r_gate'),
      ruleHash: gate.ruleHash,
      behaviorHash: report.behaviorHash,
    };
  }

  it('accepts the approval on the record it was made for', () => {
    const artifact = compiled(document(false));
    const input: EvaluationInput = { values: { f_a: 5 } };
    const decision = evaluateGate(artifact, input, {}, [overrideFor(artifact, input)]);
    expect(decision.hasGate && decision.outcome).toBe('OVERRIDDEN');
    expect(decision.overrides.accepted).toHaveLength(1);
    expect(decision.overrides.refused).toEqual([]);
  });

  it('refuses the same approval replayed against a changed record', () => {
    const artifact = compiled(document(false));
    const approved = overrideFor(artifact, { values: { f_a: 5 } });
    const replayed = evaluateGate(artifact, { values: { f_a: 50 } }, {}, [approved]);
    expect(replayed.overrides.accepted).toEqual([]);
    expect(replayed.overrides.refused.map((refusal) => refusal.reason)).toEqual(['stale']);
  });

  it('refuses an approval whose gate status was forged as already approved', () => {
    const artifact = compiled(document(false));
    const input: EvaluationInput = { values: { f_a: 5 } };
    const forged = { ...overrideFor(artifact, input), status: 'APPROVED' };
    const decision = evaluateGate(artifact, input, {}, [forged]);
    expect(decision.overrides.accepted).toEqual([]);
    expect(decision.overrides.refused.map((refusal) => refusal.reason)).toEqual(['malformed']);
  });

  it('refuses an approval for a hard gate regardless of its hashes', () => {
    const artifact = compiled(document(true));
    const input: EvaluationInput = { values: { f_a: 5 } };
    const decision = evaluateGate(artifact, input, {}, [overrideFor(artifact, input)]);
    expect(decision.overrides.accepted).toEqual([]);
    expect(decision.overrides.refused.map((refusal) => refusal.reason)).toEqual(['hard_gate']);
  });

  it('refuses an approval that names no declared gate', () => {
    const artifact = compiled(document(false));
    const input: EvaluationInput = { values: { f_a: 5 } };
    const unknown = { ...overrideFor(artifact, input), gateId: 'r_absent' };
    const decision = evaluateGate(artifact, input, {}, [unknown]);
    expect(decision.overrides.refused.map((refusal) => refusal.reason)).toEqual(['unknown_gate']);
  });
});
