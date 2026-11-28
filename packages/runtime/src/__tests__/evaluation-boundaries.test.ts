import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Validator } from '@cfworker/json-schema';
import type { Schema } from '@cfworker/json-schema';
import { describe, expect, it, vi } from 'vitest';
import { evaluate, gateItemsOf, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import type { CompiledRule, CompiledSchema, ExprNode } from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { LookupTableDocument } from '@azx-pbc/axiom-runtime/lookup';

/**
 * A hang guard for the Python oracle child, never a latency budget.
 *
 * The assertions here read what the child printed or the exit code it returned; none
 * compares elapsed time. The default 5 s per-test budget is a machine-speed claim this
 * file does not mean to make.
 */
vi.setConfig({ testTimeout: 60_000 });

const repoRoot = path.resolve(import.meta.dirname, '../../../../');
const oraclePath = path.join(repoRoot, 'spec/corpus/tools/compute_golden_hash.py');

function fixture(
  rules: readonly CompiledRule[],
  fields?: CompiledSchema['fields'],
): CompiledSchema {
  return {
    schemaId: 'test_schema',
    schemaVersion: 1,
    exprVersion: 1,
    fields: fields ?? [
      { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
      { fieldId: 'f_absent_flag', primitive: 'boolean', control: 'checkbox' },
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_shelf',
        primitive: 'array',
        fields: [{ fieldId: 'f_shelf_label', primitive: 'string', control: 'text' }],
      },
    ],
    rules,
  };
}

function validateRule(expr: ExprNode, fieldId = 'f_amount'): CompiledRule {
  return {
    ruleId: 'r_check',
    kind: 'validate',
    scope: 'field',
    fieldId,
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.check',
    expr,
  };
}

/** An address record with a member the host may not show this device. */
const ADDRESS_FIELDS: CompiledSchema['fields'] = [
  { fieldId: 'f_note', primitive: 'string', control: 'text' },
  {
    fieldId: 'f_address',
    primitive: 'record',
    fields: [
      { fieldId: 'f_street', primitive: 'string', control: 'text' },
      { fieldId: 'f_pin', primitive: 'string', control: 'text' },
    ],
  },
];

const readsPin: CompiledRule = {
  ruleId: 'r_pin',
  kind: 'compute',
  scope: 'field',
  fieldId: 'f_note',
  evaluateOn: 'client',
  expr: { kind: 'path', path: 'f_address.f_pin' },
};

describe('a member of a nested record is an access-controlled field', () => {
  it('denies a write_only member instead of reading it into the report', () => {
    const report = evaluate(
      fixture([readsPin], ADDRESS_FIELDS),
      {
        values: { f_address: { f_street: 'Main', f_pin: '1234' } },
        access: [{ fieldId: 'f_pin', access: 'write_only' }],
      },
      {},
    );
    // a stored write_only value never reaches a report.
    expect(report.rules[0]).toMatchObject({
      status: 'UNKNOWN',
      value: null,
    });
    expect(report.diagnostics).toEqual([
      {
        code: 'ACCESS_DENIED',
        severity: 'warn',
        messageKey: 'runtime.access_denied',
        fieldId: 'f_pin',
      },
    ]);
    expect(report.access).toContainEqual({ fieldId: 'f_pin', access: 'write_only' });
  });

  it('defers a redacted member instead of reading it', () => {
    const report = evaluate(
      fixture([readsPin], ADDRESS_FIELDS),
      {
        values: { f_address: { f_street: 'Main', f_pin: '1234' } },
        redacted: [{ fieldId: 'f_pin' }],
      },
      {},
    );
    // redaction of a member is resolved independently of its container.
    expect(report.rules[0]).toMatchObject({ status: 'DEFERRED', value: null });
  });

  it('records both the container and the member as considered fields', () => {
    const report = evaluate(
      fixture([readsPin], ADDRESS_FIELDS),
      { values: { f_address: { f_street: 'Main', f_pin: '1234' } } },
      {},
    );
    expect(report.rules[0]).toMatchObject({ status: 'PASS', value: '1234' });
    expect(report.access).toEqual([
      { fieldId: 'f_address', access: 'read_only' },
      { fieldId: 'f_note', access: 'read_only' },
      { fieldId: 'f_pin', access: 'read_only' },
    ]);
  });
});

describe('message parameters are payload, not the rule outcome', () => {
  it('marks a server-tier rule DEFERRED even when its parameters cannot be resolved', () => {
    const schema = fixture([
      {
        ruleId: 'r_server',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'server',
        messageKey: 'validate.server',
        expr: { kind: 'literal', domain: 'boolean', value: true },
        params: { note: { kind: 'path', path: 'f_note' } },
      },
    ]);
    const report = evaluate(schema, { values: {} }, { tier: 'client' });
    // the device marks the result DEFERRED and reads nothing of it.
    expect(report.rules[0]).toMatchObject({ status: 'DEFERRED', fields: [{ fieldId: 'f_note' }] });
    expect(report.rules[0]?.params).toBeUndefined();
    expect(report.status).toBe('DEFERRED');
    expect(report.diagnostics.map((entry) => entry.code)).toEqual(['DEFERRED_SERVER_CHECK']);
  });

  it('keeps the rule outcome when a parameter reads an absent field', () => {
    const schema = fixture([
      {
        ...validateRule({ kind: 'literal', domain: 'boolean', value: true }),
        params: { note: { kind: 'path', path: 'f_note' } },
      },
    ]);
    const report = evaluate(schema, { values: {} }, {});
    // the status is the outcome of the rule's own expression.
    expect(report.rules[0]?.status).toBe('PASS');
    expect(report.rules[0]?.params).toBeUndefined();
    expect(report.status).toBe('PASS');
    expect(report.diagnostics).toEqual([]);
  });

  it('emits a report the closed report contract accepts when a parameter is null', () => {
    const schema = fixture([
      {
        ...validateRule({ kind: 'literal', domain: 'boolean', value: false }),
        params: { note: { kind: 'path', path: 'f_note' } },
      },
    ]);
    const report = evaluate(schema, { values: { f_note: null } }, {});
    // null is an authored value, so a raw parameter may carry it.
    expect(report.rules[0]?.params).toEqual({ note: null });
    const validator = new Validator(
      parseRestrictedJson(
        readFileSync(path.join(repoRoot, 'spec/metaschema/report.v1.json'), 'utf8'),
      ) as Schema,
      '2020-12',
      false,
    );
    const result = validator.validate(report);
    expect(result.valid, JSON.stringify(result.errors)).toBe(true);
  });
});

describe('a gate reports every declared item', () => {
  it('keeps the other items when one item raises an engine error', () => {
    const schema = fixture([
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'gate.close',
        expr: { kind: 'literal', domain: 'boolean', value: true },
        gate: {
          hard: true,
          items: [
            { itemId: 'i_ok', expr: { kind: 'path', path: 'f_flag' }, messageKey: 'gate.flag' },
            {
              itemId: 'i_broken',
              expr: {
                kind: 'call',
                op: 'round',
                args: [{ kind: 'literal', domain: 'decimal', value: '1.5' }],
              },
              messageKey: 'gate.broken',
            },
          ],
        },
      },
    ]);
    const report = evaluate(schema, { values: { f_flag: true } }, {});
    // every declared item reports, and an item-level
    // expression error blocks with ENGINE_ERROR.
    expect(gateItemsOf(report.gates?.['r_gate'])).toEqual([
      { itemId: 'i_ok', status: 'PASS', messageKey: 'gate.flag', fields: [{ fieldId: 'f_flag' }] },
      { itemId: 'i_broken', status: 'UNKNOWN', messageKey: 'gate.broken' },
    ]);
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics.map((entry) => entry.code)).toEqual(['ENGINE_ERROR', 'UNDETERMINED']);
    expect(report.diagnostics[0]?.itemId).toBe('i_broken');
  });
});

