import { describe, expect, it } from 'vitest';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import type { CompiledDatasetDeclaration } from '@azx-pbc/axiom-compiler';
import {
  canonicalHash,
  canonicalizeRestricted,
  compareCodePoints,
  evaluate,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationInput } from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { LookupPort, LookupTableDocument } from '@azx-pbc/axiom-runtime/lookup';

/**
 * The dataset reachability this language adds, end to end: a multi-key decision table queried
 * by key vector, a set test that names its own date, the version an artifact pins, and the
 * per-pass memo that makes one table read resolve once.
 *
 * Every schema here is compiled from an authored document, so the artifact under evaluation
 * is the one a host ships rather than a hand-built tree.
 */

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

const scoreDocument: LookupTableDocument = {
  tableId: 't_score',
  tableVersion: 7,
  binding: 'behavior',
  kind: 'decision_table',
  hitPolicy: 'COLLECT',
  collectLimit: 10,
  columns: [
    { columnId: 'kind', primitive: 'string', role: 'key' },
    { columnId: 'points', primitive: 'decimal', role: 'output' },
  ],
  rows: [
    { rowId: 'row_a', key: ['a'], outcome: 'PASS', output: { points: '1.5' } },
    { rowId: 'row_b', key: ['a'], outcome: 'PASS', output: { points: '2.5' } },
  ],
};

const codesFirstHalf: LookupTableDocument = {
  tableId: 't_codes',
  tableVersion: 2,
  binding: 'data',
  kind: 'set',
  effectiveFrom: '2026-01-01',
  effectiveTo: '2026-07-01',
  values: ['alpha'],
};

/** A decision table keyed by two columns: the multi-key lookup this language adds. */
const bandDocument: LookupTableDocument = {
  tableId: 't_band',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'decision_table',
  hitPolicy: 'FIRST',
  columns: [
    { columnId: 'region', primitive: 'string', role: 'key' },
    { columnId: 'band', primitive: 'string', role: 'key' },
    { columnId: 'load', primitive: 'integer', role: 'output' },
  ],
  rows: [
    { rowId: 'row_north_a', key: ['north', 'a'], outcome: 'PASS', output: { load: 1 } },
    { rowId: 'row_north_b', key: ['north', 'b'], outcome: 'PASS', output: { load: 2 } },
  ],
};

/** A money-keyed lookup: the scalar union's money arm on the keyed path. */
const feeLookupDocument: LookupTableDocument = {
  tableId: 't_fee_lookup',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'lookup',
  hitPolicy: 'UNIQUE',
  columns: [
    { columnId: 'fee', primitive: 'money', role: 'key' },
    { columnId: 'label', primitive: 'string', role: 'output' },
  ],
  rows: [
    {
      rowId: 'row_standard',
      key: [{ minor: '1050', currency: 'AUD', scale: 2 }],
      output: { label: 'standard' },
    },
  ],
};

const codesSecondHalf: LookupTableDocument = {
  ...codesFirstHalf,
  tableVersion: 3,
  effectiveFrom: '2026-07-01',
  effectiveTo: '2027-01-01',
  values: ['gamma'],
};

function declarationOf(document: LookupTableDocument): CompiledDatasetDeclaration {
  const compiled = compileDataset({ format: 'json', text: JSON.stringify(document) });
  if (!compiled.ok) {
    throw new Error(`the fixture table did not compile: ${compiled.diagnostics[0]?.detail}`);
  }
  return compiled.dataset.declaration;
}

/** A set whose members are money: a scalar the report's `key` must be able to carry. */
const feeDocument: LookupTableDocument = {
  tableId: 't_fee',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'set',
  values: [{ minor: '1050', currency: 'AUD', scale: 2 }],
};

/** The declared tables of the documents below, as the compiler needs them to type-check. */
const declarations = [
  rateDocument,
  scoreDocument,
  codesFirstHalf,
  // Both publications of the same table: a document may pin either, and the pin check matches a
  // supplied declaration at that version.
  codesSecondHalf,
  feeDocument,
  bandDocument,
  feeLookupDocument,
].map(declarationOf);

