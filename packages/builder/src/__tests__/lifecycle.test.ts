import { describe, expect, it } from 'vitest';
import { compile, parseScenarioSuite, verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import type { ScenarioSuiteDocument } from '@azx-pbc/axiom-compiler';
import { describeFormState } from '@azx-pbc/axiom-runtime';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import {
  buildDocument,
  compilePreview,
  createAuthoringStore,
  createDatasetStore,
  createEmptySchema,
  createDatasetTable,
  diffAgainstPublished,
  duplicateDocument,
  layoutIndex,
  reviewDocument,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type { AuthoringStore } from '@azx-pbc/axiom-builder';
import { commitTranslations } from './fixtures.js';

/**
 * The authoring lifecycle: edit and remove a rule, retire or remove a field, retype one, advance
 * the edition, build against a dataset, and record who changed what.
 *
 * These are the operations an administrator needs after the first `addRule` and before a publish.
 * Every case reads the store's answer through a compile or an evaluation, because a document that
 * merely remembers an edit is not the same as a form that behaves as the edit says.
 */

function store(): AuthoringStore {
  return createAuthoringStore(
    createEmptySchema({ schemaId: 'lifecycle', defaultLocale: 'en', locales: ['en'] }),
  );
}

function ok(storeIn: AuthoringStore, command: Parameters<AuthoringStore['dispatch']>[0]): void {
  const outcome = storeIn.dispatch(command);
  if (!outcome.ok) {
    throw new Error(`${command.kind} refused: ${outcome.refusal.code} ${outcome.refusal.detail}`);
  }
}

/** A draft with a note, a signature over it, and a blocking gate with one item. */
function gateStore(): AuthoringStore {
  const storeIn = store();
  ok(storeIn, {
    kind: 'addField',
    field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
  });
  ok(storeIn, {
    kind: 'addField',
    field: {
      fieldId: 'f_sign',
      label: 'Signature',
      primitive: 'signature_ref',
      control: 'signature_capture',
      covers: ['f_note'],
    },
  });
  ok(storeIn, {
    kind: 'addRule',
    rule: {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      message: 'The intake requirements are not met',
      expression: { mode: 'advanced', source: 'true' },
      gate: {
        hard: true,
        items: [
          {
            itemId: 'i_note',
            message: 'A note is required',
            expression: { mode: 'advanced', source: 'present(f_note)' },
          },
        ],
      },
    },
  });
  commitTranslations(storeIn);
  return storeIn;
}

function compiled(document: AuthoringDocument): ReturnType<typeof compile> {
  return compile(serializeDocument(document));
}

function schemaOf(document: AuthoringDocument) {
  const built = compiled(document);
  if (!built.ok) throw new Error(JSON.stringify(built.diagnostics));
  return built.schema;
}

function gateItemStatus(document: AuthoringDocument, note: string): string | undefined {
  return describeFormState(schemaOf(document), { values: { f_note: note } }).gates[0]?.items[0]
    ?.status;
}

describe('editing a rule', () => {
  it('changes a gate item’s expression, and only the new one evaluates', () => {
    const storeIn = gateStore();
    // `present(f_note)` holds for any note, so the gate item passes before the edit.
    expect(gateItemStatus(storeIn.getState().document, 'short')).toBe('PASS');

    ok(storeIn, {
      kind: 'editRule',
      ruleId: 'r_gate',
      rule: {
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_note',
              message: 'A note of more than five characters is required',
              expression: { mode: 'advanced', source: 'len(f_note) > 5' },
            },
          ],
        },
      },
    });

    // The edited expression is the one the compiled gate carries; the old condition is gone.
    expect(gateItemStatus(storeIn.getState().document, 'short')).toBe('FAIL');
    expect(gateItemStatus(storeIn.getState().document, 'long enough')).toBe('PASS');
    const rule = storeIn.getState().document.rules?.[0];
    expect(rule?.ruleId).toBe('r_gate');
    expect(rule?.gate?.items[0]?.expr).toBe('len(f_note) > 5');
    expect(rule?.gate?.items[0]?.messageKey).toBe('gate.r_gate.i_note');
    expect(storeIn.getState().document.messages['gate.r_gate.i_note']).toEqual({
      en: 'A note of more than five characters is required',
    });
  });

  it('changes severity, hardness and a screen’s reasons without changing the rule id', () => {
    const storeIn = gateStore();
    ok(storeIn, {
      kind: 'addRule',
      rule: {
        ruleId: 'r_screen',
        kind: 'screen',
        scope: 'record',
        message: 'Nothing to show',
        expression: { mode: 'advanced', source: 'false' },
        reasons: [
          {
            code: 'NO_NOTE',
            message: 'There is no note',
            when: { mode: 'advanced', source: 'len(f_note) == 0' },
          },
        ],
      },
    });
    commitTranslations(storeIn);

    ok(storeIn, {
      kind: 'editRule',
      ruleId: 'r_gate',
      rule: {
        severity: 'warn',
        gate: {
          hard: false,
          items: [
            {
              itemId: 'i_note',
              message: 'Note',
              expression: { mode: 'advanced', source: 'present(f_note)' },
            },
          ],
        },
      },
    });
    ok(storeIn, {
      kind: 'editRule',
      ruleId: 'r_screen',
      rule: {
        reasons: [
          {
            code: 'NO_NOTE',
            message: 'Write a note first',
            when: { mode: 'advanced', source: 'len(f_note) == 0' },
          },
          {
            code: 'TOO_LONG',
            message: 'The note is too long',
            when: { mode: 'advanced', source: 'len(f_note) > 40' },
          },
        ],
      },
    });

    const rules = storeIn.getState().document.rules ?? [];
    const gate = rules.find((rule) => rule.ruleId === 'r_gate');
    const screen = rules.find((rule) => rule.ruleId === 'r_screen');
    expect(gate?.severity).toBe('warn');
    expect(gate?.gate?.hard).toBe(false);
    expect(screen?.reasons?.map((reason) => reason.code)).toEqual(['NO_NOTE', 'TOO_LONG']);
    // A reason whose code the rule already stated keeps its key, so its translations survive.
    expect(screen?.reasons?.[0]?.messageKey).toBe('screen.r_screen.no_note');
    expect(storeIn.getState().document.messages['screen.r_screen.no_note']).toEqual({
      en: 'Write a note first',
    });
    expect(compiled(storeIn.getState().document).ok).toBe(true);
  });

  it('refuses a validate rule that would lose its severity', () => {
    const storeIn = store();
    ok(storeIn, {
      kind: 'addField',
      field: { fieldId: 'f_n', label: 'N', primitive: 'integer', control: 'integer' },
    });
    ok(storeIn, {
      kind: 'addRule',
      rule: {
        ruleId: 'r_v',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_n',
        message: 'Must be positive',
        expression: { mode: 'advanced', source: 'f_n > 0' },
      },
    });
    const before = storeIn.getState();
    expect(
      storeIn.dispatch({ kind: 'editRule', ruleId: 'r_v', rule: { severity: null } }),
    ).toMatchObject({
      ok: false,
      refusal: { code: 'INVALID_STRUCTURE' },
    });
    expect(storeIn.getState()).toBe(before);
  });

  it('refuses to change identity, and an edit cannot make two rules share an id', () => {
    const storeIn = gateStore();
    const before = storeIn.getState();
    const identity = storeIn.dispatch({
      kind: 'editRule',
      ruleId: 'r_gate',
      rule: { expression: { mode: 'advanced', source: 'true' } },
    });
    expect(identity.ok).toBe(true);
    // The id is untouched, so adding a second rule under it is still the duplicate refusal.
    expect(
      storeIn.dispatch({
        kind: 'addRule',
        rule: {
          ruleId: 'r_gate',
          kind: 'validate',
          scope: 'record',
          message: 'duplicate',
          expression: { mode: 'advanced', source: 'true' },
        },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'DUPLICATE_ID' } });
    expect(storeIn.getState().document.rules).toHaveLength(before.document.rules?.length ?? 0);
  });
});