describe('an aggregate over a value that is not a list', () => {
  it('reads a null list as UNKNOWN rather than as an engine error', () => {
    const schema = fixture([
      {
        ruleId: 'r_total',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_amount',
        evaluateOn: 'client',
        expr: { kind: 'call', op: 'sum', args: [{ kind: 'path', path: 'f_shelf' }] },
      },
    ]);
    const report = evaluate(schema, { values: { f_shelf: null } }, {});
    // absent or null is undetermined; only a present `[]` is empty.
    expect(report.rules[0]).toMatchObject({ status: 'UNKNOWN', value: null });
    expect(report.diagnostics).toEqual([]);
  });
});

describe('a computed value the engine could not produce', () => {
  it('is reported as undetermined, not as an unqualified UNKNOWN', () => {
    const schema = fixture([
      {
        ruleId: 'r_total',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_amount',
        evaluateOn: 'client',
        expr: {
          kind: 'call',
          op: '+',
          args: [
            { kind: 'literal', domain: 'money', value: { minor: '1', currency: 'AUD', scale: 2 } },
            { kind: 'literal', domain: 'money', value: { minor: '1', currency: 'USD', scale: 2 } },
          ],
        },
      },
    ]);
    const report = evaluate(schema, { values: {} }, {});
    // a compute rule in error writes null and says why.
    expect(report.rules[0]).toMatchObject({ status: 'UNKNOWN', value: null });
    expect(report.diagnostics.map((entry) => entry.code)).toEqual(['ENGINE_ERROR']);
  });
});