/** One document whose rules exercise the reachability these cases add. */
function document(
  rules: readonly Record<string, unknown>[],
  pins?: Readonly<Record<string, number>>,
): Record<string, unknown> {
  return {
    schemaId: 'demo_reachability',
    schemaVersion: 5,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_region', primitive: 'string', control: 'text' },
      { fieldId: 'f_code', primitive: 'string', control: 'text' },
      { fieldId: 'f_fee', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
      { fieldId: 'f_photo', primitive: 'media_ref', control: 'media_capture' },
      {
        fieldId: 'f_case',
        primitive: 'record',
        fields: [{ fieldId: 'kind', primitive: 'string', control: 'text' }],
      },
    ],
    datasets: [
      { tableId: 't_rate', tableVersion: pins?.['t_rate'] ?? 3 },
      { tableId: 't_score', tableVersion: 7 },
      { tableId: 't_codes', tableVersion: pins?.['t_codes'] ?? 2 },
      { tableId: 't_fee', tableVersion: 1 },
      { tableId: 't_band', tableVersion: 1 },
      { tableId: 't_fee_lookup', tableVersion: 1 },
    ],
    messages: {
      'validate.rate': { en: 'This region has no published rate on that date.' },
      'validate.points': { en: 'The scorecard found no points.' },
      'validate.code': { en: 'The code is not accepted on this date.' },
      'validate.fee': { en: 'The fee is not one of the published amounts.' },
      'validate.load': { en: 'No load band covers this case.' },
    },
    rules,
  };
}

function validateRule(
  ruleId: string,
  fieldId: string,
  expr: string,
  messageKey: string,
): Record<string, unknown> {
  return {
    ruleId,
    kind: 'validate',
    scope: 'field',
    fieldId,
    severity: 'block',
    evaluateOn: 'client',
    messageKey,
    expr,
  };
}

function compiled(schema: Record<string, unknown>): CompiledSchema {
  const result = compile(JSON.stringify(schema), { datasets: declarations });
  if (!result.ok) {
    throw new Error(
      `the fixture document did not compile: ${result.diagnostics.map((entry) => `${entry.code} ${entry.path} ${entry.detail}`).join('; ')}`,
    );
  }
  return result.schema;
}

function diagnosticsOf(schema: Record<string, unknown>): readonly string[] {
  const result = compile(JSON.stringify(schema), { datasets: declarations });
  return result.ok ? [] : result.diagnostics.map((entry) => `${entry.code} ${entry.path}`);
}

const input: EvaluationInput = { values: { f_region: 'north', f_code: 'a' } };

const store = new MemoryLookupStore([
  rateDocument,
  scoreDocument,
  codesFirstHalf,
  codesSecondHalf,
  feeDocument,
  bandDocument,
  feeLookupDocument,
]);

/** The rate rule's expression: one collected row's money output, summed by minor units. */
const RATE_AT = (date: string): string =>
  `sum(r in lookup(t_rate, [f_region], date "${date}"): money_minor(r.price)) > 1000`;

