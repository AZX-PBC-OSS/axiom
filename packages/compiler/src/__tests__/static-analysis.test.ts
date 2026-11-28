import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { CompileWarning } from '@azx-pbc/axiom-compiler';

/**
 * The static analysis that pays for itself: literal arithmetic, range facts and one field's
 * contradictory bounds. Each case asserts the code, the slot path and the repair sentence, so a
 * warning that turns into the wrong kind of finding cannot pass as a wording change.
 */

interface Rule {
  ruleId: string;
  kind: string;
  scope: string;
  fieldId?: string;
  targetFieldId?: string;
  overrideFieldId?: string;
  severity?: string;
  evaluateOn: string;
  messageKey?: string;
  expr: unknown;
  gate?: {
    hard?: boolean;
    items: readonly { itemId: string; messageKey: string; expr: unknown }[];
  };
}

interface Field {
  fieldId: string;
  primitive: string;
  control?: string;
  currency?: string;
  scale?: number;
  options?: readonly { code: string | number; labelKey: string }[];
  required?: boolean;
  visibleWhen?: unknown;
  items?: { primitive: string };
  rowKey?: { mode: 'natural' | 'assigned'; fieldId?: string };
  fields?: readonly Field[];
}

const FIELDS: readonly Field[] = [
  { fieldId: 'f_name', primitive: 'string', control: 'text' },
  { fieldId: 'f_age', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_date', primitive: 'date', control: 'date' },
  { fieldId: 'f_override', primitive: 'string', control: 'text' },
  {
    fieldId: 'f_status',
    primitive: 'string',
    control: 'select',
    options: [
      { code: 'OPEN', labelKey: 'm.open' },
      { code: 'CLOSED', labelKey: 'm.closed' },
    ],
  },
];

const MESSAGES = {
  'm.open': { en: 'Open' },
  'm.closed': { en: 'Closed' },
  'm.rule': { en: 'This rule must hold.' },
  'm.gate': { en: 'Close-out.' },
  'm.item': { en: 'The item must hold.' },
};

function document(
  rules: readonly Rule[],
  fields: readonly Field[] = FIELDS,
  extra: Readonly<Record<string, unknown>> = {},
): string {
  return JSON.stringify({
    schemaId: 's_static_analysis',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    messages: MESSAGES,
    rules,
    ...extra,
  });
}

function validate(expr: unknown): Rule {
  return {
    ruleId: 'r_check',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_age',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'm.rule',
    expr,
  };
}

function warningAt(
  warnings: readonly CompileWarning[],
  code: CompileWarning['code'],
  path: string,
): CompileWarning | undefined {
  return warnings.find((warning) => warning.code === code && warning.path === path);
}

/** Every warning code at one slot, in the order the compile reported them. */
function codesAt(
  result: { readonly warnings: readonly CompileWarning[] },
  path: string,
): readonly string[] {
  return result.warnings.filter((warning) => warning.path === path).map((warning) => warning.code);
}

describe('literal arithmetic and ranges the document cannot satisfy', () => {
  it('refuses integer arithmetic that leaves the canonical integer domain', () => {
    const result = compile(document([validate('f_age > 9007199254740991 + 1')]));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const [diagnostic] = result.diagnostics;
    expect(diagnostic?.code).toBe('INVALID_CONSTANT_EXPRESSION');
    expect(diagnostic?.path).toBe('$.rules[0].expr');
    expect(diagnostic?.detail).toContain('outside the integer range');
    expect(diagnostic?.detail).toContain('keep the result in range');
  });

  it('refuses a division or modulo by a literal zero', () => {
    for (const expr of ['f_age // 0 > 0', 'f_age % 0 > 0']) {
      const result = compile(document([validate(expr)]));
      expect(result.ok, expr).toBe(false);
      if (result.ok) continue;
      expect(result.diagnostics[0]?.code).toBe('INVALID_CONSTANT_EXPRESSION');
      expect(result.diagnostics[0]?.detail).toContain('literal zero');
      expect(result.diagnostics[0]?.detail).toContain('non-zero divisor');
    }
  });

  it('refuses `between` with a low bound above its high bound', () => {
    const result = compile(document([validate('between(f_age, 65, 18)')]));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('INVALID_CONSTANT_EXPRESSION');
    expect(result.diagnostics[0]?.path).toBe('$.rules[0].expr');
    expect(result.diagnostics[0]?.detail).toContain('low bound above its high bound');
    expect(result.diagnostics[0]?.detail).toContain('swap the bounds');
  });

  it('refuses a comparison between domains the language cannot order, naming the repair', () => {
    const result = compile(document([validate('f_name > 5')]));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('TYPE_MISMATCH');
    expect(result.diagnostics[0]?.path).toBe('$.rules[0].expr');
    expect(result.diagnostics[0]?.detail).toContain('parse_integer');
  });
});

describe('literal codes outside a declared option domain', () => {
  it('refuses an equality against a code the field does not declare', () => {
    const result = compile(document([validate('f_status == "MISSING"')]));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('UNKNOWN_OPTION');
    expect(result.diagnostics[0]?.path).toBe('$.rules[0].expr');
    expect(result.diagnostics[0]?.detail).toContain('`OPEN`');
    expect(result.diagnostics[0]?.detail).toContain('add `MISSING`');
  });

  it('refuses a default that writes a code the field does not declare', () => {
    const result = compile(
      document([
        {
          ruleId: 'r_default',
          kind: 'defaultCompute',
          scope: 'field',
          fieldId: 'f_status',
          overrideFieldId: 'f_override',
          evaluateOn: 'client',
          expr: '"MISSING"',
        },
      ]),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('UNKNOWN_OPTION');
    expect(result.diagnostics[0]?.path).toBe('$.rules[0].expr');
    expect(result.diagnostics[0]?.detail).toContain('defaultCompute');
    expect(result.diagnostics[0]?.detail).toContain('`OPEN`');
  });
});

describe('comparisons that cannot say two things', () => {
  it('warns when a comparison is always false from the range of `len`', () => {
    const result = compile(document([validate('len(f_name) < 0')]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const warning = warningAt(result.warnings, 'CONSTANT_COMPARISON', '$.rules[0].expr');
    expect(warning?.detail).toContain('always false');
    expect(warning?.detail).toContain('at least 0');
    expect(warning?.detail).toContain('remove it');
  });

  it('warns when a comparison is always true from the range of `len`', () => {
    const result = compile(document([validate('len(f_name) >= 0')]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(warningAt(result.warnings, 'CONSTANT_COMPARISON', '$.rules[0].expr')?.detail).toContain(
      'always true',
    );
  });

  it('warns when a temporal accessor is above its four-digit year range', () => {
    const result = compile(document([validate('year(f_date) > 9999')]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(warningAt(result.warnings, 'CONSTANT_COMPARISON', '$.rules[0].expr')?.detail).toContain(
      'between 1 and 9999',
    );
  });

  it('warns on a `matches` with a literal empty pattern', () => {
    const result = compile(document([validate('matches(f_name, "")')]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const warning = warningAt(result.warnings, 'CONSTANT_COMPARISON', '$.rules[0].expr');
    expect(warning?.detail).toContain('empty pattern');
    expect(warning?.detail).toContain('every string matches');
  });
});

describe('conditions that can never hold', () => {
  it.each([
    ['f_age == 1 or f_age == 2', []],
    ['f_age > 5 or f_age < 5', []],
    ['f_age > 5 or f_age > 5', ['REDUNDANT_CONDITION']],
    ['f_age > 5 or true', ['CONSTANT_COMPARISON']],
    ['f_age > 5 and f_age > 3', []],
    ['f_age > 5 and f_age < 3', ['UNSATISFIABLE_CONDITION']],
    // Neither operand reduces to a one-path bound or a literal. The walk decides nothing, so it
    // must stay silent rather than read an empty observation list as "all operands are false".
    ['f_name == f_status or f_name == f_status', []],
    ['f_age == 1 or false', []],
  ] as const)('states exactly the codes a comparator earns: %s', (expr, codes) => {
    const result = compile(document([validate(expr)]));
    expect(result.ok, expr).toBe(true);
    if (!result.ok) return;
    expect(codesAt(result, '$.rules[0].expr'), expr).toEqual(codes);
  });

  it('still names a disjunction of literal `false` operands', () => {
    const result = compile(document([validate('false or false')]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(codesAt(result, '$.rules[0].expr')).toEqual(['UNSATISFIABLE_CONDITION']);
    expect(
      warningAt(result.warnings, 'UNSATISFIABLE_CONDITION', '$.rules[0].expr')?.detail,
    ).toContain('every operand is the literal `false`');
  });

  it('warns on a conjunction over one field whose bounds cannot both hold', () => {
    const result = compile(document([validate('f_age > 5 and f_age < 3')]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const atPath = result.warnings.filter((warning) => warning.path === '$.rules[0].expr');
    expect(atPath.map((warning) => warning.code)).toContain('UNSATISFIABLE_CONDITION');
    const warning = warningAt(result.warnings, 'UNSATISFIABLE_CONDITION', '$.rules[0].expr');
    expect(warning?.detail).toContain('cannot satisfy both bounds');
    expect(warning?.detail).toContain('lower bound is above the upper bound');
  });

  it('warns on a disjunction that repeats one of its branches', () => {
    const result = compile(document([validate('f_age == 1 or f_age == 1')]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const warning = warningAt(result.warnings, 'REDUNDANT_CONDITION', '$.rules[0].expr');
    expect(warning?.detail).toContain('compared with the same bound twice');
    expect(warning?.detail).toContain('states nothing');
  });

  it('warns that a rule with a literal `false` condition can never fire', () => {
    const result = compile(document([validate('false')]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const warning = warningAt(result.warnings, 'UNSATISFIABLE_CONDITION', '$.rules[0].expr');
    expect(warning?.detail).toContain('rule can never fire');
    expect(warning?.detail).toContain('literal `false`');
  });

  it('warns that a gate item with a literal `false` condition can never fire', () => {
    const result = compile(
      document(
        [
          {
            ruleId: 'r_gate',
            kind: 'gate',
            scope: 'record',
            evaluateOn: 'client',
            messageKey: 'm.gate',
            expr: 'true',
            gate: {
              hard: true,
              items: [{ itemId: 'g_item', messageKey: 'm.item', expr: 'false' }],
            },
          },
        ],
        FIELDS,
        { primaryGateId: 'r_gate' },
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const warning = warningAt(
      result.warnings,
      'UNSATISFIABLE_CONDITION',
      '$.rules[0].gate.items[0].expr',
    );
    expect(warning?.detail).toContain('gate item can never fire');
  });

  it('warns when a required field declares a `visibleWhen` that can never hold', () => {
    const result = compile(
      document(
        [validate('f_age > 0')],
        [
          ...FIELDS,
          {
            fieldId: 'f_hidden',
            primitive: 'string',
            control: 'text',
            required: true,
            visibleWhen: 'false',
          },
        ],
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const warning = warningAt(result.warnings, 'REQUIRED_NEVER_VISIBLE', '$.fields[5].visibleWhen');
    expect(warning?.detail).toContain('`f_hidden`');
    expect(warning?.detail).toContain('never shows');
    expect(warning?.detail).toContain('remove the requirement');
  });
});
