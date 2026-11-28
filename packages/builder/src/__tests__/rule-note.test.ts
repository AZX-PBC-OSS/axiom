import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  createAuthoringStore,
  createEmptySchema,
  parseCommand,
  readDocument,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type { AuthoringStore } from '@azx-pbc/axiom-builder';

/**
 * A rule's `note` is authored data, not a comment: it round-trips through a stored draft,
 * compiles into the artifact, and is editable after the rule exists. The store refuses a blank
 * note at the member, because a blank note documents nothing.
 */

const NOTE = 'Why this rule exists: the cap is an underwriting condition, not a UI choice.';

function storeWithField(): AuthoringStore {
  const store = createAuthoringStore(
    createEmptySchema({ schemaId: 's_rule_note', defaultLocale: 'en', locales: ['en'] }),
  );
  const added = store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_amount', label: 'Amount', primitive: 'integer', control: 'integer' },
  });
  if (!added.ok) throw new Error(added.refusal.detail);
  return store;
}

function addAmountRule(store: AuthoringStore, note?: string): void {
  const outcome = store.dispatch({
    kind: 'addRule',
    rule: {
      ruleId: 'r_amount',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      message: 'The amount is too large.',
      expression: { mode: 'advanced', source: 'f_amount <= 10' },
      ...(note === undefined ? {} : { note }),
    },
  });
  if (!outcome.ok) throw new Error(outcome.refusal.detail);
}

describe('a rule note through the authoring store', () => {
  it('round-trips through serializeDocument, compiles, and lands in the artifact', () => {
    const store = storeWithField();
    addAmountRule(store, NOTE);

    expect(store.getState().document.rules?.[0]?.note).toBe(NOTE);
    const bytes = serializeDocument(store.getState().document);
    expect(bytes).toContain(NOTE);

    const read = readDocument(JSON.parse(bytes));
    expect(read.ok && read.document.rules?.[0]?.note).toBe(NOTE);
    if (!read.ok) throw new Error(read.refusal.detail);

    const compiled = compile(serializeDocument(read.document));
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    expect(compiled.schema.rules?.[0]?.note).toBe(NOTE);
  });

  it('edits the note with setRuleNote, and keeps it through a later rule edit', () => {
    const store = storeWithField();
    addAmountRule(store, NOTE);

    const renamed = 'Why this rule exists: the cap changed at the 2026 renewal.';
    const set = store.dispatch({ kind: 'setRuleNote', ruleId: 'r_amount', note: renamed });
    expect(set.ok).toBe(true);
    expect(store.getState().document.rules?.[0]?.note).toBe(renamed);

    const edited = store.dispatch({
      kind: 'editRule',
      ruleId: 'r_amount',
      rule: { severity: 'warn' },
    });
    expect(edited.ok).toBe(true);
    // Editing another member must not drop the documentation beside it.
    expect(store.getState().document.rules?.[0]?.note).toBe(renamed);
  });

  it('refuses a blank note at the member and commits nothing', () => {
    const store = storeWithField();
    addAmountRule(store, NOTE);
    const before = store.getState().document;

    const refused = store.dispatch({ kind: 'setRuleNote', ruleId: 'r_amount', note: '   ' });

    expect(refused.ok ? undefined : refused.refusal.code).toBe('MALFORMED_COMMAND');
    expect(refused.ok ? undefined : refused.refusal.path).toBe('#.note');
    expect(refused.ok ? undefined : refused.refusal.detail).toContain('1 to 500 characters');
    expect(store.getState().document).toBe(before);
  });

  it('refuses a note longer than 500 characters after trimming', () => {
    const parsed = parseCommand({
      kind: 'setRuleNote',
      ruleId: 'r_amount',
      note: `  ${'x'.repeat(501)}  `,
    });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.refusal.code).toBe('MALFORMED_COMMAND');
    expect(parsed.refusal.detail).toContain('501 characters');
  });

  it('admits a 500-character note after trimming', () => {
    const parsed = parseCommand({
      kind: 'setRuleNote',
      ruleId: 'r_amount',
      note: `  ${'x'.repeat(500)}  `,
    });
    expect(parsed.ok).toBe(true);
  });
});
