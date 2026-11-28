import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Validator } from '@cfworker/json-schema';
import type { Schema } from '@cfworker/json-schema';
import { describe, expect, it } from 'vitest';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import {
  canonicalizeRestricted,
  DIAGNOSTICS,
  evaluate,
  gateItemsOf,
  parseRestrictedJson,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { LookupTableDocument } from '@azx-pbc/axiom-runtime/lookup';

/**
 * The report a real evaluation produces against the published report contract:
 * the provenance shape a lookup hit, a lookup miss, a set test and a stale table produce is
 * validated against `spec/metaschema/report.v1.json` itself rather than against a fixture.
 *
 * The compiler emits the artifact and the runtime evaluates it, so this is the end of the chain
 * a host sees: authored document, compiled artifact, evaluated report, published contract.
 */

const repoRoot = path.resolve(import.meta.dirname, '../../../..');

const rateDocument: LookupTableDocument = {
  tableId: 't_rate',
  tableVersion: 3,
  binding: 'data',
  kind: 'lookup',
  hitPolicy: 'COLLECT',
  collectLimit: 10,
  effectiveFrom: '2026-01-01',
  effectiveTo: '2026-07-01',
  columns: [
    { columnId: 'region', primitive: 'string', role: 'key' },
    { columnId: 'price', primitive: 'money', role: 'output' },
  ],
  rows: [
    {
      rowId: 'row_north',
      key: ['north'],
      output: { price: { minor: '1050', currency: 'AUD', scale: 2 } },
    },
  ],
};

const codes: LookupTableDocument = {
  tableId: 't_codes',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'set',
  values: ['alpha', 'beta'],
};
/**
 * A set of money members, so the published contract is asked to carry a key that is not text.
 */
const fee = { minor: '1050', currency: 'AUD', scale: 2 };
const fees: LookupTableDocument = {
  tableId: 't_fee',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'set',
  values: [fee],
};

const document = {
  schemaId: 'demo_report_contract',
  schemaVersion: 4,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_region', primitive: 'string', control: 'text' },
    { fieldId: 'f_code', primitive: 'string', control: 'text' },
    { fieldId: 'f_fee', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
  ],
  datasets: [
    { tableId: 't_rate', tableVersion: 3 },
    { tableId: 't_codes', tableVersion: 1 },
    { tableId: 't_fee', tableVersion: 1 },
  ],
  messages: {
    'validate.rate': { en: 'This region has no published rate on that date.' },
    'validate.code': { en: 'The code is not accepted.' },
    'validate.fee': { en: 'The fee is not one of the published amounts.' },
  },
  rules: [
    {
      ruleId: 'r_rate',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_region',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.rate',
      expr: 'sum(r in lookup(t_rate, [f_region], date "2026-03-01"): money_minor(r.price)) > 1000',
    },
    {
      ruleId: 'r_code',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_code',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.code',
      expr: 'in_set(t_codes, f_code)',
    },
    {
      ruleId: 'r_fee',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_fee',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.fee',
      expr: 'in_set(t_fee, f_fee)',
    },
  ],
} as const;

function compiledDocument() {
  const declarations = [rateDocument, codes, fees].map((table) => {
    const compiled = compileDataset({ format: 'json', text: JSON.stringify(table) });
    if (!compiled.ok) throw new Error('the fixture table did not compile');
    return compiled.dataset.declaration;
  });
  const result = compile(JSON.stringify(document), { datasets: declarations });
  if (!result.ok) {
    throw new Error(result.diagnostics.map((entry) => `${entry.code} ${entry.detail}`).join('; '));
  }
  return result.schema;
}

const reportValidator = new Validator(
  parseRestrictedJson(
    readFileSync(path.join(repoRoot, 'spec/metaschema/report.v1.json'), 'utf8'),
  ) as Schema,
  '2020-12',
  false,
);

describe('the published report contract', () => {
  it('accepts a report whose provenance covers a hit, a miss, a set test and a stale table', () => {
    const report = evaluate(
      compiledDocument(),
      {
        values: {
          // `south` is a key the table does not hold: a resolved miss.
          f_region: 'south',
          // `alpha` is in the set: an `in_set` hit.
          f_code: 'alpha',
          // `fee` is in the money set: an `in_set` hit whose key is not text.
          f_fee: fee,
        },
      },
      // The store holds no `t_rate` at all, so the lookup records a stale entry beside the
      // sets' resolved ones.
      { lookup: new MemoryLookupStore([codes, fees]) },
    );
    const result = reportValidator.validate(report);
    expect(result.valid, JSON.stringify(result.errors)).toBe(true);
    expect(report.lookups).toContainEqual(
      expect.objectContaining({ tableId: 't_rate', reason: 'missing_table' }),
    );
    expect(report.lookups).toContainEqual(
      expect.objectContaining({
        tableId: 't_codes',
        key: ['alpha'],
        hit: true,
        matchedRowId: null,
      }),
    );
    // `report.v1.json` `lookupProvenance.key` is the dataset scalar union, so a money member
    // must be expressible: the contract once admitted only text and integers.
    expect(report.lookups).toContainEqual(
      expect.objectContaining({ tableId: 't_fee', key: [fee], hit: true, matchedRowId: null }),
    );
  });

  it('carries the alternatives a failing rule offers, and refuses a member it does not state', () => {
    // One evaluation cannot produce every shape the contract admits — all five operation kinds,
    // two alternatives and the disabled arm — so the member is stated whole on a real report here.
    // The contract has to admit the shape a producer writes and refuse the members it does not;
    // the runtime emits the member for a failing `validate` rule (`rule-suggestions.test.ts`).
    const schema = compiledOrThrow({
      schemaId: 's_rule_suggestion_report',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_ram',
          primitive: 'string',
          control: 'select',
          options: [{ code: 'r64', labelKey: 'm.r64' }],
        },
        {
          fieldId: 'f_rows',
          primitive: 'array',
          control: 'tags',
          items: { primitive: 'string' },
          rowKey: { mode: 'assigned' },
        },
      ],
      messages: { 'm.ram': { en: 'This memory is not available.' }, 'm.r64': { en: '64 GB' } },
      rules: [
        {
          ruleId: 'r_ram',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_ram',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.ram',
          expr: 'f_ram == "r64"',
        },
      ],
    });
    const report = evaluate(schema, { values: { f_ram: 'r128' } }, {});
    const withSuggestion = {
      ...report,
      rules: report.rules.map((entry) =>
        entry.ruleId === 'r_ram'
          ? {
              ...entry,
              suggestions: [
                {
                  labelKey: 'rule.r_ram.suggestion.use_64_gb',
                  operations: [
                    { kind: 'value', ref: { fieldId: 'f_ram' }, value: 'r64' },
                    { kind: 'null', ref: { fieldId: 'f_ram', rowKey: 1 } },
                    { kind: 'remove', ref: { fieldId: 'f_ram' } },
                    { kind: 'append', fieldId: 'f_rows', row: { key: 'a' } },
                    { kind: 'removeRow', fieldId: 'f_rows', rowKey: 1 },
                  ],
                },
                {
                  labelKey: 'rule.r_ram.suggestion.keep',
                  operations: [{ kind: 'removeRow', fieldId: 'f_rows', rowKey: 'a' }],
                  disabledReason: 'read_only',
                },
              ],
            }
          : entry,
      ),
    };
    const accepted = reportValidator.validate(withSuggestion);
    expect(accepted.errors, JSON.stringify(accepted.errors)).toEqual([]);
    expect(accepted.valid).toBe(true);

    const unknownResultMember = {
      ...withSuggestion,
      rules: withSuggestion.rules.map((entry) =>
        entry.ruleId === 'r_ram' ? { ...entry, advice: 'Use 64 GB' } : entry,
      ),
    };
    expect(reportValidator.validate(unknownResultMember).valid).toBe(false);

    // A member the alternative itself does not state, and an operation arm the contract does not
    // enumerate, are both refused: the nested definitions are closed as the result is.
    const unknownSuggestionMember = {
      ...withSuggestion,
      rules: withSuggestion.rules.map((entry) =>
        entry.ruleId === 'r_ram'
          ? {
              ...entry,
              suggestions: [
                {
                  labelKey: 'm.one',
                  operations: [{ kind: 'remove', ref: { fieldId: 'f_ram' } }],
                  advice: 'x',
                },
              ],
            }
          : entry,
      ),
    };
    expect(reportValidator.validate(unknownSuggestionMember).valid).toBe(false);
    const unknownOperation = {
      ...withSuggestion,
      rules: withSuggestion.rules.map((entry) =>
        entry.ruleId === 'r_ram'
          ? {
              ...entry,
              suggestions: [
                { labelKey: 'm.one', operations: [{ kind: 'clear', ref: { fieldId: 'f_ram' } }] },
              ],
            }
          : entry,
      ),
    };
    expect(reportValidator.validate(unknownOperation).valid).toBe(false);
    // The symbol `current` is the compiled artifact's spelling of a row; a report states the key
    // it resolved to, so the symbolic form is refused here.
    const symbolicRow = {
      ...withSuggestion,
      rules: withSuggestion.rules.map((entry) =>
        entry.ruleId === 'r_ram'
          ? {
              ...entry,
              suggestions: [
                {
                  labelKey: 'm.one',
                  operations: [{ kind: 'removeRow', fieldId: 'f_rows', rowKey: 'current' }],
                },
              ],
            }
          : entry,
      ),
    };
    expect(reportValidator.validate(symbolicRow).valid).toBe(false);

    // `current` is symbolic in every operation reference, not only in removeRow. A report that
    // carried it for a value, null or remove write would send the host to a literal row named
    // `current` instead of the row the rule judged.
    for (const kind of ['value', 'null', 'remove'] as const) {
      const symbolicRef = {
        ...withSuggestion,
        rules: withSuggestion.rules.map((entry) =>
          entry.ruleId === 'r_ram'
            ? {
                ...entry,
                suggestions: [
                  {
                    labelKey: 'm.one',
                    operations: [
                      {
                        kind,
                        ref: { fieldId: 'f_ram', rowKey: 'current' },
                        ...(kind === 'value' ? { value: 'r64' } : {}),
                      },
                    ],
                  },
                ],
              }
            : entry,
        ),
      };
      expect(reportValidator.validate(symbolicRef).valid, kind).toBe(false);
    }
  });

  it('binds `suggestions` to a failing `validate` result', () => {
    const schema = compiledOrThrow({
      schemaId: 's_rule_suggestion_binding',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_ram', primitive: 'string', control: 'text' }],
      messages: { 'm.ram': { en: 'This memory is not available.' } },
      rules: [
        {
          ruleId: 'r_ram',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_ram',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.ram',
          expr: 'f_ram == "r64"',
        },
      ],
    });
    const report = evaluate(schema, { values: { f_ram: 'r128' } }, {});
    const failing = report.rules[0];
    if (failing === undefined) throw new Error('the fixture produced no rule result');

    /** The report with the result's kind, status and suggestions stated as the case needs. */
    const stated = (kind: string, status: string) => ({
      ...report,
      rules: [
        {
          ...failing,
          kind,
          status,
          suggestions: [
            {
              labelKey: 'm.ram',
              operations: [{ kind: 'value', ref: { fieldId: 'f_ram' }, value: 'r64' }],
            },
          ],
        },
      ],
    });

    const accepted = reportValidator.validate(stated('validate', 'FAIL'));
    expect(accepted.errors, JSON.stringify(accepted.errors)).toEqual([]);
    expect(accepted.valid).toBe(true);

    // An alternative is offered for a decided failure, so a PASS offers none.
    const passing = reportValidator.validate(stated('validate', 'PASS'));
    expect(passing.valid).toBe(false);
    expect(passing.errors).toContainEqual(
      expect.objectContaining({ instanceLocation: '#/rules/0/status', keyword: 'const' }),
    );

    // A kind that states a branch rather than a verdict has no failure to clear.
    const branch = reportValidator.validate(stated('visible', 'FAIL'));
    expect(branch.valid).toBe(false);
    expect(branch.errors).toContainEqual(
      expect.objectContaining({ instanceLocation: '#/rules/0/kind', keyword: 'const' }),
    );
  });

  it('refuses the reserved symbol `current` where a report names a resolved row key', () => {
    const schema = compiledOrThrow({
      schemaId: 's_reserved_row_key_report',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_ram', primitive: 'string', control: 'text' }],
      messages: { 'm.ram': { en: 'This memory is not available.' } },
      rules: [
        {
          ruleId: 'r_ram',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_ram',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.ram',
          expr: 'f_ram == "r64"',
        },
      ],
    });
    const report = evaluate(schema, { values: { f_ram: 'r128' } }, {});
    const result = report.rules[0];
    if (result === undefined) throw new Error('the fixture produced no rule result');
    // The compiled artifact may state the symbolic row; a report states the key it resolved to.
    const symbolic = { ...report, rules: [{ ...result, rowKey: 'current' }] };
    const refused = reportValidator.validate(symbolic);
    expect(refused.valid).toBe(false);
    expect(refused.errors).toContainEqual(
      expect.objectContaining({ instanceLocation: '#/rules/0/rowKey', keyword: 'not' }),
    );
  });

  it('accepts a resolved miss with a null matched row id', () => {
    const store = new MemoryLookupStore([rateDocument, codes, fees]);
    const declarations = [rateDocument, codes, fees].map((table) => {
      const compiled = compileDataset({ format: 'json', text: JSON.stringify(table) });
      if (!compiled.ok) throw new Error('the fixture table did not compile');
      return compiled.dataset.declaration;
    });
    const result = compile(JSON.stringify(document), { datasets: declarations });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const report = evaluate(
      result.schema,
      { values: { f_region: 'south', f_code: 'zeta', f_fee: fee } },
      { lookup: store },
    );
    expect(reportValidator.validate(report).valid).toBe(true);
    const miss = report.lookups.find(
      (entry) => 'tableVersion' in entry && entry.tableId === 't_rate',
    );
    expect(miss).toMatchObject({
      tableId: 't_rate',
      tableVersion: 3,
      key: ['south'],
      hit: false,
      matchedRowId: null,
      asOfDate: '2026-03-01',
    });
    expect(miss !== undefined && 'tableSha256' in miss ? miss.tableSha256 : '').toMatch(
      /^[0-9a-f]{64}$/,
    );
    expect(report.lookups).toContainEqual(
      expect.objectContaining({ tableId: 't_codes', key: ['zeta'], hit: false }),
    );
  });

  it('accepts a stale entry for a version the store does not serve', () => {
    // The artifact pins `t_rate` at version 3 and the store holds version 4, so a later gate
    // hash binding this report must be able to rely on the `version_mismatch`
    // reason being part of the published contract.
    const otherVersion = { ...rateDocument, tableVersion: 4 };
    // Compiled against the declaration the document pins; the *store* below serves version 4, so
    // the mismatch is the runtime's to state. Compiling with the wrong declaration is refused now.
    const declarations = [rateDocument, codes, fees].map((table) => {
      const compiled = compileDataset({ format: 'json', text: JSON.stringify(table) });
      if (!compiled.ok) throw new Error('the fixture table did not compile');
      return compiled.dataset.declaration;
    });
    const result = compile(JSON.stringify(document), { datasets: declarations });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const report = evaluate(
      result.schema,
      { values: { f_region: 'north', f_code: 'alpha', f_fee: fee } },
      { lookup: new MemoryLookupStore([otherVersion, codes, fees]) },
    );
    expect(reportValidator.validate(report).valid).toBe(true);
    expect(report.lookups).toContainEqual({ tableId: 't_rate', reason: 'version_mismatch' });
  });

  it('carries a timeslot through a rule value and stays inside the published contract', () => {
    // `timeslot` is a wire primitive, so a rule's `value` may be one: a compute that carries
    // the chosen slot into a summary field is the ordinary shape. The report's own union was
    // widened for it, so a report nobody can validate would be a contract with no producer.
    const slot = {
      slotId: 'slot_0900',
      localDate: '2026-11-20',
      start: '2026-11-20T09:00:00.000Z',
      end: '2026-11-20T10:00:00.000Z',
    };
    const result = compile(
      JSON.stringify({
        schemaId: 's_timeslot_report',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          { fieldId: 'f_slot', primitive: 'timeslot', control: 'timeslot' },
          { fieldId: 'f_chosen', primitive: 'timeslot', control: 'timeslot' },
        ],
        rules: [
          {
            ruleId: 'r_chosen',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_chosen',
            evaluateOn: 'client',
            expr: 'f_slot',
          },
        ],
      }),
    );
    if (!result.ok) {
      throw new Error(
        result.diagnostics.map((entry) => `${entry.code} ${entry.detail}`).join('; '),
      );
    }
    const report = evaluate(result.schema, { values: { f_slot: slot } }, {});
    expect(report.rules.find((entry) => entry.ruleId === 'r_chosen')?.value).toEqual(slot);
    const validated = reportValidator.validate(report);
    expect(validated.errors, JSON.stringify(validated.errors)).toEqual([]);
    expect(validated.valid).toBe(true);
  });
});

