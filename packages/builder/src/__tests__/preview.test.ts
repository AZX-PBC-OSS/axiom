import { describe, expect, it } from 'vitest';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import type { CompiledDatasetDeclaration } from '@azx-pbc/axiom-compiler';
import { canonicalHashOwned, canonicalizeRestricted, explain } from '@azx-pbc/axiom-runtime';
import type {
  EvaluationInput,
  PreOverrideDefaultEvidence,
  RuleExplanation,
} from '@azx-pbc/axiom-runtime';
import { sealsPerformed } from '@azx-pbc/axiom-runtime/testing';
import {
  compilePreview,
  createAuthoringStore,
  createEmptySchema,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, AuthoringStore } from '@azx-pbc/axiom-builder';
import { describePreviewContract } from '../../../../test/support/preview-contract.js';
import { commitTranslations, emptyFourLocale } from './fixtures.js';

/**
 * What a preview is allowed to hand back.
 *
 * A preview exists to show an author their form; it is not a build. The artifact it evaluates is
 * compiled from a locale-fallback copy that lives in a closure, so the handle must expose
 * behaviour and nothing that could be read as a deployment: no schema, no artifact, no
 * artifact-producing `toJSON`, and no report hash, because a hashed report reads as a claim about
 * what would ship. The two arms' members are asserted exactly, and the reachable object graph is
 * scanned for the names a leak would have to use.
 */

/**
 * A draft whose one field has a `defaultCompute` behind an active companion override, so the
 * default expression never runs in a preview commit.
 */
function preOverrideStore(): AuthoringStore {
  const store = createAuthoringStore(emptyFourLocale());
  store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_base', label: 'Base', primitive: 'integer', control: 'integer' },
  });
  store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_total', label: 'Total', primitive: 'integer', control: 'integer' },
  });
  store.dispatch({
    kind: 'addField',
    field: {
      fieldId: 'f_override',
      label: 'Override',
      primitive: 'boolean',
      control: 'checkbox',
    },
  });
  store.dispatch({
    kind: 'addRule',
    rule: {
      ruleId: 'r_total',
      kind: 'defaultCompute',
      scope: 'field',
      fieldId: 'f_total',
      overrideFieldId: 'f_override',
      expression: { mode: 'advanced', source: 'f_base * 2' },
    },
  });
  commitTranslations(store);
  return store;
}

/** The record the overridden default would have written before the override displaced it. */
const PRE_OVERRIDE_INPUT: EvaluationInput = {
  values: { f_base: 10, f_total: 77, f_override: true },
  overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
};

/** The explained rule entry, failing fast when the explanation omits it. */
function ruleEntryOf(
  explanation: { readonly rules: readonly RuleExplanation[] },
  ruleId: string,
): RuleExplanation {
  const rule = explanation.rules.find((entry) => entry.ruleId === ruleId);
  expect(rule).toBeDefined();
  if (rule === undefined) throw new Error(`expected rule ${ruleId} in explanation`);
  return rule;
}

/** The evidence one explained rule states, or `undefined` when the rule was not overridden. */
function evidenceOf(
  explanation: { readonly rules: readonly RuleExplanation[] },
  ruleId: string,
): PreOverrideDefaultEvidence | undefined {
  return ruleEntryOf(explanation, ruleId).preOverrideDefault;
}

function twoFieldStore(): AuthoringStore {
  const store = createAuthoringStore(emptyFourLocale());
  store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_measure', label: 'Measure', primitive: 'decimal', control: 'decimal' },
  });
  store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
  });
  store.dispatch({
    kind: 'addRule',
    rule: {
      ruleId: 'r_note_visible',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_note',
      expression: { mode: 'advanced', source: 'f_measure > 10' },
    },
  });
  commitTranslations(store);
  return store;
}

function rowsStore(): AuthoringStore {
  const store = createAuthoringStore(emptyFourLocale());
  store.dispatch({
    kind: 'addRecordArray',
    array: {
      fieldId: 'f_lines',
      rowKey: { mode: 'assigned' },
      members: [
        {
          kind: 'field',
          field: { fieldId: 'f_line_note', label: 'Note', primitive: 'string', control: 'text' },
        },
      ],
    },
  });
  commitTranslations(store);
  return store;
}

