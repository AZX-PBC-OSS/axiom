import { describe, expect, it } from 'vitest';
import {
  executeSchemaVectors,
  parseSchemaVector,
  runSchemaVector,
} from '../tools/schema-examples.js';
import type {
  SchemaExpectation,
  SchemaVector,
  SchemaVectorSource,
} from '../tools/schema-examples.js';

/** A complete, minimal document: one field, one rule, one message. */
const document = {
  schemaId: 's_doc_example',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' }],
  messages: { 'validate.limit': { en: 'The amount is over the limit.' } },
  rules: [
    {
      ruleId: 'r_limit',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.limit',
      expr: 'f_amount <= decimal "10"',
    },
  ],
};

function vector(source: SchemaVectorSource, id = 'docs/expr/example.md#1'): SchemaVector {
  return { id, source };
}

/** The shipped document with one member replaced, as an author would edit it. */
function withDocument(change: Readonly<Record<string, unknown>>): SchemaVectorSource {
  return {
    schema: { ...document, ...change },
    input: { values: { f_amount: '12' } },
    env: { tier: 'server' },
    expect: { status: 'FAIL' },
  };
}

describe('schema vector execution', () => {
  it('compiles the document, evaluates the record and satisfies the declared outcome', () => {
    expect(runSchemaVector(vector(withDocument({})))).toEqual([]);
  });

  it('reports a rule status that does not match the record', () => {
    const source: SchemaVectorSource = {
      ...withDocument({}),
      input: { values: { f_amount: '2' } },
    };
    expect(runSchemaVector(vector(source))).toEqual(['expect.status: the report states PASS']);
  });

  it('compares diagnostics exactly, so an unexpected code fails the vector', () => {
    const declared: SchemaVectorSource = {
      ...withDocument({}),
      expect: { diagnostics: ['ENGINE_ERROR'] },
    };
    expect(runSchemaVector(vector(declared)).join('\n')).toMatch(
      /expect\.diagnostics: expected \["ENGINE_ERROR"\] but the report carries \[\]/,
    );
  });

  it('names a rule the report does not declare', () => {
    const declared: SchemaVectorSource = {
      ...withDocument({}),
      expect: { rules: { r_retired: 'PASS' } },
    };
    expect(runSchemaVector(vector(declared))).toEqual([
      'expect.rules.r_retired: the report declares no rule by that id',
    ]);
  });

  it('reports a document the compiler refuses, with the path of the refusal', () => {
    const refused = runSchemaVector(
      vector(withDocument({ rules: [{ ...document.rules[0], expr: 'f_missing <= 1' }] })),
    );
    expect(refused.join('\n')).toMatch(/\$\.rules\[0\]\.expr: .*(UNKNOWN|unknown)/);
  });

  it('executes a document that reads a declared table through a lookup port', () => {
    const table = {
      tableId: 't_regions',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'set',
      values: ['METRO', 'REGIONAL'],
    };
    const source: SchemaVectorSource = {
      schema: {
        ...document,
        datasets: [{ tableId: 't_regions', tableVersion: 1 }],
        fields: [
          ...document.fields,
          {
            fieldId: 'f_region',
            primitive: 'string',
            control: 'select',
            options: [{ code: 'METRO', labelKey: 'option.metro' }],
          },
        ],
        rules: [
          {
            ruleId: 'r_region',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_region',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'validate.region',
            expr: 'in_set(t_regions, f_region)',
          },
        ],
        messages: {
          ...document.messages,
          'validate.region': { en: 'The region is not one this service covers.' },
          'option.metro': { en: 'Metro' },
        },
      },
      datasets: [table],
      input: { values: { f_amount: '1', f_region: 'REMOTE' } },
      env: { tier: 'server' },
      expect: { status: 'FAIL', rules: { r_region: 'FAIL' } },
    };
    expect(runSchemaVector(vector(source))).toEqual([]);
    // The same record against a membership the table holds, so the claim is the table's
    // answer rather than a rule that fails for any input.
    expect(
      runSchemaVector(
        vector({ ...source, input: { values: { f_amount: '1', f_region: 'METRO' } } }),
      ).join('\n'),
    ).toMatch(/expect\.status: the report states PASS/);
  });

  it('reports a dataset document the compiler refuses', () => {
    const source: SchemaVectorSource = {
      ...withDocument({}),
      datasets: [{ tableId: 't_broken' }],
    };
    expect(runSchemaVector(vector(source)).join('\n')).toMatch(
      /dataset t_broken .*DATASET_INVALID/,
    );
  });
});