/** Compiles an authored document, failing the test with the compiler's own diagnostics. */
function compiledOrThrow(authored: unknown) {
  const result = compile(JSON.stringify(authored));
  if (!result.ok) {
    throw new Error(result.diagnostics.map((entry) => `${entry.code} ${entry.detail}`).join('; '));
  }
  return result.schema;
}

describe('the report keys every gate and screen by its rule id', () => {
  const shapeDocument = {
    schemaId: 'demo_multi_section',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
    ],
    messages: {
      'gate.closeout': { en: 'The close-out gate is not satisfied.' },
      'gate.item': { en: 'The check did not pass.' },
      'screen.eligibility': { en: 'The record is sent for review.' },
      'validate.amount': { en: 'The amount is not positive.' },
    },
    primaryGateId: 'r_gate',
    primaryScreenId: 'r_screen',
    rules: [
      {
        ruleId: 'r_amount',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_amount',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.amount',
        expr: 'f_amount > 0',
      },
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'gate.closeout',
        expr: 'f_flag',
        gate: {
          hard: false,
          items: [{ itemId: 'g_amount', expr: 'rule_ok("r_amount")', messageKey: 'gate.item' }],
        },
      },
      {
        ruleId: 'r_screen',
        kind: 'screen',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'screen.eligibility',
        expr: 'f_amount > 100',
        referWhen: 'f_flag',
        // An authored reason is a report value, so the emitted report proves the reason shape
        // against the published contract rather than only against the compiler that built it.
        reasons: [{ code: 'REVIEW_ELIGIBILITY', messageKey: 'screen.eligibility', when: 'f_flag' }],
      },
    ],
  } as const;

  it('keys the sections by the rule id and reports the designated primary', () => {
    const report = evaluate(
      compiledOrThrow(shapeDocument),
      { values: { f_amount: '5', f_flag: true } },
      {},
    );
    const validated = reportValidator.validate(report);
    expect(validated.errors, JSON.stringify(validated.errors)).toEqual([]);
    expect(validated.valid).toBe(true);

    // No singular mirror exists: the key is the identity and a second copy could disagree.
    expect(Object.hasOwn(report, 'gate')).toBe(false);
    expect(Object.hasOwn(report, 'screen')).toBe(false);
    expect(Object.keys(report.gates ?? {})).toEqual(['r_gate']);
    expect(Object.keys(report.screens ?? {})).toEqual(['r_screen']);
    expect(report.primaryGateId).toBe('r_gate');
    expect(report.primaryScreenId).toBe('r_screen');

    // The item folds a rule, so its result names that rule without repeating the gate id.
    expect(gateItemsOf(report.gates?.['r_gate'])).toEqual([
      {
        itemId: 'g_amount',
        ruleId: 'r_amount',
        status: 'PASS',
        messageKey: 'gate.item',
      },
    ]);
  });

  it('emits neither section nor a primary when the schema declares none', () => {
    const report = evaluate(
      compiledOrThrow({
        schemaId: 'demo_no_sections',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' }],
      }),
      { values: {} },
      {},
    );
    expect(Object.hasOwn(report, 'gates')).toBe(false);
    expect(Object.hasOwn(report, 'screens')).toBe(false);
    expect(Object.hasOwn(report, 'primaryGateId')).toBe(false);
    expect(Object.hasOwn(report, 'primaryScreenId')).toBe(false);
    expect(Object.hasOwn(report, 'reportVersion')).toBe(false);
  });
});