/** Two record arrays: one keyed by its own member, one keyed by host-assigned ids. */
function identityStore(): AuthoringStore {
  const store = createAuthoringStore(emptyFourLocale());
  store.dispatch({
    kind: 'addRecordArray',
    array: {
      fieldId: 'f_people',
      rowKey: { mode: 'natural', fieldId: 'f_person_code' },
      members: [
        {
          kind: 'field',
          field: { fieldId: 'f_person_code', label: 'Code', primitive: 'string', control: 'text' },
        },
        {
          kind: 'field',
          field: { fieldId: 'f_person_note', label: 'Note', primitive: 'string', control: 'text' },
        },
      ],
    },
  });
  store.dispatch({
    kind: 'addRecordArray',
    array: {
      fieldId: 'f_lines',
      rowKey: { mode: 'assigned' },
      members: [
        {
          kind: 'field',
          field: { fieldId: 'f_line_note', label: 'Note', primitive: 'string', control: 'text' },
        },
      ],
    },
  });
  commitTranslations(store);
  return store;
}

/** A host id factory minting `line_1`, `line_2`, … so an assigned array's ids are stated. */
function lineIds(): () => string {
  let minted = 0;
  return () => {
    minted += 1;
    return `line_${String(minted)}`;
  };
}

/** Every property name reachable from `value` without invoking a function. */
function reachableKeys(value: unknown): readonly string[] {
  const names: string[] = [];
  const seen = new Set<unknown>();
  const visit = (current: unknown): void => {
    if (typeof current === 'function' || current === null || typeof current !== 'object') return;
    if (seen.has(current)) return;
    seen.add(current);
    if (Array.isArray(current)) {
      for (const entry of current) visit(entry);
      return;
    }
    for (const [name, member] of Object.entries(current)) {
      names.push(name);
      visit(member);
    }
  };
  visit(value);
  return names;
}

