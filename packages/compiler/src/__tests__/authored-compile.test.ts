import { describe, expect, it } from 'vitest';
import { canonicalizeRestricted, evaluate, gateItemsOf, RULE_KINDS } from '@azx-pbc/axiom-runtime';
import { formatMessage } from '@azx-pbc/axiom-runtime/messages';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { compile, compileInspected, inspectSchemaDocument } from '@azx-pbc/axiom-compiler';
import type { CompileResult } from '@azx-pbc/axiom-compiler';

/**
 * End-to-end compilation of an authored document: Expr v1 source in every rule slot, ICU
 * MF1 messages in three locales, a gate that folds its siblings, a screen with a refer
 * condition, a server tier and an embedded vector on every kind that needs one.
 *
 * The document is built as a value so a test case can mutate one member and serialise it, and a
 * mutation can never pass by failing to find the text it meant to change.
 */

interface RuleSpec {
  ruleId: string;
  kind: string;
  scope: string;
  fieldId?: string;
  severity?: string;
  evaluateOn: string;
  messageKey?: string;
  expr: unknown;
  params?: Record<string, unknown>;
  referWhen?: unknown;
  overrideFieldId?: string;
  gate?: {
    items: { itemId: string; expr: unknown; messageKey: string }[];
    hard: boolean;
    onReadOnlyError?: string;
  };
  testCases?: unknown[];
}

interface AuthoredDocument {
  schemaId: string;
  schemaVersion: number;
  exprVersion: number;
  context: { roots: { path: string; primitive: string }[] };
  fields: Record<string, unknown>[];
  messages: Record<string, Record<string, string>>;
  primaryGateId?: string;
  primaryScreenId?: string;
  datasets?: { tableId: string; tableVersion: number }[];
  rules: RuleSpec[];
}