describe('the screen fold', () => {
  const screenDocument = {
    schemaId: 'demo_screen_fold',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' }],
    messages: {
      'screen.pass': { en: 'The record is eligible.' },
      'screen.fail': { en: 'The record is not eligible.' },
    },
    primaryScreenId: 'r_pass_base',
    rules: [
      {
        ruleId: 'r_pass_base',
        kind: 'screen',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'screen.pass',
        expr: 'true',
        referWhen: 'true',
      },
      {
        ruleId: 'r_fail_base',
        kind: 'screen',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'screen.fail',
        expr: 'false',
        referWhen: 'true',
      },
    ],
  } as const;

  function statusOf(ruleId: string) {
    return evaluate(compiledOrThrow(screenDocument), { values: {} }, {}).rules.find(
      (entry) => entry.ruleId === ruleId,
    )?.status;
  }

  it('reports a passing base that refers as SCREEN_REFER and a FAIL rule', () => {
    const report = evaluate(compiledOrThrow(screenDocument), { values: {} }, {});
    expect(report.screens?.['r_pass_base']?.outcome).toBe('SCREEN_REFER');
    expect(report.rules.find((entry) => entry.ruleId === 'r_pass_base')?.status).toBe('FAIL');
    expect(report.status).toBe('FAIL');
  });

  it('keeps a failing base as SCREEN_FAIL when the record also refers', () => {
    expect(
      evaluate(compiledOrThrow(screenDocument), { values: {} }, {}).screens?.['r_fail_base']
        ?.outcome,
    ).toBe('SCREEN_FAIL');
    expect(statusOf('r_fail_base')).toBe('FAIL');
  });
});

