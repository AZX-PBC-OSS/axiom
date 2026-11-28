// @vitest-environment jsdom
import { useState } from 'react';
import type { ReactElement } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ConditionEditor,
  ReferencePicker,
  RuleBuilder,
  RuleList,
  RuleMessageEditor,
  ValidationEditor,
  defaultRuleTemplateDraft,
} from '@azx-pbc/axiom-form-builder';
import type {
  ConditionDraft,
  ConditionEditorLabels,
  ConditionEditorProps,
  EmittedRule,
  FieldReference,
  MessageCatalogue,
  ReadableRule,
  ReferencePickerLabels,
  ReferencePickerProps,
  RuleBuilderLabels,
  RuleBuilderProps,
  RuleListLabels,
  RuleListProps,
  RuleMessageEditorProps,
  RuleMessageLabels,
  RuleSentenceLabels,
  RuleTemplateDraft,
  ValidationDraft,
  ValidationEditorLabels,
  ValidationEditorProps,
} from '@azx-pbc/axiom-form-builder';
import { CONTEXT, FIELDS } from './fixtures.js';

afterEach(cleanup);

const FR_PICKER_LABELS: ReferencePickerLabels = {
  label: 'Inserer un champ',
  placeholder: 'Rechercher une question',
  empty: 'Aucune question dans ce formulaire.',
  noResults: 'Aucune question ne correspond.',
  ungrouped: 'Autres questions',
  tokenHint: 'Code court',
  choose: (label) => `Choisir ${label}`,
};

const FR_VALIDATION_LABELS: Partial<ValidationEditorLabels> = {
  field: 'Question cible',
  operator: 'Operateur',
  operandMode: 'Comparer avec',
  valueMode: 'Une valeur',
  fieldMode: 'Une autre question',
  value: 'Valeur',
  chooseField: 'Selectionner la question de comparaison',
  advanced: 'Source',
  expression: 'Expression',
  expressionValid: 'Condition valide.',
  expressionInvalid: 'Condition incomplete.',
};

const FR_CONDITION_LABELS: Partial<ConditionEditorLabels> = {
  condition: 'Critere',
  mode: 'Combinaison',
  predicateMode: 'Une seule condition',
  andMode: 'Toutes vraies',
  orMode: 'Au moins une vraie',
  notMode: 'Condition inversee',
  first: 'Premiere',
  second: 'Seconde',
  nested: 'Sous-condition',
};

const FR_BUILDER_LABELS: Partial<RuleBuilderLabels> = {
  template: 'Type de regle',
  ruleId: 'Identifiant (facultatif)',
  messageKey: 'Cle du message',
  field: 'Question ciblee',
  formula: 'Formule',
  addReference: 'Ajouter une question',
  sentence: 'Resume',
  expression: 'Expression',
  advanced: 'Details techniques',
  commit: 'Enregistrer la regle',
  ready: 'Prete a enregistrer.',
  notReady: 'Inachevee.',
};

const FR_LIST_LABELS: Partial<RuleListLabels> = {
  empty: 'Aucune regle definie.',
  expression: 'Expression',
  advanced: 'Details techniques',
  message: 'Cle de message',
  edit: (ruleText) => `Modifier ${ruleText}`,
  remove: (ruleText) => `Supprimer ${ruleText}`,
  editText: 'Modifier',
  removeText: 'Supprimer',
  status: {
    pass: 'Conforme',
    fail: 'En echec',
    'not-answered': 'Sans reponse',
  },
  kind: {
    validate: 'Verification',
    visible: 'Visibilite',
    required: 'Obligation',
    enabled: 'Activation',
    compute: 'Calcul',
    defaultCompute: 'Valeur par defaut',
    gate: 'Blocage de soumission',
    screen: 'Avertissement',
  },
};

const FR_MESSAGE_LABELS: Partial<RuleMessageLabels> = {
  title: 'Message de la regle',
  messageKey: 'Nom du message',
  keyPlaceholder: 'cle.message',
  locale: 'Langue',
  text: 'Libelle',
  missing: 'Manquant',
  defaultTag: 'Langue principale',
  copyFromDefault: 'Copier depuis la langue principale',
  copyAllMissing: 'Remplir toutes les langues manquantes',
};

const FR_SENTENCE_LABELS: Partial<RuleSentenceLabels> = {
  calculateFormula: (field, source) => `Calculer ${field} avec ${source}`,
};

/** Asserts every rendered form control has an accessible name (associated label or aria-label). */
function expectAllControlsNamed(container: HTMLElement): void {
  const controls = container.querySelectorAll('input, select, textarea');
  expect(controls.length).toBeGreaterThan(0);
  for (const control of controls) {
    const id = control.getAttribute('id');
    const explicitLabel =
      id !== null && id !== '' ? container.querySelector(`label[for="${CSS.escape(id)}"]`) : null;
    const wrappingLabel = control.closest('label');
    const ariaLabel = control.getAttribute('aria-label');
    const ariaLabelledBy = control.getAttribute('aria-labelledby');
    const hasName =
      (explicitLabel?.textContent?.trim() ?? '') !== '' ||
      (wrappingLabel?.textContent?.trim() ?? '') !== '' ||
      (ariaLabel?.trim() ?? '') !== '' ||
      (ariaLabelledBy?.trim() ?? '') !== '';
    expect(hasName, `control ${control.outerHTML} must have an accessible name`).toBe(true);
  }
}