describe('decide_keys', () => {
  const schema = compiled(
    document([
      validateRule(
        'r_points',
        'f_code',
        'sum(r in decide_keys(t_score, [f_code]): r.points) > 0',
        'validate.points',
      ),
    ]),
  );

  it('queries a multi-key decision table by the key vector', () => {
    const report = evaluate(schema, input, { lookup: store });
    expect(report.rules.find((rule) => rule.ruleId === 'r_points')?.status).toBe('PASS');
    // The query is the key vector, not an input record whose other members nobody named.
    expect(report.lookups).toContainEqual({
      tableId: 't_score',
      tableVersion: 7,
      tableSha256: canonicalHash(scoreDocument),
      key: ['a'],
      hit: true,
      matchedRowId: ['row_a', 'row_b'],
    });
  });

  it('records a miss for a key no decision row carries', () => {
    const report = evaluate(
      schema,
      { values: { ...input.values, f_code: 'z' } },
      { lookup: store },
    );
    expect(report.rules.find((rule) => rule.ruleId === 'r_points')?.status).toBe('FAIL');
    expect(report.lookups).toContainEqual({
      tableId: 't_score',
      tableVersion: 7,
      tableSha256: canonicalHash(scoreDocument),
      key: ['z'],
      hit: false,
      matchedRowId: null,
    });
  });

  it('queries a two-key decision table by the whole key vector in declaration order', () => {
    const schema = compiled(
      document([
        validateRule(
          'r_load',
          'f_code',
          'decide_keys(t_band, [f_region, f_code]) != null',
          'validate.load',
        ),
      ]),
    );
    const found = evaluate(
      schema,
      { values: { ...input.values, f_region: 'north', f_code: 'b' } },
      { lookup: store },
    );
    expect(found.rules.find((rule) => rule.ruleId === 'r_load')?.status).toBe('PASS');
    expect(found.lookups).toContainEqual({
      tableId: 't_band',
      tableVersion: 1,
      tableSha256: canonicalHash(bandDocument),
      key: ['north', 'b'],
      hit: true,
      matchedRowId: 'row_north_b',
    });

    // `north/a` is a row of the same table, so a lookup that matched on a prefix of the
    // vector would find it: the miss states that both columns decided the row.
    const prefixed = evaluate(
      schema,
      { values: { ...input.values, f_region: 'south', f_code: 'a' } },
      { lookup: store },
    );
    expect(prefixed.rules.find((rule) => rule.ruleId === 'r_load')?.status).toBe('UNKNOWN');
    expect(prefixed.lookups).toContainEqual(
      expect.objectContaining({ tableId: 't_band', key: ['south', 'a'], hit: false }),
    );
  });

  it('refuses a lookup table, a wrong key arity and an as-of on a behavior table', () => {
    expect(
      diagnosticsOf(
        document([
          validateRule('r_a', 'f_region', 'decide_keys(t_rate, [f_region])', 'validate.rate'),
        ]),
      ),
    ).toContainEqual(expect.stringContaining('TYPE_MISMATCH'));
    expect(
      diagnosticsOf(
        document([
          validateRule(
            'r_b',
            'f_code',
            'decide_keys(t_score, [f_code, f_code])',
            'validate.points',
          ),
        ]),
      ),
    ).toContainEqual(expect.stringContaining('TYPE_MISMATCH'));
    expect(
      diagnosticsOf(
        document([
          validateRule(
            'r_c',
            'f_code',
            'decide_keys(t_score, [f_code], date "2026-03-01")',
            'validate.points',
          ),
        ]),
      ),
    ).toContainEqual(expect.stringContaining('TYPE_MISMATCH'));
    // A refusal names the operator the author wrote, not the sibling built-in that shares
    // the key check.
    const wrongShape = compile(
      JSON.stringify(
        document([
          validateRule('r_d', 'f_code', 'decide_keys(t_score, f_code)', 'validate.points'),
        ]),
      ),
      { datasets: declarations },
    );
    expect(wrongShape.ok).toBe(false);
    if (wrongShape.ok) return;
    expect(wrongShape.diagnostics.map((entry) => entry.detail)).toContainEqual(
      expect.stringContaining('`decide_keys` requires a list of key values'),
    );
  });
});

