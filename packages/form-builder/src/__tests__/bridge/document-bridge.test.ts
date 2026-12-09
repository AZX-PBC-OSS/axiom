// @vitest-environment jsdom
import {
  FIELD_PALETTE,
  createAuthoringStore,
  exportMissingTranslations,
} from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { optionCodeKindFor } from '@azx-pbc/axiom-compiler';
import {
  RuleBuilder,
  capabilityRuleId,
  commandsForInspectorChange,
  commandsForRule,
  defaultRuleTemplateDraft,
  freshRuleId,
  readableRulesOf,
  ruleContextOf,
} from '@azx-pbc/axiom-form-builder';
import { ruleBuilderBuild } from '../../rules/templates.js';
import type {
  EmittedRule,
  GeneratedDeclarationMessages,
  InspectorChange,
  InspectorCommandNotes,
  InspectorCommandOptions,
  InspectorOutcome,
  RuleCommandOptions,
  RuleContext,
  RuleContextOptions,
} from '@azx-pbc/axiom-form-builder';
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest';

afterEach(cleanup);

function baseDocument(): AuthoringDocument {
  return {
    schemaId: 'bridge_e2e_probe',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    fields: [
      {
        fieldId: 'f_name',
        primitive: 'string',
        control: 'text',
        labelKey: 'field.f_name',
        annotations: { sectionId: 's_main' },
      },
      {
        fieldId: 'f_amount',
        primitive: 'integer',
        control: 'integer',
        labelKey: 'field.f_amount',
      },
      {
        fieldId: 'f_total',
        primitive: 'money',
        control: 'money',
        currency: 'EUR',
        scale: 2,
        labelKey: 'field.f_total',
      },
      {
        fieldId: 'f_choice',
        primitive: 'string',
        control: 'select',
        labelKey: 'field.f_choice',
        annotations: { sectionId: 's_extra' },
        options: [
          { code: 'alpha', labelKey: 'option.f_choice.alpha' },
          { code: 'beta', labelKey: 'option.f_choice.beta' },
        ],
      },
      {
        fieldId: 'f_sig',
        primitive: 'signature_ref',
        control: 'signature_capture',
        covers: ['f_name'],
        labelKey: 'field.f_sig',
      },
      {
        fieldId: 'f_tags',
        primitive: 'array',
        control: 'tags',
        rowKey: { mode: 'assigned' },
        labelKey: 'field.f_tags',
        items: { primitive: 'string' },
      },
      {
        fieldId: 'f_lines',
        primitive: 'array',
        labelKey: 'field.f_lines',
        rowKey: { mode: 'assigned' },
        fields: [
          {
            fieldId: 'f_line_qty',
            primitive: 'integer',
            control: 'integer',
            labelKey: 'field.f_line_qty',
          },
        ],
      },
    ],
    layout: [
      {
        kind: 'section',
        sectionId: 's_main',
        titleKey: 'section.main',
        children: [
          {
            kind: 'group',
            columns: 2,
            children: [
              { kind: 'field', fieldId: 'f_name' },
              { kind: 'field', fieldId: 'f_amount' },
            ],
          },
          { kind: 'field', fieldId: 'f_lines' },
        ],
      },
      {
        kind: 'section',
        sectionId: 's_extra',
        titleKey: 'section.extra',
        children: [{ kind: 'field', fieldId: 'f_choice' }],
      },
    ],
    messages: {
      'field.f_name': { en: 'Name', fr: 'Nom' },
      'field.f_amount': { en: 'Amount', fr: 'Montant' },
      'field.f_total': { en: 'Total', fr: 'Total' },
      'field.f_choice': { en: 'Choice', fr: 'Choix' },
      'field.f_sig': { en: 'Signature', fr: 'Signature' },
      'field.f_tags': { en: 'Tags', fr: 'Etiquettes' },
      'field.f_lines': { en: 'Lines', fr: 'Lignes' },
      'field.f_line_qty': { en: 'Line quantity', fr: 'Quantite' },
      'option.f_choice.alpha': { en: 'Alpha', fr: 'Alpha FR' },
      'option.f_choice.beta': { en: 'Beta', fr: 'Beta FR' },
      'section.main': { en: 'Main section', fr: 'Section principale' },
      'section.extra': { en: 'Extra', fr: 'Details' },
    },
  };
}

describe('ruleContextOf and readableRulesOf', () => {
  it('projects fields, columns, option codes, and nested sections in the requested locale', () => {
    const doc = baseDocument();
    const options: RuleContextOptions = {
      defaultSectionLabel: 'Section sans titre',
      defaultStepLabel: 'Page sans titre',
    };
    const context = ruleContextOf(doc, 'fr', options);

    const nameField = context.fields.find((field) => field.fieldId === 'f_name');
    expect(nameField?.label).toBe('Nom');

    const totalField = context.fields.find((field) => field.fieldId === 'f_total');
    expect(totalField?.currency).toBe('EUR');
    expect(totalField?.scale).toBe(2);

    const choiceField = context.fields.find((field) => field.fieldId === 'f_choice');
    expect(choiceField?.optionCodes).toEqual(['alpha', 'beta']);

    const tagsField = context.fields.find((field) => field.fieldId === 'f_tags');
    expect(tagsField?.itemPrimitive).toBe('string');

    const linesField = context.fields.find((field) => field.fieldId === 'f_lines');
    expect(linesField?.columns).toEqual([
      { fieldId: 'f_line_qty', label: 'Quantite', primitive: 'integer' },
    ]);

    const mainSection = context.sections?.find((section) => section.sectionId === 's_main');
    expect(mainSection?.label).toBe('Section principale');
    expect(mainSection?.fieldIds).toEqual(['f_name', 'f_amount', 'f_lines']);

    const untitledDoc: AuthoringDocument = {
      ...doc,
      layout: [{ kind: 'section', sectionId: 's_untitled', children: [] }],
    };
    const untitled = ruleContextOf(untitledDoc, 'fr', options).sections?.find(
      (section) => section.sectionId === 's_untitled',
    );
    expect(untitled?.label).toBe('Section sans titre');
  });

  it('projects committed rules from AuthoringStore through readableRulesOf', () => {
    const store = createAuthoringStore(baseDocument());
    const validateRule: EmittedRule = {
      ruleId: 'r_min_amount',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      severity: 'block',
      expr: 'f_amount >= 10',
      evaluateOn: 'client',
      messageKey: 'rule.r_min_amount',
    };
    const gateRule: EmittedRule = {
      ruleId: 'r_gate_amount',
      kind: 'gate',
      scope: 'record',
      expr: 'true',
      evaluateOn: 'client',
      gate: {
        hard: true,
        items: [{ itemId: 'i_confirm', expr: 'f_amount >= 10', messageKey: 'gate.i_confirm' }],
      },
    };

    const options: RuleCommandOptions = {
      defaultLocale: 'en',
      translations: { en: 'At least 10.', fr: 'Au moins 10.' },
    };
    for (const command of commandsForRule(validateRule, 'At least 10.', options)) {
      const outcome = store.dispatch(command);
      expect(outcome.ok, outcome.ok ? '' : JSON.stringify(outcome.refusal)).toBe(true);
    }
    for (const command of commandsForRule(gateRule, 'Confirm amount.', {
      defaultLocale: 'en',
      translations: { fr: 'Confirmez le montant.' },
    })) {
      const outcome = store.dispatch(command);
      expect(outcome.ok, outcome.ok ? '' : JSON.stringify(outcome.refusal)).toBe(true);
    }

    const updated = store.getState().document;
    expect(updated.messages['rule.r_min_amount']).toEqual({
      en: 'At least 10.',
      fr: 'Au moins 10.',
    });
    expect(updated.messages['gate.r_gate_amount.i_confirm']).toEqual({
      en: 'Confirm amount.',
      fr: 'Confirmez le montant.',
    });

    const readable = readableRulesOf(updated);
    expect(readable).toHaveLength(2);
    expect(readable[0]).toMatchObject({
      ruleId: 'r_min_amount',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      severity: 'block',
      messageKey: 'rule.r_min_amount',
    });
    expect(readable[1]?.gate).toEqual({
      hard: true,
      items: [
        {
          itemId: 'i_confirm',
          messageKey: 'gate.r_gate_amount.i_confirm',
          expr: 'f_amount >= 10',
        },
      ],
    });
  });
});

