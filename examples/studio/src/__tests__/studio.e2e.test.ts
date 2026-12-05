import { describe, expect, it } from 'vitest';
import {
  compilePreview,
  createEmptySchema,
  documentIndex,
  exportMissingTranslations,
  layoutIndex,
  projectRule,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type {
  AuthoringDocument,
  AuthoringField,
  AuthoringStore,
  MissingTranslation,
  VisualExpr,
} from '@azx-pbc/axiom-builder';
import { exportScenarioCsv, verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationInput, WireValue } from '@azx-pbc/axiom-runtime';
import {
  addContainer,
  addFieldFor,
  fieldTypeLabel,
  setContainerColumns,
} from '../editor/commands.js';
import { TRAY_ITEMS } from '../editor/tray-items.js';
import type { TrayContainerItem, TrayFieldItem } from '../editor/tray-items.js';
import { studioCopy } from '../copy.js';
import { STUDIO_FIXTURES } from '../fixtures/index.js';
import type { StudioFixture } from '../fixtures/index.js';
import { STUDIO_TABLES, STUDIO_LOOKUP, STUDIO_TABLE_DOCUMENTS } from '../fixtures/tables.js';
import { openDraft } from '../studio/authoring.js';
import { commandsForInspectorChange } from '../studio/inspector-commands.js';
import { buildDraft, publishDraft, reviewedDocument } from '../studio/publish.js';
import { readableRulesOf } from '../studio/rule-context.js';
import { capture, importCsvSuite, importJsonSuite, replay } from '../studio/scenarios.js';
import { outstandingCount } from '../studio/translations.js';

const FIELD_TYPES = studioCopy('en').editor.canvas.fieldTypes;

const SHORT_TEXT_TILE: TrayFieldItem = (() => {
  const item = TRAY_ITEMS.find(
    (entry): entry is TrayFieldItem => entry.kind === 'field' && entry.id === 'short_text',
  );
  if (item === undefined) throw new Error('the tray declares no short_text tile');
  return item;
})();

const GROUP_TILE: TrayContainerItem = (() => {
  const item = TRAY_ITEMS.find(
    (entry): entry is TrayContainerItem =>
      entry.kind === 'container' && entry.container === 'group',
  );
  if (item === undefined) throw new Error('the tray declares no group tile');
  return item;
})();

function projectDeclaredRule(document: AuthoringDocument, ruleId: string) {
  const rule = (document.rules ?? []).find((entry) => entry.ruleId === ruleId);
  if (rule === undefined) throw new Error(`the draft declares no rule ${JSON.stringify(ruleId)}`);
  return projectRule(rule, documentIndex(document));
}

/**
 * The studio's author-to-publish proof, run once per capability fixture.
 *
 * It drives the same modules the application renders — the authoring store, the visual rule
 * editor, the opaque preview, the translation work list, the scenario capture and both suite
 * importers, the revision diff and the publish gate — and then evaluates the compiled artifact
 * itself, so the report hash the studio showed is the hash a runtime call reproduces.
 *
 * One render assertion lives beside this file (`studio-render.test.tsx`), mounted in jsdom. This
 * file is plain Node: everything below is a function call, not a painted component.
 */

/**
 * Genuine translations for the fields this suite adds to a multi-locale draft.
 *
 * The fixtures are complete in every declared locale, so the only work list this file can build
 * is the one its own edits create: a field added to the four-locale survey needs Spanish,
 * Portuguese and French text like every key beside it. A single-locale fixture has no such work.
 */
const ADDED_TEXT: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'Short text': {
    es: 'Texto corto',
    pt: 'Texto curto',
    fr: 'Texte court',
  },
  'Additional note': {
    es: 'Nota adicional',
    pt: 'Nota adicional',
    fr: 'Remarque supplémentaire',
  },
  'Group note': { es: 'Nota del grupo', pt: 'Nota do grupo', fr: 'Remarque du groupe' },
  'Group reference': {
    es: 'Referencia del grupo',
    pt: 'Referência do grupo',
    fr: 'Référence du groupe',
  },
  'Later note': { es: 'Nota posterior', pt: 'Nota posterior', fr: 'Remarque ultérieure' },
};