describe('an opaque preview', () => {
  it('hands back exactly the documented members', () => {
    const preview = compilePreview(twoFieldStore().getState().document);

    expect(preview.ok).toBe(true);
    expect(Object.keys(preview).sort()).toEqual([
      'createPreviewEngine',
      'datasetHash',
      'defaultLocale',
      'evaluateLayout',
      'evaluatePreview',
      'fields',
      'formatMessage',
      'hasMessage',
      'locales',
      'ok',
      'previewOnly',
      'resolveLocale',
      'ruleReads',
      'ruleTargets',
      'schemaId',
      'sourceHash',
      'state',
      'translationGaps',
    ]);
  });

  it('accepts every option stated as an explicit undefined', () => {
    // A host that spreads an optional option states it as `undefined` rather than omitting it,
    // which the `exactOptionalPropertyTypes` floor refuses unless the option admits one.
    const preview = compilePreview(twoFieldStore().getState().document, {
      input: undefined,
      env: undefined,
      locale: undefined,
      strict: undefined,
      datasets: undefined,
      tables: undefined,
    });

    expect(preview.ok).toBe(true);
  });

  it('states the declarations, catalogue and reads a session binds without an artifact', () => {
    const store = twoFieldStore();
    store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_positive',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_measure',
        severity: 'block',
        expression: { mode: 'advanced', source: 'f_measure > 0' },
        message: 'Measure must be positive',
      },
    });
    commitTranslations(store);
    const preview = compilePreview(store.getState().document);
    if (!preview.ok) throw new Error('the preview did not compile');

    expect(preview.schemaId).toBe('measure_form');
    expect(preview.fields.map((field) => field.fieldId)).toEqual(['f_measure', 'f_note']);
    expect(preview.locales).toEqual(['en']);
    expect(preview.defaultLocale).toBe('en');
    // A rule's declared reads come from the artifact's own dependency inspection, so a binding
    // knows which operands a failure waits for.
    expect([...preview.ruleReads.keys()].sort()).toEqual(['r_note_visible', 'r_positive']);
    // A rule that decides one binding is what a warning dialog links a reported rule id through.
    expect([...preview.ruleTargets]).toEqual([
      ['r_note_visible', 'f_note'],
      ['r_positive', 'f_measure'],
    ]);
    expect(preview.hasMessage('field.f_measure')).toBe(true);
    expect(preview.hasMessage('field.not_a_key')).toBe(false);
    expect(preview.formatMessage('field.f_measure', 'en')).toBe('Measure');
    // A preview renders one language, so a request for another is answered with the one it shows
    // rather than with a key whose slot holds the internal placeholder.
    expect(preview.resolveLocale('fr')).toMatchObject({ ok: true, locale: 'en', match: 'single' });
    expect(preview.evaluateLayout({ values: {} }).map((node) => node.kind)).toEqual([
      'field',
      'field',
    ]);
  });

  it('maps item-scoped rules in ruleTargets to targetFieldId rather than the array container', () => {
    const document: AuthoringDocument = {
      schemaId: 'preview_item_target',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'readings',
          primitive: 'array',
          labelKey: 'field.readings',
          rowKey: { mode: 'assigned' },
          fields: [
            {
              fieldId: 'value',
              primitive: 'integer',
              control: 'integer',
              labelKey: 'field.value',
            },
          ],
        },
      ],
      layout: [{ kind: 'field', fieldId: 'readings' }],
      rules: [
        {
          ruleId: 'r_reading_positive',
          kind: 'validate',
          scope: 'item',
          fieldId: 'readings',
          targetFieldId: 'value',
          severity: 'block',
          evaluateOn: 'client',
          expr: '$it.value > 0',
          messageKey: 'rule.r_reading_positive',
        },
      ],
      messages: {
        'field.readings': { en: 'Readings' },
        'field.value': { en: 'Value' },
        'rule.r_reading_positive': { en: 'Value must be positive' },
      },
    };

    const preview = compilePreview(document);
    if (!preview.ok) {
      throw new Error(`the preview did not compile: ${JSON.stringify(preview.diagnostics)}`);
    }

    expect(preview.ruleTargets.get('r_reading_positive')).toBe('value');
  });

  it('states the gate designation and context roots the draft declares', () => {
    const document: AuthoringDocument = {
      schemaId: 'preview_gate',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_score', primitive: 'integer', control: 'integer', labelKey: 'field.f_score' },
      ],
      layout: [{ kind: 'field', fieldId: 'f_score' }],
      context: { roots: [{ path: 'tenant', primitive: 'string' }] },
      locales: ['en'],
      defaultLocale: 'en',
      messages: {
        'field.f_score': { en: 'Score' },
        'rule.r_gate': { en: 'The record is not ready.' },
        'gate.i_score': { en: 'The score is too low.' },
      },
      primaryGateId: 'r_gate',
      rules: [
        {
          ruleId: 'r_gate',
          kind: 'gate',
          scope: 'record',
          evaluateOn: 'client',
          messageKey: 'rule.r_gate',
          expr: 'f_score >= 1',
          gate: {
            hard: true,
            items: [{ itemId: 'i_score', expr: 'f_score >= 3', messageKey: 'gate.i_score' }],
          },
        },
      ],
    };
    const preview = compilePreview(document);
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');

    expect(preview.primaryGateId).toBe('r_gate');
    expect(preview.contextRoots).toEqual([{ path: 'tenant', primitive: 'string' }]);
  });

  it('replays the row keys a resumed draft carries into a preview session', () => {
    const store = rowsStore();
    const preview = compilePreview(store.getState().document);
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');

    const input = { values: { f_lines: [{ f_line_note: 'first' }, { f_line_note: 'second' }] } };
    let minted = 0;
    const ports = {
      idFactory: () => {
        minted += 1;
        return `minted_${String(minted)}`;
      },
    };
    const resumed = preview.createPreviewEngine({
      input,
      identity: { f_lines: ['row_saved_a', 'row_saved_b'] },
      ports,
    });
    const rows = resumed.getFormState().fields.find((field) => field.fieldId === 'f_lines');
    expect(rows?.addressableRows).toEqual(['row_saved_a', 'row_saved_b']);

    // Without the saved identity the array's rows are unaddressed, which is the state this
    // member exists to restore.
    const fresh = preview.createPreviewEngine({ input, ports });
    const unaddressed = fresh.getFormState().fields.find((field) => field.fieldId === 'f_lines');
    expect(unaddressed?.addressableRows ?? []).not.toEqual(['row_saved_a', 'row_saved_b']);
  });

  it('states the row identity of the body a session exports, natural keys and assigned ids alike', () => {
    const store = identityStore();
    const preview = compilePreview(store.getState().document);
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');
    const engine = preview.createPreviewEngine({
      input: {
        values: {
          f_people: [
            { f_person_code: 'ada', f_person_note: 'first' },
            { f_person_code: 'grace', f_person_note: 'second' },
          ],
          f_lines: [{ f_line_note: 'one' }, { f_line_note: 'two' }],
        },
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
      ports: { idFactory: lineIds() },
    });

    const before = sealsPerformed();
    const identity = engine.rowIdentity();
    expect(identity).toEqual({
      f_people: {
        mode: 'natural',
        rows: [
          { kind: 'key', rowKey: 'ada' },
          { kind: 'key', rowKey: 'grace' },
        ],
      },
      f_lines: { mode: 'assigned', keys: ['line_1', 'line_2'] },
    });
    // The assigned half names exactly the rows the persistence manifest names, and the whole map
    // names exactly the rows the exported body carries.
    expect(identity['f_lines']).toEqual({
      mode: 'assigned',
      keys: engine.rowManifest()['f_lines'] ?? [],
    });
    const exported = engine.tryExportSubmission();
    if (!exported.ok) throw new Error('the preview record exports');
    expect(exported.rowIdentity).toEqual(identity);
    const writable = engine.tryExportSubmission({ writableOnly: true });
    if (!writable.ok) throw new Error('the preview record exports');
    expect(engine.rowIdentity({ writableOnly: true })).toEqual(writable.rowIdentity);
    expect(sealsPerformed() - before).toBe(0);
  });

  it('withholds every natural key the access policy forbids stating', () => {
    const store = identityStore();
    const preview = compilePreview(store.getState().document);
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');
    const engine = preview.createPreviewEngine({
      input: {
        values: {
          f_people: [{ f_person_code: 'ada' }, { f_person_code: 'grace' }],
          f_lines: [{ f_line_note: 'one' }],
        },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_person_code', access: 'hidden' }],
        },
      },
      ports: { idFactory: lineIds() },
    });

    const identity = engine.rowIdentity();
    expect(identity['f_people']).toEqual({
      mode: 'natural',
      rows: [{ kind: 'withheld' }, { kind: 'withheld' }],
    });
    expect(identity['f_lines']).toEqual({ mode: 'assigned', keys: ['line_1'] });
    expect(canonicalizeRestricted(identity)).not.toContain('ada');
    expect(canonicalizeRestricted(identity)).not.toContain('grace');
  });

  it('answers the same form state object until a commit advances it', () => {
    const preview = compilePreview(twoFieldStore().getState().document);
    if (!preview.ok) throw new Error('the preview did not compile');
    const engine = preview.createPreviewEngine({
      input: {
        values: {},
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
    });

    const first = engine.getFormState();
    // A session's layout, summary and row indexes are keyed by this object, so an unchanged
    // engine must answer the same reference rather than allocate a fresh wrapper per read.
    expect(engine.getFormState()).toBe(first);

    const outcome = engine.setValue({ fieldId: 'f_measure' }, '4', 'user');
    expect(outcome.outcome).toBe('committed');
    const moved = engine.getFormState();
    expect(moved).not.toBe(first);
    expect(engine.getFormState()).toBe(moved);
    expect(moved.fields.find((field) => field.fieldId === 'f_measure')?.value).toEqual({
      kind: 'value',
      value: '4',
    });
  });

  it('exposes no schema, artifact, compile output or deployment identity anywhere it can be read', () => {
    const store = twoFieldStore();
    const preview = compilePreview(store.getState().document, {
      input: { values: { f_measure: '12' } },
    });
    if (!preview.ok) throw new Error('the preview did not compile');

    const leaked = reachableKeys(preview).filter((name) =>
      ['schema', 'artifact', 'compiled', 'toJSON', 'reportHash', 'behaviorHash'].includes(name),
    );

    expect(leaked).toEqual([]);
    // Both hashes are claims a build makes: the report's digest about one decision, the
    // behaviour digest about the artifact itself. A preview states neither.
    expect(Object.keys(preview.state.report)).not.toContain('reportHash');
    expect(Object.keys(preview.state.report)).not.toContain('behaviorHash');
  });

  it('exposes no artifact, report or behaviour digest through a session, its layout or its state', () => {
    const store = twoFieldStore();
    const preview = compilePreview(store.getState().document, {
      input: { values: { f_measure: '12' } },
    });
    if (!preview.ok) throw new Error('the preview did not compile');
    const engine = preview.createPreviewEngine({
      input: { values: { f_measure: '12' } },
    });
    const engineForm = engine.getFormState();

    const reachable = [
      preview.state,
      preview.evaluatePreview({ values: { f_measure: '40' } }),
      preview.evaluateLayout({ values: { f_measure: '12' } }),
      engine.report(),
      engineForm,
      engine.preview([
        { kind: 'value', ref: { fieldId: 'f_measure' }, value: '40', origin: 'user' },
      ]),
      engine.explainField('f_note'),
    ].flatMap((value) => reachableKeys(value));

    for (const name of ['schema', 'artifact', 'compiled', 'toJSON', 'reportHash', 'behaviorHash']) {
      expect(reachable).not.toContain(name);
    }
    expect(Object.keys(engineForm.report)).toEqual(Object.keys(preview.state.report));
  });

  it('emits no report hash through a proposal or a field explanation', () => {
    const preview = compilePreview(twoFieldStore().getState().document);
    if (!preview.ok) throw new Error('the preview did not compile');
    const engine = preview.createPreviewEngine({
      input: {
        values: {},
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
    });

    const proposed = engine.preview([
      { kind: 'value', ref: { fieldId: 'f_measure' }, value: '40', origin: 'user' },
    ]);
    if (proposed.outcome !== 'candidate') throw new Error('the proposal was refused');

    // `report` is not the only member that hands out a sealed report: a proposal carries one,
    // and so does a field's explanation. None may state a digest a caller could mistake for what
    // a build would ship.
    expect(Object.keys(proposed.report)).not.toContain('reportHash');
    expect(Object.keys(proposed.report)).not.toContain('behaviorHash');
    expect(Object.keys(proposed.form.report)).not.toContain('behaviorHash');
    expect(Object.keys(engine.explainField('f_note'))).not.toContain('reportHash');
    expect(Object.keys(engine.explainField('f_note'))).not.toContain('behaviorHash');
    expect(reachableKeys(proposed)).not.toContain('reportHash');
    expect(reachableKeys(proposed)).not.toContain('behaviorHash');
    // Session ownership must not hand the preview caller the unwrapped engine: its report()
    // would expose both digests this handle exists to withhold.
    expect(Object.hasOwn(proposed, 'session')).toBe(false);

    // Another preview session has the same numeric basis but does not own this proposal.
    expect(preview.createPreviewEngine().commit(proposed)).toMatchObject({
      outcome: 'refused',
      code: 'STALE_BASIS',
    });

    // A proposal the handle narrowed is still the one its own session commits, and a refused
    // one states its refusal with no report at all.
    const committed = engine.commit(proposed);
    expect(committed.outcome).toBe('committed');
    expect(engine.getField('f_note').visible).toBe(true);
    const refused = preview
      .createPreviewEngine()
      .preview([{ kind: 'value', ref: { fieldId: 'f_measure' }, value: '40', origin: 'user' }]);
    expect(refused.outcome).toBe('refused');
    expect(reachableKeys(refused)).not.toContain('reportHash');
  });

  it('forwards the pre-override option and states the stateless evidence without a digest', () => {
    const document = preOverrideStore().getState().document;
    const preview = compilePreview(document, { locale: 'en', input: PRE_OVERRIDE_INPUT });
    if (!preview.ok) throw new Error('the preview did not compile');
    const engine = preview.createPreviewEngine({ input: PRE_OVERRIDE_INPUT });
    const options = { includePreOverrideDefaults: true };
    const expected = {
      ruleId: 'r_total',
      targetFieldId: 'f_total',
      overrideFieldId: 'f_override',
      overridden: true,
      outcome: 'value',
      value: 20,
      canonicalDigest: canonicalHashOwned(20),
    };

    const explanation = engine.explainField('f_total', undefined, options);
    expect(evidenceOf(explanation, 'r_total')).toEqual(expected);
    expect(Object.keys(explanation)).not.toContain('reportHash');
    expect(Object.keys(explanation)).not.toContain('behaviorHash');

    // The oracle: the same document through the build compiler reaches the same evidence.
    const compiled = compile(serializeDocument(document));
    if (!compiled.ok) throw new Error('the document did not compile');
    expect(
      evidenceOf(explain(compiled.schema, PRE_OVERRIDE_INPUT, {}, options), 'r_total'),
    ).toEqual(evidenceOf(explanation, 'r_total'));

    // The default is what a commit displaces: without the opt-in, no expression runs.
    const plainRule = ruleEntryOf(engine.explainField('f_total'), 'r_total');
    expect(Object.hasOwn(plainRule, 'preOverrideDefault')).toBe(false);
  });

  it('emits no report digest through a proposed delta, and still commits it', () => {
    const preview = compilePreview(twoFieldStore().getState().document);
    if (!preview.ok) throw new Error('the preview did not compile');
    const engine = preview.createPreviewEngine({
      input: {
        values: {},
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
    });

    const proposal = engine.propose([
      { kind: 'value', ref: { fieldId: 'f_measure' }, value: '40', origin: 'user' },
    ]);
    if (proposal.outcome !== 'proposed') throw new Error('the proposal was refused');

    // A delta names the two reports a change set moved, so the preview states the same change
    // set without either digest.
    expect(Object.keys(proposal.delta)).not.toContain('baseReportHash');
    expect(Object.keys(proposal.delta)).not.toContain('candidateReportHash');
    expect(reachableKeys(proposal)).not.toContain('reportHash');
    expect(reachableKeys(proposal)).not.toContain('behaviorHash');
    expect(Object.hasOwn(proposal.candidate, 'session')).toBe(false);
    // The change set is still stated, and the narrowed proposal is the one its session commits.
    expect(proposal.addedBlockers).toEqual([]);
    expect(proposal.delta.addedBlockers).toEqual([]);
    expect(proposal.delta.overwrittenValues).toEqual([]);
    expect(engine.commit(proposal.candidate).outcome).toBe('committed');
    expect(engine.getField('f_note').visible).toBe(true);
  });

  it('exposes addedBlockers with zero report seals and keeps delta lazy until read', () => {
    const store = twoFieldStore();
    store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_positive',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_measure',
        severity: 'block',
        expression: { mode: 'advanced', source: 'f_measure > 0' },
        message: 'Measure must be positive',
      },
    });
    commitTranslations(store);

    const preview = compilePreview(store.getState().document);
    if (!preview.ok) throw new Error('the preview did not compile');
    const engine = preview.createPreviewEngine({
      input: {
        values: { f_measure: '10' },
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
    });

    const beforePreview = sealsPerformed();
    const candidate = engine.preview([
      { kind: 'value', ref: { fieldId: 'f_measure' }, value: '-1', origin: 'user' },
    ]);
    if (candidate.outcome !== 'candidate') throw new Error('the preview candidate was refused');
    expect(Object.keys(candidate.report)).not.toContain('reportHash');
    expect(Object.keys(candidate.report)).not.toContain('behaviorHash');
    expect(sealsPerformed() - beforePreview).toBe(0);

    const beforePropose = sealsPerformed();
    const proposal = engine.propose([
      { kind: 'value', ref: { fieldId: 'f_measure' }, value: '-1', origin: 'user' },
    ]);
    if (proposal.outcome !== 'proposed') throw new Error('the proposal was refused');

    // Reading addedBlockers and inspecting the candidate must not seal either report.
    expect(Object.hasOwn(proposal, 'addedBlockers')).toBe(true);
    expect(Object.isFrozen(proposal.addedBlockers)).toBe(true);
    expect(proposal.addedBlockers).toEqual([
      expect.objectContaining({
        kind: 'rule',
        ruleId: 'r_positive',
        fieldId: 'f_measure',
      }),
    ]);
    expect(Object.keys(proposal.candidate.report)).not.toContain('reportHash');
    expect(Object.keys(proposal.candidate.report)).not.toContain('behaviorHash');
    expect(sealsPerformed() - beforePropose).toBe(0);

    // Reading delta builds the narrowed delta on demand, caches it, and still strips both hashes.
    const delta = proposal.delta;
    expect(Object.keys(delta)).not.toContain('baseReportHash');
    expect(Object.keys(delta)).not.toContain('candidateReportHash');
    expect(delta.addedBlockers).toBe(proposal.addedBlockers);
    expect(Object.isFrozen(delta)).toBe(true);

    const afterFirstDelta = sealsPerformed();
    expect(proposal.delta).toBe(delta);
    expect(sealsPerformed() - afterFirstDelta).toBe(0);

    expect(reachableKeys(proposal)).not.toContain('reportHash');
    expect(reachableKeys(proposal)).not.toContain('behaviorHash');
    expect(reachableKeys(proposal)).not.toContain('baseReportHash');
    expect(reachableKeys(proposal)).not.toContain('candidateReportHash');
    expect(Object.hasOwn(proposal.candidate, 'session')).toBe(false);
  });

  it('narrows the engine report and form state to the same deployment-free body without sealing', () => {
    const preview = compilePreview(twoFieldStore().getState().document);
    if (!preview.ok) throw new Error('the preview did not compile');

    const engine = preview.createPreviewEngine({
      input: {
        values: { f_measure: '4' },
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
    });
    const beforeReport = sealsPerformed();
    const report = engine.report();

    expect(sealsPerformed() - beforeReport).toBe(0);
    expect(Object.keys(report)).not.toContain('reportHash');
    expect(Object.keys(report)).not.toContain('behaviorHash');

    const written = engine.setValue({ fieldId: 'f_measure' }, '40', 'user');
    expect(written.outcome).toBe('committed');
    const afterWrite = sealsPerformed();
    const nextReport = engine.report();
    expect(sealsPerformed() - afterWrite).toBe(0);
    expect(Object.keys(nextReport)).not.toContain('reportHash');
    expect(Object.keys(nextReport)).not.toContain('behaviorHash');
    expect(Object.keys(engine.getFormState().report)).not.toContain('behaviorHash');
    expect(reachableKeys(engine.getFormState())).not.toContain('behaviorHash');
    expect(engine.getFormState().fields.map((field) => field.fieldId)).toEqual([
      'f_measure',
      'f_note',
    ]);
  });

  it('evaluates another record without touching the document', () => {
    const store = twoFieldStore();
    const before = serializeDocument(store.getState().document);
    const preview = compilePreview(store.getState().document, {
      input: { values: { f_measure: '4' } },
    });
    if (!preview.ok) throw new Error('the preview did not compile');

    const note = (state: {
      readonly fields: readonly { readonly fieldId: string; readonly visible: boolean }[];
    }) => state.fields.find((field) => field.fieldId === 'f_note')?.visible;

    expect(note(preview.state)).toBe(false);
    expect(note(preview.evaluatePreview({ values: { f_measure: '40' } }))).toBe(true);
    expect(note(preview.state)).toBe(false);
    expect(serializeDocument(store.getState().document)).toBe(before);
  });

  it('opens a live session whose writes move the derived state', () => {
    const preview = compilePreview(twoFieldStore().getState().document);
    if (!preview.ok) throw new Error('the preview did not compile');

    // A session writes under the overlay its host resolves; with none, the runtime's fail-closed
    // read-only default applies and the write is refused.
    const engine = preview.createPreviewEngine({
      input: {
        values: {},
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
    });
    const outcome = engine.setValue({ fieldId: 'f_measure' }, '40', 'user');

    expect(outcome.outcome).toBe('committed');
    expect(engine.getFormState().fields.find((field) => field.fieldId === 'f_note')?.visible).toBe(
      true,
    );
  });

  it('identifies the deck it was built from and changes when the draft does', () => {
    const store = twoFieldStore();
    const first = compilePreview(store.getState().document);
    const again = compilePreview(store.getState().document);
    store.dispatch({
      kind: 'setMessageText',
      messageKey: 'field.f_note',
      locale: 'en',
      text: 'Note (edited)',
    });
    const edited = compilePreview(store.getState().document);

    expect(first.ok && again.ok && first.sourceHash === again.sourceHash).toBe(true);
    expect(first.ok && edited.ok && first.sourceHash !== edited.sourceHash).toBe(true);
  });

  it('reports why a document that does not compile has no preview', () => {
    const store = createAuthoringStore(
      createEmptySchema({ schemaId: 'broken_form', defaultLocale: 'en', locales: ['en'] }),
    );
    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_count', label: 'Count', primitive: 'integer', control: 'integer' },
    });
    store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_broken',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_count',
        expression: { mode: 'advanced', source: 'f_count >' },
        severity: 'block',
        message: 'Count must be positive',
      },
    });

    const preview = compilePreview(store.getState().document);

    expect(preview).toMatchObject({ ok: false, previewOnly: true });
    expect(preview.ok ? [] : preview.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'EXPR_PARSE_ERROR',
    ]);
    expect(Object.keys(preview).sort()).toEqual(['diagnostics', 'ok', 'previewOnly']);
  });
});

