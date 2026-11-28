import { describe, expect, it } from 'vitest';
import {
  canonicalHash,
  describeFormState,
  evaluate,
  evaluateGate,
  evaluateSubmission,
  submissionVerdict,
} from '@azx-pbc/axiom-runtime';
import type { CompiledRule, CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * One submission verdict.
 *
 * A host used to combine three answers — the report's `status`, a gate's `OPEN` outcome and a
 * locally `ready` flag — and a bad wire value reached it as a throw from the export and a report
 * from `evaluate`. The verdict folds those once: `SUBMIT`, `BLOCKED` or `REFUSED`.
 */

function schema(): CompiledSchema {
  return {
    schemaId: 'submission_verdict_fixture',
    schemaVersion: 1,
    exprVersion: 1,
    primaryGateId: 'g_close',
    fields: [{ fieldId: 'f_qty', primitive: 'integer', control: 'integer' }],
    rules: [
      {
        ruleId: 'r_qty',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_qty',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'rule.qty',
        expr: {
          kind: 'compare',
          op: '>',
          args: [
            { kind: 'path', path: 'f_qty' },
            { kind: 'literal', domain: 'integer', value: 0 },
          ],
        },
      },
      {
        ruleId: 'g_close',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'gate.close',
        expr: { kind: 'literal', domain: 'boolean', value: true },
        gate: { items: [], hard: false },
      },
    ],
  };
}

describe('one submission verdict', () => {
  it('is BLOCKED when the report fails while the gate is OPEN', () => {
    const compiled = schema();
    const input = { values: { f_qty: -1 } };
    const report = evaluate(compiled, input, {});
    const gate = evaluateGate(compiled, input, {});
    expect(report.status).toBe('FAIL');
    expect(gate.hasGate && gate.outcome).toBe('OPEN');
    // The three old answers disagreed; the verdict states the one the host acts on.
    expect(describeFormState(compiled, input, {}).verdict).toBe('BLOCKED');
    const verdict = submissionVerdict(compiled, input, {});
    expect(verdict.outcome).toBe('BLOCKED');
    if (verdict.outcome !== 'BLOCKED') return;
    expect(verdict.form.blockers).toEqual([
      expect.objectContaining({ kind: 'rule', ruleId: 'r_qty', fieldId: 'f_qty' }),
    ]);
  });

  it('is BLOCKED when the gate blocks even though every rule passes', () => {
    const compiled = schema();
    const gated: CompiledSchema = {
      ...compiled,
      rules: (compiled.rules ?? []).map((rule) =>
        rule.kind === 'gate'
          ? {
              ...rule,
              gate: {
                items: [
                  {
                    itemId: 'i_manager',
                    messageKey: 'gate.manager',
                    expr: { kind: 'literal', domain: 'boolean', value: false },
                  },
                  {
                    itemId: 'i_compliance',
                    messageKey: 'gate.compliance',
                    expr: { kind: 'literal', domain: 'boolean', value: false },
                  },
                ],
                hard: false,
              },
            }
          : rule,
      ),
    };
    const verdict = submissionVerdict(gated, { values: { f_qty: 3 } }, {});
    // Both approvals a gate has are weighed: its own item verdict blocks here even though the
    // validate rule passed, and the report alone would have said PASS.
    expect(verdict.outcome).toBe('BLOCKED');
    if (verdict.outcome !== 'BLOCKED') return;
    expect(
      verdict.form.blockers.map((blocker) =>
        blocker.kind === 'gate'
          ? blocker.itemId
          : blocker.kind === 'required'
            ? blocker.fieldId
            : blocker.kind === 'cardinality'
              ? `${blocker.fieldId}:${blocker.bound}`
              : blocker.kind === 'media'
                ? `${blocker.fieldId}:${blocker.member}`
                : blocker.kind === 'rowCount'
                  ? `${blocker.fieldId}:rowCount`
                  : blocker.kind === 'invalidOption'
                    ? `${blocker.fieldId}:invalid`
                    : blocker.kind === 'unavailableOption'
                      ? `${blocker.fieldId}:unavailable`
                      : blocker.kind === 'screen'
                        ? blocker.screenId
                        : blocker.kind === 'scale'
                          ? `${blocker.fieldId}:scale`
                          : blocker.ruleId,
      ),
    ).toEqual(['i_manager', 'i_compliance']);
  });

  it('is SUBMIT with the projection when nothing local blocks', () => {
    const verdict = submissionVerdict(schema(), { values: { f_qty: 3 } }, {});
    expect(verdict.outcome).toBe('SUBMIT');
    if (verdict.outcome !== 'SUBMIT') return;
    expect(verdict.values).toEqual({ f_qty: 3 });
    expect(verdict.deferred).toBe(false);
  });

  it('REFUSES a bad wire value with the same code and path as the boundary door', () => {
    const bad = { values: { f_qty: { nested: true } } };
    const door = evaluateSubmission(schema(), bad as never);
    if (door.outcome === 'evaluated') throw new Error('expected the boundary to refuse');
    const verdict = submissionVerdict(schema(), bad as never, {});
    expect(verdict.outcome).toBe('REFUSED');
    if (verdict.outcome !== 'REFUSED') return;
    expect(verdict.refusal.code).toBe(door.refusal.code);
    expect(verdict.refusal.path).toBe(door.refusal.path);
  });

  it.each([
    ['a null container', { values: null }],
    ['a missing container', {}],
    ['an array container', { values: [] }],
  ])(
    'REFUSES %s at `$.values` instead of throwing, as the submission door does',
    (_label, body) => {
      const door = evaluateSubmission(schema(), body as never);
      if (door.outcome === 'evaluated') throw new Error('expected the boundary to refuse');
      // The one failure surface, not a raw TypeError from `Object.entries(values)`.
      const verdict = submissionVerdict(schema(), body as never, {});
      expect(verdict.outcome).toBe('REFUSED');
      if (verdict.outcome !== 'REFUSED') return;
      expect(verdict.refusal.path).toBe(door.refusal.path);
      expect(verdict.refusal.code).toBe(door.refusal.code);
    },
  );

  it.each([
    [
      'an access entry whose access is not a state',
      { access: [{ fieldId: 'f_qty', access: 'x' }] },
    ],
    ['an overlay version below the admitted range', { overlay: { accessVersion: -1 } }],
    ['a redaction that is not a reference', { redacted: [{ fieldId: 1 }] }],
  ])('REFUSES %s with a code rather than escaping a constructor', (_label, hostFacts) => {
    const body = { values: {}, ...hostFacts };
    // `evaluateSubmission` refuses the host-only member; this door reads it and refuses the
    // malformed value. Both answer with data, neither throws.
    expect(() => submissionVerdict(schema(), body as never, {})).not.toThrow();
    const verdict = submissionVerdict(schema(), body as never, {});
    expect(verdict.outcome).toBe('REFUSED');
    if (verdict.outcome !== 'REFUSED') return;
    expect(verdict.refusal.code.length).toBeGreaterThan(0);
    expect(verdict.refusal.path.startsWith('$.')).toBe(true);
    expect(evaluateSubmission(schema(), body as never).outcome).toBe('refused');
  });
});

describe('the report a verdict carries', () => {
  it('states the same body under both doors, so its digest is the one `evaluate` seals', () => {
    const input = { values: { f_qty: 3 } };
    const described = describeFormState(schema(), input, {});
    const sealed = evaluate(schema(), input, {});
    const verdict = submissionVerdict(schema(), input, {});
    expect(verdict.outcome).toBe('SUBMIT');
    if (verdict.outcome !== 'SUBMIT') return;
    // `FormState.report` is `ReportFacts` in both doors: neither carries the seal, and the
    // body the form holds is the body `evaluate` hashed.
    expect('reportHash' in described.report).toBe(false);
    expect('reportHash' in verdict.form.report).toBe(false);
    expect('reportHash' in verdict.report).toBe(false);
    expect(verdict.report).toEqual(described.report);
    expect(canonicalHash(verdict.form.report)).toBe(sealed.reportHash);
  });
});

/**
 * The same record through both admission doors, with the facts only the host holds.
 *
 * `evaluateGate` used to take no `FormStateOptions`, so a host-loaded `optionSource` domain or
 * an assigned array's `identity` was invisible to its declared-fact fold: it answered `OPEN`
 * where `submissionVerdict` answered `BLOCKED` for the same record and the same facts. The
 * no-options arms below state what the door still answers without those facts — the documented
 * limitation the options remove.
 */
describe('the gate door and the submission door', () => {
  function closeGate(): readonly CompiledRule[] {
    return [
      {
        ruleId: 'g_close',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'gate.close',
        expr: { kind: 'literal', domain: 'boolean', value: true },
        gate: { items: [], hard: false },
      },
    ];
  }

  it('both block a value the host option domain refuses', () => {
    const compiled: CompiledSchema = {
      schemaId: 'gate_door_host_domain',
      schemaVersion: 1,
      exprVersion: 1,
      primaryGateId: 'g_close',
      fields: [
        {
          fieldId: 'f_opt',
          primitive: 'string',
          control: 'select',
          optionSource: { kind: 'host', sourceId: 'sizes' },
        },
      ],
      rules: closeGate(),
    };
    const input = { values: { f_opt: 'stale' } };
    const options = {
      optionDomains: new Map([['f_opt', [{ value: 'a', labelKey: 'opt.a' }]]]),
    };

    const verdict = submissionVerdict(compiled, input, {}, {}, { kind: 'unstated' }, options);
    expect(verdict.outcome).toBe('BLOCKED');
    if (verdict.outcome !== 'BLOCKED') return;
    expect(verdict.form.blockers).toContainEqual({
      kind: 'invalidOption',
      fieldId: 'f_opt',
      value: 'stale',
    });

    const gate = evaluateGate(compiled, input, {}, [], options);
    expect(gate.hasGate && gate.outcome).toBe('BLOCKED');

    // Without the host's facts neither door can state the refusal; they still agree.
    expect(submissionVerdict(compiled, input, {}).outcome).toBe('SUBMIT');
    const withoutOptions = evaluateGate(compiled, input, {});
    expect(withoutOptions.hasGate && withoutOptions.outcome).toBe('OPEN');
  });

  it('both block an assigned row whose value its declared domain refuses', () => {
    const compiled: CompiledSchema = {
      schemaId: 'gate_door_assigned_rows',
      schemaVersion: 1,
      exprVersion: 1,
      primaryGateId: 'g_close',
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [
            {
              fieldId: 'f_code',
              primitive: 'string',
              control: 'select',
              options: [{ code: 'ok', labelKey: 'opt.ok' }],
            },
          ],
        },
      ],
      rules: closeGate(),
    };
    const input = { values: { f_rows: [{ f_code: 'stale' }] } };
    const options = { identity: new Map([['f_rows', ['r1']]]) };

    const verdict = submissionVerdict(compiled, input, {}, {}, { kind: 'unstated' }, options);
    expect(verdict.outcome).toBe('BLOCKED');
    if (verdict.outcome !== 'BLOCKED') return;
    expect(verdict.form.blockers).toContainEqual({
      kind: 'invalidOption',
      fieldId: 'f_code',
      value: 'stale',
      rowKey: 'r1',
    });

    const gate = evaluateGate(compiled, input, {}, [], options);
    expect(gate.hasGate && gate.outcome).toBe('BLOCKED');

    // With no manifest the array addresses no row, so neither door can name the refusal.
    expect(submissionVerdict(compiled, input, {}).outcome).toBe('SUBMIT');
    const withoutManifest = evaluateGate(compiled, input, {});
    expect(withoutManifest.hasGate && withoutManifest.outcome).toBe('OPEN');
  });
});