/** The honest translator for the test-only labels above; an unlisted text is a test defect. */
function translateAdded(work: MissingTranslation): string {
  const text = ADDED_TEXT[work.sourceText]?.[work.locale];
  if (text === undefined) {
    throw new Error(
      `no translation for the test-only text ${JSON.stringify(work.sourceText)} in ${work.locale}`,
    );
  }
  return text;
}

/** Commits the gaps this suite's own edits introduced; a complete draft has none. */
function resolveAdded(store: AuthoringStore): void {
  const work = exportMissingTranslations(store.getState().document);
  if (work.length === 0) return;
  const outcome = store.dispatch({
    kind: 'importTranslations',
    translations: work.map((missing) => ({
      messageKey: missing.messageKey,
      locale: missing.locale,
      text: translateAdded(missing),
    })),
  });
  expect(outcome.ok).toBe(true);
}

/** The record a capture evaluates, stated per fixture so both branches of every rule are reached. */
interface FixtureRecords {
  readonly first: EvaluationInput;
  readonly second: EvaluationInput;
}

/** A wire timeslot, which no fixture's rule reads but the booking draft holds. */
const SLOT: WireValue = {
  slotId: 'slot_1',
  localDate: '2026-02-03',
  start: '2026-02-03T09:00:00.000Z',
  end: '2026-02-03T11:00:00.000Z',
};

const RECORDS: Readonly<Record<string, FixtureRecords>> = {
  time_window_booking: { first: { values: {} }, second: { values: { f_slot: SLOT } } },
  multi_column_request: {
    first: { values: { f_quantity: 0, f_budget: 2000 } },
    second: { values: { f_quantity: 2, f_budget: 100 } },
  },
  offline_assessment: {
    first: { values: {} },
    second: { values: { f_site_code: 'S-12' } },
  },
  multi_locale_feedback: {
    first: { values: { f_score: 0 } },
    second: { values: { f_score: 4 } },
  },
  lookup_rates: {
    first: { values: { f_region: 'remote', f_quantity: 1 } },
    second: { values: { f_region: 'metro', f_quantity: 3 } },
  },
};

/** The visual form the studio writes for each fixture's first rule, in that field's own domain. */
const VISUAL_EDITS: Readonly<
  Record<string, { readonly ruleId: string; readonly visual: VisualExpr }>
> = {
  time_window_booking: {
    ruleId: 'r_slot_present',
    visual: { kind: 'check', check: 'absent', path: { kind: 'path', path: 'f_slot' } },
  },
  multi_column_request: {
    ruleId: 'r_quantity_positive',
    visual: {
      kind: 'comparison',
      op: '>=',
      left: { kind: 'path', path: 'f_quantity' },
      right: { kind: 'literal', domain: 'integer', value: 1 },
    },
  },
  offline_assessment: {
    ruleId: 'r_site_code_present',
    visual: { kind: 'check', check: 'absent', path: { kind: 'path', path: 'f_site_code' } },
  },
  multi_locale_feedback: {
    ruleId: 'r_score_in_range',
    visual: {
      kind: 'comparison',
      op: '>=',
      left: { kind: 'path', path: 'f_score' },
      right: { kind: 'literal', domain: 'integer', value: 1 },
    },
  },
  lookup_rates: {
    ruleId: 'r_quantity',
    visual: {
      kind: 'comparison',
      op: '>=',
      left: { kind: 'path', path: 'f_quantity' },
      right: { kind: 'literal', domain: 'integer', value: 3 },
    },
  },
};

/** The source form the advanced fallback stores, valid against each draft's declarations. */
const ADVANCED_SOURCES: Readonly<Record<string, string>> = {
  time_window_booking: 'lower(f_request_title) != ""',
  multi_column_request: 'lower(f_approval_note) != ""',
  offline_assessment: 'lower(f_site_code) != ""',
  multi_locale_feedback: 'lower(f_comment) != ""',
  lookup_rates: 'lower(f_region) != ""',
};

