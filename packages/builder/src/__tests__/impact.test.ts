import { describe, expect, it } from 'vitest';
import { compile, parseExpr } from '@azx-pbc/axiom-compiler';
import { ruleExpressions, ruleReads } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import {
  MAX_VISUAL_NESTING,
  parseCommand,
  referencesOf,
  ruleExpressionSlots,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, AuthoringField } from '@azx-pbc/axiom-builder';
import { CAPABILITY_CORPUS } from './corpus.js';
import { expressionSlotParses } from '../../dist/impact/references.js';

/**
 * The impact walk's contract: the reads it reports are the ones the compiler's own dependency
 * report derives, the members that name a field without holding an expression are named exactly,
 * and a draft it could not read is said out loud instead of counting as "nothing references this".
 *
 * The equality case is the load-bearing one. `referencesOf` answers "is this field safe to
 * delete?" before a document compiles; `ruleReads` answers the same question on the artifact a
 * build produced. They walk one implementation, so the two answers cannot disagree — which is what
 * this file measures over the whole capability corpus rather than over one hand-picked rule.
 */

/** `depth` nested negations over one capability, the shape the reader's bound refuses. */
function nestNegations(depth: number): unknown {
  let expression: unknown = { kind: 'capability', cap: 'x' };
  for (let index = 0; index < depth; index += 1) expression = { kind: 'not', operand: expression };
  return expression;
}

/** One read, spelled so a set comparison states the rule, the field and the row scope. */
function readKey(ruleId: string, fieldId: string, rowScoped: boolean): string {
  return `${ruleId}\u0000${fieldId}\u0000${rowScoped ? 'row' : 'field'}`;
}

function declaredFieldIds(fields: readonly AuthoringField[]): readonly string[] {
  return fields.flatMap((field) => [field.fieldId, ...declaredFieldIds(field.fields ?? [])]);
}

function compiledCorpus(): readonly {
  readonly document: AuthoringDocument;
  readonly schema: CompiledSchema;
}[] {
  return CAPABILITY_CORPUS.map(({ name, document }) => {
    const compiled = compile(serializeDocument(document));
    if (!compiled.ok) {
      throw new Error(
        `${name} does not compile: ${compiled.diagnostics.map((entry) => entry.code).join(', ')}`,
      );
    }
    return { document, schema: compiled.schema };
  });
}

describe('reads agree with the compiled dependency report', () => {
  it('reports exactly the rule reads `ruleReads` derives, per field and per row scope', () => {
    const mismatches: string[] = [];
    for (const { document, schema } of compiledCorpus()) {
      const expected = new Set<string>();
      for (const rule of schema.rules ?? []) {
        for (const read of ruleReads(schema, rule)) {
          expected.add(readKey(rule.ruleId, read.fieldId, read.rowScoped));
        }
      }
      // Query every declaration, including one no rule reads: an impact report that invents a
      // read for an otherwise unused field is just as wrong as one that drops a real read.
      const fields = new Set(declaredFieldIds(document.fields));
      const actual = new Set<string>();
      for (const fieldId of fields) {
        for (const read of referencesOf(document, fieldId).dependencyReads) {
          if (read.source !== 'rule') continue;
          actual.add(readKey(read.sourceId, fieldId, read.rowScoped));
        }
      }
      const missing = [...expected].filter((key) => !actual.has(key));
      const extra = [...actual].filter((key) => !expected.has(key));
      if (missing.length > 0) mismatches.push(`${document.schemaId} missing ${missing.join(', ')}`);
      if (extra.length > 0) mismatches.push(`${document.schemaId} extra ${extra.join(', ')}`);
    }

    expect(mismatches).toEqual([]);
  });

  it('enumerates the same expression slots the runtime does, for every rule shape', () => {
    const mismatches: string[] = [];
    for (const { document, schema } of compiledCorpus()) {
      const rules = schema.rules ?? [];
      for (const [position, rule] of (document.rules ?? []).entries()) {
        const compiledRule = rules[position];
        if (compiledRule === undefined) {
          mismatches.push(`${document.schemaId}: rule ${rule.ruleId} is missing from the artifact`);
          continue;
        }
        const slots = ruleExpressionSlots(rule, `$.rules[${String(position)}]`);
        const parsed = slots.map((slot) => {
          if ('refusal' in slot) return `refused: ${slot.path}`;
          const result = parseExpr(slot.sourceText);
          return result.ok ? result.node : `refused: ${slot.path}`;
        });
        const fromRuntime = ruleExpressions(compiledRule);
        if (JSON.stringify(parsed) !== JSON.stringify(fromRuntime)) {
          mismatches.push(
            `${document.schemaId}/${rule.ruleId}: ${String(slots.length)} slots against ${String(fromRuntime.length)} expressions`,
          );
        }
      }
    }

    expect(mismatches).toEqual([]);
  });
});

