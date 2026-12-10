import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { CompileOptions } from '@azx-pbc/axiom-compiler';
import {
  AxiomError,
  canonicalHashOwned,
  createEngine,
  evaluate,
  explain,
  exportSubmission,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CallOperator,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  EvaluationReport,
  ExprNode,
  LookupPort,
  PreOverrideDefaultEvidence,
  RuleExplanation,
} from '@azx-pbc/axiom-runtime';

/**
 * Opt-in pre-override `defaultCompute` evidence on `explain()`.
 *
 * When a `defaultCompute`'s companion field is active (`RULES-2.1.8`) the writer keeps the
 * stored value and never evaluates the default expression. `includePreOverrideDefaults` asks
 * the explanation channel to evaluate that expression on an isolate and report what the default
 * would have produced, without letting those reads reach the sealed report or its hash.
 */

const OPEN: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };

function path(value: string): ExprNode {
  return { kind: 'path', path: value };
}

function int(value: number): ExprNode {
  return { kind: 'literal', domain: 'integer', value };
}

function text(value: string): ExprNode {
  return { kind: 'literal', domain: 'string', value };
}

function call(op: CallOperator, args: readonly ExprNode[]): ExprNode {
  return { kind: 'call', op, args };
}

function countingMembershipPort(onRead: () => void): LookupPort {
  return {
    contains: (tableId, value) => {
      onRead();
      return {
        outcome: 'MEMBER',
        table: { tableId, tableVersion: 1, tableSha256: 'a'.repeat(64) },
        key: [value],
      };
    },
    resolve: () => {
      throw new Error('unused');
    },
    decide: () => {
      throw new Error('unused');
    },
    decideKeys: () => {
      throw new Error('unused');
    },
  };
}

const NULL_LITERAL: ExprNode = { kind: 'literal', domain: 'null', value: null };

function artifact(
  fields: readonly CompiledField[],
  rules: readonly CompiledRule[],
): CompiledSchema {
  return { schemaId: 'pre_override_default', schemaVersion: 1, exprVersion: 1, fields, rules };
}

/**
 * The artifact one authored document compiles to.
 *
 * A case that turns on the writer order has to be an artifact the toolchain produces: a fixture
 * spelled by hand can assert behaviour no compiled document reaches.
 */
function compiledDocument(document: unknown, options?: CompileOptions): CompiledSchema {
  const compiled = compile(JSON.stringify(document), options);
  if (!compiled.ok) {
    throw new Error(`the document did not compile: ${JSON.stringify(compiled.diagnostics)}`);
  }
  return compiled.schema;
}

function defaultRule(
  ruleId: string,
  targetFieldId: string,
  overrideFieldId: string,
  expr: ExprNode,
): CompiledRule {
  return {
    ruleId,
    kind: 'defaultCompute',
    scope: 'field',
    fieldId: targetFieldId,
    overrideFieldId,
    evaluateOn: 'client',
    expr,
  };
}

function visibleRule(ruleId: string, fieldId: string, value: boolean): CompiledRule {
  return {
    ruleId,
    kind: 'visible',
    scope: 'field',
    fieldId,
    evaluateOn: 'client',
    expr: { kind: 'literal', domain: 'boolean', value },
  };
}

function itemDefaultRule(
  ruleId: string,
  fieldId: string,
  targetFieldId: string,
  overrideFieldId: string,
  expr: ExprNode,
): CompiledRule {
  return {
    ruleId,
    kind: 'defaultCompute',
    scope: 'item',
    fieldId,
    targetFieldId,
    overrideFieldId,
    evaluateOn: 'client',
    expr,
  };
}

const BASE_FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_base', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_override', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_other', primitive: 'string', control: 'text' },
];

/** A field-scoped default of `f_base * 2`, overridden by `f_override`. */
const FIELD_ARTIFACT = artifact(BASE_FIELDS, [
  defaultRule('r_total', 'f_total', 'f_override', call('*', [path('f_base'), int(2)])),
]);

function overriddenInput(): EvaluationInput {
  return { values: { f_base: 10, f_total: 77, f_override: true }, overlay: OPEN };
}

/** A field the disclosure cases can withhold, mask or redact without changing the record. */
const SECRET_FIELDS: readonly CompiledField[] = [
  ...BASE_FIELDS,
  { fieldId: 'f_secret', primitive: 'integer', control: 'integer' },
];

const SECRET_VALUES = { f_base: 10, f_total: 77, f_secret: 5, f_override: true };

/** A default of the secret field's value, overridden by `f_override`. */
function secretArtifact(expr: ExprNode): CompiledSchema {
  return artifact(SECRET_FIELDS, [defaultRule('r_total', 'f_total', 'f_override', expr)]);
}

function ruleEntryOf(
  explanation: { readonly rules: readonly RuleExplanation[] },
  ruleId: string,
  rowKey?: string | number,
): RuleExplanation {
  const rule = explanation.rules.find(
    (entry) => entry.ruleId === ruleId && (rowKey === undefined || entry.rowKey === rowKey),
  );
  expect(rule).toBeDefined();
  if (rule === undefined) {
    throw new Error(
      `expected rule ${ruleId}${rowKey === undefined ? '' : ` (${String(rowKey)})`} in explanation`,
    );
  }
  return rule;
}

function explanationOfRule(
  explanation: { readonly rules: readonly RuleExplanation[] },
  ruleId: string,
  rowKey?: string | number,
): PreOverrideDefaultEvidence | undefined {
  return ruleEntryOf(explanation, ruleId, rowKey).preOverrideDefault;
}

function valueOfRule(report: EvaluationReport, ruleId: string): unknown {
  return report.rules.find((result) => result.ruleId === ruleId)?.value;
}

