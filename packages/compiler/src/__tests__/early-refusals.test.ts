import { describe, expect, it } from 'vitest';
import { checkSchema, compile } from '@azx-pbc/axiom-compiler';
import type { CompileResult, SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import { MAX_DIAGNOSTIC_LIST_ITEMS } from '../expr/values/code-points.js';

/**
 * The checks that prove a document wrong from the document alone, pushed as far forward as the
 * compiler can honestly reach them.
 *
 * Each case states one defect the authored document can prove without evaluating anything: an
 * option code no declaration admits, a layout step no document declares, a table, rule or step
 * reference that names nothing, a writer literal outside its field's domain, and a construct
 * whose only possible effect is none. The cases pin the code, the slot the diagnostic points at,
 * and the repair the message names, because those are the three facts a repair loop acts on.
 *
 * A dead construct is a warning rather than a refusal. The principle: a diagnostic refuses a
 * document only when the document alone proves the construct cannot mean what it appears to; a
 * construct that can only be inert may still be a deliberate constant (a `visible: false` rule
 * hides a field on purpose, a `compute: false` writes a constant), so it states advice and the
 * author stays in control. The warning codes name the construct (`UNSATISFIABLE_CONDITION`,
 * `EMPTY_STEP`, `UNUSED_FIELD`), so a host shows the advice beside the artifact without refusing
 * the edit.
 */

const OK = 'm.ok';
const GOLD = 'm.gold';
const SILVER = 'm.silver';

interface Field {
  fieldId: string;
  primitive: string;
  control?: string;
  options?: readonly { code: string; labelKey: string }[];
  readonly [member: string]: unknown;
}

function field(fieldId: string, primitive: string, control?: string): Field {
  return { fieldId, primitive, ...(control === undefined ? {} : { control }) };
}

const PLAN_OPTIONS = [
  { code: 'gold', labelKey: GOLD },
  { code: 'silver', labelKey: SILVER },
] as const;

interface DocumentShape {
  schemaId: string;
  schemaVersion: number;
  exprVersion: number;
  fields: readonly Field[];
  messages: Record<string, Record<string, string>>;
  rules: readonly unknown[];
  primaryGateId?: string;
  primaryScreenId?: string;
  layout?: readonly unknown[];
}

function base(): DocumentShape {
  return {
    schemaId: 'early_refusals',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_plan', primitive: 'string', control: 'select', options: PLAN_OPTIONS },
      field('f_name', 'string', 'text'),
      field('f_count', 'integer', 'integer'),
    ],
    messages: {
      [OK]: { en: 'OK' },
      [GOLD]: { en: 'Gold' },
      [SILVER]: { en: 'Silver' },
    },
    rules: [],
  };
}

function optionDomainDocument(
  total: number,
  rule: Record<string, unknown>,
  tailCode?: string,
): DocumentShape {
  const options = Array.from({ length: total }, (_, index) => ({
    code:
      tailCode !== undefined && index === total - 1
        ? tailCode
        : `opt_${String(index).padStart(2, '0')}`,
    labelKey: GOLD,
  }));
  const document = base();
  document.fields = [
    {
      fieldId: 'f_plan',
      primitive: 'string',
      control: 'select',
      options,
    },
    field('f_name', 'string', 'text'),
    field('f_count', 'integer', 'integer'),
  ];
  document.rules = [rule];
  return document;
}

function source(document: DocumentShape): string {
  return JSON.stringify(document);
}

function gate(itemExpr: string, ruleId = 'g_main'): Record<string, unknown> {
  return {
    ruleId,
    kind: 'gate',
    scope: 'record',
    evaluateOn: 'client',
    messageKey: OK,
    expr: 'true',
    gate: { hard: true, items: [{ itemId: 'i_main', expr: itemExpr, messageKey: OK }] },
  };
}

function validate(expr: string, fieldId = 'f_name', ruleId = 'r_check'): Record<string, unknown> {
  return {
    ruleId,
    kind: 'validate',
    scope: 'field',
    fieldId,
    severity: 'block',
    evaluateOn: 'client',
    messageKey: OK,
    expr,
  };
}

function failureOf(result: CompileResult): readonly SchemaDiagnostic[] {
  if (result.ok) throw new Error('the document compiled when it should have failed');
  return result.diagnostics;
}