function authoredDocument(): AuthoredDocument {
  return {
    schemaId: 'demo_authored',
    schemaVersion: 4,
    exprVersion: 1,
    context: { roots: [{ path: 'context.visit_sequence', primitive: 'integer' }] },
    fields: [
      { fieldId: 'f_amount', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
      {
        fieldId: 'f_category',
        primitive: 'string',
        control: 'select',
        options: [
          { code: 'ROUTINE', labelKey: 'option.category.routine' },
          { code: 'FOLLOW_UP', labelKey: 'option.category.follow_up' },
        ],
      },
      { fieldId: 'f_reading', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_completed_on', primitive: 'date', control: 'date' },
      { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
      {
        fieldId: 'f_note_override',
        primitive: 'record',
        fields: [
          { fieldId: 'f_override_reason', primitive: 'string', control: 'text' },
          { fieldId: 'f_override_by', primitive: 'string', control: 'text' },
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
            options: [
              { code: 'M01', labelKey: 'option.measure.m01' },
              { code: 'M02', labelKey: 'option.measure.m02' },
            ],
          },
          { fieldId: 'f_points', primitive: 'integer', control: 'integer' },
        ],
      },
    ],
    messages: {
      'option.category.routine': { en: 'Routine' },
      'option.category.follow_up': { en: 'Follow up' },
      'option.measure.m01': { en: 'Measure M01' },
      'option.measure.m02': { en: 'Measure M02' },
      'validate.amount': {
        en: 'Amount must be at least {limit}.',
      },
      'validate.category': {
        en: '{category, select, ROUTINE {Routine} FOLLOW_UP {Follow up} other {Unclassified}}.',
      },
      'gate.closeout': {
        en: 'Close-out needs {count, plural, =0 {no items} one {# item} other {# items}}.',
      },
      'gate.item.amount': { en: 'The amount check must pass.' },
      'gate.item.category': { en: 'A category must be chosen.' },
      'screen.refer': { en: 'Eligibility needs review.' },
      'validate.history': { en: 'This subject has prior visits.' },
    },
    // One gate and one screen, each designated: a caller that names none gets the close-out
    // gate and the eligibility screen.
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
        params: { limit: '0' },
        expr: 'money_minor(f_amount) >= 0',
        testCases: [
          {
            caseId: 'c_negative',
            values: { f_amount: { minor: '-100', currency: 'AUD', scale: 2 } },
            expected: 'FAIL',
          },
          {
            caseId: 'c_positive',
            values: { f_amount: { minor: '100', currency: 'AUD', scale: 2 } },
            expected: 'PASS',
          },
        ],
      },
      {
        ruleId: 'r_category_check',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_category',
        severity: 'warn',
        evaluateOn: 'client',
        messageKey: 'validate.category',
        params: { category: 'f_category' },
        expr: 'present(f_category)',
        testCases: [
          { caseId: 'c_chosen', values: { f_category: 'ROUTINE' }, expected: 'PASS' },
          { caseId: 'c_missing', values: {}, expected: 'FAIL' },
        ],
      },
      {
        ruleId: 'r_category_visible',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_category',
        evaluateOn: 'client',
        expr: 'present(f_reading)',
        testCases: [
          { caseId: 'c_read', values: { f_reading: '1' }, expected: true },
          { caseId: 'c_unread', values: {}, expected: false },
        ],
      },
      {
        ruleId: 'r_note_required',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_note',
        evaluateOn: 'client',
        expr: 'true',
        testCases: [
          { caseId: 'c_noted', values: { f_note: 'checked' }, expected: 'PASS' },
          { caseId: 'c_empty', values: {}, expected: 'FAIL' },
        ],
      },
      {
        ruleId: 'r_reading_enabled',
        kind: 'enabled',
        scope: 'field',
        fieldId: 'f_reading',
        evaluateOn: 'client',
        expr: 'f_flag',
        testCases: [
          { caseId: 'c_on', values: { f_flag: true }, expected: 'PASS' },
          { caseId: 'c_off', values: { f_flag: false }, expected: 'FAIL' },
        ],
      },
      {
        ruleId: 'r_total',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total',
        evaluateOn: 'client',
        expr: 'sum(i in f_items: i.f_points)',
      },
      {
        ruleId: 'r_note_default',
        kind: 'defaultCompute',
        scope: 'field',
        fieldId: 'f_note',
        overrideFieldId: 'f_note_override',
        evaluateOn: 'client',
        expr: 'if(present(f_reading), "draft", "final")',
      },
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'server',
        messageKey: 'gate.closeout',
        params: { count: 'count_where(i in f_items: present(i.f_code))' },
        expr: 'no_blocking("validate") and rule_ok("r_amount")',
        gate: {
          hard: false,
          onReadOnlyError: 'warn',
          items: [
            { itemId: 'g_amount', expr: 'rule_ok("r_amount")', messageKey: 'gate.item.amount' },
            {
              itemId: 'g_category',
              expr: 'present(f_category)',
              messageKey: 'gate.item.category',
            },
          ],
        },
      },
      {
        ruleId: 'r_screen',
        kind: 'screen',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'screen.refer',
        expr: 'money_minor(f_amount) >= 1000',
        referWhen: 'context.visit_sequence > 1',
      },
      {
        ruleId: 'r_history',
        kind: 'validate',
        scope: 'record',
        severity: 'warn',
        evaluateOn: 'server',
        messageKey: 'validate.history',
        expr: 'context.visit_sequence >= 2',
      },
    ],
  };
}

