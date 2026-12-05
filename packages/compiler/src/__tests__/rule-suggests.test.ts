import { describe, expect, it } from 'vitest';
import { compile, printExpr } from '@azx-pbc/axiom-compiler';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import { artifactBehaviour, canonicalizeRestricted, isRecord } from '@azx-pbc/axiom-runtime';
import type {
  CompiledRule,
  CompiledSchema,
  CompiledSuggestion,
  CompiledSuggestionOperation,
  ExprNode,
} from '@azx-pbc/axiom-runtime';
import { isDeferredStub } from '../compile/rules.js';
import { compileSuggestions } from '../compile/suggestions.js';
import type { Compilation } from '../compile/compilation.js';

/**
 * `suggests` on a `validate` rule: the alternatives a host may offer when the rule decides FAIL
 * (`RULES-6.1.1`, `RULES-6.1.2`).
 *
 * The compile is the only place an alternative is checked. A report carries data a host applies,
 * so an operation naming a binding the document does not declare, a value the target cannot hold,
 * or a row the artifact cannot identify would reach a device as a change set it has to refuse.
 * Each refusal here names the member, the cause and the repair, and each accepted alternative
 * reaches the artifact in the shape the runtime evaluates.
 */

interface SuggestsDocument {
  schemaId: string;
  schemaVersion: number;
  exprVersion: number;
  fields: Record<string, unknown>[];
  messages: Record<string, Record<string, string>>;
  rules: Record<string, unknown>[];
  layout?: Record<string, unknown>[];
}

const MESSAGES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'msg.check': { en: 'The amount is above the cap.' },
  'msg.row': { en: 'This row has no quantity.' },
  'msg.alt_cap': { en: 'Set the cap to the ceiling' },
  'msg.alt_clear': { en: 'Clear the note' },
  'msg.alt_drop': { en: 'Drop the override' },
  'msg.alt_append': { en: 'Add a line' },
  'msg.alt_first': { en: 'Remove the first line' },
  'msg.alt_zero': { en: 'Zero this row' },
  'msg.alt_remove': { en: 'Remove this row' },
  'msg.alt_two': { en: 'Set two rows' },
  'msg.low': { en: 'Low' },
  'msg.high': { en: 'High' },
};

/** A document with one declared value of each shape a suggestion can write. */
function baseSuggestsDocument(): SuggestsDocument {
  return {
    schemaId: 'rule_alternatives',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      { fieldId: 'f_cap', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_override', primitive: 'integer', control: 'integer' },
      {
        fieldId: 'f_status',
        primitive: 'string',
        control: 'select',
        options: [
          { code: 'LOW', labelKey: 'msg.low' },
          { code: 'HIGH', labelKey: 'msg.high' },
        ],
      },
      {
        fieldId: 'f_sig',
        primitive: 'signature_ref',
        control: 'signature_capture',
        covers: ['f_amount'],
      },
      { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
      {
        fieldId: 'f_lines',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        fields: [
          { fieldId: 'f_code', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        ],
      },
      {
        fieldId: 'f_entries',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [
          { fieldId: 'f_entry_code', primitive: 'string', control: 'text' },
          { fieldId: 'f_entry_qty', primitive: 'integer', control: 'integer' },
        ],
      },
      {
        fieldId: 'f_scores',
        primitive: 'array',
        control: 'tags',
        rowKey: { mode: 'assigned' },
        items: { primitive: 'integer' },
      },
      {
        fieldId: 'f_choices',
        primitive: 'array',
        control: 'multiselect',
        optionSource: { kind: 'host', sourceId: 'choices' },
        items: { primitive: 'string' },
      },
      {
        fieldId: 'f_closed_choices',
        primitive: 'array',
        control: 'multiselect',
        options: [
          { code: 'LOW', labelKey: 'msg.low' },
          { code: 'HIGH', labelKey: 'msg.high' },
        ],
        items: { primitive: 'string' },
      },
      {
        fieldId: 'f_ranks',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_rank' },
        fields: [
          { fieldId: 'f_rank', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_score', primitive: 'integer', control: 'integer' },
        ],
      },
      {
        fieldId: 'f_docs',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_doc_code' },
        fields: [
          { fieldId: 'f_doc_code', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_doc_sig',
            primitive: 'signature_ref',
            control: 'signature_capture',
            covers: ['f_amount'],
          },
        ],
      },
      {
        fieldId: 'f_weights',
        primitive: 'array',
        control: 'tags',
        rowKey: { mode: 'assigned' },
        items: { primitive: 'quantity', units: ['kg'], scale: 2 },
      },
      {
        fieldId: 'f_durations',
        primitive: 'array',
        control: 'tags',
        rowKey: { mode: 'assigned' },
        items: { primitive: 'duration', unit: 'hours' },
      },
      {
        fieldId: 'f_picks',
        primitive: 'array',
        control: 'multiselect',
        optionSource: { kind: 'host', sourceId: 'picks' },
        items: { primitive: 'integer' },
      },
      {
        fieldId: 'f_totals',
        primitive: 'array',
        control: 'multiselect',
        optionSource: { kind: 'host', sourceId: 'totals' },
        items: { primitive: 'decimal' },
      },
      {
        fieldId: 'f_prices',
        primitive: 'array',
        control: 'multiselect',
        optionSource: { kind: 'host', sourceId: 'prices' },
        items: { primitive: 'money', currency: 'USD', scale: 2 },
      },
      {
        fieldId: 'f_groups',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_group_code' },
        fields: [
          { fieldId: 'f_group_code', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_marks',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_mark_code' },
            fields: [
              { fieldId: 'f_mark_code', primitive: 'string', control: 'text' },
              { fieldId: 'f_mark_value', primitive: 'integer', control: 'integer' },
            ],
          },
          {
            fieldId: 'f_group_scores',
            primitive: 'array',
            control: 'tags',
            rowKey: { mode: 'assigned' },
            items: { primitive: 'integer' },
          },
        ],
      },
    ],
    messages: { ...MESSAGES },
    rules: [
      {
        ruleId: 'r_total',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total',
        evaluateOn: 'client',
        expr: 'f_amount + f_cap',
      },
    ],
  };
}

/** A document whose only declared option sits on a member of a nested array. */
function nestedOptionDocument(option: Record<string, unknown>): SuggestsDocument {
  return {
    schemaId: 'nested_option_alternatives',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
      {
        fieldId: 'f_groups',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_group_code' },
        fields: [
          { fieldId: 'f_group_code', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_marks',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_mark_code' },
            fields: [
              { fieldId: 'f_mark_code', primitive: 'string', control: 'text' },
              {
                fieldId: 'f_mark_value',
                primitive: 'string',
                control: 'select',
                options: [option, { code: 'HIGH', labelKey: 'msg.high' }],
              },
            ],
          },
        ],
      },
    ],
    messages: { ...MESSAGES },
    rules: [],
  };
}

/** One `validate` rule over `f_amount`, with the members the kind requires. */
function checkRule(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ruleId: 'r_check',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_amount',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'msg.check',
    expr: 'f_amount <= f_cap',
    ...overrides,
  };
}

/** A document whose last rule is `rule`. */
function documentOf(rule: Record<string, unknown>): SuggestsDocument {
  const document = baseSuggestsDocument();
  document.rules.push(rule);
  return document;
}

/** One alternative a test case writes, with its operations. */
function alternative(labelKey: string, operations: readonly unknown[]): Record<string, unknown> {
  return { labelKey, operations };
}

/**
 * A compilation with no declarations at all.
 *
 * The operation-kind guard runs before any lookup, so an empty state is enough to call the walk
 * directly: the two refusals it can state there are the ones the closed metaschema would state
 * first for an authored document, and the guard exists for a caller that hands it a compiled form.
 */
function emptyCompilation(): Compilation {
  return {
    diagnostics: [],
    warnings: [],
    declarations: {},
    declaredTables: new Set(),
    pinnedVersions: new Map(),
    suppliedTables: new Set(),
    suppliedVersions: new Map(),
    messages: {},
    options: new Map(),
    dynamicOptions: new Set(),
    declaredFieldPaths: new Map(),
    declaredPathsById: new Map(),
    fieldsById: new Map(),
    rowContainers: new Map(),
    signatureCovers: new Map(),
    ruleIds: new Set(),
    computed: { definitions: new Map(), writers: new Map() },
    layoutTargets: new Set(),
    allowRegex: true,
  };
}