describe('set membership against a data-bound table', () => {
  it('does not answer from a table whose window it cannot resolve', () => {
    const dataSet: LookupTableDocument = {
      tableId: 't_rates',
      tableVersion: 1,
      binding: 'data',
      kind: 'set',
      values: ['discounted'],
      effectiveFrom: '2026-01-01',
      effectiveTo: '2026-07-01',
    };
    // a data table resolves against a supplied asOf date.
    expect(new MemoryLookupStore([dataSet]).contains('t_rates', 'discounted')).toEqual({
      outcome: 'STALE',
      reason: 'missing_as_of',
      tableId: 't_rates',
    });
  });
});

/** Rule statuses the Python oracle computes for `schema` against `values`. */
function oracleStatuses(schema: CompiledSchema, values: Record<string, unknown>): string[] {
  const script = [
    'import importlib.util, json, sys',
    'spec = importlib.util.spec_from_file_location("oracle", sys.argv[1])',
    'module = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(module)',
    'payload = json.load(sys.stdin)',
    'report = module.Report(payload["schema"], payload["vector"]).build()',
    'print(json.dumps([rule["status"] for rule in report["rules"]]))',
  ].join('\n');
  const run = spawnSync('python3', ['-c', script, oraclePath], {
    input: JSON.stringify({ schema, vector: { input: { values }, env: {} } }),
    encoding: 'utf8',
  });
  expect(run.error).toBeUndefined();
  expect(run.status, run.stderr).toBe(0);
  return JSON.parse(run.stdout) as string[];
}

describe('the golden oracle sees the four input states', () => {
  const schema = fixture([
    validateRule({
      kind: 'compare',
      op: '==',
      args: [
        { kind: 'path', path: 'f_note' },
        { kind: 'literal', domain: 'null', value: null },
      ],
    }),
  ]);

  it('agrees that an explicit null is a value and absence is not', () => {
    // the oracle has to tell null from absent, or the
    // independently computed golden report cannot adjudicate a null-carrying vector.
    expect(evaluate(schema, { values: { f_note: null } }, {}).rules[0]?.status).toBe('PASS');
    expect(evaluate(schema, { values: {} }, {}).rules[0]?.status).toBe('UNKNOWN');
    expect(oracleStatuses(schema, { f_note: null })).toEqual(['PASS']);
    expect(oracleStatuses(schema, {})).toEqual(['UNKNOWN']);
  });
});

describe('the compiled schema document', () => {
  it('carries its message catalogue per locale, as the closed contract declares', () => {
    // `schema.v1.json` `messageEntry` keys messages by message key and then by locale,
    // each entry either the authored source text or a compiled AST.
    // A consumer that read the catalogue as a compiled AST would find no `nodes`.
    const corpus = parseRestrictedJson(
      readFileSync(path.join(repoRoot, 'spec/corpus/walking-skeleton/basic.schema.json'), 'utf8'),
    ) as CompiledSchema;
    const entry = corpus.messages?.['validate.fee_total'];
    expect(entry).toEqual({ en: 'The fee total is not the expected amount.' });
  });
});

describe('a gate or screen whose own expression fails', () => {
  const brokenCall: ExprNode = {
    kind: 'call',
    op: 'round',
    args: [{ kind: 'literal', domain: 'decimal', value: '1.5' }],
  };

  it('still reports the gate section and every declared item', () => {
    const schema = fixture([
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'gate.close',
        expr: brokenCall,
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_ok',
              expr: { kind: 'literal', domain: 'boolean', value: true },
              messageKey: 'gate.ok',
            },
          ],
        },
      },
    ]);
    const report = evaluate(schema, { values: {} }, {});
    // `report.v1.json`: the gate section is present exactly when a gate rule is declared.
    expect(gateItemsOf(report.gates?.['r_gate'])).toEqual([
      { itemId: 'i_ok', status: 'PASS', messageKey: 'gate.ok' },
    ]);
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics.map((entry) => entry.code)).toContain('ENGINE_ERROR');
  });

  it('still reports the screen section', () => {
    const schema = fixture([
      {
        ruleId: 'r_screen',
        kind: 'screen',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'screen.check',
        expr: brokenCall,
      },
    ]);
    const report = evaluate(schema, { values: {} }, {});
    // `report.v1.json`: the screen section is present exactly when a screen rule is declared,
    // and a screen the engine could not decide states the cause it recorded ().
    expect(report.screens?.['r_screen']).toEqual({
      outcome: 'UNKNOWN',
      reasons: [
        {
          code: 'ENGINE_ERROR',
          messageKey: 'runtime.engine_error',
          params: {
            detail: 'round takes 2 arguments but received 1',
            operation: 'screen',
          },
        },
      ],
    });
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics.map((entry) => entry.code)).toContain('ENGINE_ERROR');
  });
});

