import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { CompileResult } from '@azx-pbc/axiom-compiler';
import { artifactBehaviour } from '@azx-pbc/axiom-runtime';
import type { CompiledRule, CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The member an `item`-scope rule writes or constrains, `spec/semantics/rules-v1.md`
 * `RULES-1.1.11` and `RULES-5.1.3`.
 *
 * An item writer, `required` or `enabled` rule names its target member, and only a direct,
 * non-key member of a top-level array is admitted; one writer owns each `(array, member)`
 * pair. A rule whose read set reaches its own target is refused, because it has no first
 * value — a `validate` is exempt, since reading what it judges is its function.
 */

const MESSAGES = { 'validate.row': { en: 'The row is not acceptable.' } };

const FIELDS: readonly Record<string, unknown>[] = [
  {
    fieldId: 'f_lines',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row' },
    fields: [
      { fieldId: 'f_row', primitive: 'string', control: 'text' },
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_rate', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_label', primitive: 'string', control: 'text' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
      {
        fieldId: 'f_inner',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_inner_row' },
        fields: [
          { fieldId: 'f_inner_row', primitive: 'string', control: 'text' },
          { fieldId: 'f_inner_amount', primitive: 'decimal', control: 'decimal' },
        ],
      },
    ],
  },
  { fieldId: 'f_loose', primitive: 'decimal', control: 'decimal' },
  { fieldId: 'f_loose_seen', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_loose_reading', primitive: 'decimal', control: 'decimal' },
];

/** One item-scope writer unless a case states its kind and expression. */
function itemRule(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ruleId: 'r_inline',
    kind: 'compute',
    scope: 'item',
    fieldId: 'f_lines',
    targetFieldId: 'f_total',
    evaluateOn: 'client',
    expr: '$it.f_amount * $it.f_rate',
    ...extra,
  };
}

/** One validate rule about the row, so a document can carry a rule the case is not about. */
function unrelatedRule(): Record<string, unknown> {
  return {
    ruleId: 'r_unrelated',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_loose',
    severity: 'warn',
    evaluateOn: 'client',
    messageKey: 'validate.row',
    expr: 'present(f_loose)',
  };
}

function compileDocument(rules: readonly unknown[]): CompileResult {
  return compile(
    JSON.stringify({
      schemaId: 'item_targets',
      schemaVersion: 1,
      exprVersion: 1,
      fields: FIELDS,
      messages: MESSAGES,
      rules,
    }),
  );
}

function schemaOf(result: CompileResult): CompiledSchema {
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.schema;
}

function failures(
  result: CompileResult,
): readonly { readonly code: string; readonly path: string; readonly detail: string }[] {
  if (result.ok) throw new Error('the document compiled when it should not have');
  return result.diagnostics;
}

const NESTED_ITEM_ARRAY_DETAIL =
  'Item-scoped rules on nested record arrays are not supported in v1; move this array to the top level or remove the item-scoped rule.';

describe('an item-scoped rule that must name its target', () => {
  it.each([
    ['compute', { kind: 'compute' }],
    ['required', { kind: 'required', expr: 'present($it.f_amount)' }],
    ['enabled', { kind: 'enabled', expr: 'present($it.f_flag)' }],
  ])('refuses a target-less %s rule at the target member', (kind, extra) => {
    const document = itemRule({ ...extra, targetFieldId: undefined });
    const diagnostics = failures(compileDocument([document]));
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      code: 'INVALID_RULE_SCOPE',
      path: '$.rules[0].targetFieldId',
    });
    expect(diagnostics[0]?.detail).toContain(kind);
  });

  it('admits a validate rule that speaks about the whole row', () => {
    const rule = {
      ruleId: 'r_row',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_lines',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'validate.row',
      expr: 'present($it.f_amount)',
    };
    const [compiled] = schemaOf(compileDocument([rule])).rules ?? [];
    expect(compiled?.scope).toBe('item');
    expect(compiled?.targetFieldId).toBeUndefined();
  });

  it('refuses a target that is not a direct member of the array, naming the array', () => {
    const diagnostics = failures(compileDocument([itemRule({ targetFieldId: 'f_loose' })]));
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      code: 'INVALID_RULE_SCOPE',
      path: '$.rules[0].targetFieldId',
    });
    expect(diagnostics[0]?.detail).toContain('f_lines');
    expect(diagnostics[0]?.detail).toContain('f_loose');
  });

  it('refuses the natural row key as a target', () => {
    // A row key identifies the row rather than holding a value a rule may write, so
    // retargeting it would let a rule rewrite row identity.
    const diagnostics = failures(compileDocument([itemRule({ targetFieldId: 'f_row' })]));
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      code: 'INVALID_RULE_SCOPE',
      path: '$.rules[0].targetFieldId',
    });
    expect(diagnostics[0]?.detail).toContain('f_row');
  });

  it('admits another direct member of the same row', () => {
    const document = itemRule({ targetFieldId: 'f_amount', expr: '$it.f_rate' });
    expect(schemaOf(compileDocument([document])).rules?.[0]?.targetFieldId).toBe('f_amount');
  });
});