describe('removing a rule', () => {
  it('removes it, its texts, and repoints the primary gate', () => {
    const storeIn = gateStore();
    ok(storeIn, {
      kind: 'addRule',
      rule: {
        ruleId: 'r_gate_two',
        kind: 'gate',
        scope: 'record',
        message: 'Second gate',
        expression: { mode: 'advanced', source: 'true' },
        gate: {
          hard: false,
          items: [
            {
              itemId: 'i_two',
              message: 'second',
              expression: { mode: 'advanced', source: 'true' },
            },
          ],
        },
      },
    });
    commitTranslations(storeIn);
    expect(storeIn.getState().document.primaryGateId).toBe('r_gate');

    ok(storeIn, { kind: 'removeRule', ruleId: 'r_gate' });
    const document = storeIn.getState().document;
    expect(document.rules?.map((rule) => rule.ruleId)).toEqual(['r_gate_two']);
    expect(document.primaryGateId).toBe('r_gate_two');
    expect(document.messages['gate.r_gate.i_note']).toBeUndefined();
    expect(compiled(document).ok).toBe(true);
  });

  it('refuses a rule the published baseline names', () => {
    const storeIn = gateStore();
    const published = createAuthoringStore(storeIn.getState().document, {
      published: { schemaVersion: 1, fields: ['f_note', 'f_sign'], rules: ['r_gate'] },
    });
    expect(published.dispatch({ kind: 'removeRule', ruleId: 'r_gate' })).toMatchObject({
      ok: false,
      refusal: { code: 'PUBLISHED_FIELD' },
    });
    // Editing it is the behaviour change a new edition carries, and is allowed.
    expect(
      published.dispatch({
        kind: 'editRule',
        ruleId: 'r_gate',
        rule: { severity: 'warn' },
      }),
    ).toMatchObject({ ok: true });
  });
});