/** The members that name a field without holding an expression, one case per member. */
describe('non-expression references', () => {
  const FIELD: readonly AuthoringField[] = [
    { fieldId: 'f_watched', primitive: 'string', control: 'text' },
    { fieldId: 'f_other', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_signature',
      primitive: 'signature_ref',
      control: 'signature_capture',
      covers: ['f_watched'],
      labelKey: 'field.f_signature',
    },
    {
      fieldId: 'f_choice',
      primitive: 'string',
      control: 'combobox',
      optionSource: { kind: 'host', sourceId: 'choices', dependsOn: ['f_watched'] },
      labelKey: 'field.f_choice',
    },
    {
      fieldId: 'f_derived',
      primitive: 'string',
      control: 'combobox',
      optionSource: { kind: 'field', fieldId: 'f_watched' },
      labelKey: 'field.f_derived',
    },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      fields: [{ fieldId: 'f_code', primitive: 'string', control: 'text' }],
    },
  ];

  const DOCUMENT: AuthoringDocument = {
    schemaId: 'reference_form',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: FIELD,
    layout: [
      { kind: 'field', fieldId: 'f_watched' },
      { kind: 'summary_card', fields: ['f_watched'], titleKey: 'field.f_other' },
    ],
    rules: [
      {
        ruleId: 'r_visible',
        kind: 'visible',
        scope: 'record',
        fieldIds: ['f_other', 'f_watched'],
        evaluateOn: 'client',
        expr: 'present(f_watched)',
      },
      {
        ruleId: 'r_item',
        kind: 'required',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_watched',
        evaluateOn: 'client',
        expr: '$it.f_code != ""',
      },
      {
        ruleId: 'r_default',
        kind: 'defaultCompute',
        scope: 'field',
        fieldId: 'f_other',
        overrideFieldId: 'f_watched',
        evaluateOn: 'client',
        expr: 'f_other',
      },
      {
        ruleId: 'r_case',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_other',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'rule.r_case',
        expr: 'present(f_other)',
        testCases: [
          {
            caseId: 'c_one',
            expected: 'FAIL',
            values: { f_watched: 'x', f_other: '' },
            context: { region: 'metro' },
            redacted: [{ fieldId: 'f_watched' }],
            sessionWrites: [{ fieldId: 'f_watched', rowKey: 'row_1' }],
            accessOverlay: {
              accessVersion: 1,
              // The authored wire omits `defaultAccess`; the runtime resolves `read_only`.
              allowMaskedRead: ['f_watched'],
              rules: [
                { kind: 'exact', match: 'f_watched', access: 'read_write' },
                { kind: 'exact', match: 'f_watched@string:row_1', access: 'read_only' },
                { kind: 'template', match: 'f_watched@*', access: 'masked' },
                { kind: 'container', match: 'f_watched.*', access: 'hidden' },
                // A section rule names a section, not a field that happens to share its id.
                { kind: 'section', match: 'f_watched', access: 'read_write' },
              ],
            },
          },
        ],
      },
    ],
    messages: {
      'field.f_signature': { en: 'Signature' },
      'field.f_choice': { en: 'Choice' },
      'field.f_derived': { en: 'Derived' },
      'field.f_watched': { en: 'Watched' },
      'field.f_other': { en: 'Other' },
      'rule.r_case': { en: 'Other is required.' },
    },
  };

  it('names every member that references the field, and nothing else', () => {
    const references = referencesOf(DOCUMENT, 'f_watched').references;

    expect(references).toEqual([
      { kind: 'rule_field_ids', path: '$.rules[0].fieldIds[1]', ruleId: 'r_visible' },
      { kind: 'rule_target', path: '$.rules[1].targetFieldId', ruleId: 'r_item' },
      { kind: 'rule_override', path: '$.rules[2].overrideFieldId', ruleId: 'r_default' },
      { kind: 'rule_case', path: '$.rules[3].testCases[0].values.f_watched', ruleId: 'r_case' },
      { kind: 'rule_case', path: '$.rules[3].testCases[0].redacted[0].fieldId', ruleId: 'r_case' },
      {
        kind: 'rule_case',
        path: '$.rules[3].testCases[0].sessionWrites[0].fieldId',
        ruleId: 'r_case',
      },
      {
        kind: 'rule_case',
        path: '$.rules[3].testCases[0].accessOverlay.allowMaskedRead[0]',
        ruleId: 'r_case',
      },
      {
        kind: 'rule_case',
        path: '$.rules[3].testCases[0].accessOverlay.rules[0].match',
        ruleId: 'r_case',
      },
      {
        kind: 'rule_case',
        path: '$.rules[3].testCases[0].accessOverlay.rules[1].match',
        ruleId: 'r_case',
      },
      {
        kind: 'rule_case',
        path: '$.rules[3].testCases[0].accessOverlay.rules[2].match',
        ruleId: 'r_case',
      },
      {
        kind: 'rule_case',
        path: '$.rules[3].testCases[0].accessOverlay.rules[3].match',
        ruleId: 'r_case',
      },
      { kind: 'layout_field', path: '$.layout[0].fieldId' },
      { kind: 'layout_field', path: '$.layout[1].fields[0]' },
      { kind: 'signature_cover', path: '$.fields[2].covers[0]' },
      { kind: 'option_source', path: '$.fields[3].optionSource.dependsOn[0]' },
      { kind: 'option_source', path: '$.fields[4].optionSource.fieldId' },
    ]);
  });

  it('reports a rule target it cannot read as a target rather than as no reference', () => {
    const broken: AuthoringDocument = {
      ...DOCUMENT,
      rules: [
        {
          ruleId: 'r_broken',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_watched',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'rule.r_case',
          expr: 'f_watched >',
        },
      ],
    };

    const report = referencesOf(broken, 'f_watched');

    expect(report.references).toEqual([
      { kind: 'rule_field', path: '$.rules[0].fieldId', ruleId: 'r_broken' },
      { kind: 'layout_field', path: '$.layout[0].fieldId' },
      { kind: 'layout_field', path: '$.layout[1].fields[0]' },
      { kind: 'signature_cover', path: '$.fields[2].covers[0]' },
      { kind: 'option_source', path: '$.fields[3].optionSource.dependsOn[0]' },
      { kind: 'option_source', path: '$.fields[4].optionSource.fieldId' },
    ]);
    expect(report.unparseable).toEqual([
      {
        source: 'rule',
        sourceId: 'r_broken',
        path: '$.rules[0].expr',
        detail: expect.stringMatching(/\S/u),
      },
    ]);
    expect(report.dependencyReads).toEqual([]);
  });

  it('names a layout expression it cannot read, and reads the one it can', () => {
    const document: AuthoringDocument = {
      ...DOCUMENT,
      layout: [
        { kind: 'callout', tone: 'info', textKey: 'field.f_other', visibleWhen: 'f_watched == ' },
        {
          kind: 'callout',
          tone: 'info',
          textKey: 'field.f_other',
          visibleWhen: 'present(f_watched)',
        },
        {
          kind: 'section',
          titleKey: 'field.f_other',
          children: [
            {
              kind: 'summary_card',
              titleKey: 'field.f_other',
              params: { score: 'f_watched' },
              readouts: [{ labelKey: 'field.f_other', value: 'f_watched' }],
            },
          ],
        },
      ],
    };

    const report = referencesOf(document, 'f_watched');
    const layoutReads = report.dependencyReads.filter((read) => read.source === 'layout');

    expect(report.unparseable).toContainEqual({
      source: 'layout',
      sourceId: '$.layout[0]',
      path: '$.layout[0].visibleWhen',
      detail: expect.stringMatching(/\S/u),
    });
    expect(layoutReads.map((read) => read.path)).toEqual([
      '$.layout[1].visibleWhen',
      '$.layout[2].children[0].params.score',
      '$.layout[2].children[0].readouts[0].value',
    ]);
  });

  it('distinguishes a rule that parses from one that does not', () => {
    const document: AuthoringDocument = {
      ...DOCUMENT,
      rules: [
        {
          ruleId: 'r_unresolved',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_absent',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'rule.r_case',
          expr: 'f_absent > 0',
        },
      ],
    };

    const report = referencesOf(document, 'f_absent');

    // The parser does not typecheck: an undeclared name parses, so this is a read of that name
    // rather than an unreadable rule. A typo is what it looks like from here, and that is the
    // answer an author needs while the draft is still a draft.
    expect(report.unparseable).toEqual([]);
    expect(report.dependencyReads).toEqual([
      { source: 'rule', sourceId: 'r_unresolved', path: '$.rules[0].expr', rowScoped: false },
    ]);
  });

  it('reports the natural row key member its array declaration depends on', () => {
    // Row identity is a field reference too: removing the member would leave the array's
    // `rowKey` naming no declaration even when no rule or layout node mentions the member.
    expect(referencesOf(DOCUMENT, 'f_code').references).toEqual([
      { kind: 'row_key', path: '$.fields[5].rowKey.fieldId' },
    ]);
  });

  it('reports the message keys the declaration itself names', () => {
    expect(referencesOf(DOCUMENT, 'f_signature').messageKeys).toEqual(['field.f_signature']);
  });

  it('reports an option’s withheld alternate as one of the declaration’s message keys', () => {
    const document: AuthoringDocument = {
      schemaId: 'option_withheld_references',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      layout: [],
      fields: [
        {
          fieldId: 'f_plan',
          primitive: 'string',
          control: 'select',
          labelKey: 'field.f_plan',
          options: [
            {
              code: 'vip',
              labelKey: 'option.f_plan.vip',
              availableWhen: 'true',
              unavailableMessageKey: 'option.f_plan.vip.unavailable',
              unavailableParams: { limit: 'f_plan' },
              unavailableWithheldMessageKey: 'option.f_plan.vip.withheld',
            },
          ],
        },
      ],
      messages: {
        'field.f_plan': { en: 'Plan' },
        'option.f_plan.vip': { en: 'VIP' },
        'option.f_plan.vip.unavailable': { en: 'Not available' },
        'option.f_plan.vip.withheld': { en: 'Not available' },
      },
    };

    expect(referencesOf(document, 'f_plan').messageKeys).toEqual([
      'field.f_plan',
      'option.f_plan.vip',
      'option.f_plan.vip.unavailable',
      'option.f_plan.vip.withheld',
    ]);
  });
});