/** The rules one document compiles to, or the failure a case is looking for. */
function compiled(document: SuggestsDocument, target?: 'client'): CompiledSchema {
  const result = compile(JSON.stringify(document), target === undefined ? {} : { target });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.schema;
}

function diagnosticsOf(document: SuggestsDocument): readonly SchemaDiagnostic[] {
  const result = compile(JSON.stringify(document));
  return result.ok ? [] : result.diagnostics;
}

/** The one diagnostic a test expects, so a case cannot pass on a different refusal. */
function refusal(document: SuggestsDocument): SchemaDiagnostic {
  const diagnostics = diagnosticsOf(document);
  expect(diagnostics).toHaveLength(1);
  const [diagnostic] = diagnostics;
  if (diagnostic === undefined) throw new Error('the document compiled unexpectedly');
  return diagnostic;
}

/** The compiled rule of one artifact by id. */
function ruleOf(schema: CompiledSchema, ruleId: string): CompiledRule {
  const rule = (schema.rules ?? []).find((candidate) => candidate.ruleId === ruleId);
  if (rule === undefined) throw new Error(`the artifact carries no rule \`${ruleId}\``);
  return rule;
}

/** One expression printed back to Expr v1 source, or the printer's refusal as the case failure. */
function print(node: ExprNode): string {
  const printed = printExpr(node);
  if (!printed.ok) throw new Error(`the printer refused: ${printed.reason}: ${printed.detail}`);
  return printed.source;
}

/** One alternative at a position, or the failure of a case that expected it there. */
function alternativeAt(rule: CompiledRule, index: number): CompiledSuggestion {
  const suggestion = (rule.suggests ?? [])[index];
  if (suggestion === undefined)
    throw new Error(`the rule offers no alternative at ${String(index)}`);
  return suggestion;
}

/** The compiled ref a `value`, `null` or `remove` operation writes, or the failure of the case. */
function refOf(operation: CompiledSuggestionOperation): Record<string, unknown> {
  switch (operation.kind) {
    case 'value':
    case 'null':
    case 'remove':
      return { ...operation.ref };
    case 'append':
    case 'removeRow':
      throw new Error(`\`${operation.kind}\` writes an array, not a binding`);
  }
}

/** One compiled operation at a position, or the failure of a case that expected it there. */
function operationAt(
  rule: CompiledRule,
  suggestion: number,
  operation: number,
): CompiledSuggestionOperation {
  const found = alternativeAt(rule, suggestion).operations[operation];
  if (found === undefined) throw new Error('the alternative offers no such operation');
  return found;
}

/**
 * The document rewritten so every compiled suggestion expression is written as its canonical
 * source, the way an editor saves what the printer produced.
 */
function printedDocument(document: SuggestsDocument): SuggestsDocument {
  const schema = compiled(document);
  const rewritten = structuredClone(document);
  for (const rule of rewritten.rules) {
    const ruleId = rule['ruleId'];
    const authored = rule['suggests'];
    if (typeof ruleId !== 'string' || !Array.isArray(authored)) continue;
    const compiledRule = ruleOf(schema, ruleId);
    authored.forEach((entry, suggestionIndex) => {
      if (!isRecord(entry)) return;
      const operations = entry['operations'];
      if (!Array.isArray(operations)) return;
      const compiledOperations = alternativeAt(compiledRule, suggestionIndex).operations;
      operations.forEach((operation, operationIndex) => {
        const compiledOperation = compiledOperations[operationIndex];
        if (compiledOperation === undefined || !isRecord(operation)) return;
        if (compiledOperation.kind === 'value') {
          operation['value'] = print(compiledOperation.value);
        }
        if (compiledOperation.kind === 'append') {
          const row = operation['row'];
          if (!isRecord(row)) return;
          for (const [name, node] of Object.entries(compiledOperation.row)) {
            row[name] = print(node);
          }
        }
      });
    });
  }
  return rewritten;
}

/** The behaviour identity of one rule in an artifact, or the failure of a case that expected it. */
function ruleHashOf(schema: CompiledSchema, ruleId: string): string {
  const found = artifactBehaviour(schema).rules.find((entry) => entry.ruleId === ruleId);
  if (found === undefined) throw new Error(`the artifact's identity names no rule \`${ruleId}\``);
  return found.ruleHash;
}

/** One rule whose alternatives cover every operation a host can apply. */
function suggestedDocument(): SuggestsDocument {
  return documentOf(
    checkRule({
      suggests: [
        alternative('msg.alt_cap', [
          { kind: 'value', ref: { fieldId: 'f_cap' }, value: 'f_amount+1' },
          { kind: 'null', ref: { fieldId: 'f_note' } },
          { kind: 'remove', ref: { fieldId: 'f_override' } },
        ]),
        alternative('msg.alt_append', [
          { kind: 'append', fieldId: 'f_lines', row: { f_code: '"NEW"', f_qty: 'f_override' } },
        ]),
        alternative('msg.alt_first', [{ kind: 'removeRow', fieldId: 'f_lines', rowKey: 'A1' }]),
      ],
    }),
  );
}

