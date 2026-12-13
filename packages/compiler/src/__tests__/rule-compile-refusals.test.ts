import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { formatMessage } from '@azx-pbc/axiom-runtime/messages';
import type { CompiledMessage } from '@azx-pbc/axiom-runtime';

/**
 * Refusal cases over the compiler's stage-3 cross-checks and stage-4 artifact
 * verdicts: what an authored document can spell that no declaration backs, and which
 * computed dependencies a reactive engine could never order.
 */

interface RuleSpec {
  ruleId: string;
  kind: string;
  scope: string;
  fieldId?: string;
  severity?: string;
  evaluateOn: string;
  messageKey?: string;
  withheldMessageKey?: string;
  expr: unknown;
  params?: Record<string, unknown>;
  overrideFieldId?: string;
  testCases?: unknown[];
}

interface TestField {
  fieldId: string;
  primitive: string;
  control?: string;
  rowKey?: { mode: 'natural' | 'assigned'; fieldId?: string };
  fields?: TestField[];
  options?: { code: string; labelKey: string }[];
}

interface RuleTestDocument {
  schemaId: string;
  schemaVersion: number;
  exprVersion: number;
  fields: TestField[];
  locales?: string[];
  defaultLocale?: string;
  messages: Record<string, Record<string, string>>;
  rules: RuleSpec[];
}

function baseRuleDocument(): RuleTestDocument {
  return {
    schemaId: 'rule_compile_refusals',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_record',
        primitive: 'record',
        fields: [
          {
            fieldId: 'f_record_code',
            primitive: 'string',
            control: 'select',
            options: [{ code: 'ROUTINE', labelKey: 'msg.routine' }],
          },
        ],
      },
      {
        fieldId: 'f_items',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        fields: [
          {
            fieldId: 'f_code',
            primitive: 'string',
            control: 'select',
            options: [{ code: 'M01', labelKey: 'msg.m01' }],
          },
          { fieldId: 'f_points', primitive: 'integer', control: 'integer' },
        ],
      },
    ],
    messages: {
      'msg.routine': { en: 'Routine' },
      'msg.m01': { en: 'Measure M01' },
      'msg.item': {
        en: '{code, select, M01 {Measure one} ARCHIVED {Archived} other {Other}}',
      },
      'msg.record': {
        en: '{code, select, ROUTINE {Routine} ARCHIVED {Archived} other {Other}}',
      },
    },
    rules: [],
  };
}

function source(document: RuleTestDocument): string {
  return JSON.stringify(document);
}

describe('computed dependencies the artifact cannot order', () => {
  it('refuses a computed field that reads itself', () => {
    // a computed field that depends on itself, directly or transitively,
    // is `CYCLE_DETECTED`. A field reading its own value is the direct case; ordering it
    // would report a value that depends on where the recalculation started.
    const document = baseRuleDocument();
    document.rules = [
      {
        ruleId: 'r_total',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total',
        evaluateOn: 'client',
        expr: 'f_total',
      },
    ];
    const result = compile(source(document));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toContain('CYCLE_DETECTED');
    // `RULES-5.1.3` reports the cycle at the expression that reads the target, not at the
    // declaration member the writer names.
    expect(result.diagnostics.map((diagnostic) => diagnostic.path)).toContain('$.rules[0].expr');
    expect(result.diagnostics.map((diagnostic) => diagnostic.detail).join('\n')).toContain(
      'depends on itself',
    );
  });
});

describe('message select branches against the field they select on', () => {
  it('refuses a branch that is not an option code when the parameter is an item member', () => {
    // every `select` key is a declared option code. An item-scoped rule
    // binds its message argument through the row, not through a bare field id.
    const document = baseRuleDocument();
    document.rules = [
      {
        ruleId: 'r_item',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_items',
        severity: 'warn',
        evaluateOn: 'client',
        messageKey: 'msg.item',
        params: { code: '$it.f_code' },
        expr: '$it.f_points > 0',
      },
    ];
    const result = compile(source(document));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((diagnostic) => `${diagnostic.code} ${diagnostic.path}`)).toEqual(
      ['MESSAGE_BINDING $.rules[0].messageKey'],
    );
    expect(result.diagnostics[0]?.detail).toContain('ARCHIVED');
  });

  it('refuses a branch that is not an option code when the parameter is a record member', () => {
    // The same requirement through a dotted path: `f_record.f_record_code` names the
    // declared option field as surely as a bare id does.
    const document = baseRuleDocument();
    document.rules = [
      {
        ruleId: 'r_record',
        kind: 'validate',
        scope: 'record',
        severity: 'warn',
        evaluateOn: 'client',
        messageKey: 'msg.record',
        params: { code: 'f_record.f_record_code' },
        expr: 'present(f_record.f_record_code)',
      },
    ];
    const result = compile(source(document));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((diagnostic) => `${diagnostic.code} ${diagnostic.path}`)).toEqual(
      ['MESSAGE_BINDING $.rules[0].messageKey'],
    );
  });
});