describe('schema vector submission projection', () => {
  /** One record where a hidden field is excluded from what the host exports. */
  const excluding = {
    ...document,
    fields: [
      ...document.fields,
      { fieldId: 'f_note', primitive: 'string', control: 'text', onHide: 'exclude' },
    ],
    rules: [
      ...document.rules,
      {
        ruleId: 'r_show_note',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_note',
        evaluateOn: 'client',
        expr: 'false',
      },
    ],
  };

  it('compares the whole projection, so an excluded value is absent rather than null', () => {
    const source: SchemaVectorSource = {
      schema: excluding,
      input: { values: { f_amount: '2', f_note: 'left blank behind a hidden field' } },
      env: { tier: 'server' },
      expect: { submission: { f_amount: '2' } },
    };
    expect(runSchemaVector(vector(source))).toEqual([]);
  });

  it('reports a projection that still carries the excluded value', () => {
    const source: SchemaVectorSource = {
      schema: excluding,
      input: { values: { f_amount: '2', f_note: 'kept' } },
      env: { tier: 'server' },
      expect: { submission: { f_amount: '2', f_note: 'kept' } },
    };
    expect(runSchemaVector(vector(source)).join('\n')).toMatch(
      /expect\.submission: expected .*f_note.* but the projection is .*f_amount/,
    );
  });

  it('reports a projection that refuses against the block instead of throwing past the gate', () => {
    // `CANON-6.1.5`: a signature must not travel without the values it binds, so
    // `exportSubmission` refuses a cover whose target the projection withholds. The refusal is
    // a claim the document cannot satisfy, and the gate names the block that made it rather
    // than aborting every later vector with an unlocated error.
    const covered: SchemaVectorSource = {
      schema: {
        ...excluding,
        fields: [
          ...excluding.fields,
          {
            fieldId: 'f_signature',
            primitive: 'signature_ref',
            control: 'signature_capture',
            covers: ['f_note'],
          },
        ],
      },
      input: {
        values: {
          f_amount: '2',
          f_note: 'left blank behind a hidden field',
          f_signature: {
            id: 'sig_1',
            mediaRefId: 'media_1',
            signerRole: 'OWNER',
            signedAt: '2026-01-01T00:00:00.000Z',
            schemaVersion: 1,
            coveredTargets: [{ fieldId: 'f_note' }],
            dataHash: 'a'.repeat(64),
            status: 'SIGNED',
          },
        },
      },
      env: { tier: 'server' },
      expect: { submission: { f_amount: '2' } },
    };
    expect(runSchemaVector(vector(covered)).join('\n')).toMatch(
      /expect\.submission: the projection refused: signature field `f_signature` covers f_note/,
    );
  });
});

describe('schema vector rule statuses over rows', () => {
  /** One record array addressed by one `item`-scoped rule, which reports once per row. */
  const rowScoped = {
    schemaId: 's_rows_example',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_key' },
        fields: [
          { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_points', primitive: 'integer', control: 'integer' },
        ],
      },
    ],
    messages: { 'validate.points': { en: 'The points are over the limit.' } },
    rules: [
      {
        ruleId: 'r_points',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_rows',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.points',
        expr: '$it.f_points <= 10',
      },
    ],
  };

  const rows = (...points: readonly number[]): SchemaVectorSource => ({
    schema: rowScoped,
    input: {
      values: {
        f_rows: points.map((value, index) => ({
          f_row_key: `row_${String(index)}`,
          f_points: value,
        })),
      },
    },
    env: { tier: 'server' },
    expect: { rules: { r_points: 'PASS' } },
  });

  it('folds every row, so a passing last row cannot stand for the rule', () => {
    // An `item`-scoped rule emits one result per row (`eval/rule/item.ts`), and the report
    // keeps them all under the same `ruleId`. A claim keyed by `ruleId` therefore states the
    // rule's verdict, folded the way `rule_ok` folds it, not the row that happened to land
    // last in the list.
    expect(runSchemaVector(vector(rows(99, 1)))).toEqual([
      'expect.rules.r_points: the rule states FAIL',
    ]);
  });

  it('satisfies the claim when every row passes, and folds an undetermined row', () => {
    expect(runSchemaVector(vector(rows(1, 2)))).toEqual([]);
    const undetermined: SchemaVectorSource = {
      ...rows(1),
      input: { values: { f_rows: [{ f_row_key: 'row_0' }, { f_row_key: 'row_1', f_points: 1 }] } },
      expect: { rules: { r_points: 'UNKNOWN' } },
    };
    expect(runSchemaVector(vector(undetermined))).toEqual([]);
  });
});