describe('a valid rule suggestion set', () => {
  it('compiles every operation into the shape the runtime evaluates', () => {
    const rule = ruleOf(compiled(suggestedDocument()), 'r_check');
    expect((rule.suggests ?? []).map((entry) => entry.labelKey)).toEqual([
      'msg.alt_cap',
      'msg.alt_append',
      'msg.alt_first',
    ]);
    expect(
      (rule.suggests ?? []).map((entry) => entry.operations.map((operation) => operation.kind)),
    ).toEqual([['value', 'null', 'remove'], ['append'], ['removeRow']]);

    expect(rule.suggests ?? []).toHaveLength(3);
    expect(refOf(operationAt(rule, 0, 0))).toEqual({ fieldId: 'f_cap' });
    expect(operationAt(rule, 0, 1)).toMatchObject({ kind: 'null', ref: { fieldId: 'f_note' } });
    expect(operationAt(rule, 0, 2)).toMatchObject({
      kind: 'remove',
      ref: { fieldId: 'f_override' },
    });
    expect(operationAt(rule, 2, 0)).toMatchObject({ kind: 'removeRow', rowKey: 'A1' });

    const valueOperation = operationAt(rule, 0, 0);
    expect(valueOperation.kind).toBe('value');
    if (valueOperation.kind !== 'value') throw new Error('the alternative lost its value write');
    expect(print(valueOperation.value)).toBe('f_amount + 1');

    const appendOperation = operationAt(rule, 1, 0);
    expect(appendOperation.kind).toBe('append');
    if (appendOperation.kind !== 'append') throw new Error('the alternative lost its append');
    expect(appendOperation.fieldId).toBe('f_lines');
    expect(Object.keys(appendOperation.row)).toEqual(['f_code', 'f_qty']);
    const code = appendOperation.row['f_code'];
    const quantity = appendOperation.row['f_qty'];
    if (code === undefined || quantity === undefined) throw new Error('the row lost a member');
    expect(print(code)).toBe('"NEW"');
    expect(print(quantity)).toBe('f_override');
  });

  it('recompiles to an identical artifact after the printer writes every expression back', () => {
    const document = suggestedDocument();
    const printed = printedDocument(document);
    // The authored `f_amount+1` is not the canonical spelling, so the printer changed the source
    // the case recompiles. Without that the round trip would only prove the parse is stable.
    expect(printed.rules).not.toEqual(document.rules);
    expect(compiled(printed)).toEqual(compiled(document));
  });

  it('states the row an item-scoped rule judged as the reserved `current` key', () => {
    const document = documentOf(
      checkRule({
        ruleId: 'r_row',
        scope: 'item',
        fieldId: 'f_lines',
        expr: '$it.f_qty > 0',
        messageKey: 'msg.row',
        suggests: [
          alternative('msg.alt_zero', [
            { kind: 'value', ref: { fieldId: 'f_qty', rowKey: 'current' }, value: '0' },
          ]),
          alternative('msg.alt_remove', [
            { kind: 'removeRow', fieldId: 'f_lines', rowKey: 'current' },
          ]),
        ],
      }),
    );
    const rule = ruleOf(compiled(document), 'r_row');
    expect(refOf(operationAt(rule, 0, 0))).toEqual({ fieldId: 'f_qty', rowKey: 'current' });
    expect(operationAt(rule, 1, 0)).toMatchObject({ kind: 'removeRow', rowKey: 'current' });
    expect(compiled(printedDocument(document))).toEqual(compiled(document));
  });

  it('writes the current element of an assigned scalar array', () => {
    const document = documentOf(
      checkRule({
        ruleId: 'r_score',
        scope: 'item',
        fieldId: 'f_scores',
        expr: '$it > 0',
        messageKey: 'msg.row',
        suggests: [
          alternative('msg.alt_zero', [
            { kind: 'value', ref: { fieldId: 'f_scores', rowKey: 'current' }, value: '0' },
          ]),
          alternative('msg.alt_clear', [
            { kind: 'null', ref: { fieldId: 'f_scores', rowKey: 'current' } },
          ]),
        ],
      }),
    );
    const rule = ruleOf(compiled(document), 'r_score');
    expect(refOf(operationAt(rule, 0, 0))).toEqual({
      fieldId: 'f_scores',
      rowKey: 'current',
    });
    // Assigned identity does not depend on the item's value, so null is a valid element write.
    expect(operationAt(rule, 1, 0).kind).toBe('null');
  });

  it('removes a literal value-identified row', () => {
    const document = documentOf(
      checkRule({
        suggests: [
          alternative('msg.alt_remove', [
            { kind: 'removeRow', fieldId: 'f_choices', rowKey: 'LOW' },
          ]),
        ],
      }),
    );
    expect(operationAt(ruleOf(compiled(document), 'r_check'), 0, 0)).toMatchObject({
      kind: 'removeRow',
      fieldId: 'f_choices',
      rowKey: 'LOW',
    });
  });

  it('resolves `current` against a value-identified row', () => {
    const document = documentOf(
      checkRule({
        ruleId: 'r_choice',
        scope: 'item',
        fieldId: 'f_choices',
        expr: '$it != "LOW"',
        messageKey: 'msg.row',
        suggests: [
          alternative('msg.alt_remove', [
            { kind: 'removeRow', fieldId: 'f_choices', rowKey: 'current' },
          ]),
        ],
      }),
    );
    expect(operationAt(ruleOf(compiled(document), 'r_choice'), 0, 0)).toMatchObject({
      kind: 'removeRow',
      fieldId: 'f_choices',
      rowKey: 'current',
    });
  });

  it('writes or removes a nested scalar array as a member of the outer row', () => {
    const document = documentOf(
      checkRule({
        suggests: [
          alternative('msg.alt_two', [
            {
              kind: 'value',
              ref: { fieldId: 'f_group_scores', rowKey: 'g1' },
              value: '[1, 2]',
            },
          ]),
          alternative('msg.alt_remove', [
            { kind: 'remove', ref: { fieldId: 'f_group_scores', rowKey: 'g1' } },
          ]),
          alternative('msg.alt_clear', [
            { kind: 'null', ref: { fieldId: 'f_group_scores', rowKey: 'g1' } },
          ]),
        ],
      }),
    );
    const rule = ruleOf(compiled(document), 'r_check');
    expect(rule.suggests?.map((entry) => entry.operations[0]?.kind)).toEqual([
      'value',
      'remove',
      'null',
    ]);
  });

  it('admits two appends when each states a different natural key', () => {
    const document = documentOf(
      checkRule({
        suggests: [
          alternative('msg.alt_append', [
            { kind: 'append', fieldId: 'f_lines', row: { f_code: '"A1"', f_qty: '1' } },
            { kind: 'append', fieldId: 'f_lines', row: { f_code: '"A2"', f_qty: '2' } },
          ]),
        ],
      }),
    );
    const rule = ruleOf(compiled(document), 'r_check');
    expect(alternativeAt(rule, 0).operations.map((operation) => operation.kind)).toEqual([
      'append',
      'append',
    ]);
  });

  it('admits two writes to one field when each names a different row', () => {
    const document = documentOf(
      checkRule({
        suggests: [
          alternative('msg.alt_two', [
            { kind: 'value', ref: { fieldId: 'f_qty', rowKey: 'A1' }, value: '1' },
            { kind: 'value', ref: { fieldId: 'f_qty', rowKey: 'A2' }, value: '2' },
          ]),
        ],
      }),
    );
    expect(diagnosticsOf(document)).toEqual([]);
  });

  it('states no member when the rule declares no alternative, and moves the identity when it does', () => {
    const plain = compiled(documentOf(checkRule()));
    const suggested = suggestedDocument();
    const plainRule = ruleOf(plain, 'r_check');
    expect(Object.hasOwn(plainRule, 'suggests')).toBe(false);
    expect(canonicalizeRestricted(plain)).not.toContain('suggests');

    // Declaring an alternative changes what the rule offers, so it moves the rule's identity.
    const plainHash = ruleHashOf(plain, 'r_check');
    const suggestedHash = ruleHashOf(compiled(suggested), 'r_check');
    expect(suggestedHash).not.toBe(plainHash);

    // Relabelling an alternative is presentation and moves nothing; changing what it writes is a
    // decision and moves the hash beside it. The pair is what makes the member's classification
    // observable rather than a claim about the projection.
    const relabelled = structuredClone(suggested);
    const relabelledRule = relabelled.rules[1];
    const relabelledSuggests = relabelledRule?.['suggests'];
    if (!Array.isArray(relabelledSuggests) || !isRecord(relabelledSuggests[0])) {
      throw new Error('the fixture lost its first alternative');
    }
    relabelledSuggests[0]['labelKey'] = 'msg.alt_clear';
    expect(ruleHashOf(compiled(relabelled), 'r_check')).toBe(suggestedHash);

    const rewritten = structuredClone(suggested);
    const rewrittenRule = rewritten.rules[1];
    const rewrittenSuggests = rewrittenRule?.['suggests'];
    if (!Array.isArray(rewrittenSuggests) || !isRecord(rewrittenSuggests[0])) {
      throw new Error('the fixture lost its first alternative');
    }
    const operations = rewrittenSuggests[0]['operations'];
    if (!Array.isArray(operations) || !isRecord(operations[0])) {
      throw new Error('the fixture lost its first operation');
    }
    operations[0]['value'] = 'f_amount + 2';
    expect(ruleHashOf(compiled(rewritten), 'r_check')).not.toBe(suggestedHash);
  });

  it('counts a field an alternative writes as used, so no dead-weight warning names it', () => {
    // The unused-field warning fires only for a top-level field the layout never places and no
    // rule reads. A field an alternative writes is a declared consumer of that field, exactly as
    // a writer's target is, so an alternative must not make its own target look dead.
    const document = documentOf(checkRule());
    document.fields.push({ fieldId: 'f_spare', primitive: 'string', control: 'text' });
    const spare = `$.fields[${String(document.fields.length - 1)}]`;
    document.layout = [{ kind: 'field', fieldId: 'f_amount', colSpan: 1 }];
    const warns = (warnings: readonly { code: string; path: string }[]): boolean =>
      warnings.some((entry) => entry.code === 'UNUSED_FIELD' && entry.path === spare);

    const withoutAlternative = compile(JSON.stringify(document));
    expect(withoutAlternative.ok).toBe(true);
    expect(warns(withoutAlternative.warnings)).toBe(true);

    const rule = document.rules[1];
    if (rule === undefined) throw new Error('the fixture lost its rule');
    rule['suggests'] = [
      alternative('msg.alt_clear', [{ kind: 'null', ref: { fieldId: 'f_spare' } }]),
    ];
    const withAlternative = compile(JSON.stringify(document));
    expect(withAlternative.ok).toBe(true);
    expect(warns(withAlternative.warnings)).toBe(false);
  });

  it('drops a server rule’s alternatives from a client stub', () => {
    const document = suggestedDocument();
    const rule = document.rules[1];
    if (rule === undefined) throw new Error('the fixture lost its rule');
    rule['evaluateOn'] = 'server';
    const client = compiled(document, 'client');
    const stubbed = ruleOf(client, 'r_check');
    expect(isDeferredStub(stubbed)).toBe(true);
    expect(Object.hasOwn(stubbed, 'suggests')).toBe(false);
    // The catalogue keeps the alternatives' text, because a message is presentation the host
    // renders; the rules — the logic a device would act on — carry no alternative at all.
    const ruleBytes = canonicalizeRestricted(client.rules ?? []);
    expect(ruleBytes).not.toContain('suggests');
    expect(ruleBytes).not.toContain('msg.alt_cap');
    // `f_override` is named only by an alternative, so its absence is the alternative's absence.
    expect(ruleBytes).not.toContain('f_override');
    // The server artifact of the same document keeps them, so the stub is what dropped them.
    expect(ruleOf(compiled(document), 'r_check').suggests).toHaveLength(3);
  });
});