describe('controlled localisation across every form-builder surface', () => {
  it('threads referencePickerLabels through RuleBuilder without English leakage', () => {
    const base = defaultRuleTemplateDraft('calculate-formula', CONTEXT);
    if (base.template !== 'calculate-formula') throw new Error('expected calculate-formula draft');
    const props: RuleBuilderProps = {
      value: { ...base, source: 'f_count + 1' },
      context: CONTEXT,
      labels: FR_BUILDER_LABELS,
      sentenceLabels: FR_SENTENCE_LABELS,
      referencePickerLabels: FR_PICKER_LABELS,
      onChange: () => undefined,
      onCommit: () => undefined,
    };
    const { container } = render(<RuleBuilder {...props} />);
    expectAllControlsNamed(container);

    expect(screen.getByLabelText('Type de regle')).toBeDefined();
    expect(screen.getByLabelText('Formule')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Enregistrer la regle' })).toBeDefined();
    expect(screen.getByRole('status').textContent).toBe('Prete a enregistrer.');
    expect(screen.getByText('Details techniques')).toBeDefined();
    expect(screen.queryByText('Advanced')).toBeNull();

    // Explicit `labels.addReference` takes precedence over `referencePickerLabels.label` (matching
    // `ValidationEditor`), while `referencePickerLabels` still localises placeholder and empty copy.
    const combobox = screen.getByRole('combobox', { name: 'Ajouter une question' });
    expect(combobox.getAttribute('placeholder')).toBe('Rechercher une question');
    fireEvent.focus(combobox);
    fireEvent.change(combobox, { target: { value: 'zzzz-inconnu' } });
    expect(screen.getByText('Aucune question ne correspond.')).toBeDefined();
    expect(screen.queryByText('No question matches that search.')).toBeNull();
  });

  it('falls back to referencePickerLabels.label in RuleBuilder when labels.addReference is omitted', () => {
    const base = defaultRuleTemplateDraft('calculate-formula', CONTEXT);
    if (base.template !== 'calculate-formula') throw new Error('expected calculate-formula draft');
    const { addReference: _omitted, ...labelsWithoutAddReference } = FR_BUILDER_LABELS;
    render(
      <RuleBuilder
        value={{ ...base, source: 'f_count + 1' }}
        context={CONTEXT}
        labels={labelsWithoutAddReference}
        sentenceLabels={FR_SENTENCE_LABELS}
        referencePickerLabels={FR_PICKER_LABELS}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByRole('combobox', { name: 'Inserer un champ' })).toBeDefined();
  });

  it('threads referencePickerLabels through ConditionEditor and ValidationEditor field operands', () => {
    const validationDraft: ValidationDraft = {
      fieldId: 'f_total_area_sqm',
      operator: 'equals',
      operand: { kind: 'field', fieldId: '' },
    };
    const conditionDraft: ConditionDraft = {
      kind: 'predicate',
      predicate: validationDraft,
    };
    const conditionProps: ConditionEditorProps = {
      value: conditionDraft,
      context: CONTEXT,
      labels: FR_CONDITION_LABELS,
      validationLabels: FR_VALIDATION_LABELS,
      referencePickerLabels: FR_PICKER_LABELS,
      onChange: () => undefined,
    };
    const { container } = render(<ConditionEditor {...conditionProps} />);
    expectAllControlsNamed(container);

    expect(screen.getByLabelText('Combinaison')).toBeDefined();
    expect(screen.getByLabelText('Question cible')).toBeDefined();
    expect(screen.getByLabelText('Operateur')).toBeDefined();
    // Explicit `validationLabels.chooseField` is preserved while `referencePickerLabels` localises
    // the search placeholder and empty-search copy.
    const combobox = screen.getByRole('combobox', {
      name: 'Selectionner la question de comparaison',
    });
    expect(combobox.getAttribute('placeholder')).toBe('Rechercher une question');
    fireEvent.focus(combobox);
    fireEvent.change(combobox, { target: { value: 'aucun-champ' } });
    expect(screen.getByText('Aucune question ne correspond.')).toBeDefined();
  });

  it('renders localised labels on ValidationEditor, RuleList, and RuleMessageEditor', () => {
    const validationProps: ValidationEditorProps = {
      value: {
        fieldId: 'f_count',
        operator: 'greater_than',
        operand: { kind: 'value', text: '2' },
      },
      context: CONTEXT,
      labels: FR_VALIDATION_LABELS,
      onChange: () => undefined,
    };
    const { container: valContainer } = render(<ValidationEditor {...validationProps} />);
    expectAllControlsNamed(valContainer);
    expect(screen.getByRole('status').textContent).toBe('Condition valide.');
    expect(screen.getByText('Source')).toBeDefined();
    cleanup();

    const rule: ReadableRule = {
      ruleId: 'r_qty',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_count',
      expr: 'f_count >= 2',
      messageKey: 'rule.r_qty',
    };
    const listProps: RuleListProps = {
      rules: [rule],
      context: CONTEXT,
      statuses: { r_qty: 'pass' },
      labels: FR_LIST_LABELS,
      onEdit: () => undefined,
      onRemove: () => undefined,
    };
    render(<RuleList {...listProps} />);
    expect(screen.getByText('Conforme')).toBeDefined();
    expect(screen.getByText('Details techniques')).toBeDefined();
    expect(screen.getByRole('button', { name: /^Modifier / })).toBeDefined();
    expect(screen.getByRole('button', { name: /^Supprimer / })).toBeDefined();
    cleanup();

    const catalogue: MessageCatalogue = {
      locales: ['en', 'fr'],
      defaultLocale: 'en',
      messages: { 'rule.r_qty': { en: 'At least two.' } },
    };
    const messageProps: RuleMessageEditorProps = {
      messageKey: 'rule.r_qty',
      catalogue,
      labels: FR_MESSAGE_LABELS,
      onChange: () => undefined,
      onMessageKeyChange: () => undefined,
    };
    const { container: msgContainer } = render(<RuleMessageEditor {...messageProps} />);
    expectAllControlsNamed(msgContainer);
    expect(screen.getByRole('heading', { name: 'Message de la regle' })).toBeDefined();
    expect(screen.getByLabelText('Nom du message')).toBeDefined();
    expect(screen.getByRole('columnheader', { name: 'Langue' })).toBeDefined();
    expect(screen.getByText('Manquant')).toBeDefined();
    expect(screen.getByText('Langue principale')).toBeDefined();
    expect(
      screen.getByRole('button', { name: 'Remplir toutes les langues manquantes' }),
    ).toBeDefined();
  });
});

describe('ReferencePicker keyboard interaction and ARIA combobox contract', () => {
  it('navigates with ArrowDown/ArrowUp/Home/End, selects with Enter, and closes with Escape', () => {
    const picked: FieldReference[] = [];
    const props: ReferencePickerProps = {
      fields: FIELDS.slice(0, 4),
      labels: FR_PICKER_LABELS,
      onPick: (reference) => picked.push(reference),
    };
    render(<ReferencePicker {...props} />);

    const input = screen.getByRole('combobox', { name: 'Inserer un champ' });
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('listbox')).toBeNull();

    fireEvent.focus(input);
    expect(input.getAttribute('aria-expanded')).toBe('true');
    const list = screen.getByRole('listbox', { name: 'Inserer un champ' });
    const options = within(list).getAllByRole('option');
    expect(options).toHaveLength(4);
    expect(options[0]?.getAttribute('aria-selected')).toBe('true');
    expect(input.getAttribute('aria-activedescendant')).toBe(options[0]?.id);

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(options[1]?.getAttribute('aria-selected')).toBe('true');
    expect(input.getAttribute('aria-activedescendant')).toBe(options[1]?.id);

    fireEvent.keyDown(input, { key: 'End' });
    expect(options[3]?.getAttribute('aria-selected')).toBe('true');
    expect(input.getAttribute('aria-activedescendant')).toBe(options[3]?.id);

    fireEvent.keyDown(input, { key: 'Home' });
    expect(options[0]?.getAttribute('aria-selected')).toBe('true');

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(options[1]?.getAttribute('aria-selected')).toBe('true');

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(picked).toHaveLength(0);

    // Reopen via ArrowDown and pick the second option with Enter.
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(picked).toHaveLength(1);
    expect(picked[0]?.fieldId).toBe(FIELDS[2]?.fieldId);
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });
});