describe('a preview of a draft that reads a dataset', () => {
  /** One compiled declaration of the `t_codes` set table, at `tableVersion`. */
  function codesAt(
    tableVersion: number,
    values: readonly string[] = ['A', 'B'],
  ): CompiledDatasetDeclaration {
    const compiled = compileDataset({
      format: 'json',
      text: JSON.stringify({
        tableId: 't_codes',
        tableVersion,
        binding: 'behavior',
        kind: 'set',
        values,
      }),
    });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    return compiled.dataset.declaration;
  }

  /** A draft whose one rule reads the table the draft pins. */
  function datasetDocument(): AuthoringDocument {
    return {
      schemaId: 'dataset_preview',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text', labelKey: 'field.f_code' },
      ],
      layout: [{ kind: 'field', fieldId: 'f_code' }],
      datasets: [{ tableId: 't_codes', tableVersion: 1 }],
      messages: {
        'field.f_code': { en: 'Code' },
        'rule.r_code': { en: 'Pick a published code.' },
      },
      locales: ['en'],
      defaultLocale: 'en',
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
    };
  }

  it('refuses without the declaration, naming the table and the option to pass it in', () => {
    const preview = compilePreview(datasetDocument());

    expect(preview).toMatchObject({ ok: false, previewOnly: true });
    expect(preview.ok ? [] : preview.diagnostics).toEqual([
      expect.objectContaining({
        code: 'DATASET_DECLARATION_MISSING',
        path: '$.rules[0].expr',
      }),
    ]);
    expect(preview.ok ? '' : preview.diagnostics[0]?.detail).toContain('t_codes');
  });

  it('previews with the declaration for the version the draft pins', () => {
    const preview = compilePreview(datasetDocument(), { datasets: [codesAt(1)] });
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');

    expect(preview.state.fields.map((field) => field.fieldId)).toEqual(['f_code']);
    // The preview is still opaque: it states no artifact and no behaviour digest.
    expect(Object.keys(preview.state.report)).not.toContain('behaviorHash');
  });

  it('states a dataset identity that ignores table order and moves with the tables', () => {
    const other = compileDataset({
      format: 'json',
      text: JSON.stringify({
        tableId: 't_regions',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
        values: ['NSW'],
      }),
    });
    if (!other.ok) throw new Error(JSON.stringify(other.diagnostics));
    const extra = other.dataset.declaration;

    const one = compilePreview(datasetDocument(), { datasets: [codesAt(1), extra] });
    const reordered = compilePreview(datasetDocument(), { datasets: [extra, codesAt(1)] });
    const moved = compilePreview(datasetDocument(), {
      datasets: [codesAt(1, ['A', 'C']), extra],
    });
    if (!one.ok || !reordered.ok || !moved.ok) throw new Error('a preview was refused');

    // A session compares this identity: reordering a host's table library has not changed a
    // rule, while the same pinned version compiled from different bytes has.
    expect(reordered.datasetHash).toBe(one.datasetHash);
    expect(moved.datasetHash).not.toBe(one.datasetHash);
  });

  it('refuses a declaration for another version of the pinned table', () => {
    const preview = compilePreview(datasetDocument(), { datasets: [codesAt(2)] });

    expect(preview).toMatchObject({ ok: false, previewOnly: true });
    expect(preview.ok ? '' : preview.diagnostics[0]?.detail).toContain('pins to version 1');
    expect(preview.ok ? '' : preview.diagnostics[0]?.detail).toContain('states version 2');
  });
});

// The one executable contract every preview producer states, run here over the handle a real
// `compilePreview` returns. The React package runs the same suite over its runtime stand-in, so
// the builder's narrowing and the stand-in's cannot drift apart silently.
describePreviewContract('compilePreview', () => {
  const preview = compilePreview(twoFieldStore().getState().document);
  if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');
  return {
    openEngine: () =>
      preview.createPreviewEngine({
        input: {
          values: { f_measure: '4' },
          access: [
            { fieldId: 'f_measure', access: 'read_write' },
            { fieldId: 'f_note', access: 'read_write' },
          ],
        },
      }),
    fieldId: 'f_note',
    operations: [{ kind: 'value', ref: { fieldId: 'f_measure' }, value: '20', origin: 'user' }],
  };
});