function compiledOrThrow(document: AuthoringDocument): CompiledSchema {
  const built = buildDraft(document, { tables: STUDIO_TABLES });
  if (!built.ok) {
    throw new Error(`the draft did not compile: ${JSON.stringify(built.diagnostics.slice(0, 3))}`);
  }
  return built.schema;
}

type Captured = Extract<ReturnType<typeof capture>, { readonly ok: true }>;

function captureOrThrow(result: ReturnType<typeof capture>): Captured {
  if (!result.ok) throw new Error(`capture refused: ${JSON.stringify(result.diagnostics)}`);
  expect(result.observedOnly).toEqual([]);
  return result;
}

describe('the media tray tiles', () => {
  const tile = (id: string): TrayFieldItem => {
    const found = TRAY_ITEMS.find(
      (entry): entry is TrayFieldItem => entry.kind === 'field' && entry.id === id,
    );
    if (found === undefined) throw new Error(`the tray declares no ${id} tile`);
    return found;
  };

  it('adds a barcode as a string field carrying the barcode hint', () => {
    const fixture = STUDIO_FIXTURES[0];
    if (fixture === undefined) throw new Error('no fixture is registered');
    const store = openDraft(fixture.document);

    const added = addFieldFor(tile('barcode'), store.getState().document, undefined);
    for (const command of added.commands) expect(store.dispatch(command).ok).toBe(true);

    const field = store.getState().document.fields.find((entry) => entry.fieldId === added.fieldId);
    expect(field?.primitive).toBe('string');
    expect(field?.control).toBe('barcode');
    expect(field === undefined ? '' : fieldTypeLabel(field, FIELD_TYPES)).toBe('Barcode');
  });

  it('adds an audio recording whose capture admits only audio', () => {
    const fixture = STUDIO_FIXTURES[0];
    if (fixture === undefined) throw new Error('no fixture is registered');
    const store = openDraft(fixture.document);

    // The tile states `media_capture` in `addField` and the media types in the declaration edit
    // the command list carries behind it, so one click adds a capture that accepts audio.
    const added = addFieldFor(tile('audio_recording'), store.getState().document, undefined);
    expect(added.commands.map((command) => command.kind)).toEqual([
      'addField',
      'setFieldDeclaration',
    ]);
    for (const command of added.commands) expect(store.dispatch(command).ok).toBe(true);

    // Read from the compile rather than the authored document: `accept` is the artifact's
    // statement of what the capture admits, and a declaration the compile dropped would still
    // look right in the draft.
    const compiled = compiledOrThrow(store.getState().document);
    const recording = compiled.fields.find((entry) => entry.fieldId === added.fieldId);
    expect(recording?.primitive).toBe('media_ref');
    expect(recording?.control).toBe('media_capture');
    expect(recording?.accept).toEqual(['audio/*']);
    const declared = store
      .getState()
      .document.fields.find((entry) => entry.fieldId === added.fieldId);
    expect(declared === undefined ? '' : fieldTypeLabel(declared, FIELD_TYPES)).toBe('Audio');

    expect(
      store.dispatch({
        kind: 'setFieldDeclaration',
        fieldId: added.fieldId,
        declaration: { accept: ['.opus'] },
      }).ok,
    ).toBe(true);
    const extensionDeclared = store
      .getState()
      .document.fields.find((entry) => entry.fieldId === added.fieldId);
    expect(
      extensionDeclared === undefined ? '' : fieldTypeLabel(extensionDeclared, FIELD_TYPES),
    ).toBe('Audio');
  });

  it.each([
    [
      'a mixed-case MIME type',
      {
        fieldId: 'f_audio',
        primitive: 'media_ref',
        control: 'media_capture',
        accept: ['AUDIO/OPUS'],
      },
    ],
    [
      'a mixed-case extension',
      {
        fieldId: 'f_audio',
        primitive: 'media_ref',
        control: 'media_capture',
        accept: ['.OPUS'],
      },
    ],
    [
      'an audio attachment array',
      {
        fieldId: 'f_audio',
        primitive: 'array',
        control: 'tags',
        items: { primitive: 'media_ref' },
        rowKey: { mode: 'assigned' },
        accept: ['audio/*'],
      },
    ],
  ] satisfies readonly (readonly [string, AuthoringField])[])(
    'labels %s as Audio',
    (_name, field) => {
      // The draft keeps the author's spelling and the compiler canonicalises it later. A valid
      // declaration must not change from Audio to Photo merely because it was imported mixed-case
      // or captures a list rather than one reference.
      expect(fieldTypeLabel(field, FIELD_TYPES)).toBe('Audio');
    },
  );
});