function diagnostic(
  result: CompileResult,
  code: string,
  path: string,
): SchemaDiagnostic | undefined {
  return failureOf(result).find((entry) => entry.code === code && entry.path === path);
}

describe('closed option codes', () => {
  it('refuses an equality against a code the field does not declare', () => {
    const result = compile(source({ ...base(), rules: [validate('f_plan == "goldn"')] }));
    const entry = diagnostic(result, 'UNKNOWN_OPTION', '$.rules[0].expr');
    expect(entry).toBeDefined();
    expect(entry?.detail).toContain('goldn');
    expect(entry?.detail).toContain('`gold`');
    expect(entry?.detail).toContain('`silver`');
    expect(entry?.detail).toContain('declared');
    expect(entry?.detail).toContain('spell a declared code');
    expect(entry?.suggestions).toContain('gold');
  });

  it('refuses an inequality against a code the field does not declare', () => {
    const result = compile(source({ ...base(), rules: [validate('f_plan != "bronze"')] }));
    expect(diagnostic(result, 'UNKNOWN_OPTION', '$.rules[0].expr')).toBeDefined();
  });

  it('refuses an `in` list naming a code the field does not declare', () => {
    const result = compile(source({ ...base(), rules: [validate('f_plan in ["gold", "goldn"]')] }));
    expect(diagnostic(result, 'UNKNOWN_OPTION', '$.rules[0].expr')).toBeDefined();
  });

  it('refuses a gate item over a closed domain naming a code the field does not declare', () => {
    const result = compile(
      source({ ...base(), rules: [gate('f_plan == "goldn"')], primaryGateId: 'g_main' }),
    );
    const entry = diagnostic(result, 'UNKNOWN_OPTION', '$.rules[0].gate.items[0].expr');
    expect(entry?.detail).toContain('goldn');
    expect(entry?.detail).toContain('gold');
  });

  it('admits a declared code and leaves a field with no declared domain alone', () => {
    const declared = compile(source({ ...base(), rules: [validate('f_plan == "gold"')] }));
    expect(declared.ok).toBe(true);
    const open = compile(source({ ...base(), rules: [validate('f_name == "anything"')] }));
    expect(open.ok).toBe(true);
  });

  it('refuses an option code a field visibleWhen or requiredWhen names', () => {
    for (const member of ['visibleWhen', 'requiredWhen'] as const) {
      const document = base();
      document.fields = [
        ...document.fields,
        {
          fieldId: 'f_conditional',
          primitive: 'string',
          control: 'text',
          [member]: 'f_plan == "goldn"',
        },
      ];
      document.rules = [gate('true')];
      document.primaryGateId = 'g_main';
      document.layout = [{ kind: 'field', fieldId: 'f_conditional' }];
      const result = compile(source(document));
      expect(diagnostic(result, 'UNKNOWN_OPTION', `$.fields[3].${member}`), member).toBeDefined();
    }
  });

  it('refuses an option code a layout visibleWhen names', () => {
    const result = compile(
      source({
        ...base(),
        rules: [],
        layout: [
          {
            kind: 'section',
            titleKey: OK,
            children: [],
            visibleWhen: 'f_plan == "goldn"',
          },
        ],
      }),
    );
    const entry = diagnostic(result, 'UNKNOWN_OPTION', '$.layout[0].visibleWhen');
    expect(entry?.detail).toContain('goldn');
  });

  it('admits every value of a dynamic option source', () => {
    const document = base();
    document.fields = [
      ...document.fields,
      {
        fieldId: 'f_dynamic',
        primitive: 'string',
        control: 'select',
        optionSource: { kind: 'host', sourceId: 'srv_plans' },
      },
    ];
    document.messages = { ...document.messages, 'msg.dynamic': { en: 'Dynamic' } };
    document.rules = [validate('f_dynamic == "anything"', 'f_dynamic')];
    document.layout = [{ kind: 'field', fieldId: 'f_dynamic' }];
    const result = compile(source(document));
    expect(result.ok).toBe(true);
  });

  it('bounds over-long compared and declared option codes in UNKNOWN_OPTION prose while preserving raw suggestions', () => {
    const longDeclared = `${'d'.repeat(80)}_decl_tail`;
    const longCompared = `${'c'.repeat(80)}_cmp_tail`;
    const document = base();
    document.fields = [
      {
        fieldId: 'f_plan',
        primitive: 'string',
        control: 'select',
        options: [{ code: longDeclared, labelKey: GOLD }],
      },
      field('f_name', 'string', 'text'),
      field('f_count', 'integer', 'integer'),
    ];
    document.rules = [validate(`f_plan == "${longCompared}"`)];
    const result = compile(source(document));
    const entry = diagnostic(result, 'UNKNOWN_OPTION', '$.rules[0].expr');
    expect(entry).toBeDefined();
    expect(entry?.detail).toContain(`\`${'c'.repeat(64)}...\``);
    expect(entry?.detail).toContain(`\`${'d'.repeat(64)}...\``);
    expect(entry?.detail).not.toContain('_cmp_tail');
    expect(entry?.detail).not.toContain('_decl_tail');
    expect(entry?.detail).toContain("add the code to the field's `options`");
    expect(entry?.detail).not.toMatch(/add `[^`]*\.\.\.`/);
    expect(entry?.suggestions).toContain(longDeclared);
  });

  it('lists all declared options without a remainder summary at the exact list limit', () => {
    const document = optionDomainDocument(
      MAX_DIAGNOSTIC_LIST_ITEMS,
      validate('f_plan == "missing"'),
    );
    const result = compile(source(document));
    const entry = diagnostic(result, 'UNKNOWN_OPTION', '$.rules[0].expr');
    expect(entry).toBeDefined();
    for (let index = 0; index < MAX_DIAGNOSTIC_LIST_ITEMS; index += 1) {
      expect(entry?.detail).toContain(`\`opt_${String(index).padStart(2, '0')}\``);
    }
    expect(entry?.detail).not.toContain('more');
  });

  it('caps the declared option list in UNKNOWN_OPTION comparison diagnostics and names the remainder', () => {
    const remainder = 13;
    const total = MAX_DIAGNOSTIC_LIST_ITEMS + remainder;
    const tailCode = `opt_${String(total - 1).padStart(2, '0')}_tail`;
    const document = optionDomainDocument(total, validate('f_plan == "missing"'), tailCode);
    const result = compile(source(document));
    const entry = diagnostic(result, 'UNKNOWN_OPTION', '$.rules[0].expr');
    expect(entry).toBeDefined();
    expect(entry?.detail).toContain('`opt_00`');
    expect(entry?.detail).toContain(
      `\`opt_${String(MAX_DIAGNOSTIC_LIST_ITEMS - 1).padStart(2, '0')}\``,
    );
    expect(entry?.detail).toContain(`and ${String(remainder)} more`);
    expect(entry?.detail).not.toContain(
      `opt_${String(MAX_DIAGNOSTIC_LIST_ITEMS).padStart(2, '0')}`,
    );
    expect(entry?.detail).not.toContain(tailCode);
  });
});