describe('the report status fold', () => {
  it('folds a block diagnostic from a warning rule into UNKNOWN', () => {
    const absent: LookupTableDocument = {
      tableId: 't_missing',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'name', primitive: 'string', role: 'key' },
        { columnId: 'band', primitive: 'integer', role: 'output' },
      ],
      rows: [{ rowId: 'row_one', key: ['x'], output: { band: 1 } }],
    };
    const declaration = compileDataset({ format: 'json', text: JSON.stringify(absent) });
    if (!declaration.ok) throw new Error('the absent table did not compile');
    const authored = {
      schemaId: 'demo_diagnostic_fold',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_value', primitive: 'string', control: 'text' }],
      datasets: [{ tableId: 't_missing', tableVersion: 1 }],
      messages: {
        'validate.stale': { en: 'The amount could not be checked against the table.' },
      },
      rules: [
        {
          ruleId: 'r_stale',
          kind: 'validate',
          scope: 'record',
          severity: 'warn',
          evaluateOn: 'client',
          messageKey: 'validate.stale',
          expr: 'lookup(t_missing, [f_value]) != null',
        },
      ],
    };
    const result = compile(JSON.stringify(authored), {
      datasets: [declaration.dataset.declaration],
    });
    if (!result.ok) {
      throw new Error(
        result.diagnostics.map((entry) => `${entry.code} ${entry.detail}`).join('; '),
      );
    }
    // The artifact declares the table but the host installs no store, which is the missing
    // table a block `STALE_DATA` reports.
    const report = evaluate(result.schema, { values: { f_value: 'x' } }, {});
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'STALE_DATA', severity: 'block' })]),
    );
    // The rule is only a warning, so the rule fold alone would say PASS; the diagnostic is
    // evidence the record could not be checked and keeps the report from claiming it was.
    expect(report.status).toBe('UNKNOWN');
  });
});

