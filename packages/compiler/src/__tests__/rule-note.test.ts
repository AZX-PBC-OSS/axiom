import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { CompiledRule, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { artifactBehaviour, evaluate } from '@azx-pbc/axiom-runtime';

/**
 * `note` on a rule: author-facing documentation that travels into the artifact and stays out of
 * the behaviour identity.
 *
 * A lexical comment cannot be the channel — the printer rewrites an expression from the AST, so
 * a comment inside one disappears on the first structural edit — so the reason a rule exists is
 * data on the declaration. The load-bearing case is the pair of documents that differ only in
 * `note`: they must share one `behaviorHash` and one `reportHash`, otherwise annotating a rule
 * would move a decision or a seal.
 */

type Json = Record<string, unknown>;

const NOTE = 'Why this rule exists: the matching cap was agreed with the underwriter.';

const COMMON_FIELDS: readonly Json[] = [
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_override', primitive: 'integer', control: 'integer' },
];

const MESSAGES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'validate.amount': { en: 'The amount is too large.' },
  'gate.closeout': { en: 'The record is not ready.' },
  'gate.item.amount': { en: 'The amount needs a check.' },
  'screen.review': { en: 'The record needs review.' },
};

/** One minimal document whose single rule is `kind`, with the members that kind requires. */
function documentOf(kind: string, note: string = NOTE): Json {
  const rule: Json = {
    ruleId: 'r_note',
    kind,
    scope: kind === 'gate' || kind === 'screen' ? 'record' : 'field',
    evaluateOn: 'client',
    note,
    expr: 'true',
  };
  if (kind !== 'gate' && kind !== 'screen') rule['fieldId'] = 'f_total';
  if (kind === 'validate') {
    rule['severity'] = 'block';
    rule['messageKey'] = 'validate.amount';
    rule['expr'] = 'f_amount <= 10';
    rule['fieldId'] = 'f_amount';
  }
  if (kind === 'visible' || kind === 'required' || kind === 'enabled') rule['expr'] = 'f_flag';
  if (kind === 'compute' || kind === 'defaultCompute') {
    rule['expr'] = 'f_amount + 1';
    if (kind === 'defaultCompute') rule['overrideFieldId'] = 'f_override';
  }
  if (kind === 'gate') {
    rule['messageKey'] = 'gate.closeout';
    rule['gate'] = {
      hard: true,
      items: [{ itemId: 'g_amount', expr: 'f_amount <= 10', messageKey: 'gate.item.amount' }],
    };
  }
  if (kind === 'screen') rule['messageKey'] = 'screen.review';
  return {
    schemaId: 's_rule_note',
    schemaVersion: 1,
    exprVersion: 1,
    fields: COMMON_FIELDS,
    messages: MESSAGES,
    rules: [rule],
    ...(kind === 'gate' ? { primaryGateId: 'r_note' } : {}),
    ...(kind === 'screen' ? { primaryScreenId: 'r_note' } : {}),
    layout: [{ kind: 'field', fieldId: 'f_flag' }],
  };
}

function compiledOf(document: Json): CompiledSchema {
  const result = compile(JSON.stringify(document));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.schema;
}

/** One document whose validate rule carries a note, for the identity and report cases. */
function validatingDocument(note: string): Json {
  return {
    schemaId: 's_rule_note_identity',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
    ],
    messages: MESSAGES,
    rules: [
      {
        ruleId: 'r_amount',
        kind: 'validate',
        scope: 'field',
        evaluateOn: 'client',
        severity: 'block',
        fieldId: 'f_amount',
        messageKey: 'validate.amount',
        expr: 'f_amount <= 10',
        note,
      },
    ],
    layout: [{ kind: 'field', fieldId: 'f_amount' }],
  };
}

const KINDS = [
  'validate',
  'visible',
  'required',
  'enabled',
  'compute',
  'defaultCompute',
  'gate',
  'screen',
] as const;

describe('a rule note is author-facing data', () => {
  it.each(KINDS)('travels into the compiled artifact on a `%s` rule', (kind) => {
    const compiled = compiledOf(documentOf(kind));
    const rule: CompiledRule | undefined = (compiled.rules ?? []).find(
      (candidate) => candidate.ruleId === 'r_note',
    );
    expect(rule?.note).toBe(NOTE);
  });

  it('is absent when the rule states none', () => {
    const document = documentOf('validate');
    const rules = document['rules'] as Json[];
    delete rules[0]?.['note'];
    const compiled = compiledOf(document);
    expect((compiled.rules ?? [])[0]).not.toHaveProperty('note');
  });

  it('keeps the note on a client stub of a server rule', () => {
    const document = validatingDocument(NOTE);
    const rules = document['rules'] as Json[];
    const rule = rules[0];
    if (rule === undefined) throw new Error('the fixture states no rule');
    rule['evaluateOn'] = 'server';
    const compiled = compile(JSON.stringify(document), { target: 'client' });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics, null, 2));
    expect((compiled.schema.rules ?? [])[0]?.note).toBe(NOTE);
  });
});

describe('a note is outside the behaviour identity', () => {
  it('gives two documents differing only in note one behaviorHash and one reportHash', () => {
    const first = compiledOf(validatingDocument('Why the cap exists.'));
    const second = compiledOf(validatingDocument('A different explanation of the same cap.'));

    expect(artifactBehaviour(second).behaviorHash).toBe(artifactBehaviour(first).behaviorHash);

    const input = { values: { f_amount: 4 } };
    const firstReport = evaluate(first, input, {});
    const secondReport = evaluate(second, input, {});
    expect(secondReport.reportHash).toBe(firstReport.reportHash);
    expect(secondReport.status).toBe(firstReport.status);
  });

  it('keeps the note out of the report, the presentation and the messages', () => {
    const compiled = compiledOf(validatingDocument(NOTE));
    const report = evaluate(compiled, { values: { f_amount: 4 } }, {});
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain(NOTE);
    // The artifact states the note once, on the rule; no presentation or message channel copies it.
    expect(JSON.stringify(compiled.messages)).not.toContain(NOTE);
    expect(JSON.stringify(compiled.layout)).not.toContain(NOTE);
    expect(JSON.stringify(compiled.fields)).not.toContain(NOTE);
  });
});

describe('a note outside its bound is refused with the repair', () => {
  it('refuses a whitespace-only note at the member', () => {
    const result = compile(JSON.stringify(validatingDocument('   \n  ')));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const diagnostic = result.diagnostics.find(
      (entry) => entry.code === 'SCHEMA_INVALID' && entry.path === '$.rules[0].note',
    );
    expect(diagnostic?.detail).toContain('1 to 500 characters');
    expect(diagnostic?.detail).toContain('remove `note`');
    // The curated sentence already states the action, so a renderer adds no generic repair.
    expect(diagnostic?.repairStated).toBe(true);
  });

  it('refuses a note longer than 500 characters after trimming', () => {
    const result = compile(JSON.stringify(validatingDocument(`  ${'x'.repeat(501)}  `)));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const diagnostic = result.diagnostics.find(
      (entry) => entry.code === 'SCHEMA_INVALID' && entry.path === '$.rules[0].note',
    );
    expect(diagnostic?.detail).toContain('this one is 501');
    expect(diagnostic?.detail).toContain('shorten it');
  });

  it('admits 500 characters after trimming, whatever surrounds them', () => {
    const compiled = compiledOf(validatingDocument(`  ${'x'.repeat(500)}  `));
    expect((compiled.rules ?? [])[0]?.note?.trim()).toHaveLength(500);
  });
});