function source(document: AuthoredDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

function diagnosticsOf(result: CompileResult): readonly string[] {
  return result.ok
    ? ['ACCEPTED']
    : result.diagnostics.map((diagnostic) => `${diagnostic.code} ${diagnostic.path}`);
}

function compiledOrThrow(document: AuthoredDocument): {
  readonly schema: CompiledSchema;
  readonly deps: unknown;
} {
  const result = compile(source(document));
  if (!result.ok) {
    throw new Error(`the document did not compile:\n${diagnosticsOf(result).join('\n')}`);
  }
  return result;
}

describe('authored compilation', () => {
  it('accepts the authored document before any mutation', () => {
    expect(diagnosticsOf(compile(source(authoredDocument())))).toEqual(['ACCEPTED']);
  });

  it('continues a compile from the inspection it already ran, to the same artifact', () => {
    const text = source(authoredDocument());
    const whole = compile(text);
    const inspection = inspectSchemaDocument(text);
    if (!inspection.ok || !whole.ok) throw new Error('the fixture did not compile');

    const continued = compileInspected(inspection);

    expect(continued.ok).toBe(true);
    if (!continued.ok) return;
    // One parse and one validation of the authored document, then the same artifact: the
    // continued compile is not a cheaper answer, which is why the authoring gate may keep it.
    expect(canonicalizeRestricted(continued.schema)).toBe(canonicalizeRestricted(whole.schema));
    expect(continued.deps).toEqual(whole.deps);
    expect(continued.declaredEvidence).toEqual(whole.declaredEvidence);
  });

  it('returns the inspection’s own refusal instead of compiling a document it refused', () => {
    const document = authoredDocument();
    document.fields = [];
    const inspection = inspectSchemaDocument(source(document));
    expect(inspection.ok).toBe(false);
    if (inspection.ok) return;

    const continued = compileInspected(inspection);

    expect(continued.ok).toBe(false);
    if (continued.ok) return;
    // The refusal is the inspection's, reported unchanged: the compile does not walk the
    // document's shape again to restate it.
    expect(continued.diagnostics).toBe(inspection.diagnostics);
  });

  it('compiles every expression slot and every authored message', () => {
    const { schema } = compiledOrThrow(authoredDocument());
    expect(schema.rules).toHaveLength(10);
    for (const rule of schema.rules ?? []) {
      expect(typeof rule.expr, rule.ruleId).toBe('object');
    }
    const amount = schema.messages?.['validate.amount'];
    expect(typeof amount?.['en']).toBe('object');
    // The authored text survives beside the data-only AST.
    const gate = schema.messages?.['gate.closeout']?.['en'] as CompiledMessage;
    expect(gate.source).toContain('plural');
    expect(gate.nodes.map((node) => node.kind)).toContain('plural');
  });

  it('renders the compiled messages without Intl, from the locale they carry', () => {
    const { schema } = compiledOrThrow(authoredDocument());
    const gate = schema.messages?.['gate.closeout'] ?? {};
    expect(formatMessage(gate['en'] as CompiledMessage, 'en', { count: 0 })).toBe(
      'Close-out needs no items.',
    );
    // No locale argument: the entry's own locale answers, so a renderer cannot pair the text
    // with the host's language. A multi-locale catalogue is covered in `locales.test.ts`.
    expect(formatMessage(gate['en'] as CompiledMessage, undefined, { count: 2 })).toBe(
      'Close-out needs 2 items.',
    );
  });

  it('evaluates the compiled artifact', () => {
    const { schema } = compiledOrThrow(authoredDocument());
    const report = evaluate(
      schema,
      {
        values: {
          f_amount: { minor: '150000', currency: 'AUD', scale: 2 },
          f_category: 'ROUTINE',
          f_reading: '2.5',
          f_flag: true,
          f_note: 'checked',
          f_items: [{ f_code: 'M01', f_points: 3 }],
        },
        context: { visit_sequence: 3 },
      },
      { tier: 'server' },
    );
    expect(report.status).toBe('FAIL');
    expect(gateItemsOf(report.gates?.['r_gate']).map((item) => item.status)).toEqual([
      'PASS',
      'PASS',
    ]);
    // The amount clears the screen's threshold; the refer condition is what sends it to review.
    // A referral is not a pass — the precedence is FAIL > REFER > PASS — so the screen's rule
    // is a blocking `FAIL` and the report cannot open on a record a human still has to see.
    expect(report.screens?.['r_screen']?.outcome).toBe('SCREEN_REFER');
    expect(report.rules.find((result) => result.ruleId === 'r_screen')?.status).toBe('FAIL');
    expect(report.rules.find((result) => result.ruleId === 'r_total')?.value).toBe('3');
  });

  it('round-trips its own artifact: compiling the compiled form changes nothing', () => {
    const { schema } = compiledOrThrow(authoredDocument());
    const again = compile(canonicalizeRestricted(schema));
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(canonicalizeRestricted(again.schema)).toBe(canonicalizeRestricted(schema));
  });

  it('emits the derived dependency graph', () => {
    const result = compile(source(authoredDocument()));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const total = result.deps.rules.find((rule) => rule.ruleId === 'r_total');
    expect(total?.reads).toEqual([{ fieldId: 'f_items' }, { fieldId: 'f_points' }]);
    const gateRule = result.deps.rules.find((rule) => rule.ruleId === 'r_gate');
    expect(gateRule?.dependsOnRules).toEqual(['r_amount']);
    // Ties break by `fieldId`, so one artifact has one recalculation order everywhere.
    expect(result.deps.computed.map((entry) => entry.fieldId)).toEqual(['f_note', 'f_total']);
  });

  it('reports the vectors a publisher would be missing', () => {
    const result = compile(source(authoredDocument()));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const gapRuleIds = result.declaredEvidence.gaps.map((gap) => {
      if (gap.ruleId === undefined) throw new Error('a declared-evidence gap names no rule');
      return gap.ruleId;
    });
    expect(gapRuleIds.sort()).toEqual([
      'r_gate',
      'r_history',
      'r_note_default',
      'r_screen',
      'r_total',
    ]);
  });

  it('states no gap for a document whose every rule declares both vectors', () => {
    const document = authoredDocument();
    const vector = (caseId: string, expected: unknown) => ({ caseId, values: {}, expected });
    for (const testRule of document.rules) {
      // A computed rule fires by producing a value, so its pair is a value and an undecided.
      testRule.testCases ??=
        testRule.kind === 'compute' || testRule.kind === 'defaultCompute'
          ? [vector('c_fires', null), vector('c_holds', 'UNKNOWN')]
          : [vector('c_fires', 'FAIL'), vector('c_holds', 'PASS')];
    }
    // `enabled` and `visible` fire on `PASS`, so their two vectors are exactly this pair.
    const result = compile(source(document));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.declaredEvidence.gaps).toEqual([]);
  });
});