describe('an item-scoped rule whose target crosses a nested array', () => {
  it('refuses an item defaultCompute whose override is not a member of the same row', () => {
    const rule = itemRule({
      kind: 'defaultCompute',
      overrideFieldId: 'f_loose',
      expr: '$it.f_amount * $it.f_rate',
    });
    const diagnostics = failures(compileDocument([rule]));
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      code: 'INVALID_RULE_SCOPE',
      path: '$.rules[0].overrideFieldId',
    });
    expect(diagnostics[0]?.detail).toContain('f_loose');
  });

  it('admits an item defaultCompute whose override is a sibling member', () => {
    const rule = itemRule({
      kind: 'defaultCompute',
      overrideFieldId: 'f_label',
      expr: '$it.f_amount * $it.f_rate',
    });
    const [compiled] = schemaOf(compileDocument([rule])).rules ?? [];
    expect(compiled?.targetFieldId).toBe('f_total');
    expect(compiled?.overrideFieldId).toBe('f_label');
  });

  it('refuses a fieldId that names an array declared inside another array', () => {
    const document = itemRule({
      fieldId: 'f_inner',
      targetFieldId: 'f_inner_amount',
      expr: '$it.f_inner_amount * $it.f_inner_amount',
    });
    const diagnostics = failures(compileDocument([document]));
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      code: 'INVALID_RULE_SCOPE',
      path: '$.rules[0].fieldId',
    });
    expect(diagnostics[0]?.detail).toBe(NESTED_ITEM_ARRAY_DETAIL);
  });

  it('refuses a targetFieldId reached through an inner array', () => {
    const diagnostics = failures(compileDocument([itemRule({ targetFieldId: 'f_inner_amount' })]));
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      code: 'INVALID_RULE_SCOPE',
      path: '$.rules[0].targetFieldId',
    });
    expect(diagnostics[0]?.detail).toBe(NESTED_ITEM_ARRAY_DETAIL);
  });

  it('refuses an array a record holds, naming the container and the repair', () => {
    // The array is declared, just not at the top level. Left to the expression pass it was
    // reported as an undeclared array at `$.rules[n].expr`, which names neither the cause nor
    // a repair.
    const result = compile(
      JSON.stringify({
        schemaId: 'item_targets',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_block',
            primitive: 'record',
            fields: [
              {
                fieldId: 'f_rows',
                primitive: 'array',
                rowKey: { mode: 'natural', fieldId: 'f_row_key' },
                fields: [
                  { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
                  { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
                  { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
                ],
              },
            ],
          },
        ],
        messages: MESSAGES,
        rules: [
          {
            ruleId: 'r_row_total',
            kind: 'compute',
            scope: 'item',
            fieldId: 'f_rows',
            targetFieldId: 'f_total',
            evaluateOn: 'client',
            expr: '$it.f_qty * 2',
          },
        ],
      }),
    );
    const diagnostics = failures(result);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      code: 'INVALID_RULE_SCOPE',
      path: '$.rules[0].fieldId',
    });
    expect(diagnostics[0]?.detail).toContain('f_block');
    expect(diagnostics[0]?.detail).toContain('top level');
  });
});