describe('layout step references', () => {
  const layout = [
    {
      kind: 'wizard',
      children: [
        {
          kind: 'step',
          stepId: 's_intake',
          titleKey: OK,
          children: [{ kind: 'field', fieldId: 'f_name' }],
        },
      ],
    },
  ];

  it('refuses a step fold naming a step the layout does not declare', () => {
    const result = compile(
      source({
        ...base(),
        rules: [gate('rule_ok_in("s_missing")')],
        primaryGateId: 'g_main',
        layout,
      }),
    );
    const entry = diagnostic(result, 'UNKNOWN_IDENTIFIER', '$.rules[0].gate.items[0].expr');
    expect(entry).toBeDefined();
    expect(entry?.detail).toContain('s_missing');
    expect(entry?.detail).toContain('does not declare');
    expect(entry?.detail).toContain('declared `stepId`');
  });

  it('refuses all three step folds naming an undeclared step', () => {
    for (const op of ['rule_ok_in', 'no_blocking_in', 'required_in']) {
      const result = compile(
        source({
          ...base(),
          rules: [gate(`${op}("s_missing")`)],
          primaryGateId: 'g_main',
          layout,
        }),
      );
      expect(
        diagnostic(result, 'UNKNOWN_IDENTIFIER', '$.rules[0].gate.items[0].expr'),
        op,
      ).toBeDefined();
    }
  });

  it('admits a step fold naming a declared step', () => {
    const result = compile(
      source({
        ...base(),
        rules: [gate('rule_ok_in("s_intake")')],
        primaryGateId: 'g_main',
        layout,
      }),
    );
    expect(result.ok).toBe(true);
  });

  it('refuses a step fold outside a gate rule', () => {
    const result = compile(
      source({
        ...base(),
        rules: [validate('rule_ok_in("s_intake")')],
        layout,
      }),
    );
    expect(diagnostic(result, 'RULE_REFERENCE', '$.rules[0].expr')).toBeDefined();
  });
});