describe('a catalogue locale the runtime carries no plural rules for', () => {
  /** A two-locale document whose second locale (`tlh`) has no CLDR cardinal rules. */
  function tlhDocument(messages: Record<string, Record<string, string>>): RuleTestDocument {
    return {
      schemaId: 'tlh_locale_schema',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en', 'tlh'],
      defaultLocale: 'en',
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      messages,
      rules: [],
    };
  }

  it('compiles text that needs no plural rules and renders it', () => {
    // The metaschema admits any complete locale tag, and a catalogue entry renders as
    // authored; only a plural needs the runtime's CLDR rules to select a branch.
    const document = tlhDocument({
      'msg.routine': { en: 'Routine', tlh: 'Routine (tlh)' },
    });
    const result = compile(source(document));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const compiled = result.schema.messages?.['msg.routine']?.['tlh'] as CompiledMessage;
    expect(typeof compiled).toBe('object');
    expect(formatMessage(compiled, 'tlh')).toBe('Routine (tlh)');
  });

  it('refuses a plural in a locale with no rules instead of throwing', () => {
    // A plural is selected by the locale's CLDR category, so a locale the registry does not
    // carry cannot state one; the compiler must report it, not abort the whole compile with
    // an exception. `tlh` is a well-formed tag with no CLDR rules, which is exactly the case
    // a plural has to answer for.
    const document = tlhDocument({
      'msg.plural': {
        en: '{n, plural, one {# routine} other {# routines}}',
        tlh: '{n, plural, one {# routine} other {# routines}}',
      },
    });
    document.rules = [
      {
        ruleId: 'r_plural',
        kind: 'validate',
        scope: 'record',
        severity: 'warn',
        evaluateOn: 'client',
        messageKey: 'msg.plural',
        params: { n: '1' },
        expr: '1 > 0',
      },
    ];
    const result = compile(source(document));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((diagnostic) => `${diagnostic.code} ${diagnostic.path}`)).toEqual(
      ['MESSAGE_COMPILE_ERROR $.messages["msg.plural"].tlh.nodes[0]'],
    );
    expect(result.diagnostics[0]?.detail).toContain('tlh');
  });

  it('names the locale when no declared locale selects the branches it writes', () => {
    // A single-locale catalogue in a tag the registry does not carry is the documented shape
    // (text needs no rules). Its plural must still be refused for the locale, at the node: the
    // parser's list of admissible branch keys is built from the declared locales, so with no
    // known locale it rejects `one` before the locale's own refusal is reached, and the author
    // is told their branch key is wrong instead of that the locale has no rules.
    const document = {
      ...tlhDocument({ 'msg.plural': { tlh: '{n, plural, one {# wa’} other {# bop}}' } }),
      locales: ['tlh'],
      defaultLocale: 'tlh',
    };
    document.rules = [
      {
        ruleId: 'r_plural',
        kind: 'validate',
        scope: 'record',
        severity: 'warn',
        evaluateOn: 'client',
        messageKey: 'msg.plural',
        params: { n: '1' },
        expr: '1 > 0',
      },
    ];
    const result = compile(source(document));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((diagnostic) => `${diagnostic.code} ${diagnostic.path}`)).toEqual(
      ['MESSAGE_COMPILE_ERROR $.messages["msg.plural"].tlh.nodes[0]'],
    );
    expect(result.diagnostics[0]?.detail).toContain('tlh');
  });
});

describe('rule references to declared fields', () => {
  it('refuses a compute that writes a field the document does not declare', () => {
    // A writer whose target does not exist computes a value nothing can carry, and the
    // field it was meant to write is never written: a typo the runtime cannot report.
    const document = baseRuleDocument();
    document.rules = [
      {
        ruleId: 'r_total',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_totl',
        evaluateOn: 'client',
        expr: '0',
      },
    ];
    const result = compile(source(document));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((diagnostic) => `${diagnostic.code} ${diagnostic.path}`)).toEqual(
      ['UNKNOWN_IDENTIFIER $.rules[0].fieldId'],
    );
    // The misspelt name is close to a declared one, so the diagnostic says which.
    expect(result.diagnostics[0]?.detail).toContain('f_total');
  });

  it('refuses a defaultCompute whose override companion is not declared', () => {
    // the override record lives in a companion field. A companion no
    // declaration names is `ENGINE_ERROR` on every record, not a publish-time refusal.
    const document = baseRuleDocument();
    document.rules = [
      {
        ruleId: 'r_note',
        kind: 'defaultCompute',
        scope: 'field',
        fieldId: 'f_note',
        overrideFieldId: 'f_note_overide',
        evaluateOn: 'client',
        expr: '"draft"',
      },
    ];
    const result = compile(source(document));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((diagnostic) => `${diagnostic.code} ${diagnostic.path}`)).toEqual(
      ['UNKNOWN_IDENTIFIER $.rules[0].overrideFieldId'],
    );
  });
});