describe('an item writer whose expression does not produce the target', () => {
  it('refuses the primitive mismatch, naming the target and both types', () => {
    const diagnostics = failures(
      compileDocument([itemRule({ targetFieldId: 'f_amount', expr: '$it.f_label' })]),
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      code: 'TYPE_MISMATCH',
      path: '$.rules[0].expr',
    });
    expect(diagnostics[0]?.detail).toContain('f_amount');
    expect(diagnostics[0]?.detail).toContain('decimal');
    expect(diagnostics[0]?.detail).toContain('string');
  });
});

describe('a writer that names a row member outside `item` scope', () => {
  // A row member holds one value per row, so a writer that does not address a row cannot say
  // which value it produced. `RULES-1.1.11` makes `item` scope with `targetFieldId` the one
  // spelling of that write, so the declaration-wide spelling is refused where it is authored.
  it.each([
    ['compute', 'field', 'f_total', {}],
    ['compute', 'record', 'f_total', {}],
    ['defaultCompute', 'field', 'f_total', { overrideFieldId: 'f_loose_seen' }],
  ])(
    'refuses a %s %s-scope writer of a row member at the field it names',
    (kind, scope, fieldId, extra) => {
      const diagnostics = failures(
        compileDocument([
          {
            ruleId: 'r_declaration',
            kind,
            scope,
            fieldId,
            ...extra,
            evaluateOn: 'client',
            expr: 'null',
          },
        ]),
      );
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]).toMatchObject({
        code: 'INVALID_RULE_SCOPE',
        path: '$.rules[0].fieldId',
      });
      expect(diagnostics[0]?.detail).toContain('f_total');
      expect(diagnostics[0]?.detail).toContain('f_lines');
      expect(diagnostics[0]?.detail).toContain('targetFieldId');
    },
  );

  it('refuses a row member an array inside a record holds', () => {
    const result = compile(
      JSON.stringify({
        schemaId: 'item_targets',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_block',
            primitive: 'record',
            fields: [
              {
                fieldId: 'f_rows',
                primitive: 'array',
                rowKey: { mode: 'assigned' },
                fields: [{ fieldId: 'f_total', primitive: 'integer', control: 'integer' }],
              },
            ],
          },
        ],
        rules: [
          {
            ruleId: 'r_declaration',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_total',
            evaluateOn: 'client',
            expr: '7',
          },
        ],
      }),
    );
    const diagnostics = failures(result);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      code: 'INVALID_RULE_SCOPE',
      path: '$.rules[0].fieldId',
    });
    expect(diagnostics[0]?.detail).toContain('f_rows');
  });

  it('still admits a writer of a record member, which is not a row', () => {
    const result = compile(
      JSON.stringify({
        schemaId: 'item_targets',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_block',
            primitive: 'record',
            fields: [{ fieldId: 'f_inside', primitive: 'integer', control: 'integer' }],
          },
        ],
        rules: [
          {
            ruleId: 'r_inside',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_inside',
            evaluateOn: 'client',
            expr: '7',
          },
        ],
      }),
    );
    expect(schemaOf(result).rules?.[0]?.fieldId).toBe('f_inside');
  });
});