describe('rule references', () => {
  it('refuses `rule_ok` naming a rule the document does not declare', () => {
    const result = compile(
      source({
        ...base(),
        rules: [gate('rule_ok("r_missing")')],
        primaryGateId: 'g_main',
      }),
    );
    const entry = diagnostic(result, 'UNKNOWN_IDENTIFIER', '$.rules[0].gate.items[0].expr');
    expect(entry?.detail).toContain('r_missing');
    expect(entry?.detail).toContain('does not declare');
    expect(entry?.detail).toContain('name a declared `ruleId`');
  });

  it('refuses a rule reference in a field condition or a rowsFrom slot', () => {
    for (const member of ['visibleWhen', 'requiredWhen'] as const) {
      const document = base();
      document.fields = [
        ...document.fields,
        {
          fieldId: 'f_conditional',
          primitive: 'string',
          control: 'text',
          [member]: 'rule_ok("r_missing")',
        },
      ];
      document.rules = [gate('true')];
      document.primaryGateId = 'g_main';
      document.layout = [{ kind: 'field', fieldId: 'f_conditional' }];
      expect(
        diagnostic(compile(source(document)), 'RULE_REFERENCE', `$.fields[3].${member}`),
        member,
      ).toBeDefined();
    }
    const rows = base();
    rows.fields = [
      ...rows.fields,
      {
        fieldId: 'f_rows',
        primitive: 'array',
        control: 'tags',
        rowKey: { mode: 'assigned' },
        items: { primitive: 'string' },
        rowsFrom: 'rule_ok("r_missing")',
      },
    ];
    rows.rules = [gate('true')];
    rows.primaryGateId = 'g_main';
    rows.layout = [{ kind: 'field', fieldId: 'f_name' }];
    expect(
      diagnostic(compile(source(rows)), 'RULE_REFERENCE', '$.fields[3].rowsFrom'),
    ).toBeDefined();
  });

  it('refuses `no_blocking` naming something that is not a rule kind', () => {
    const result = compile(
      source({
        ...base(),
        rules: [gate('no_blocking("summary")')],
        primaryGateId: 'g_main',
      }),
    );
    expect(diagnostic(result, 'UNKNOWN_IDENTIFIER', '$.rules[0].gate.items[0].expr')).toBeDefined();
  });
});

