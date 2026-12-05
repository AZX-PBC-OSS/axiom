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

/**
 * The accessible name a control reads with, in the precedence the name computation applies.
 *
 * `aria-labelledby` wins over `aria-label`, which wins over a native label. A `labelled-by`
 * reference resolves each whitespace-separated id through `document.getElementById`, and the name
 * stands only when every one of them names an element with non-empty text: a dangling or empty
 * reference is a name that reads as nothing, not a non-empty attribute value. A broken reference
 * fails here even when another source would also name the control, because it is the defect this
 * sweep exists to catch.
 */
function accessibleNameOf(control: Element, container: HTMLElement): string {
  const labelledBy = control.getAttribute('aria-labelledby');
  if (labelledBy !== null) {
    const tokens = labelledBy.split(/\s+/u).filter((token) => token !== '');
    if (tokens.length === 0) return '';
    const parts = tokens.map((token) => document.getElementById(token)?.textContent?.trim() ?? '');
    return parts.every((part) => part !== '') ? parts.join(' ') : '';
  }
  const ariaLabel = control.getAttribute('aria-label')?.trim() ?? '';
  if (ariaLabel !== '') return ariaLabel;
  const id = control.getAttribute('id');
  const explicitLabel =
    id === null || id === '' ? null : container.querySelector(`label[for="${CSS.escape(id)}"]`);
  const explicitText = explicitLabel?.textContent?.trim() ?? '';
  if (explicitText !== '') return explicitText;
  return control.closest('label')?.textContent?.trim() ?? '';
}