/** The command door narrows a visual expression or refuses it; it never accepts a half-shape. */
describe('the visual command boundary', () => {
  it.each([
    [
      'a form the vocabulary does not state',
      { mode: 'visual', visual: { kind: 'xor' } },
      '#.expression.visual.kind',
    ],
    [
      'a comparison operator `in` spells as membership',
      {
        mode: 'visual',
        visual: {
          kind: 'comparison',
          op: 'in',
          left: { kind: 'path', path: 'f_a' },
          right: { kind: 'literal', domain: 'integer', value: 1 },
        },
      },
      '#.expression.visual.op',
    ],
    [
      'a list where a scalar belongs',
      {
        mode: 'visual',
        visual: {
          kind: 'comparison',
          op: '>',
          left: { kind: 'list', items: [] },
          right: { kind: 'literal', domain: 'integer', value: 1 },
        },
      },
      '#.expression.visual.left',
    ],
    [
      'a literal domain the language does not state',
      {
        mode: 'visual',
        visual: {
          kind: 'comparison',
          op: '>',
          left: { kind: 'literal', domain: 'float', value: 1 },
          right: { kind: 'literal', domain: 'integer', value: 1 },
        },
      },
      '#.expression.visual.left.domain',
    ],
    [
      'an unknown member on a form',
      {
        mode: 'visual',
        visual: {
          kind: 'capability',
          cap: 'x',
          extra: true,
        },
      },
      '#.expression.visual',
    ],
    ['a mode that is neither arm', { mode: 'sugar', source: 'x' }, '#.expression.mode'],
  ])('refuses %s where it is malformed', (_label, expression, path) => {
    const parsed = parseCommand({
      kind: 'setRuleExpr',
      ruleId: 'r_a',
      expression,
    });

    expect(parsed.ok ? undefined : parsed.refusal.code).toBe('MALFORMED_COMMAND');
    expect(parsed.ok ? undefined : parsed.refusal.path).toBe(path);
  });

  /**
   * One value per guard of the vocabulary reader.
   *
   * The reader is the store's boundary, so every branch it states is a value a host can hand it:
   * a missing member, a member of the wrong type, a token outside a closed list, a list where a
   * scalar belongs, a literal that is not canonical JSON, and a tree nested past its bound. Each
   * case names the location the refusal must state, because a host shows that path to an author.
   */
  it.each([
    ['a value that is not an object', 'comparison', '#.expression.visual'],
    ['a form with no kind', {}, '#.expression.visual.kind'],
    ['a kind that is not text', { kind: 3 }, '#.expression.visual.kind'],
    [
      'a connective with one operand',
      { kind: 'and', args: [{ kind: 'capability', cap: 'x' }] },
      '#.expression.visual.args',
    ],
    [
      'a connective whose operand is malformed',
      { kind: 'or', args: [{ kind: 'capability', cap: 'x' }, { kind: 'nope' }] },
      '#.expression.visual.args[1].kind',
    ],
    ['a negation of a malformed form', { kind: 'not', operand: 7 }, '#.expression.visual.operand'],
    [
      'an operator that is not text',
      {
        kind: 'comparison',
        op: 1,
        left: { kind: 'path', path: 'f_a' },
        right: { kind: 'path', path: 'f_a' },
      },
      '#.expression.visual.op',
    ],
    [
      'candidates that are not a list',
      {
        kind: 'membership',
        left: { kind: 'path', path: 'f_a' },
        candidates: { kind: 'path', path: 'f_a' },
      },
      '#.expression.visual.candidates',
    ],
    [
      'a text match whose operator is outside the list',
      {
        kind: 'text_match',
        op: 'matches',
        subject: { kind: 'path', path: 'f_a' },
        text: { kind: 'path', path: 'f_a' },
      },
      '#.expression.visual.op',
    ],
    [
      'a presence check outside the list',
      { kind: 'check', check: 'missing', path: { kind: 'path', path: 'f_a' } },
      '#.expression.visual.check',
    ],
    [
      'a check over no path',
      { kind: 'check', check: 'empty', path: { kind: 'path' } },
      '#.expression.visual.path.path',
    ],
    [
      'a path with an unknown member',
      { kind: 'check', check: 'empty', path: { kind: 'path', path: 'f_a', steps: 2 } },
      '#.expression.visual.path',
    ],
    [
      'a format check over a list',
      { kind: 'format_check', check: 'is_email', value: { kind: 'list', items: [] } },
      '#.expression.visual.value',
    ],
    [
      'a uniqueness test over an empty path',
      { kind: 'unique_value', array: { kind: 'path', path: '' } },
      '#.expression.visual.array.path',
    ],
    [
      'a member uniqueness test whose member is no path',
      { kind: 'unique_member', array: { kind: 'path', path: 'f_rows' }, member: 'f_code' },
      '#.expression.visual.member',
    ],
    [
      'a count whose bound is a list',
      {
        kind: 'count',
        path: { kind: 'path', path: 'f_arr' },
        op: '>',
        count: { kind: 'list', items: [] },
      },
      '#.expression.visual.count',
    ],
    [
      'a date window with a span outside the list',
      {
        kind: 'date_window',
        span: 'years_between',
        op: '>',
        from: { kind: 'path', path: 'f_date' },
        to: { kind: 'path', path: 'f_date' },
        amount: { kind: 'literal', domain: 'integer', value: 1 },
      },
      '#.expression.visual.span',
    ],
    ['a capability without its flag', { kind: 'capability' }, '#.expression.visual.cap'],
    [
      'a literal whose value is not canonical JSON',
      {
        kind: 'comparison',
        op: '>',
        left: { kind: 'literal', domain: 'integer', value: 1.5 },
        right: { kind: 'literal', domain: 'integer', value: 1 },
      },
      '#.expression.visual.left.value',
    ],
    [
      'a literal with an unknown member',
      {
        kind: 'comparison',
        op: '>',
        left: { kind: 'literal', domain: 'integer', value: 1, unit: 'x' },
        right: { kind: 'literal', domain: 'integer', value: 1 },
      },
      '#.expression.visual.left',
    ],
    [
      'a list with an unknown member',
      {
        kind: 'membership',
        left: { kind: 'path', path: 'f_a' },
        candidates: { kind: 'list', items: [], size: 2 },
      },
      '#.expression.visual.candidates',
    ],
    [
      'a list whose items are not a list',
      { kind: 'membership', left: { kind: 'path', path: 'f_a' }, candidates: { kind: 'list' } },
      '#.expression.visual.candidates.items',
    ],
    [
      'a list nested inside a list',
      {
        kind: 'membership',
        left: { kind: 'path', path: 'f_a' },
        candidates: { kind: 'list', items: [{ kind: 'list', items: [] }] },
      },
      '#.expression.visual.candidates.items[0]',
    ],
    [
      'a value that is neither a literal nor a path',
      {
        kind: 'comparison',
        op: '>',
        left: { kind: 'call' },
        right: { kind: 'literal', domain: 'integer', value: 1 },
      },
      '#.expression.visual.left.kind',
    ],
    [
      'a form nested past the reader bound',
      nestNegations(MAX_VISUAL_NESTING + 1),
      `#.expression.visual${'.operand'.repeat(MAX_VISUAL_NESTING)}`,
    ],
  ])('refuses %s at the location it states', (_label, visual, path) => {
    const parsed = parseCommand({
      kind: 'setRuleExpr',
      ruleId: 'r_a',
      expression: { mode: 'visual', visual },
    });

    expect(parsed.ok ? undefined : parsed.refusal.code).toBe('MALFORMED_COMMAND');
    expect(parsed.ok ? undefined : parsed.refusal.path).toBe(path);
  });

  it('refuses a deeply nested literal value instead of overflowing the reader stack', () => {
    let value: unknown = null;
    for (let depth = 0; depth < 10_000; depth += 1) value = [value];

    const parsed = parseCommand({
      kind: 'setRuleExpr',
      ruleId: 'r_a',
      expression: {
        mode: 'visual',
        visual: {
          kind: 'comparison',
          op: '==',
          left: { kind: 'literal', domain: 'string', value },
          right: { kind: 'literal', domain: 'string', value: 'x' },
        },
      },
    });

    expect(parsed.ok ? undefined : parsed.refusal).toMatchObject({
      code: 'MALFORMED_COMMAND',
      path: '#.expression.visual.left.value',
    });
  });

  it('accepts both arms and keeps the source bytes', () => {
    const parsed = parseCommand({
      kind: 'setRuleExpr',
      ruleId: 'r_a',
      expression: { mode: 'advanced', source: ' f_a>1 ' },
    });

    expect(parsed).toEqual({
      ok: true,
      command: {
        kind: 'setRuleExpr',
        ruleId: 'r_a',
        expression: { mode: 'advanced', source: ' f_a>1 ' },
      },
    });
  });
});