describe('table references in every expression slot', () => {
  const table = 'in_set(t_missing, f_name)';
  const layout = [{ kind: 'field', fieldId: 'f_name' }];

  it('refuses a table only a rule expression names', () => {
    const result = compile(source({ ...base(), rules: [validate(table)] }));
    const entry = diagnostic(result, 'TABLE_NOT_DECLARED', '$.rules[0].expr');
    expect(entry).toBeDefined();
    expect(entry?.detail).toContain('declare it in `datasets`');
  });

  it('refuses a table a gate item names', () => {
    const result = compile(source({ ...base(), rules: [gate(table)], primaryGateId: 'g_main' }));
    expect(diagnostic(result, 'TABLE_NOT_DECLARED', '$.rules[0].gate.items[0].expr')).toBeDefined();
  });

  it('refuses a table a screen reason names', () => {
    const document = base();
    document.rules = [
      {
        ruleId: 's_one',
        kind: 'screen',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: OK,
        expr: 'true',
        reasons: [{ code: 'REASON_ONE', messageKey: OK, when: table }],
      },
    ];
    document.primaryScreenId = 's_one';
    const result = compile(source(document));
    expect(diagnostic(result, 'TABLE_NOT_DECLARED', '$.rules[0].reasons[0].when')).toBeDefined();
  });

  it('refuses a table a message parameter names', () => {
    const document = base();
    document.messages = { ...document.messages, 'm.param': { en: '{x}' } };
    document.rules = [
      {
        ...validate('true'),
        messageKey: 'm.param',
        params: { x: table },
      },
    ];
    const result = compile(source(document));
    expect(diagnostic(result, 'TABLE_NOT_DECLARED', '$.rules[0].params.x')).toBeDefined();
  });

  it('refuses a table a rowsFrom expression names', () => {
    const document = base();
    document.fields = [
      ...document.fields,
      {
        fieldId: 'f_rows',
        primitive: 'array',
        control: 'tags',
        rowKey: { mode: 'assigned' },
        items: { primitive: 'string' },
        rowsFrom: table,
      },
    ];
    document.rules = [gate('true')];
    document.primaryGateId = 'g_main';
    document.layout = layout;
    const result = compile(source(document));
    expect(diagnostic(result, 'TABLE_NOT_DECLARED', '$.fields[3].rowsFrom')).toBeDefined();
  });

  it('refuses a table a field visibleWhen names', () => {
    const document = base();
    document.fields = [
      ...document.fields,
      { fieldId: 'f_visible', primitive: 'string', control: 'text', visibleWhen: table },
    ];
    document.rules = [gate('true')];
    document.primaryGateId = 'g_main';
    document.layout = layout;
    const result = compile(source(document));
    expect(diagnostic(result, 'TABLE_NOT_DECLARED', '$.fields[3].visibleWhen')).toBeDefined();
  });

  it('refuses a table a field requiredWhen names', () => {
    const document = base();
    document.fields = [
      ...document.fields,
      { fieldId: 'f_required', primitive: 'string', control: 'text', requiredWhen: table },
    ];
    document.rules = [gate('true')];
    document.primaryGateId = 'g_main';
    document.layout = layout;
    const result = compile(source(document));
    expect(diagnostic(result, 'TABLE_NOT_DECLARED', '$.fields[3].requiredWhen')).toBeDefined();
  });
});

describe('writer literals against the target domain', () => {
  it('refuses a compute literal outside the target field option domain', () => {
    const result = compile(
      source({
        ...base(),
        rules: [
          {
            ruleId: 'r_plan',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_plan',
            evaluateOn: 'client',
            expr: '"goldn"',
          },
        ],
      }),
    );
    const entry = diagnostic(result, 'UNKNOWN_OPTION', '$.rules[0].expr');
    expect(entry).toBeDefined();
    expect(entry?.detail).toContain('goldn');
    expect(entry?.detail).toContain('`gold`');
    expect(entry?.detail).toContain('compute');
    expect(entry?.detail).toContain('write a declared code');
  });

  it('refuses a defaultCompute literal outside the target field option domain', () => {
    const document = base();
    document.fields = [
      ...document.fields,
      {
        fieldId: 'f_override',
        primitive: 'record',
        fields: [field('f_override_value', 'string', 'text')],
      },
    ];
    document.rules = [
      {
        ruleId: 'r_plan',
        kind: 'defaultCompute',
        scope: 'field',
        fieldId: 'f_plan',
        overrideFieldId: 'f_override',
        evaluateOn: 'client',
        expr: '"goldn"',
      },
    ];
    const entry = diagnostic(compile(source(document)), 'UNKNOWN_OPTION', '$.rules[0].expr');
    expect(entry).toBeDefined();
    expect(entry?.detail).toContain('defaultCompute');
  });

  it('admits a writer literal the target field declares', () => {
    const result = compile(
      source({
        ...base(),
        rules: [
          {
            ruleId: 'r_plan',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_plan',
            evaluateOn: 'client',
            expr: '"gold"',
          },
        ],
        layout: [{ kind: 'field', fieldId: 'f_plan' }],
      }),
    );
    expect(result.ok).toBe(true);
  });

  it('bounds an over-long writer literal in UNKNOWN_OPTION prose without quoting a truncated repair target', () => {
    const longLiteral = `${'w'.repeat(80)}_writer_tail`;
    const result = compile(
      source({
        ...base(),
        rules: [
          {
            ruleId: 'r_plan',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_plan',
            evaluateOn: 'client',
            expr: `"${longLiteral}"`,
          },
        ],
      }),
    );
    const entry = diagnostic(result, 'UNKNOWN_OPTION', '$.rules[0].expr');
    expect(entry).toBeDefined();
    expect(entry?.detail).toContain(`\`${'w'.repeat(64)}...\``);
    expect(entry?.detail).not.toContain('_writer_tail');
    expect(entry?.detail).toContain("add the code to the field's `options`");
    expect(entry?.detail).not.toMatch(/add `[^`]*\.\.\.`/);
  });

  it('caps the declared option list in UNKNOWN_OPTION writer diagnostics and names the remainder', () => {
    const remainder = 13;
    const total = MAX_DIAGNOSTIC_LIST_ITEMS + remainder;
    const tailCode = `opt_${String(total - 1).padStart(2, '0')}_tail`;
    const document = optionDomainDocument(
      total,
      {
        ruleId: 'r_plan',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_plan',
        evaluateOn: 'client',
        expr: '"missing"',
      },
      tailCode,
    );
    const result = compile(source(document));
    const entry = diagnostic(result, 'UNKNOWN_OPTION', '$.rules[0].expr');
    expect(entry).toBeDefined();
    expect(entry?.detail).toContain('`opt_00`');
    expect(entry?.detail).toContain(
      `\`opt_${String(MAX_DIAGNOSTIC_LIST_ITEMS - 1).padStart(2, '0')}\``,
    );
    expect(entry?.detail).toContain(`and ${String(remainder)} more`);
    expect(entry?.detail).not.toContain(
      `opt_${String(MAX_DIAGNOSTIC_LIST_ITEMS).padStart(2, '0')}`,
    );
    expect(entry?.detail).not.toContain(tailCode);
  });
});