describe('an explanation that does not opt in', () => {
  it('omits pre-override evidence and never evaluates the overridden default', () => {
    let reads = 0;
    const port = countingMembershipPort(() => {
      reads += 1;
    });
    const lookupDefault = artifact(
      [...BASE_FIELDS, { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' }],
      [
        defaultRule(
          'r_flag',
          'f_flag',
          'f_override',
          call('in_set', [path('t_codes'), text('alpha')]),
        ),
      ],
    );
    const input: EvaluationInput = {
      values: { f_total: 77, f_override: true },
      overlay: OPEN,
    };

    const plain = explain(lookupDefault, input, { lookup: port });
    const explicitOff = explain(
      lookupDefault,
      input,
      { lookup: port },
      {
        includePreOverrideDefaults: false,
      },
    );
    for (const explanation of [plain, explicitOff]) {
      const rule = ruleEntryOf(explanation, 'r_flag');
      expect(Object.hasOwn(rule, 'preOverrideDefault')).toBe(false);
      expect(explanation.lookups).toEqual([]);
    }
    expect(reads).toBe(0);
    expect(plain.reportHash).toBe(evaluate(lookupDefault, input).reportHash);
  });

  it('leaves the sealed report and its hash unchanged when the opt-in is on', () => {
    const input = overriddenInput();
    const sealed = evaluate(FIELD_ARTIFACT, input);
    const withEvidence = explain(FIELD_ARTIFACT, input, {}, { includePreOverrideDefaults: true });
    const without = explain(FIELD_ARTIFACT, input);

    expect(withEvidence.reportHash).toBe(sealed.reportHash);
    expect(withEvidence.reportHash).toBe(without.reportHash);
    const sealedRule = sealed.rules.find((entry) => entry.ruleId === 'r_total');
    expect(sealedRule).toBeDefined();
    if (sealedRule === undefined) throw new Error('expected r_total in sealed report');
    expect(Object.hasOwn(sealedRule, 'preOverrideDefault')).toBe(false);
    expect(explanationOfRule(withEvidence, 'r_total')?.overridden).toBe(true);
  });
});

describe('field-scoped pre-override evidence', () => {
  it('states the value the default would have produced and its canonical digest', () => {
    const input = overriddenInput();
    const explanation = explain(FIELD_ARTIFACT, input, {}, { includePreOverrideDefaults: true });
    const evidence = explanationOfRule(explanation, 'r_total');

    expect(evidence).toEqual({
      ruleId: 'r_total',
      targetFieldId: 'f_total',
      overrideFieldId: 'f_override',
      overridden: true,
      outcome: 'value',
      value: 20,
      canonicalDigest: canonicalHashOwned(20),
    });
    // The oracle: the same schema with the companion inactive computes the reported value.
    const inactive = evaluate(FIELD_ARTIFACT, { values: { f_base: 10 }, overlay: OPEN });
    expect(evidence?.outcome === 'value' ? evidence.value : undefined).toBe(
      valueOfRule(inactive, 'r_total'),
    );
    // The sealed report still states the stored value the override kept.
    expect(valueOfRule(evaluate(FIELD_ARTIFACT, input), 'r_total')).toBe(77);
  });

  it('omits evidence while the companion is absent or null', () => {
    for (const values of [
      { f_base: 10, f_total: 77 },
      { f_base: 10, f_total: 77, f_override: null },
    ]) {
      const explanation = explain(
        FIELD_ARTIFACT,
        { values, overlay: OPEN },
        {},
        {
          includePreOverrideDefaults: true,
        },
      );
      const rule = ruleEntryOf(explanation, 'r_total');
      expect(Object.hasOwn(rule, 'preOverrideDefault')).toBe(false);
    }
  });

  it('omits evidence on a plain compute rule with no override companion', () => {
    const computed = artifact(BASE_FIELDS, [
      {
        ruleId: 'r_compute',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total',
        evaluateOn: 'client',
        expr: call('*', [path('f_base'), int(3)]),
      },
    ]);
    const explanation = explain(
      computed,
      overriddenInput(),
      {},
      {
        includePreOverrideDefaults: true,
      },
    );
    const rule = ruleEntryOf(explanation, 'r_compute');
    expect(Object.hasOwn(rule, 'preOverrideDefault')).toBe(false);
    expect(valueOfRule(evaluate(computed, overriddenInput()), 'r_compute')).toBe(30);
  });

  it('states a decided null with the canonical digest of null', () => {
    const nullDefault = artifact(BASE_FIELDS, [
      defaultRule('r_total', 'f_total', 'f_override', NULL_LITERAL),
    ]);
    const evidence = explanationOfRule(
      explain(nullDefault, overriddenInput(), {}, { includePreOverrideDefaults: true }),
      'r_total',
    );
    expect(evidence).toEqual({
      ruleId: 'r_total',
      targetFieldId: 'f_total',
      overrideFieldId: 'f_override',
      overridden: true,
      outcome: 'value',
      value: null,
      canonicalDigest: canonicalHashOwned(null),
    });
  });

  it('renders and hashes the value against the target declaration', () => {
    const schema = artifact(
      [...BASE_FIELDS, { fieldId: 'f_decimal', primitive: 'decimal', control: 'decimal' }],
      [defaultRule('r_decimal', 'f_decimal', 'f_override', int(2))],
    );
    const input: EvaluationInput = {
      values: { f_total: 77, f_override: true },
      overlay: OPEN,
    };
    const evidence = explanationOfRule(
      explain(schema, input, {}, { includePreOverrideDefaults: true }),
      'r_decimal',
    );
    expect(evidence).toMatchObject({ outcome: 'value', value: '2' });
    expect(evidence?.outcome === 'value' ? evidence.canonicalDigest : undefined).toBe(
      canonicalHashOwned('2'),
    );
    const inactive = evaluate(schema, { values: {}, overlay: OPEN });
    expect(evidence?.outcome === 'value' ? evidence.value : undefined).toBe(
      valueOfRule(inactive, 'r_decimal'),
    );
  });

  it('states an absent read as undetermined', () => {
    const absentDefault = artifact(BASE_FIELDS, [
      defaultRule('r_total', 'f_total', 'f_override', path('f_other')),
    ]);
    expect(
      explanationOfRule(
        explain(absentDefault, overriddenInput(), {}, { includePreOverrideDefaults: true }),
        'r_total',
      ),
    ).toMatchObject({ outcome: 'undetermined', status: 'UNKNOWN', reason: 'absent' });
  });

  it('states an UNKNOWN sentinel a computed writer produced', () => {
    const schema = artifact(
      [...BASE_FIELDS, { fieldId: 'f_gap', primitive: 'integer', control: 'integer' }],
      [
        // A writer whose input is absent owns its target with the `UNKNOWN` sentinel.
        {
          ruleId: 'r_gap',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_gap',
          evaluateOn: 'client',
          expr: path('f_missing'),
        },
        defaultRule('r_total', 'f_total', 'f_override', path('f_gap')),
      ],
    );
    expect(
      explanationOfRule(
        explain(schema, overriddenInput(), {}, { includePreOverrideDefaults: true }),
        'r_total',
      ),
    ).toMatchObject({ outcome: 'undetermined', status: 'UNKNOWN', reason: 'sentinel' });
  });

  it('reads a decided dependency from the forked computed overlay', () => {
    const schema = artifact(
      [...BASE_FIELDS, { fieldId: 'f_gap', primitive: 'integer', control: 'integer' }],
      [
        {
          ruleId: 'r_gap',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_gap',
          evaluateOn: 'client',
          expr: call('*', [path('f_base'), int(3)]),
        },
        defaultRule('r_total', 'f_total', 'f_override', call('+', [path('f_gap'), int(1)])),
      ],
    );
    const evidence = explanationOfRule(
      explain(schema, overriddenInput(), {}, { includePreOverrideDefaults: true }),
      'r_total',
    );
    expect(evidence).toMatchObject({ outcome: 'value', value: 31 });
    const inactive = evaluate(schema, { values: { f_base: 10 }, overlay: OPEN });
    expect(evidence?.outcome === 'value' ? evidence.value : undefined).toBe(
      valueOfRule(inactive, 'r_total'),
    );
  });

  it('matches the inactive companion while writer preparation fails relevance open', () => {
    const schema = artifact(BASE_FIELDS, [
      defaultRule('r_total', 'f_total', 'f_override', {
        kind: 'if',
        args: [call('is_relevant', [path('f_other')]), int(20), int(0)],
      }),
      visibleRule('r_hide_other', 'f_other', false),
    ]);
    const input = overriddenInput();
    const evidence = explanationOfRule(
      explain(schema, input, {}, { includePreOverrideDefaults: true }),
      'r_total',
    );
    const inactive = evaluate(schema, {
      values: { f_base: 10, f_total: 77, f_other: 'stored' },
      overlay: OPEN,
    });

    expect(valueOfRule(inactive, 'r_total')).toBe(20);
    expect(evidence).toMatchObject({ outcome: 'value', value: 20 });
  });

  it("reads the stored target as the default expression's own base value", () => {
    const schema = artifact(BASE_FIELDS, [
      defaultRule('r_total', 'f_total', 'f_override', call('+', [path('f_total'), int(1)])),
    ]);
    expect(
      explanationOfRule(
        explain(schema, overriddenInput(), {}, { includePreOverrideDefaults: true }),
        'r_total',
      ),
    ).toMatchObject({ outcome: 'value', value: 78 });
  });

  it('states a DEFERRED sentinel a server-tier writer left on the client', () => {
    const schema = artifact(
      [...BASE_FIELDS, { fieldId: 'f_gap', primitive: 'integer', control: 'integer' }],
      [
        {
          ruleId: 'r_server',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_gap',
          evaluateOn: 'server',
          expr: int(5),
        },
        defaultRule('r_total', 'f_total', 'f_override', path('f_gap')),
      ],
    );
    const evidence = explanationOfRule(
      explain(schema, overriddenInput(), {}, { includePreOverrideDefaults: true }),
      'r_total',
    );
    expect(evidence).toMatchObject({
      outcome: 'undetermined',
      status: 'DEFERRED',
      reason: 'sentinel',
    });
  });

  it('states a runtime refusal by its diagnostic code', () => {
    const schema = artifact(BASE_FIELDS, [
      defaultRule('r_total', 'f_total', 'f_override', call('/', [int(1), int(0)])),
    ]);
    expect(
      explanationOfRule(
        explain(schema, overriddenInput(), {}, { includePreOverrideDefaults: true }),
        'r_total',
      ),
    ).toMatchObject({
      outcome: 'undetermined',
      status: 'UNKNOWN',
      reason: 'error',
      code: 'ENGINE_ERROR',
    });
  });

  it('states a cost refusal by COST_BUDGET_EXCEEDED', () => {
    const oversized = call('sum', [
      { kind: 'list', items: Array.from({ length: 10_001 }, () => int(1)) },
    ]);
    const schema = artifact(BASE_FIELDS, [
      defaultRule('r_total', 'f_total', 'f_override', oversized),
    ]);
    expect(
      explanationOfRule(
        explain(schema, overriddenInput(), {}, { includePreOverrideDefaults: true }),
        'r_total',
      ),
    ).toMatchObject({
      outcome: 'undetermined',
      status: 'UNKNOWN',
      reason: 'error',
      code: 'COST_BUDGET_EXCEEDED',
    });
  });

  it('rethrows a host port refusal that is not a runtime refusal', () => {
    const boom = new Error('store offline');
    const port: LookupPort = {
      contains: () => {
        throw boom;
      },
      resolve: () => {
        throw boom;
      },
      decide: () => {
        throw boom;
      },
      decideKeys: () => {
        throw boom;
      },
    };
    const schema = artifact(
      [...BASE_FIELDS, { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' }],
      [
        defaultRule(
          'r_flag',
          'f_flag',
          'f_override',
          call('in_set', [path('t_codes'), text('alpha')]),
        ),
      ],
    );
    const input: EvaluationInput = { values: { f_total: 77, f_override: true }, overlay: OPEN };
    expect(() =>
      explain(schema, input, { lookup: port }, { includePreOverrideDefaults: true }),
    ).toThrow(boom);
    // Without the opt-in the default expression is never evaluated, so the port is never read.
    expect(() => explain(schema, input, { lookup: port })).not.toThrow();
  });

  it('omits evidence for a hand-built rule that names no field', () => {
    const targetless: CompiledRule = {
      ruleId: 'r_targetless',
      kind: 'defaultCompute',
      scope: 'field',
      overrideFieldId: 'f_override',
      evaluateOn: 'client',
      expr: int(3),
    };
    const schema = artifact(BASE_FIELDS, [targetless]);
    const explanation = explain(
      schema,
      overriddenInput(),
      {},
      {
        includePreOverrideDefaults: true,
      },
    );
    const rule = ruleEntryOf(explanation, 'r_targetless');
    expect(rule.overridden).toBe(true);
    expect(Object.hasOwn(rule, 'preOverrideDefault')).toBe(false);
  });
});

/** One natural-key array of rows with a quantity, a line total and a per-row override flag. */
const ROW_FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_line', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
    ],
  },
];

/** `$it.f_qty * 10 + $i`, so one expression names the row value and its index. */
const ITEM_EXPR: ExprNode = call('+', [call('*', [path('$it.f_qty'), int(10)]), path('$i')]);

const ITEM_ARTIFACT = artifact(ROW_FIELDS, [
  itemDefaultRule('r_line', 'f_rows', 'f_line', 'f_flag', ITEM_EXPR),
]);

function rowsInput(
  rows: readonly Readonly<Record<string, unknown>>[],
  overlay = OPEN,
): EvaluationInput {
  return { values: { f_rows: rows }, overlay };
}

describe('item-scoped pre-override evidence', () => {
  it('binds $it and $i for the row it explains', () => {
    const explanation = explain(
      ITEM_ARTIFACT,
      rowsInput([
        { f_key: 'a', f_qty: 2, f_line: 999, f_flag: true },
        { f_key: 'b', f_qty: 3, f_line: 999 },
      ]),
      {},
      { includePreOverrideDefaults: true },
    );

    expect(explanationOfRule(explanation, 'r_line', 'a')).toEqual({
      ruleId: 'r_line',
      targetFieldId: 'f_line',
      overrideFieldId: 'f_flag',
      rowKey: 'a',
      overridden: true,
      outcome: 'value',
      // $it.f_qty (2) * 10 + $i (0)
      value: 20,
      canonicalDigest: canonicalHashOwned(20),
    });
    // The sibling row was never overridden, so it has no evidence of a default it displaced.
    expect(explanationOfRule(explanation, 'r_line', 'b')).toBeUndefined();
    // The oracle: without the companion the default applies, and it produces the same row value.
    const inactive = evaluate(ITEM_ARTIFACT, rowsInput([{ f_key: 'a', f_qty: 2, f_line: 999 }]));
    expect(explanationOfRule(explanation, 'r_line', 'a')).toMatchObject({
      value: valueOfRule(inactive, 'r_line'),
    });
    // The overridden row still reports the stored value.
    expect(
      evaluate(
        ITEM_ARTIFACT,
        rowsInput([{ f_key: 'a', f_qty: 2, f_line: 999, f_flag: true }]),
      ).rules.map((result) => [result.rowKey, result.value]),
    ).toEqual([['a', 999]]);
  });

  it.each<[string, ExprNode, readonly [number, number]]>([
    [
      '$prev',
      { kind: 'if', args: [call('present', [path('$prev')]), path('$prev.f_qty'), int(0)] },
      [0, 2],
    ],
    [
      '$next',
      { kind: 'if', args: [call('present', [path('$next')]), path('$next.f_qty'), int(0)] },
      [3, 0],
    ],
  ])('reads %s from the row it was bound to', (_binder, expr, expected) => {
    const neighbour = artifact(ROW_FIELDS, [
      itemDefaultRule('r_line', 'f_rows', 'f_line', 'f_flag', expr),
    ]);
    const explanation = explain(
      neighbour,
      rowsInput([
        { f_key: 'a', f_qty: 2, f_line: 999, f_flag: true },
        { f_key: 'b', f_qty: 3, f_line: 999, f_flag: true },
      ]),
      {},
      { includePreOverrideDefaults: true },
    );
    expect(
      explanation.rules
        .filter((rule) => rule.ruleId === 'r_line')
        .map((rule) => [rule.rowKey, rule.preOverrideDefault]),
    ).toEqual([
      [
        'a',
        {
          ruleId: 'r_line',
          targetFieldId: 'f_line',
          overrideFieldId: 'f_flag',
          rowKey: 'a',
          overridden: true,
          outcome: 'value',
          value: expected[0],
          canonicalDigest: canonicalHashOwned(expected[0]),
        },
      ],
      [
        'b',
        {
          ruleId: 'r_line',
          targetFieldId: 'f_line',
          overrideFieldId: 'f_flag',
          rowKey: 'b',
          overridden: true,
          outcome: 'value',
          value: expected[1],
          canonicalDigest: canonicalHashOwned(expected[1]),
        },
      ],
    ]);
  });

  it('reports each overridden row against its own value', () => {
    const explanation = explain(
      ITEM_ARTIFACT,
      rowsInput([
        { f_key: 'a', f_qty: 2, f_line: 999, f_flag: true },
        { f_key: 'b', f_qty: 3, f_line: 999, f_flag: true },
        { f_key: 'c', f_qty: 4, f_line: 999 },
      ]),
      {},
      { includePreOverrideDefaults: true },
    );
    const rows = explanation.rules
      .filter((rule) => rule.ruleId === 'r_line')
      .map((rule) => [rule.rowKey, rule.preOverrideDefault]);
    expect(rows).toEqual([
      [
        'a',
        {
          ruleId: 'r_line',
          targetFieldId: 'f_line',
          overrideFieldId: 'f_flag',
          rowKey: 'a',
          overridden: true,
          outcome: 'value',
          // $it.f_qty (2) * 10 + $i (0)
          value: 20,
          canonicalDigest: canonicalHashOwned(20),
        },
      ],
      [
        'b',
        {
          ruleId: 'r_line',
          targetFieldId: 'f_line',
          overrideFieldId: 'f_flag',
          rowKey: 'b',
          overridden: true,
          outcome: 'value',
          // $it.f_qty (3) * 10 + $i (1)
          value: 31,
          canonicalDigest: canonicalHashOwned(31),
        },
      ],
      ['c', undefined],
    ]);
  });

  it('shares completed visibility across rows of an item default', () => {
    let reads = 0;
    const port = countingMembershipPort(() => {
      reads += 1;
    });
    const fields: readonly CompiledField[] = [
      ...ROW_FIELDS.map((field) => ({
        ...field,
        fields: [
          ...(field.fields ?? []),
          {
            fieldId: 'f_score',
            primitive: 'integer',
            control: 'integer',
          } satisfies CompiledField,
        ],
      })),
      {
        fieldId: 'f_secret',
        primitive: 'integer',
        control: 'integer',
        onHide: 'exclude',
      },
    ];
    const schema = artifact(fields, [
      itemDefaultRule('r_line', 'f_rows', 'f_line', 'f_flag', int(20)),
      {
        ruleId: 'r_score',
        kind: 'compute',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_score',
        evaluateOn: 'client',
        expr: {
          kind: 'if',
          args: [call('in_set', [path('t_codes'), path('$it.f_key')]), path('$it.f_qty'), int(0)],
        },
      },
      visibleRule('r_hide_secret', 'f_secret', false),
    ]);
    const rows = ['a', 'b', 'c'].map((key, index) => ({
      f_key: key,
      f_qty: index + 1,
      f_line: 999,
      f_flag: true,
    }));
    const explanation = explain(
      schema,
      { values: { f_rows: rows, f_secret: 5 }, overlay: OPEN },
      { lookup: port },
      { includePreOverrideDefaults: true },
    );
    // One main writer pass and one completed visibility pass, not another pass per evidence row.
    expect(reads).toBe(6);
    expect(
      explanation.rules
        .filter((rule) => rule.ruleId === 'r_line')
        .map((rule) => rule.preOverrideDefault),
    ).toEqual(rows.map(() => expect.objectContaining({ outcome: 'value', value: 20 })));
  });

  it('names an assigned row by the host manifest', () => {
    const assigned = artifact(
      [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [
            { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_line', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
          ],
        },
      ],
      [
        itemDefaultRule(
          'r_line',
          'f_rows',
          'f_line',
          'f_flag',
          call('*', [path('$it.f_qty'), int(7)]),
        ),
      ],
    );
    const explanation = explain(
      assigned,
      { values: { f_rows: [{ f_qty: 2, f_line: 999, f_flag: true }] }, overlay: OPEN },
      {},
      {
        includePreOverrideDefaults: true,
        identity: new Map([['f_rows', ['row-1']]]),
      },
    );
    expect(explanationOfRule(explanation, 'r_line', 'row-1')).toMatchObject({
      rowKey: 'row-1',
      outcome: 'value',
      value: 14,
    });
  });

  it.each<[string, EvaluationInput]>([
    [
      'a mask lifted for expression reads',
      rowsInput([{ f_key: 'a', f_qty: 2, f_line: 999, f_flag: true }], {
        accessVersion: 1,
        defaultAccess: 'read_write',
        allowMaskedRead: ['f_qty'],
        rules: [{ kind: 'exact', match: 'f_qty', access: 'masked' }],
      }),
    ],
    [
      'a stored write_only member',
      rowsInput([{ f_key: 'a', f_qty: 2, f_line: 999, f_flag: true }], {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_qty', access: 'write_only' }],
      }),
    ],
    [
      'a session-written write_only member',
      {
        ...rowsInput([{ f_key: 'a', f_qty: 2, f_line: 999, f_flag: true }], {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_qty', access: 'write_only' }],
        }),
        sessionWrites: [{ fieldId: 'f_qty', rowKey: 'a' }],
      },
    ],
    [
      'a host-redacted row member',
      {
        ...rowsInput([{ f_key: 'a', f_qty: 2, f_line: 999, f_flag: true }]),
        redacted: [{ fieldId: 'f_qty', rowKey: 'a' }],
      },
    ],
  ])('withholds a default whose item binder read %s', (_name, input) => {
    const schema = artifact(ROW_FIELDS, [
      itemDefaultRule('r_line', 'f_rows', 'f_line', 'f_flag', path('$it.f_qty')),
    ]);
    const evidence = explanationOfRule(
      explain(schema, input, {}, { includePreOverrideDefaults: true }),
      'r_line',
      'a',
    );
    expect(evidence).toMatchObject({ outcome: 'withheld', rowKey: 'a' });
    expect(evidence).not.toHaveProperty('value');
    expect(evidence).not.toHaveProperty('canonicalDigest');
    expect(evidence).not.toHaveProperty('status');
  });

  it('omits the row key where the natural key may not be stated', () => {
    const maskedKey: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      allowMaskedRead: ['f_key'],
      rules: [{ kind: 'exact', match: 'f_key', access: 'masked' }],
    };
    const collapsed = artifact(ROW_FIELDS, [
      itemDefaultRule(
        'r_line',
        'f_rows',
        'f_line',
        'f_flag',
        call('*', [path('$it.f_qty'), int(10)]),
      ),
    ]);
    const explanation = explain(
      collapsed,
      rowsInput([{ f_key: 'secret-key', f_qty: 2, f_line: 999, f_flag: true }], maskedKey),
      {},
      { includePreOverrideDefaults: true },
    );
    const rule = ruleEntryOf(explanation, 'r_line');
    expect(rule.rowKey).toBeUndefined();
    expect(rule.preOverrideDefault).toMatchObject({ outcome: 'value', value: 20 });
    expect(rule.preOverrideDefault).toBeDefined();
    if (rule.preOverrideDefault === undefined) throw new Error('expected preOverrideDefault');
    expect(Object.hasOwn(rule.preOverrideDefault, 'rowKey')).toBe(false);
  });
});