describe('in_set with an explicit as-of date', () => {
  // The artifact pins the second half-year publication of `t_codes`, so a call that names
  // the first half's date is answered from that window and refused by the pin, while a call
  // with no date resolves the host record date's window: the two rules asking the same
  // question prove which date the explicit one wins.
  const schema = compiled(
    document(
      [
        validateRule(
          'r_own_date',
          'f_code',
          'in_set(t_codes, f_code, date "2026-03-01")',
          'validate.code',
        ),
        validateRule('r_host_date', 'f_code', 'in_set(t_codes, f_code)', 'validate.code'),
      ],
      { t_codes: 3 },
    ),
  );

  it('prefers the date the call names over the host record date', () => {
    const report = evaluate(
      schema,
      { values: { ...input.values, f_code: 'gamma' } },
      { lookup: store, recordDate: '2026-08-01' },
    );
    const byRule = new Map(report.rules.map((rule) => [rule.ruleId, rule.status]));
    // The host date resolves the pinned publication and finds `gamma`; the date the call
    // names selects the other window, which the artifact never pinned.
    expect(byRule.get('r_host_date')).toBe('PASS');
    expect(byRule.get('r_own_date')).toBe('UNKNOWN');
    expect(report.lookups).toContainEqual({ tableId: 't_codes', reason: 'version_mismatch' });
    expect(report.lookups).toContainEqual(
      expect.objectContaining({
        tableId: 't_codes',
        tableVersion: 3,
        asOfDate: '2026-08-01',
        key: ['gamma'],
        hit: true,
      }),
    );
  });

  it('reports an explicit date outside every window as stale', () => {
    const outside = compiled(
      document([
        validateRule(
          'r_far',
          'f_code',
          'in_set(t_codes, f_code, date "2030-01-01")',
          'validate.code',
        ),
      ]),
    );
    const report = evaluate(outside, input, { lookup: store });
    expect(report.rules.find((rule) => rule.ruleId === 'r_far')?.status).toBe('UNKNOWN');
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'STALE_DATA',
        params: { tableId: 't_codes', reason: 'out_of_range' },
      }),
    );
    expect(report.lookups).toContainEqual({ tableId: 't_codes', reason: 'out_of_range' });
  });

  it('ignores the host record date for a behavior-bound set', () => {
    const behaviorSet: LookupTableDocument = {
      tableId: 't_behavior_codes',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'set',
      values: ['alpha'],
    };
    const result = compile(
      JSON.stringify({
        ...document([
          validateRule('r_set', 'f_code', 'in_set(t_behavior_codes, f_code)', 'validate.code'),
        ]),
        datasets: [{ tableId: 't_behavior_codes', tableVersion: 1 }],
      }),
      { datasets: [declarationOf(behaviorSet)] },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The set value is the input's `f_code`, so this case supplies `alpha`; the record date
    // is far outside every window and must not turn a behavior table stale.
    const report = evaluate(
      result.schema,
      { values: { ...input.values, f_code: 'alpha' } },
      { lookup: new MemoryLookupStore([behaviorSet]), recordDate: '2030-01-01' },
    );
    expect(report.rules.find((rule) => rule.ruleId === 'r_set')?.status).toBe('PASS');
  });

  it('refuses an as-of on a behavior-bound set', () => {
    const behaviorSet: LookupTableDocument = {
      tableId: 't_behavior_codes',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'set',
      values: ['alpha'],
    };
    const result = compile(
      JSON.stringify({
        ...document([
          validateRule(
            'r_set',
            'f_code',
            'in_set(t_behavior_codes, f_code, date "2026-03-01")',
            'validate.code',
          ),
        ]),
        datasets: [{ tableId: 't_behavior_codes', tableVersion: 1 }],
      }),
      { datasets: [declarationOf(behaviorSet)] },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((entry) => entry.code)).toContain('TYPE_MISMATCH');
  });
});

