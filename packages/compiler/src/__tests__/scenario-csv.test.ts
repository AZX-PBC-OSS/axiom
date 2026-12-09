import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  compile,
  exportScenarioCsv,
  parseScenarioCsv,
  runScenarioSuite,
} from '@azx-pbc/axiom-compiler';
import type { Scenario, ScenarioAssertion, ScenarioSuiteDocument } from '@azx-pbc/axiom-compiler';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';

/**
 * The flat scenario matrix: cell grammars, header families, refusals, bounds and round trips.
 *
 * The artifact is read first because a cell's primitive is the field's declaration — an
 * integer cell and a text cell share no spelling rule — so every case exercises the adapter the
 * CLI uses rather than a looser test-only reader.
 */

/** The document the matrix tests are read against, one field per primitive a cell may state. */
function csvDocument(): Record<string, unknown> {
  return {
    schemaId: 'demo_scenario_csv',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_text', primitive: 'string', control: 'text' },
      { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
      { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_rate', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_day', primitive: 'date', control: 'date' },
      { fieldId: 'f_at', primitive: 'instant', control: 'datetime' },
      { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_money', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
      { fieldId: 'f_media', primitive: 'media_ref', control: 'media_capture' },
      // The matrix's capture is mandatory coverage, so it binds the one free-text value the
      // document can attest; the CSV format cannot spell a signature value at all.
      {
        fieldId: 'f_signature',
        primitive: 'signature_ref',
        control: 'signature_capture',
        covers: ['f_text'],
      },
      { fieldId: 'f_slot', primitive: 'timeslot', control: 'timeslot' },
      {
        fieldId: 'f_record',
        primitive: 'record',
        fields: [{ fieldId: 'f_member', primitive: 'string', control: 'text' }],
      },
      {
        fieldId: 'f_items',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        fields: [
          { fieldId: 'f_code', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_row_total', primitive: 'integer', control: 'integer' },
        ],
      },
    ],
    messages: {
      'validate.count': { en: 'A count.' },
      'validate.text': { en: 'A text.' },
      'gate.close': { en: 'Close out.' },
      'gate.item.first': { en: 'First item.' },
      'gate.item.second': { en: 'Second item.' },
      'screen.refer': { en: 'Refer.' },
    },
    context: {
      roots: [
        { path: 'root_text', primitive: 'string', nullability: 'optional' },
        { path: 'root_count', primitive: 'integer', nullability: 'optional' },
        {
          path: 'root_money',
          primitive: 'money',
          currency: 'AUD',
          scale: 2,
          nullability: 'optional',
        },
      ],
    },
    primaryGateId: 'r_gate',
    primaryScreenId: 'r_screen',
    rules: [
      {
        ruleId: 'r_count',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_count',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.count',
        expr: 'f_count >= 0',
      },
      {
        ruleId: 'r_text',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_text',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.text',
        expr: 'present(f_text)',
      },
      {
        ruleId: 'r_total',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total',
        evaluateOn: 'client',
        expr: 'f_count + 1',
      },
      {
        ruleId: 'r_fee',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_money',
        evaluateOn: 'client',
        expr: 'money_from_minor(f_count, "AUD", 2, "half_up")',
      },
      {
        ruleId: 'r_row_total',
        kind: 'compute',
        scope: 'item',
        fieldId: 'f_items',
        targetFieldId: 'f_row_total',
        evaluateOn: 'client',
        expr: '$it.f_qty * 2',
      },
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'gate.close',
        expr: 'true',
        gate: {
          hard: false,
          items: [
            { itemId: 'g_first', expr: 'true', messageKey: 'gate.item.first' },
            { itemId: 'g_second', expr: 'true', messageKey: 'gate.item.second' },
          ],
        },
      },
      {
        ruleId: 'r_screen',
        kind: 'screen',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'screen.refer',
        expr: 'f_count >= 18',
        referWhen: 'f_count < 21',
      },
    ],
  };
}

let cachedSchema: CompiledSchema | undefined;

/** The compiled artifact every case is read against. */
function csvSchema(): CompiledSchema {
  if (cachedSchema !== undefined) return cachedSchema;
  const compiled = compile(JSON.stringify(csvDocument()));
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  cachedSchema = compiled.schema;
  return cachedSchema;
}

/** One cell as RFC 4180 writes it, so a JSON string literal's quotes survive the grid. */
function quoted(text: string): string {
  return `"${text.replaceAll('"', '""')}"`;
}

/** A matrix from its header and rows, with CRLF row endings. Cells are already CSV spellings. */
function matrix(header: readonly string[], rows: readonly (readonly string[])[]): string {
  return [header, ...rows].map((row) => `${row.join(',')}\r\n`).join('');
}

/** One column of a golden case: the header and the cell exactly as an author writes it. */
type CellColumn = readonly [header: string, cell: string];

/** The one scenario a golden case parses. */
function parseGolden(given: {
  readonly columns: readonly CellColumn[];
  readonly assertions: readonly CellColumn[];
}): Scenario {
  const header = [
    'caseId',
    ...given.columns.map(([name]) => name),
    ...given.assertions.map(([name]) => name),
  ];
  const row = [
    's_cell',
    ...given.columns.map(([, cell]) => cell),
    ...given.assertions.map(([, cell]) => cell),
  ];
  const parsed = parseScenarioCsv(matrix(header, [row]), csvSchema());
  if (!parsed.ok)
    throw new Error(`the matrix did not parse:\n${JSON.stringify(parsed.diagnostics)}`);
  const scenario = parsed.suite.scenarios[0];
  if (scenario === undefined) throw new Error('the matrix parsed to no scenario');
  return scenario;
}

/** The scenario a golden case expects, with the suite's default environment. */
function scenarioOf(parts: {
  readonly values?: Readonly<Record<string, WireValue>>;
  readonly context?: Readonly<Record<string, WireValue>>;
  readonly assertions?: readonly ScenarioAssertion[];
  readonly tier?: 'client' | 'server';
  readonly recordDate?: string;
}): Scenario {
  return {
    scenarioId: 's_cell',
    input: {
      values: parts.values ?? {},
      ...(parts.context === undefined ? {} : { context: parts.context }),
    },
    env: {
      tier: parts.tier ?? 'server',
      ...(parts.recordDate === undefined ? {} : { recordDate: parts.recordDate }),
    },
    datasets: [],
    assertions: parts.assertions ?? [
      { kind: 'rule', ruleId: 'r_count', observation: { kind: 'outcome', outcome: 'PASS' } },
    ],
  };
}

/** The diagnostics a refused matrix carries, failing loudly when it parsed. */
function refusal(text: string, schema: CompiledSchema = csvSchema()) {
  const parsed = parseScenarioCsv(text, schema);
  if (parsed.ok) throw new Error('expected the matrix to be refused');
  return parsed.diagnostics;
}

/** The suite a matrix parses to, failing loudly with the diagnostics when it does not. */
function suiteOf(text: string, schema: CompiledSchema = csvSchema()): ScenarioSuiteDocument {
  const parsed = parseScenarioCsv(text, schema);
  if (!parsed.ok)
    throw new Error(`the matrix did not parse:\n${JSON.stringify(parsed.diagnostics)}`);
  return parsed.suite;
}

describe('reading a scenario matrix', () => {
  it.each<{
    readonly name: string;
    readonly columns: readonly CellColumn[];
    readonly assertions: readonly CellColumn[];
    readonly expected: Scenario;
  }>([
    {
      name: 'an empty value cell is absent',
      columns: [['value.f_count', '']],
      assertions: [['expect.rule.r_count', 'outcome:PASS']],
      expected: scenarioOf({}),
    },
    {
      name: 'the exact text null is the wire null',
      columns: [['value.f_count', 'null']],
      assertions: [['expect.rule.r_count', 'outcome:PASS']],
      expected: scenarioOf({ values: { f_count: null } }),
    },
    {
      name: 'an empty JSON string literal is the empty string',
      columns: [['value.f_text', quoted('""')]],
      assertions: [['expect.rule.r_count', 'outcome:PASS']],
      expected: scenarioOf({ values: { f_text: '' } }),
    },
    {
      name: 'a quoted null is the string "null"',
      columns: [['value.f_text', quoted('"null"')]],
      assertions: [['expect.rule.r_count', 'outcome:PASS']],
      expected: scenarioOf({ values: { f_text: 'null' } }),
    },
    {
      name: 'a quoted 001 keeps its leading zeros',
      columns: [['value.f_text', quoted('"001"')]],
      assertions: [['expect.rule.r_count', 'outcome:PASS']],
      expected: scenarioOf({ values: { f_text: '001' } }),
    },
    {
      name: 'a boolean cell is true or false',
      columns: [['value.f_flag', 'true']],
      assertions: [['expect.rule.r_count', 'outcome:PASS']],
      expected: scenarioOf({ values: { f_flag: true } }),
    },
    {
      name: 'an integer cell is canonical base-10 text',
      columns: [['value.f_count', '42']],
      assertions: [['expect.rule.r_count', 'outcome:PASS']],
      expected: scenarioOf({ values: { f_count: 42 } }),
    },
    {
      name: 'a negative integer stays an integer',
      columns: [['value.f_count', '-7']],
      assertions: [['expect.rule.r_count', 'outcome:PASS']],
      expected: scenarioOf({ values: { f_count: -7 } }),
    },
    {
      name: 'a canonical decimal cell is decimal text',
      columns: [['value.f_rate', '1.5']],
      assertions: [['expect.rule.r_count', 'outcome:PASS']],
      expected: scenarioOf({ values: { f_rate: '1.5' } }),
    },
    {
      name: 'a date cell is its canonical civil date',
      columns: [['value.f_day', '2026-02-28']],
      assertions: [['expect.rule.r_count', 'outcome:PASS']],
      expected: scenarioOf({ values: { f_day: '2026-02-28' } }),
    },
    {
      name: 'an instant cell is its canonical UTC spelling',
      columns: [['value.f_at', '2026-02-28T00:00:00.000Z']],
      assertions: [['expect.rule.r_count', 'outcome:PASS']],
      expected: scenarioOf({ values: { f_at: '2026-02-28T00:00:00.000Z' } }),
    },
    {
      name: 'a context column fills the declared scalar root',
      columns: [['context.root_count', '3']],
      assertions: [['expect.rule.r_count', 'outcome:PASS']],
      expected: scenarioOf({ context: { root_count: 3 } }),
    },
    {
      name: 'a declared string root takes a JSON string literal',
      columns: [['context.root_text', quoted('"AU"')]],
      assertions: [['expect.rule.r_count', 'outcome:PASS']],
      expected: scenarioOf({ context: { root_text: 'AU' } }),
    },
    {
      name: 'an outcome tag states a rule outcome',
      columns: [],
      assertions: [['expect.rule.r_count', 'outcome:FAIL']],
      expected: scenarioOf({
        assertions: [
          { kind: 'rule', ruleId: 'r_count', observation: { kind: 'outcome', outcome: 'FAIL' } },
        ],
      }),
    },
    {
      name: 'a screen tag states a screen outcome',
      columns: [],
      assertions: [['expect.rule.r_screen', 'screen:SCREEN_REFER']],
      expected: scenarioOf({
        assertions: [
          {
            kind: 'rule',
            ruleId: 'r_screen',
            observation: { kind: 'screen', outcome: 'SCREEN_REFER' },
          },
        ],
      }),
    },
    {
      name: 'a value tag states a writer value and never collides with an outcome',
      columns: [],
      assertions: [['expect.rule.r_total', 'value:7']],
      expected: scenarioOf({
        assertions: [{ kind: 'rule', ruleId: 'r_total', observation: { kind: 'value', value: 7 } }],
      }),
    },
    {
      name: 'a gate item states its own outcome',
      columns: [],
      assertions: [['expect.gate.r_gate.g_first', 'outcome:PASS']],
      expected: scenarioOf({
        assertions: [
          {
            kind: 'gateItem',
            ruleId: 'r_gate',
            itemId: 'g_first',
            observation: { kind: 'outcome', outcome: 'PASS' },
          },
        ],
      }),
    },
    {
      name: 'a computed value is stated as a tagged value',
      columns: [],
      assertions: [['expect.computed.f_total', 'value:8']],
      expected: scenarioOf({
        assertions: [{ kind: 'computed', fieldId: 'f_total', expected: 8 }],
      }),
    },
    {
      name: 'a hidden cell asserts the field hidden',
      columns: [],
      assertions: [['expect.hidden.f_text', 'true']],
      expected: scenarioOf({ assertions: [{ kind: 'fieldHidden', fieldId: 'f_text' }] }),
    },
    {
      name: 'a false hidden cell asserts the field visible',
      columns: [],
      assertions: [['expect.hidden.f_text', 'false']],
      expected: scenarioOf({ assertions: [{ kind: 'fieldVisible', fieldId: 'f_text' }] }),
    },
    {
      name: 'a false boolean cell is the boolean false',
      columns: [['value.f_flag', 'false']],
      assertions: [['expect.rule.r_count', 'outcome:PASS']],
      expected: scenarioOf({ values: { f_flag: false } }),
    },
    {
      name: 'an item rule states its record-level outcome',
      columns: [],
      assertions: [['expect.rule.r_row_total', 'outcome:UNKNOWN']],
      expected: scenarioOf({
        assertions: [
          {
            kind: 'rule',
            ruleId: 'r_row_total',
            observation: { kind: 'outcome', outcome: 'UNKNOWN' },
          },
        ],
      }),
    },
    {
      name: 'an environment row states its tier and record date',
      columns: [
        ['tier', 'client'],
        ['recordDate', '2026-05-06'],
      ],
      assertions: [['expect.rule.r_count', 'outcome:PASS']],
      expected: scenarioOf({ tier: 'client', recordDate: '2026-05-06' }),
    },
  ])('reads $name', ({ columns, assertions, expected }) => {
    expect(parseGolden({ columns, assertions })).toEqual(expected);
  });
});

describe('refusing a scenario matrix', () => {
  it.each<{
    readonly name: string;
    readonly text: string;
    readonly path: string;
    readonly detail: string;
  }>([
    {
      name: 'a decimal with a trailing zero',
      text: matrix(
        ['caseId', 'value.f_rate', 'expect.rule.r_count'],
        [['s_1', '1.50', 'outcome:PASS']],
      ),
      path: "$.rows[0]['value.f_rate']",
      detail: 'trailing zero',
    },
    {
      name: 'an integer with a leading zero',
      text: matrix(
        ['caseId', 'value.f_count', 'expect.rule.r_count'],
        [['s_1', '01', 'outcome:PASS']],
      ),
      path: "$.rows[0]['value.f_count']",
      detail: 'leading zero',
    },
    {
      name: 'an integer spelled negative zero',
      text: matrix(
        ['caseId', 'value.f_count', 'expect.rule.r_count'],
        [['s_1', '-0', 'outcome:PASS']],
      ),
      path: "$.rows[0]['value.f_count']",
      detail: 'canonical base-10',
    },
    {
      name: 'an integer written with an exponent',
      text: matrix(
        ['caseId', 'value.f_count', 'expect.rule.r_count'],
        [['s_1', '1e3', 'outcome:PASS']],
      ),
      path: "$.rows[0]['value.f_count']",
      detail: 'canonical base-10',
    },
    {
      name: 'an integer written with a leading plus',
      text: matrix(
        ['caseId', 'value.f_count', 'expect.rule.r_count'],
        [['s_1', '+1', 'outcome:PASS']],
      ),
      path: "$.rows[0]['value.f_count']",
      detail: 'canonical base-10',
    },
    {
      name: 'a text cell that is not a JSON string literal',
      text: matrix(
        ['caseId', 'value.f_text', 'expect.rule.r_count'],
        [['s_1', 'Ada', 'outcome:PASS']],
      ),
      path: "$.rows[0]['value.f_text']",
      detail: 'JSON string literals',
    },
    {
      name: 'an impossible civil date',
      text: matrix(
        ['caseId', 'value.f_day', 'expect.rule.r_count'],
        [['s_1', '2026-13-40', 'outcome:PASS']],
      ),
      path: "$.rows[0]['value.f_day']",
      detail: 'civil date',
    },
    {
      name: 'an unknown header',
      text: matrix(
        ['caseId', 'value.f_bogus', 'expect.rule.r_count'],
        [['s_1', '', 'outcome:PASS']],
      ),
      path: '$.header[1]',
      detail: 'declares no field `f_bogus`',
    },
    {
      name: 'a duplicate header',
      text: matrix(['caseId', 'value.f_count', 'value.f_count'], [['s_1', '1', '2']]),
      path: '$.header[2]',
      detail: 'repeats `value.f_count`',
    },
    {
      name: 'a header duplicated once case is ignored',
      text: matrix(['caseId', 'value.f_count', 'value.F_COUNT'], [['s_1', '1', '2']]),
      path: '$.header[2]',
      detail: 'once case is ignored',
    },
    {
      name: 'a ragged row',
      text: matrix(['caseId', 'value.f_count', 'expect.rule.r_count'], [['s_1', '1']]),
      path: '$.rows[0]',
      detail: '2 cells for 3 columns',
    },
    {
      name: 'a whitespace-only ragged row',
      text: `${matrix(['caseId', 'expect.rule.r_count'], [['s_1', 'outcome:PASS']])}   \r\n`,
      path: '$.rows[1]',
      detail: '1 cells for 2 columns',
    },
    {
      name: 'a quoted-empty ragged row',
      text: `${matrix(['caseId', 'expect.rule.r_count'], [['s_1', 'outcome:PASS']])}""\r\n`,
      path: '$.rows[1]',
      detail: '1 cells for 2 columns',
    },
    {
      name: 'an empty ragged row',
      text: `${matrix(['caseId', 'expect.rule.r_count'], [['s_1', 'outcome:PASS']])}\r\n`,
      path: '$.rows[1]',
      detail: '1 cells for 2 columns',
    },
    {
      name: 'a row with no assertion',
      text: matrix(['caseId', 'value.f_count', 'expect.rule.r_count'], [['s_1', '1', '']]),
      path: '$.rows[0]',
      detail: 'states no assertion',
    },
    {
      name: 'a row with no case id',
      text: matrix(['caseId', 'value.f_count', 'expect.rule.r_count'], [['', '1', 'outcome:PASS']]),
      path: "$.rows[0]['caseId']",
      detail: 'states no `caseId`',
    },
    {
      name: 'a case id outside the identifier grammar',
      text: matrix(['caseId', 'expect.rule.r_count'], [['S_1', 'outcome:PASS']]),
      path: "$.rows[0]['caseId']",
      detail: 'not a case id',
    },
    {
      name: 'a repeated case id',
      text: matrix(
        ['caseId', 'expect.rule.r_count'],
        [
          ['s_1', 'outcome:PASS'],
          ['s_1', 'outcome:FAIL'],
        ],
      ),
      path: "$.rows[1]['caseId']",
      detail: 'repeats the case id',
    },
    {
      name: 'an unknown tier',
      text: matrix(['caseId', 'tier', 'expect.rule.r_count'], [['s_1', 'mobile', 'outcome:PASS']]),
      path: "$.rows[0]['tier']",
      detail: '`server` or `client`',
    },
    {
      name: 'an empty structural tier cell',
      text: matrix(['caseId', 'tier', 'expect.rule.r_count'], [['s_1', '', 'outcome:PASS']]),
      path: "$.rows[0]['tier']",
      detail: '`server` or `client`',
    },
    {
      name: 'an empty structural record-date cell',
      text: matrix(['caseId', 'recordDate', 'expect.rule.r_count'], [['s_1', '', 'outcome:PASS']]),
      path: "$.rows[0]['recordDate']",
      detail: 'civil date',
    },
    {
      name: 'an untagged expectation',
      text: matrix(['caseId', 'expect.rule.r_count'], [['s_1', 'PASS']]),
      path: "$.rows[0]['expect.rule.r_count']",
      detail: 'tagged',
    },
    {
      name: 'an unknown expectation tag',
      text: matrix(['caseId', 'expect.rule.r_count'], [['s_1', 'expected:PASS']]),
      path: "$.rows[0]['expect.rule.r_count']",
      detail: 'unknown expectation tag',
    },
    {
      name: 'an outcome outside the vocabulary',
      text: matrix(['caseId', 'expect.rule.r_count'], [['s_1', 'outcome:MAYBE']]),
      path: "$.rows[0]['expect.rule.r_count']",
      detail: 'PASS, FAIL, UNKNOWN or DEFERRED',
    },
    {
      name: 'a screen outcome outside the vocabulary',
      text: matrix(['caseId', 'expect.rule.r_screen'], [['s_1', 'screen:SCREEN_MAYBE']]),
      path: "$.rows[0]['expect.rule.r_screen']",
      detail: 'SCREEN_PASS, SCREEN_FAIL or SCREEN_REFER',
    },
    {
      name: 'a value tag on a rule that states an outcome',
      text: matrix(['caseId', 'expect.rule.r_count'], [['s_1', 'value:1']]),
      path: "$.rows[0]['expect.rule.r_count']",
      detail: 'states an outcome, not a value',
    },
    {
      name: 'a value tag on a gate item',
      text: matrix(['caseId', 'expect.gate.r_gate.g_first'], [['s_1', 'value:1']]),
      path: "$.rows[0]['expect.gate.r_gate.g_first']",
      detail: 'gate item states an outcome',
    },
    {
      name: 'an outcome tag on a computed value',
      text: matrix(['caseId', 'expect.computed.f_total'], [['s_1', 'outcome:PASS']]),
      path: "$.rows[0]['expect.computed.f_total']",
      detail: '`value:<typed value>`',
    },
    {
      name: 'a hidden cell outside the boolean spellings',
      text: matrix(['caseId', 'expect.hidden.f_text'], [['s_1', 'yes']]),
      path: "$.rows[0]['expect.hidden.f_text']",
      detail: '`true` (assert the field hidden) or `false`',
    },
    {
      name: 'a gate item column without two segments',
      text: matrix(['caseId', 'expect.gate.r_gate'], [['s_1', 'outcome:PASS']]),
      path: '$.header[1]',
      detail: 'expect.gate.<ruleId>.<itemId>',
    },
    {
      name: 'a boolean cell that is neither true nor false',
      text: matrix(
        ['caseId', 'value.f_flag', 'expect.rule.r_count'],
        [['s_1', 'TRUE', 'outcome:PASS']],
      ),
      path: "$.rows[0]['value.f_flag']",
      detail: '`true` or `false`',
    },
    {
      name: 'a decimal spelled negative zero',
      text: matrix(
        ['caseId', 'value.f_rate', 'expect.rule.r_count'],
        [['s_1', '-0', 'outcome:PASS']],
      ),
      path: "$.rows[0]['value.f_rate']",
      detail: 'not canonical decimal text',
    },
    {
      name: 'an integer outside the safe range',
      text: matrix(
        ['caseId', 'value.f_count', 'expect.rule.r_count'],
        [['s_1', '9007199254740992', 'outcome:PASS']],
      ),
      path: "$.rows[0]['value.f_count']",
      detail: 'safe range',
    },
    {
      name: 'an instant naming an impossible day',
      text: matrix(
        ['caseId', 'value.f_at', 'expect.rule.r_count'],
        [['s_1', '2026-02-30T00:00:00.000Z', 'outcome:PASS']],
      ),
      path: "$.rows[0]['value.f_at']",
      detail: 'civil date',
    },
    {
      name: 'an impossible record date',
      text: matrix(
        ['caseId', 'recordDate', 'expect.rule.r_count'],
        [['s_1', '2026-13-40', 'outcome:PASS']],
      ),
      path: "$.rows[0]['recordDate']",
      detail: 'civil date',
    },
    {
      name: 'a refused context value',
      text: matrix(
        ['caseId', 'context.root_count', 'expect.rule.r_count'],
        [['s_1', 'many', 'outcome:PASS']],
      ),
      path: "$.rows[0]['context.root_count']",
      detail: 'canonical base-10',
    },
    {
      name: 'an unknown rule column',
      text: matrix(['caseId', 'expect.rule.r_bogus'], [['s_1', 'outcome:PASS']]),
      path: '$.header[1]',
      detail: 'declares no rule `r_bogus`',
    },
    {
      name: 'an unknown computed field',
      text: matrix(['caseId', 'expect.computed.f_bogus'], [['s_1', 'value:1']]),
      path: '$.header[1]',
      detail: 'declares no field `f_bogus`',
    },
    {
      name: 'a computed money field',
      text: matrix(['caseId', 'expect.computed.f_money'], [['s_1', 'value:1']]),
      path: '$.header[1]',
      detail: 'money value carries minor units',
    },
    {
      name: 'a money context root',
      text: matrix(
        ['caseId', 'context.root_money', 'expect.rule.r_count'],
        [['s_1', 'x', 'outcome:PASS']],
      ),
      path: '$.header[1]',
      detail: 'money value carries minor units',
    },
    {
      name: 'the artifact-version context root',
      text: matrix(
        ['caseId', 'context.schema_version', 'expect.rule.r_count'],
        [['s_1', '1', 'outcome:PASS']],
      ),
      path: '$.header[1]',
      detail: '`context.schema_version`',
    },
    {
      name: 'a header outside every family',
      text: matrix(['caseId', 'bogus', 'expect.rule.r_count'], [['s_1', 'x', 'outcome:PASS']]),
      path: '$.header[1]',
      detail: 'unknown column `bogus`',
    },
    {
      name: 'a gate item with a non-outcome observation',
      text: matrix(['caseId', 'expect.gate.r_gate.g_first'], [['s_1', 'outcome:MAYBE']]),
      path: "$.rows[0]['expect.gate.r_gate.g_first']",
      detail: 'PASS, FAIL, UNKNOWN or DEFERRED',
    },
    {
      name: 'an untagged gate item cell',
      text: matrix(['caseId', 'expect.gate.r_gate.g_first'], [['s_1', 'PASS']]),
      path: "$.rows[0]['expect.gate.r_gate.g_first']",
      detail: 'tagged',
    },
    {
      name: 'an untagged computed cell',
      text: matrix(['caseId', 'expect.computed.f_total'], [['s_1', 'PASS']]),
      path: "$.rows[0]['expect.computed.f_total']",
      detail: 'tagged',
    },
    {
      name: 'a value tag on a screen rule',
      text: matrix(['caseId', 'expect.rule.r_screen'], [['s_1', 'value:1']]),
      path: "$.rows[0]['expect.rule.r_screen']",
      detail: 'states an outcome, not a value',
    },
    {
      name: 'a value tag on a money writer',
      text: matrix(['caseId', 'expect.rule.r_fee'], [['s_1', 'value:1']]),
      path: "$.rows[0]['expect.rule.r_fee']",
      detail: 'money value carries minor units',
    },
    {
      name: 'a writer value of the wrong primitive',
      text: matrix(['caseId', 'expect.rule.r_total'], [['s_1', 'value:"x"']]),
      path: "$.rows[0]['expect.rule.r_total']",
      detail: 'canonical base-10',
    },
    {
      name: 'a value tag on an item rule',
      text: matrix(['caseId', 'expect.rule.r_row_total'], [['s_1', 'value:4']]),
      path: "$.rows[0]['expect.rule.r_row_total']",
      detail: 'matrix states no rows',
    },
    {
      name: 'a computed value of the wrong primitive',
      text: matrix(['caseId', 'expect.computed.f_total'], [['s_1', 'value:"x"']]),
      path: "$.rows[0]['expect.computed.f_total']",
      detail: 'canonical base-10',
    },
    {
      name: 'a reserved context root',
      text: matrix(
        ['caseId', 'context.record_date', 'expect.rule.r_count'],
        [['s_1', '2026-01-01', 'outcome:PASS']],
      ),
      path: '$.header[1]',
      detail: '`recordDate` column',
    },
    {
      name: 'a doubled context. prefix on a declared context root',
      text: matrix(
        ['caseId', 'context.context.root_count', 'expect.rule.r_count'],
        [['s_1', '1', 'outcome:PASS']],
      ),
      path: '$.header[1]',
      detail: 'write the column as `context.root_count` without repeating `context.`',
    },
  ])('refuses $name with a row and column path', ({ text, path, detail }) => {
    expect(refusal(text)).toContainEqual(
      expect.objectContaining({
        code: 'SCENARIOS_INVALID',
        path,
        detail: expect.stringContaining(detail),
      }),
    );
  });

  it.each<{
    readonly name: string;
    readonly header: string;
    readonly detail: string;
  }>([
    { name: 'a media_ref field', header: 'value.f_media', detail: 'write a JSON suite' },
    { name: 'a signature_ref field', header: 'value.f_signature', detail: 'write a JSON suite' },
    { name: 'a timeslot field', header: 'value.f_slot', detail: 'write a JSON suite' },
    { name: 'a money field', header: 'value.f_money', detail: 'write a JSON suite' },
    { name: 'an array field', header: 'value.f_items', detail: 'JSON suite' },
    { name: 'a nested record', header: 'value.f_record', detail: 'JSON suite' },
    { name: 'a record member', header: 'value.f_record.f_member', detail: 'JSON suite' },
    { name: 'an array member', header: 'value.f_items.f_qty', detail: 'JSON suite' },
    { name: 'a redaction', header: 'redacted.f_text', detail: 'write a JSON suite' },
    { name: 'a capability list', header: 'capabilities', detail: 'write a JSON suite' },
    { name: 'an access overlay', header: 'accessOverlay', detail: 'write a JSON suite' },
    { name: 'a session write', header: 'sessionWrites.f_text', detail: 'write a JSON suite' },
    { name: 'a table exposure', header: 'datasets', detail: 'write a JSON suite' },
    {
      name: 'a row-key assertion',
      header: 'expect.rows.f_items.f_code',
      detail: 'write a JSON suite',
    },
  ])('directs $name to a JSON suite', ({ header, detail }) => {
    expect(refusal(matrix(['caseId', header], [['s_1', 'x']]))).toContainEqual(
      expect.objectContaining({ path: '$.header[1]', detail: expect.stringContaining(detail) }),
    );
  });

  it('refuses a matrix with no caseId column', () => {
    expect(refusal(matrix(['value.f_count'], [['1']]))).toContainEqual(
      expect.objectContaining({
        path: '$.header',
        detail: expect.stringContaining('`caseId` column'),
      }),
    );
  });

  it('refuses a header with no data row', () => {
    expect(refusal('caseId,expect.rule.r_count\r\n')).toContainEqual(
      expect.objectContaining({
        path: '$.rows',
        detail: expect.stringContaining('at least one data row'),
      }),
    );
  });

  it('refuses a quote it cannot recover', () => {
    expect(refusal('caseId,expect.rule.r_count\r\n"s_1,outcome:PASS\r\n')).toContainEqual(
      expect.objectContaining({ code: 'SCENARIOS_INVALID' }),
    );
  });
});

/** A document with `count` string fields and one check, for the column bound. */
function wideDocument(count: number): Record<string, unknown> {
  return {
    schemaId: 'demo_scenario_wide',
    schemaVersion: 1,
    exprVersion: 1,
    fields: Array.from({ length: count }, (_unused, index) => ({
      fieldId: `f_${String(index)}`,
      primitive: 'string',
      control: 'text',
    })),
    messages: { 'validate.ok': { en: 'Fine.' } },
    rules: [
      {
        ruleId: 'r_ok',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_0',
        severity: 'warn',
        evaluateOn: 'client',
        messageKey: 'validate.ok',
        expr: 'true',
      },
    ],
  };
}

/** A valid matrix whose text is exactly `bytes` bytes long. */
function paddedMatrix(bytes: number): string {
  const header = 'caseId,value.f_text,expect.rule.r_text\r\n';
  const rowCount = 1_000;
  const row = (index: number, width: number): string =>
    `s${String(index)},${quoted(`"${'A'.repeat(width)}"`)},outcome:PASS\r\n`;
  // `quoted` adds the two wrapping quotes and doubles the literal's own two, so a row's pad is
  // its cell's pad plus six characters. The pads are spread evenly and the remainder lands on
  // the last row, which keeps every cell far below the 64 KiB cap.
  const fixedTotal = Array.from(
    { length: rowCount },
    (_unused, index) => row(index, 0).length,
  ).reduce((total, length) => total + length, header.length);
  const perPad = Math.floor((bytes - fixedTotal) / rowCount);
  const lastPad = perPad + (bytes - fixedTotal - perPad * rowCount);
  if (perPad < 0 || lastPad < 0 || lastPad > 64 * 1024 - 2) {
    throw new Error('the requested size is unreachable');
  }
  let text = header;
  for (let index = 0; index < rowCount - 1; index += 1) text += row(index, perPad);
  return text + row(rowCount - 1, lastPad);
}

describe('the matrix bounds', () => {
  // Hang guard for 8 MiB CSV input-boundary cases under V8 coverage instrumentation.
  const LARGE_CSV_GUARD_MS = 30_000;

  it(
    'accepts a matrix one byte under 8 MiB and refuses one byte over',
    () => {
      const under = paddedMatrix(8 * 1024 * 1024 - 1);
      expect(under.length).toBe(8 * 1024 * 1024 - 1);
      expect(parseScenarioCsv(under, csvSchema()).ok).toBe(true);
      expect(refusal(`${under}AA`)).toContainEqual(
        expect.objectContaining({
          code: 'CSV_BOUNDS',
          path: '$',
          detail: expect.stringContaining('8 MiB'),
        }),
      );
    },
    LARGE_CSV_GUARD_MS,
  );

  it(
    'counts a surrogate pair as four UTF-8 bytes at the input boundary',
    () => {
      // Replacing one ASCII pad with an emoji adds exactly three UTF-8 bytes, but only one UTF-16
      // code unit. A `.length` check would therefore accept the over-limit matrix.
      const atLimit = paddedMatrix(8 * 1024 * 1024 - 3).replace('A', '😀');
      expect(new TextEncoder().encode(atLimit)).toHaveLength(8 * 1024 * 1024);
      expect(parseScenarioCsv(atLimit, csvSchema()).ok).toBe(true);

      const overLimit = paddedMatrix(8 * 1024 * 1024 - 2).replace('A', '😀');
      expect(new TextEncoder().encode(overLimit)).toHaveLength(8 * 1024 * 1024 + 1);
      expect(refusal(overLimit)).toContainEqual(
        expect.objectContaining({ code: 'CSV_BOUNDS', path: '$' }),
      );
    },
    LARGE_CSV_GUARD_MS,
  );

  it(
    'refuses a byte-order mark that pushes the matrix past the input limit',
    () => {
      // The mark is part of the input a caller hands over, so a matrix at the limit plus a mark is
      // over it. Removing the mark before counting would accept three bytes the file carries.
      const atLimit = paddedMatrix(8 * 1024 * 1024);
      expect(refusal(`\uFEFF${atLimit}`)).toContainEqual(
        expect.objectContaining({ code: 'CSV_BOUNDS', path: '$' }),
      );
      expect(parseScenarioCsv(`\uFEFF${paddedMatrix(8 * 1024 * 1024 - 4)}`, csvSchema()).ok).toBe(
        true,
      );
    },
    LARGE_CSV_GUARD_MS,
  );

  it('names the column a ragged row does not state', () => {
    // The width is the row's fact, so the path stays on the row; the detail names the first cell
    // the row is missing, so an author is not left counting commas.
    expect(
      refusal(matrix(['caseId', 'value.f_count', 'expect.rule.r_count'], [['s_1', '1']])),
    ).toContainEqual(
      expect.objectContaining({
        code: 'SCENARIOS_INVALID',
        path: '$.rows[0]',
        detail: expect.stringContaining('the first missing column is `expect.rule.r_count`'),
      }),
    );
    expect(refusal(matrix(['caseId', 'value.f_count'], [['s_1', '1', 'extra']]))).toContainEqual(
      expect.objectContaining({
        code: 'SCENARIOS_INVALID',
        path: '$.rows[0]',
        detail: expect.stringContaining('the first cell past the header'),
      }),
    );
  });

  /** A matrix of `rows` data rows, each stating one assertion. */
  function rowMatrix(rows: number): string {
    return matrix(
      ['caseId', 'expect.rule.r_count'],
      Array.from({ length: rows }, (_unused, index) => [`s${String(index)}`, 'outcome:PASS']),
    );
  }

  it('accepts 1,000 data rows and refuses 1,001', () => {
    expect(parseScenarioCsv(rowMatrix(1_000), csvSchema()).ok).toBe(true);
    expect(refusal(rowMatrix(1_001))).toContainEqual(
      expect.objectContaining({
        code: 'CSV_BOUNDS',
        path: '$.rows',
        detail: expect.stringContaining('1000'),
      }),
    );
  });

  it.each(['\r\n', '""\r\n'])(
    'does not discard the 1,001st empty record written as %j',
    (record) => {
      expect(refusal(`${rowMatrix(1_000)}${record}`)).toContainEqual(
        expect.objectContaining({ code: 'CSV_BOUNDS', path: '$.rows' }),
      );
    },
  );

  it('accepts a 64 KiB cell and refuses a cell one byte larger', () => {
    const cell = (width: number): string => quoted(`"${'A'.repeat(width)}"`);
    const text = (value: string): string =>
      matrix(['caseId', 'value.f_text', 'expect.rule.r_text'], [['s_1', value, 'outcome:PASS']]);
    // The decoded cell is the JSON literal, so `width + 2` is its byte length.
    expect(parseScenarioCsv(text(cell(64 * 1024 - 2)), csvSchema()).ok).toBe(true);
    expect(refusal(text(cell(64 * 1024 - 1)))).toContainEqual(
      expect.objectContaining({ code: 'CSV_BOUNDS', path: "$.rows[0]['value.f_text']" }),
    );
  });

  it('applies the decoded-cell bound to a header cell', () => {
    const header = `caseId,${'x'.repeat(64 * 1024 + 1)},expect.rule.r_count\r\n`;
    expect(refusal(`${header}s_1,,outcome:PASS\r\n`)).toContainEqual(
      expect.objectContaining({
        code: 'CSV_BOUNDS',
        path: '$.header[1]',
        detail: expect.stringContaining('65536'),
      }),
    );
  });

  it('accepts 256 columns and refuses 257', () => {
    const wide = compile(JSON.stringify(wideDocument(255)));
    if (!wide.ok) throw new Error(JSON.stringify(wide.diagnostics));
    const header = (values: number): string[] => [
      'caseId',
      ...Array.from({ length: values }, (_unused, index) => `value.f_${String(index)}`),
      'expect.rule.r_ok',
    ];
    const row = (values: number): string[] => [
      's_1',
      ...Array.from({ length: values }, (_unused, index) => quoted(`"v${String(index)}"`)),
      'outcome:PASS',
    ];
    const accepted = matrix(header(254), [row(254)]);
    expect(accepted.split('\r\n')[0]?.split(',')).toHaveLength(256);
    expect(parseScenarioCsv(accepted, wide.schema).ok).toBe(true);
    expect(refusal(matrix(header(255), [row(255)]), wide.schema)).toContainEqual(
      expect.objectContaining({
        code: 'CSV_BOUNDS',
        path: `$.header[${String(256)}]`,
        detail: expect.stringContaining('256'),
      }),
    );
  });
});

/** A suite over the matrix schema, in the shape the matrix carries exactly. */
function canonicalSuite(scenarios: readonly Scenario[]): ScenarioSuiteDocument {
  return { suiteVersion: 1, defaults: {}, scenarios };
}

/**
 * One scenario stating one value of every scalar kind and every assertion kind a cell states.
 *
 * The assertions are in the exporter's own column order, because the matrix has one column per
 * target and a parsed suite lists them in column order.
 */
function richScenario(
  index: number,
  values: Readonly<Record<string, WireValue>>,
  tier: 'client' | 'server',
): Scenario {
  return {
    scenarioId: `s_${String(index)}`,
    input: { values, ...(tier === 'client' ? { context: { root_count: index } } : {}) },
    env: { tier },
    datasets: [],
    assertions: [
      { kind: 'rule', ruleId: 'r_count', observation: { kind: 'outcome', outcome: 'PASS' } },
      { kind: 'rule', ruleId: 'r_total', observation: { kind: 'value', value: index } },
      {
        kind: 'gateItem',
        ruleId: 'r_gate',
        itemId: 'g_first',
        observation: { kind: 'outcome', outcome: 'FAIL' },
      },
      { kind: 'computed', fieldId: 'f_total', expected: index },
      { kind: 'fieldVisible', fieldId: 'f_flag' },
      { kind: 'fieldHidden', fieldId: 'f_text' },
    ],
  };
}

describe('exporting a scenario matrix', () => {
  it('writes two exports of one suite byte-identically with CRLF endings', () => {
    const suite = canonicalSuite([richScenario(0, { f_count: 3, f_text: 'Ada' }, 'server')]);
    const first = exportScenarioCsv(suite, csvSchema());
    const second = exportScenarioCsv(suite, csvSchema());
    if (!first.ok || !second.ok) throw new Error('the suite is representable');
    expect(first.text).toBe(second.text);
    expect(first.text.endsWith('\r\n')).toBe(true);
    expect(first.text.replaceAll('\r\n', '')).not.toContain('\n');
    expect(first.text.split('\r\n')[0]).toBe(
      'caseId,value.f_count,value.f_text,expect.rule.r_count,expect.rule.r_total,expect.gate.r_gate.g_first,expect.computed.f_total,expect.hidden.f_flag,expect.hidden.f_text',
    );
  });

  it('states the server tier explicitly when another row needs the tier column', () => {
    const suite = canonicalSuite([
      richScenario(0, {}, 'server'),
      { ...richScenario(1, {}, 'client'), input: { values: {} } },
    ]);
    const exported = exportScenarioCsv(suite, csvSchema());
    if (!exported.ok) throw new Error(JSON.stringify(exported.diagnostics));
    expect(exported.text.split('\r\n')[1]).toBe(
      's_0,server,outcome:PASS,value:0,outcome:FAIL,value:0,false,true',
    );
    expect(suiteOf(exported.text)).toEqual(suite);
  });

  it('round-trips a generated suite through the matrix', () => {
    const special = fc.constantFrom(
      '=SUM(A1)',
      '-5',
      '+1',
      '@cmd',
      "it's",
      'Ada',
      '',
      'null',
      '001',
      '"quoted"',
      '\tTab',
      '\rCR',
    );
    const text = fc.oneof(special, fc.string({ unit: 'grapheme', maxLength: 20 }));
    const integer = fc.integer({ min: -1_000_000, max: 1_000_000 });
    const decimal = fc
      .tuple(fc.integer({ min: -100, max: 100 }), fc.integer({ min: 1, max: 9 }))
      .map(([whole, fraction]) => `${String(whole)}.${String(fraction)}`);
    const one = fc.record({
      field: fc.constantFrom('f_text', 'f_flag', 'f_count', 'f_rate', 'f_day', 'f_at'),
      text,
      integer,
      decimal,
      day: fc.constantFrom('2026-01-01', '2024-02-29', '1999-12-31'),
      at: fc.constantFrom('2026-01-01T00:00:00.000Z', '2024-02-29T23:59:59.999Z'),
    });
    fc.assert(
      fc.property(fc.array(one, { minLength: 1, maxLength: 3 }), (entries) => {
        const built = entries.map((entry, index) => {
          const values: Record<string, WireValue> = {};
          if (entry.field === 'f_text') values['f_text'] = entry.text;
          if (entry.field === 'f_flag') values['f_flag'] = index % 2 === 0;
          if (entry.field === 'f_count') values['f_count'] = entry.integer;
          if (entry.field === 'f_rate') values['f_rate'] = entry.decimal;
          if (entry.field === 'f_day') values['f_day'] = entry.day;
          if (entry.field === 'f_at') values['f_at'] = entry.at;
          return richScenario(index, values, index % 2 === 0 ? 'server' : 'client');
        });
        const suite = canonicalSuite(built);
        const exported = exportScenarioCsv(suite, csvSchema());
        if (!exported.ok) throw new Error(JSON.stringify(exported.diagnostics));
        const parsed = parseScenarioCsv(exported.text, csvSchema());
        if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
        expect(parsed.suite).toEqual(suite);
        // The recovered document is the suite the matrix started from, as canonical JSON.
        expect(canonicalizeRestricted(parsed.suite)).toBe(canonicalizeRestricted(suite));
      }),
      { numRuns: 40 },
    );
  });

  it('neutralises a formula lead on a raw numeric cell and removes exactly that prefix', () => {
    const suite = canonicalSuite([richScenario(0, { f_count: -5, f_rate: '-1.25' }, 'server')]);
    const exported = exportScenarioCsv(suite, csvSchema());
    if (!exported.ok) throw new Error(JSON.stringify(exported.diagnostics));
    const row = exported.text.split('\r\n')[1] ?? '';
    expect(row).toContain(",'-5,");
    expect(row).toContain(",'-1.25,");
    const parsed = parseScenarioCsv(exported.text, csvSchema());
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
    expect(parsed.suite.scenarios[0]?.input.values).toEqual({ f_count: -5, f_rate: '-1.25' });
  });

  it('removes the export prefix only from a raw numeric cell', () => {
    const text = matrix(
      ['caseId', 'value.f_text', 'value.f_count', 'expect.rule.r_count'],
      [['s_1', quoted('"\'=1+1"'), "'-5", 'outcome:PASS']],
    );
    expect(suiteOf(text).scenarios[0]?.input.values).toEqual({ f_text: "'=1+1", f_count: -5 });
  });

  it('keeps a text value that begins with a formula lead as its own string', () => {
    for (const value of ['=1+1', '=SUM(A1)', '+1', '@cmd', '\tTab', '\rCR', "'=1+1"]) {
      const suite = canonicalSuite([richScenario(0, { f_text: value }, 'server')]);
      const exported = exportScenarioCsv(suite, csvSchema());
      if (!exported.ok) throw new Error(JSON.stringify(exported.diagnostics));
      const cell = exported.text.split('\r\n')[1]?.split(',')[1] ?? '';
      // The file cell is a CSV-quoted JSON string literal, which a spreadsheet reads as text;
      // its contents are not rewritten, so a leading `'` is the value's own character.
      expect(cell).toBe(quoted(JSON.stringify(value)));
      expect(suiteOf(exported.text).scenarios[0]?.input.values).toEqual({ f_text: value });
    }
  });

  it.each([
    "=cmd|' /C calc'!A0",
    '+1+1',
    '-1+1',
    '@SUM(A1)',
    '\tleading tab',
    '\rleading CR',
    'quote" and \nnewline',
    '<script>alert(1)</script>',
    'non-BMP 😀 𝄞',
    'rtl \u202Eoverride',
  ])('writes %j as a quoted JSON text cell a spreadsheet reads as text', (value) => {
    const suite = canonicalSuite([scenarioOf({ values: { f_text: value } })]);
    const exported = exportScenarioCsv(suite, csvSchema());
    if (!exported.ok) throw new Error(JSON.stringify(exported.diagnostics));
    const [header = '', row = '', ...rest] = exported.text.split('\r\n');
    // A newline inside the value is a JSON escape, not a record break: the file still has one
    // CRLF-terminated row after the header.
    expect(rest).toEqual(['']);
    const column = header.split(',').indexOf('value.f_text');
    expect(column).toBeGreaterThanOrEqual(0);
    const cell = row.split(',')[column] ?? '';
    // A text cell is a JSON string literal (`"…"`), which the CSV writer then quotes again.
    // A spreadsheet decodes the field to a string beginning `"`, so even `=1+1` is text and its
    // own characters are never rewritten.
    expect(cell).toBe(quoted(JSON.stringify(value)));
    expect(cell.startsWith('"""')).toBe(true);
    expect(suiteOf(exported.text).scenarios[0]?.input.values).toEqual({ f_text: value });
  });

  it('quotes a comma so one value cannot add a column', () => {
    const value = 'comma, value';
    const exported = exportScenarioCsv(
      canonicalSuite([scenarioOf({ values: { f_text: value } })]),
      csvSchema(),
    );
    if (!exported.ok) throw new Error(JSON.stringify(exported.diagnostics));
    // The quoted comma stays inside the field: header, one row, and the terminating CRLF.
    expect(exported.text.split('\r\n')).toHaveLength(3);
    expect(suiteOf(exported.text).scenarios[0]?.input.values).toEqual({ f_text: value });
  });

  it.each<{
    readonly name: string;
    readonly suite: ScenarioSuiteDocument;
    readonly detail: string;
  }>([
    {
      name: 'a suite description',
      suite: {
        suiteVersion: 1,
        description: 'named',
        defaults: {},
        scenarios: [richScenario(0, {}, 'server')],
      },
      detail: 'description is not a matrix column',
    },
    {
      name: 'a defaults block',
      suite: {
        suiteVersion: 1,
        defaults: { tier: 'client' },
        scenarios: [richScenario(0, {}, 'server')],
      },
      detail: 'defaults block is not a matrix column',
    },
    {
      name: 'a scenario description',
      suite: canonicalSuite([{ ...richScenario(0, {}, 'server'), description: 'named' }]),
      detail: 'description is not a matrix column',
    },
    {
      name: 'a table exposure',
      suite: canonicalSuite([{ ...richScenario(0, {}, 'server'), datasets: ['t_x'] }]),
      detail: 'table exposure is not a matrix column',
    },
    {
      name: 'an access overlay',
      suite: canonicalSuite([
        {
          ...richScenario(0, {}, 'server'),
          input: {
            values: {},
            overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
          },
        },
      ]),
      detail: 'access overlay is not a matrix column',
    },
    {
      name: 'a readiness assertion',
      suite: canonicalSuite([
        { ...richScenario(0, {}, 'server'), assertions: [{ kind: 'ready', expected: true }] },
      ]),
      detail: '`ready` expectation is not a matrix column',
    },
    {
      name: 'a required-fields list',
      suite: canonicalSuite([
        {
          ...richScenario(0, {}, 'server'),
          assertions: [{ kind: 'fieldRequired', fieldId: 'f_text' }],
        },
      ]),
      detail: '`fieldRequired` expectation is not a matrix column',
    },
    {
      name: 'a row-key assertion',
      suite: canonicalSuite([
        {
          ...richScenario(0, {}, 'server'),
          assertions: [
            {
              kind: 'rule',
              ruleId: 'r_count',
              rowKey: 'a',
              observation: { kind: 'outcome', outcome: 'PASS' },
            },
          ],
        },
      ]),
      detail: 'row-key assertion is not a matrix column',
    },
    {
      name: 'a non-canonical decimal',
      suite: canonicalSuite([richScenario(0, { f_rate: '1.50' }, 'server')]),
      detail: 'canonical decimal text',
    },
    {
      name: 'a money value',
      suite: canonicalSuite([
        richScenario(0, { f_money: { minor: '100', currency: 'AUD', scale: 2 } }, 'server'),
      ]),
      detail: 'money value carries minor units',
    },
    {
      name: 'an explicitly empty context object',
      suite: canonicalSuite([
        { ...richScenario(0, {}, 'server'), input: { values: {}, context: {} } },
      ]),
      detail: 'empty context',
    },
  ])('refuses $name rather than dropping it', ({ suite, detail }) => {
    const exported = exportScenarioCsv(suite, csvSchema());
    if (exported.ok) throw new Error('expected the export to be refused');
    expect(exported.diagnostics).toContainEqual(
      expect.objectContaining({ detail: expect.stringContaining(detail) }),
    );
  });
});

describe('a scenario fact the matrix cannot carry', () => {
  const base = richScenario(0, {}, 'server');
  it.each<{
    readonly name: string;
    readonly scenario: Scenario;
    readonly detail: string;
  }>([
    {
      name: 'a capability list',
      scenario: { ...base, env: { ...base.env, capabilities: ['beta'] } },
      detail: 'capability list is not a matrix column',
    },
    {
      name: 'an access version',
      scenario: { ...base, env: { ...base.env, accessVersion: 1 } },
      detail: 'access version belongs to an access overlay',
    },
    {
      name: 'a lookup port',
      scenario: { ...base, env: { ...base.env, lookup: new MemoryLookupStore([]) } },
      detail: 'lookup store is a run-time port',
    },
    {
      name: 'an access projection',
      scenario: { ...base, input: { values: base.input.values, access: [] } },
      detail: 'access projection is not a matrix column',
    },
    {
      name: 'a redaction',
      scenario: { ...base, input: { ...base.input, redacted: [{ fieldId: 'f_text' }] } },
      detail: 'redaction is not a matrix column',
    },
    {
      name: 'a session write',
      scenario: { ...base, input: { ...base.input, sessionWrites: [{ fieldId: 'f_text' }] } },
      detail: 'session write is not a matrix column',
    },
    {
      name: 'two assertions on one column',
      scenario: {
        ...base,
        assertions: [
          { kind: 'rule', ruleId: 'r_count', observation: { kind: 'outcome', outcome: 'PASS' } },
          { kind: 'rule', ruleId: 'r_count', observation: { kind: 'outcome', outcome: 'FAIL' } },
        ],
      },
      detail: 'share the `expect.rule.r_count` column',
    },
    {
      name: 'a value that is not a wire value',
      scenario: { ...base, input: { values: { f_count: undefined } } },
      detail: 'not a canonical wire value',
    },
    {
      name: 'a value for an undeclared field',
      scenario: { ...base, input: { values: { f_bogus: 1 } } },
      detail: 'declares no field `f_bogus`',
    },
    {
      name: 'an array value',
      scenario: { ...base, input: { values: { f_items: [] } } },
      detail: 'array value is not a scalar cell',
    },
    {
      name: 'a value of the wrong primitive',
      scenario: { ...base, input: { values: { f_count: 'five' } } },
      detail: 'not a canonical `integer`',
    },
    {
      name: 'a context value that is not a wire value',
      scenario: { ...base, input: { ...base.input, context: { root_count: undefined } } },
      detail: 'not a canonical wire value',
    },
    {
      name: 'a context value for an undeclared root',
      scenario: { ...base, input: { ...base.input, context: { root_bogus: 1 } } },
      detail: 'declares no context root `root_bogus`',
    },
    {
      name: 'a money context value',
      scenario: { ...base, input: { ...base.input, context: { root_money: '100' } } },
      detail: 'money value carries minor units',
    },
    {
      name: 'a context value of the wrong primitive',
      scenario: { ...base, input: { ...base.input, context: { root_count: 'many' } } },
      detail: 'not a canonical `integer`',
    },
    {
      name: 'a rule value on a rule that states an outcome',
      scenario: {
        ...base,
        assertions: [{ kind: 'rule', ruleId: 'r_count', observation: { kind: 'value', value: 1 } }],
      },
      detail: 'states an outcome, not a value',
    },
    {
      name: 'a rule value on an item rule',
      scenario: {
        ...base,
        assertions: [
          { kind: 'rule', ruleId: 'r_row_total', observation: { kind: 'value', value: 6 } },
        ],
      },
      detail: 'item rule writes one value per row',
    },
    {
      name: 'a rule value on a money writer',
      scenario: {
        ...base,
        assertions: [
          {
            kind: 'rule',
            ruleId: 'r_fee',
            observation: { kind: 'value', value: { minor: '100', currency: 'AUD', scale: 2 } },
          },
        ],
      },
      detail: 'money value carries minor units',
    },
    {
      name: 'a rule value of the wrong primitive',
      scenario: {
        ...base,
        assertions: [
          { kind: 'rule', ruleId: 'r_total', observation: { kind: 'value', value: 'x' } },
        ],
      },
      detail: 'not a canonical `integer`',
    },
    {
      name: 'a gate item stated as a value',
      scenario: {
        ...base,
        assertions: [
          {
            kind: 'gateItem',
            ruleId: 'r_gate',
            itemId: 'g_first',
            observation: { kind: 'value', value: 1 },
          },
        ],
      },
      detail: 'gate item states an outcome',
    },
    {
      name: 'a computed value for an undeclared field',
      scenario: {
        ...base,
        assertions: [{ kind: 'computed', fieldId: 'f_bogus', expected: 1 }],
      },
      detail: 'declares no field `f_bogus`',
    },
    {
      name: 'a computed money value',
      scenario: {
        ...base,
        assertions: [
          {
            kind: 'computed',
            fieldId: 'f_money',
            expected: { minor: '100', currency: 'AUD', scale: 2 },
          },
        ],
      },
      detail: 'money value carries minor units',
    },
    {
      name: 'a computed value of the wrong primitive',
      scenario: { ...base, assertions: [{ kind: 'computed', fieldId: 'f_total', expected: 'x' }] },
      detail: 'not a canonical `integer`',
    },
  ])('refuses $name rather than dropping it', ({ scenario, detail }) => {
    const exported = exportScenarioCsv(canonicalSuite([scenario]), csvSchema());
    if (exported.ok) throw new Error('expected the export to be refused');
    expect(exported.diagnostics).toContainEqual(
      expect.objectContaining({ detail: expect.stringContaining(detail) }),
    );
  });

  it.each<{
    readonly name: string;
    readonly suite: ScenarioSuiteDocument;
    readonly detail: string;
  }>([
    {
      name: 'an assertion naming an unknown rule',
      suite: canonicalSuite([
        {
          ...richScenario(0, {}, 'server'),
          assertions: [
            {
              kind: 'rule',
              ruleId: 'r_bogus',
              observation: { kind: 'outcome', outcome: 'PASS' },
            },
          ],
        },
      ]),
      detail: 'declares no rule `r_bogus`',
    },
    {
      name: 'two scenarios with one case id',
      suite: canonicalSuite([
        richScenario(0, {}, 'server'),
        richScenario(0, { f_count: 1 }, 'server'),
      ]),
      detail: 'repeats the case id',
    },
    {
      name: 'a scenario with no assertions',
      suite: canonicalSuite([{ ...richScenario(0, {}, 'server'), assertions: [] }]),
      detail: 'states no assertion',
    },
    {
      name: 'an impossible record date',
      suite: canonicalSuite([
        {
          ...richScenario(0, {}, 'server'),
          env: { tier: 'server', recordDate: '2026-02-30' },
        },
      ]),
      detail: 'civil date',
    },
    {
      name: 'a record date only some scenarios state',
      suite: canonicalSuite([
        {
          ...richScenario(0, {}, 'server'),
          env: { tier: 'server', recordDate: '2026-02-28' },
        },
        richScenario(1, {}, 'server'),
      ]),
      detail: 'civil date',
    },
  ])('refuses $name instead of returning a matrix its own reader rejects', ({ suite, detail }) => {
    const exported = exportScenarioCsv(suite, csvSchema());
    expect(exported.ok).toBe(false);
    expect(exported.ok ? [] : exported.diagnostics).toContainEqual(
      expect.objectContaining({ detail: expect.stringContaining(detail) }),
    );
  });

  it('refuses a suite with no scenario rather than writing a headerless file', () => {
    const exported = exportScenarioCsv(
      { suiteVersion: 1, defaults: {}, scenarios: [] },
      csvSchema(),
    );
    expect(exported.ok).toBe(false);
    expect(exported.ok ? [] : exported.diagnostics).toEqual([
      expect.objectContaining({
        path: '$.scenarios',
        detail: 'a matrix states at least one scenario',
      }),
    ]);
  });
});

describe('the empty cell and the reference boundary', () => {
  it('states nothing for an empty context or expectation cell', () => {
    const text = matrix(
      [
        'caseId',
        'context.root_count',
        'expect.gate.r_gate.g_first',
        'expect.computed.f_total',
        'expect.hidden.f_text',
        'expect.rule.r_count',
      ],
      [
        ['s_full', '3', 'outcome:PASS', 'value:8', 'true', ''],
        ['s_sparse', '', '', '', '', 'outcome:PASS'],
      ],
    );
    const suite = suiteOf(text);
    expect(suite.scenarios[0]).toEqual({
      ...scenarioOf({
        context: { root_count: 3 },
        assertions: [
          {
            kind: 'gateItem',
            ruleId: 'r_gate',
            itemId: 'g_first',
            observation: { kind: 'outcome', outcome: 'PASS' },
          },
          { kind: 'computed', fieldId: 'f_total', expected: 8 },
          { kind: 'fieldHidden', fieldId: 'f_text' },
        ],
      }),
      scenarioId: 's_full',
    });
    expect(suite.scenarios[1]?.input.context).toBeUndefined();
    expect(suite.scenarios[1]?.env).toEqual({ tier: 'server' });
    expect(suite.scenarios[1]?.assertions).toEqual([
      { kind: 'rule', ruleId: 'r_count', observation: { kind: 'outcome', outcome: 'PASS' } },
    ]);
  });

  it('hands a reference the artifact cannot answer to the runner’s own check', () => {
    // The adapter cannot know `expect.hidden.` is invalid without a lookup, and the runner's
    // `validateReferences` is the one authority for it: the matrix must not mint a suite the
    // runner would refuse, so the parse reports the runner's own diagnostic.
    const text = matrix(['caseId', 'expect.hidden.f_bogus'], [['s_1', 'true']]);
    expect(refusal(text)).toContainEqual(
      expect.objectContaining({
        code: 'SCENARIOS_INVALID',
        path: '$.scenarios[0]',
        detail: expect.stringContaining('declares no field `f_bogus`'),
      }),
    );
  });
});

describe('a suite the matrix carries exactly', () => {
  it('writes a null value, a record date, a screen outcome and a writer value', () => {
    const suite: ScenarioSuiteDocument = {
      suiteVersion: 1,
      defaults: {},
      scenarios: [
        {
          scenarioId: 's_rich',
          input: { values: { f_count: null, f_items: [] } },
          env: { tier: 'server', recordDate: '2026-05-06' },
          datasets: [],
          assertions: [
            {
              kind: 'rule',
              ruleId: 'r_screen',
              observation: { kind: 'screen', outcome: 'SCREEN_REFER' },
            },
            {
              kind: 'rule',
              ruleId: 'r_row_total',
              observation: { kind: 'value', value: 6 },
            },
          ],
        },
      ],
    };
    const exported = exportScenarioCsv(suite, csvSchema());
    // `f_items` is an array and has no column, so this suite is refused for that fact alone:
    // the point of the case is that the *other* facts are representable, which the next suite
    // proves without it.
    expect(exported.ok).toBe(false);
    expect(exported.ok ? [] : exported.diagnostics).toContainEqual(
      expect.objectContaining({
        detail: expect.stringContaining('array value is not a scalar cell'),
      }),
    );

    const carried: ScenarioSuiteDocument = {
      suiteVersion: 1,
      defaults: {},
      scenarios: [
        {
          scenarioId: 's_rich',
          input: { values: { f_count: null } },
          env: { tier: 'server', recordDate: '2026-05-06' },
          datasets: [],
          assertions: [
            {
              kind: 'rule',
              ruleId: 'r_screen',
              observation: { kind: 'screen', outcome: 'SCREEN_REFER' },
            },
            {
              kind: 'rule',
              ruleId: 'r_total',
              observation: { kind: 'value', value: 6 },
            },
          ],
        },
      ],
    };
    const written = exportScenarioCsv(carried, csvSchema());
    if (!written.ok) throw new Error(JSON.stringify(written.diagnostics));
    expect(written.text.split('\r\n')[0]).toBe(
      'caseId,recordDate,value.f_count,expect.rule.r_screen,expect.rule.r_total',
    );
    expect(written.text.split('\r\n')[1]).toBe(
      's_rich,2026-05-06,null,screen:SCREEN_REFER,value:6',
    );
    expect(suiteOf(written.text)).toEqual(carried);
  });
});

describe('a matrix as a suite the runner executes', () => {
  it('replays a parsed matrix through the same runner a JSON suite uses', () => {
    const text = matrix(
      ['caseId', 'value.f_count', 'value.f_text', 'expect.rule.r_count', 'expect.rule.r_text'],
      [
        ['s_ok', '3', quoted('"Ada"'), 'outcome:PASS', 'outcome:PASS'],
        ['s_unset', '-1', '', 'outcome:FAIL', 'outcome:FAIL'],
      ],
    );
    const report = runScenarioSuite(csvSchema(), suiteOf(text));
    expect(report.status).toBe('passed');
    if (report.status === 'invalid') return;
    expect(report.scenarios.map((entry) => entry.status)).toEqual(['passed', 'passed']);
  });
});