describe('a required rule that names a row member outside `item` scope', () => {
  // `required` is a condition, and a member of an array holds one value per row. A
  // `field`-scoped requirement runs once against the record and cannot say which row it
  // constrains, so it is refused at the field it names. `item` scope with the array in
  // `fieldId` and the member in `targetFieldId` is the one spelling of it in v1.
  it('refuses the declaration-wide spelling and names the item-scoped repair', () => {
    const diagnostics = failures(
      compileDocument([
        {
          ruleId: 'r_description_required',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_label',
          evaluateOn: 'client',
          expr: 'true',
        },
      ]),
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      code: 'INVALID_RULE_SCOPE',
      path: '$.rules[0].fieldId',
    });
    expect(diagnostics[0]?.detail).toContain('f_label');
    expect(diagnostics[0]?.detail).toContain('f_lines');
    expect(diagnostics[0]?.detail).toContain('scope: "item"');
    expect(diagnostics[0]?.detail).toContain('fieldId: "f_lines"');
    expect(diagnostics[0]?.detail).toContain('targetFieldId: "f_label"');
  });

  it('still admits an item-scoped requirement on the same member', () => {
    const document = {
      ruleId: 'r_description_required',
      kind: 'required',
      scope: 'item',
      fieldId: 'f_lines',
      targetFieldId: 'f_label',
      evaluateOn: 'client',
      expr: 'true',
    };
    expect(schemaOf(compileDocument([document])).rules?.[0]?.targetFieldId).toBe('f_label');
  });
});

describe('one writer per array member', () => {
  it('refuses two item writers of one target', () => {
    const diagnostics = failures(
      compileDocument([
        itemRule({ ruleId: 'r_one' }),
        itemRule({ ruleId: 'r_two', expr: '$it.f_amount * $it.f_rate' }),
      ]),
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      code: 'DUPLICATE_WRITER',
      path: '$.rules[1].targetFieldId',
    });
  });

  it('admits two item writers of different targets of one array', () => {
    const rules = [
      itemRule({ ruleId: 'r_total', targetFieldId: 'f_total' }),
      itemRule({ ruleId: 'r_label', targetFieldId: 'f_label', expr: '$it.f_note' }),
    ];
    const compiled = schemaOf(compileDocument(rules)).rules ?? [];
    expect(compiled.map((rule) => rule.targetFieldId)).toEqual(['f_total', 'f_label']);
  });

  it('refuses a container writer and a writer of one of its row members', () => {
    // The container's value carries every member of every row, so the two writers would each
    // answer for the same value and a read and the export could disagree.
    const container = {
      ruleId: 'r_container',
      kind: 'compute',
      scope: 'array',
      fieldId: 'f_lines',
      evaluateOn: 'client',
      expr: '[]',
    };
    for (const rules of [
      [container, itemRule({ ruleId: 'r_member' })],
      [itemRule({ ruleId: 'r_member' }), container],
    ]) {
      const diagnostics = failures(compileDocument(rules));
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]).toMatchObject({ code: 'DUPLICATE_WRITER' });
      // The refusal names the second writer, which is the declaration an author can move.
      expect(diagnostics[0]?.path).toBe(
        rules[1] === container ? '$.rules[1].fieldId' : '$.rules[1].targetFieldId',
      );
      expect(diagnostics[0]?.detail).toContain('f_lines');
      expect(diagnostics[0]?.detail).toContain('f_total');
    }
  });

  it('refuses a record writer and a writer of one of its members', () => {
    const record = {
      fieldId: 'f_record',
      primitive: 'record',
      fields: [{ fieldId: 'f_record_amount', primitive: 'decimal', control: 'decimal' }],
    };
    const result = compile(
      JSON.stringify({
        schemaId: 'item_targets',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [...FIELDS, record],
        messages: MESSAGES,
        rules: [
          {
            ruleId: 'r_record',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_record',
            evaluateOn: 'client',
            expr: 'null',
          },
          {
            ruleId: 'r_member',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_record_amount',
            evaluateOn: 'client',
            expr: 'null',
          },
        ],
      }),
    );
    const diagnostics = failures(result);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      code: 'DUPLICATE_WRITER',
      path: '$.rules[1].fieldId',
    });
    expect(diagnostics[0]?.detail).toContain('f_record_amount');
  });
});