describe('schema vector gate and screen claims', () => {
  /** One gate folding one rule and one screen that refers, so both keyed sections exist. */
  const gated = {
    schemaId: 's_gate_example',
    schemaVersion: 1,
    exprVersion: 1,
    primaryGateId: 'r_gate',
    primaryScreenId: 'r_screen',
    fields: [{ fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' }],
    messages: {
      'validate.positive': { en: 'The amount must be greater than zero.' },
      'gate.value': { en: 'The value check did not pass.' },
      'screen.review': { en: 'A large amount needs review.' },
    },
    rules: [
      {
        ruleId: 'r_amount',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_amount',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.positive',
        expr: 'f_amount > decimal "0"',
      },
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'gate.value',
        expr: 'true',
        gate: {
          hard: true,
          items: [{ itemId: 'g_amount', messageKey: 'gate.value', expr: 'rule_ok("r_amount")' }],
        },
      },
      {
        ruleId: 'r_screen',
        kind: 'screen',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'screen.review',
        expr: 'true',
        referWhen: 'f_amount >= decimal "1000"',
      },
    ],
  };

  function gatedSource(expect: SchemaExpectation): SchemaVectorSource {
    return {
      schema: gated,
      input: { values: { f_amount: '1500' } },
      env: { tier: 'server' },
      expect,
    };
  }

  it('reads a gate and a screen by the rule identifier that keys them', () => {
    expect(
      runSchemaVector(
        vector(
          gatedSource({
            status: 'FAIL',
            gates: { r_gate: 'PASS' },
            screens: { r_screen: 'SCREEN_REFER' },
          }),
        ),
      ),
    ).toEqual([]);
  });

  it('names a gate or a screen the report does not key', () => {
    expect(runSchemaVector(vector(gatedSource({ gates: { r_retired: 'PASS' } })))).toEqual([
      'expect.gates.r_retired: the report declares no gate by that id',
    ]);
    expect(runSchemaVector(vector(gatedSource({ screens: { r_retired: 'SCREEN_PASS' } })))).toEqual(
      ['expect.screens.r_retired: the report declares no screen by that id'],
    );
  });

  it('reports a gate status and a screen outcome that differ', () => {
    expect(runSchemaVector(vector(gatedSource({ gates: { r_gate: 'FAIL' } })))).toEqual([
      'expect.gates.r_gate: the gate states PASS',
    ]);
    expect(runSchemaVector(vector(gatedSource({ screens: { r_screen: 'SCREEN_PASS' } })))).toEqual([
      'expect.screens.r_screen: the screen states SCREEN_REFER',
    ]);
  });
});

describe('schema vector parsing', () => {
  const payload = (value: unknown): string => JSON.stringify(value);

  it('reads a block that declares only the required members', () => {
    const parsed = parseSchemaVector(
      payload({ schema: document, input: { values: {} }, expect: { status: 'PASS' } }),
    );
    expect(parsed.schema).toEqual(document);
    expect(parsed.expect).toEqual({ status: 'PASS' });
    expect(parsed.datasets).toBeUndefined();
  });

  it.each([
    [
      'a member it does not define',
      { schema: document, input: {}, expect: {}, vector: 1 },
      /`vector` is not a schema-vector member/,
    ],
    ['an empty expectation', { schema: document, input: {}, expect: {} }, /states no member/],
    [
      'an outcome it does not define',
      { schema: document, input: {}, expect: { status: 'OK' } },
      /`status` states "OK"/,
    ],
    [
      'a screen outcome on a gate',
      { schema: document, input: {}, expect: { gates: { r_gate: 'OPEN' } } },
      /`r_gate` states "OPEN"/,
    ],
    [
      'a missing document',
      { input: {}, expect: { status: 'PASS' } },
      /schema: expected the authored schema document/,
    ],
    [
      'a missing record',
      { schema: document, expect: { status: 'PASS' } },
      /input: expected the record/,
    ],
    ['no expectation at all', { schema: document, input: {} }, /states no `expect` member/],
    [
      'an empty dataset list',
      { schema: document, input: {}, datasets: [], expect: { status: 'PASS' } },
      /non-empty list of dataset documents/,
    ],
    [
      'a status map with no entry',
      { schema: document, input: {}, expect: { rules: {} } },
      /expect\.rules: states no member/,
    ],
  ])('refuses %s', (_label, value, expected) => {
    expect(() => parseSchemaVector(payload(value))).toThrow(expected);
  });

  it('refuses a payload that is not restricted JSON', () => {
    // A float in the record is the profile's refusal, not a comment: the engine's own
    // ingestion would refuse the document the block claims to have evaluated.
    expect(() =>
      parseSchemaVector(
        '{"schema":{},"input":{"values":{"f_amount":1.5}},"expect":{"status":"PASS"}}',
      ),
    ).toThrow(/is not restricted JSON/);
  });
});

describe('schema vector gate', () => {
  it('names every failing vector by its location', () => {
    const failures = executeSchemaVectors([
      vector(withDocument({}), 'docs/expr/one.md#1'),
      vector({ ...withDocument({}), input: { values: { f_amount: '3' } } }, 'docs/expr/two.md#9'),
    ]);
    expect(failures).toEqual(['docs/expr/two.md#9: expect.status: the report states PASS']);
  });
});