describe('retiring and removing a field', () => {
  it('takes a retired field out of the form and keeps its declaration', () => {
    const storeIn = gateStore();
    ok(storeIn, { kind: 'deprecateField', fieldId: 'f_note' });
    const document = storeIn.getState().document;
    expect(document.fields.map((field) => field.fieldId)).toEqual(['f_note', 'f_sign']);
    expect(layoutIndex(document).placementOf('f_note')).toBeUndefined();
    expect(compiled(document).ok).toBe(true);
  });

  it('removes an unreferenced field and its layout leaf, and refuses one a rule reads', () => {
    const storeIn = gateStore();
    ok(storeIn, {
      kind: 'addField',
      field: { fieldId: 'f_keep', label: 'Keep', primitive: 'string', control: 'text' },
    });
    commitTranslations(storeIn);

    // The gate item reads `f_note`, so removal is refused before anything moves.
    const refused = storeIn.dispatch({ kind: 'removeField', fieldId: 'f_note' });
    expect(refused).toMatchObject({ ok: false, refusal: { code: 'INVALID_STRUCTURE' } });
    expect(refused.ok ? '' : refused.refusal.detail).toContain('f_note');

    ok(storeIn, { kind: 'removeRule', ruleId: 'r_gate' });
    // The signature still covers it, which is another reference the command refuses.
    expect(storeIn.dispatch({ kind: 'removeField', fieldId: 'f_note' })).toMatchObject({
      ok: false,
      refusal: { code: 'INVALID_STRUCTURE' },
    });
    ok(storeIn, { kind: 'setSignatureCovers', fieldId: 'f_sign', covers: ['f_keep'] });
    ok(storeIn, { kind: 'removeField', fieldId: 'f_note' });

    const document = storeIn.getState().document;
    expect(document.fields.map((field) => field.fieldId)).toEqual(['f_sign', 'f_keep']);
    expect(layoutIndex(document).placementOf('f_note')).toBeUndefined();
    expect(document.rules).toBeUndefined();
    expect(compiled(document).ok).toBe(true);
  });

  it('refuses a field the published baseline declares', () => {
    const storeIn = gateStore();
    const published = createAuthoringStore(storeIn.getState().document, {
      published: { schemaVersion: 1, fields: ['f_note', 'f_sign'] },
    });
    expect(published.dispatch({ kind: 'removeField', fieldId: 'f_note' })).toMatchObject({
      ok: false,
      refusal: { code: 'PUBLISHED_FIELD' },
    });
  });
});

