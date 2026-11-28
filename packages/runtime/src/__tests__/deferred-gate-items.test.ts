import { describe, expect, it } from 'vitest';
import {
  deriveFormState,
  evaluate,
  evaluateForm,
  evaluateGate,
  gateInputHash,
  submissionVerdict,
} from '../index.js';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  ExprNode,
  GateOverride,
} from '../index.js';

/**
 * A gate item that did not decide is a server handoff whatever the gate's severity.
 *
 * Readiness used to count a `DEFERRED` item only when the gate itself was `block`, and counted it
 * even when the gate had been approved. Both hid a server check: a `warn` gate still reports the
 * item the server must settle, and a settled gate (`INACTIVE`/`OVERRIDDEN`) contributes nothing.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const FALSE: ExprNode = { kind: 'literal', domain: 'boolean', value: false };
const path = (value: string): ExprNode => ({ kind: 'path', path: value });

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_secret', primitive: 'string', control: 'text' },
];

// A read of a server-redacted value is `DEFERRED`, which is the item status this case is about.
// A masked read is a decided refusal (`UNKNOWN` plus an access diagnostic), so it would exercise
// the gate's read-only policy instead.
const REDACTED: EvaluationInput = {
  values: { f_secret: 'x' },
  redacted: [{ fieldId: 'f_secret' }],
};

function schema(rule: CompiledRule, severity: 'block' | 'warn'): CompiledSchema {
  return {
    schemaId: 'deferred_gate_items',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    primaryGateId: 'r_gate',
    rules: [{ ...rule, severity }],
  };
}

/** A gate whose first item fails and whose second reads a masked value and defers. */
function gate(options: {
  readonly severity: 'block' | 'warn';
  readonly activeWhen?: ExprNode;
  readonly hard?: boolean;
}): CompiledSchema {
  const rule: CompiledRule = {
    ruleId: 'r_gate',
    kind: 'gate',
    scope: 'record',
    evaluateOn: 'client',
    severity: options.severity,
    expr: TRUE,
    messageKey: 'gate.blocked',
    gate: {
      hard: options.hard ?? false,
      items: [
        { itemId: 'g_fail', expr: FALSE, messageKey: 'gate.fail' },
        { itemId: 'g_defer', expr: path('f_secret'), messageKey: 'gate.defer' },
      ],
      ...(options.activeWhen === undefined ? {} : { activeWhen: options.activeWhen }),
    },
  };
  return schema(rule, options.severity);
}

function overrideOf(compiled: CompiledSchema): GateOverride {
  const report = evaluate(compiled, REDACTED, {});
  return {
    gateId: 'r_gate',
    actor: 'operator_17',
    reasonCode: 'REVIEW_APPROVAL',
    inputHash: gateInputHash(compiled, REDACTED, {}, report, 'r_gate'),
    ruleHash: report.rules[0]?.ruleHash ?? '',
    behaviorHash: report.behaviorHash,
  };
}

describe('deferred gate items', () => {
  it('counts a DEFERRED item on a warn gate as a handoff', () => {
    const compiled = gate({ severity: 'warn' });
    const form = deriveFormState(compiled, evaluateForm(compiled, REDACTED, {}));

    expect(form.gates[0]?.items.map((item) => item.status)).toEqual(['FAIL', 'DEFERRED']);
    expect(form.blockers).toEqual([]);
    expect(form.hasDeferredChecks).toBe(true);
    expect(form.verdict).toBe('SUBMIT');
  });

  it('reports the warn-gate handoff through the submission verdict', () => {
    const compiled = gate({ severity: 'warn' });
    const decision = submissionVerdict(
      compiled,
      REDACTED,
      {},
      {},
      { kind: 'trusted-host', reason: 'a record the test constructed' },
    );

    expect(decision.outcome).toBe('SUBMIT');
    if (decision.outcome !== 'SUBMIT') return;
    expect(decision.deferred).toBe(true);
  });

  it('counts nothing on an inactive gate', () => {
    const compiled = gate({ severity: 'block', activeWhen: FALSE });
    const form = deriveFormState(compiled, evaluateForm(compiled, REDACTED, {}));

    expect(form.gates[0]?.outcome).toBe('INACTIVE');
    expect(form.gates[0]?.items).toEqual([]);
    expect(form.hasDeferredChecks).toBe(false);
    expect(form.verdict).toBe('SUBMIT');
  });

  it('counts nothing on an approved gate', () => {
    const compiled = gate({ severity: 'block' });
    const approved = overrideOf(compiled);
    const decided = evaluateGate(compiled, REDACTED, {}, [approved]);
    if (!decided.hasGate) throw new Error(decided.reason);

    const form = deriveFormState(compiled, {
      ...evaluateForm(compiled, REDACTED, {}),
      report: decided.report,
    });

    expect(decided.outcome).toBe('OVERRIDDEN');
    expect(form.gates[0]?.outcome).toBe('OVERRIDDEN');
    // The items still state what the gate found, but the settled gate is not a handoff.
    expect(form.gates[0]?.items.some((item) => item.status === 'DEFERRED')).toBe(true);
    expect(form.hasDeferredChecks).toBe(false);
    expect(form.verdict).toBe('SUBMIT');
  });
});
