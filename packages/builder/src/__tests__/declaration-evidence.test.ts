import { describe, expect, it } from 'vitest';
import { artifactBehaviour } from '@azx-pbc/axiom-runtime';
import { compile, verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import {
  createAuthoringStore,
  createEmptySchema,
  parseCommand,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type { AuthoringCommand, AuthoringStore } from '@azx-pbc/axiom-builder';

/**
 * Publishing a builder-authored form with evidence on its declarations.
 *
 * The store writes declarations, and each compiles to a rule with an id the author never typed.
 * These cases prove the store can close the publish gate without a suite file and without
 * addressing a rule id: the evidence sits on the declaration (through `setFieldDeclaration`), and
 * an author who does address a generated rule through `addRuleTestCase` is routed to that
 * declaration instead of being told the rule does not exist.
 */

function emptyStore(): AuthoringStore {
  return createAuthoringStore(
    createEmptySchema({ schemaId: 'declaration_evidence', defaultLocale: 'en', locales: ['en'] }),
  );
}

function dispatchOk(store: AuthoringStore, command: AuthoringCommand): void {
  const outcome = store.dispatch(command);
  if (!outcome.ok) {
    throw new Error(
      `${command.kind} was refused: ${outcome.refusal.path} ${outcome.refusal.detail}`,
    );
  }
}

function compileStore(store: AuthoringStore) {
  const compiled = compile(serializeDocument(store.getState().document));
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  return compiled;
}

/** One string field with a length bound, its sentence written, and no evidence yet. */
function boundedStore(): AuthoringStore {
  const store = emptyStore();
  dispatchOk(store, {
    kind: 'addField',
    field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'textarea' },
  });
  dispatchOk(store, {
    kind: 'setFieldDeclaration',
    fieldId: 'f_note',
    declaration: { minLength: 2, minLengthMessageKey: 'field.f_note.min_length' },
  });
  dispatchOk(store, {
    kind: 'setMessageText',
    messageKey: 'field.f_note.min_length',
    locale: 'en',
    text: 'The note is too short',
  });
  return store;
}

describe('a builder-authored declaration publishes from its own evidence', () => {
  it('reaches ready:true with no rule and no suite in the document', () => {
    const store = emptyStore();
    dispatchOk(store, {
      kind: 'addField',
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'textarea' },
    });
    dispatchOk(store, {
      kind: 'setFieldDeclaration',
      fieldId: 'f_note',
      declaration: {
        required: true,
        requiredTestCases: [
          { caseId: 'c_name_missing', values: { f_note: null }, expected: 'PASS' },
        ],
        minLength: 2,
        minLengthMessageKey: 'field.f_note.min_length',
        minLengthTestCases: [
          { caseId: 'c_short', values: { f_note: 'a' }, expected: 'FAIL' },
          { caseId: 'c_long', values: { f_note: 'ab' }, expected: 'PASS' },
        ],
      },
    });
    dispatchOk(store, {
      kind: 'setMessageText',
      messageKey: 'field.f_note.min_length',
      locale: 'en',
      text: 'The note is too short',
    });

    const document = store.getState().document;
    expect(document.rules).toBeUndefined();
    const compiled = compileStore(store);
    expect(compiled.schema.rules?.map((rule) => rule.ruleId)).toEqual([
      'r_f_note_required',
      'r_f_note_min_length',
    ]);

    const verification = verifyPublishReadiness(compiled.schema, {
      declarations: compiled.declarationOrigins,
    });
    expect(verification.ready).toBe(true);
  });
});