describe('changing a field’s value domain', () => {
  it('retypes an unpublished field, keeping its id, label and placement', () => {
    const storeIn = gateStore();
    ok(storeIn, {
      kind: 'setFieldPrimitive',
      fieldId: 'f_note',
      field: { primitive: 'integer', control: 'integer' },
    });
    const field = storeIn.getState().document.fields.find((entry) => entry.fieldId === 'f_note');
    expect(field).toMatchObject({
      fieldId: 'f_note',
      primitive: 'integer',
      control: 'integer',
      labelKey: 'field.f_note',
    });
    expect(layoutIndex(storeIn.getState().document).placementOf('f_note')).toBeDefined();
    // The gate item still reads the field by id, and the compile admits the new domain.
    expect(compiled(storeIn.getState().document).ok).toBe(true);
  });

  it('refuses a signature capture that binds nothing', () => {
    const storeIn = gateStore();
    expect(
      storeIn.dispatch({
        kind: 'setFieldPrimitive',
        fieldId: 'f_note',
        field: { primitive: 'signature_ref', control: 'signature_capture' },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'MALFORMED_COMMAND' } });
  });

  it('refuses a published field and a container', () => {
    const storeIn = gateStore();
    const published = createAuthoringStore(storeIn.getState().document, {
      published: { schemaVersion: 1, fields: ['f_note', 'f_sign'] },
    });
    expect(
      published.dispatch({
        kind: 'setFieldPrimitive',
        fieldId: 'f_note',
        field: { primitive: 'integer', control: 'integer' },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'PUBLISHED_FIELD' } });

    ok(storeIn, {
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_rows',
        rowKey: { mode: 'assigned' },
        members: [
          {
            kind: 'field',
            field: { fieldId: 'f_code', label: 'Code', primitive: 'string', control: 'text' },
          },
        ],
      },
    });
    expect(
      storeIn.dispatch({
        kind: 'setFieldPrimitive',
        fieldId: 'f_rows',
        field: { primitive: 'string', control: 'text' },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'MALFORMED_COMMAND' } });
  });
});

describe('authoring a chooser', () => {
  it('adds a select with its domain in one command, and the chosen code evaluates', () => {
    const storeIn = store();
    ok(storeIn, {
      kind: 'addField',
      field: {
        fieldId: 'f_grade',
        label: 'Grade',
        primitive: 'string',
        control: 'select',
        options: [
          { code: 'a', label: 'A' },
          { code: 'b', label: 'B' },
        ],
      },
    });
    commitTranslations(storeIn);

    const document = storeIn.getState().document;
    expect(document.fields[0]?.options?.map((option) => option.code)).toEqual(['a', 'b']);
    const field = describeFormState(schemaOf(document), { values: { f_grade: 'b' } }).fields.find(
      (entry) => entry.fieldId === 'f_grade',
    );
    expect(field?.options?.map((option) => option.code)).toEqual(['a', 'b']);
    expect(field?.value).toEqual({ kind: 'value', value: 'b' });
    // `addOption` keeps working on the field that now has a domain.
    ok(storeIn, { kind: 'addOption', fieldId: 'f_grade', code: 'c', label: 'C' });
    expect(storeIn.getState().document.fields[0]?.options).toHaveLength(3);
  });

  it('refuses a chooser with no domain, naming the member, before the compiler sees it', () => {
    const storeIn = store();
    const before = storeIn.getState();
    const outcome = storeIn.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_grade', label: 'Grade', primitive: 'string', control: 'select' },
    });

    expect(outcome).toMatchObject({
      ok: false,
      refusal: { code: 'MISSING_OPTION_DOMAIN', path: '$.fields' },
    });
    if (!outcome.ok) {
      expect(outcome.refusal.detail).toContain('f_grade');
      expect(outcome.refusal.detail).toContain('`options`');
      expect(outcome.refusal.detail).toContain('`optionSource`');
    }
    expect(storeIn.getState()).toBe(before);
  });

  it('accepts an optionSource as the domain for a chooser', () => {
    const storeIn = store();
    ok(storeIn, {
      kind: 'addField',
      field: {
        fieldId: 'f_grade',
        label: 'Grade',
        primitive: 'string',
        control: 'select',
        optionSource: { kind: 'host', sourceId: 'grades' },
      },
    });
    expect(compiled(storeIn.getState().document).ok).toBe(true);
  });
});