describe('freshRuleId and capabilityRuleId', () => {
  it('allocates collision-free rule ids even after removing an earlier rule', () => {
    const store = createAuthoringStore(baseDocument());
    const firstId = freshRuleId(store.getState().document, 'r_check');
    expect(firstId).toBe('r_check');

    const firstRule: EmittedRule = {
      ruleId: firstId,
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      severity: 'block',
      expr: 'f_amount > 0',
      evaluateOn: 'client',
      messageKey: 'rule.r_check',
    };
    for (const cmd of commandsForRule(firstRule, 'Positive.')) {
      expect(store.dispatch(cmd)).toMatchObject({ ok: true });
    }

    const secondId = freshRuleId(store.getState().document, 'r_check');
    expect(secondId).toBe('r_check_2');
    // A second rule is a second identity, so the key the first one claimed cannot be reused.
    for (const cmd of commandsForRule(
      { ...firstRule, ruleId: secondId, messageKey: `rule.${secondId}` },
      'Still positive.',
    )) {
      expect(store.dispatch(cmd)).toMatchObject({ ok: true });
    }

    expect(store.dispatch({ kind: 'removeRule', ruleId: firstId }).ok).toBe(true);
    // Base id is now free again, while `r_check_2` remains occupied.
    expect(freshRuleId(store.getState().document, 'r_check')).toBe('r_check');
    expect(freshRuleId(store.getState().document, 'r_check_2')).toBe('r_check_2_2');
  });

  it('prevents collisions and enforces the 64-character ceiling in capabilityRuleId', () => {
    expect(capabilityRuleId('s_main')).toBe('r_cap_s_main');

    const dotted = capabilityRuleId('layout.section.window');
    const underscored = capabilityRuleId('layout_section_window');
    expect(dotted).not.toBe(underscored);
    expect(dotted).toMatch(/^r_cap_[a-z0-9_]+_[0-9a-f]{8}$/u);
    expect(underscored).toBe('r_cap_layout_section_window');

    const longId = capabilityRuleId('a'.repeat(90));
    expect(longId.length).toBeLessThanOrEqual(64);
    expect(longId).toMatch(/^r_cap_[a-z0-9_]+_[0-9a-f]{8}$/u);
    expect(capabilityRuleId('a'.repeat(90))).toBe(longId);
    expect(capabilityRuleId(`${'a'.repeat(89)}b`)).not.toBe(longId);
  });
});

describe('commandsForInspectorChange against AuthoringStore', () => {
  const FRENCH_GENERATED: Partial<GeneratedDeclarationMessages> = {
    required: 'Ce champ est obligatoire.',
    minLength: 'Cette valeur est trop courte.',
    maxLength: 'Cette valeur est trop longue.',
    minimum: 'Cette valeur est trop petite.',
    maximum: 'Cette valeur est trop grande.',
  };

  const FRENCH_NOTES: Partial<InspectorCommandNotes> = {
    missingField: 'Cette question ne fait plus partie du formulaire.',
    choiceRemovalRefused: 'Un choix existant ne peut pas etre supprime ici.',
    choiceAtBoundary: 'Ce choix est deja au bout de la liste.',
    choicesUnchanged: 'Aucun changement dans cette liste.',
    unsupportedBound: 'Cette limite ne s applique pas a cette question.',
    columnsReadOnly: 'Les colonnes d un tableau se definissent a sa creation.',
    missingValidationMessage: 'Redigez le message affiche au repondant.',
    validationProblem: () => 'La condition de verification est incomplete.',
  };

  const FRENCH_OPTIONS: InspectorCommandOptions = {
    generatedText: FRENCH_GENERATED,
    notes: FRENCH_NOTES,
  };

  function dispatchAll(
    store: ReturnType<typeof createAuthoringStore>,
    outcome: InspectorOutcome,
  ): void {
    expect(outcome.commands.length).toBeGreaterThan(0);
    for (const command of outcome.commands) {
      const result = store.dispatch(command);
      expect(result.ok, result.ok ? '' : `${command.kind}: ${JSON.stringify(result.refusal)}`).toBe(
        true,
      );
    }
  }

  it('writes custom localised generatedText for required and bounds declarations', () => {
    const store = createAuthoringStore(baseDocument());

    const requiredOutcome = commandsForInspectorChange(
      store.getState().document,
      {
        kind: 'required',
        fieldId: 'f_name',
        required: true,
        messageKey: 'f_name.required',
      },
      'fr',
      FRENCH_OPTIONS,
    );
    dispatchAll(store, requiredOutcome);
    expect(store.getState().document.messages['f_name.required']?.['fr']).toBe(
      'Ce champ est obligatoire.',
    );

    const lengthOutcome = commandsForInspectorChange(
      store.getState().document,
      {
        kind: 'bounds',
        fieldId: 'f_name',
        bounds: { minLength: 2, maxLength: 40 },
      },
      'fr',
      FRENCH_OPTIONS,
    );
    dispatchAll(store, lengthOutcome);
    expect(store.getState().document.messages['f_name.minlength']?.['fr']).toBe(
      'Cette valeur est trop courte.',
    );
    expect(store.getState().document.messages['f_name.maxlength']?.['fr']).toBe(
      'Cette valeur est trop longue.',
    );

    const rangeOutcome = commandsForInspectorChange(
      store.getState().document,
      {
        kind: 'bounds',
        fieldId: 'f_amount',
        bounds: { minimum: 1, maximum: 500 },
      },
      'fr',
      FRENCH_OPTIONS,
    );
    dispatchAll(store, rangeOutcome);
    expect(store.getState().document.messages['f_amount.minimum']?.['fr']).toBe(
      'Cette valeur est trop petite.',
    );
    expect(store.getState().document.messages['f_amount.maximum']?.['fr']).toBe(
      'Cette valeur est trop grande.',
    );

    const clearRequired = commandsForInspectorChange(
      store.getState().document,
      { kind: 'required', fieldId: 'f_name', required: false, messageKey: 'f_name.required' },
      'fr',
      FRENCH_OPTIONS,
    );
    dispatchAll(store, clearRequired);
    const nameField = store.getState().document.fields.find((field) => field.fieldId === 'f_name');
    expect(nameField?.required).toBeUndefined();
  });

  it('returns localised refusal notes instead of hardcoded English when no command applies', () => {
    const doc = baseDocument();

    const cases: readonly [InspectorChange, string][] = [
      [{ kind: 'columns', fieldId: 'f_lines', columns: [] }, FRENCH_NOTES.columnsReadOnly ?? ''],
      [{ kind: 'bounds', fieldId: 'f_name', bounds: {} }, FRENCH_NOTES.unsupportedBound ?? ''],
      [
        {
          kind: 'options',
          fieldId: 'f_choice',
          options: [{ code: 'alpha', label: 'Alpha FR' }],
        },
        FRENCH_NOTES.choiceRemovalRefused ?? '',
      ],
      [
        {
          kind: 'options',
          fieldId: 'f_choice',
          options: [
            { code: 'alpha', label: 'Alpha FR' },
            { code: 'beta', label: 'Beta FR' },
          ],
        },
        FRENCH_NOTES.choicesUnchanged ?? '',
      ],
      [
        { kind: 'optionMove', fieldId: 'f_choice', code: 'alpha', direction: 'up' },
        FRENCH_NOTES.choiceAtBoundary ?? '',
      ],
      [
        { kind: 'money', fieldId: 'f_unknown', currency: 'USD', scale: 2 },
        FRENCH_NOTES.missingField ?? '',
      ],
      [
        {
          kind: 'validation',
          draft: {
            fieldId: 'f_amount',
            operator: 'greater_than',
            value: '',
            secondValue: '',
            values: '',
            pattern: '',
            severity: 'block',
            messageByLocale: { en: 'Too small' },
          },
        },
        'La condition de verification est incomplete.',
      ],
      [
        {
          kind: 'validation',
          draft: {
            fieldId: 'f_amount',
            operator: 'greater_than',
            value: '5',
            secondValue: '',
            values: '',
            pattern: '',
            severity: 'block',
            messageByLocale: { en: '   ' },
          },
        },
        FRENCH_NOTES.missingValidationMessage ?? '',
      ],
    ];

    for (const [change, expectedNote] of cases) {
      const outcome = commandsForInspectorChange(doc, change, 'fr', FRENCH_OPTIONS);
      expect(outcome.commands).toEqual([]);
      expect(outcome.note).toBe(expectedNote);
    }
  });

  it('applies option edits, moves, validation rules with translations, covers, and money updates', () => {
    const store = createAuthoringStore(baseDocument());

    // Add a choice and rename an existing one in French.
    dispatchAll(
      store,
      commandsForInspectorChange(
        store.getState().document,
        {
          kind: 'options',
          fieldId: 'f_choice',
          options: [
            { code: 'alpha', label: 'Premier' },
            { code: 'beta', label: 'Beta FR' },
            { code: 'gamma', label: 'Gamma' },
          ],
        },
        'fr',
      ),
    );
    expect(store.getState().document.messages['option.f_choice.alpha']?.['fr']).toBe('Premier');

    // Move `beta` up before `alpha`.
    dispatchAll(
      store,
      commandsForInspectorChange(
        store.getState().document,
        { kind: 'optionMove', fieldId: 'f_choice', code: 'beta', direction: 'up' },
        'fr',
      ),
    );
    const choiceField = store
      .getState()
      .document.fields.find((field) => field.fieldId === 'f_choice');
    expect(choiceField?.options?.map((option) => option.code)).toEqual(['beta', 'alpha', 'gamma']);

    // Add a multi-locale validation rule through the inspector bridge.
    dispatchAll(
      store,
      commandsForInspectorChange(
        store.getState().document,
        {
          kind: 'validation',
          draft: {
            fieldId: 'f_amount',
            operator: 'between',
            value: '1',
            secondValue: '100',
            values: '',
            pattern: '',
            severity: 'warn',
            messageByLocale: { en: 'Stay between 1 and 100.', fr: 'Restez entre 1 et 100.' },
          },
        },
        'fr',
      ),
    );
    expect(store.getState().document.messages['rule.r_validation']).toEqual({
      en: 'Stay between 1 and 100.',
      fr: 'Restez entre 1 et 100.',
    });

    // Update signature coverage and money currency/scale.
    dispatchAll(
      store,
      commandsForInspectorChange(
        store.getState().document,
        { kind: 'covers', fieldId: 'f_sig', covers: ['f_name', 'f_amount'] },
        'en',
      ),
    );
    dispatchAll(
      store,
      commandsForInspectorChange(
        store.getState().document,
        { kind: 'money', fieldId: 'f_total', currency: 'USD', scale: 2 },
        'en',
      ),
    );
    const totalField = store
      .getState()
      .document.fields.find((field) => field.fieldId === 'f_total');
    expect(totalField?.currency).toBe('USD');
  });
});