describe('dead weight is advice, not refusal', () => {
  it('warns about a validate whose condition is literally false', () => {
    const result = compile(source({ ...base(), rules: [validate('false')] }));
    expect(result.ok).toBe(true);
    const warning = result.warnings.find((entry) => entry.code === 'UNSATISFIABLE_CONDITION');
    expect(warning?.path).toBe('$.rules[0].expr');
    expect(warning?.detail).toContain('false');
    expect(warning?.detail).toContain('remove');
    expect(warning?.detail).toContain('condition');
  });

  it('warns about a field a declared layout never places and nothing reads', () => {
    const result = compile(
      source({
        ...base(),
        fields: [...base().fields, field('f_orphan', 'string', 'text')],
        rules: [gate('true')],
        primaryGateId: 'g_main',
        layout: [
          { kind: 'field', fieldId: 'f_plan' },
          { kind: 'field', fieldId: 'f_name' },
          { kind: 'field', fieldId: 'f_count' },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    const warning = result.warnings.find((entry) => entry.code === 'UNUSED_FIELD');
    expect(warning?.path).toBe('$.fields[3]');
    expect(warning?.detail).toContain('f_orphan');
    expect(warning?.detail).toContain('place');
  });

  it('warns about a step that places nothing', () => {
    const result = compile(
      source({
        ...base(),
        rules: [gate('true')],
        primaryGateId: 'g_main',
        layout: [
          {
            kind: 'wizard',
            children: [{ kind: 'step', stepId: 's_empty', titleKey: OK, children: [] }],
          },
          { kind: 'field', fieldId: 'f_name' },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    const warning = result.warnings.find((entry) => entry.code === 'EMPTY_STEP');
    expect(warning?.path).toBe('$.layout[0].children[0]');
    expect(warning?.detail).toContain('s_empty');
    expect(warning?.detail).toContain('remove');
  });

  it('does not warn about an instruction-only step that places chrome', () => {
    const result = compile(
      source({
        ...base(),
        rules: [gate('true')],
        primaryGateId: 'g_main',
        layout: [
          {
            kind: 'wizard',
            children: [
              {
                kind: 'step',
                stepId: 's_instructions',
                titleKey: OK,
                children: [{ kind: 'callout', textKey: OK }],
              },
            ],
          },
          { kind: 'field', fieldId: 'f_name' },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    expect(result.warnings.some((entry) => entry.code === 'EMPTY_STEP')).toBe(false);
  });
});

describe('the authoring loop sees the refusal on the same edit', () => {
  it('reports the new refusal through `checkSchema`, the Studio verdict', () => {
    // The Studio compiles the document on every edit and paints `checkSchema`'s diagnostics; the
    // builder's candidate gate runs the same `compileInspected` stage. A check that only fired at
    // publish would leave a typo invisible until then, so this asserts the edit-time verdict.
    const verdict = checkSchema(source({ ...base(), rules: [validate('f_plan == "goldn"')] }));
    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(verdict.diagnostics.map((entry) => entry.code)).toContain('UNKNOWN_OPTION');
  });
});

describe('every reason in one verdict', () => {
  it('reports one defect from every family, in a stable order', () => {
    const document = base();
    document.fields = [
      ...document.fields,
      {
        fieldId: 'f_rows',
        primitive: 'array',
        control: 'tags',
        rowKey: { mode: 'assigned' },
        items: { primitive: 'string' },
        rowsFrom: 'in_set(t_missing, f_name)',
      },
    ];
    document.rules = [
      validate('f_plan == "goldn"', 'f_plan', 'r_option'),
      validate('in_set(t_missing, f_name)', 'f_name', 'r_table'),
      {
        ruleId: 'r_write',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_plan',
        evaluateOn: 'client',
        expr: '"goldn"',
      },
      validate('false', 'f_name', 'r_dead'),
      gate('rule_ok_in("s_missing") and rule_ok("r_missing")'),
    ];
    document.primaryGateId = 'g_main';
    document.layout = [
      { kind: 'field', fieldId: 'f_name' },
      { kind: 'field', fieldId: 'f_name' },
    ];
    const first = compile(source(document));
    expect(first.ok).toBe(false);
    const diagnostics = failureOf(first);
    const pairs = diagnostics.map((entry) => `${entry.code} ${entry.path}`);
    expect(pairs).toContain('UNKNOWN_OPTION $.rules[0].expr');
    expect(pairs).toContain('TABLE_NOT_DECLARED $.rules[1].expr');
    expect(pairs).toContain('UNKNOWN_OPTION $.rules[2].expr');
    expect(pairs).toContain('UNKNOWN_IDENTIFIER $.rules[4].gate.items[0].expr');
    expect(pairs).toContain('TABLE_NOT_DECLARED $.fields[3].rowsFrom');
    expect(pairs).toContain('LAYOUT_STRUCTURE $.layout[1]');
    const second = compile(source(document));
    expect(failureOf(second).map((entry) => [entry.code, entry.path, entry.detail])).toEqual(
      diagnostics.map((entry) => [entry.code, entry.path, entry.detail]),
    );
    expect(first.warnings.map((entry) => entry.code)).toContain('UNSATISFIABLE_CONDITION');
  });

  it('collects every member defect of one stage rather than the first', () => {
    // Three independent declaration mistakes: minItems > maxItems, minLength > maxLength and a
    // duplicate option code. `compile` reports all three, not the first.
    const document = base();
    document.fields = [
      {
        fieldId: 'f_arr',
        primitive: 'array',
        control: 'tags',
        rowKey: { mode: 'assigned' },
        items: { primitive: 'string' },
        minItems: 3,
        maxItems: 1,
      },
      {
        fieldId: 'f_text',
        primitive: 'string',
        control: 'text',
        minLength: 5,
        maxLength: 2,
        minLengthMessageKey: OK,
        maxLengthMessageKey: OK,
      },
      {
        fieldId: 'f_dupe',
        primitive: 'string',
        control: 'select',
        options: [
          { code: 'a', labelKey: OK },
          { code: 'a', labelKey: OK },
        ],
      },
    ];
    const result = compile(source(document));
    const diagnostics = failureOf(result);
    const codes = diagnostics.map((entry) => `${entry.code} ${entry.path}`);
    expect(codes).toContain('SCHEMA_INVALID $.fields[0].minItems');
    expect(codes).toContain('SCHEMA_INVALID $.fields[1].minLength');
    expect(codes).toContain('DUPLICATE_IDENTIFIER $.fields[2].options[1].code');
    const bounds = diagnostics.find((entry) => entry.path === '$.fields[0].minItems');
    expect(bounds?.detail).toContain('set `minItems` at or below `maxItems`');
    const duplicate = diagnostics.find((entry) => entry.path === '$.fields[2].options[1].code');
    expect(duplicate?.detail).toContain('choose an option `code`');
  });
});