describe('the version an artifact pins', () => {
  /** The same first half-year window, published as version 2 of the same table. */
  const olderRate: LookupTableDocument = { ...rateDocument, tableVersion: 2 };

  it('refuses a store serving an older version than the artifact declares', () => {
    const schema = compiled(
      document([validateRule('r_rate', 'f_region', RATE_AT('2026-03-01'), 'validate.rate')], {
        t_rate: 3,
      }),
    );
    const report = evaluate(schema, input, { lookup: new MemoryLookupStore([olderRate]) });
    expect(report.rules.find((rule) => rule.ruleId === 'r_rate')?.status).toBe('UNKNOWN');
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'STALE_DATA',
        params: { tableId: 't_rate', reason: 'version_mismatch' },
      }),
    );
    expect(report.lookups).toContainEqual({ tableId: 't_rate', reason: 'version_mismatch' });
  });

  it('does not fall back to a newer version either', () => {
    // the artifact was checked against the version it names, so a newer
    // publication is stale until a schema is published against it.
    const schema = compiled(
      document([validateRule('r_rate', 'f_region', RATE_AT('2026-03-01'), 'validate.rate')], {
        t_rate: 3,
      }),
    );
    const report = evaluate(schema, input, {
      lookup: new MemoryLookupStore([{ ...rateDocument, tableVersion: 4 }]),
    });
    expect(report.rules.find((rule) => rule.ruleId === 'r_rate')?.status).toBe('UNKNOWN');
    expect(report.lookups).toContainEqual({ tableId: 't_rate', reason: 'version_mismatch' });
  });

  it('refuses a document that pins one table at two versions', () => {
    // makes an artifact pin one version per named table. Two entries would be
    // two contradictory pins, and resolution could honour only the last one, so the document
    // is refused instead of resolving against a version its author did not choose.
    expect(
      diagnosticsOf({
        ...document([validateRule('r_code', 'f_code', 'in_set(t_codes, f_code)', 'validate.code')]),
        datasets: [
          { tableId: 't_codes', tableVersion: 2 },
          { tableId: 't_codes', tableVersion: 3 },
        ],
      }),
    ).toContainEqual(expect.stringContaining('DUPLICATE_IDENTIFIER $.datasets[1].tableId'));
  });

  it('resolves the version the artifact declares', () => {
    const schema = compiled(
      document([validateRule('r_rate', 'f_region', RATE_AT('2026-03-01'), 'validate.rate')]),
    );
    const report = evaluate(schema, input, { lookup: new MemoryLookupStore([rateDocument]) });
    expect(report.rules.find((rule) => rule.ruleId === 'r_rate')?.status).toBe('PASS');
    expect(report.diagnostics).toEqual([]);
  });
});

