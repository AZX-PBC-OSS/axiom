import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { evaluateGate, gateItemsOf } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The gate section a device reports for a gate the server owns, `spec/semantics/rules-v1.md`
 * and.
 *
 * A client artifact carries a server-tier rule as a stub, so the device cannot decide it. The
 * report still has to say which gate the record must pass and that this device did not decide
 * it; otherwise the stateless gate call could only report a missing gate, which reads as an
 * authoring defect rather than a verdict awaiting the server.
 */

const FIELDS: readonly Record<string, unknown>[] = [
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
];

const MESSAGES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'gate.blocked': { en: 'The close-out gate is not satisfied.' },
  'gate.flag': { en: 'The flag is not set.' },
  'gate.count': { en: 'Only {count, plural, one {# item} other {# items}} may pass.' },
};

function gateRule(items: readonly Record<string, unknown>[]): Record<string, unknown> {
  return {
    ruleId: 'r_gate',
    kind: 'gate',
    scope: 'record',
    evaluateOn: 'server',
    severity: 'block',
    messageKey: 'gate.blocked',
    expr: 'true',
    gate: { hard: false, items },
  };
}

function artifactOf(items: readonly Record<string, unknown>[], target?: 'client'): CompiledSchema {
  const result = compile(
    JSON.stringify({
      schemaId: 'deferred_gate',
      schemaVersion: 1,
      exprVersion: 1,
      fields: FIELDS,
      messages: MESSAGES,
      primaryGateId: 'r_gate',
      rules: [gateRule(items)],
    }),
    target === undefined ? {} : { target },
  );
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.schema;
}

function clientArtifact(items: readonly Record<string, unknown>[]): CompiledSchema {
  return artifactOf(items, 'client');
}

const FLAG_ITEM = { itemId: 'g_flag', expr: 'f_flag', messageKey: 'gate.flag' };

describe('a gate only the server evaluates', () => {
  it('is reported as deferred with the items the record must pass', () => {
    const result = evaluateGate(clientArtifact([FLAG_ITEM]), { values: { f_flag: false } }, {});
    expect(result.hasGate).toBe(true);
    if (!result.hasGate) return;
    expect(result.outcome).toBe('DEFERRED');
    expect(gateItemsOf(result.gate)).toEqual([
      { itemId: 'g_flag', status: 'DEFERRED', messageKey: 'gate.flag' },
    ]);
    expect(result.report.gates?.['r_gate']).toEqual({ items: gateItemsOf(result.gate) });
    expect(result.report.rules.find((rule) => rule.ruleId === 'r_gate')?.status).toBe('DEFERRED');
    expect(result.report.diagnostics.map((entry) => entry.code)).toContain('DEFERRED_SERVER_CHECK');
  });

  it('carries no message parameters the device could not have evaluated', () => {
    // a client artifact states the item's identity and nothing about what the
    // server checked, so the deferred section cannot carry a payload the device never computed.
    const result = evaluateGate(
      clientArtifact([
        {
          itemId: 'g_count',
          expr: 'f_count > 1',
          messageKey: 'gate.count',
          params: { count: 'f_count' },
        },
      ]),
      { values: { f_count: 2 } },
      {},
    );
    expect(result.hasGate && gateItemsOf(result.gate)[0]).toEqual({
      itemId: 'g_count',
      status: 'DEFERRED',
      messageKey: 'gate.count',
    });
  });

  it('is decided by an artifact that carries the item’s expression', () => {
    // A server artifact holds the expression, so the server decides it. The same artifact on a
    // device defers: states "not the server", never "is the client".
    const server = artifactOf([FLAG_ITEM]);
    const decided = evaluateGate(server, { values: { f_flag: false } }, { tier: 'server' });
    expect(decided.hasGate).toBe(true);
    if (!decided.hasGate) return;
    expect(decided.outcome).toBe('BLOCKED');
    expect(gateItemsOf(decided.gate)).toEqual([
      {
        itemId: 'g_flag',
        status: 'FAIL',
        messageKey: 'gate.flag',
        fields: [{ fieldId: 'f_flag' }],
      },
    ]);
    const deferred = evaluateGate(server, { values: { f_flag: false } }, {});
    expect(deferred.hasGate && deferred.outcome).toBe('DEFERRED');
  });
});