describe('the edition and the publish gate', () => {
  /** Two suites that prove the rule fires and does not fire, as an author records them. */
  function suites(): readonly ScenarioSuiteDocument[] {
    const parsed = parseScenarioSuite(
      JSON.stringify({
        suiteVersion: 1,
        scenarios: [
          {
            scenarioId: 's_empty',
            given: { values: { f_note: '' } },
            expect: { rules: [{ ruleId: 'r_gate', outcome: 'FAIL' }] },
          },
          {
            scenarioId: 's_full',
            given: { values: { f_note: 'a note' } },
            expect: { rules: [{ ruleId: 'r_gate', outcome: 'PASS' }] },
          },
        ],
      }),
    );
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
    return [parsed.suite];
  }

  it('refuses a behaviour change at the published edition, then publishes once the edition moves', () => {
    const storeIn = gateStore();
    const published = schemaOf(storeIn.getState().document);

    ok(storeIn, {
      kind: 'editRule',
      ruleId: 'r_gate',
      rule: {
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_note',
              message: 'A longer note is required',
              expression: { mode: 'advanced', source: 'len(f_note) > 5' },
            },
          ],
        },
      },
    });

    const refused = diffAgainstPublished(published, storeIn.getState().document);
    expect(refused).toEqual({
      kind: 'refused',
      refusal: { kind: 'version_not_advanced', publishedVersion: 1, draftVersion: 1 },
    });

    ok(storeIn, { kind: 'setSchemaVersion', schemaVersion: 2 });
    const revision = diffAgainstPublished(published, storeIn.getState().document);
    expect(revision.kind === 'diff' ? revision.diff.verdict : revision.refusal.kind).toBe(
      'additive',
    );

    const review = reviewDocument(storeIn.getState().document, {
      published,
      suites: suites(),
      verify: true,
    });
    expect(review.build.ok).toBe(true);
    expect(review.diff?.kind === 'diff' ? review.diff.diff.verdict : undefined).toBe('additive');
    expect(review.readiness?.ready).toBe(true);
    // The same artifact serves both; the diff is not a second compile of a document that moved.
    expect(
      verifyPublishReadiness(schemaOf(storeIn.getState().document), { suites: suites() }).ready,
    ).toBe(true);
  });

  it('refuses a version that does not move forward', () => {
    const storeIn = gateStore();
    expect(storeIn.dispatch({ kind: 'setSchemaVersion', schemaVersion: 1 })).toMatchObject({
      ok: false,
      refusal: { code: 'MALFORMED_COMMAND' },
    });
    ok(storeIn, { kind: 'setSchemaVersion', schemaVersion: 2 });
    expect(storeIn.getState().document.schemaVersion).toBe(2);
  });
});

describe('building against a pinned dataset', () => {
  /** A draft whose one rule reads the table it pins. */
  function datasetDraft(): AuthoringDocument {
    return {
      schemaId: 'dataset_build',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text', labelKey: 'field.f_code' },
      ],
      layout: [{ kind: 'field', fieldId: 'f_code' }],
      datasets: [{ tableId: 't_codes', tableVersion: 1 }],
      rules: [
        {
          ruleId: 'r_code',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_code',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'rule.r_code',
          expr: 'in_set(t_codes, f_code)',
        },
      ],
      messages: {
        'field.f_code': { en: 'Code' },
        'rule.r_code': { en: 'Pick a published code.' },
      },
      locales: ['en'],
      defaultLocale: 'en',
    };
  }

  const table = {
    tableId: 't_codes',
    tableVersion: 1,
    binding: 'behavior' as const,
    kind: 'set' as const,
    values: ['A', 'B'],
  };

  it('refuses a build that needs a table it was not given, naming the table', () => {
    const built = buildDocument(datasetDraft());
    expect(built.ok).toBe(false);
    expect(built.ok ? [] : built.diagnostics).toEqual([
      expect.objectContaining({ code: 'DATASET_DECLARATION_MISSING', path: '$.rules[0].expr' }),
    ]);
    expect(built.ok ? '' : built.diagnostics[0]?.detail).toContain('t_codes');
  });

  it('builds from an authored table or from the dataset store editing it', () => {
    const storeIn = createDatasetStore({
      tableId: 't_codes',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'set',
      values: ['A', 'B'],
    });
    for (const input of [table, storeIn]) {
      const built = buildDocument(datasetDraft(), { tables: [input] });
      if (!built.ok) throw new Error(JSON.stringify(built.diagnostics));
      expect(built.schema.datasets).toEqual([
        expect.objectContaining({ tableId: 't_codes', tableVersion: 1 }),
      ]);
    }
  });

  it('previews and diffs with the same table input', () => {
    const preview = compilePreview(datasetDraft(), { tables: [table] });
    expect(preview.ok).toBe(true);

    const built = buildDocument(datasetDraft(), { tables: [table] });
    if (!built.ok) throw new Error(JSON.stringify(built.diagnostics));
    // Without the table the draft is `draft_not_compiling`; with it the revision reads.
    expect(diffAgainstPublished(built.schema, datasetDraft())).toMatchObject({
      kind: 'refused',
      refusal: { kind: 'draft_not_compiling' },
    });
    expect(diffAgainstPublished(built.schema, datasetDraft(), { tables: [table] })).toMatchObject({
      kind: 'diff',
      diff: { verdict: 'none' },
    });
  });
});