describe('client target compilation', () => {
  it('strips server-tier logic and keeps a deferred stub', () => {
    const server = compiledOrThrow(authoredDocument());
    const client = compile(source(authoredDocument()), { target: 'client' });
    expect(client.ok).toBe(true);
    if (!client.ok) return;
    // The server expression and its parameters never travel; a client-tier rule keeps its own.
    const serverRules = canonicalizeRestricted(
      (client.schema.rules ?? []).filter((rule) => rule.evaluateOn === 'server'),
    );
    expect(serverRules).not.toContain('no_blocking');
    expect(serverRules).not.toContain('count');
    expect(serverRules).not.toContain('visit_sequence');
    const history = client.schema.rules?.find((rule) => rule.ruleId === 'r_history');
    expect(history?.evaluateOn).toBe('server');
    expect(history?.expr).toEqual({ kind: 'literal', domain: 'boolean', value: true });
    expect(canonicalizeRestricted(server.schema)).toContain('no_blocking');

    // The stub reports DEFERRED with the notice that the server owns the check.
    const report = evaluate(client.schema, { values: {} }, { tier: 'client' });
    const deferred = report.rules.find((result) => result.ruleId === 'r_history');
    expect(deferred?.status).toBe('DEFERRED');
    expect(report.diagnostics.map((entry) => entry.code)).toContain('DEFERRED_SERVER_CHECK');
    expect(report.rules.find((result) => result.ruleId === 'r_amount')?.fields).toEqual([
      { fieldId: 'f_amount' },
    ]);
  });

  it('stubs a server gate item by item, keeping the identity a host reports on', () => {
    const client = compile(source(authoredDocument()), { target: 'client' });
    expect(client.ok).toBe(true);
    if (!client.ok) return;
    const gateRule = client.schema.rules?.find((rule) => rule.ruleId === 'r_gate');
    expect(gateRule?.gate?.items.map((item) => item.itemId)).toEqual(['g_amount', 'g_category']);
    expect(gateRule?.gate?.items.map((item) => item.messageKey)).toEqual([
      'gate.item.amount',
      'gate.item.category',
    ]);
    for (const item of gateRule?.gate?.items ?? []) {
      expect(item.expr).toEqual({ kind: 'literal', domain: 'boolean', value: true });
    }
    // The policy is identity, not logic, so the client still states how it would treat a
    // refused read if the gate were ever evaluated here.
    expect(gateRule?.gate?.onReadOnlyError).toBe('warn');
    expect(gateRule?.params).toBeUndefined();
  });

  it('keeps a client-tier rule and its vectors intact', () => {
    const client = compile(source(authoredDocument()), { target: 'client' });
    expect(client.ok).toBe(true);
    if (!client.ok) return;
    const amount = client.schema.rules?.find((rule) => rule.ruleId === 'r_amount');
    expect(amount?.evaluateOn).toBe('client');
    expect(amount?.testCases).toHaveLength(2);
    expect(amount?.expr).not.toEqual({ kind: 'literal', domain: 'boolean', value: true });
  });
});