describe('a suggestion the artifact cannot state', () => {
  it.each([
    [
      'a kind the artifact does not define',
      { kind: 'replace', ref: { fieldId: 'f_note' } },
      'states operation kind `replace`, which is not one of `value`, `null`, `remove`, `append` or `removeRow`',
    ],
    [
      'no kind at all',
      { ref: { fieldId: 'f_note' } },
      'states no operation `kind`; name one of `value`, `null`, `remove`, `append` or `removeRow`',
    ],
  ])('refuses an operation with %s', (_label, operation, detail) => {
    // The closed metaschema refuses both first, so the walk is called directly with an empty
    // compilation to prove the guard's own two sentences: an operation this version does not
    // understand is refused rather than dropped, which is the defence the guard exists for.
    const compilation = emptyCompilation();
    const result = compileSuggestions(
      compilation,
      [{ labelKey: 'msg.alt_cap', operations: [operation] }],
      '$.rules[0].suggests',
      { description: 'rule `r_check`' },
    );
    expect(result.suggestions).toBeUndefined();
    expect(compilation.diagnostics).toHaveLength(1);
    const [diagnostic] = compilation.diagnostics;
    if (diagnostic === undefined) throw new Error('the guard admitted the operation');
    expect(diagnostic.code).toBe('SCHEMA_INVALID');
    expect(diagnostic.path).toBe('$.rules[0].suggests[0].operations[0].kind');
    expect(diagnostic.detail).toContain(detail);
  });

  it('refuses `suggests` on a rule kind that states no verdict', () => {
    const document = baseSuggestsDocument();
    const rule = document.rules[0];
    if (rule === undefined) throw new Error('the fixture lost its writer');
    rule['suggests'] = [alternative('msg.alt_cap', [{ kind: 'null', ref: { fieldId: 'f_note' } }])];
    const diagnostic = refusal(document);
    expect(diagnostic.code).toBe('SCHEMA_INVALID');
    expect(diagnostic.path).toBe('$.rules[0].suggests');
    expect(diagnostic.detail).toContain('`suggests` is admitted only on a `validate` rule');
    expect(diagnostic.detail).toContain('remove `suggests`');
  });

  it('refuses an empty list of alternatives', () => {
    const diagnostic = refusal(documentOf(checkRule({ suggests: [] })));
    expect(diagnostic.code).toBe('SCHEMA_INVALID');
    expect(diagnostic.path).toBe('$.rules[1].suggests');
    expect(diagnostic.detail).toContain('declares `suggests` with no alternative');
    expect(diagnostic.detail).toContain('or remove `suggests`');
  });

  it('refuses an alternative that offers no operation', () => {
    const diagnostic = refusal(
      documentOf(checkRule({ suggests: [{ labelKey: 'msg.alt_cap', operations: [] }] })),
    );
    expect(diagnostic.code).toBe('SCHEMA_INVALID');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations');
    expect(diagnostic.detail).toContain('alternative 1 of rule `r_check` declares no operation');
    expect(diagnostic.detail).toContain('or remove the alternative');
  });

  it('refuses two operations of one alternative writing the same binding', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_cap', [
              { kind: 'value', ref: { fieldId: 'f_note' }, value: '"a"' },
              { kind: 'remove', ref: { fieldId: 'f_note' } },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('DUPLICATE_WRITER');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[1].ref.fieldId');
    expect(diagnostic.detail).toContain('operation 1');
    expect(diagnostic.detail).toContain('operation 2');
    expect(diagnostic.detail).toContain('state each binding once');
  });

  it('refuses two removals of one row in one alternative', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_first', [
              { kind: 'removeRow', fieldId: 'f_lines', rowKey: 'A1' },
              { kind: 'removeRow', fieldId: 'f_lines', rowKey: 'A1' },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('DUPLICATE_WRITER');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[1].rowKey');
    expect(diagnostic.detail).toContain('operation 1');
    expect(diagnostic.detail).toContain('operation 2');
  });

  it.each([
    [
      'a member of an array, with no row',
      { fieldId: 'f_qty' },
      '$.rules[1].suggests[0].operations[0].ref.fieldId',
    ],
    [
      'a value that holds no row',
      { fieldId: 'f_cap', rowKey: 'A1' },
      '$.rules[1].suggests[0].operations[0].ref.rowKey',
    ],
  ])('refuses a ref naming %s', (_label, ref, path) => {
    const diagnostic = refusal(
      documentOf(
        checkRule({ suggests: [alternative('msg.alt_cap', [{ kind: 'value', ref, value: '1' }])] }),
      ),
    );
    expect(diagnostic.code).toBe('INVALID_ROW_KEY');
    expect(diagnostic.path).toBe(path);
    expect(diagnostic.detail).toContain('rowKey');
  });

  it('refuses literal and current row writes that can alias in either order', () => {
    const writes = [
      { kind: 'value', ref: { fieldId: 'f_qty', rowKey: 'current' }, value: '1' },
      { kind: 'value', ref: { fieldId: 'f_qty', rowKey: 'A1' }, value: '2' },
    ];
    for (const operations of [writes, writes.toReversed()]) {
      const diagnostic = refusal(
        documentOf(
          checkRule({
            ruleId: 'r_row',
            scope: 'item',
            fieldId: 'f_lines',
            expr: '$it.f_qty > 0',
            messageKey: 'msg.row',
            suggests: [alternative('msg.alt_two', operations)],
          }),
        ),
      );
      expect(diagnostic.code).toBe('DUPLICATE_WRITER');
      expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[1].ref.fieldId');
      expect(diagnostic.detail).toContain('operation 1');
      expect(diagnostic.detail).toContain('operation 2');
    }
  });

  it('refuses a target the document does not declare, naming the nearest', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_cap', [{ kind: 'value', ref: { fieldId: 'f_cop' }, value: '1' }]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('UNKNOWN_IDENTIFIER');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].ref.fieldId');
    expect(diagnostic.detail).toContain('does not declare');
    expect(diagnostic.detail).toContain('name a declared `fieldId`');
    expect(diagnostic.suggestions).toContain('f_cap');
  });

  it('refuses a value expression of the wrong type, naming both types', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_cap', [
              { kind: 'value', ref: { fieldId: 'f_cap' }, value: 'f_note' },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('TYPE_MISMATCH');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].value');
    expect(diagnostic.expected).toBe('decimal');
    expect(diagnostic.detail).toContain('whose primitive is decimal');
    expect(diagnostic.detail).toContain('produces string');
    expect(diagnostic.detail).toContain("must produce the target's own type");
    expect(diagnostic.detail).toContain('alternative 1 of rule `r_check`');
  });

  it.each([
    [
      'a value operation',
      {
        kind: 'value',
        ref: { fieldId: 'f_note' },
        value: 'if(f_status == "goldn", "a", "b")',
      },
      '$.rules[1].suggests[0].operations[0].value',
    ],
    [
      'an append row template',
      {
        kind: 'append',
        fieldId: 'f_lines',
        row: { f_code: 'if(f_status == "goldn", "a", "b")' },
      },
      '$.rules[1].suggests[0].operations[0].row.f_code',
    ],
  ])('checks closed option domains inside %s expressions', (_label, operation, path) => {
    const diagnostic = refusal(
      documentOf(checkRule({ suggests: [alternative('msg.alt_cap', [operation])] })),
    );
    expect(diagnostic.code).toBe('UNKNOWN_OPTION');
    expect(diagnostic.path).toBe(path);
    expect(diagnostic.detail).toContain('compares field `f_status` against `goldn`');
  });

  it('checks a closed option domain read through the current scalar row', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          ruleId: 'r_choice',
          scope: 'item',
          fieldId: 'f_closed_choices',
          expr: 'true',
          messageKey: 'msg.row',
          suggests: [
            alternative('msg.alt_cap', [
              {
                kind: 'value',
                ref: { fieldId: 'f_note' },
                value: 'if($it == "goldn", "a", "b")',
              },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('UNKNOWN_OPTION');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].value');
    expect(diagnostic.detail).toContain('compares field `f_closed_choices` against `goldn`');
  });

  it('distinguishes comprehension binders from the rule’s stable `$row`', () => {
    const suggested = (comprehension: string): SuggestsDocument =>
      documentOf(
        checkRule({
          ruleId: 'r_choice',
          scope: 'item',
          fieldId: 'f_closed_choices',
          expr: 'true',
          messageKey: 'msg.row',
          suggests: [
            alternative('msg.alt_cap', [
              {
                kind: 'value',
                ref: { fieldId: 'f_note' },
                value: `if(any(${comprehension}), "a", "b")`,
              },
            ]),
          ],
        }),
      );

    // The comprehension rebinds `$it` to the dynamically sourced element, so the outer rule's
    // closed domain says nothing about this comparison.
    expect(diagnosticsOf(suggested('c in f_choices: $it == "goldn"'))).toEqual([]);
    // A named binder likewise shadows a declared field with the same identifier.
    expect(diagnosticsOf(suggested('f_status in f_choices: f_status == "goldn"'))).toEqual([]);
    // `$row` still names the outer rule's value-identified row and keeps its closed domain.
    const diagnostic = refusal(suggested('c in f_choices: $row == "goldn"'));
    expect(diagnostic.code).toBe('UNKNOWN_OPTION');
    expect(diagnostic.detail).toContain('compares field `f_closed_choices` against `goldn`');
  });

  it('refuses a literal code the target field does not declare', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_cap', [
              { kind: 'value', ref: { fieldId: 'f_status' }, value: '"goldn"' },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('UNKNOWN_OPTION');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].value');
    expect(diagnostic.detail).toContain('writes `goldn` into field `f_status`');
    expect(diagnostic.detail).toContain('the field declares [`LOW`, `HIGH`]');
    expect(diagnostic.detail).toContain('so write a declared code');
  });

  it.each([
    ['a `compute` writer', 'r_total', 'f_total', '`compute`', 1],
    ['a `defaultCompute` writer', 'r_default', 'f_defaulted', '`defaultCompute`', 2],
  ])('refuses a target that %s owns', (_label, ruleId, target, kind, index) => {
    const document = baseSuggestsDocument();
    if (ruleId === 'r_default') {
      document.fields.push({ fieldId: 'f_defaulted', primitive: 'decimal', control: 'decimal' });
      document.rules.push({
        ruleId: 'r_default',
        kind: 'defaultCompute',
        scope: 'field',
        fieldId: 'f_defaulted',
        overrideFieldId: 'f_amount',
        evaluateOn: 'client',
        expr: 'f_cap',
      });
    }
    document.rules.push(
      checkRule({
        suggests: [
          alternative('msg.alt_cap', [{ kind: 'value', ref: { fieldId: target }, value: '1' }]),
        ],
      }),
    );
    const diagnostic = refusal(document);
    expect(diagnostic.code).toBe('DUPLICATE_WRITER');
    expect(diagnostic.path).toBe(`$.rules[${String(index)}].suggests[0].operations[0].ref.fieldId`);
    expect(diagnostic.detail).toContain(`rule \`${ruleId}\` produces`);
    expect(diagnostic.detail).toContain(kind);
    expect(diagnostic.detail).toContain('name a field the record supplies');
  });

  it('refuses a target that is a captured signature', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_cap', [
              { kind: 'value', ref: { fieldId: 'f_sig' }, value: 'f_sig' },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('SCHEMA_INVALID');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].ref.fieldId');
    expect(diagnostic.detail).toContain('`signature_ref`');
    expect(diagnostic.detail).toContain('captured');
    expect(diagnostic.detail).toContain('name a field the record supplies');
  });

  it('admits a value write that states a valid natural key', () => {
    const schema = compiled(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_cap', [
              { kind: 'value', ref: { fieldId: 'f_code', rowKey: 'A1' }, value: '"A2"' },
            ]),
          ],
        }),
      ),
    );

    // Identity is preserved by a non-empty replacement value. Null, removal and invalid literal
    // values are the refused operations pinned below, not every write to the key.
    expect(operationAt(ruleOf(schema, 'r_check'), 0, 0)).toMatchObject({
      kind: 'value',
      ref: { fieldId: 'f_code', rowKey: 'A1' },
      value: { kind: 'literal', value: 'A2' },
    });
  });

  it.each([
    [
      'a null write',
      { kind: 'null', ref: { fieldId: 'f_code', rowKey: 'A1' } },
      '$.rules[1].suggests[0].operations[0].ref.fieldId',
    ],
    [
      'a removal',
      { kind: 'remove', ref: { fieldId: 'f_code', rowKey: 'A1' } },
      '$.rules[1].suggests[0].operations[0].ref.fieldId',
    ],
    [
      'an empty key value',
      { kind: 'value', ref: { fieldId: 'f_code', rowKey: 'A1' }, value: '""' },
      '$.rules[1].suggests[0].operations[0].value',
    ],
    [
      'an append with a null key',
      { kind: 'append', fieldId: 'f_lines', row: { f_code: 'null' } },
      '$.rules[1].suggests[0].operations[0].row.f_code',
    ],
    [
      'an append with an empty key',
      { kind: 'append', fieldId: 'f_lines', row: { f_code: '""' } },
      '$.rules[1].suggests[0].operations[0].row.f_code',
    ],
  ])('refuses %s that destroys natural row identity', (_label, operation, path) => {
    const diagnostic = refusal(
      documentOf(checkRule({ suggests: [alternative('msg.alt_cap', [operation])] })),
    );
    expect(diagnostic.code).toBe('INVALID_ROW_KEY');
    expect(diagnostic.path).toBe(path);
    expect(diagnostic.detail).toContain('natural key');
  });

  it.each([
    ['null', { kind: 'null', ref: { fieldId: 'f_choices', rowKey: 'LOW' } }],
    [
      'an empty string',
      {
        kind: 'value',
        ref: { fieldId: 'f_choices', rowKey: 'LOW' },
        value: '""',
      },
    ],
  ])('refuses %s as the value that identifies a row', (_label, operation) => {
    const diagnostic = refusal(
      documentOf(checkRule({ suggests: [alternative('msg.alt_cap', [operation])] })),
    );
    expect(diagnostic.code).toBe('INVALID_ROW_KEY');
    expect(diagnostic.detail).toContain('value-identified row');
  });

  it('refuses a scalar write where the outer row holds a scalar array', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_cap', [
              {
                kind: 'value',
                ref: { fieldId: 'f_group_scores', rowKey: 'g1' },
                value: '1',
              },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('TYPE_MISMATCH');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].value');
    expect(diagnostic.expected).toBe('array');
    expect(diagnostic.detail).toContain('produces integer');
  });

  it('refuses two appends that state the same literal natural key', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_append', [
              { kind: 'append', fieldId: 'f_lines', row: { f_code: '"A1"', f_qty: '1' } },
              { kind: 'append', fieldId: 'f_lines', row: { f_code: '"A1"', f_qty: '2' } },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('DUPLICATE_WRITER');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[1].row.f_code');
    expect(diagnostic.detail).toContain('operation 1');
    expect(diagnostic.detail).toContain('operation 2');
    expect(diagnostic.detail).toContain('names row `string "A1"` of field `f_lines`');
  });

  it('folds a constant natural-key expression before comparing two appends', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_append', [
              { kind: 'append', fieldId: 'f_ranks', row: { f_rank: '1 + 6', f_score: '1' } },
              { kind: 'append', fieldId: 'f_ranks', row: { f_rank: '7', f_score: '2' } },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('DUPLICATE_WRITER');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[1].row.f_rank');
    expect(diagnostic.detail).toContain('names row `number 7` of field `f_ranks`');
    expect(diagnostic.detail).toContain('state each binding once');
  });

  it.each([
    [
      'an append followed by a removal',
      [
        { kind: 'append', fieldId: 'f_lines', row: { f_code: '"A1"', f_qty: '1' } },
        { kind: 'removeRow', fieldId: 'f_lines', rowKey: 'A1' },
      ],
      '$.rules[1].suggests[0].operations[1].rowKey',
    ],
    [
      'a removal followed by an append',
      [
        { kind: 'removeRow', fieldId: 'f_lines', rowKey: 'A1' },
        { kind: 'append', fieldId: 'f_lines', row: { f_code: '"A1"', f_qty: '1' } },
      ],
      '$.rules[1].suggests[0].operations[1].row.f_code',
    ],
  ])('refuses %s without misstating either operation', (_label, operations, path) => {
    const diagnostic = refusal(
      documentOf(checkRule({ suggests: [alternative('msg.alt_append', operations)] })),
    );
    expect(diagnostic.code).toBe('DUPLICATE_WRITER');
    expect(diagnostic.path).toBe(path);
    expect(diagnostic.detail).toContain('names row `string "A1"` of field `f_lines`');
    expect(diagnostic.detail).toContain('operation 1');
    expect(diagnostic.detail).toContain('operation 2');
    expect(diagnostic.detail).toContain('state each binding once');
  });

  it('refuses an `append` whose row template omits the declared natural key', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_append', [
              { kind: 'append', fieldId: 'f_lines', row: { f_qty: '1' } },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('INVALID_ROW_KEY');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].row');
    expect(diagnostic.detail).toContain('omits its declared natural key `f_code`');
    expect(diagnostic.detail).toContain('state `"f_code": <expression>` in `row`');
  });

  it('reports a refused natural-key expression once, not as a missing key', () => {
    const diagnostics = diagnosticsOf(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_append', [
              { kind: 'append', fieldId: 'f_lines', row: { f_code: 'f_ghost', f_qty: '1' } },
            ]),
          ],
        }),
      ),
    );
    // The template states the key, so the one defect is the expression that does not resolve; a
    // second refusal for a missing key would send the author looking for a member they wrote.
    expect(diagnostics.map((entry) => entry.code)).toEqual(['UNKNOWN_IDENTIFIER']);
    expect(diagnostics[0]?.path).toBe('$.rules[1].suggests[0].operations[0].row.f_code');
  });

  it('refuses an `append` row member the array does not carry', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_append', [
              { kind: 'append', fieldId: 'f_lines', row: { f_code: '"NEW"', f_qtyy: '1' } },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('UNKNOWN_IDENTIFIER');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].row.f_qtyy');
    expect(diagnostic.detail).toContain('which the row does not carry');
    expect(diagnostic.suggestions).toContain('f_qty');
  });

  it('refuses an `append` row member of the wrong type', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_append', [
              { kind: 'append', fieldId: 'f_lines', row: { f_code: '"NEW"', f_qty: 'f_note' } },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('TYPE_MISMATCH');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].row.f_qty');
    expect(diagnostic.expected).toBe('integer');
    expect(diagnostic.detail).toContain('produces string');
  });

  it('refuses an `append` on a field that holds no rows', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_append', [
              { kind: 'append', fieldId: 'f_note', row: { f_code: '"NEW"' } },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('INVALID_RULE_SCOPE');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].fieldId');
    expect(diagnostic.detail).toContain('rows are held by an `array`');
  });

  it('refuses `remove` on a scalar array element in favour of `removeRow`', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          ruleId: 'r_score',
          scope: 'item',
          fieldId: 'f_scores',
          expr: '$it > 0',
          messageKey: 'msg.row',
          suggests: [
            alternative('msg.alt_remove', [
              { kind: 'remove', ref: { fieldId: 'f_scores', rowKey: 'current' } },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('INVALID_RULE_SCOPE');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].ref.fieldId');
    expect(diagnostic.detail).toContain('must be stated as `removeRow`');
  });

  it('refuses `remove` on a value-identified element in favour of `removeRow`', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_remove', [
              { kind: 'remove', ref: { fieldId: 'f_choices', rowKey: 'LOW' } },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('INVALID_RULE_SCOPE');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].ref.fieldId');
    expect(diagnostic.detail).toContain('must be stated as `removeRow`');
  });

  it('refuses a literal row key on a binding of an array whose keys the session assigns', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_cap', [
              { kind: 'value', ref: { fieldId: 'f_entry_qty', rowKey: 'e_1' }, value: '1' },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('INVALID_ROW_KEY');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].ref.rowKey');
    expect(diagnostic.detail).toContain('assigns its row keys at run time');
  });

  it.each([
    [
      'a binding in a nested row',
      { kind: 'value', ref: { fieldId: 'f_mark_value', rowKey: 'm1' }, value: '1' },
      '$.rules[1].suggests[0].operations[0].ref.fieldId',
      '`f_marks`',
    ],
    [
      'an `append` to a nested array',
      { kind: 'append', fieldId: 'f_marks', row: { f_mark_code: '"m1"', f_mark_value: '1' } },
      '$.rules[1].suggests[0].operations[0].fieldId',
      'inside a row of array `f_groups`',
    ],
  ])('refuses %s, which v1 cannot address', (_label, operation, path, detail) => {
    const diagnostic = refusal(
      documentOf(checkRule({ suggests: [alternative('msg.alt_cap', [operation])] })),
    );
    expect(diagnostic.code).toBe('INVALID_RULE_SCOPE');
    expect(diagnostic.path).toBe(path);
    expect(diagnostic.detail).toContain('v1 addresses no row of a nested array');
    expect(diagnostic.detail).toContain(detail);
  });

  it.each([
    [
      'a row member write',
      { kind: 'value', ref: { fieldId: 'f_generated_qty', rowKey: 'g1' }, value: '1' },
      '$.rules[2].suggests[0].operations[0].ref.fieldId',
    ],
    [
      'an append',
      {
        kind: 'append',
        fieldId: 'f_generated',
        row: { f_generated_code: '"g2"', f_generated_qty: '1' },
      },
      '$.rules[2].suggests[0].operations[0].fieldId',
    ],
    [
      'a row removal',
      { kind: 'removeRow', fieldId: 'f_generated', rowKey: 'g1' },
      '$.rules[2].suggests[0].operations[0].fieldId',
    ],
  ])('refuses %s into an array a compute writer owns', (_label, operation, path) => {
    const document = baseSuggestsDocument();
    document.fields.push({
      fieldId: 'f_generated',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_generated_code' },
      fields: [
        { fieldId: 'f_generated_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_generated_qty', primitive: 'integer', control: 'integer' },
      ],
    });
    document.rules.push(
      {
        ruleId: 'r_generated',
        kind: 'compute',
        scope: 'array',
        fieldId: 'f_generated',
        evaluateOn: 'client',
        expr: '[]',
      },
      checkRule({ suggests: [alternative('msg.alt_cap', [operation])] }),
    );
    const diagnostic = refusal(document);
    expect(diagnostic.code).toBe('DUPLICATE_WRITER');
    expect(diagnostic.path).toBe(path);
    expect(diagnostic.detail).toContain('rule `r_generated` produces');
  });

  it('refuses an item writer’s member the array’s other writer does not own', () => {
    // Two item-scoped writers of one array own one member each, so the check that refuses a write
    // to a computed value has to answer who owns *that* member, not who owns the first one.
    const document = baseSuggestsDocument();
    document.rules.push(
      {
        ruleId: 'r_entry_code',
        kind: 'compute',
        scope: 'item',
        fieldId: 'f_entries',
        targetFieldId: 'f_entry_code',
        evaluateOn: 'client',
        expr: 'f_note',
      },
      {
        ruleId: 'r_entry_qty',
        kind: 'compute',
        scope: 'item',
        fieldId: 'f_entries',
        targetFieldId: 'f_entry_qty',
        evaluateOn: 'client',
        expr: 'f_override',
      },
    );
    document.rules.push(
      checkRule({
        scope: 'item',
        fieldId: 'f_entries',
        expr: '$it.f_entry_qty > 0',
        messageKey: 'msg.row',
        suggests: [
          alternative('msg.alt_zero', [
            { kind: 'value', ref: { fieldId: 'f_entry_qty', rowKey: 'current' }, value: '0' },
          ]),
        ],
      }),
    );
    const diagnostic = refusal(document);
    expect(diagnostic.code).toBe('DUPLICATE_WRITER');
    expect(diagnostic.path).toBe('$.rules[3].suggests[0].operations[0].ref.fieldId');
    expect(diagnostic.detail).toContain('rule `r_entry_qty` produces');
  });

  it('refuses an `append` on an array whose rows hold one value', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_cap', [
              { kind: 'append', fieldId: 'f_scores', row: { f_score: '1' } },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('INVALID_RULE_SCOPE');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].fieldId');
    expect(diagnostic.detail).toContain('hold one value each');
  });

  it('refuses a literal `removeRow` key on an array whose keys the session assigns', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_remove', [
              { kind: 'removeRow', fieldId: 'f_entries', rowKey: 'e_1' },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('INVALID_ROW_KEY');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].rowKey');
    expect(diagnostic.detail).toContain('assigns its row keys at run time');
    expect(diagnostic.detail).toContain('remove the `current` row from an `item`-scoped owner');
  });

  it.each([
    [
      'a value',
      { kind: 'value', ref: { fieldId: 'f_qty', rowKey: 'current' }, value: '1' },
      '$.rules[1].suggests[0].operations[0].ref.rowKey',
    ],
    [
      'a removal',
      { kind: 'removeRow', fieldId: 'f_lines', rowKey: 'current' },
      '$.rules[1].suggests[0].operations[0].rowKey',
    ],
  ])('refuses `current` in a record-scope rule: %s', (_label, operation, path) => {
    const diagnostic = refusal(
      documentOf(checkRule({ suggests: [alternative('msg.alt_first', [operation])] })),
    );
    expect(diagnostic.code).toBe('INVALID_RULE_SCOPE');
    expect(diagnostic.path).toBe(path);
    expect(diagnostic.detail).toContain('`current` row');
    expect(diagnostic.detail).toContain("state the row's literal key");
    expect(diagnostic.detail).toContain('rule `r_check` addresses no row');
  });

  it('refuses `current` when it names a row of another array', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          scope: 'item',
          fieldId: 'f_lines',
          expr: '$it.f_qty > 0',
          messageKey: 'msg.row',
          suggests: [
            alternative('msg.alt_remove', [
              { kind: 'removeRow', fieldId: 'f_entries', rowKey: 'current' },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('INVALID_RULE_SCOPE');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].rowKey');
    expect(diagnostic.detail).toContain('is a row of array `f_lines`');
  });

  it('refuses a whole-array literal that states one value-identified row twice', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_cap', [
              { kind: 'value', ref: { fieldId: 'f_choices' }, value: '["LOW", "LOW"]' },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('INVALID_ROW_KEY');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].value');
    expect(diagnostic.detail).toContain('states `"LOW"` more than once');
    expect(diagnostic.detail).toContain('value-identified array holds each value at most once');
  });

  it('refuses a whole-array literal row that omits the declared natural key', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_cap', [
              {
                kind: 'value',
                ref: { fieldId: 'f_lines' },
                value: {
                  kind: 'list',
                  items: [{ kind: 'literal', domain: 'record', value: { f_qty: 1 } }],
                },
              },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('INVALID_ROW_KEY');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].value');
    expect(diagnostic.detail).toContain('omits its declared natural key `f_code`');
    expect(diagnostic.detail).toContain('`"f_code": <value>` in that row');
  });

  it.each([
    ['an empty string item', '[""]'],
    ['a null item', '[null]'],
  ])('refuses a whole-array literal whose value-identified row is %s', (_label, source) => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_cap', [
              { kind: 'value', ref: { fieldId: 'f_choices' }, value: source },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('INVALID_ROW_KEY');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].value');
    expect(diagnostic.detail).toContain('literal item that is not a row key');
    expect(diagnostic.detail).toContain('identifies each row by its own value');
    expect(diagnostic.detail).toContain('a non-empty string or a safe integer');
  });

  it.each([
    ['a null natural key', { f_code: null, f_qty: 1 }],
    ['an empty natural key', { f_code: '', f_qty: 1 }],
  ])('refuses a whole-array literal row with %s', (_label, row) => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_cap', [
              {
                kind: 'value',
                ref: { fieldId: 'f_lines' },
                value: { kind: 'list', items: [{ kind: 'literal', domain: 'record', value: row }] },
              },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('INVALID_ROW_KEY');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].value');
    expect(diagnostic.detail).toContain('natural key `f_code` is not a row key');
    expect(diagnostic.detail).toContain('state such a value in `"f_code"`');
  });

  it('refuses two whole-array literal rows that share a natural key', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_cap', [
              {
                kind: 'value',
                ref: { fieldId: 'f_lines' },
                value: {
                  kind: 'list',
                  items: [
                    { kind: 'literal', domain: 'record', value: { f_code: 'A1', f_qty: 1 } },
                    { kind: 'literal', domain: 'record', value: { f_code: 'A1', f_qty: 2 } },
                  ],
                },
              },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('INVALID_ROW_KEY');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].value');
    expect(diagnostic.detail).toContain('share the natural key `"A1"`');
    expect(diagnostic.detail).toContain('state each key once');
  });

  it('refuses a nested array literal written through its outer row that breaks row identity', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_cap', [
              {
                kind: 'value',
                ref: { fieldId: 'f_marks', rowKey: 'g1' },
                value: {
                  kind: 'list',
                  items: [{ kind: 'literal', domain: 'record', value: { f_mark_value: 1 } }],
                },
              },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('INVALID_ROW_KEY');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].value');
    expect(diagnostic.detail).toContain('omits its declared natural key `f_mark_code`');
  });

  it('refuses a number as the key of a string-keyed array', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_cap', [
              { kind: 'value', ref: { fieldId: 'f_qty', rowKey: 7 }, value: '1' },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('INVALID_ROW_KEY');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].ref.rowKey');
    expect(diagnostic.expected).toBe('string');
    expect(diagnostic.detail).toContain('row key `number 7`');
    expect(diagnostic.detail).toContain('natural key `f_code` is a `string`');
    expect(diagnostic.detail).toContain('never coerced');
  });

  it.each([
    [
      'a value write',
      { kind: 'value', ref: { fieldId: 'f_score', rowKey: 'r1' }, value: '1' },
      '$.rules[1].suggests[0].operations[0].ref.rowKey',
      'natural key `f_rank` is an `integer`',
    ],
    [
      'a row removal',
      { kind: 'removeRow', fieldId: 'f_ranks', rowKey: 'r1' },
      '$.rules[1].suggests[0].operations[0].rowKey',
      'natural key `f_rank` is an `integer`',
    ],
    [
      'an element of a value-identified array',
      { kind: 'value', ref: { fieldId: 'f_picks', rowKey: 'r1' }, value: '1' },
      '$.rules[1].suggests[0].operations[0].ref.rowKey',
      'item domain is `integer`',
    ],
  ])(
    'refuses a string as the key of an integer-keyed array: %s',
    (_label, operation, path, source) => {
      const diagnostic = refusal(
        documentOf(checkRule({ suggests: [alternative('msg.alt_cap', [operation])] })),
      );
      expect(diagnostic.code).toBe('INVALID_ROW_KEY');
      expect(diagnostic.path).toBe(path);
      expect(diagnostic.expected).toBe('integer');
      expect(diagnostic.detail).toContain('row key `string "r1"`');
      expect(diagnostic.detail).toContain(source);
    },
  );

  it('reads a decimal item domain as text keys, so a string key is accepted and a number is not', () => {
    const document = documentOf(
      checkRule({
        suggests: [
          alternative('msg.alt_cap', [
            { kind: 'value', ref: { fieldId: 'f_totals', rowKey: '1.5' }, value: '1.5' },
          ]),
        ],
      }),
    );
    expect(refOf(operationAt(ruleOf(compiled(document), 'r_check'), 0, 0))).toEqual({
      fieldId: 'f_totals',
      rowKey: '1.5',
    });

    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_cap', [
              { kind: 'value', ref: { fieldId: 'f_totals', rowKey: 7 }, value: '1.5' },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('INVALID_ROW_KEY');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].ref.rowKey');
    expect(diagnostic.expected).toBe('string');
    expect(diagnostic.detail).toContain('item domain is `decimal`');
    expect(diagnostic.detail).toContain('state the key as a non-empty string');
  });

  it('refuses a literal key on an array whose items have no scalar wire value', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_cap', [
              { kind: 'value', ref: { fieldId: 'f_prices', rowKey: 'p1' }, value: '1.00' },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('INVALID_ROW_KEY');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].ref.rowKey');
    expect(diagnostic.detail).toContain('item domain is `money`');
    expect(diagnostic.detail).toContain('no scalar value a row key can name');
    expect(diagnostic.detail).toContain('`rowKey` the session assigns');
  });

  it('refuses an `append` naming an array the document does not declare', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_append', [
              { kind: 'append', fieldId: 'f_linez', row: { f_code: '"A1"' } },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('UNKNOWN_IDENTIFIER');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].fieldId');
    expect(diagnostic.detail).toContain(
      'names array `f_linez`, which this document does not declare',
    );
    expect(diagnostic.detail).toContain('name a declared `array` field');
    expect(diagnostic.suggestions).toContain('f_lines');
  });

  it('refuses an `append` row member a computed writer owns', () => {
    const document = baseSuggestsDocument();
    document.rules.push({
      ruleId: 'r_entry_qty',
      kind: 'compute',
      scope: 'item',
      fieldId: 'f_entries',
      targetFieldId: 'f_entry_qty',
      evaluateOn: 'client',
      expr: 'f_override',
    });
    document.rules.push(
      checkRule({
        suggests: [
          alternative('msg.alt_append', [
            {
              kind: 'append',
              fieldId: 'f_entries',
              row: { f_entry_code: '"e1"', f_entry_qty: '1' },
            },
          ]),
        ],
      }),
    );
    const diagnostic = refusal(document);
    expect(diagnostic.code).toBe('DUPLICATE_WRITER');
    expect(diagnostic.path).toBe('$.rules[2].suggests[0].operations[0].row.f_entry_qty');
    expect(diagnostic.detail).toContain('rule `r_entry_qty` produces');
    expect(diagnostic.detail).toContain('leave it out of the row template');
  });

  it('refuses an `append` row member that is a captured signature', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_append', [
              {
                kind: 'append',
                fieldId: 'f_docs',
                row: { f_doc_code: '"d1"', f_doc_sig: 'f_amount' },
              },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('SCHEMA_INVALID');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].row.f_doc_sig');
    expect(diagnostic.detail).toContain('`signature_ref`');
    expect(diagnostic.detail).toContain('captured by the person who signs');
  });

  it('refuses a string written to the current element of an integer array', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          ruleId: 'r_score',
          scope: 'item',
          fieldId: 'f_scores',
          expr: '$it > 0',
          messageKey: 'msg.row',
          suggests: [
            alternative('msg.alt_zero', [
              { kind: 'value', ref: { fieldId: 'f_scores', rowKey: 'current' }, value: '"x"' },
            ]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('TYPE_MISMATCH');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].operations[0].value');
    expect(diagnostic.expected).toBe('integer');
    expect(diagnostic.detail).toContain('produces string');
    expect(diagnostic.detail).toContain('whose primitive is integer');
  });

  it.each([
    ['quantity', 'f_weights', 'quantity<kg, 2>'],
    ['duration', 'f_durations', 'duration<hours>'],
  ])(
    'describes the %s item domain rather than the array field on an element mismatch',
    (_label, fieldId, domain) => {
      const diagnostic = refusal(
        documentOf(
          checkRule({
            ruleId: 'r_item',
            scope: 'item',
            fieldId,
            expr: 'true',
            messageKey: 'msg.row',
            suggests: [
              alternative('msg.alt_zero', [
                { kind: 'value', ref: { fieldId, rowKey: 'current' }, value: '"x"' },
              ]),
            ],
          }),
        ),
      );
      expect(diagnostic.code).toBe('TYPE_MISMATCH');
      expect(diagnostic.detail).toContain(`whose domain is ${domain}`);
      // The measured declaration is the element, not the array that holds it.
      expect(diagnostic.detail).not.toContain(`on field \`${fieldId}\``);
    },
  );

  it('refuses `suggests` on an option that states no `availableWhen`', () => {
    // The closed metaschema requires `availableWhen` beside `suggests` (RULES-7.1.4), so the
    // pair is refused before any walk reads the alternatives.
    const diagnostic = refusal(
      nestedOptionDocument({
        code: 'LOW',
        labelKey: 'msg.low',
        suggests: [
          alternative('msg.alt_cap', [
            { kind: 'value', ref: { fieldId: 'f_marks', rowKey: 'current' }, value: '[]' },
          ]),
        ],
      }),
    );
    expect(diagnostic.code).toBe('SCHEMA_INVALID');
    expect(diagnostic.path).toBe('$.fields[1].fields[1].fields[1].options[0]');
    expect(diagnostic.detail).toContain('`suggests`');
    expect(diagnostic.detail).toContain('`availableWhen`');
  });

  it('refuses an option on a nested member where the nesting is, naming the repair', () => {
    // This is the refusal an author sees for an option on a nested member: the metaschema admits
    // the pair once `availableWhen` is present, and the availability walk refuses the condition
    // because v1 cannot key the answer to a nested row. The suggestion walk never runs, so
    // `resolveBinding` states no nested-`current` branch of its own.
    const diagnostic = refusal(
      nestedOptionDocument({
        code: 'LOW',
        labelKey: 'msg.low',
        availableWhen: 'true',
        suggests: [
          alternative('msg.alt_cap', [
            { kind: 'value', ref: { fieldId: 'f_marks', rowKey: 'current' }, value: '[]' },
          ]),
        ],
      }),
    );
    expect(diagnostic.code).toBe('INVALID_RULE_SCOPE');
    expect(diagnostic.path).toBe('$.fields[1].fields[1].fields[1].options[0].availableWhen');
    expect(diagnostic.detail).toContain('member of array `f_marks`');
    expect(diagnostic.detail).toContain('sits inside a row of another array');
    expect(diagnostic.detail).toContain('state the condition on a member of a top-level array');
  });

  it('refuses an alternative whose label key the catalogue does not declare', () => {
    const diagnostic = refusal(
      documentOf(
        checkRule({
          suggests: [
            alternative('msg.alt_missing', [{ kind: 'null', ref: { fieldId: 'f_note' } }]),
          ],
        }),
      ),
    );
    expect(diagnostic.code).toBe('UNRESOLVED_MESSAGE_KEY');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].labelKey');
    expect(diagnostic.detail).toContain('msg.alt_missing');
  });

  it('refuses a label whose message interpolates an argument nothing binds', () => {
    const document = documentOf(
      checkRule({
        suggests: [alternative('msg.alt_counted', [{ kind: 'null', ref: { fieldId: 'f_note' } }])],
      }),
    );
    document.messages['msg.alt_counted'] = { en: 'Switch to {plan}' };
    const diagnostic = refusal(document);
    expect(diagnostic.code).toBe('MESSAGE_BINDING');
    expect(diagnostic.path).toBe('$.rules[1].suggests[0].labelKey');
    expect(diagnostic.detail).toContain('interpolates `plan`');
  });
});