/** A document a host loaded from a file: the members are typed, the values are what it held. */
function untypedDocument(value: unknown): AuthoringDocument {
  return value as unknown as AuthoringDocument;
}

/** One draft with a watch field, so every slot below names a declaration the report resolves. */
function slotDocument(
  rules: readonly unknown[],
  layout: readonly unknown[] = [],
): AuthoringDocument {
  return untypedDocument({
    schemaId: 'slot_form',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [{ fieldId: 'f_watched', primitive: 'string', control: 'text' }],
    layout,
    messages: {},
    rules,
  });
}

/** A `validate` rule naming `f_watched` as its target, with the expression the case supplies. */
function validateRule(ruleId: string, expr: unknown, extra: object = {}): unknown {
  return {
    ruleId,
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_watched',
    evaluateOn: 'client',
    severity: 'block',
    messageKey: `rule.${ruleId}`,
    expr,
    ...extra,
  };
}

describe('the rule slots the runtime reads', () => {
  it('reads a screen rule’s reasons and ignores another kind’s, as `ruleExpressions` does', () => {
    // The runtime folds `rule.reasons` only for `kind: 'screen'`; a `validate` rule that states
    // one is a malformed draft. Enumerating it would invent a read of `f_watched` and, when the
    // reason does not parse, name a slot the artifact never reads as unparseable.
    const document = slotDocument([
      validateRule('r_validate', 'present(f_watched)', {
        reasons: [{ code: 'BAD', messageKey: 'rule.r_validate', when: 'f_watched >' }],
      }),
      {
        ruleId: 'r_screen',
        kind: 'screen',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'rule.r_screen',
        expr: 'present(f_watched)',
        reasons: [
          { code: 'LOW', messageKey: 'screen.r_screen.low', when: 'present(f_watched)' },
          { code: 'BROKEN', messageKey: 'screen.r_screen.bad', when: 'f_watched >' },
        ],
      },
    ]);

    const report = referencesOf(document, 'f_watched');
    const readPaths = report.dependencyReads.map((read) => read.path);
    const unparseablePaths = report.unparseable.map((slot) => slot.path);

    expect(readPaths).toContain('$.rules[1].reasons[0].when');
    expect(readPaths).not.toContain('$.rules[0].reasons[0].when');
    expect(unparseablePaths).toContain('$.rules[1].reasons[1].when');
    expect(unparseablePaths).not.toContain('$.rules[0].reasons[0].when');

    // The slot list mirrors the same decision: one implementation, two views.
    const validate = document.rules?.[0];
    if (validate === undefined) throw new Error('the fixture states the validate rule');
    expect(ruleExpressionSlots(validate, '$.rules[0]').map((slot) => slot.path)).not.toContain(
      '$.rules[0].reasons[0].when',
    );
  });
});