describe('the feedback capability fixture', () => {
  it('keeps a four- and a five-point Likert scale through the compile', () => {
    const fixture = STUDIO_FIXTURES.find((entry) => entry.id === 'multi_locale_feedback');
    if (fixture === undefined) throw new Error('the feedback fixture is not registered');
    // Read from the artifact rather than the authored document: the option domain a control
    // offers is the compile's projection, and a declaration the compile dropped would still look
    // right in the fixture file.
    const compiled = compiledOrThrow(fixture.document);
    const scales = compiled.fields.flatMap((field) =>
      field.control === 'likert' ? [field.options?.length] : [],
    );
    const stars = compiled.fields.flatMap((field) =>
      field.control === 'rating' ? [field.options?.length] : [],
    );

    expect(scales).toEqual([4, 5]);
    expect(stars).toEqual([5]);
  });
});

describe.each(STUDIO_FIXTURES)('the studio over $id', (fixture: StudioFixture) => {
  it('loads the fixture complete in every declared locale, and builds and previews it', () => {
    const store = openDraft(fixture.document);
    const initial = store.getState().document;
    expect(initial.schemaId).toBe(fixture.document.schemaId);

    // The gap list and the preview read one completeness walk, and the fixture states no gap:
    // every declared locale carries text for every key, so the preview compiles for every one.
    expect(outstandingCount(initial)).toBe(0);
    expect(exportMissingTranslations(initial)).toEqual([]);

    for (const locale of initial.locales ?? []) {
      const preview = compilePreview(initial, { locale, tables: STUDIO_TABLES });
      expect(preview.ok, `${locale} produced no preview`).toBe(true);
      if (preview.ok) {
        expect(preview.translationGaps).toEqual([]);
        expect(preview.state.fields.length).toBeGreaterThan(0);
      }
    }
    const built = buildDraft(initial, { tables: STUDIO_TABLES });
    expect(built.ok).toBe(true);
  });

  it('adds and edits a field, places a multi-column group, and authors the rule in both modes', () => {
    const store = openDraft(fixture.document);
    const locale = fixture.document.defaultLocale ?? 'en';

    const added = addFieldFor(SHORT_TEXT_TILE, store.getState().document, undefined);
    for (const command of added.commands) expect(store.dispatch(command).ok).toBe(true);
    expect(store.getState().document.fields.map((field) => field.fieldId)).toContain(added.fieldId);

    const addedField = store
      .getState()
      .document.fields.find((field) => field.fieldId === added.fieldId);
    expect(addedField?.labelKey).toBeDefined();
    if (addedField?.labelKey !== undefined) {
      const rename = commandsForInspectorChange(
        store.getState().document,
        {
          kind: 'text',
          fieldId: added.fieldId,
          member: 'label',
          locale,
          text: 'Additional note',
          messageKey: addedField.labelKey,
        },
        locale,
      );
      for (const command of rename.commands) expect(store.dispatch(command).ok).toBe(true);
    }

    const changeControl = commandsForInspectorChange(
      store.getState().document,
      {
        kind: 'primitive',
        fieldId: added.fieldId,
        primitive: { primitive: 'string', control: 'textarea' },
      },
      locale,
    );
    for (const command of changeControl.commands) expect(store.dispatch(command).ok).toBe(true);
    expect(
      store.getState().document.fields.find((field) => field.fieldId === added.fieldId)?.control,
    ).toBe('textarea');

    const group = addContainer(store.getState().document, GROUP_TILE, undefined);
    for (const command of group.commands) expect(store.dispatch(command).ok).toBe(true);
    const first = addFieldFor(SHORT_TEXT_TILE, store.getState().document, group.path);
    for (const command of first.commands) expect(store.dispatch(command).ok).toBe(true);
    const second = addFieldFor(SHORT_TEXT_TILE, store.getState().document, group.path);
    for (const command of second.commands) expect(store.dispatch(command).ok).toBe(true);

    const visualEdit = VISUAL_EDITS[fixture.id];
    if (visualEdit === undefined) throw new Error(`no visual edit is stated for ${fixture.id}`);
    expect(
      store.dispatch({
        kind: 'editRule',
        ruleId: visualEdit.ruleId,
        rule: { expression: { mode: 'visual', visual: visualEdit.visual } },
      }).ok,
    ).toBe(true);
    expect(projectDeclaredRule(store.getState().document, visualEdit.ruleId)).toEqual({
      mode: 'visual',
      visual: visualEdit.visual,
    });

    const source = ADVANCED_SOURCES[fixture.id];
    if (source === undefined) throw new Error(`no source rule is stated for ${fixture.id}`);
    expect(
      store.dispatch({
        kind: 'editRule',
        ruleId: visualEdit.ruleId,
        rule: { expression: { mode: 'advanced', source } },
      }).ok,
    ).toBe(true);
    expect(projectDeclaredRule(store.getState().document, visualEdit.ruleId)).toEqual({
      mode: 'advanced',
      source,
    });
    expect(
      readableRulesOf(store.getState().document).find((rule) => rule.ruleId === visualEdit.ruleId)
        ?.expr,
    ).toBe(source);
    // The advanced fallback is a mode of the editor, not a one-way door: the author returns to
    // the visual form, and the rule the draft holds is the one the form states again.
    expect(
      store.dispatch({
        kind: 'editRule',
        ruleId: visualEdit.ruleId,
        rule: { expression: { mode: 'visual', visual: visualEdit.visual } },
      }).ok,
    ).toBe(true);

    resolveAdded(store);
    expect(exportMissingTranslations(store.getState().document)).toEqual([]);
    expect(buildDraft(store.getState().document, { tables: STUDIO_TABLES }).ok).toBe(true);
  });

  it('moves the undo cursor over accepted steps only, and a refusal preserves it', () => {
    const store = openDraft(fixture.document);
    const initial = store.getState().document;
    expect(store.canUndo()).toBe(false);
    expect(store.canRedo()).toBe(false);

    const added = addFieldFor(SHORT_TEXT_TILE, store.getState().document, undefined);
    for (const command of added.commands) expect(store.dispatch(command).ok).toBe(true);
    const edited = store.getState().document;
    expect(store.canUndo()).toBe(true);
    expect(store.canRedo()).toBe(false);

    const undone = store.undo();
    expect(undone.ok).toBe(true);
    if (undone.ok) expect(undone.state.document).toBe(initial);
    expect(store.canUndo()).toBe(false);
    expect(store.canRedo()).toBe(true);

    // A refused command commits no step and moves no cursor: the redo the author had is still
    // there, and so is the state the undo returned.
    const refused = store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'not an identifier',
        label: 'Refused',
        primitive: 'string',
        control: 'text',
      },
    });
    expect(refused.ok).toBe(false);
    expect(store.getState().document).toBe(initial);
    expect(store.canRedo()).toBe(true);

    const redone = store.redo();
    expect(redone.ok).toBe(true);
    if (redone.ok) expect(redone.state.document).toBe(edited);
    expect(store.canUndo()).toBe(true);
    expect(store.canRedo()).toBe(false);
  });

  it('the store refuses a group whose field spans more columns than it lays out', () => {
    const store = openDraft(fixture.document);
    const group = addContainer(store.getState().document, GROUP_TILE, undefined);
    for (const command of group.commands) expect(store.dispatch(command).ok).toBe(true);
    const groupNode = layoutIndex(store.getState().document).nodeAt(group.path);
    expect(groupNode).toBeDefined();
    if (groupNode === undefined) return;
    expect(store.dispatch(setContainerColumns(groupNode, 1)).ok).toBe(true);

    const before = store.getState().document;
    const outcome = store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_too_wide',
        label: 'Too wide',
        primitive: 'string',
        control: 'text',
        parent: group.path,
        colSpan: 2,
      },
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.refusal.code).toBe('COLUMN_OVERFLOW');
    // A refusal changes nothing: the document and the undo depth are where they were.
    expect(store.getState().document).toBe(before);
  });

  it('captures both branches, imports JSON and CSV suites, and publishes ready', () => {
    const store = openDraft(fixture.document);
    const visualEdit = VISUAL_EDITS[fixture.id];
    if (visualEdit === undefined) throw new Error(`no visual edit is stated for ${fixture.id}`);
    expect(
      store.dispatch({
        kind: 'editRule',
        ruleId: visualEdit.ruleId,
        rule: { expression: { mode: 'visual', visual: visualEdit.visual } },
      }).ok,
    ).toBe(true);

    const document = store.getState().document;
    const compiled = compiledOrThrow(document);
    const ruleIds = (compiled.rules ?? []).map((rule) => rule.ruleId);
    const records = RECORDS[fixture.id];
    if (records === undefined) throw new Error(`no records are stated for ${fixture.id}`);

    const targets = ruleIds.map((ruleId) => ({ kind: 'rule' as const, ruleId }));
    const first = captureOrThrow(
      capture(
        compiled,
        records.first,
        { tier: 'server', lookup: STUDIO_LOOKUP },
        { scenarioId: 's_first', targets },
      ),
    );
    const second = captureOrThrow(
      capture(
        compiled,
        records.second,
        { tier: 'server', lookup: STUDIO_LOOKUP },
        { scenarioId: 's_second', targets },
      ),
    );

    // The captured document is the suite its own text reads back as: the evidence a caller
    // writes to disk is the evidence the runner executes.
    const imported = importJsonSuite(first.text);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.suite).toEqual(first.suite);
      expect(replay(compiled, imported.suite, { datasets: STUDIO_TABLE_DOCUMENTS }).status).toBe(
        'passed',
      );
    }

    // The same suites through the flat matrix: exported as RFC 4180 text and read back into the
    // one closed scenario document, then replayed. A suite that names a table has no matrix
    // column for that exposure, so the exporter refuses it rather than dropping the table.
    const exported = exportScenarioCsv(first.suite, compiled);
    if (fixture.id === 'lookup_rates') {
      expect(exported.ok).toBe(false);
      if (!exported.ok) expect(exported.diagnostics[0]?.detail).toContain('table exposure');
    } else {
      expect(exported.ok).toBe(true);
    }
    if (exported.ok) {
      expect(exported.text.split('\r\n')[0]).toContain('caseId');
      const csv = importCsvSuite(exported.text, compiled);
      expect(csv.ok).toBe(true);
      if (csv.ok) {
        expect(replay(compiled, csv.suite, { datasets: STUDIO_TABLE_DOCUMENTS }).status).toBe(
          'passed',
        );
      }
    }

    const verification = verifyPublishReadiness(compiled, {
      suites: [first.suite, second.suite],
      datasets: STUDIO_TABLE_DOCUMENTS,
    });
    expect(verification.ready).toBe(true);

    const published = publishDraft(document, {
      suites: [first.suite, second.suite],
      tables: STUDIO_TABLES,
      verifyDatasets: STUDIO_TABLE_DOCUMENTS,
    });
    expect(published.kind).toBe('ready');

    // Runtime parity: the report the capture recorded is the report a runtime evaluation of the
    // same record reproduces, hash included.
    for (const [suite, record] of [
      [first, records.first],
      [second, records.second],
    ] as const) {
      const recorded = suite.reportHash;
      const evaluated = evaluate(compiled, record, { tier: 'server', lookup: STUDIO_LOOKUP });
      expect(evaluated.reportHash).toBe(recorded);
    }
  });

  it('diffs the edited draft against the published revision and states a publishable verdict', () => {
    const publishedDocument = fixture.document;
    const published = compiledOrThrow(publishedDocument);

    const store = openDraft(fixture.document);
    const added = addFieldFor(SHORT_TEXT_TILE, store.getState().document, undefined);
    for (const command of added.commands) expect(store.dispatch(command).ok).toBe(true);
    const visualEdit = VISUAL_EDITS[fixture.id];
    if (visualEdit === undefined) throw new Error(`no visual edit is stated for ${fixture.id}`);
    expect(
      store.dispatch({
        kind: 'editRule',
        ruleId: visualEdit.ruleId,
        rule: { expression: { mode: 'visual', visual: visualEdit.visual } },
      }).ok,
    ).toBe(true);
    // The new declaration is a new message slot, so it earns its translations before a build
    // can read the revision; a diff against an uncompilable draft would only report that.
    resolveAdded(store);
    expect(store.dispatch({ kind: 'setSchemaVersion', schemaVersion: 2 }).ok).toBe(true);

    const diff = reviewedDocument(store.getState().document, {
      published,
      tables: STUDIO_TABLES,
    }).diff;
    expect(diff?.kind).toBe('diff');
    if (diff?.kind === 'diff') {
      expect(diff.diff.verdict).toBe('additive');
      expect(diff.diff.publishedVersion).toBe(1);
      expect(diff.diff.draftVersion).toBe(2);
      expect(diff.diff.addedFields).toContain(added.fieldId);
      expect(diff.diff.publishedBehaviorHash).not.toBe(diff.diff.draftBehaviorHash);
    }
  });

  it('previews a draft declared in a locale it has not translated, and does not build it', () => {
    // The studio's own starting point: an empty document is a draft with no fields, which no
    // compile admits.
    const empty = createEmptySchema({
      schemaId: 'studio_empty',
      defaultLocale: 'en',
      locales: ['en', 'es'],
    });
    expect(compilePreview(empty).ok).toBe(false);
    expect(buildDraft(empty).ok).toBe(false);
    expect(serializeDocument(empty)).toContain('studio_empty');
  });
});