/** Asserts every rendered form control has a non-empty accessible name. */
function expectAllControlsNamed(container: HTMLElement): void {
  const controls = [...container.querySelectorAll('input, select, textarea')];
  expect(controls.length).toBeGreaterThan(0);
  const unnamed = controls.filter((control) => accessibleNameOf(control, container) === '');
  expect(unnamed.map((control) => control.outerHTML)).toEqual([]);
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

describe('accessible names, descriptions, and required markers', () => {
  it('keeps the exact accessible names hosts already query', () => {
    const draft = defaultRuleTemplateDraft('no-duplicate', CONTEXT);
    render(<RuleBuilder value={draft} context={CONTEXT} onChange={() => undefined} />);
    expect(screen.getByLabelText('What it does')).toBeDefined();
    expect(screen.getByLabelText('Check name (optional)')).toBeDefined();
    expect(screen.getByLabelText('Table')).toBeDefined();
    expect(screen.getByLabelText('Column')).toBeDefined();

    const check = defaultRuleTemplateDraft('check', CONTEXT);
    cleanup();
    render(<RuleBuilder value={check} context={CONTEXT} onChange={() => undefined} />);
    expect(screen.getByLabelText('Question')).toBeDefined();
    // The standalone catalogue key keeps its exact name even though it is no longer wrapped.
    expect(screen.getByLabelText('Message name')).toBeDefined();
  });

  it('renders template and check-name descriptions as describedby siblings outside the label', () => {
    const draft = defaultRuleTemplateDraft('calculate-formula', CONTEXT);
    render(
      <RuleBuilder id="new-rule" value={draft} context={CONTEXT} onChange={() => undefined} />,
    );
    const template = screen.getByLabelText('What it does');
    expect(template.getAttribute('aria-describedby')).toBe('new-rule-template-description');
    expect(document.getElementById('new-rule-template-description')?.textContent).toBe(
      'A calculation you write as a formula.',
    );
    const ruleId = screen.getByLabelText('Check name (optional)');
    expect(ruleId.getAttribute('aria-describedby')).toBe('new-rule-rule-id-help');
    expect(ruleId.getAttribute('placeholder')).toBe('ambient_co_limit');
    for (const label of document.querySelectorAll('label')) {
      expect(label.textContent).not.toContain('A short name you can use to find this check again.');
      expect(label.textContent).not.toContain('A calculation you write as a formula.');
    }
  });

  it('names the show-or-hide action and offers a spelled-out empty output column', () => {
    const show = defaultRuleTemplateDraft('show-hide', CONTEXT);
    render(<RuleBuilder value={show} context={CONTEXT} onChange={() => undefined} />);
    expect(screen.getByLabelText('Action')).toBeDefined();
    // The control chooses Show vs Hide, so calling its label "Show" named only one option.
    expect(screen.queryByLabelText('Show')).toBeNull();
    cleanup();

    const choose = defaultRuleTemplateDraft('choose-from-table', CONTEXT);
    render(<RuleBuilder value={choose} context={CONTEXT} onChange={() => undefined} />);
    const output = screen.getByLabelText('Output column (optional)') as HTMLSelectElement;
    const options = [...output.options].map((option) => option.textContent ?? '');
    expect(options).toContain('No output column');
    expect(options).not.toContain('—');
  });

  it('marks a required message field while a fresher draft stays calm', () => {
    const draft = defaultRuleTemplateDraft('check', CONTEXT);
    render(
      <RuleBuilder id="new-rule" value={draft} context={CONTEXT} onChange={() => undefined} />,
    );
    const field = screen.getByLabelText('Message name');
    expect(field.getAttribute('aria-required')).toBe('true');
    expect(field.closest('.axb-field--required')).not.toBeNull();
    expect(field.getAttribute('aria-invalid')).toBeNull();
    fireEvent.blur(field);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(document.querySelector('.axb-field__error')?.textContent).toBe(
      'Give this check a message.',
    );
  });

  it('does not accuse a standalone key the author filled', () => {
    function StandaloneKeyHarness(): ReactElement {
      const [draft, setDraft] = useState<RuleTemplateDraft>(() =>
        defaultRuleTemplateDraft('check', CONTEXT),
      );
      return (
        <RuleBuilder
          id="new-rule"
          value={draft}
          context={CONTEXT}
          onChange={setDraft}
          onCommit={() => undefined}
        />
      );
    }
    render(<StandaloneKeyHarness />);
    fireEvent.change(screen.getByLabelText('Message name'), {
      target: { value: 'rule.r_name' },
    });
    const filled = screen.getByLabelText('Message name');
    fireEvent.blur(filled);
    expect(screen.getByLabelText('Message name').getAttribute('aria-invalid')).toBeNull();
    expect(document.querySelector('.axb-field__error')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add check' })).toHaveProperty('disabled', false);
  });

  it('keeps a whitespace-only standalone key uncommittable after blur', () => {
    function WhitespaceKeyHarness(): ReactElement {
      const [draft, setDraft] = useState<RuleTemplateDraft>(() =>
        defaultRuleTemplateDraft('check', CONTEXT),
      );
      return (
        <RuleBuilder
          value={draft}
          context={CONTEXT}
          onChange={setDraft}
          onCommit={() => undefined}
        />
      );
    }
    render(<WhitespaceKeyHarness />);
    fireEvent.change(screen.getByLabelText('Message name'), { target: { value: '   ' } });
    fireEvent.blur(screen.getByLabelText('Message name'));
    expect(screen.getByLabelText('Message name').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('button', { name: 'Add check' })).toHaveProperty('disabled', true);
  });

  it('localises the template description and per-template condition guidance', () => {
    const draft = defaultRuleTemplateDraft('block-submission', CONTEXT);
    render(
      <RuleBuilder
        id="new-rule"
        value={draft}
        context={CONTEXT}
        labels={{
          templateDescription: (template) => `Description de ${template.id}`,
          conditionHelp: { 'block-submission': 'La soumission est bloquee.' },
        }}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByText('Description de block-submission')).toBeDefined();
    const group = screen.getByRole('group', { name: 'Condition' });
    const describedBy = group.getAttribute('aria-describedby');
    expect(describedBy === null ? null : document.getElementById(describedBy)?.textContent).toBe(
      'La soumission est bloquee.',
    );
  });

  it('states the gate template and its guidance in the allowed-only-when direction', () => {
    const draft = defaultRuleTemplateDraft('block-submission', CONTEXT);
    render(
      <RuleBuilder id="new-rule" value={draft} context={CONTEXT} onChange={() => undefined} />,
    );
    expect(screen.getByRole('option', { name: 'Allow submission only when' })).toBeDefined();
    expect(screen.getByText('Submission is blocked unless this condition is true.')).toBeDefined();
    expect(
      screen.getByText(
        'Submission is allowed only when this condition is true. Submission is blocked while it is false.',
      ),
    ).toBeDefined();
  });
});

describe('touched-aware validation editor errors', () => {
  it('leaves a fresh value alone and marks it after blur', () => {
    const value = {
      fieldId: 'f_count',
      operator: 'greater_than' as const,
      operand: { kind: 'value' as const, text: '' },
    };
    const view = render(
      <ValidationEditor value={value} context={CONTEXT} onChange={() => undefined} />,
    );
    const input = screen.getByLabelText('Value');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    fireEvent.blur(input);
    expect(screen.getByLabelText('Value').getAttribute('aria-invalid')).toBe('true');
    view.rerender(
      <ValidationEditor
        value={{ ...value, operand: { kind: 'value', text: '2' } }}
        context={CONTEXT}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByLabelText('Value').getAttribute('aria-invalid')).toBeNull();
  });

  it('marks a literal the field cannot read after blur', () => {
    render(
      <ValidationEditor
        value={{
          fieldId: 'f_count',
          operator: 'greater_than',
          operand: { kind: 'value', text: 'two' },
        }}
        context={CONTEXT}
        onChange={() => undefined}
      />,
    );
    const input = screen.getByLabelText('Value');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    fireEvent.blur(input);
    expect(screen.getByLabelText('Value').getAttribute('aria-invalid')).toBe('true');
  });

  it('marks only the list item the field cannot read after blur', () => {
    render(
      <ValidationEditor
        value={{
          fieldId: 'f_count',
          operator: 'one_of',
          operand: { kind: 'list', items: ['2', 'two'] },
        }}
        context={CONTEXT}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByLabelText('Value 2').getAttribute('aria-invalid')).toBeNull();
    fireEvent.blur(screen.getByLabelText('Value 2'));
    expect(screen.getByLabelText('Value 2').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText('Value 1').getAttribute('aria-invalid')).toBeNull();
  });

  it('marks a later invalid list item even when an earlier item is also invalid', () => {
    render(
      <ValidationEditor
        value={{
          fieldId: 'f_count',
          operator: 'one_of',
          operand: { kind: 'list', items: ['one', 'two'] },
        }}
        context={CONTEXT}
        onChange={() => undefined}
      />,
    );
    fireEvent.blur(screen.getByLabelText('Value 2'));
    expect(screen.getByLabelText('Value 2').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText('Value 1').getAttribute('aria-invalid')).toBeNull();
  });

  it('does not move a blurred list item touch record to the next item after removal', () => {
    function ListHarness(): ReactElement {
      const [value, setValue] = useState<ValidationDraft>({
        fieldId: 'f_count',
        operator: 'one_of',
        operand: { kind: 'list', items: ['2', 'two'] },
      });
      return <ValidationEditor value={value} context={CONTEXT} onChange={setValue} />;
    }
    render(<ListHarness />);
    fireEvent.blur(screen.getByLabelText('Value 1'));
    expect(screen.getByLabelText('Value 1').getAttribute('aria-invalid')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove value 1' }));
    expect(screen.getByLabelText('Value 1')).toHaveProperty('value', 'two');
    expect(screen.getByLabelText('Value 1').getAttribute('aria-invalid')).toBeNull();
  });

  it('does not restore an old list item touch record after an operator round trip', () => {
    function OperatorHarness(): ReactElement {
      const [value, setValue] = useState<ValidationDraft>({
        fieldId: 'f_count',
        operator: 'one_of',
        operand: { kind: 'list', items: ['two'] },
      });
      return <ValidationEditor value={value} context={CONTEXT} onChange={setValue} />;
    }
    render(<OperatorHarness />);
    fireEvent.blur(screen.getByLabelText('Value 1'));
    expect(screen.getByLabelText('Value 1').getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(screen.getByLabelText('Is'), { target: { value: 'equals' } });
    fireEvent.change(screen.getByLabelText('Is'), { target: { value: 'one_of' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add another value' }));
    expect(screen.getByLabelText('Value 1').getAttribute('aria-invalid')).toBeNull();
  });

  it('does not restore a literal touch record after an operand mode round trip', () => {
    function ModeHarness(): ReactElement {
      const [value, setValue] = useState<ValidationDraft>({
        fieldId: 'f_count',
        operator: 'equals',
        operand: { kind: 'value', text: 'two' },
      });
      return <ValidationEditor value={value} context={CONTEXT} onChange={setValue} />;
    }
    render(<ModeHarness />);
    fireEvent.blur(screen.getByLabelText('Value'));
    expect(screen.getByLabelText('Value').getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(screen.getByLabelText('Compare with'), { target: { value: 'field' } });
    fireEvent.change(screen.getByLabelText('Compare with'), { target: { value: 'value' } });
    expect(screen.getByLabelText('Value')).toHaveProperty('value', '');
    expect(screen.getByLabelText('Value').getAttribute('aria-invalid')).toBeNull();
  });

  it('attributes an invalid between bound to that bound only', () => {
    render(
      <ValidationEditor
        value={{
          fieldId: 'f_count',
          operator: 'between',
          lower: { kind: 'value', text: '2' },
          upper: { kind: 'value', text: 'ten' },
        }}
        context={CONTEXT}
        onChange={() => undefined}
      />,
    );
    const lower = screen.getByLabelText('From');
    const upper = screen.getByLabelText('To');
    fireEvent.blur(lower);
    expect(lower.getAttribute('aria-invalid')).toBeNull();
    expect(upper.getAttribute('aria-invalid')).toBeNull();
    fireEvent.blur(upper);
    expect(upper.getAttribute('aria-invalid')).toBe('true');
    expect(lower.getAttribute('aria-invalid')).toBeNull();
  });

  it('marks the upper between bound when the lower bound is invalid too', () => {
    render(
      <ValidationEditor
        value={{
          fieldId: 'f_count',
          operator: 'between',
          lower: { kind: 'value', text: 'one' },
          upper: { kind: 'value', text: 'ten' },
        }}
        context={CONTEXT}
        onChange={() => undefined}
      />,
    );
    fireEvent.blur(screen.getByLabelText('To'));
    expect(screen.getByLabelText('To').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText('From').getAttribute('aria-invalid')).toBeNull();
  });

  it('marks a missing comparison field on its picker, not on the present subject', () => {
    render(
      <ValidationEditor
        value={{
          fieldId: 'f_name',
          operator: 'equals',
          operand: { kind: 'field', fieldId: 'f_gone' },
        }}
        context={CONTEXT}
        onChange={() => undefined}
      />,
    );
    const subject = screen.getByLabelText('Question');
    fireEvent.blur(subject);
    expect(subject.getAttribute('aria-invalid')).toBeNull();
    const picker = screen.getByRole('combobox', { name: 'Choose the question to compare with' });
    fireEvent.blur(picker);
    expect(picker.getAttribute('aria-invalid')).toBe('true');
    expect(subject.getAttribute('aria-invalid')).toBeNull();
  });

  it('marks the field select after blur when its question is gone', () => {
    render(
      <ValidationEditor
        value={{ fieldId: 'f_gone', operator: 'equals', operand: { kind: 'value', text: 'A' } }}
        context={CONTEXT}
        onChange={() => undefined}
      />,
    );
    const select = screen.getByLabelText('Question');
    expect(select.getAttribute('aria-invalid')).toBeNull();
    fireEvent.blur(select);
    expect(select.getAttribute('aria-invalid')).toBe('true');
  });

  it.each(['one_of', 'not_one_of'] as const)(
    'marks an empty %s list after the author leaves it, with a perceivable linked error',
    (operator) => {
      render(
        <ValidationEditor
          value={{ fieldId: 'f_count', operator, operand: { kind: 'list', items: [] } }}
          context={CONTEXT}
          onChange={() => undefined}
        />,
      );
      const add = screen.getByRole('button', { name: 'Add another value' });
      const errorId = add.getAttribute('aria-describedby');
      expect(errorId).not.toBeNull();
      expect(document.getElementById(errorId ?? '')?.className).toBe('axb-hint');
      expect(document.querySelector('.axb-field__error')).toBeNull();
      expect(document.querySelector('.axb-list-editor')?.getAttribute('aria-invalid')).toBeNull();

      fireEvent.blur(add);
      const error = document.getElementById(errorId ?? '');
      expect(error?.className).toBe('axb-field__error');
      expect(error?.textContent).toBe('Add at least one value.');
      expect(add.getAttribute('aria-describedby')).toBe(errorId);
      expect(document.querySelector('.axb-list-editor')?.getAttribute('aria-invalid')).toBeNull();
    },
  );

  it('clears the empty-list error and description after the author adds a value', () => {
    function ListHarness(): ReactElement {
      const [value, setValue] = useState<ValidationDraft>({
        fieldId: 'f_count',
        operator: 'one_of',
        operand: { kind: 'list', items: [] },
      });
      return <ValidationEditor value={value} context={CONTEXT} onChange={setValue} />;
    }
    render(<ListHarness />);
    const add = screen.getByRole('button', { name: 'Add another value' });
    const errorId = add.getAttribute('aria-describedby');
    fireEvent.blur(add);
    expect(document.getElementById(errorId ?? '')?.className).toBe('axb-field__error');

    fireEvent.click(add);
    expect(screen.getByLabelText('Value 1')).toHaveProperty('value', '');
    expect(add.getAttribute('aria-describedby')).toBeNull();
    expect(document.getElementById(errorId ?? '')).toBeNull();
    expect(document.querySelector('.axb-field__error')).toBeNull();
  });
});

describe('the accessible-name sweep', () => {
  it('fails a control when any aria-labelledby token names no element', () => {
    const { container } = render(
      <>
        <span id="present-name">Message</span>
        <input aria-labelledby="present-name no-such-name" />
      </>,
    );
    expect(() => expectAllControlsNamed(container)).toThrow();
  });

  it('fails a control when any aria-labelledby token names an element with no text', () => {
    const { container } = render(
      <>
        <span id="present-name">Message</span>
        <span id="nameless-heading"> </span>
        <input aria-labelledby="present-name nameless-heading" />
      </>,
    );
    expect(() => expectAllControlsNamed(container)).toThrow();
  });

  it('accepts a control whose whitespace-separated aria-labelledby tokens all resolve to text', () => {
    const { container } = render(
      <>
        <span id="name-first">Message</span>
        <span id="name-second">name</span>
        <input aria-labelledby="name-first   name-second" />
      </>,
    );
    expect(() => expectAllControlsNamed(container)).not.toThrow();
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