describe('a hidden value excluded from the report', () => {
  const names: LookupTableDocument = {
    tableId: 't_names',
    tableVersion: 1,
    binding: 'behavior',
    kind: 'lookup',
    hitPolicy: 'UNIQUE',
    columns: [
      { columnId: 'name', primitive: 'string', role: 'key' },
      { columnId: 'band', primitive: 'integer', role: 'output' },
    ],
    rows: [{ rowId: 'row_poodle', key: ['Poodle'], output: { band: 3 } }],
  };

  const document = {
    schemaId: 'demo_disclosure',
    schemaVersion: 1,
    exprVersion: 1,
    onHide: 'exclude',
    fields: [
      { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
    ],
    datasets: [{ tableId: 't_names', tableVersion: 1 }],
    messages: {
      'validate.note': { en: 'The note is {secret}.' },
      'validate.lookup': { en: 'The note is not a known name.' },
    },
    rules: [
      {
        ruleId: 'r_show',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_note',
        evaluateOn: 'client',
        expr: 'f_flag',
      },
      {
        ruleId: 'r_params',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_note',
        severity: 'warn',
        evaluateOn: 'client',
        messageKey: 'validate.note',
        expr: 'true',
        params: { secret: 'f_note' },
      },
      {
        ruleId: 'r_lookup',
        kind: 'validate',
        scope: 'record',
        severity: 'warn',
        evaluateOn: 'client',
        messageKey: 'validate.lookup',
        expr: 'lookup(t_names, [f_note]) != null',
      },
    ],
  } as const;

  function reportForPoodle() {
    const declaration = compileDataset({
      format: 'json',
      text: JSON.stringify(names),
    });
    if (!declaration.ok) throw new Error('the names table did not compile');
    const result = compile(JSON.stringify(document), {
      datasets: [declaration.dataset.declaration],
    });
    if (!result.ok) {
      throw new Error(
        result.diagnostics.map((entry) => `${entry.code} ${entry.detail}`).join('; '),
      );
    }
    return evaluate(
      result.schema,
      { values: { f_flag: false, f_note: 'Poodle' } },
      { lookup: new MemoryLookupStore([names]) },
    );
  }

  it('never quotes the excluded value in a parameter or a lookup key', () => {
    const report = reportForPoodle();
    expect(canonicalizeRestricted(report)).not.toContain('Poodle');
    // The parameter list is payload, so it is omitted whole rather than partially redacted.
    expect(report.rules.find((entry) => entry.ruleId === 'r_params')?.params).toBeUndefined();
    // A lookup key the report must withhold is a question it cannot ask: the rule is undecided
    // and no provenance entry records the hidden value.
    expect(report.rules.find((entry) => entry.ruleId === 'r_lookup')?.status).toBe('UNKNOWN');
    expect(report.lookups).toEqual([]);
  });

  it('keeps the value readable by a rule while it is hidden', () => {
    // Hiding is a presentation decision, never a restriction on the language.
    const report = reportForPoodle();
    expect(report.rules.find((entry) => entry.ruleId === 'r_show')?.status).toBe('FAIL');
    expect(report.access).toContainEqual({ fieldId: 'f_note', access: 'read_only' });
    expect(canonicalizeRestricted(report)).not.toContain('Poodle');
  });
});

describe('the report fixture', () => {
  it('states each diagnostic severity the runtime catalogue declares', () => {
    const catalogue = new Map<string, string>(
      DIAGNOSTICS.map((entry) => [entry.code, entry.severity]),
    );
    const fixture = parseRestrictedJson(
      readFileSync(path.join(repoRoot, 'spec/metaschema/fixtures/report.rich.json'), 'utf8'),
    );
    if (typeof fixture !== 'object' || fixture === null) {
      throw new Error('the report fixture is not an object');
    }
    const diagnostics = (fixture as { readonly diagnostics?: readonly unknown[] }).diagnostics;
    if (!Array.isArray(diagnostics)) throw new Error('the report fixture holds no diagnostics');
    for (const entry of diagnostics) {
      if (typeof entry !== 'object' || entry === null) throw new Error('a diagnostic is no object');
      const code = (entry as { readonly code?: unknown }).code;
      const severity = (entry as { readonly severity?: unknown }).severity;
      if (typeof code !== 'string') throw new Error('a diagnostic states no code');
      expect({ code, severity }).toEqual({ code, severity: catalogue.get(code) });
    }
  });
});