describe('the per-pass lookup memo', () => {
  /** A port that counts what reached the store, so one resolution is measurable. */
  function countingPort(inner: LookupPort): { port: LookupPort; calls: string[] } {
    const calls: string[] = [];
    return {
      calls,
      port: {
        contains: (tableId, value, recordDate) => {
          calls.push(`in_set ${tableId} ${String(recordDate)}`);
          return inner.contains(tableId, value, recordDate);
        },
        resolve: (tableId, keys, asOf) => {
          calls.push(`lookup ${tableId} ${canonicalizeRestricted(keys)} ${String(asOf)}`);
          return inner.resolve(tableId, keys, asOf);
        },
        decide: (tableId, inputs, asOf) => {
          calls.push(`decide ${tableId} ${String(asOf)}`);
          return inner.decide(tableId, inputs, asOf);
        },
        decideKeys: (tableId, keys, asOf) => {
          calls.push(`decide_keys ${tableId} ${canonicalizeRestricted(keys)} ${String(asOf)}`);
          return inner.decideKeys(tableId, keys, asOf);
        },
      },
    };
  }

  const schema = compiled(
    document([
      validateRule('r_rate_a', 'f_region', RATE_AT('2026-03-01'), 'validate.rate'),
      validateRule('r_rate_b', 'f_region', RATE_AT('2026-03-01'), 'validate.rate'),
    ]),
  );

  it('resolves one identical call once and repeats the store answer', () => {
    const inner = new MemoryLookupStore([rateDocument]);
    const { port, calls } = countingPort(inner);
    const report = evaluate(schema, input, { lookup: port });
    expect(calls).toEqual(['lookup t_rate ["north"] 2026-03-01']);
    // A memo is only sound when it answers what the store would have: same statuses, same
    // recorded provenance.
    const direct = evaluate(schema, input, { lookup: inner });
    expect(report.rules.map((rule) => rule.status)).toEqual(
      direct.rules.map((rule) => rule.status),
    );
    expect(report.lookups).toEqual(direct.lookups);
    // One fact, one entry: the second rule read the same row of the same table version, so
    // the artifact states it once.
    expect(report.lookups).toHaveLength(1);
  });

  it('does not memoize across passes', () => {
    const inner = new MemoryLookupStore([rateDocument]);
    const { port, calls } = countingPort(inner);
    evaluate(schema, input, { lookup: port });
    evaluate(schema, input, { lookup: port });
    expect(calls).toEqual([
      'lookup t_rate ["north"] 2026-03-01',
      'lookup t_rate ["north"] 2026-03-01',
    ]);
  });

  it('keeps a different date a different call', () => {
    const twoDates = compiled(
      document([
        validateRule('r_one', 'f_region', RATE_AT('2026-03-01'), 'validate.rate'),
        validateRule('r_two', 'f_region', RATE_AT('2026-04-01'), 'validate.rate'),
      ]),
    );
    const { port, calls } = countingPort(new MemoryLookupStore([rateDocument]));
    evaluate(twoDates, input, { lookup: port });
    expect(calls).toEqual([
      'lookup t_rate ["north"] 2026-03-01',
      'lookup t_rate ["north"] 2026-04-01',
    ]);
  });

  it('memoizes a set test and a key-vector decision the same way it memoizes a lookup', () => {
    // The memo is per `(operation, table, key/inputs, asOf)`, so every dataset built-in gets
    // one store round trip per distinct question, not only `lookup`.
    const schema = compiled(
      document(
        [
          validateRule('r_set_a', 'f_code', 'in_set(t_codes, f_code)', 'validate.code'),
          validateRule('r_set_b', 'f_code', 'in_set(t_codes, f_code)', 'validate.code'),
          validateRule(
            'r_keys_a',
            'f_code',
            'len(decide_keys(t_score, [f_code])) >= 0',
            'validate.points',
          ),
          validateRule(
            'r_keys_b',
            'f_code',
            'len(decide_keys(t_score, [f_code])) >= 0',
            'validate.points',
          ),
          validateRule(
            'r_inputs_a',
            'f_code',
            'len(decide_keys(t_score, [f_case.kind])) >= 0',
            'validate.points',
          ),
          validateRule(
            'r_inputs_b',
            'f_code',
            'len(decide_keys(t_score, [f_case.kind])) >= 0',
            'validate.points',
          ),
        ],
        { t_codes: 3 },
      ),
    );
    const { port, calls } = countingPort(store);
    const report = evaluate(
      schema,
      { values: { ...input.values, f_code: 'gamma', f_case: { kind: 'a' } } },
      { lookup: port, recordDate: '2026-08-01' },
    );
    expect(calls).toEqual([
      'in_set t_codes 2026-08-01',
      'decide_keys t_score ["gamma"] undefined',
      'decide_keys t_score ["a"] undefined',
    ]);
    // Every rule read the same three answers, and the report states them once each.
    expect(report.lookups).toHaveLength(3);
    expect(report.rules.map((rule) => rule.status)).not.toContain('ENGINE_ERROR');
  });
});