describe('a slot that holds no source text', () => {
  it('names a rule slot that is not a string instead of handing it to the parser', () => {
    const document = slotDocument([validateRule('r_null', null)]);

    expect(() => referencesOf(document, 'f_watched')).not.toThrow();
    const report = referencesOf(document, 'f_watched');

    expect(report.unparseable).toEqual([
      {
        source: 'rule',
        sourceId: 'r_null',
        path: '$.rules[0].expr',
        detail: expect.stringContaining('null'),
      },
    ]);
    expect(report.dependencyReads).toEqual([]);
  });

  it('names a layout slot that is not a string instead of dropping it', () => {
    const document = slotDocument(
      [],
      [
        {
          kind: 'callout',
          tone: 'info',
          textKey: 'callout.one',
          visibleWhen: null,
          params: { score: 7 },
        },
      ],
    );

    const report = referencesOf(document, 'f_watched');

    expect(report.unparseable.map((slot) => slot.path)).toEqual([
      '$.layout[0].visibleWhen',
      '$.layout[0].params.score',
    ]);
    expect(report.unparseable.map((slot) => slot.detail)).toEqual([
      expect.stringContaining('null'),
      expect.stringContaining('number'),
    ]);
    expect(report.dependencyReads).toEqual([]);
  });
});

/** A draft with `fieldCount` declarations and `ruleCount` rules, every rule reading `f_0`. */
function largeDraft(fieldCount: number, ruleCount: number): AuthoringDocument {
  const fields: AuthoringField[] = Array.from({ length: fieldCount }, (_unused, index) => ({
    fieldId: `f_${String(index)}`,
    primitive: 'string',
    control: 'text',
  }));
  return {
    schemaId: 'large_form',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields,
    layout: [],
    messages: {},
    rules: Array.from({ length: ruleCount }, (_unused, index) => ({
      ruleId: `r_${String(index)}`,
      kind: 'validate' as const,
      scope: 'field' as const,
      fieldId: 'f_0',
      evaluateOn: 'client' as const,
      severity: 'block' as const,
      messageKey: `rule.r_${String(index)}`,
      expr: 'f_0 > 0',
    })),
  };
}