describe('an item-scoped rule that reads its own target', () => {
  it.each([
    ['an explicit member read', 'required', '$it.f_amount != null'],
    ['a bare row binder', 'required', 'present($it)'],
    ['a bare previous-row binder', 'required', 'present($prev)'],
    ['a bare next-row binder', 'required', 'present($next)'],
  ])('refuses a required rule through %s', (_label, kind, expr) => {
    const diagnostics = failures(
      compileDocument([
        itemRule({
          kind,
          targetFieldId: 'f_amount',
          expr,
        }),
      ]),
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ code: 'CYCLE_DETECTED', path: '$.rules[0].expr' });
    expect(diagnostics[0]?.detail).toContain('f_amount');
  });

  it.each([
    ['a previous-row member read', '$prev.f_amount != null'],
    ['a next-row member read', '$next.f_amount != null'],
  ])('admits %s, which names another row rather than its own target', (_label, expr) => {
    // `RULES-5.1.3` refuses a target read "through a bare `$it`, `$prev` or `$next`". A member
    // read on `$prev`/`$next` is the sibling row's value, so it can never make this row's
    // requirement or value depend on itself.
    const compiled = schemaOf(
      compileDocument([itemRule({ kind: 'required', targetFieldId: 'f_amount', expr })]),
    ).rules?.[0];
    expect(compiled?.targetFieldId).toBe('f_amount');
  });

  it('refuses a writer reading the member it writes', () => {
    const diagnostics = failures(
      compileDocument([itemRule({ targetFieldId: 'f_total', expr: '$it.f_total * $it.f_rate' })]),
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ code: 'CYCLE_DETECTED', path: '$.rules[0].expr' });
  });

  it.each([
    ['a bare row binder', 'present($it)'],
    ['a bare previous-row binder', 'present($prev)'],
    ['a bare next-row binder', 'present($next)'],
  ])('refuses a writer through %s, which carries every member of the row', (_label, expr) => {
    // The `required` arm above pins the same read shapes; the writer shares the walk that
    // turns a bare binder into every member of the row, so it must refuse them too. The
    // target is boolean so the expression's own primitive is admissible and the cycle is the
    // only refusal the document can earn.
    const diagnostics = failures(compileDocument([itemRule({ targetFieldId: 'f_flag', expr })]));
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ code: 'CYCLE_DETECTED', path: '$.rules[0].expr' });
    expect(diagnostics[0]?.detail).toContain('f_flag');
  });

  it('admits a previous-row member read in an item compute', () => {
    // A writer may read the sibling row's member while writing a member of its own row. The
    // member it writes stays refused through every path — `$it.f_total` above, and
    // `$prev.f_total` for a writer of `f_total` through the field-level graph.
    const compiled = schemaOf(
      compileDocument([
        itemRule({ targetFieldId: 'f_rate', expr: '$it.f_amount + $prev.f_total' }),
      ]),
    ).rules?.[0];
    expect(compiled?.targetFieldId).toBe('f_rate');
  });

  it.each(['$prev.f_total + $it.f_amount', '$next.f_total + $it.f_amount'])(
    'refuses a writer that reads its own target through a sibling row: %s',
    (expr) => {
      // The row-scoped walk admits sibling members, but the field-level graph cannot
      // distinguish rows. Reading the very member written is still a cycle, not a running total.
      const diagnostics = failures(compileDocument([itemRule({ targetFieldId: 'f_total', expr })]));
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]).toMatchObject({ code: 'CYCLE_DETECTED', path: '$.rules[0].expr' });
      expect(diagnostics[0]?.detail).toContain('f_total');
    },
  );

  it('does not mistake a comprehension’s bare binder for the enclosing item row', () => {
    const result = compile(
      JSON.stringify({
        schemaId: 'item_targets',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          ...FIELDS,
          {
            fieldId: 'f_factors',
            primitive: 'array',
            control: 'tags',
            items: { primitive: 'integer' },
            rowKey: { mode: 'assigned' },
          },
        ],
        messages: MESSAGES,
        rules: [
          itemRule({
            targetFieldId: 'f_amount',
            expr: 'sum(factor in f_factors: $it)',
          }),
        ],
      }),
    );
    // The aggregate's `$it` is the current factor, not the row whose `f_amount` is written.
    expect(schemaOf(result).rules?.[0]?.targetFieldId).toBe('f_amount');
  });

  it('refuses an enabled rule reading the control it disables', () => {
    const diagnostics = failures(
      compileDocument([
        itemRule({ kind: 'enabled', targetFieldId: 'f_flag', expr: 'present($it.f_flag)' }),
      ]),
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ code: 'CYCLE_DETECTED', path: '$.rules[0].expr' });
  });

  it('refuses a target reached through another computed member, naming the chain', () => {
    const diagnostics = failures(
      compileDocument([
        itemRule({ ruleId: 'r_total', targetFieldId: 'f_total', expr: '$it.f_rate' }),
        itemRule({ ruleId: 'r_rate', targetFieldId: 'f_rate', expr: '$it.f_total' }),
      ]),
    );
    expect(diagnostics.map((diagnostic) => `${diagnostic.code} ${diagnostic.path}`)).toEqual([
      'CYCLE_DETECTED $.rules[0].expr',
      'CYCLE_DETECTED $.rules[1].expr',
    ]);
    expect(diagnostics[0]?.detail).toContain('r_rate');
  });

  it('admits a validate rule reading the value it judges', () => {
    // `validate` is exempt: reading its own target is its function.
    const rule = {
      ruleId: 'r_row',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_lines',
      targetFieldId: 'f_amount',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'validate.row',
      expr: 'present($it.f_amount)',
    };
    expect(schemaOf(compileDocument([rule])).rules?.[0]?.targetFieldId).toBe('f_amount');
  });
});