/** One row's line total, scored per row from that row's quantity. */
function scoredRows(expr: ExprNode): CompiledSchema {
  return artifact(
    [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_score', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_line', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
        ],
      },
    ],
    [
      {
        ruleId: 'r_score',
        kind: 'compute',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_score',
        evaluateOn: 'client',
        expr: call('*', [path('$it.f_qty'), int(2)]),
      },
      itemDefaultRule('r_line', 'f_rows', 'f_line', 'f_flag', expr),
    ],
  );
}

/**
 * Two rows where only row `a`'s quantity is one quoting refuses: the session wrote the cell, so
 * delivery hands it to expressions and quarantines it from any answer that would state it.
 */
function oneWrittenRowInput(): EvaluationInput {
  return {
    values: {
      f_rows: [
        { f_key: 'a', f_qty: 2, f_line: 999, f_flag: true },
        { f_key: 'b', f_qty: 3, f_line: 999, f_flag: true },
      ],
    },
    access: [{ fieldId: 'f_qty', rowKey: 'a', access: 'write_only' }],
    sessionWrites: [{ fieldId: 'f_qty', rowKey: 'a' }],
  };
}

describe('pre-override evidence at the disclosure boundary', () => {
  function explanationFor(
    schema: CompiledSchema,
    input: EvaluationInput,
  ): PreOverrideDefaultEvidence | undefined {
    return explanationOfRule(
      explain(schema, input, {}, { includePreOverrideDefaults: true }),
      'r_total',
    );
  }

  it('withholds evidence for a target the report may not deliver', () => {
    const maskedTarget: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      allowMaskedRead: ['f_total'],
      rules: [{ kind: 'exact', match: 'f_total', access: 'masked' }],
    };
    expect(
      explanationFor(secretArtifact(path('f_secret')), {
        values: SECRET_VALUES,
        overlay: maskedTarget,
      }),
    ).toEqual({
      ruleId: 'r_total',
      targetFieldId: 'f_total',
      overrideFieldId: 'f_override',
      overridden: true,
      outcome: 'withheld',
    });
  });

  it('does not evaluate the default when its target is withheld', () => {
    let reads = 0;
    const port = countingMembershipPort(() => {
      reads += 1;
    });
    const schema = artifact(
      [...BASE_FIELDS, { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' }],
      [
        defaultRule(
          'r_flag',
          'f_flag',
          'f_override',
          call('in_set', [path('t_codes'), text('alpha')]),
        ),
      ],
    );
    const explanation = explain(
      schema,
      {
        values: { f_total: 77, f_override: true },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_flag', access: 'masked' }],
        },
      },
      { lookup: port },
      { includePreOverrideDefaults: true },
    );
    expect(explanationOfRule(explanation, 'r_flag')?.outcome).toBe('withheld');
    expect(reads).toBe(0);
  });

  it('withholds a hidden, excluded target without evaluating its default', () => {
    let reads = 0;
    const port = countingMembershipPort(() => {
      reads += 1;
    });
    const fields = BASE_FIELDS.map((field) =>
      field.fieldId === 'f_total' ? { ...field, onHide: 'exclude' as const } : field,
    );
    const schema = artifact(fields, [
      defaultRule('r_total', 'f_total', 'f_override', {
        kind: 'if',
        args: [call('in_set', [path('t_codes'), text('alpha')]), int(20), int(0)],
      }),
      visibleRule('r_hide_total', 'f_total', false),
    ]);
    const explanation = explain(
      schema,
      overriddenInput(),
      { lookup: port },
      { includePreOverrideDefaults: true },
    );
    expect(explanationOfRule(explanation, 'r_total')?.outcome).toBe('withheld');
    expect(reads).toBe(0);
  });

  it('withholds a target whose hidden, excluded container carries it', () => {
    const schema = artifact(
      [
        ...BASE_FIELDS.filter((field) => field.fieldId !== 'f_total'),
        {
          fieldId: 'f_box',
          primitive: 'record',
          onHide: 'exclude',
          fields: [{ fieldId: 'f_total', primitive: 'integer', control: 'integer' }],
        },
      ],
      [
        defaultRule('r_total', 'f_total', 'f_override', int(20)),
        visibleRule('r_hide_box', 'f_box', false),
      ],
    );
    const input: EvaluationInput = {
      values: { f_override: true, f_box: { f_total: 77 } },
      overlay: OPEN,
    };

    expect(exportSubmission(schema, input)).not.toHaveProperty('f_box');
    expect(explanationFor(schema, input)).toMatchObject({ outcome: 'withheld' });
    const session = createEngine(schema, { input, ports: {} });
    expect(
      session.explainField('f_total', undefined, { includePreOverrideDefaults: true }).rules[0]
        ?.preOverrideDefault,
    ).toMatchObject({ outcome: 'withheld' });
  });

  it('uses canonical visibility rule order before disclosing evidence', () => {
    const fields = BASE_FIELDS.map((field) =>
      field.fieldId === 'f_total' ? { ...field, onHide: 'exclude' as const } : field,
    );
    const schema = artifact(fields, [
      defaultRule('r_total', 'f_total', 'f_override', int(20)),
      {
        ...visibleRule('r_visible_z', 'f_total', true),
        expr: { kind: 'not', args: [call('is_relevant', [path('f_other')])] },
      },
      {
        ...visibleRule('r_visible_a', 'f_other', true),
        expr: { kind: 'not', args: [call('is_relevant', [path('f_total')])] },
      },
    ]);
    const input = overriddenInput();

    expect(exportSubmission(schema, input)).not.toHaveProperty('f_total');
    expect(explanationFor(schema, input)).toMatchObject({ outcome: 'withheld' });
  });

  it('states evidence when a visibility rule leaves the target visible', () => {
    const fields = BASE_FIELDS.map((field) =>
      field.fieldId === 'f_total' ? { ...field, onHide: 'exclude' as const } : field,
    );
    const schema = artifact(fields, [
      defaultRule('r_total', 'f_total', 'f_override', int(20)),
      visibleRule('r_show_total', 'f_total', true),
    ]);
    expect(explanationFor(schema, overriddenInput())).toMatchObject({
      outcome: 'value',
      value: 20,
    });
  });

  it.each([
    { visibleWhen: 0, expected: { outcome: 'withheld' } },
    { visibleWhen: 78, expected: { outcome: 'value', value: 20 } },
  ] as const)(
    'decides target visibility from the value a later computed writer produces ($visibleWhen)',
    ({ visibleWhen, expected }) => {
      const fields = [
        ...BASE_FIELDS.map((field) =>
          field.fieldId === 'f_total' ? { ...field, onHide: 'exclude' as const } : field,
        ),
        { fieldId: 'f_gate', primitive: 'integer', control: 'integer' },
      ] satisfies readonly CompiledField[];
      const schema = artifact(fields, [
        defaultRule('r_total', 'f_total', 'f_override', int(20)),
        {
          ruleId: 'r_gate',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_gate',
          evaluateOn: 'client',
          expr: call('+', [path('f_total'), int(1)]),
        },
        {
          ...visibleRule('r_hide_total', 'f_total', true),
          expr: { kind: 'compare', op: '==', args: [path('f_gate'), int(visibleWhen)] },
        },
      ]);
      const input: EvaluationInput = {
        values: { ...SECRET_VALUES, f_gate: 0 },
        overlay: OPEN,
      };
      const exported = exportSubmission(schema, input);
      if (expected.outcome === 'withheld') expect(exported).not.toHaveProperty('f_total');
      else expect(exported).toHaveProperty('f_total', 77);
      expect(explanationFor(schema, input)).toMatchObject(expected);
    },
  );

  it('withholds evidence whose expression read a hidden, excluded dependency', () => {
    const fields = [
      ...SECRET_FIELDS.map((field) =>
        field.fieldId === 'f_secret' ? { ...field, onHide: 'exclude' as const } : field,
      ),
      { fieldId: 'f_gate', primitive: 'integer', control: 'integer' },
    ] satisfies readonly CompiledField[];
    const schema = artifact(fields, [
      defaultRule('r_total', 'f_total', 'f_override', path('f_secret')),
      {
        ruleId: 'r_gate',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_gate',
        evaluateOn: 'client',
        expr: call('+', [path('f_total'), int(1)]),
      },
      {
        ...visibleRule('r_hide_secret', 'f_secret', false),
        expr: { kind: 'compare', op: '==', args: [path('f_gate'), int(0)] },
      },
    ]);
    const input: EvaluationInput = {
      values: { ...SECRET_VALUES, f_gate: 0 },
      overlay: OPEN,
    };
    expect(exportSubmission(schema, input)).not.toHaveProperty('f_secret');
    expect(explanationFor(schema, input)?.outcome).toBe('withheld');
  });

  it('withholds a computed dependency derived from a hidden, excluded input', () => {
    const fields = [
      ...SECRET_FIELDS.map((field) =>
        field.fieldId === 'f_secret' ? { ...field, onHide: 'exclude' as const } : field,
      ),
      { fieldId: 'f_gap', primitive: 'integer', control: 'integer' },
    ] satisfies readonly CompiledField[];
    const schema = artifact(fields, [
      {
        ruleId: 'r_gap',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_gap',
        evaluateOn: 'client',
        expr: path('f_secret'),
      },
      defaultRule('r_total', 'f_total', 'f_override', path('f_gap')),
      visibleRule('r_hide_secret', 'f_secret', false),
    ]);
    const input: EvaluationInput = { values: SECRET_VALUES, overlay: OPEN };

    expect(exportSubmission(schema, input)).not.toHaveProperty('f_secret');
    expect(explanationFor(schema, input)).toMatchObject({ outcome: 'withheld' });
    const session = createEngine(schema, { input, ports: {} });
    expect(
      session.explainField('f_total', undefined, { includePreOverrideDefaults: true }).rules[0]
        ?.preOverrideDefault,
    ).toMatchObject({ outcome: 'withheld' });
  });

  it('withholds evidence derived through a chain of computed fields', () => {
    const fields = [
      ...SECRET_FIELDS.map((field) =>
        field.fieldId === 'f_secret' ? { ...field, onHide: 'exclude' as const } : field,
      ),
      { fieldId: 'f_gap', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_echo', primitive: 'integer', control: 'integer' },
    ] satisfies readonly CompiledField[];
    const schema = artifact(fields, [
      {
        ruleId: 'r_gap',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_gap',
        evaluateOn: 'client',
        expr: path('f_secret'),
      },
      {
        ruleId: 'r_echo',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_echo',
        evaluateOn: 'client',
        expr: path('f_gap'),
      },
      defaultRule('r_total', 'f_total', 'f_override', path('f_echo')),
      visibleRule('r_hide_secret', 'f_secret', false),
    ]);
    const input: EvaluationInput = { values: SECRET_VALUES, overlay: OPEN };

    // Only the evidence channel is stricter than the report: the report states the derived value.
    expect(valueOfRule(evaluate(schema, input), 'r_echo')).toBe(5);
    expect(explanationFor(schema, input)).toMatchObject({ outcome: 'withheld' });
    const session = createEngine(schema, { input, ports: {} });
    expect(
      session.explainField('f_total', undefined, { includePreOverrideDefaults: true }).rules[0]
        ?.preOverrideDefault,
    ).toMatchObject({ outcome: 'withheld' });
  });

  it('withholds a computed value whose writer quotes a record beside one member', () => {
    const members: readonly CompiledField[] = [
      { fieldId: 'f_public', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_secret', primitive: 'integer', control: 'integer', onHide: 'exclude' },
    ];
    const schema = artifact(
      [
        { fieldId: 'f_source', primitive: 'record', fields: members },
        { fieldId: 'f_sum', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_override', primitive: 'boolean', control: 'checkbox' },
      ],
      [
        {
          ruleId: 'r_sum',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_sum',
          evaluateOn: 'client',
          expr: call('+', [
            call('sum', [call('values', [path('f_source')])]),
            path('f_source.f_public'),
          ]),
        },
        defaultRule('r_total', 'f_total', 'f_override', path('f_sum')),
        visibleRule('r_hide_secret', 'f_secret', false),
      ],
    );
    const input: EvaluationInput = {
      values: {
        f_source: { f_public: 1, f_secret: 5 },
        f_total: '77',
        f_override: true,
      },
      overlay: OPEN,
    };

    // The report may state the computation's own derivation; the evidence channel may not.
    const report = evaluate(schema, input);
    expect(report.diagnostics).toEqual([]);
    expect(valueOfRule(report, 'r_sum')).toBe('7');
    expect(explanationFor(schema, input)).toMatchObject({ outcome: 'withheld' });
    const session = createEngine(schema, { input, ports: {} });
    expect(
      explanationOfRule(
        session.explainField('f_total', undefined, { includePreOverrideDefaults: true }),
        'r_total',
      ),
    ).toMatchObject({ outcome: 'withheld' });
  });

  it('states a value when reading only an open record member beside a masked sibling', () => {
    const members: readonly CompiledField[] = [
      { fieldId: 'f_open', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_secret', primitive: 'integer', control: 'integer' },
    ];
    const memberOnlySchema = artifact(
      [
        { fieldId: 'f_box', primitive: 'record', fields: members },
        { fieldId: 'f_derived', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_override', primitive: 'boolean', control: 'checkbox' },
      ],
      [
        {
          ruleId: 'r_derived',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_derived',
          evaluateOn: 'client',
          expr: path('f_box.f_open'),
        },
        defaultRule('r_total', 'f_total', 'f_override', path('f_derived')),
      ],
    );
    const wholeRecordSchema = artifact(
      [
        { fieldId: 'f_box', primitive: 'record', fields: members },
        { fieldId: 'f_derived', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_override', primitive: 'boolean', control: 'checkbox' },
      ],
      [
        {
          ruleId: 'r_derived',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_derived',
          evaluateOn: 'client',
          expr: call('sum', [call('values', [path('f_box')])]),
        },
        defaultRule('r_total', 'f_total', 'f_override', path('f_derived')),
      ],
    );
    const maskedSibling: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      allowMaskedRead: ['f_secret'],
      rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
    };
    const memberInput: EvaluationInput = {
      values: { f_box: { f_open: 1, f_secret: 5 }, f_total: 77, f_override: true },
      overlay: maskedSibling,
    };
    const wholeInput: EvaluationInput = {
      values: { f_box: { f_open: 1, f_secret: 5 }, f_total: '77', f_override: true },
      overlay: maskedSibling,
    };

    // Reading only `f_box.f_open` does not quote `f_box` whole, so the masked sibling `f_secret`
    // does not withhold the evidence; quoting `values(f_box)` does.
    expect(explanationFor(memberOnlySchema, memberInput)).toEqual({
      ruleId: 'r_total',
      targetFieldId: 'f_total',
      overrideFieldId: 'f_override',
      overridden: true,
      outcome: 'value',
      value: 1,
      canonicalDigest: canonicalHashOwned(1),
    });
    const memberSession = createEngine(memberOnlySchema, { input: memberInput, ports: {} });
    expect(
      explanationOfRule(
        memberSession.explainField('f_total', undefined, { includePreOverrideDefaults: true }),
        'r_total',
      ),
    ).toEqual({
      ruleId: 'r_total',
      targetFieldId: 'f_total',
      overrideFieldId: 'f_override',
      overridden: true,
      outcome: 'value',
      value: 1,
      canonicalDigest: canonicalHashOwned(1),
    });

    expect(explanationFor(wholeRecordSchema, wholeInput)).toMatchObject({ outcome: 'withheld' });
    const wholeSession = createEngine(wholeRecordSchema, { input: wholeInput, ports: {} });
    expect(
      explanationOfRule(
        wholeSession.explainField('f_total', undefined, { includePreOverrideDefaults: true }),
        'r_total',
      ),
    ).toMatchObject({ outcome: 'withheld' });
  });

  it('withholds a computed value whose writer quotes an array beside one member', () => {
    const schema = artifact(
      [
        {
          fieldId: 'f_source',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_id' },
          fields: [
            { fieldId: 'f_id', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_public', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_secret', primitive: 'integer', control: 'integer', onHide: 'exclude' },
          ],
        },
        { fieldId: 'f_sum', primitive: 'string', control: 'text' },
        { fieldId: 'f_total', primitive: 'string', control: 'text' },
        { fieldId: 'f_override', primitive: 'boolean', control: 'checkbox' },
      ],
      [
        {
          ruleId: 'r_sum',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_sum',
          evaluateOn: 'client',
          expr: {
            kind: 'if',
            args: [
              {
                kind: 'compare',
                op: '>',
                args: [
                  call('sum', [
                    {
                      kind: 'comprehension',
                      binder: { name: 'r' },
                      source: path('f_source'),
                      valueExpr: path('r.f_public'),
                    },
                  ]),
                  int(0),
                ],
              },
              call('digest', [{ kind: 'list', items: [path('f_source')] }, int(1)]),
              text(''),
            ],
          },
        },
        defaultRule('r_total', 'f_total', 'f_override', path('f_sum')),
      ],
    );
    const input: EvaluationInput = {
      values: {
        f_source: [{ f_id: 10, f_public: 1, f_secret: 5 }],
        f_total: 'stored',
        f_override: true,
      },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        allowMaskedRead: ['f_secret'],
        rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
      },
    };

    const report = evaluate(schema, input);
    expect(report.diagnostics).toEqual([]);
    expect(valueOfRule(report, 'r_sum')).toMatch(/^[0-9a-f]{64}$/);
    expect(explanationFor(schema, input)).toMatchObject({ outcome: 'withheld' });
    const session = createEngine(schema, { input, ports: {} });
    expect(
      explanationOfRule(
        session.explainField('f_total', undefined, { includePreOverrideDefaults: true }),
        'r_total',
      ),
    ).toMatchObject({ outcome: 'withheld' });
  });

  it('states a computed comprehension over open array members beside a masked sibling, and withholds a bare row quote', () => {
    const sourceArrayField: CompiledField = {
      fieldId: 'f_source',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_id' },
      fields: [
        { fieldId: 'f_id', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_open', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_secret', primitive: 'integer', control: 'integer' },
      ],
    };
    const openMemberSchema = artifact(
      [
        sourceArrayField,
        { fieldId: 'f_sum', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_override', primitive: 'boolean', control: 'checkbox' },
      ],
      [
        {
          ruleId: 'r_sum',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_sum',
          evaluateOn: 'client',
          expr: call('sum', [
            {
              kind: 'comprehension',
              binder: { name: 'each' },
              source: path('f_source'),
              valueExpr: path('each.f_open'),
            },
          ]),
        },
        defaultRule('r_total', 'f_total', 'f_override', path('f_sum')),
      ],
    );
    const bareRowSchema = artifact(
      [
        sourceArrayField,
        { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_override', primitive: 'boolean', control: 'checkbox' },
      ],
      [
        {
          ruleId: 'r_count',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_count',
          evaluateOn: 'client',
          expr: call('len', [
            {
              kind: 'comprehension',
              binder: { name: 'each' },
              source: path('f_source'),
              valueExpr: path('each'),
            },
          ]),
        },
        defaultRule('r_total', 'f_total', 'f_override', path('f_count')),
      ],
    );
    const maskedSibling: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      allowMaskedRead: ['f_secret'],
      rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
    };
    const openInput: EvaluationInput = {
      values: {
        f_source: [
          { f_id: 1, f_open: 2, f_secret: 9 },
          { f_id: 2, f_open: 3, f_secret: 8 },
        ],
        f_total: '77',
        f_override: true,
      },
      overlay: maskedSibling,
    };
    const bareRowInput: EvaluationInput = {
      values: {
        f_source: [
          { f_id: 1, f_open: 2, f_secret: 9 },
          { f_id: 2, f_open: 3, f_secret: 8 },
        ],
        f_total: 77,
        f_override: true,
      },
      overlay: maskedSibling,
    };

    // Iterating `f_source` to read `each.f_open` never quotes the row or array whole, so the
    // computed sum states its value; quoting the bare binder `each` reaches every declared member
    // including `f_secret` and withholds the evidence.
    expect(explanationFor(openMemberSchema, openInput)).toEqual({
      ruleId: 'r_total',
      targetFieldId: 'f_total',
      overrideFieldId: 'f_override',
      overridden: true,
      outcome: 'value',
      value: '5',
      canonicalDigest: canonicalHashOwned('5'),
    });
    const openSession = createEngine(openMemberSchema, { input: openInput, ports: {} });
    expect(
      explanationOfRule(
        openSession.explainField('f_total', undefined, { includePreOverrideDefaults: true }),
        'r_total',
      ),
    ).toEqual({
      ruleId: 'r_total',
      targetFieldId: 'f_total',
      overrideFieldId: 'f_override',
      overridden: true,
      outcome: 'value',
      value: '5',
      canonicalDigest: canonicalHashOwned('5'),
    });

    expect(explanationFor(bareRowSchema, bareRowInput)).toMatchObject({ outcome: 'withheld' });
    const bareSession = createEngine(bareRowSchema, { input: bareRowInput, ports: {} });
    expect(
      explanationOfRule(
        bareSession.explainField('f_total', undefined, { includePreOverrideDefaults: true }),
        'r_total',
      ),
    ).toMatchObject({ outcome: 'withheld' });
  });

  it('withholds a row whose computed member derived from a withheld cell, and not its sibling', () => {
    const schema = scoredRows(path('$it.f_score'));
    const input = oneWrittenRowInput();

    const report = evaluate(schema, input);
    expect(
      report.rules
        .filter((result) => result.ruleId === 'r_score')
        .map((result) => [result.rowKey, result.value]),
    ).toEqual([
      ['a', 4],
      ['b', 6],
    ]);
    const explanation = explain(schema, input, {}, { includePreOverrideDefaults: true });
    expect(explanationOfRule(explanation, 'r_line', 'a')).toMatchObject({ outcome: 'withheld' });
    expect(explanationOfRule(explanation, 'r_line', 'b')).toMatchObject({
      outcome: 'value',
      value: 6,
    });
    const session = createEngine(schema, { input, ports: {} });
    expect(
      session.explainField('f_line', 'a', { includePreOverrideDefaults: true }).rules[0]
        ?.preOverrideDefault,
    ).toMatchObject({ outcome: 'withheld' });
    expect(
      session.explainField('f_line', 'b', { includePreOverrideDefaults: true }).rules[0]
        ?.preOverrideDefault,
    ).toMatchObject({ outcome: 'value', value: 6 });
  });

  it('withholds a computed member one row reads from a neighbour', () => {
    const schema = scoredRows({
      kind: 'if',
      args: [
        { kind: 'compare', op: '==', args: [path('$i'), int(0)] },
        path('$it.f_score'),
        path('$prev.f_score'),
      ],
    });
    const input = oneWrittenRowInput();
    const explanation = explain(schema, input, {}, { includePreOverrideDefaults: true });

    // Row `b` would read row `a`'s score, which derived from the cell quoting refuses. The read
    // walk reports a neighbour read unkeyed, so the row that owns it is not knowable here and the
    // declaration is answered whole: both rows are withheld rather than one borrowing the other's
    // answer.
    expect(explanationOfRule(explanation, 'r_line', 'a')).toMatchObject({ outcome: 'withheld' });
    expect(explanationOfRule(explanation, 'r_line', 'b')).toMatchObject({ outcome: 'withheld' });
    const session = createEngine(schema, { input, ports: {} });
    for (const rowKey of ['a', 'b']) {
      expect(
        session.explainField('f_line', rowKey, { includePreOverrideDefaults: true }).rules[0]
          ?.preOverrideDefault,
      ).toMatchObject({ outcome: 'withheld' });
    }
  });

  it('withholds evidence whose expression read a mask lifted only for expressions', () => {
    const liftedMask: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      allowMaskedRead: ['f_secret'],
      rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
    };
    const input: EvaluationInput = { values: SECRET_VALUES, overlay: liftedMask };
    expect(explanationFor(secretArtifact(path('f_secret')), input)?.outcome).toBe('withheld');
    // The rule itself still decides: a lifted mask widens expression reads, not delivery.
    expect(valueOfRule(evaluate(secretArtifact(path('f_secret')), input), 'r_total')).toBe(77);
  });

  it('withholds evidence whose expression read a stored write_only value', () => {
    const stored: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_secret', access: 'write_only' }],
    };
    expect(
      explanationFor(secretArtifact(path('f_secret')), { values: SECRET_VALUES, overlay: stored })
        ?.outcome,
    ).toBe('withheld');
  });

  it('withholds evidence whose expression read was refused', () => {
    const masked: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
    };
    // Without `allowMaskedRead` the read is refused and answers `UNKNOWN`; the refusal is the
    // more important fact, so the evidence is withheld rather than the sentinel.
    const evidence = explanationFor(secretArtifact(path('f_secret')), {
      values: SECRET_VALUES,
      overlay: masked,
    });
    expect(evidence).toMatchObject({ outcome: 'withheld' });
    expect(evidence).not.toHaveProperty('status');
  });

  it('withholds evidence whose expression read a write_only value this session wrote', () => {
    const stored: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_secret', access: 'write_only' }],
    };
    expect(
      explanationFor(secretArtifact(path('f_secret')), {
        values: SECRET_VALUES,
        overlay: stored,
        sessionWrites: [{ fieldId: 'f_secret' }],
      })?.outcome,
    ).toBe('withheld');
  });

  it('withholds evidence whose expression read a host-redacted value, never the sentinel', () => {
    const evidence = explanationFor(secretArtifact(path('f_secret')), {
      values: SECRET_VALUES,
      overlay: OPEN,
      redacted: [{ fieldId: 'f_secret' }],
    });
    expect(evidence).toMatchObject({ outcome: 'withheld' });
    expect(evidence).not.toHaveProperty('status');
  });

  it('withholds evidence whose expression read a record with a withheld member', () => {
    const boxed = artifact(
      [
        ...BASE_FIELDS,
        {
          fieldId: 'f_box',
          primitive: 'record',
          fields: [
            { fieldId: 'f_open', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_secret', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
      [defaultRule('r_total', 'f_total', 'f_override', path('f_box'))],
    );
    const lifted: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      allowMaskedRead: ['f_secret'],
      rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
    };
    const evidence = explanationFor(boxed, {
      values: {
        f_base: 10,
        f_total: 77,
        f_override: true,
        f_box: { f_open: 1, f_secret: 2 },
      },
      overlay: lifted,
    });
    expect(evidence?.outcome).toBe('withheld');
  });

  it('withholds evidence whose expression read a list with a withheld row member', () => {
    const rows = artifact(
      [
        ...BASE_FIELDS,
        {
          fieldId: 'f_list',
          primitive: 'array',
          fields: [
            { fieldId: 'f_open', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_secret', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
      [defaultRule('r_total', 'f_total', 'f_override', path('f_list'))],
    );
    const lifted: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      allowMaskedRead: ['f_secret'],
      rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
    };
    const evidence = explanationFor(rows, {
      values: {
        f_base: 10,
        f_total: 77,
        f_override: true,
        f_list: [{ f_open: 1, f_secret: 2 }],
      },
      overlay: lifted,
    });
    expect(evidence?.outcome).toBe('withheld');
  });

  it('withholds evidence even when the evaluation produced a sentinel', () => {
    const liftedMask: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      allowMaskedRead: ['f_secret'],
      rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
    };
    const evidence = explanationFor(
      secretArtifact(call('+', [path('f_secret'), path('f_missing')])),
      {
        values: SECRET_VALUES,
        overlay: liftedMask,
      },
    );
    expect(evidence?.outcome).toBe('withheld');
  });

  it('withholds evidence even when the evaluation raised', () => {
    const liftedMask: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      allowMaskedRead: ['f_secret'],
      rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
    };
    const evidence = explanationFor(secretArtifact(call('/', [path('f_secret'), int(0)])), {
      values: SECRET_VALUES,
      overlay: liftedMask,
    });
    expect(evidence?.outcome).toBe('withheld');
  });
});

describe('pre-override evidence isolation', () => {
  it('keeps the isolated evaluation out of the report, its hash and its diagnostics', () => {
    // The default reads a table the environment does not hold: evaluating it records
    // `STALE_DATA` and a stale lookup entry on the isolate, which the report must not inherit.
    const schema = artifact(BASE_FIELDS, [
      defaultRule(
        'r_total',
        'f_total',
        'f_override',
        call('in_set', [path('t_codes'), text('alpha')]),
      ),
    ]);
    const input = overriddenInput();
    const sealed = evaluate(schema, input);
    const explanation = explain(schema, input, {}, { includePreOverrideDefaults: true });

    expect(explanation.reportHash).toBe(sealed.reportHash);
    expect(explanation.lookups).toEqual([]);
    // The considered reads are the report's own; the isolate's reads are not appended to them.
    expect(explanation.rules.map((rule) => rule.reads)).toEqual(
      explain(schema, input).rules.map((rule) => rule.reads),
    );
    expect(sealed.lookups).toEqual([]);
    expect(sealed.diagnostics).toEqual([]);
    expect(explanation.rules[0]?.diagnostics).toEqual([]);
    expect(explanationOfRule(explanation, 'r_total')).toMatchObject({
      outcome: 'undetermined',
      reason: 'sentinel',
    });
    // The overridden writer still keeps the stored value and never replaces the submitted one.
    expect(valueOfRule(sealed, 'r_total')).toBe(77);
    expect(exportSubmission(schema, input)).toEqual({
      f_base: 10,
      f_total: 77,
      f_override: true,
    });
  });

  it('refuses a default that asks about its own outcome through rule_ok', () => {
    const selfReference = artifact(BASE_FIELDS, [
      defaultRule('r_total', 'f_total', 'f_override', call('rule_ok', [text('r_total')])),
    ]);
    const explanation = explain(
      selfReference,
      overriddenInput(),
      {},
      {
        includePreOverrideDefaults: true,
      },
    );
    expect(explanationOfRule(explanation, 'r_total')).toMatchObject({
      outcome: 'undetermined',
      reason: 'error',
      code: 'ENGINE_ERROR',
    });
    // The main pass never evaluated the expression, so its own result is unaffected.
    expect(valueOfRule(evaluate(selfReference, overriddenInput()), 'r_total')).toBe(77);
  });
});

describe('on-demand evidence from a committed session', () => {
  const SECRET_DEFAULT = secretArtifact(path('f_secret'));
  const MASKED_TARGET_DEFAULT = artifact(BASE_FIELDS, [
    defaultRule('r_total', 'f_total', 'f_override', int(20)),
  ]);
  const LIFTED_SECRET: AccessOverlay = {
    accessVersion: 1,
    defaultAccess: 'read_write',
    allowMaskedRead: ['f_secret'],
    rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
  };
  const STORED_SECRET: AccessOverlay = {
    accessVersion: 1,
    defaultAccess: 'read_write',
    rules: [{ kind: 'exact', match: 'f_secret', access: 'write_only' }],
  };
  const MASKED_TARGET: AccessOverlay = {
    accessVersion: 1,
    defaultAccess: 'read_write',
    allowMaskedRead: ['f_total'],
    rules: [{ kind: 'exact', match: 'f_total', access: 'masked' }],
  };

  it('states rule metadata from committed contributions without evaluating anything', () => {
    const seen: string[] = [];
    const session = createEngine(FIELD_ARTIFACT, {
      input: overriddenInput(),
      ports: { observer: { onRuleEvaluated: (ruleId) => seen.push(ruleId) } },
    });
    expect(seen.length).toBeGreaterThan(0);
    seen.length = 0;
    const trace = session.lastPass();

    const rule = ruleEntryOf(session.explainField('f_total'), 'r_total');

    expect(rule).toMatchObject({
      ruleId: 'r_total',
      fieldId: 'f_total',
      overrideFieldId: 'f_override',
      overridden: true,
    });
    expect(Object.hasOwn(rule, 'preOverrideDefault')).toBe(false);
    // The opt-in is the only thing that evaluates a default: the committed contribution
    // already states the override, so a default explanation runs no rule at all.
    expect(seen).toEqual([]);
    expect(session.lastPass()).toBe(trace);
  });

  it('evaluates one field default on demand and leaves committed state untouched', () => {
    const seen: string[] = [];
    const session = createEngine(FIELD_ARTIFACT, {
      input: overriddenInput(),
      ports: { observer: { onRuleEvaluated: (ruleId) => seen.push(ruleId) } },
    });
    const values = session.values();
    const binding = session.getField('f_total');
    const form = session.getFormState();
    const reportHash = session.report().reportHash;
    const trace = session.lastPass();
    let bindingNotifications = 0;
    let formNotifications = 0;
    session.subscribe('f_total', undefined, () => {
      bindingNotifications += 1;
    });
    session.subscribeForm(() => {
      formNotifications += 1;
    });
    seen.length = 0;

    const evidence = session.explainField('f_total', undefined, {
      includePreOverrideDefaults: true,
    }).rules[0]?.preOverrideDefault;

    // The stateless explanation is the oracle: the same record states the same evidence.
    expect(evidence).toEqual(
      explanationOfRule(
        explain(FIELD_ARTIFACT, overriddenInput(), {}, { includePreOverrideDefaults: true }),
        'r_total',
      ),
    );
    expect(evidence).toMatchObject({ outcome: 'value', value: 20 });
    expect(session.values()).toEqual(values);
    expect(session.getField('f_total')).toBe(binding);
    expect(session.getFormState()).toBe(form);
    expect(session.report().reportHash).toBe(reportHash);
    expect(session.lastPass()).toBe(trace);
    // The on-demand evaluation is not a pass: no observer or subscriber hears about it.
    expect(seen).toEqual([]);
    expect(bindingNotifications).toBe(0);
    expect(formNotifications).toBe(0);
  });

  it('keeps every explanation fact on one snapshot across a reentrant host write', () => {
    const schema: CompiledSchema = {
      ...artifact(BASE_FIELDS, [
        defaultRule('r_total', 'f_total', 'f_override', {
          kind: 'if',
          args: [
            call('in_set', [path('t_codes'), text('alpha')]),
            call('*', [path('f_base'), int(2)]),
            int(0),
          ],
        }),
        {
          ruleId: 'r_base',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_total',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.base',
          expr: { kind: 'compare', op: '>', args: [path('f_base'), int(0)] },
        },
      ]),
      datasets: [{ tableId: 't_codes', tableVersion: 1, sha256: 'a'.repeat(64) }],
    };
    let session: ReturnType<typeof createEngine>;
    const port = countingMembershipPort(() => {
      expect(session.setValue({ fieldId: 'f_base' }, -1, 'user').outcome).toBe('committed');
    });
    session = createEngine(schema, {
      input: overriddenInput(),
      env: { lookup: port },
      ports: {},
    });
    const reportHash = session.report().reportHash;

    const explanation = session.explainField('f_total', undefined, {
      includePreOverrideDefaults: true,
    });

    expect(explanationOfRule(explanation, 'r_total')).toMatchObject({
      outcome: 'value',
      value: 20,
    });
    // The callback committed `f_base = -1`, but this explanation opened while it was positive.
    // Its sibling rule and digest therefore both belong to that opening snapshot too.
    expect(explanation.rules.find((rule) => rule.ruleId === 'r_base')?.status).toBe('PASS');
    expect(explanation.reportHash).toBe(reportHash);
    expect(session.report().reportHash).not.toBe(reportHash);
    expect(session.getField('f_base').value).toEqual({ kind: 'value', value: -1 });
  });

  it('keeps later selected defaults on the opening snapshot after a host write', () => {
    const schema = compiledDocument(
      {
        schemaId: 'reentrant_selected_defaults',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          { fieldId: 'f_base', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_derived', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_first', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_first_override', primitive: 'boolean', control: 'checkbox' },
          { fieldId: 'f_second', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_second_override', primitive: 'boolean', control: 'checkbox' },
        ],
        datasets: [{ tableId: 't_codes', tableVersion: 1 }],
        rules: [
          {
            ruleId: 'r_derived',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_derived',
            evaluateOn: 'client',
            expr: 'f_base * 2',
          },
          {
            ruleId: 'r_first',
            kind: 'defaultCompute',
            scope: 'field',
            fieldId: 'f_first',
            overrideFieldId: 'f_first_override',
            evaluateOn: 'client',
            expr: 'if(in_set(t_codes, "alpha"), f_base * 2, 0)',
          },
          {
            ruleId: 'r_second',
            kind: 'defaultCompute',
            scope: 'field',
            fieldId: 'f_second',
            overrideFieldId: 'f_second_override',
            evaluateOn: 'client',
            expr: 'f_first + f_derived',
          },
        ],
      },
      {
        datasets: [
          {
            tableId: 't_codes',
            tableVersion: 1,
            sha256: 'a'.repeat(64),
            kind: 'set',
            binding: 'behavior',
          },
        ],
      },
    );
    const input: EvaluationInput = {
      values: {
        f_base: 10,
        f_first: 5,
        f_first_override: true,
        f_second: 7,
        f_second_override: true,
      },
      overlay: OPEN,
    };
    let session: ReturnType<typeof createEngine>;
    const port = countingMembershipPort(() => {
      expect(session.setValue({ fieldId: 'f_base' }, -1, 'user').outcome).toBe('committed');
    });
    session = createEngine(schema, { input, env: { lookup: port }, ports: {} });

    const explanation = session.explainField('f_first', undefined, {
      includePreOverrideDefaults: true,
    });

    // Both defaults belong to the explanation that opened with f_base = 10. The first default's
    // lookup commits f_base = -1, but the second must not read the newly committed f_derived.
    expect(explanationOfRule(explanation, 'r_first')).toMatchObject({
      outcome: 'value',
      value: 20,
    });
    expect(explanationOfRule(explanation, 'r_second')).toMatchObject({
      outcome: 'value',
      value: 25,
    });
    expect(session.getField('f_derived').computation).toEqual({ kind: 'value', value: -2 });
  });

  it('keeps a default at its committed writer point when a later writer produces its override', () => {
    // The companion is written after the default in the graph's order, so at the writer point it
    // was still absent and the default applied. Re-evaluating the default on the completed
    // overlay would read that later value instead and state an override the pass never took.
    const schema = compiledDocument({
      schemaId: 'late_override_companion',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_base', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_z_override', primitive: 'integer', control: 'integer' },
      ],
      rules: [
        {
          ruleId: 'r_total',
          kind: 'defaultCompute',
          scope: 'field',
          fieldId: 'f_total',
          overrideFieldId: 'f_z_override',
          evaluateOn: 'client',
          expr: 'f_base * 2',
        },
        {
          ruleId: 'r_z_override',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_z_override',
          evaluateOn: 'client',
          expr: '1',
        },
      ],
    });
    const input: EvaluationInput = { values: { f_base: 10, f_total: 77 }, overlay: OPEN };
    const session = createEngine(schema, { input, ports: {} });
    const committed = session.explainField('f_total');

    const explained = session.explainField('f_total', undefined, {
      includePreOverrideDefaults: true,
    });

    const applied = ruleEntryOf(committed, 'r_total');
    const evidence = ruleEntryOf(explained, 'r_total');
    expect(applied.status).toBe('PASS');
    expect(applied.overridden).toBeUndefined();
    expect(explained.reportHash).toBe(committed.reportHash);
    // Opting into evidence states the same decision the pass made, and states none it did not.
    expect(evidence.status).toBe(applied.status);
    expect(evidence.overridden).toBeUndefined();
    expect(Object.hasOwn(evidence, 'preOverrideDefault')).toBe(false);
    expect(session.getField('f_total').value).toEqual({ kind: 'value', value: 20 });
  });

  it('reads the other computed values committed state holds', () => {
    const schema = artifact(
      [...BASE_FIELDS, { fieldId: 'f_derived', primitive: 'integer', control: 'integer' }],
      [
        {
          ruleId: 'r_derived',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_derived',
          evaluateOn: 'client',
          expr: call('*', [path('f_base'), int(3)]),
        },
        defaultRule('r_total', 'f_total', 'f_override', call('*', [path('f_derived'), int(2)])),
      ],
    );
    const session = createEngine(schema, { input: overriddenInput(), ports: {} });

    expect(session.getField('f_derived').computation).toEqual({ kind: 'value', value: 30 });
    expect(
      session.explainField('f_total', undefined, { includePreOverrideDefaults: true }).rules[0]
        ?.preOverrideDefault,
    ).toMatchObject({ outcome: 'value', value: 60 });

    expect(session.setValue({ fieldId: 'f_base' }, 11, 'user').outcome).toBe('committed');
    expect(session.getField('f_derived').computation).toEqual({ kind: 'value', value: 33 });
    const evidence = session.explainField('f_total', undefined, {
      includePreOverrideDefaults: true,
    }).rules[0]?.preOverrideDefault;
    expect(evidence).toEqual(
      explanationOfRule(
        explain(
          schema,
          { values: session.values(), overlay: OPEN },
          {},
          { includePreOverrideDefaults: true },
        ),
        'r_total',
      ),
    );
    expect(evidence).toMatchObject({ outcome: 'value', value: 66 });
  });

  it('states per-row evidence for an item default without marking a sibling row', () => {
    const session = createEngine(ITEM_ARTIFACT, {
      input: rowsInput([
        { f_key: 'a', f_qty: 2, f_line: 999, f_flag: true },
        { f_key: 'b', f_qty: 3 },
      ]),
      ports: {},
    });
    const trace = session.lastPass();
    const evidenceFor = (rowKey: string): PreOverrideDefaultEvidence | undefined =>
      session.explainField('f_line', rowKey, { includePreOverrideDefaults: true }).rules[0]
        ?.preOverrideDefault;

    expect(evidenceFor('a')).toEqual({
      ruleId: 'r_line',
      targetFieldId: 'f_line',
      overrideFieldId: 'f_flag',
      rowKey: 'a',
      overridden: true,
      outcome: 'value',
      // `$it.f_qty * 10 + $i` for the first row.
      value: 20,
      canonicalDigest: canonicalHashOwned(20),
    });
    // Row `b` was never overridden, so it has no displaced default to state, and asking about it
    // must not answer with its sibling's.
    const rowBRule = ruleEntryOf(
      session.explainField('f_line', 'b', { includePreOverrideDefaults: true }),
      'r_line',
      'b',
    );
    expect(Object.hasOwn(rowBRule, 'preOverrideDefault')).toBe(false);
    expect(
      ruleEntryOf(session.explainField('f_line', 'b'), 'r_line', 'b').overridden,
    ).toBeUndefined();
    expect(ruleEntryOf(session.explainField('f_line', 'a'), 'r_line', 'a').overridden).toBe(true);
    expect(session.lastPass()).toBe(trace);
  });

  it('states no row evidence on a field-wide explanation when natural keys are withheld', () => {
    const maskedKey: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      allowMaskedRead: ['f_key'],
      rules: [{ kind: 'exact', match: 'f_key', access: 'masked' }],
    };
    const session = createEngine(ITEM_ARTIFACT, {
      input: rowsInput(
        [
          { f_key: 'a', f_qty: 2, f_line: 999, f_flag: true },
          { f_key: 'b', f_qty: 3, f_line: 888, f_flag: true },
        ],
        maskedKey,
      ),
      ports: {},
    });

    const rule = ruleEntryOf(
      session.explainField('f_line', undefined, { includePreOverrideDefaults: true }),
      'r_line',
    );

    expect(rule.status).toBe('UNKNOWN');
    expect(rule.overridden).toBeUndefined();
    expect(Object.hasOwn(rule, 'preOverrideDefault')).toBe(false);
  });

  it('states evidence for a default that reads the field it is asked about', () => {
    const schema = artifact(
      [...BASE_FIELDS, { fieldId: 'f_other_total', primitive: 'integer', control: 'integer' }],
      [
        defaultRule('r_total', 'f_total', 'f_override', call('*', [path('f_base'), int(2)])),
        defaultRule(
          'r_other_total',
          'f_other_total',
          'f_override',
          call('*', [path('f_base'), int(5)]),
        ),
      ],
    );
    const input: EvaluationInput = {
      values: { f_base: 10, f_total: 77, f_other_total: 88, f_override: true },
      overlay: OPEN,
    };
    const session = createEngine(schema, { input, ports: {} });

    const onDemand = session.explainField('f_base', undefined, {
      includePreOverrideDefaults: true,
    });
    const stateless = explain(schema, input, {}, { includePreOverrideDefaults: true });

    // An explanation of one field states every rule that reads it, so a default that reads the
    // field carries the evidence it would carry in the whole-record explanation.
    const evidenceById = new Map(
      onDemand.rules.map((rule) => [rule.ruleId, rule.preOverrideDefault] as const),
    );
    for (const rule of stateless.rules) {
      expect(evidenceById.get(rule.ruleId)).toEqual(rule.preOverrideDefault);
    }
    expect([...evidenceById.values()].map((evidence) => evidence?.outcome)).toEqual([
      'value',
      'value',
    ]);
  });

  it.each<
    [string, ExprNode, readonly [string, string], readonly [number | undefined, number | undefined]]
  >([
    ['$prev', path('$prev.f_qty'), ['undetermined', 'value'], [undefined, 2]],
    ['$next', path('$next.f_qty'), ['value', 'undetermined'], [3, undefined]],
  ])('binds %s to the rows it explains on demand', (_binder, expr, outcomes, values) => {
    const compiled = artifact(ROW_FIELDS, [
      itemDefaultRule('r_line', 'f_rows', 'f_line', 'f_flag', expr),
    ]);
    const input = rowsInput([
      { f_key: 'a', f_qty: 2, f_line: 999, f_flag: true },
      { f_key: 'b', f_qty: 3, f_line: 999, f_flag: true },
    ]);
    const session = createEngine(compiled, { input, ports: {} });
    const stateless = explain(compiled, input, {}, { includePreOverrideDefaults: true });
    const evidenceFor = (rowKey: string): PreOverrideDefaultEvidence | undefined =>
      session.explainField('f_line', rowKey, { includePreOverrideDefaults: true }).rules[0]
        ?.preOverrideDefault;

    // The stateless explanation with the same binders is the oracle, row by row: only the
    // neighbour row has a value, and the boundary row's absent read is what evidence states.
    for (const [index, rowKey] of ['a', 'b'].entries()) {
      const evidence = evidenceFor(rowKey);
      expect(evidence).toEqual(explanationOfRule(stateless, 'r_line', rowKey));
      expect(evidence?.outcome).toBe(outcomes[index]);
      expect(evidence?.outcome === 'value' ? evidence.value : undefined).toBe(values[index]);
    }
  });

  it('states evidence for an assigned row under the id the session minted', () => {
    const compiled = artifact(
      [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [
            { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_line', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
          ],
        },
      ],
      [
        itemDefaultRule(
          'r_line',
          'f_rows',
          'f_line',
          'f_flag',
          call('*', [path('$it.f_qty'), int(10)]),
        ),
      ],
    );
    const values = {
      f_rows: [{ f_qty: 2, f_line: 99, f_flag: true }, { f_qty: 3 }],
    };
    const session = createEngine(compiled, {
      input: { values },
      identity: { f_rows: ['id-a', 'id-b'] },
      ports: { idFactory: () => 'unused' },
    });

    const evidence = session.explainField('f_line', 'id-a', {
      includePreOverrideDefaults: true,
    }).rules[0]?.preOverrideDefault;

    // The stateless explanation with the same manifest is the oracle.
    expect(evidence).toEqual(
      explanationOfRule(
        explain(
          compiled,
          { values },
          {},
          {
            includePreOverrideDefaults: true,
            identity: new Map([['f_rows', ['id-a', 'id-b']]]),
          },
        ),
        'r_line',
        'id-a',
      ),
    );
    expect(evidence).toMatchObject({ rowKey: 'id-a', outcome: 'value', value: 20 });
    // The row that was never overridden has no displaced default, under its own id.
    const rowBRule = ruleEntryOf(
      session.explainField('f_line', 'id-b', { includePreOverrideDefaults: true }),
      'r_line',
      'id-b',
    );
    expect(Object.hasOwn(rowBRule, 'preOverrideDefault')).toBe(false);
  });

  const disclosureCases: readonly [string, CompiledSchema, EvaluationInput][] = [
    [
      'a stored write_only dependency',
      SECRET_DEFAULT,
      { values: SECRET_VALUES, overlay: STORED_SECRET },
    ],
    [
      'a write_only dependency this session wrote',
      SECRET_DEFAULT,
      {
        values: SECRET_VALUES,
        overlay: STORED_SECRET,
        sessionWrites: [{ fieldId: 'f_secret' }],
      },
    ],
    [
      'a masked dependency lifted only for expressions',
      SECRET_DEFAULT,
      { values: SECRET_VALUES, overlay: LIFTED_SECRET },
    ],
    [
      'a host-redacted dependency',
      SECRET_DEFAULT,
      { values: SECRET_VALUES, overlay: OPEN, redacted: [{ fieldId: 'f_secret' }] },
    ],
    [
      'a target the report may not deliver',
      MASKED_TARGET_DEFAULT,
      { values: { f_base: 10, f_total: 77, f_override: true }, overlay: MASKED_TARGET },
    ],
  ];

  it.each(disclosureCases)(
    'withholds on demand exactly as explain() does for %s',
    (_case, schema, input) => {
      const session = createEngine(schema, { input, ports: {} });

      const evidence = session.explainField('f_total', undefined, {
        includePreOverrideDefaults: true,
      }).rules[0]?.preOverrideDefault;

      expect(evidence).toEqual(
        explanationOfRule(
          explain(schema, input, {}, { includePreOverrideDefaults: true }),
          'r_total',
        ),
      );
      expect(evidence).toMatchObject({ outcome: 'withheld' });
    },
  );

  it('preserves earlier item writers and parent computed state without leaking isolate writes across rows', () => {
    // An earlier item writer (`r_score`) populates per-row entries before the overridden item
    // default (`r_line`), and a later item writer (`r_after`) reads both `f_line` and `f_score`.
    // Every overridden row must read its own writer-point `f_score`, never mutate the parent
    // pass's overlay, and leave both `r_after` and the sealed report identical to `evaluate()`.
    const schema = compiledDocument({
      schemaId: 'layered_item_evidence_isolation',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_score', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_line', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_after', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_score',
          kind: 'compute',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_score',
          evaluateOn: 'client',
          expr: '$it.f_qty * 3',
        },
        {
          ruleId: 'r_line',
          kind: 'defaultCompute',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_line',
          overrideFieldId: 'f_flag',
          evaluateOn: 'client',
          expr: '$it.f_score + $i',
        },
        {
          ruleId: 'r_after',
          kind: 'compute',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_after',
          evaluateOn: 'client',
          expr: '$it.f_line + $it.f_score',
        },
      ],
    });
    const rows = Array.from({ length: 12 }, (_, index) => ({
      f_key: `r_${String(index)}`,
      f_qty: index + 1,
      f_line: 999,
      ...(index % 2 === 0 ? { f_flag: true } : {}),
    }));
    const input: EvaluationInput = { values: { f_rows: rows }, overlay: OPEN };

    const sealed = evaluate(schema, input);
    const stateless = explain(schema, input, {}, { includePreOverrideDefaults: true });
    expect(stateless.reportHash).toBe(sealed.reportHash);

    const session = createEngine(schema, { input, ports: {} });
    const sessionHash = session.report().reportHash;
    expect(sessionHash).toBe(sealed.reportHash);

    for (let index = 0; index < rows.length; index += 1) {
      const rowKey = `r_${String(index)}`;
      const expectedScore = (index + 1) * 3;
      expect(session.getField('f_score', rowKey).computation).toEqual({
        kind: 'value',
        value: expectedScore,
      });
      if (index % 2 === 0) {
        const expectedValue = expectedScore + index;
        expect(session.getField('f_after', rowKey).computation).toEqual({
          kind: 'value',
          value: 999 + expectedScore,
        });
        expect(explanationOfRule(stateless, 'r_line', rowKey)).toEqual({
          ruleId: 'r_line',
          targetFieldId: 'f_line',
          overrideFieldId: 'f_flag',
          rowKey,
          overridden: true,
          outcome: 'value',
          value: expectedValue,
          canonicalDigest: canonicalHashOwned(expectedValue),
        });
        expect(
          explanationOfRule(
            session.explainField('f_line', rowKey, { includePreOverrideDefaults: true }),
            'r_line',
            rowKey,
          ),
        ).toEqual(explanationOfRule(stateless, 'r_line', rowKey));
      } else {
        expect(session.getField('f_after', rowKey).computation).toEqual({
          kind: 'value',
          value: expectedScore + index + expectedScore,
        });
        const statelessRule = ruleEntryOf(stateless, 'r_line', rowKey);
        expect(Object.hasOwn(statelessRule, 'preOverrideDefault')).toBe(false);
        const sessionRule = ruleEntryOf(
          session.explainField('f_line', rowKey, { includePreOverrideDefaults: true }),
          'r_line',
          rowKey,
        );
        expect(Object.hasOwn(sessionRule, 'preOverrideDefault')).toBe(false);
      }
    }
    expect(session.report().reportHash).toBe(sessionHash);
  });

  it('evaluates zero item rows on field-wide explainField and only the requested row on row-scoped explainField', () => {
    const schema = compiledDocument(
      {
        schemaId: 'scoped_item_explain_lookup_cost',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_rows',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_id' },
            fields: [
              { fieldId: 'f_id', primitive: 'integer', control: 'integer' },
              { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
              { fieldId: 'f_line', primitive: 'integer', control: 'integer' },
              { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
            ],
          },
          {
            fieldId: 'f_str_rows',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_str_id' },
            fields: [
              { fieldId: 'f_str_id', primitive: 'string', control: 'text' },
              { fieldId: 'f_str_line', primitive: 'integer', control: 'integer' },
              { fieldId: 'f_str_flag', primitive: 'boolean', control: 'checkbox' },
            ],
          },
        ],
        datasets: [{ tableId: 't_codes', tableVersion: 1 }],
        rules: [
          {
            ruleId: 'r_line',
            kind: 'defaultCompute',
            scope: 'item',
            fieldId: 'f_rows',
            targetFieldId: 'f_line',
            overrideFieldId: 'f_flag',
            evaluateOn: 'client',
            expr: 'if(in_set(t_codes, "alpha"), $it.f_qty * 10 + $i + $prev.f_qty, 0)',
          },
          {
            // Reads `f_rows` (including `f_line`) on a string-keyed sibling array whose row `'2'`
            // shares spelling with numeric row `2`: wire-type strictness keeps them apart.
            ruleId: 'r_str_line',
            kind: 'defaultCompute',
            scope: 'item',
            fieldId: 'f_str_rows',
            targetFieldId: 'f_str_line',
            overrideFieldId: 'f_str_flag',
            evaluateOn: 'client',
            expr: 'if(in_set(t_codes, "alpha"), len(map(r in f_rows: r.f_line)), 0)',
          },
        ],
      },
      {
        datasets: [
          {
            tableId: 't_codes',
            tableVersion: 1,
            sha256: 'a'.repeat(64),
            kind: 'set',
            binding: 'behavior',
          },
        ],
      },
    );
    let lookups = 0;
    const port = countingMembershipPort(() => {
      lookups += 1;
    });
    const input: EvaluationInput = {
      values: {
        f_rows: [
          { f_id: 1, f_qty: 2, f_line: 999, f_flag: true },
          { f_id: 2, f_qty: 3, f_line: 999, f_flag: true },
          { f_id: 3, f_qty: 4, f_line: 999, f_flag: true },
          { f_id: 4, f_qty: 5 },
          { f_id: 5, f_qty: 6, f_line: 999, f_flag: true },
        ],
        f_str_rows: [
          { f_str_id: '2', f_str_line: 888, f_str_flag: true },
          { f_str_id: '3', f_str_line: 777, f_str_flag: true },
        ],
      },
      overlay: OPEN,
    };
    const session = createEngine(schema, { input, env: { lookup: port }, ports: {} });
    // Opening the session evaluated only non-overridden row 4 (1 lookup).
    expect(lookups).toBe(1);
    lookups = 0;

    // Field-wide explanation skips item rules completely: 0 lookups, status UNKNOWN, no evidence.
    const fieldWide = session.explainField('f_line', undefined, {
      includePreOverrideDefaults: true,
    });
    expect(lookups).toBe(0);
    const fieldWideRule = ruleEntryOf(fieldWide, 'r_line');
    expect(fieldWideRule.status).toBe('UNKNOWN');
    expect(fieldWideRule.overridden).toBeUndefined();
    expect(Object.hasOwn(fieldWideRule, 'preOverrideDefault')).toBe(false);

    // Single-row explanation for numeric row `2` evaluates ONLY row `2` (1 lookup, not 5),
    // preserves `$i = 1` and `$prev.f_qty = 2`, and ignores string-keyed row `'2'` on `f_str_rows`.
    const rowTwo = session.explainField('f_line', 2, { includePreOverrideDefaults: true });
    expect(lookups).toBe(1);
    // `3 * 10 + 1 + 2 = 33`
    expect(explanationOfRule(rowTwo, 'r_line', 2)).toEqual({
      ruleId: 'r_line',
      targetFieldId: 'f_line',
      overrideFieldId: 'f_flag',
      rowKey: 2,
      overridden: true,
      outcome: 'value',
      value: 33,
      canonicalDigest: canonicalHashOwned(33),
    });
    const strRuleOnNumericAsk = ruleEntryOf(rowTwo, 'r_str_line');
    expect(strRuleOnNumericAsk.status).toBe('UNKNOWN');
    expect(Object.hasOwn(strRuleOnNumericAsk, 'preOverrideDefault')).toBe(false);

    // Non-overridden row `4` performs 0 lookups and carries no pre-override evidence.
    lookups = 0;
    const rowFour = session.explainField('f_line', 4, { includePreOverrideDefaults: true });
    expect(lookups).toBe(0);
    const rowFourRule = ruleEntryOf(rowFour, 'r_line', 4);
    expect(rowFourRule.status).toBe('PASS');
    expect(Object.hasOwn(rowFourRule, 'preOverrideDefault')).toBe(false);

    // Asking for string `'2'` against the integer-keyed array refuses as missing with 0 lookups.
    lookups = 0;
    expect(() => session.explainField('f_line', '2', { includePreOverrideDefaults: true })).toThrow(
      AxiomError,
    );
    expect(lookups).toBe(0);

    // Asking for string `'2'` against the string-keyed array evaluates ONLY row `'2'` (1 lookup).
    const strRowTwo = session.explainField('f_str_line', '2', {
      includePreOverrideDefaults: true,
    });
    expect(lookups).toBe(1);
    expect(explanationOfRule(strRowTwo, 'r_str_line', '2')).toEqual({
      ruleId: 'r_str_line',
      targetFieldId: 'f_str_line',
      overrideFieldId: 'f_str_flag',
      rowKey: '2',
      overridden: true,
      outcome: 'value',
      value: 5,
      canonicalDigest: canonicalHashOwned(5),
    });
  });
});