describe('the impact walk shares one read pass across fields', () => {
  it('parses each expression slot once while every one of 500 fields asks its question', () => {
    const document = largeDraft(500, 200);
    const before = expressionSlotParses();

    for (let index = 0; index < 500; index += 1) referencesOf(document, `f_${String(index)}`);

    // The document holds 200 slots; a walk once per field would parse 100 000.
    expect(expressionSlotParses() - before).toBe(200);
    expect(referencesOf(document, 'f_0').dependencyReads).toHaveLength(200);
    expect(referencesOf(document, 'f_250').dependencyReads).toEqual([]);
  });

  it('serves a repeat question from the index keyed by the document it read', () => {
    const document = largeDraft(500, 200);
    referencesOf(document, 'f_0');
    const before = expressionSlotParses();

    expect(referencesOf(document, 'f_499').dependencyReads).toEqual([]);
    expect(expressionSlotParses() - before).toBe(0);
  });

  it('reads another document for itself rather than borrowing this one’s index', () => {
    referencesOf(largeDraft(2, 1), 'f_0');
    const other = largeDraft(2, 1);
    const before = expressionSlotParses();

    expect(referencesOf(other, 'f_0').dependencyReads).toHaveLength(1);
    expect(expressionSlotParses() - before).toBe(1);
  });
});