describe('an enabled rule outside `item` scope that reads the control it disables', () => {
  // The self-lock `RULES-2.1.6` refuses is a property of the kind, not of the scope: a
  // field-scope `enabled` reading its own field disables its own control exactly when the
  // value could be corrected, and the write guard then agrees with it (`DISABLED`).
  it('refuses a field-scope rule reading its own field', () => {
    const diagnostics = failures(
      compileDocument([
        {
          ruleId: 'r_guarded',
          kind: 'enabled',
          scope: 'field',
          fieldId: 'f_loose',
          evaluateOn: 'client',
          expr: 'present(f_loose)',
        },
      ]),
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ code: 'CYCLE_DETECTED', path: '$.rules[0].expr' });
    expect(diagnostics[0]?.detail).toContain('f_loose');
    expect(diagnostics[0]?.detail).toContain('self-lock');
  });

  it('refuses a record-scope rule reading one field of its target list', () => {
    const diagnostics = failures(
      compileDocument([
        {
          ruleId: 'r_guarded',
          kind: 'enabled',
          scope: 'record',
          fieldIds: ['f_loose', 'f_loose_seen'],
          evaluateOn: 'client',
          expr: 'f_loose_seen',
        },
      ]),
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ code: 'CYCLE_DETECTED', path: '$.rules[0].expr' });
    expect(diagnostics[0]?.detail).toContain('f_loose_seen');
  });

  it('refuses a target reached through another computed field, naming the chain', () => {
    const diagnostics = failures(
      compileDocument([
        {
          ruleId: 'r_computed',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_loose_reading',
          evaluateOn: 'client',
          expr: 'f_loose',
        },
        {
          ruleId: 'r_guarded',
          kind: 'enabled',
          scope: 'field',
          fieldId: 'f_loose',
          evaluateOn: 'client',
          expr: 'present(f_loose_reading)',
        },
      ]),
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ code: 'CYCLE_DETECTED', path: '$.rules[1].expr' });
    expect(diagnostics[0]?.detail).toContain('r_computed');
  });

  it('admits a field-scope rule reading a sibling field', () => {
    const compiled = schemaOf(
      compileDocument([
        {
          ruleId: 'r_guarded',
          kind: 'enabled',
          scope: 'field',
          fieldId: 'f_loose',
          evaluateOn: 'client',
          expr: 'f_loose_seen',
        },
      ]),
    ).rules?.[0];
    expect(compiled?.fieldId).toBe('f_loose');
  });
});