describe('a bare row member inside an item rule', () => {
  it('suggests reading it through `$it`', () => {
    // A row member is declared under the array, never at the document root: a bare name is
    // not a declared field, and the suggestion has to be the read that reaches it.
    const document = baseRuleDocument();
    document.rules = [
      {
        ruleId: 'r_item',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_items',
        severity: 'warn',
        evaluateOn: 'client',
        messageKey: 'msg.item',
        expr: 'f_points > 0',
      },
    ];
    const result = compile(source(document));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('UNKNOWN_IDENTIFIER');
    expect(result.diagnostics[0]?.suggestions).toContain('$it.f_points');
  });
});

describe('an `in` list restating a field option domain', () => {
  function membershipRule(fieldId: string, expr: string, scope = 'field'): RuleSpec {
    return {
      ruleId: 'r_status',
      kind: 'validate',
      scope,
      fieldId,
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'msg.routine',
      expr,
    };
  }

  it('refuses a code the field does not declare, and names the declared list', () => {
    const document = baseRuleDocument();
    document.rules = [membershipRule('f_record', 'f_record.f_record_code in ["ROUTNE"]')];
    const result = compile(source(document));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('UNKNOWN_OPTION');
    expect(result.diagnostics[0]?.path).toBe('$.rules[0].expr');
    expect(result.diagnostics[0]?.detail).toContain('ROUTINE');
    expect(result.diagnostics[0]?.suggestions).toContain('ROUTINE');
  });

  it('admits a list that states exactly the declared codes', () => {
    const document = baseRuleDocument();
    document.rules = [membershipRule('f_record', 'f_record.f_record_code in ["ROUTINE"]')];
    expect(compile(source(document)).ok).toBe(true);
  });

  it('resolves an item rule row member before comparing its domain', () => {
    const document = baseRuleDocument();
    document.rules = [membershipRule('f_items', '$it.f_code in ["M02"]', 'item')];
    const result = compile(source(document));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('UNKNOWN_OPTION');
    expect(result.diagnostics[0]?.detail).toContain('M01');
  });
});

describe('a rule’s parameter-free withheld alternate', () => {
  function ruleWith(members: Partial<RuleSpec>): RuleTestDocument {
    const document = baseRuleDocument();
    document.messages['msg.hidden'] = { en: 'The total is restricted.' };
    document.messages['msg.hidden.withheld'] = { en: 'The total is restricted.' };
    document.rules = [
      {
        ruleId: 'r_total',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_total',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'msg.hidden',
        expr: 'f_total > 0',
        ...members,
      },
    ];
    return document;
  }

  it('is refused when the arguments it replaces are absent', () => {
    const result = compile(source(ruleWith({ withheldMessageKey: 'msg.hidden.withheld' })));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toMatchObject({
      code: 'SCHEMA_INVALID',
      keyword: 'dependentRequired',
      path: '$.rules[0]',
    });
    expect(result.diagnostics[0]?.detail).toContain('`withheldMessageKey`');
    expect(result.diagnostics[0]?.detail).toContain('`params`');
  });

  it('is refused when the arguments it replaces are an empty block', () => {
    const result = compile(
      source(ruleWith({ params: {}, withheldMessageKey: 'msg.hidden.withheld' })),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toMatchObject({
      code: 'SCHEMA_INVALID',
      keyword: 'minProperties',
      path: '$.rules[0].params',
    });
  });

  it('states no second refusal when every argument it replaces was already refused', () => {
    const result = compile(
      source(
        ruleWith({
          // The one argument does not parse, so the artifact can carry neither the argument
          // list nor an alternate that would stand in for it.
          params: { bound: 'f_total >' },
          withheldMessageKey: 'msg.hidden.withheld',
        }),
      ),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    // The parse refusal is the author's defect; a refusal about the alternate's missing
    // argument list would report the same cause a second time.
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]?.code).toBe('EXPR_PARSE_ERROR');
    expect(result.diagnostics[0]?.path).toBe('$.rules[0].params.bound');
  });
});