describe('class-level contract matrix: EmittedRule, InspectorChange, freshRuleId, buildChoose, and RuleBuilder', () => {
  function dispatchCommands(
    store: ReturnType<typeof createAuthoringStore>,
    commands: readonly ReturnType<typeof commandsForRule>[number][],
  ): void {
    expect(commands.length).toBeGreaterThan(0);
    for (const command of commands) {
      const outcome = store.dispatch(command);
      expect(
        outcome.ok,
        outcome.ok ? '' : `${command.kind}: ${JSON.stringify(outcome.refusal)}`,
      ).toBe(true);
    }
  }

  it('dispatches every EmittedRule kind into AuthoringStore, including multi-item gates with activeWhen and validate/screen without messageKey', () => {
    const store = createAuthoringStore(baseDocument());
    const translations: RuleCommandOptions = {
      defaultLocale: 'en',
      translations: { en: 'EN text', fr: 'Texte FR' },
    };

    const rules: readonly EmittedRule[] = [
      {
        ruleId: 'r_validate_no_key',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_amount',
        severity: 'block',
        expr: 'f_amount > 0',
        evaluateOn: 'client',
      },
      {
        ruleId: 'r_screen_no_key',
        kind: 'screen',
        scope: 'record',
        expr: 'f_amount > 1000',
        evaluateOn: 'client',
      },
      {
        ruleId: 'r_gate_multi',
        kind: 'gate',
        scope: 'record',
        expr: 'true',
        evaluateOn: 'client',
        gate: {
          hard: true,
          activeWhen: 'f_amount > 0',
          items: [
            { itemId: 'i_first', expr: 'f_amount >= 10', messageKey: 'gate.i_first' },
            { itemId: 'i_second', expr: 'f_name != ""', messageKey: 'gate.i_second' },
          ],
        },
      },
      {
        ruleId: 'r_gate_empty_fallback',
        kind: 'gate',
        scope: 'record',
        expr: 'true',
        evaluateOn: 'client',
        gate: {
          hard: false,
          items: [],
        },
      },
      {
        ruleId: 'r_visible_field',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_name',
        expr: 'true',
        evaluateOn: 'client',
      },
      {
        ruleId: 'r_visible_record',
        kind: 'visible',
        scope: 'record',
        fieldIds: ['f_name', 'f_amount'],
        expr: 'true',
        evaluateOn: 'client',
      },
      {
        ruleId: 'r_enabled_field',
        kind: 'enabled',
        scope: 'field',
        fieldId: 'f_amount',
        expr: 'true',
        evaluateOn: 'client',
      },
      {
        ruleId: 'r_enabled_record',
        kind: 'enabled',
        scope: 'record',
        fieldIds: ['f_choice'],
        expr: 'true',
        evaluateOn: 'client',
      },
      {
        ruleId: 'r_required_field',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_name',
        expr: 'f_amount > 0',
        evaluateOn: 'client',
      },
      {
        ruleId: 'r_compute_field',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_amount',
        expr: '1 + 1',
        evaluateOn: 'client',
      },
    ];

    for (const rule of rules) {
      dispatchCommands(store, commandsForRule(rule, `Message for ${rule.ruleId}`, translations));
    }

    const updated = store.getState().document;
    // Validate and screen without messageKey minted rule messages + FR translations.
    expect(updated.messages['rule.r_validate_no_key']).toEqual({
      en: 'Message for r_validate_no_key',
      fr: 'Texte FR',
    });
    expect(updated.messages['rule.r_screen_no_key']).toEqual({
      en: 'Message for r_screen_no_key',
      fr: 'Texte FR',
    });
    // Multi-item gate minted AND translated EVERY item.
    expect(updated.messages['gate.r_gate_multi.i_first']).toEqual({
      en: 'Message for r_gate_multi',
      fr: 'Texte FR',
    });
    expect(updated.messages['gate.r_gate_multi.i_second']).toEqual({
      en: 'Message for r_gate_multi',
      fr: 'Texte FR',
    });
    // Empty-items gate fell back to one default item and translated it.
    expect(updated.messages['gate.r_gate_empty_fallback.r_gate_empty_fallback_item']).toEqual({
      en: 'Message for r_gate_empty_fallback',
      fr: 'Texte FR',
    });

    // readableRulesOf preserves activeWhen and all items on multi-item gates.
    const readable = readableRulesOf(updated);
    const multiGate = readable.find((entry) => entry.ruleId === 'r_gate_multi');
    expect(multiGate?.gate).toEqual({
      hard: true,
      activeWhen: 'f_amount > 0',
      items: [
        {
          itemId: 'i_first',
          messageKey: 'gate.r_gate_multi.i_first',
          expr: 'f_amount >= 10',
        },
        {
          itemId: 'i_second',
          messageKey: 'gate.r_gate_multi.i_second',
          expr: 'f_name != ""',
        },
      ],
    });
  });

  it('uses locales[0] fallback when defaultLocale is omitted and guards prototype lookups', () => {
    const frenchFirstDoc: AuthoringDocument = {
      schemaId: 'no_default_locale_probe',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['fr', 'de'],
      fields: [
        {
          fieldId: 'f_proto',
          primitive: 'string',
          control: 'text',
          labelKey: 'toString',
        },
        {
          fieldId: 'f_choice',
          primitive: 'string',
          control: 'select',
          labelKey: 'field.f_choice',
          options: [
            { code: 'alpha', labelKey: 'option.f_choice.alpha' },
            { code: 'proto', labelKey: 'constructor' },
          ],
        },
      ],
      layout: [{ kind: 'field', fieldId: 'f_choice' }],
      messages: {
        'field.f_choice': { fr: 'Choix FR', en: 'Choice EN (must not be fallback)' },
        'option.f_choice.alpha': { fr: 'Alpha FR', en: 'Alpha EN (must not be fallback)' },
      },
    };

    // ruleContextOf falls back to locales[0] ('fr'), never 'en', and ignores Object.prototype.
    const context = ruleContextOf(frenchFirstDoc, 'de');
    expect(context.fields.find((field) => field.fieldId === 'f_choice')?.label).toBe('Choix FR');
    expect(context.fields.find((field) => field.fieldId === 'f_proto')?.label).toBe('toString');

    // options inspector compares against locales[0] ('fr') when defaultLocale is omitted,
    // so leaving 'Alpha FR' untouched in 'de' emits nothing for alpha, and 'constructor' key
    // does not resolve Object.prototype.constructor.
    const unchanged = commandsForInspectorChange(
      frenchFirstDoc,
      {
        kind: 'options',
        fieldId: 'f_choice',
        options: [
          { code: 'alpha', label: 'Alpha FR' },
          { code: 'proto', label: '' },
        ],
      },
      'de',
    );
    expect(unchanged.commands).toEqual([]);

    // Adding a new option while editing 'de' on a document without defaultLocale (locales: ['fr', 'de'])
    // resolves fallback locale as locales[0] ('fr') and emits both addOption and setMessageText for 'de'.
    const addedNoDefault = commandsForInspectorChange(
      frenchFirstDoc,
      {
        kind: 'options',
        fieldId: 'f_choice',
        options: [
          { code: 'alpha', label: 'Alpha FR' },
          { code: 'proto', label: '' },
          { code: 'beta', label: 'Beta DE' },
        ],
      },
      'de',
    );
    expect(addedNoDefault.commands).toEqual([
      { kind: 'addOption', fieldId: 'f_choice', code: 'beta', label: 'Beta DE' },
      {
        kind: 'setMessageText',
        messageKey: 'option.f_choice.beta',
        locale: 'de',
        text: 'Beta DE',
      },
    ]);

    // And dispatching the same non-English multi-locale flow into a real AuthoringStore succeeds.
    const store = createAuthoringStore({
      schemaId: 'french_default_locale_probe',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['fr', 'de'],
      defaultLocale: 'fr',
      fields: [
        {
          fieldId: 'f_choice',
          primitive: 'string',
          control: 'select',
          labelKey: 'field.f_choice',
          options: [{ code: 'alpha', labelKey: 'option.f_choice.alpha' }],
        },
      ],
      layout: [{ kind: 'field', fieldId: 'f_choice' }],
      messages: {
        'field.f_choice': { fr: 'Choix FR', de: 'Auswahl DE' },
        'option.f_choice.alpha': { fr: 'Alpha FR', de: 'Alpha DE' },
      },
    });
    const added = commandsForInspectorChange(
      store.getState().document,
      {
        kind: 'options',
        fieldId: 'f_choice',
        options: [
          { code: 'alpha', label: 'Alpha DE' },
          { code: 'beta', label: 'Beta DE' },
        ],
      },
      'de',
    );
    dispatchCommands(store, added.commands);
    expect(store.getState().document.messages['option.f_choice.beta']).toEqual({
      fr: 'Beta DE',
      de: 'Beta DE',
    });
  });

  it('dispatches every InspectorChange arm cleanly, preserving custom keys/messages and minting help/placeholder keys', () => {
    const base = baseDocument();
    const docWithNestedOptions: AuthoringDocument = {
      ...base,
      fields: [
        ...base.fields,
        {
          fieldId: 'f_rating',
          primitive: 'integer',
          control: 'rating',
          labelKey: 'field.f_rating',
          options: [{ code: 1, labelKey: 'option.f_rating.code_1' }],
        },
        {
          fieldId: 'f_group',
          primitive: 'record',
          labelKey: 'field.f_group',
          fields: [
            {
              fieldId: 'f_nested_choice',
              primitive: 'string',
              control: 'select',
              labelKey: 'field.f_group.f_nested_choice',
              options: [{ code: 'a', labelKey: 'option.f_group.f_nested_choice.a' }],
            },
          ],
        },
      ],
      messages: {
        ...base.messages,
        'field.f_rating': { en: 'Rating', fr: 'Note' },
        'option.f_rating.code_1': { en: 'One', fr: 'Un' },
        'field.f_group': { en: 'Group', fr: 'Groupe' },
        'field.f_group.f_nested_choice': { en: 'Nested', fr: 'Imbrique' },
        'option.f_group.f_nested_choice.a': { en: 'A', fr: 'A FR' },
      },
    };
    const store = createAuthoringStore(docWithNestedOptions);

    // 1. options on missing field returns missingField note.
    const missingOptionField = commandsForInspectorChange(
      store.getState().document,
      { kind: 'options', fieldId: 'f_missing', options: [{ code: 'x', label: 'X' }] },
      'en',
    );
    expect(missingOptionField.commands).toEqual([]);
    expect(missingOptionField.note).toBe('That question is no longer in the form.');

    // 2. options adding string, numeric, and nested-field options in non-default locale ('fr').
    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        {
          kind: 'options',
          fieldId: 'f_rating',
          options: [
            { code: 1, label: 'Un' },
            { code: 2, label: 'Deux' },
          ],
        },
        'fr',
      ).commands,
    );
    expect(store.getState().document.messages['option.f_rating.code_2']).toEqual({
      en: 'Deux',
      fr: 'Deux',
    });

    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        {
          kind: 'options',
          fieldId: 'f_nested_choice',
          options: [
            { code: 'a', label: 'A FR' },
            { code: 'Tier 1', label: 'Niveau 1' },
          ],
        },
        'fr',
      ).commands,
    );
    expect(store.getState().document.messages['option.f_group.f_nested_choice.tier_1']).toEqual({
      en: 'Niveau 1',
      fr: 'Niveau 1',
    });

    // 3. text targeting unminted help and placeholder keys succeeds without UNKNOWN_MESSAGE.
    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        {
          kind: 'text',
          fieldId: 'f_name',
          member: 'help',
          locale: 'en',
          text: 'Enter your legal name.',
          messageKey: 'field.f_name.help',
        },
        'en',
      ).commands,
    );
    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        {
          kind: 'text',
          fieldId: 'f_name',
          member: 'placeholder',
          locale: 'en',
          text: 'Ada Lovelace',
          messageKey: 'field.f_name.placeholder',
        },
        'en',
      ).commands,
    );
    const afterText = store.getState().document;
    const nameField = afterText.fields.find((field) => field.fieldId === 'f_name');
    expect(nameField?.descriptionKey).toBe('field.f_name.help');
    expect(nameField?.placeholderKey).toBe('field.f_name.placeholder');
    expect(afterText.messages['field.f_name.help']).toEqual({ en: 'Enter your legal name.' });
    expect(afterText.messages['field.f_name.placeholder']).toEqual({ en: 'Ada Lovelace' });

    // 4. translations targeting unminted help & placeholder keys across locales in one batch.
    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        {
          kind: 'translations',
          fieldId: 'f_amount',
          entries: [
            {
              member: 'help',
              locale: 'en',
              text: 'Whole units.',
              messageKey: 'field.f_amount.help',
            },
            {
              member: 'help',
              locale: 'fr',
              text: 'Unites entieres.',
              messageKey: 'field.f_amount.help',
            },
            {
              member: 'placeholder',
              locale: 'en',
              text: '0',
              messageKey: 'field.f_amount.placeholder',
            },
          ],
        },
        'en',
      ).commands,
    );
    expect(store.getState().document.messages['field.f_amount.help']).toEqual({
      en: 'Whole units.',
      fr: 'Unites entieres.',
    });
    expect(store.getState().document.messages['field.f_amount.placeholder']).toEqual({ en: '0' });

    // 5. message arm updates an existing key.
    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        { kind: 'message', messageKey: 'field.f_name', locale: 'fr', text: 'Nom complet' },
        'fr',
      ).commands,
    );
    expect(store.getState().document.messages['field.f_name']?.['fr']).toBe('Nom complet');

    // 6. required respects custom change.messageKey and never clobbers author-edited text.
    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        { kind: 'required', fieldId: 'f_name', required: true, messageKey: 'custom.name.req' },
        'en',
      ).commands,
    );
    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        {
          kind: 'message',
          messageKey: 'custom.name.req',
          locale: 'en',
          text: 'Please enter your full name.',
        },
        'en',
      ).commands,
    );
    // Re-applying required with empty messageKey preserves field.requiredMessageKey and custom EN text.
    const preserveReq = commandsForInspectorChange(
      store.getState().document,
      { kind: 'required', fieldId: 'f_name', required: true, messageKey: '' },
      'en',
    );
    expect(preserveReq.commands).toHaveLength(1);
    dispatchCommands(store, preserveReq.commands);
    expect(
      store.getState().document.fields.find((field) => field.fieldId === 'f_name')
        ?.requiredMessageKey,
    ).toBe('custom.name.req');
    expect(store.getState().document.messages['custom.name.req']?.['en']).toBe(
      'Please enter your full name.',
    );

    // 7. bounds preserves existing custom bound message keys and never clobbers custom messages.
    dispatchCommands(store, [
      {
        kind: 'setFieldDeclaration',
        fieldId: 'f_name',
        declaration: {
          minLength: 2,
          minLengthMessageKey: 'custom.name.minlen',
          maxLength: 50,
          maxLengthMessageKey: 'custom.name.maxlen',
        },
      },
      {
        kind: 'setMessageText',
        messageKey: 'custom.name.minlen',
        locale: 'en',
        text: 'Custom too short.',
      },
      {
        kind: 'setMessageText',
        messageKey: 'custom.name.maxlen',
        locale: 'en',
        text: 'Custom too long.',
      },
    ]);
    const editBounds = commandsForInspectorChange(
      store.getState().document,
      { kind: 'bounds', fieldId: 'f_name', bounds: { minLength: 3, maxLength: 60 } },
      'en',
    );
    // Both custom EN texts already exist, so only setFieldDeclaration is emitted.
    expect(editBounds.commands).toHaveLength(1);
    dispatchCommands(store, editBounds.commands);
    const boundedName = store
      .getState()
      .document.fields.find((field) => field.fieldId === 'f_name');
    expect(boundedName?.minLengthMessageKey).toBe('custom.name.minlen');
    expect(boundedName?.maxLengthMessageKey).toBe('custom.name.maxlen');
    expect(store.getState().document.messages['custom.name.minlen']?.['en']).toBe(
      'Custom too short.',
    );
    expect(store.getState().document.messages['custom.name.maxlen']?.['en']).toBe(
      'Custom too long.',
    );

    // 8. bounds for minimum/maximum preserves custom keys and messages too, and minItems/maxItems work.
    dispatchCommands(store, [
      {
        kind: 'setFieldDeclaration',
        fieldId: 'f_amount',
        declaration: {
          minimum: 1,
          minimumMessageKey: 'custom.amount.min',
          maximum: 100,
          maximumMessageKey: 'custom.amount.max',
        },
      },
      {
        kind: 'setMessageText',
        messageKey: 'custom.amount.min',
        locale: 'en',
        text: 'Custom minimum.',
      },
      {
        kind: 'setMessageText',
        messageKey: 'custom.amount.max',
        locale: 'en',
        text: 'Custom maximum.',
      },
    ]);
    const editNumBounds = commandsForInspectorChange(
      store.getState().document,
      { kind: 'bounds', fieldId: 'f_amount', bounds: { minimum: 5, maximum: 200 } },
      'en',
    );
    expect(editNumBounds.commands).toHaveLength(1);
    dispatchCommands(store, editNumBounds.commands);
    expect(store.getState().document.messages['custom.amount.min']?.['en']).toBe('Custom minimum.');
    expect(store.getState().document.messages['custom.amount.max']?.['en']).toBe('Custom maximum.');

    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        { kind: 'bounds', fieldId: 'f_tags', bounds: { minItems: 1, maxItems: 5 } },
        'en',
      ).commands,
    );

    // 9. primitive and locales arms dispatch cleanly.
    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        {
          kind: 'primitive',
          fieldId: 'f_amount',
          primitive: { primitive: 'decimal', control: 'decimal' },
        },
        'en',
      ).commands,
    );
    expect(
      store.getState().document.fields.find((field) => field.fieldId === 'f_amount')?.primitive,
    ).toBe('decimal');

    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        { kind: 'locales', locales: ['en', 'fr', 'de'], defaultLocale: 'en' },
        'en',
      ).commands,
    );
    expect(store.getState().document.locales).toEqual(['en', 'fr', 'de']);
  });

  it('truncates >64-char bases in freshRuleId before checking collisions and dispatches cleanly', () => {
    const store = createAuthoringStore(baseDocument());
    const longBase = `r_${'x'.repeat(80)}`;
    const first = freshRuleId(store.getState().document, longBase);
    expect(first.length).toBe(64);
    expect(first).toBe(longBase.slice(0, 64));

    dispatchCommands(
      store,
      commandsForRule(
        {
          ruleId: first,
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_amount',
          severity: 'block',
          expr: 'f_amount > 0',
          evaluateOn: 'client',
        },
        'Must be positive.',
      ),
    );

    const second = freshRuleId(store.getState().document, longBase);
    expect(second.length).toBe(64);
    expect(second).not.toBe(first);
    expect(second.endsWith('_2')).toBe(true);

    dispatchCommands(
      store,
      commandsForRule(
        {
          ruleId: second,
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_amount',
          severity: 'block',
          expr: 'f_amount < 100',
          evaluateOn: 'client',
        },
        'Must be under 100.',
      ),
    );
  });

  it('reports missing-field instead of unprintable in buildChoose when composite keys are unsatisfied', () => {
    const context: RuleContext = {
      fields: [{ fieldId: 'f_region', label: 'Region', primitive: 'string' }],
      tables: [
        {
          tableId: 't_pricing',
          label: 'Pricing',
          kind: 'decision_table',
          binding: 'behavior',
          columns: [
            { columnId: 'region', label: 'Region', primitive: 'string', role: 'key' },
            { columnId: 'tier', label: 'Tier', primitive: 'string', role: 'key' },
            { columnId: 'rate', label: 'Rate', primitive: 'decimal', role: 'output' },
          ],
        },
      ],
    };

    const draft = defaultRuleTemplateDraft('choose-from-table', context);
    if (draft.template !== 'choose-from-table') throw new Error('expected choose-from-table');
    expect(draft.keyFieldIds).toEqual(['f_region', '']);

    const built = ruleBuilderBuild({ ...draft, messageKey: 'rule.pricing' }, context);
    expect(built.ready).toBe(false);
    expect(built.problems).toEqual([{ code: 'missing-field', fieldId: '' }]);
    expect(built.problems.some((problem) => problem.code === 'expression')).toBe(false);

    const unknownKeyBuilt = ruleBuilderBuild(
      { ...draft, keyFieldIds: ['f_region', 'f_unknown'], messageKey: 'rule.pricing' },
      context,
    );
    expect(unknownKeyBuilt.ready).toBe(false);
    expect(unknownKeyBuilt.problems).toEqual([{ code: 'missing-field', fieldId: 'f_unknown' }]);
  });

  it('gives explicit RuleBuilder labels.addReference precedence over referencePickerLabels.label', () => {
    const context: RuleContext = {
      fields: [{ fieldId: 'f_count', label: 'Count', primitive: 'integer' }],
    };
    const draft = defaultRuleTemplateDraft('calculate-formula', context);
    if (draft.template !== 'calculate-formula') throw new Error('expected calculate-formula');

    render(
      createElement(RuleBuilder, {
        value: { ...draft, source: 'f_count + 1' },
        context,
        labels: { addReference: 'Explicit Add Question' },
        referencePickerLabels: { label: 'Generic Picker Label' },
        onChange: () => undefined,
      }),
    );
    expect(screen.getByRole('combobox', { name: 'Explicit Add Question' })).toBeDefined();
    cleanup();

    render(
      createElement(RuleBuilder, {
        value: { ...draft, source: 'f_count + 1' },
        context,
        referencePickerLabels: { label: 'Generic Picker Label' },
        onChange: () => undefined,
      }),
    );
    expect(screen.getByRole('combobox', { name: 'Generic Picker Label' })).toBeDefined();
  });

  it('caps empty-items gate itemId at 64 chars, binds existing help keys, and guards prototype defaultLocale', () => {
    const store = createAuthoringStore(baseDocument());
    const longRuleId = `r_${'a'.repeat(62)}`;
    const gateCommands = commandsForRule(
      {
        ruleId: longRuleId,
        kind: 'gate',
        scope: 'record',
        expr: 'true',
        evaluateOn: 'client',
        gate: { hard: true, items: [] },
      },
      'Complete before submitting.',
    );
    dispatchCommands(store, gateCommands);
    const addedGate = (store.getState().document.rules ?? []).find(
      (rule) => rule.ruleId === longRuleId,
    );
    const firstItem = addedGate?.gate?.items[0];
    expect(firstItem).toBeDefined();
    expect(firstItem?.itemId.length).toBeLessThanOrEqual(64);

    // Existing orphan message key in document.messages must still bind descriptionKey on the field.
    const docWithOrphan: AuthoringDocument = {
      ...store.getState().document,
      messages: {
        ...store.getState().document.messages,
        'help.f_amount': { en: 'Old help' },
      },
    };
    const attachOutcome = commandsForInspectorChange(
      docWithOrphan,
      {
        kind: 'text',
        fieldId: 'f_amount',
        member: 'help',
        messageKey: 'help.f_amount',
        locale: 'en',
        text: 'New help',
      },
      'en',
    );
    expect(attachOutcome.commands[0]).toMatchObject({
      kind: 'editField',
      fieldId: 'f_amount',
      field: { descriptionKey: 'help.f_amount' },
    });

    // Prototype property name as defaultLocale must not throw in validationCommands.
    const protoDoc: AuthoringDocument = {
      ...store.getState().document,
      defaultLocale: 'toString',
    };
    const protoOutcome = commandsForInspectorChange(
      protoDoc,
      {
        kind: 'validation',
        draft: {
          fieldId: 'f_amount',
          operator: 'greater_than',
          value: '0',
          secondValue: '',
          values: '',
          pattern: '',
          severity: 'block',
          messageByLocale: { en: 'Must be positive' },
        },
      },
      'en',
    );
    expect(protoOutcome.commands).toEqual([]);
    expect(protoOutcome.note).toBeTruthy();
  });

  /** The amount check as `RuleBuilder` emits it, with the message key the case is about. */
  function amountRule(messageKey: string): EmittedRule {
    return {
      ruleId: 'r_amount_min',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      severity: 'block',
      expr: 'f_amount >= 10',
      evaluateOn: 'client',
      messageKey,
    };
  }

  it('adds a key-only rule under the author-named key and lets the message editor fill it', () => {
    const store = createAuthoringStore(baseDocument());

    const commands = commandsForRule(amountRule('check.amount.min'), '');
    // The command declares the slot and states no text, so `readLiteral` never sees an empty one.
    expect(commands).toEqual([
      {
        kind: 'addRule',
        rule: {
          ruleId: 'r_amount_min',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_amount',
          severity: 'block',
          expression: { mode: 'advanced', source: 'f_amount >= 10' },
          messageKey: 'check.amount.min',
        },
      },
    ]);
    dispatchCommands(store, commands);

    expect(store.getState().document.rules?.[0]?.messageKey).toBe('check.amount.min');
    expect(store.getState().document.messages).not.toHaveProperty('check.amount.min');

    // What `RuleMessageEditor` dispatches: the text under the key the rule declared.
    const written = store.dispatch({
      kind: 'setMessageText',
      messageKey: 'check.amount.min',
      locale: 'en',
      text: 'At least 10.',
    });
    expect(written.ok, written.ok ? '' : JSON.stringify(written.refusal)).toBe(true);
    expect(store.getState().document.messages['check.amount.min']).toEqual({ en: 'At least 10.' });
  });

  it('writes every translation of an author-named key to that key, not to the minted one', () => {
    const store = createAuthoringStore(baseDocument());

    dispatchCommands(
      store,
      commandsForRule(amountRule('check.amount.min'), 'At least 10.', {
        defaultLocale: 'en',
        translations: { en: 'At least 10.', fr: 'Au moins 10.' },
      }),
    );

    expect(store.getState().document.messages['check.amount.min']).toEqual({
      en: 'At least 10.',
      fr: 'Au moins 10.',
    });
    expect(store.getState().document.messages).not.toHaveProperty('rule.r_amount_min');
  });

  it('declares a standalone gate item slot under the key the builder emitted', () => {
    const store = createAuthoringStore(baseDocument());
    const rule: EmittedRule = {
      ruleId: 'r_gate_amount',
      kind: 'gate',
      scope: 'record',
      expr: 'true',
      evaluateOn: 'client',
      messageKey: 'check.submit',
      gate: {
        hard: true,
        items: [{ itemId: 'i_1', expr: 'f_amount >= 10', messageKey: 'check.submit' }],
      },
    };

    dispatchCommands(
      store,
      commandsForRule(rule, '', {
        defaultLocale: 'en',
        translations: { en: 'Finish the check first.', fr: 'Terminez le contrôle.' },
      }),
    );

    const added = store.getState().document.rules?.[0];
    expect(added?.messageKey).toBe('check.submit');
    // A gate item raises the sentence a respondent reads, so the author's key binds it.
    expect(added?.gate?.items[0]?.messageKey).toBe('check.submit');
    // Rule and item name one slot, so a translation writes it once and never files a second key.
    expect(store.getState().document.messages['check.submit']).toEqual({
      fr: 'Terminez le contrôle.',
    });
    expect(store.getState().document.messages).not.toHaveProperty('gate.r_gate_amount.i_1');

    const written = store.dispatch({
      kind: 'setMessageText',
      messageKey: 'check.submit',
      locale: 'en',
      text: 'Finish the check first.',
    });
    expect(written.ok, written.ok ? '' : JSON.stringify(written.refusal)).toBe(true);
  });

  it('never files the host placeholder key in the document', () => {
    const store = createAuthoringStore(baseDocument());

    dispatchCommands(store, commandsForRule(amountRule('host.message'), 'At least 10.'));

    const added = store.getState().document.rules?.[0];
    expect(added?.messageKey).toBe('rule.r_amount_min');
    expect(store.getState().document.messages).not.toHaveProperty('host.message');
    expect(store.getState().document.messages['rule.r_amount_min']).toEqual({
      en: 'At least 10.',
    });
  });

  it('clears length, numeric and item bounds when commandsForInspectorChange receives null', () => {
    const store = createAuthoringStore(baseDocument());

    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        { kind: 'bounds', fieldId: 'f_name', bounds: { minLength: 2, maxLength: 40 } },
        'en',
      ).commands,
    );
    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        { kind: 'bounds', fieldId: 'f_amount', bounds: { minimum: 1, maximum: 99 } },
        'en',
      ).commands,
    );
    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        { kind: 'bounds', fieldId: 'f_tags', bounds: { minItems: 1, maxItems: 5 } },
        'en',
      ).commands,
    );

    const clearString = commandsForInspectorChange(
      store.getState().document,
      { kind: 'bounds', fieldId: 'f_name', bounds: { minLength: null, maxLength: null } },
      'en',
    );
    expect(clearString.commands).toEqual([
      {
        kind: 'setFieldDeclaration',
        fieldId: 'f_name',
        declaration: {
          minLength: null,
          minLengthMessageKey: null,
          maxLength: null,
          maxLengthMessageKey: null,
        },
      },
    ]);
    dispatchCommands(store, clearString.commands);

    const clearNumber = commandsForInspectorChange(
      store.getState().document,
      { kind: 'bounds', fieldId: 'f_amount', bounds: { minimum: null, maximum: null } },
      'en',
    );
    expect(clearNumber.commands).toEqual([
      {
        kind: 'setFieldDeclaration',
        fieldId: 'f_amount',
        declaration: {
          minimum: null,
          minimumMessageKey: null,
          maximum: null,
          maximumMessageKey: null,
        },
      },
    ]);
    dispatchCommands(store, clearNumber.commands);

    const clearItems = commandsForInspectorChange(
      store.getState().document,
      { kind: 'bounds', fieldId: 'f_tags', bounds: { minItems: null, maxItems: null } },
      'en',
    );
    expect(clearItems.commands).toEqual([
      {
        kind: 'setFieldDeclaration',
        fieldId: 'f_tags',
        declaration: { minItems: null, maxItems: null },
      },
    ]);
    dispatchCommands(store, clearItems.commands);

    const updated = store.getState().document;
    const nameField = updated.fields.find((field) => field.fieldId === 'f_name');
    const amountField = updated.fields.find((field) => field.fieldId === 'f_amount');
    const tagsField = updated.fields.find((field) => field.fieldId === 'f_tags');
    expect(nameField?.minLength).toBeUndefined();
    expect(nameField?.maxLength).toBeUndefined();
    expect(nameField?.minLengthMessageKey).toBeUndefined();
    expect(nameField?.maxLengthMessageKey).toBeUndefined();
    expect(amountField?.minimum).toBeUndefined();
    expect(amountField?.maximum).toBeUndefined();
    expect(amountField?.minimumMessageKey).toBeUndefined();
    expect(amountField?.maximumMessageKey).toBeUndefined();
    expect(tagsField?.minItems).toBeUndefined();
    expect(tagsField?.maxItems).toBeUndefined();
  });

  it('forwards host dataset tables in ruleContextOf when supplied and omits them otherwise', () => {
    const doc = baseDocument();
    const withoutTables = ruleContextOf(doc, 'en');
    expect(withoutTables.tables).toBeUndefined();

    const tables: NonNullable<RuleContextOptions['tables']> = [
      {
        tableId: 't_rates',
        label: 'Regional rates',
        kind: 'decision_table',
        binding: 'data',
        columns: [
          { columnId: 'region', label: 'Region', primitive: 'string', role: 'key' },
          { columnId: 'rate', label: 'Rate', primitive: 'decimal', role: 'output' },
        ],
      },
    ];
    const withTables = ruleContextOf(doc, 'en', { tables });
    expect(withTables.tables).toEqual(tables);
  });

  it('mints a lowercase identifier for unnamed defaultCompute rules so the store accepts them', () => {
    const store = createAuthoringStore(baseDocument());
    const commands = commandsForRule(
      {
        kind: 'defaultCompute',
        scope: 'field',
        fieldId: 'f_amount',
        overrideFieldId: 'f_name',
        expr: '10',
        evaluateOn: 'client',
      },
      '',
    );
    dispatchCommands(store, commands);
    const added = store.getState().document.rules?.[0];
    expect(added?.ruleId).toBe('r_default_compute');
    expect(added?.kind).toBe('defaultCompute');
    expect(added?.overrideFieldId).toBe('f_name');
  });

  it('prunes unreferenced generated messages when clearing bounds, required, help text, or placeholder', () => {
    const store = createAuthoringStore(baseDocument());

    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        { kind: 'bounds', fieldId: 'f_name', bounds: { minLength: 2, maxLength: 40 } },
        'en',
      ).commands,
    );
    expect(Object.keys(store.getState().document.messages)).toContain('f_name.minlength');
    expect(Object.keys(store.getState().document.messages)).toContain('f_name.maxlength');

    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        { kind: 'bounds', fieldId: 'f_name', bounds: { minLength: null, maxLength: null } },
        'en',
      ).commands,
    );
    expect(store.getState().document.fields[0]?.minLength).toBeUndefined();
    expect(store.getState().document.messages['f_name.minlength']).toBeUndefined();
    expect(store.getState().document.messages['f_name.maxlength']).toBeUndefined();
    expect(
      exportMissingTranslations(store.getState().document).map((gap) => gap.messageKey),
    ).toEqual([]);

    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        {
          kind: 'text',
          fieldId: 'f_name',
          member: 'help',
          messageKey: 'field.f_name.description',
          locale: 'en',
          text: 'Enter your full name.',
        },
        'en',
      ).commands,
    );
    expect(store.getState().document.messages['field.f_name.description']).toEqual({
      en: 'Enter your full name.',
    });
    expect(
      store.dispatch({
        kind: 'editField',
        fieldId: 'f_name',
        field: { descriptionKey: null },
      }),
    ).toMatchObject({ ok: true });
    expect(store.getState().document.messages['field.f_name.description']).toBeUndefined();
    expect(
      exportMissingTranslations(store.getState().document).map((gap) => gap.messageKey),
    ).toEqual([]);
  });

  it('clears bounds and required atomically when declarations carry sibling test evidence', () => {
    const doc = baseDocument();
    const withEvidence: AuthoringDocument = {
      ...doc,
      fields: doc.fields.map((field) => {
        if (field.fieldId === 'f_name') {
          return {
            ...field,
            required: true,
            requiredMessageKey: 'f_name.required',
            requiredTestCases: [
              { caseId: 'c_missing', values: { f_name: null }, expected: 'FAIL' },
            ],
            minLength: 2,
            minLengthMessageKey: 'f_name.minlength',
            minLengthTestCases: [
              { caseId: 'c_short', values: { f_name: 'a' }, expected: 'FAIL' },
              { caseId: 'c_long', values: { f_name: 'ab' }, expected: 'PASS' },
            ],
            maxLength: 20,
            maxLengthMessageKey: 'f_name.maxlength',
            maxLengthTestCases: [{ caseId: 'c_fit', values: { f_name: 'ab' }, expected: 'PASS' }],
          };
        }
        if (field.fieldId === 'f_amount') {
          return {
            ...field,
            minimum: 1,
            minimumMessageKey: 'f_amount.minimum',
            minimumTestCases: [{ caseId: 'c_low', values: { f_amount: 0 }, expected: 'FAIL' }],
            maximum: 100,
            maximumMessageKey: 'f_amount.maximum',
            maximumTestCases: [{ caseId: 'c_high', values: { f_amount: 101 }, expected: 'FAIL' }],
          };
        }
        return field;
      }),
      messages: {
        ...doc.messages,
        'f_name.required': { en: 'Required.', fr: 'Requis.' },
        'f_name.minlength': { en: 'Too short.', fr: 'Trop court.' },
        'f_name.maxlength': { en: 'Too long.', fr: 'Trop long.' },
        'f_amount.minimum': { en: 'Too small.', fr: 'Trop petit.' },
        'f_amount.maximum': { en: 'Too large.', fr: 'Trop grand.' },
      },
    };
    const store = createAuthoringStore(withEvidence);
    expect(store.getState().diagnostics).toEqual([]);

    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        { kind: 'bounds', fieldId: 'f_name', bounds: { minLength: null, maxLength: null } },
        'en',
      ).commands,
    );
    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        { kind: 'bounds', fieldId: 'f_amount', bounds: { minimum: null, maximum: null } },
        'en',
      ).commands,
    );
    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        { kind: 'required', fieldId: 'f_name', required: false, messageKey: 'f_name.required' },
        'en',
      ).commands,
    );

    const nameAfter = store.getState().document.fields.find((f) => f.fieldId === 'f_name');
    const amountAfter = store.getState().document.fields.find((f) => f.fieldId === 'f_amount');
    expect(nameAfter?.minLength).toBeUndefined();
    expect(nameAfter?.minLengthTestCases).toBeUndefined();
    expect(nameAfter?.maxLengthTestCases).toBeUndefined();
    expect(nameAfter?.required).toBeUndefined();
    expect(nameAfter?.requiredTestCases).toBeUndefined();
    expect(amountAfter?.minimum).toBeUndefined();
    expect(amountAfter?.minimumTestCases).toBeUndefined();
    expect(amountAfter?.maximumTestCases).toBeUndefined();

    // One undo restores required together with its evidence and catalogue sentence.
    store.undo();
    const restoredName = store.getState().document.fields.find((f) => f.fieldId === 'f_name');
    expect(restoredName?.required).toBe(true);
    expect(restoredName?.requiredTestCases).toHaveLength(1);
    expect(store.getState().document.messages['f_name.required']).toEqual({
      en: 'Required.',
      fr: 'Requis.',
    });
  });

  it('marks retired fields in ruleContextOf and excludes them from new rule target selectors', () => {
    const store = createAuthoringStore(baseDocument());
    expect(store.dispatch({ kind: 'deprecateField', fieldId: 'f_name' })).toMatchObject({
      ok: true,
    });
    const context = ruleContextOf(store.getState().document, 'en');

    // Descriptor remains present for existing rule display, with deprecated metadata.
    const retired = context.fields.find((field) => field.fieldId === 'f_name');
    expect(retired?.deprecated).toBe(true);
    expect(retired?.label).toBe('Name');

    // Section target fieldIds omit retired fields so new section visibility rules succeed.
    const mainSection = context.sections?.find((section) => section.sectionId === 's_main');
    expect(mainSection?.fieldIds).not.toContain('f_name');
    expect(mainSection?.fieldIds).toContain('f_amount');

    // Default draft skips the retired first field and chooses an active target.
    const draft = defaultRuleTemplateDraft('require', context);
    expect(draft.template === 'require' ? draft.fieldId : '').toBe('f_amount');

    // Building a rule targeting the retired field is not ready.
    const staleBuild = ruleBuilderBuild({ template: 'require', fieldId: 'f_name' }, context);
    expect(staleBuild.ready).toBe(false);
    expect(staleBuild.problems).toContainEqual({ code: 'missing-field', fieldId: 'f_name' });

    // RuleBuilder does not offer the retired field in its target select.
    render(
      createElement(RuleBuilder, {
        value: draft,
        context,
        onChange: () => {},
        onCommit: () => {},
      }),
    );
    const select = screen.getByLabelText('Question') as HTMLSelectElement;
    const optionValues = [...select.options].map((option) => option.value);
    expect(optionValues).not.toContain('f_name');
    expect(optionValues).toContain('f_amount');
  });

  it('renders a disabled placeholder option for stale overrideFieldId and outputColumnId', () => {
    const tables: NonNullable<RuleContextOptions['tables']> = [
      {
        tableId: 't_rates',
        label: 'Regional rates',
        kind: 'decision_table',
        binding: 'data',
        columns: [
          { columnId: 'region', label: 'Region', primitive: 'string', role: 'key' },
          { columnId: 'rate', label: 'Rate', primitive: 'decimal', role: 'output' },
        ],
      },
    ];
    const context = ruleContextOf(baseDocument(), 'en', { tables });

    const { rerender } = render(
      createElement(RuleBuilder, {
        value: {
          template: 'calculate-formula',
          fieldId: 'f_amount',
          overrideFieldId: 'f_deleted',
          source: '10',
        },
        context,
        onChange: () => {},
      }),
    );
    const overrideSelect = screen.getByLabelText(
      'Override question (optional)',
    ) as HTMLSelectElement;
    expect(overrideSelect.value).toBe('f_deleted');
    expect(overrideSelect.selectedOptions[0]?.disabled).toBe(true);

    rerender(
      createElement(RuleBuilder, {
        value: {
          template: 'choose-from-table',
          fieldId: 'f_amount',
          tableId: 't_rates',
          keyFieldIds: ['f_name'],
          outputColumnId: 'c_deleted',
        },
        context,
        onChange: () => {},
      }),
    );
    const outputSelect = screen.getByLabelText('Output column (optional)') as HTMLSelectElement;
    expect(outputSelect.value).toBe('c_deleted');
    expect(outputSelect.selectedOptions[0]?.disabled).toBe(true);
  });

  it('handles integer, decimal, money, quantity, and temporal bounds via VALUE_BOUND_KIND_BY_PRIMITIVE and refuses unsupported ones', () => {
    const base = baseDocument();
    const docWithTypedFields: AuthoringDocument = {
      ...base,
      fields: [
        ...base.fields,
        {
          fieldId: 'f_reading',
          primitive: 'decimal',
          control: 'decimal',
          labelKey: 'field.f_reading',
        },
        {
          fieldId: 'f_weight',
          primitive: 'quantity',
          control: 'quantity',
          units: ['kg'],
          labelKey: 'field.f_weight',
        },
        {
          fieldId: 'f_start_date',
          primitive: 'date',
          control: 'date',
          labelKey: 'field.f_start_date',
        },
        {
          fieldId: 'f_recorded_at',
          primitive: 'instant',
          control: 'datetime',
          labelKey: 'field.f_recorded_at',
        },
        {
          fieldId: 'f_open_time',
          primitive: 'time',
          control: 'time',
          labelKey: 'field.f_open_time',
        },
      ],
      messages: {
        ...base.messages,
        'field.f_reading': { en: 'Reading', fr: 'Mesure' },
        'field.f_weight': { en: 'Weight', fr: 'Poids' },
        'field.f_start_date': { en: 'Start date', fr: 'Date de debut' },
        'field.f_recorded_at': { en: 'Recorded at', fr: 'Enregistre le' },
        'field.f_open_time': { en: 'Open time', fr: 'Heure' },
      },
    };
    const store = createAuthoringStore(docWithTypedFields);

    // Decimal string bounds on decimal and quantity fields dispatch cleanly.
    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        { kind: 'bounds', fieldId: 'f_reading', bounds: { minimum: '2.5', maximum: '99.75' } },
        'en',
      ).commands,
    );
    const reading = store.getState().document.fields.find((f) => f.fieldId === 'f_reading');
    expect(reading?.minimum).toBe('2.5');
    expect(reading?.maximum).toBe('99.75');
    expect(store.getState().document.messages['f_reading.minimum']).toEqual({
      en: 'This value is too small.',
    });

    // Clearing a decimal bound removes both value and generated message key.
    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        { kind: 'bounds', fieldId: 'f_reading', bounds: { minimum: null } },
        'en',
      ).commands,
    );
    const readingCleared = store.getState().document.fields.find((f) => f.fieldId === 'f_reading');
    expect(readingCleared?.minimum).toBeUndefined();
    expect(readingCleared?.minimumMessageKey).toBeUndefined();
    expect(readingCleared?.maximum).toBe('99.75');

    // Finite fractional JS number on decimal converts to canonical decimal text; whole number stays integer.
    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        { kind: 'bounds', fieldId: 'f_weight', bounds: { minimum: 0, maximum: 12.5 } },
        'en',
      ).commands,
    );
    const weight = store.getState().document.fields.find((f) => f.fieldId === 'f_weight');
    expect(weight?.minimum).toBe(0);
    expect(weight?.maximum).toBe('12.5');

    // Integer string bound on integer and money fields normalises to safe integer number.
    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        { kind: 'bounds', fieldId: 'f_amount', bounds: { minimum: '10', maximum: 500 } },
        'en',
      ).commands,
    );
    const amount = store.getState().document.fields.find((f) => f.fieldId === 'f_amount');
    expect(amount?.minimum).toBe(10);
    expect(amount?.maximum).toBe(500);

    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        { kind: 'bounds', fieldId: 'f_total', bounds: { minimum: 100, maximum: '25000' } },
        'en',
      ).commands,
    );
    const total = store.getState().document.fields.find((f) => f.fieldId === 'f_total');
    expect(total?.minimum).toBe(100);
    expect(total?.maximum).toBe(25000);

    // Date, instant, and time bounds accept canonical strings.
    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        {
          kind: 'bounds',
          fieldId: 'f_start_date',
          bounds: { minimum: '2026-01-01', maximum: '2026-12-31' },
        },
        'en',
      ).commands,
    );
    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        {
          kind: 'bounds',
          fieldId: 'f_recorded_at',
          bounds: { minimum: '2026-01-01T00:00:00.000Z' },
        },
        'en',
      ).commands,
    );
    dispatchCommands(
      store,
      commandsForInspectorChange(
        store.getState().document,
        {
          kind: 'bounds',
          fieldId: 'f_open_time',
          bounds: { minimum: '08:00', maximum: '17:30:15' },
        },
        'en',
      ).commands,
    );

    // Unsupported primitives and malformed bound spellings return notes.unsupportedBound.
    const invalidCases: readonly InspectorChange[] = [
      { kind: 'bounds', fieldId: 'f_name', bounds: { minimum: 1 } },
      { kind: 'bounds', fieldId: 'f_tags', bounds: { maximum: '5' } },
      { kind: 'bounds', fieldId: 'f_amount', bounds: { minimum: 2.5 } },
      { kind: 'bounds', fieldId: 'f_amount', bounds: { minimum: '2.5' } },
      { kind: 'bounds', fieldId: 'f_reading', bounds: { minimum: '2.50' } },
      { kind: 'bounds', fieldId: 'f_reading', bounds: { maximum: 'not-a-number' } },
      { kind: 'bounds', fieldId: 'f_start_date', bounds: { minimum: 20260101 } },
      { kind: 'bounds', fieldId: 'f_start_date', bounds: { minimum: '01/01/2026' } },
      { kind: 'bounds', fieldId: 'f_recorded_at', bounds: { minimum: '2026-01-01' } },
      { kind: 'bounds', fieldId: 'f_open_time', bounds: { minimum: '08:00:00' } },
      { kind: 'bounds', fieldId: 'f_open_time', bounds: { maximum: '25:99:00' } },
    ];
    for (const invalid of invalidCases) {
      const outcome = commandsForInspectorChange(store.getState().document, invalid, 'en', {
        notes: { unsupportedBound: 'Cannot use that bound.' },
      });
      expect(outcome.commands).toEqual([]);
      expect(outcome.note).toBe('Cannot use that bound.');
    }
  });

  it('allocates non-colliding rule ids in commandsForRule from document or existingRuleIds only when ruleId is omitted', () => {
    const store = createAuthoringStore(baseDocument());
    const unnamed: EmittedRule = {
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      severity: 'block',
      expr: 'f_amount > 0',
      evaluateOn: 'client',
    };

    // First unnamed rule gets base id via options.document.
    const firstCmds = commandsForRule(unnamed, 'First check.', {
      document: store.getState().document,
      defaultLocale: 'en',
      translations: { fr: 'Premier controle.' },
    });
    expect(firstCmds[0]).toMatchObject({ kind: 'addRule', rule: { ruleId: 'r_validate' } });
    dispatchCommands(store, firstCmds);

    // Second unnamed rule avoids collision using options.document and translates under the allocated id.
    const secondCmds = commandsForRule(unnamed, 'Second check.', {
      document: store.getState().document,
      defaultLocale: 'en',
      translations: { fr: 'Deuxieme controle.' },
    });
    expect(secondCmds[0]).toMatchObject({ kind: 'addRule', rule: { ruleId: 'r_validate_2' } });
    dispatchCommands(store, secondCmds);
    expect(store.getState().document.messages['rule.r_validate_2']).toEqual({
      en: 'Second check.',
      fr: 'Deuxieme controle.',
    });

    // existingRuleIds avoids every supplied id without requiring a full document.
    const thirdCmds = commandsForRule(unnamed, 'Third check.', {
      existingRuleIds: ['r_validate', 'r_validate_2'],
    });
    expect(thirdCmds[0]).toMatchObject({ kind: 'addRule', rule: { ruleId: 'r_validate_3' } });

    // An explicit rule.ruleId stays untouched even when it collides with document or existingRuleIds.
    const explicit: EmittedRule = { ...unnamed, ruleId: 'r_validate' };
    const explicitDoc = commandsForRule(explicit, 'Explicit.', {
      document: store.getState().document,
    });
    expect(explicitDoc[0]).toMatchObject({ kind: 'addRule', rule: { ruleId: 'r_validate' } });
    const explicitIds = commandsForRule(explicit, 'Explicit.', {
      existingRuleIds: ['r_validate', 'r_validate_2'],
    });
    expect(explicitIds[0]).toMatchObject({ kind: 'addRule', rule: { ruleId: 'r_validate' } });

    // Compile-time mutual exclusion: RuleCommandOptions forbids passing both document and existingRuleIds.
    expectTypeOf<{
      document: Pick<AuthoringDocument, 'rules'>;
      existingRuleIds: readonly string[];
    }>().not.toExtend<RuleCommandOptions>();

    // Runtime mutual exclusion guard for untyped callers.
    const both = {
      document: store.getState().document,
      existingRuleIds: ['r_validate'],
    } as unknown as RuleCommandOptions;
    expect(() => commandsForRule(unnamed, 'Both.', both)).toThrow(TypeError);
  });

  it('exposes FieldPaletteEntry.optionCodeKind iff needs.options is true matching optionCodeKindFor', () => {
    for (const entry of FIELD_PALETTE) {
      if (entry.needs.options) {
        const expected =
          entry.kind === 'control'
            ? optionCodeKindFor(entry.primitive)
            : entry.kind === 'scalar_array'
              ? optionCodeKindFor('array', entry.item)
              : undefined;
        expect(entry.optionCodeKind).toBe(expected);
        expect(entry.optionCodeKind).toBeDefined();
      } else {
        expect(entry.optionCodeKind).toBeUndefined();
      }
    }
  });
});