describe('a required rule condition that reads its own field', () => {
  function requiredRule(expr: string, fieldId = 'f_loose'): Record<string, unknown> {
    return {
      ruleId: 'r_loose_required',
      kind: 'required',
      scope: 'field',
      fieldId,
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.row',
      expr,
    };
  }

  it('refuses a condition reading the field it makes required, at field scope', () => {
    // `expr` is the condition under which the field is required, not a presence test: the
    // engine decides presence itself, so `present(f_loose)` can never make the field required.
    const diagnostics = failures(compileDocument([requiredRule('present(f_loose)')]));
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      code: 'CYCLE_DETECTED',
      path: '$.rules[0].expr',
    });
    expect(diagnostics[0]?.detail).toContain('condition under which the field is required');
    expect(diagnostics[0]?.detail).toContain('`true`');
  });

  it('refuses a condition that reaches the field through a computed value', () => {
    // `f_loose_seen` is computed from `f_loose`, so a condition reading it still depends on
    // the field it makes required; RULES-5.1.3 refuses the transitive read.
    const seen = {
      ruleId: 'r_seen',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_loose_seen',
      evaluateOn: 'client',
      expr: 'present(f_loose)',
    };
    const diagnostics = failures(compileDocument([seen, requiredRule('f_loose_seen')]));
    expect(diagnostics[0]).toMatchObject({ code: 'CYCLE_DETECTED', path: '$.rules[1].expr' });
    expect(diagnostics[0]?.detail).toContain('`f_loose`');
    expect(diagnostics[0]?.detail).toContain('`r_seen`');
  });

  it('admits `true` as an unconditional requirement', () => {
    const result = compileDocument([requiredRule('true')]);
    expect(schemaOf(result).rules?.[0]?.expr).toEqual({
      kind: 'literal',
      domain: 'boolean',
      value: true,
    });
  });

  it('admits a message argument that names the field the rule requires', () => {
    // Only the condition decides requiredness; a message parameter naming the same field is
    // a value the message renders, not a read that makes the requirement conditional.
    const rule = requiredRule('true');
    rule['params'] = { value: 'f_loose' };
    expect(schemaOf(compileDocument([rule])).rules?.[0]?.params).toEqual({
      value: { kind: 'path', path: 'f_loose' },
    });
  });
});

describe('the compiled artifact of an item writer', () => {
  it('carries the target member into the rule and the device stub', () => {
    // The target is what addresses one row member, so it is identity rather than
    // presentation and survives the server rule's client stub.
    const server = itemRule({
      evaluateOn: 'server',
      targetFieldId: 'f_amount',
      expr: '$it.f_rate',
    });
    const result = compile(
      JSON.stringify({
        schemaId: 'item_targets',
        schemaVersion: 1,
        exprVersion: 1,
        fields: FIELDS,
        rules: [server],
      }),
      { target: 'client' },
    );
    const rule: CompiledRule | undefined = schemaOf(result).rules?.[0];
    expect(rule?.targetFieldId).toBe('f_amount');
    expect(rule?.evaluateOn).toBe('server');
  });

  it('changes only its own ruleHash when only the target changes', () => {
    const left = schemaOf(
      compileDocument([
        itemRule({ targetFieldId: 'f_amount', expr: '$it.f_rate' }),
        unrelatedRule(),
      ]),
    );
    const right = schemaOf(
      compileDocument([
        itemRule({ targetFieldId: 'f_total', expr: '$it.f_rate' }),
        unrelatedRule(),
      ]),
    );
    const rulesOf = (schema: CompiledSchema): ReadonlyMap<string, string> =>
      new Map(artifactBehaviour(schema).rules.map((rule) => [rule.ruleId, rule.ruleHash]));
    const leftRules = rulesOf(left);
    const rightRules = rulesOf(right);
    expect(rightRules.get('r_inline')).not.toBe(leftRules.get('r_inline'));
    expect(rightRules.get('r_unrelated')).toBe(leftRules.get('r_unrelated'));
  });
});
