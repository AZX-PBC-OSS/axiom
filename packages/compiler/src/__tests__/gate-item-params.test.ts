import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { evaluate, gateItemsOf } from '@azx-pbc/axiom-runtime';

/**
 * A gate item's message arguments: the item binds them, the compiler validates
 * them against the message it raises, and the evaluation reports them on the item's result.
 *
 * An item's payload is its own rather than inherited from its rule, because a gate reports one
 * result per item and an item's message is rendered from the item's values.
 */

const document = (items: readonly Record<string, unknown>[]): Record<string, unknown> => ({
  schemaId: 'demo_gate_params',
  schemaVersion: 2,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_limit', primitive: 'integer', control: 'integer' },
  ],
  messages: {
    'gate.closeout': { en: 'Close-out needs {count} more checks.' },
    'gate.limit': { en: 'At most {limit} remain.' },
    'gate.plain': { en: 'The close-out check did not pass.' },
    'gate.withheld': { en: 'The close-out check needs a count this record does not show.' },
  },
  primaryGateId: 'r_gate',
  rules: [
    {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'gate.plain',
      expr: 'no_blocking("validate")',
      gate: { hard: true, items },
    },
  ],
});

const item = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  itemId: 'i_count',
  messageKey: 'gate.closeout',
  expr: 'f_count > 2',
  ...extra,
});

/** One item named directly, for the cases where two of them must share an id. */
const namedItem = (
  itemId: string,
  messageKey: string,
  expr: string,
  params?: Readonly<Record<string, string>>,
): Record<string, unknown> => ({
  itemId,
  messageKey,
  expr,
  ...(params === undefined ? {} : { params }),
});

describe('gate item params', () => {
  it('compiles the item params, validates them against the item message and reports them', () => {
    const result = compile(JSON.stringify(document([item({ params: { count: 'f_count' } })])));
    expect(result.ok, result.ok ? '' : JSON.stringify(result.diagnostics)).toBe(true);
    if (!result.ok) return;
    const report = evaluate(result.schema, { values: { f_count: 3, f_limit: 9 } }, {});
    expect(gateItemsOf(report.gates?.['r_gate'])).toEqual([
      {
        itemId: 'i_count',
        status: 'PASS',
        messageKey: 'gate.closeout',
        params: { count: 3 },
        fields: [{ fieldId: 'f_count' }],
      },
    ]);
  });

  it('selects the parameter-free alternate when the item’s arguments are withheld', () => {
    const result = compile(
      JSON.stringify(
        document([item({ params: { count: 'f_count' }, withheldMessageKey: 'gate.withheld' })]),
      ),
    );
    expect(result.ok, result.ok ? '' : JSON.stringify(result.diagnostics)).toBe(true);
    if (!result.ok) return;
    const report = evaluate(
      result.schema,
      {
        values: { f_count: 3, f_limit: 9 },
        access: [{ fieldId: 'f_count', access: 'write_only' }],
        sessionWrites: [{ fieldId: 'f_count' }],
      },
      {},
    );
    // The item names the sentence it can render, while `paramsWithheld` still marks why the
    // argument list is absent.
    expect(gateItemsOf(report.gates?.['r_gate'])).toEqual([
      {
        itemId: 'i_count',
        status: 'PASS',
        messageKey: 'gate.withheld',
        paramsWithheld: true,
        fields: [{ fieldId: 'f_count' }],
      },
    ]);
  });

  it('refuses a withheld alternate beside an empty argument block', () => {
    const result = compile(
      JSON.stringify(document([item({ params: {}, withheldMessageKey: 'gate.withheld' })])),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'SCHEMA_INVALID',
        keyword: 'minProperties',
        path: '$.rules[0].gate.items[0].params',
      }),
    ]);
  });

  it('refuses an item whose message binds a name the item does not supply', () => {
    const result = compile(JSON.stringify(document([item()])));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    // One refusal, naming the gate item: the rule and the item are not two owners of the fact
    // that this message's argument is unbound.
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'MESSAGE_BINDING',
        path: '$.rules[0].gate.items[0].messageKey',
      }),
    ]);
  });

  it('does not let the rule bind the item message for it', () => {
    // The rule's own `params` render the rule's message; an item's message is rendered from
    // the item's values, so a name only the rule binds is still a missing binding here.
    const withRuleParams = {
      ...document([item()]),
      rules: [
        {
          ...(document([item()])['rules'] as readonly Record<string, unknown>[])[0],
          params: { count: 'f_count' },
        },
      ],
    };
    const result = compile(JSON.stringify(withRuleParams));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    // The item's message is refused once, by the item's own binding: the rule's `params` do not
    // satisfy it and must not be reported as a second cause.
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'MESSAGE_BINDING',
        path: '$.rules[0].gate.items[0].messageKey',
      }),
    ]);
  });

  it("reports the fields an item's own params read, not only its expression's", () => {
    // An item's message payload is rendered from the fields its `params` read, so a report
    // that listed only the expression's fields would omit a field the item depends on the
    // moment `params` names one the expression does not.
    const result = compile(
      JSON.stringify(
        document([namedItem('i_count', 'gate.limit', 'f_count > 2', { limit: 'f_limit' })]),
      ),
    );
    expect(result.ok, result.ok ? '' : JSON.stringify(result.diagnostics)).toBe(true);
    if (!result.ok) return;
    const report = evaluate(result.schema, { values: { f_count: 3, f_limit: 9 } }, {});
    expect(gateItemsOf(report.gates?.['r_gate'])[0]?.fields).toEqual([
      { fieldId: 'f_count' },
      { fieldId: 'f_limit' },
    ]);
    expect(report.rules[0]?.fields).toContainEqual({ fieldId: 'f_limit' });
  });

  it('refuses two items of one gate sharing an id', () => {
    // An item id is the item's identity in the report and in a gate override, so a gate that
    // states one twice leaves an approval unable to say which item it was approved against.
    // Every other repeated identity in a document is refused at the second declaration, and an
    // item id is refused the same way.
    const result = compile(
      JSON.stringify(
        document([
          namedItem('i_same', 'gate.closeout', 'f_count > 1'),
          namedItem('i_same', 'gate.plain', 'f_count > 2', { count: 'f_count' }),
        ]),
      ),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'DUPLICATE_IDENTIFIER',
        path: '$.rules[0].gate.items[1].itemId',
      }),
    ]);
  });

  it('drops the item params from a server-tier rule a client artifact stubs', () => {
    // a client artifact carries the item's identity and nothing that states
    // what the server checked, so its message payload has no producer on the device.
    const server = { ...document([item({ params: { count: 'f_count' } })]) };
    const rules = server['rules'] as Record<string, unknown>[];
    const [first] = rules;
    if (first === undefined) throw new Error('the fixture rule is gone');
    rules[0] = { ...first, evaluateOn: 'server' };
    const result = compile(JSON.stringify(server), { target: 'client' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.schema.rules?.[0]?.gate?.items[0]).not.toHaveProperty('params');
  });
});