describe('the value a set test is asked about/', () => {
  const fee = { minor: '1050', currency: 'AUD', scale: 2 };

  const codesSchema = compiled(
    document([validateRule('r_code', 'f_code', 'in_set(t_codes, f_code)', 'validate.code')], {
      t_codes: 3,
    }),
  );

  it('answers an empty value as undetermined without asking the store', () => {
    // `null` is the empty value, so the membership question has no operand
    // to ask. Answering `false` would decide on an empty field, and asking the store would
    // record a key (`[null]`) the report contract does not admit.
    const report = evaluate(
      codesSchema,
      { values: { ...input.values, f_code: null } },
      { lookup: store, recordDate: '2026-08-01' },
    );
    expect(report.rules.find((rule) => rule.ruleId === 'r_code')?.status).toBe('UNKNOWN');
    expect(report.lookups).toEqual([]);
    expect(report.diagnostics).toEqual([]);
  });

  it('records a money member as the one-entry key a scalar set produces', () => {
    const schema = compiled(
      document([validateRule('r_fee', 'f_fee', 'in_set(t_fee, f_fee)', 'validate.fee')]),
    );
    const hit = evaluate(schema, { values: { ...input.values, f_fee: fee } }, { lookup: store });
    expect(hit.rules.find((rule) => rule.ruleId === 'r_fee')?.status).toBe('PASS');
    expect(hit.lookups).toContainEqual(
      expect.objectContaining({ tableId: 't_fee', key: [fee], hit: true, matchedRowId: null }),
    );

    const other = { minor: '9999', currency: 'AUD', scale: 2 };
    const miss = evaluate(schema, { values: { ...input.values, f_fee: other } }, { lookup: store });
    expect(miss.rules.find((rule) => rule.ruleId === 'r_fee')?.status).toBe('FAIL');
    expect(miss.lookups).toContainEqual(
      expect.objectContaining({ tableId: 't_fee', key: [other], hit: false }),
    );
  });

  it('refuses a value no set can hold instead of keying the store with it', () => {
    // A set holds dataset scalars (`dataset.v1.json` `$defs/scalar`), so a `media_ref` is
    // never a member: the call is a type error rather than a resolved entry whose `key` the
    // published report contract refuses.
    expect(
      diagnosticsOf(
        document(
          [validateRule('r_photo', 'f_photo', 'in_set(t_codes, f_photo)', 'validate.code')],
          { t_codes: 3 },
        ),
      ),
    ).toContainEqual(expect.stringContaining('TYPE_MISMATCH $.rules[0].expr'));
  });

  it('accepts a scalar operand whose domain the checker reaches through a binder', () => {
    // The refusal above must not refuse the domains a set does hold: a list-literal binder is
    // a `string` even though no field declaration names it.
    expect(
      diagnosticsOf(
        document(
          [
            validateRule(
              'r_any',
              'f_code',
              'any(x in ["alpha", "beta"]: in_set(t_codes, x))',
              'validate.code',
            ),
          ],
          { t_codes: 3 },
        ),
      ),
    ).toEqual([]);
  });
});

describe('the money arm of a key vector', () => {
  const fee = { minor: '1050', currency: 'AUD', scale: 2 };

  it('keys a lookup with the money value and records it as the row key', () => {
    // The scalar guard on the key path (`keyValues`) must admit money, which is a member of
    // the dataset scalar union and of the report's `key` union, not a record.
    const schema = compiled(
      document([
        validateRule('r_fee', 'f_fee', 'lookup(t_fee_lookup, [f_fee]) != null', 'validate.fee'),
      ]),
    );
    const report = evaluate(schema, { values: { ...input.values, f_fee: fee } }, { lookup: store });
    expect(report.rules.find((rule) => rule.ruleId === 'r_fee')?.status).toBe('PASS');
    expect(report.lookups).toContainEqual({
      tableId: 't_fee_lookup',
      tableVersion: 1,
      tableSha256: canonicalHash(feeLookupDocument),
      key: [fee],
      hit: true,
      matchedRowId: 'row_standard',
    });
  });
});

describe('the provenance order', () => {
  const rate = validateRule('r_rate', 'f_region', RATE_AT('2026-03-01'), 'validate.rate');
  const code = validateRule('r_code', 'f_code', 'in_set(t_codes, f_code)', 'validate.code');
  const forward = compiled(document([rate, code], { t_codes: 3 }));
  const reverse = compiled(document([code, rate], { t_codes: 3 }));
  const values: EvaluationInput = {
    values: { ...input.values, f_region: 'north', f_code: 'gamma' },
  };

  it('sorts the entries by their canonical text, not by which rule resolved first', () => {
    const first = evaluate(forward, values, { lookup: store, recordDate: '2026-08-01' });
    const second = evaluate(reverse, values, { lookup: store, recordDate: '2026-08-01' });
    // One artifact states each fact once in one order, so the array a report carries cannot
    // depend on rule declaration order.
    expect(first.lookups).toEqual(second.lookups);
    const texts = first.lookups.map((entry) => canonicalizeRestricted(entry));
    expect(texts).toEqual([...texts].sort(compareCodePoints));
    expect(texts.length).toBeGreaterThan(1);
  });
});