describe('a second gate or screen rule', () => {
  it('reports every gate under its own key, and names no primary an artifact does not state', () => {
    const gate = (ruleId: string, itemId: string): CompiledRule => ({
      ruleId,
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      messageKey: 'gate.close',
      expr: { kind: 'literal', domain: 'boolean', value: true },
      gate: {
        hard: true,
        items: [
          {
            itemId,
            expr: { kind: 'literal', domain: 'boolean', value: true },
            messageKey: 'gate.item',
          },
        ],
      },
    });
    const report = evaluate(
      fixture([gate('r_gate_one', 'i_one'), gate('r_gate_two', 'i_two')]),
      { values: {} },
      {},
    );
    // Two declarations are two sections, keyed by their rule ids in code-point order. This
    // artifact states no designation, so the report names none: choosing one from the record's
    // key count would make a presentation decision out of an accident of authoring.
    expect(Object.keys(report.gates ?? {})).toEqual(['r_gate_one', 'r_gate_two']);
    expect(gateItemsOf(report.gates?.['r_gate_one']).map((item) => item.itemId)).toEqual(['i_one']);
    expect(gateItemsOf(report.gates?.['r_gate_two']).map((item) => item.itemId)).toEqual(['i_two']);
    expect(report.primaryGateId).toBeUndefined();
    expect(report.diagnostics).toEqual([]);
  });
});

describe('a container read carries its members', () => {
  const readsAddress: CompiledRule = {
    ruleId: 'r_address',
    kind: 'compute',
    scope: 'field',
    fieldId: 'f_address',
    evaluateOn: 'client',
    expr: { kind: 'path', path: 'f_address' },
  };
  const address = { f_street: 'Main', f_pin: '1234' };

  it('denies a record whose members this device may not read', () => {
    const report = evaluate(
      fixture([readsAddress], ADDRESS_FIELDS),
      { values: { f_address: address }, access: [{ fieldId: 'f_pin', access: 'write_only' }] },
      {},
    );
    // A record read carries every member it holds, so refuses the read
    // rather than handing the caller a `write_only` member inside it.
    expect(report.rules[0]).toMatchObject({
      status: 'UNKNOWN',
      value: null,
    });
    expect(report.diagnostics).toEqual([
      {
        code: 'ACCESS_DENIED',
        severity: 'warn',
        messageKey: 'runtime.access_denied',
        fieldId: 'f_pin',
      },
    ]);
  });

  it('defers a record with a redacted member', () => {
    const report = evaluate(
      fixture([readsAddress], ADDRESS_FIELDS),
      { values: { f_address: address }, redacted: [{ fieldId: 'f_pin' }] },
      {},
    );
    expect(report.rules[0]).toMatchObject({ status: 'DEFERRED', value: null });
  });

  it('reads a record whose members are all readable', () => {
    const report = evaluate(
      fixture([readsAddress], ADDRESS_FIELDS),
      { values: { f_address: address } },
      {},
    );
    expect(report.rules[0]).toMatchObject({ status: 'PASS', value: address });
    expect(report.diagnostics).toEqual([]);
  });

  it('denies an array whose item members this device may not read', () => {
    const readsShelf: CompiledRule = {
      ruleId: 'r_shelf',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_amount',
      evaluateOn: 'client',
      expr: { kind: 'path', path: 'f_shelf' },
    };
    const report = evaluate(
      fixture([readsShelf]),
      {
        values: { f_shelf: [{ f_shelf_label: 'one' }] },
        access: [{ fieldId: 'f_shelf_label', access: 'hidden' }],
      },
      {},
    );
    expect(report.rules[0]).toMatchObject({ status: 'UNKNOWN', value: null });
    expect(report.diagnostics.map((entry) => entry.fieldId)).toEqual(['f_shelf_label']);
  });
});