describe('addRuleTestCase addresses a declaration-generated rule', () => {
  it('appends the case to the declaration’s evidence member', () => {
    const store = boundedStore();
    dispatchOk(store, {
      kind: 'addRuleTestCase',
      ruleId: 'r_f_note_min_length',
      testCase: { caseId: 'c_short', values: { f_note: 'a' }, expected: 'FAIL' },
    });
    dispatchOk(store, {
      kind: 'addRuleTestCase',
      ruleId: 'r_f_note_min_length',
      testCase: { caseId: 'c_long', values: { f_note: 'ab' }, expected: 'PASS' },
    });

    const field = store.getState().document.fields[0];
    expect(field?.minLengthTestCases).toHaveLength(2);
    // The store wrote the declaration, never a rule entry the author would have had to invent.
    expect(store.getState().document.rules).toBeUndefined();

    const compiled = compileStore(store);
    expect(
      verifyPublishReadiness(compiled.schema, {
        declarations: compiled.declarationOrigins,
      }).ready,
    ).toBe(true);
  });

  it('does not change behaviorHash: evidence is about the decision, not the decision', () => {
    const store = boundedStore();
    const before = artifactBehaviour(compileStore(store).schema).behaviorHash;
    dispatchOk(store, {
      kind: 'addRuleTestCase',
      ruleId: 'r_f_note_min_length',
      testCase: { caseId: 'c_short', values: { f_note: 'a' }, expected: 'FAIL' },
    });
    expect(artifactBehaviour(compileStore(store).schema).behaviorHash).toBe(before);
  });

  it('still refuses a rule that genuinely does not exist, naming it', () => {
    const store = boundedStore();
    const before = store.getState();
    const outcome = store.dispatch({
      kind: 'addRuleTestCase',
      ruleId: 'r_absent',
      testCase: { caseId: 'c_absent', values: { f_note: 'a' }, expected: 'FAIL' },
    });
    expect(outcome).toMatchObject({
      ok: false,
      refusal: { code: 'UNKNOWN_RULE', detail: expect.stringContaining('r_absent') },
    });
    expect(store.getState()).toBe(before);
  });

  it('refuses a duplicate case id within the declaration’s evidence', () => {
    const store = boundedStore();
    dispatchOk(store, {
      kind: 'addRuleTestCase',
      ruleId: 'r_f_note_min_length',
      testCase: { caseId: 'c_short', values: { f_note: 'a' }, expected: 'FAIL' },
    });
    const outcome = store.dispatch({
      kind: 'addRuleTestCase',
      ruleId: 'r_f_note_min_length',
      testCase: { caseId: 'c_short', values: { f_note: 'b' }, expected: 'FAIL' },
    });
    expect(outcome).toMatchObject({
      ok: false,
      refusal: {
        code: 'DUPLICATE_ID',
        detail: expect.stringContaining('minLengthTestCases'),
      },
    });
  });
});

describe('the publish refusal names the declaration through the builder', () => {
  it('names the field and the member for a missing branch', () => {
    const store = boundedStore();
    dispatchOk(store, {
      kind: 'addRuleTestCase',
      ruleId: 'r_f_note_min_length',
      // Only the firing branch: a `validate` fires on FAIL, so the PASS branch is owed.
      testCase: { caseId: 'c_short', values: { f_note: 'a' }, expected: 'FAIL' },
    });
    const compiled = compileStore(store);
    const verification = verifyPublishReadiness(compiled.schema, {
      declarations: compiled.declarationOrigins,
    });

    expect(verification.ready).toBe(false);
    if (verification.ready) throw new Error('an incomplete declaration published');
    expect(verification.gaps).toHaveLength(1);
    expect(verification.gaps[0]).toMatchObject({
      kind: 'no_non_firing',
      path: '$.fields[0].minLengthTestCases',
    });
    expect(verification.gaps[0]?.detail).toContain('field `f_note`');
    expect(verification.gaps[0]?.detail).toContain('`minLength`');
  });
});

describe('the command boundary holds the evidence to a case list', () => {
  it.each([
    ['a string', 'not-a-list'],
    ['an empty list', []],
  ])('refuses %s, naming the member', (_label, value) => {
    const parsed = parseCommand({
      kind: 'setFieldDeclaration',
      fieldId: 'f_note',
      declaration: { minLengthTestCases: value },
    });
    expect(parsed).toMatchObject({
      ok: false,
      refusal: { code: 'MALFORMED_COMMAND' },
    });
    expect(parsed.ok ? undefined : parsed.refusal.path).toContain('minLengthTestCases');
  });
});