describe('duplicating a document', () => {
  it('copies every declaration under a new identity at its first edition', () => {
    const storeIn = gateStore();
    storeIn.dispatch({ kind: 'setSchemaVersion', schemaVersion: 3 });
    const copy = duplicateDocument(storeIn.getState().document, 'intake_copy');

    expect(copy.schemaId).toBe('intake_copy');
    expect(copy.schemaVersion).toBe(1);
    expect(copy.fields).toEqual(storeIn.getState().document.fields);
    expect(copy.rules).toEqual(storeIn.getState().document.rules);
    expect(copy.layout).toEqual(storeIn.getState().document.layout);
    // A duplicate is a document the compiler admits in its own right.
    expect(compiled(copy).ok).toBe(true);
  });

  it('refuses the identity the document already states', () => {
    const document = gateStore().getState().document;
    expect(() => duplicateDocument(document, document.schemaId)).toThrow(/schemaId/u);
    expect(() => duplicateDocument(document, 'Not An Id')).toThrow(/schemaId/u);
  });
});

describe('the retained audit trail', () => {
  it('records the actor, the host’s clock and a summary for each applied command', () => {
    const storeIn = gateStore();
    const added = storeIn.dispatch(
      {
        kind: 'addField',
        field: { fieldId: 'f_extra', label: 'Extra', primitive: 'string', control: 'text' },
      },
      { actor: 'ana', at: '2026-01-02T03:04:05Z' },
    );
    expect(added.ok).toBe(true);
    const steps = storeIn.history();
    expect(steps.at(-1)).toEqual({
      kind: 'addField',
      summary: 'add field `f_extra`',
      actor: 'ana',
      at: '2026-01-02T03:04:05Z',
    });
  });

  it('keeps one entry for a coalesced run, and drops a refused command', () => {
    const storeIn = gateStore();
    const before = storeIn.history().length;
    for (const text of ['N', 'No', 'Not']) {
      storeIn.dispatch(
        { kind: 'setMessageText', messageKey: 'field.f_note', locale: 'en', text },
        { actor: 'ana', at: '2026-01-02T03:04:05Z' },
      );
    }
    expect(storeIn.history()).toHaveLength(before + 1);
    expect(storeIn.history().at(-1)).toMatchObject({
      kind: 'setMessageText',
      summary: 'set message `field.f_note` in `en`',
    });

    expect(storeIn.dispatch({ kind: 'removeRule', ruleId: 'r_absent' }).ok).toBe(false);
    expect(storeIn.history()).toHaveLength(before + 1);
    // Undo moves the cursor back, so the step that produced the cursor's state leaves the trail.
    storeIn.undo();
    expect(storeIn.history()).toHaveLength(before);
  });

  it('records a dataset store’s edits the same way', () => {
    const table = createDatasetStore(
      createDatasetTable({
        tableId: 't_codes',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
      }),
    );
    const outcome = table.dispatch(
      { kind: 'setDatasetValues', tableId: 't_codes', values: ['A'] },
      { actor: 'bo', at: '2026-01-02T03:04:05Z' },
    );
    expect(outcome.ok).toBe(true);
    expect(table.history()).toEqual([
      {
        kind: 'setDatasetValues',
        summary: 'set the membership of `t_codes`',
        actor: 'bo',
        at: '2026-01-02T03:04:05Z',
      },
    ]);
  });
});