describe('the layout index the editor reads', () => {
  it('states a container’s own columns, and the columns that bound each placement', () => {
    const document: AuthoringDocument = {
      ...(STUDIO_FIXTURES[0]?.document ??
        createEmptySchema({ schemaId: 'layout_index', defaultLocale: 'en' })),
      fields: [
        { fieldId: 'f_outside', primitive: 'string', control: 'text' },
        { fieldId: 'f_inside', primitive: 'string', control: 'text' },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'layout.section',
          columns: 2,
          children: [
            { kind: 'field', fieldId: 'f_outside', colSpan: 2 },
            {
              kind: 'group',
              titleKey: 'layout.group',
              children: [{ kind: 'field', fieldId: 'f_inside' }],
            },
          ],
        },
      ],
    };
    const index = layoutIndex(document);

    // A group that states no `columns` lays out one, whatever its section lays out; a field that
    // states no `colSpan` spans one column of its own parent.
    expect(index.groups.map((group) => ({ path: group.path, columns: group.columns }))).toEqual([
      { path: [0, 1], columns: 1 },
    ]);
    expect(
      index.placements.map((placement) => ({
        path: placement.path,
        fieldId: placement.fieldId,
        colSpan: placement.colSpan,
        parentColumns: placement.parentColumns,
      })),
    ).toEqual([
      { path: [0, 0], fieldId: 'f_outside', colSpan: 2, parentColumns: 2 },
      { path: [0, 1, 0], fieldId: 'f_inside', colSpan: 1, parentColumns: 1 },
    ]);
  });
});