function ControlledRuleHarness({
  onCommit,
}: {
  readonly onCommit: (rule: EmittedRule) => void;
}): ReactElement {
  const [draft, setDraft] = useState<RuleTemplateDraft>(() =>
    defaultRuleTemplateDraft('calculate-formula', CONTEXT),
  );
  return (
    <RuleBuilder
      value={draft}
      context={CONTEXT}
      labels={FR_BUILDER_LABELS}
      referencePickerLabels={FR_PICKER_LABELS}
      onChange={setDraft}
      onCommit={onCommit}
    />
  );
}

describe('RuleBuilder accessible status transitions on incomplete vs ready drafts', () => {
  it('announces incomplete status until the formula is filled, then enables commit', () => {
    const committed: EmittedRule[] = [];
    render(<ControlledRuleHarness onCommit={(rule) => committed.push(rule)} />);

    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toBe('Inachevee.');

    const submit = screen.getByRole('button', { name: 'Enregistrer la regle' });
    expect(submit instanceof HTMLButtonElement && submit.disabled).toBe(true);

    const formula = screen.getByLabelText('Formule');
    fireEvent.change(formula, { target: { value: 'f_count + 1' } });

    expect(screen.getByRole('status').textContent).toBe('Prete a enregistrer.');
    expect(submit instanceof HTMLButtonElement && submit.disabled).toBe(false);

    fireEvent.click(submit);
    expect(committed).toHaveLength(1);
    expect(committed[0]?.expr).toBe('f_count + 1');
  });
});
