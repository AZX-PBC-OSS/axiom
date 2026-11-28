import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { createEngine, evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * An `item`-scoped rule over an array whose identity the host owns (`IDENT-4.1.3`).
 *
 * The artifact names no natural key: the session's manifest is the authority for row order and
 * row ids. A stateless evaluation has no manifest, so it must fail the rule closed rather than
 * invent a positional key.
 */

const OPEN = { accessVersion: 1, defaultAccess: 'read_write' as const, rules: [] };

function document(): Record<string, unknown> {
  return {
    schemaId: 'assigned_item_rule',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [{ fieldId: 'f_qty', primitive: 'integer', control: 'integer' }],
      },
    ],
    messages: { 'msg.row': { en: 'The quantity is too low.' } },
    rules: [
      {
        ruleId: 'r_qty',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_rows',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'msg.row',
        expr: '$it.f_qty > 0',
      },
    ],
  };
}

function compiled(): CompiledSchema {
  const result = compile(JSON.stringify(document()));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.schema;
}

/** A deterministic factory, so the ids the session mints are the ones this test can model. */
function factory(): () => string {
  let next = 0;
  return () => {
    next += 1;
    return `id${String(next)}`;
  };
}

describe('an item rule over a host-assigned array', () => {
  it('compiles with the assigned rowKey', () => {
    const schema = compiled();
    expect(schema.fields?.[0]?.rowKey).toEqual({ mode: 'assigned' });
    expect(schema.rules?.[0]?.scope).toBe('item');
  });

  it('evaluates per row from the session manifest', () => {
    const session = createEngine(compiled(), {
      input: { values: { f_rows: [{ f_qty: 2 }, { f_qty: -1 }] }, overlay: OPEN },
      ports: { idFactory: factory() },
    });
    expect(
      session.report().rules.map(({ ruleId, rowKey, status }) => ({ ruleId, rowKey, status })),
    ).toEqual([
      { ruleId: 'r_qty', rowKey: 'id1', status: 'PASS' },
      { ruleId: 'r_qty', rowKey: 'id2', status: 'FAIL' },
    ]);
  });

  it('answers once for the array, undecided, and names why without inventing a row', () => {
    const report = evaluate(compiled(), { values: { f_rows: [{ f_qty: 2 }] } }, {});
    // A host-assigned array with no manifest cannot be addressed by position, so the rule is
    // undecided against the array. It is a stated refusal naming the array and the reason — not a
    // bare engine error, which gave a host nothing to repair.
    expect(report.rules.map(({ ruleId, rowKey, status }) => ({ ruleId, rowKey, status }))).toEqual([
      { ruleId: 'r_qty', rowKey: undefined, status: 'UNKNOWN' },
    ]);
    expect(
      report.diagnostics.filter((diagnostic) => diagnostic.code === 'ROW_IDENTITY').length,
    ).toBe(1);
    expect(
      report.diagnostics.filter((diagnostic) => diagnostic.code === 'ENGINE_ERROR').length,
    ).toBe(0);
  });
});
