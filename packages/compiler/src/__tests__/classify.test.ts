import { describe, expect, it } from 'vitest';
import { classifyArtifactDiff, compile } from '@azx-pbc/axiom-compiler';
import type { ArtifactDiff } from '@azx-pbc/axiom-compiler';
import { AxiomError, artifactBehaviour, isRecord } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The artifact classifier both `axiom-cli diff` and the authoring host read.
 *
 * It states what moved between two revisions of one artifact by identity — a rule id, a field id
 * — and derives the behaviour answer from `artifactBehaviour`, so a presentation member (layout,
 * copy, a rule's vectors) never reads as a behaviour change.
 */

/** A published form: two fields, one validated measure. */
function formDocument(): Record<string, unknown> {
  return {
    schemaId: 'classify_form',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal', labelKey: 'field.amount' },
      { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.note' },
    ],
    layout: [],
    messages: {
      'field.amount': { en: 'Amount' },
      'field.note': { en: 'Note' },
      'validate.amount': { en: 'Amount must be at least zero.' },
    },
    rules: [
      {
        ruleId: 'r_amount',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_amount',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.amount',
        expr: 'f_amount >= 0',
        testCases: [
          { caseId: 'c_negative', values: { f_amount: '-1' }, expected: 'FAIL' },
          { caseId: 'c_positive', values: { f_amount: '1' }, expected: 'PASS' },
        ],
      },
    ],
  };
}

/** A form whose one record container holds two members. */
function nestedDocument(): Record<string, unknown> {
  return {
    schemaId: 'classify_nested',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_party',
        primitive: 'record',
        labelKey: 'field.party',
        fields: [
          { fieldId: 'f_name', primitive: 'string', control: 'text', labelKey: 'field.name' },
          { fieldId: 'f_code', primitive: 'string', control: 'text', labelKey: 'field.code' },
        ],
      },
    ],
    layout: [],
    messages: {
      'field.party': { en: 'Party' },
      'field.name': { en: 'Name' },
      'field.code': { en: 'Code' },
    },
  };
}

function schemaOf(document: Record<string, unknown>): CompiledSchema {
  const compiled = compile(JSON.stringify(document));
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  return compiled.schema;
}

/** A copy of the document with one member replaced, so a case states only its own edit. */
function edited(
  document: Record<string, unknown>,
  edit: (copy: Record<string, unknown>) => void,
): Record<string, unknown> {
  const copy = structuredClone(document);
  edit(copy);
  return copy;
}

/** One member a case reaches for, refusing loudly when the fixture lost it. */
function memberOf(value: unknown, what: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`the fixture lost its ${what}`);
  return value;
}

/** One member list a case edits, refusing loudly when the fixture lost it. */
function listOf(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`the fixture lost its ${what}`);
  return value;
}

/** The one record container the nested fixture declares. */
function partyOf(document: Record<string, unknown>): Record<string, unknown> {
  return memberOf(listOf(document['fields'], 'fields')[0], 'field');
}

/** The one rule the form fixture declares. */
function ruleOf(document: Record<string, unknown>): Record<string, unknown> {
  return memberOf(listOf(document['rules'], 'rules')[0], 'rule');
}

