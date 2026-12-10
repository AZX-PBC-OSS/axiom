import { describe, expect, it } from 'vitest';
import { canonicalHashOwned, evaluate, explain, exportSubmission } from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CallOperator,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationExplanation,
  EvaluationInput,
  EvaluationReport,
  ExprNode,
  LookupPort,
  PreOverrideDefaultEvidence,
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

function explanationOfRule(
  explanation: EvaluationExplanation,
  ruleId: string,
  rowKey?: string | number,
): PreOverrideDefaultEvidence | undefined {
  return explanation.rules.find(
    (rule) => rule.ruleId === ruleId && (rowKey === undefined || rule.rowKey === rowKey),
  )?.preOverrideDefault;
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
      expect(Object.hasOwn(explanation.rules[0] ?? {}, 'preOverrideDefault')).toBe(false);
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
    expect(Object.hasOwn(sealed.rules[0] ?? {}, 'preOverrideDefault')).toBe(false);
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
      expect(Object.hasOwn(explanation.rules[0] ?? {}, 'preOverrideDefault')).toBe(false);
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
    expect(Object.hasOwn(explanation.rules[0] ?? {}, 'preOverrideDefault')).toBe(false);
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

  it('matches the inactive companion when a folded rule reads a later writer', () => {
    const schema = artifact(
      [
        ...BASE_FIELDS,
        { fieldId: 'f_gap', primitive: 'integer', control: 'integer' },
        {
          fieldId: 'f_secret',
          primitive: 'integer',
          control: 'integer',
          onHide: 'exclude',
        },
      ],
      [
        defaultRule('r_total', 'f_total', 'f_override', {
          kind: 'if',
          args: [call('rule_ok', [text('r_check')]), int(20), int(0)],
        }),
        {
          ruleId: 'r_gap',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_gap',
          evaluateOn: 'client',
          expr: path('f_total'),
        },
        {
          ruleId: 'r_check',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_gap',
          evaluateOn: 'client',
          messageKey: 'gap_matches',
          expr: { kind: 'compare', op: '==', args: [path('f_gap'), int(0)] },
        },
        visibleRule('r_hide_secret', 'f_secret', false),
      ],
    );
    const input: EvaluationInput = {
      values: { ...overriddenInput().values, f_gap: 0, f_secret: 5 },
      overlay: OPEN,
    };
    const evidence = explanationOfRule(
      explain(schema, input, {}, { includePreOverrideDefaults: true }),
      'r_total',
    );
    const inactive = evaluate(schema, {
      values: { f_base: 10, f_total: 77, f_gap: 0, f_secret: 5 },
      overlay: OPEN,
    });
    expect(valueOfRule(inactive, 'r_total')).toBe(20);
    expect(evidence).toMatchObject({ outcome: 'value', value: 20 });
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
    expect(explanation.rules[0]?.overridden).toBe(true);
    expect(Object.hasOwn(explanation.rules[0] ?? {}, 'preOverrideDefault')).toBe(false);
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
    const rule = explanation.rules.find((entry) => entry.ruleId === 'r_line');
    expect(rule?.rowKey).toBeUndefined();
    expect(rule?.preOverrideDefault).toMatchObject({ outcome: 'value', value: 20 });
    expect(Object.hasOwn(rule?.preOverrideDefault ?? {}, 'rowKey')).toBe(false);
  });
});

describe('pre-override evidence at the disclosure boundary', () => {
  const SECRET_FIELDS: readonly CompiledField[] = [
    ...BASE_FIELDS,
    { fieldId: 'f_secret', primitive: 'integer', control: 'integer' },
  ];

  function secretArtifact(expr: ExprNode): CompiledSchema {
    return artifact(SECRET_FIELDS, [defaultRule('r_total', 'f_total', 'f_override', expr)]);
  }

  function explanationFor(
    schema: CompiledSchema,
    input: EvaluationInput,
  ): PreOverrideDefaultEvidence | undefined {
    return explanationOfRule(
      explain(schema, input, {}, { includePreOverrideDefaults: true }),
      'r_total',
    );
  }

  const baseValues = { f_base: 10, f_total: 77, f_secret: 5, f_override: true };

  it('withholds evidence for a target the report may not deliver', () => {
    const maskedTarget: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      allowMaskedRead: ['f_total'],
      rules: [{ kind: 'exact', match: 'f_total', access: 'masked' }],
    };
    expect(
      explanationFor(secretArtifact(path('f_secret')), {
        values: baseValues,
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
        values: { ...baseValues, f_gate: 0 },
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
      values: { ...baseValues, f_gate: 0 },
      overlay: OPEN,
    };
    expect(exportSubmission(schema, input)).not.toHaveProperty('f_secret');
    expect(explanationFor(schema, input)?.outcome).toBe('withheld');
  });

  it('withholds evidence whose expression read a mask lifted only for expressions', () => {
    const liftedMask: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      allowMaskedRead: ['f_secret'],
      rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
    };
    const input: EvaluationInput = { values: baseValues, overlay: liftedMask };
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
      explanationFor(secretArtifact(path('f_secret')), { values: baseValues, overlay: stored })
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
      values: baseValues,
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
        values: baseValues,
        overlay: stored,
        sessionWrites: [{ fieldId: 'f_secret' }],
      })?.outcome,
    ).toBe('withheld');
  });

  it('withholds evidence whose expression read a host-redacted value, never the sentinel', () => {
    const evidence = explanationFor(secretArtifact(path('f_secret')), {
      values: baseValues,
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
        values: baseValues,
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
      values: baseValues,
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