describe('compilation refusals', () => {
  it('refuses two computed rules that depend on each other', () => {
    const document = authoredDocument();
    const total = document.rules.find((rule) => rule.ruleId === 'r_total');
    const note = document.rules.find((rule) => rule.ruleId === 'r_note_default');
    if (total === undefined || note === undefined) throw new Error('the fixture rules are gone');
    total.expr = 'f_reading';
    note.expr = 'to_string(f_total)';
    document.rules.push({
      ruleId: 'r_reading',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_reading',
      evaluateOn: 'client',
      expr: 'f_total',
    });
    const diagnostics = diagnosticsOf(compile(source(document)));
    expect(diagnostics.some((entry) => entry.startsWith('CYCLE_DETECTED '))).toBe(true);
    const result = compile(source(document));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((entry) => entry.detail).join('\n')).toContain(
      'depends on itself',
    );
  });

  it('refuses a rule reference outside a gate rule', () => {
    const document = authoredDocument();
    const amount = document.rules[0];
    if (amount === undefined) throw new Error('the fixture rule is gone');
    amount.expr = 'rule_ok("r_amount")';
    const result = compile(source(document));
    expect(result.ok ? [] : result.diagnostics.map((entry) => entry.detail).join('\n')).toContain(
      'move the check into a gate item',
    );
    expect(diagnosticsOf(result)).toContain('RULE_REFERENCE $.rules[0].expr');
  });

  it('refuses a rule_ok that names no declared rule', () => {
    const document = authoredDocument();
    const gate = document.rules[7];
    if (gate?.gate === undefined) throw new Error('the fixture gate is gone');
    gate.gate.items[0] = {
      itemId: 'g_amount',
      messageKey: 'gate.item.amount',
      expr: 'rule_ok("r_missing")',
    };
    expect(diagnosticsOf(compile(source(document)))).toContain(
      'UNKNOWN_IDENTIFIER $.rules[7].gate.items[0].expr',
    );
  });

  it('refuses a no_blocking kind that is not a rule kind', () => {
    const document = authoredDocument();
    const gate = document.rules[7];
    if (gate === undefined) throw new Error('the fixture rule is gone');
    gate.expr = 'no_blocking("validates")';
    expect(diagnosticsOf(compile(source(document)))).toContain(
      'UNKNOWN_IDENTIFIER $.rules[7].expr',
    );
  });

  it('accepts every kind the runtime vocabulary states as a no_blocking argument', () => {
    // The compiler's accepted set is the runtime's tuple, so a kind added to the vocabulary is
    // named here without a second list, and a private compiler set cannot silently lag it.
    for (const kind of RULE_KINDS) {
      const document = authoredDocument();
      const gate = document.rules[7];
      if (gate === undefined) throw new Error('the fixture rule is gone');
      gate.expr = `no_blocking("${kind}")`;
      expect(compile(source(document)).ok, kind).toBe(true);
    }
  });

  it('refuses a message argument the rule does not bind', () => {
    const document = authoredDocument();
    const amount = document.rules[0];
    if (amount === undefined) throw new Error('the fixture rule is gone');
    delete amount.params;
    // Exactly one refusal, and it names the rule: the params-less slot check must not restate
    // the same unbound argument at the same path.
    expect(diagnosticsOf(compile(source(document)))).toEqual([
      'MESSAGE_BINDING $.rules[0].messageKey',
    ]);
  });

  it('refuses a select branch that is not an option code of the bound field', () => {
    const document = authoredDocument();
    const category = document.rules[1];
    if (category === undefined) throw new Error('the fixture rule is gone');
    document.messages['validate.category'] = {
      en: '{category, select, ROUTINE {Routine} ARCHIVED {Archived} other {Other}}.',
    };
    expect(diagnosticsOf(compile(source(document)))).toContain(
      'MESSAGE_BINDING $.rules[1].messageKey',
    );
  });

  it.each<{ readonly name: string; readonly message: string; readonly detail: RegExp }>([
    { name: 'a number formatter', message: 'Count {n, number}', detail: /number/ },
    {
      name: 'a date formatter',
      message: 'On {d, date, short}',
      detail: /date/,
    },
    {
      name: 'a plural without other',
      message: '{n, plural, one {one only}}',
      detail: /`other`/,
    },
    {
      name: 'a plural branch no locale selects',
      message: '{n, plural, zero {none} other {#}}',
      detail: /zero/,
    },
  ])('refuses $name', ({ message, detail }) => {
    const document = authoredDocument();
    document.messages['screen.refer'] = { en: message };
    const diagnostics = compile(source(document));
    expect(diagnostics.ok).toBe(false);
    if (diagnostics.ok) return;
    expect(
      diagnosticsOf(diagnostics).some((entry) =>
        entry.startsWith('MESSAGE_COMPILE_ERROR $.messages["screen.refer"].en'),
      ),
    ).toBe(true);
    expect(diagnostics.diagnostics.map((diagnostic) => diagnostic.detail).join('\n')).toMatch(
      detail,
    );
  });

  it('refuses an expression that reads a declared table with no compiled declaration', () => {
    const document = authoredDocument();
    document.datasets = [{ tableId: 't_codes', tableVersion: 1 }];
    const amount = document.rules[0];
    if (amount === undefined) throw new Error('the fixture rule is gone');
    amount.expr = 'in_set(t_codes, f_category)';
    expect(diagnosticsOf(compile(source(document)))).toContain(
      'DATASET_DECLARATION_MISSING $.rules[0].expr',
    );
  });

  it('type-checks a table expression against the compiled declaration it is given', () => {
    const document = authoredDocument();
    document.datasets = [{ tableId: 't_codes', tableVersion: 1 }];
    const amount = document.rules[0];
    if (amount === undefined) throw new Error('the fixture rule is gone');
    amount.expr = 'in_set(t_codes, f_category)';
    const result = compile(source(document), {
      datasets: [
        {
          tableId: 't_codes',
          tableVersion: 1,
          sha256: 'a'.repeat(64),
          kind: 'set',
          binding: 'behavior',
        },
      ],
    });
    expect(result.ok).toBe(true);
  });
});