describe('two revisions of one artifact', () => {
  it('reports nothing for the same revision', () => {
    const change: ArtifactDiff = classifyArtifactDiff(
      schemaOf(formDocument()),
      schemaOf(formDocument()),
    );
    expect(change).toEqual({
      behaviorChanged: false,
      ruleChanged: false,
      addedRules: [],
      removedRules: [],
      changedRules: [],
      addedFields: [],
      removedFields: [],
      changedFields: [],
    });
  });

  it('refuses identities paired with the opposite artifacts', () => {
    const before = schemaOf(formDocument());
    const after = schemaOf(
      edited(formDocument(), (copy) => {
        copy['schemaVersion'] = 2;
      }),
    );

    // Swapping the two identities would reverse the rule comparison and state a behaviour answer
    // derived from artifacts other than the ones whose fields are being classified.
    expect(() =>
      classifyArtifactDiff(before, after, {
        published: artifactBehaviour(after),
        draft: artifactBehaviour(before),
      }),
    ).toThrow(AxiomError);
  });

  it('separates an edition bump from a rule that moved', () => {
    // The edition is part of the behaviour identity, so both revisions move it; only the second
    // has a rule behind the move.
    const before = schemaOf(formDocument());
    const bumped = schemaOf(
      edited(formDocument(), (copy) => {
        copy['schemaVersion'] = 2;
      }),
    );
    const retargeted = schemaOf(
      edited(formDocument(), (copy) => {
        copy['schemaVersion'] = 2;
        ruleOf(copy)['expr'] = 'f_amount > 0';
      }),
    );
    const versionOnly = classifyArtifactDiff(before, bumped);
    expect(versionOnly.behaviorChanged).toBe(true);
    expect(versionOnly.ruleChanged).toBe(false);
    expect(versionOnly.changedRules).toEqual([]);

    const ruleChange = classifyArtifactDiff(before, retargeted);
    expect(ruleChange.behaviorChanged).toBe(true);
    expect(ruleChange.ruleChanged).toBe(true);
    expect(ruleChange.changedRules).toEqual(['r_amount']);
  });

  it('names an added and a removed rule by id', () => {
    const before = schemaOf(formDocument());
    const withoutRule = schemaOf(
      edited(formDocument(), (copy) => {
        copy['rules'] = [];
      }),
    );
    const withRule = schemaOf(
      edited(formDocument(), (copy) => {
        copy['schemaVersion'] = 2;
        const rules = listOf(copy['rules'], 'rules');
        rules.push({ ...ruleOf(formDocument()), ruleId: 'r_amount_strict', expr: 'f_amount > 0' });
      }),
    );
    expect(classifyArtifactDiff(before, withoutRule).removedRules).toEqual(['r_amount']);
    expect(classifyArtifactDiff(before, withRule).addedRules).toEqual(['r_amount_strict']);
  });

  it('does not read presentation as behaviour', () => {
    const before = schemaOf(formDocument());
    const copyChanged = schemaOf(
      edited(formDocument(), (copy) => {
        memberOf(copy['messages'], 'catalogue')['field.amount'] = { en: 'Enter an amount' };
      }),
    );
    const vectorsChanged = schemaOf(
      edited(formDocument(), (copy) => {
        delete ruleOf(copy)['testCases'];
      }),
    );
    for (const after of [copyChanged, vectorsChanged]) {
      const change = classifyArtifactDiff(before, after);
      expect(change.behaviorChanged).toBe(false);
      expect(change.ruleChanged).toBe(false);
    }
  });

  it('reports a changed field declaration without reading its label as behaviour', () => {
    const before = schemaOf(formDocument());
    const after = schemaOf(
      edited(formDocument(), (copy) => {
        memberOf(listOf(copy['fields'], 'fields')[0], 'field')['labelKey'] = 'field.note';
      }),
    );
    const change = classifyArtifactDiff(before, after);
    expect(change.changedFields).toEqual(['f_amount']);
    expect(change.behaviorChanged).toBe(false);
  });

  it('names a nested member by its fieldId, not by its path', () => {
    const before = schemaOf(nestedDocument());
    const after = schemaOf(
      edited(nestedDocument(), (copy) => {
        const party = partyOf(copy);
        party['fields'] = listOf(party['fields'], 'members').filter(
          (member) => memberOf(member, 'member')['fieldId'] !== 'f_code',
        );
      }),
    );
    const change = classifyArtifactDiff(before, after);
    expect(change.removedFields).toEqual(['f_code']);
    // The container's own declaration is untouched, so it is not also reported as changed.
    expect(change.changedFields).toEqual([]);
    expect(change.behaviorChanged).toBe(true);
  });

  it('names a nested member added to a record container', () => {
    const before = schemaOf(nestedDocument());
    const after = schemaOf(
      edited(nestedDocument(), (copy) => {
        const members = listOf(partyOf(copy)['fields'], 'members');
        members.push({ fieldId: 'f_role', primitive: 'string', control: 'text' });
      }),
    );
    expect(classifyArtifactDiff(before, after).addedFields).toEqual(['f_role']);
  });
});
