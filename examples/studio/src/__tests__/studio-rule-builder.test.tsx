// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import {
  DEFAULT_RULE_BUILDER_LABELS,
  RULE_TEMPLATES,
  RuleBuilder,
} from '@azx-pbc/axiom-form-builder';
import type { RuleContext, RuleTemplateDraft } from '@azx-pbc/axiom-form-builder';
import { App } from '../App.js';
import { studioCopy } from '../copy.js';
import { reconcileRuleDraft } from '../panels/RulesPanel.js';
import { replaceSourceEditorText, sourceEditorText } from './support/source-editor.js';

/**
 * The Studio's rule builder, in the host that actually mounts it.
 *
 * The package's own test proves the control commits into a host-shaped wrapper. This case mounts
 * the real page instead: the quote template supplies a table with a total column, the template is
 * chosen through the builder's own select, and the column is changed through the inspector-sized
 * builder. It is the layer where a host can pass a different context or recompute the draft and
 * snap the select back.
 *
 * The message field is the host's: the builder renders it for every template that can raise a
 * message and hides it for one that cannot. These cases hold both the visibility rule and what a
 * commit writes, because an optional message left empty must leave no key and no catalogue entry.
 */

afterEach(cleanup);

// The studio autosaves to the real localStorage; a case's edits must not reopen in the next.
beforeEach(() => {
  globalThis.localStorage.clear();
});

function openQuote(): void {
  render(<App />);
  fireEvent.click(document.querySelector('[data-template="quote_lines"]') as Element);
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Checks' }));
}

/** The draft as the source editor holds it, which is the document the store applied. */
function draft(): AuthoringDocument {
  const read = readDocument(JSON.parse(sourceEditorText()));
  if (!read.ok) throw new Error(`the draft is not readable: ${read.refusal.code}`);
  return read.document;
}

function builder(): HTMLElement {
  const element = document.querySelector('[data-rule-builder]');
  if (element === null) throw new Error('the rule builder is not mounted');
  return element as HTMLElement;
}

/** A rule as the source door holds it, in the one shape the gate cases rewrite. */
interface SourceRule {
  ruleId: string;
  expr: string;
  gate?: { items: Record<string, unknown>[] };
}

/** A rule that states a gate, so its items and their sentences can be corrected in place. */
type SourceGate = SourceRule & {
  gate: {
    items: Record<string, unknown>[];
    hard?: boolean;
    activeWhen?: string;
    onReadOnlyError?: string;
  };
};

interface SourceDocument {
  rules: SourceRule[];
  messages: Record<string, Record<string, string>>;
}

function isRequestGate(rule: SourceRule): rule is SourceGate {
  return rule.ruleId === 'r_approval' && rule.gate !== undefined;
}

/** The request fixture's gate, which every gate case rewrites. */
function gateOf(authored: SourceDocument): SourceGate {
  const gate = authored.rules.find(isRequestGate);
  if (gate === undefined) throw new Error('the fixture gate is not readable');
  return gate;
}

function chooseTemplate(template: string): void {
  fireEvent.change(document.querySelector('#new-rule-template') as Element, {
    target: { value: template },
  });
}

function writeMessage(text: string): void {
  fireEvent.change(document.querySelector('#new-rule-message') as Element, {
    target: { value: text },
  });
}

function commit(): void {
  fireEvent.click(within(builder()).getByRole('button', { name: /^Add check$/ }));
}

describe('the host rule builder', () => {
  it('commits the chosen column and emits the summed expression', () => {
    openQuote();

    chooseTemplate('calculate-total');
    // A total raises no message, so the host's message field is not part of this draft.
    expect(document.querySelector('#new-rule-message')).toBeNull();

    fireEvent.change(within(builder()).getByRole('combobox', { name: 'Question to total' }), {
      target: { value: 'f_total' },
    });
    fireEvent.change(within(builder()).getByRole('combobox', { name: 'Table' }), {
      target: { value: 'f_lines' },
    });

    const column = within(builder()).getByRole('combobox', { name: 'Column' });
    expect([...column.querySelectorAll('option')].map((option) => option.textContent)).toContain(
      'Line total',
    );
    fireEvent.change(column, { target: { value: 'f_line_total' } });
    expect(column).toHaveProperty('value', 'f_line_total');

    const add = within(builder()).getByRole('button', { name: /^Add check$/ });
    expect(add).toHaveProperty('disabled', false);
    fireEvent.click(add);

    const list = document.querySelector('[data-rule-list]');
    expect(list?.textContent).toContain('sum');
    expect(list?.textContent).toContain('Line total');
  });

  it('renders the message field for a template that raises one and removes it otherwise', () => {
    openQuote();

    chooseTemplate('check');
    // The check template owns the only value editor. The retired standalone editor must not
    // survive beside it and compete for the author's message.
    expect(document.querySelectorAll('.axb-validation')).toHaveLength(1);
    const field = document.querySelector<HTMLInputElement>('#new-rule-message');
    expect(field).not.toBeNull();
    expect(field?.getAttribute('aria-required')).toBe('true');

    chooseTemplate('calculate-total');
    expect(document.querySelector('#new-rule-message')).toBeNull();

    // `require` treats the message as optional, so the field is there without being required.
    chooseTemplate('require');
    expect(document.querySelector('#new-rule-message')?.getAttribute('aria-required')).toBeNull();
  });

  it('clears the message when the draft moves to a template that cannot raise one', () => {
    openQuote();
    chooseTemplate('require');
    writeMessage('A quantity is required.');

    chooseTemplate('calculate-total');
    chooseTemplate('require');

    expect(document.querySelector<HTMLInputElement>('#new-rule-message')?.value).toBe('');
  });

  it('commits an empty optional message with no message key and no catalogue entry', () => {
    openQuote();
    chooseTemplate('require');

    commit();

    const rule = draft().rules?.at(-1);
    expect(rule?.kind).toBe('required');
    expect(rule?.messageKey).toBeUndefined();
    expect(draft().messages[`rule.${String(rule?.ruleId)}`]).toBeUndefined();
  });

  it('treats a whitespace-only optional message as no message at all', () => {
    openQuote();
    chooseTemplate('require');
    writeMessage('   ');

    commit();

    const rule = draft().rules?.at(-1);
    expect(rule?.kind).toBe('required');
    expect(rule?.messageKey).toBeUndefined();
    expect(draft().messages[`rule.${String(rule?.ruleId)}`]).toBeUndefined();
  });

  it('persists a non-empty optional message as its trimmed text', () => {
    openQuote();
    chooseTemplate('require');
    writeMessage('  A quantity is required.  ');

    commit();

    const rule = draft().rules?.at(-1);
    expect(rule?.kind).toBe('required');
    expect(rule?.messageKey).toBe(`rule.${String(rule?.ruleId)}`);
    expect(draft().messages[`rule.${String(rule?.ruleId)}`]?.['en']).toBe(
      'A quantity is required.',
    );
  });

  it('returns focus to the template select and announces the check it added', () => {
    openQuote();
    chooseTemplate('require');

    commit();

    expect(document.activeElement).toBe(document.querySelector('#new-rule-template'));
    expect(document.querySelector('[data-announcement]')?.textContent).toContain('Check added');
  });

  it('adds repeated unnamed checks of one kind with distinct rule ids', () => {
    openQuote();
    chooseTemplate('require');
    const initialCount = draft().rules?.length ?? 0;

    commit();
    const firstAnnouncement = document.querySelector('[data-announcement] span');
    commit();
    const secondAnnouncement = document.querySelector('[data-announcement] span');

    const added = (draft().rules ?? []).slice(initialCount);
    expect(added).toHaveLength(2);
    expect(new Set(added.map((rule) => rule.ruleId)).size).toBe(2);
    // Two discrete commits are two outcomes. Replacing the live-region child is what makes the
    // second identical sentence an announcement rather than a no-op behind the same DOM node.
    expect(secondAnnouncement).not.toBe(firstAnnouncement);
  });

  it('keeps a refused duplicate draft intact so the author can repair it', () => {
    openQuote();
    chooseTemplate('require');
    const ruleId = document.querySelector<HTMLInputElement>('#new-rule-rule-id');
    if (ruleId === null) throw new Error('the check name field is not mounted');
    fireEvent.change(ruleId, { target: { value: 'r_duplicate' } });
    writeMessage('The first message.');
    commit();

    fireEvent.change(document.querySelector('#new-rule-rule-id') as Element, {
      target: { value: 'r_duplicate' },
    });
    writeMessage('The replacement message.');
    commit();

    expect(document.querySelector('[data-refusal-code]')?.getAttribute('data-refusal-code')).toBe(
      'DUPLICATE_ID',
    );
    expect(document.querySelector<HTMLInputElement>('#new-rule-rule-id')?.value).toBe(
      'r_duplicate',
    );
    expect(document.querySelector<HTMLInputElement>('#new-rule-message')?.value).toBe(
      'The replacement message.',
    );
    expect(draft().messages['rule.r_duplicate']?.['en']).toBe('The first message.');
  });
});

/**
 * The whole Checks page in Spanish, in the page that mounts it.
 *
 * The package ships English defaults for every control it owns. A host that carries four
 * languages passes its own catalogue for each of them, and the failure this case exists for is a
 * partial one: a builder whose commit reads "Add check" on a Spanish page because nobody passed
 * the key. So every assertion below reads a control the author actually operates.
 */
describe('the Checks page in Spanish', () => {
  /** Opens the four-language survey and moves the page to Spanish's Checks tab. */
  function openSpanishChecks(): void {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Feedback survey (4 languages)' }));
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preview' }), { button: 0 });
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Language' })).getByText('es'));
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Comprobaciones' }), { button: 0 });
  }

  it('states the builder’s own chrome in Spanish', () => {
    openSpanishChecks();
    const copy = studioCopy('es').ruleSurfaces;
    const scope = within(builder());

    expect(scope.getByLabelText(copy.builder.ruleId)).toBeDefined();
    expect(scope.getByLabelText(copy.builder.message)).toBeDefined();
    expect(scope.getByRole('button', { name: copy.builder.commit })).toBeDefined();
    expect(scope.getByText(copy.builder.ready)).toBeDefined();

    // The template select is the builder's own vocabulary, in the page's language.
    const template = document.querySelector('#new-rule-template') as HTMLSelectElement;
    const options = [...template.querySelectorAll('option')].map((option) => option.textContent);
    const check = RULE_TEMPLATES.find((entry) => entry.id === 'check');
    if (check === undefined) throw new Error('the package declares no check template');
    expect(options).toContain(copy.builder.templateLabel(check));
    // The chosen template is the one the page opened with, and its sentence is the page's.
    const opened = RULE_TEMPLATES.find((entry) => entry.id === 'require');
    if (opened === undefined) throw new Error('the package declares no require template');
    expect(scope.getByText(copy.builder.templateDescription(opened))).toBeDefined();

    // None of the package's English default sentences survived the pass: the checkout page reads
    // as one language, not as a translation with the original showing through.
    const english = [
      DEFAULT_RULE_BUILDER_LABELS.messageHelp,
      DEFAULT_RULE_BUILDER_LABELS.messagePreview,
      DEFAULT_RULE_BUILDER_LABELS.ruleIdHelp,
      DEFAULT_RULE_BUILDER_LABELS.problemsLabel,
      DEFAULT_RULE_BUILDER_LABELS.commit,
    ];
    const page = document.querySelector('#studio-section-rules')?.textContent ?? '';
    for (const sentence of english) {
      expect(page, `the Checks page still reads "${sentence}"`).not.toContain(sentence);
    }
  });

  it('states the nested condition editor and its guidance in Spanish', () => {
    openSpanishChecks();
    const copy = studioCopy('es').ruleSurfaces;
    const scope = within(builder());

    fireEvent.click(scope.getByLabelText(copy.builder.condition));

    const condition = scope.getByRole('group', { name: copy.condition.condition });
    const mode = within(condition).getByLabelText(copy.condition.mode) as HTMLSelectElement;
    expect([...mode.options].map((option) => option.textContent)).toEqual([
      copy.condition.predicateMode,
      copy.condition.andMode,
      copy.condition.orMode,
      copy.condition.notMode,
    ]);
    const help = copy.builder.conditionHelp.require;
    if (help === undefined) throw new Error('the require template has no condition guidance');
    expect(within(condition).getByText(help)).toBeDefined();
  });

  it('states the validation controls, the operator vocabulary and the reference picker in Spanish', () => {
    openSpanishChecks();
    const copy = studioCopy('es').ruleSurfaces;
    chooseTemplate('check');
    const scope = within(builder());

    expect(scope.getByLabelText(copy.validation.field)).toBeDefined();
    const operator = scope.getByLabelText(copy.validation.operator) as HTMLSelectElement;
    const labels = [...operator.querySelectorAll('option')].map((option) => option.textContent);
    expect(labels).toContain(copy.validation.operators.is_empty);
    expect(labels).toContain(copy.validation.operators.equals);
    expect(labels).not.toContain('is empty');

    // A comparison takes an operand, and a field operand replaces the typed value with the
    // reference picker: the one control that names another question by its label.
    fireEvent.change(operator, { target: { value: 'equals' } });
    fireEvent.change(within(builder()).getByLabelText(copy.validation.operandMode), {
      target: { value: 'field' },
    });
    const picker = within(builder());
    const search = picker.getByRole('combobox', { name: copy.validation.chooseField });
    expect(search.getAttribute('placeholder')).toBe(copy.referencePicker.placeholder);
    expect(picker.queryByPlaceholderText('Search questions')).toBeNull();
    fireEvent.change(search, { target: { value: 'no-such-question' } });
    expect(picker.getByText(copy.referencePicker.noResults)).toBeDefined();
  });

  it('states the check list’s sentence, status and kind in Spanish', () => {
    openSpanishChecks();
    const copy = studioCopy('es').ruleSurfaces;
    const item = document.querySelector('[data-rule="r_score_in_range"]');
    expect(item).not.toBeNull();
    const scope = item as HTMLElement;

    // The fixture's score check reads as a sentence in the page's language, and its badge is the
    // list's own word for the verdict the preview holds.
    expect(scope.querySelector('.axb-rule-list__sentence')?.textContent).toContain(
      copy.sentence.operator.greater_or_equal,
    );
    expect(scope.querySelector('.axb-badge')?.textContent).toBe(copy.list.status['not-answered']);

    // The check's kind is behind the list's own disclosure, which is where a developer looks.
    const advanced = scope.querySelector('details');
    if (advanced === null) throw new Error('the check list has no disclosure');
    advanced.open = true;
    expect(scope.querySelector('.axb-rule-list__kind')?.textContent).toBe(copy.list.kind.validate);

    const sentence = scope.querySelector('.axb-rule-list__sentence')?.textContent ?? '';
    const remove = within(scope).getByRole('button', { name: copy.list.remove(sentence) });
    expect(remove.textContent).toBe(copy.list.removeText);
  });

  it.each(['es', 'pt', 'fr'] as const)(
    'localises severity and formula override controls in %s with no English defaults',
    (locale) => {
      render(<App />);
      fireEvent.click(screen.getByRole('button', { name: 'Feedback survey (4 languages)' }));
      fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preview' }), { button: 0 });
      fireEvent.click(
        within(screen.getByRole('navigation', { name: 'Language' })).getByText(locale),
      );
      const fullCopy = studioCopy(locale);
      fireEvent.mouseDown(screen.getByRole('tab', { name: fullCopy.section.rules }), { button: 0 });

      const copy = fullCopy.ruleSurfaces.builder;
      const scope = within(builder());

      chooseTemplate('check');
      const severity = scope.getByRole('combobox', {
        name: copy.severity,
      }) as HTMLSelectElement;
      const severityOptions = [...severity.options].map((option) => option.textContent);
      expect(severityOptions).toEqual([copy.severityBlock, copy.severityWarn, copy.severityInfo]);
      for (const english of ['Block submission', 'Warn', 'Info']) {
        expect(severityOptions, `severity options in ${locale} leaked "${english}"`).not.toContain(
          english,
        );
      }
      expect(scope.queryByLabelText('Severity')).toBeNull();

      chooseTemplate('calculate-formula');
      const override = scope.getByRole('combobox', {
        name: copy.overrideField,
      }) as HTMLSelectElement;
      expect(override.options[0]?.textContent).toBe(copy.noOverrideField);
      expect(override.options[0]?.textContent).not.toBe('None (always calculated)');
      expect(scope.queryByLabelText('Override question (optional)')).toBeNull();
    },
  );
});

/**
 * Editing a check that already exists, in the page that mounts the list.
 *
 * Deleting a check and writing it again to change a threshold or a sentence loses its identity
 * and its evidence, so the list's Edit action loads the declaration into one inline panel. The
 * cases hold what a save writes, what a cancel leaves alone, and that the sentence an author
 * corrects is the one the preview announces.
 */
describe('editing a declared check', () => {
  /** The English fixture whose quantity check is easy to fail from the preview. */
  function openRequest(): void {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Multi-column request' }));
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Checks' }));
  }

  function editButton(ruleId: string): HTMLElement {
    const item = document.querySelector(`[data-rule="${ruleId}"]`);
    if (item === null) throw new Error(`no ${ruleId} row`);
    return within(item as HTMLElement).getByRole('button', { name: /^Edit / });
  }

  /**
   * Opens the request fixture with a document the case states, written through the source door.
   *
   * The shipped fixture has one gate, so a second item or a gate condition the row hides can only
   * arrive the way an imported document brings one: as source the host applies.
   */
  async function openRequestWithSource(change: (text: string) => string): Promise<void> {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Multi-column request' }));
    fireEvent.mouseDown(screen.getByRole('tab', { name: /^(Source|Code)$/u }));
    await replaceSourceEditorText(change(sourceEditorText()));
    fireEvent.click(screen.getByRole('button', { name: 'Apply changes' }));
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Checks' }));
  }

  it('writes a corrected message and the preview announces it', () => {
    openRequest();
    fireEvent.click(editButton('r_quantity_positive'));

    const message = document.querySelector<HTMLInputElement>('#edit-rule-message');
    if (message === null) throw new Error('the message control is not mounted');
    expect(message.value).toBe('The quantity must be at least one.');
    fireEvent.change(message, { target: { value: 'Enter a quantity of at least one.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(document.querySelector('[data-rule="r_quantity_positive"]')?.textContent).toContain(
      'Enter a quantity of at least one.',
    );
    // The edit closes and the focus returns to the list the author was reading.
    expect(document.querySelector('#edit-rule-message')).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('[data-rule-list]'));

    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preview' }));
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '0' } });
    expect(
      within(screen.getByRole('alert')).getByText('Enter a quantity of at least one.'),
    ).toBeDefined();
  });

  it('writes a corrected condition into the stored expression', () => {
    openRequest();
    fireEvent.click(editButton('r_quantity_positive'));
    fireEvent.change(document.querySelector('#edit-rule-condition') as Element, {
      target: { value: 'f_quantity >= 5' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(draft().rules?.find((rule) => rule.ruleId === 'r_quantity_positive')?.expr).toBe(
      'f_quantity >= 5',
    );
  });

  it('writes the condition a gate row displays, not only its wrapper expression', () => {
    openRequest();
    const row = document.querySelector('[data-rule="r_approval"]');
    expect(row?.textContent).toContain('f_budget <= 1000');
    fireEvent.click(editButton('r_approval'));
    fireEvent.change(document.querySelector('#edit-rule-condition') as Element, {
      target: { value: 'f_budget <= 2000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    const gate = draft().rules?.find((rule) => rule.ruleId === 'r_approval');
    expect(gate?.gate?.items[0]?.expr).toBe('f_budget <= 2000');
    // The rule's own condition decides the gate as well, so a correction that moved the item and
    // left the wrapper at the old threshold would change the row and nothing else.
    expect(gate?.expr).toContain('f_budget <= 2000');
    expect(row?.textContent).toContain('f_budget <= 2000');
  });

  it('evaluates a corrected gate condition, not only the one the row repeated', () => {
    openRequest();
    fireEvent.click(editButton('r_approval'));
    fireEvent.change(document.querySelector('#edit-rule-condition') as Element, {
      target: { value: 'f_budget <= 2000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preview' }));
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('Requested budget'), { target: { value: '1500' } });

    // A budget the corrected condition allows: the gate has to agree with the row it just painted.
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('edits each condition a two-item gate states, with the sentence that condition raises', async () => {
    // A second item, written the way an imported document states one: the gate's own condition is
    // the conjunction of its items, so both are the gate's conditions and neither is plumbing.
    await openRequestWithSource((text) => {
      const authored = JSON.parse(text) as SourceDocument;
      const gate = gateOf(authored);
      gate.expr = 'f_budget <= 1000 and len(f_approval_note) > 0';
      gate.gate.items.push({
        itemId: 'i_note',
        expr: 'len(f_approval_note) > 0',
        messageKey: 'gate.i_note',
      });
      authored.messages['gate.i_note'] = { en: 'An approval note is required.' };
      return JSON.stringify(authored);
    });

    fireEvent.click(editButton('r_approval'));
    expect(document.querySelectorAll('[data-edit-item]')).toHaveLength(2);
    const noteMessage = document.querySelector<HTMLInputElement>('#edit-rule-item-message-i_note');
    if (noteMessage === null) throw new Error('the second item has no message field');
    expect(noteMessage.value).toBe('An approval note is required.');
    fireEvent.change(noteMessage, { target: { value: 'Give the approver a note.' } });
    fireEvent.change(document.querySelector('#edit-rule-condition-i_note') as Element, {
      target: { value: 'len(f_approval_note) > 5' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    const stored = draft().rules?.find((rule) => rule.ruleId === 'r_approval');
    expect(stored?.gate?.items.map((item) => item.expr)).toEqual([
      'f_budget <= 1000',
      'len(f_approval_note) > 5',
    ]);
    // The unmoved item and the rule's own condition stay as they were, statement for statement.
    expect(stored?.gate?.items[0]?.messageKey).toBe('gate.i_budget');
    expect(stored?.expr).toContain('f_budget <= 1000');
    expect(stored?.expr).toContain('len(f_approval_note) > 5');
    expect(draft().messages['gate.i_note']?.['en']).toBe('Give the approver a note.');
    expect(draft().messages['gate.i_budget']?.['en']).toBe(
      'The requested budget is above the approval threshold.',
    );

    // Reopening the panel shows the gate it now stores: its own condition is still the items'
    // conjunction, so the author is not given a second place to state the same two conditions.
    fireEvent.click(editButton('r_approval'));
    expect(document.querySelectorAll('[data-edit-item]')).toHaveLength(2);
    expect(document.querySelector('#edit-rule-condition')).toBeNull();
  });

  it('preserves gate policies and message arguments when an item condition moves', async () => {
    await openRequestWithSource((text) => {
      const authored = JSON.parse(text) as SourceDocument;
      const gate = gateOf(authored);
      gate.gate.hard = false;
      gate.gate.activeWhen = 'f_quantity > 0';
      gate.gate.onReadOnlyError = 'warn';
      const item = gate.gate.items[0];
      if (item === undefined) throw new Error('the fixture gate has no item');
      item['params'] = { budget: 'f_budget' };
      item['withheldMessageKey'] = 'gate.i_budget.withheld';
      authored.messages['gate.i_budget'] = {
        en: 'The requested budget {budget} needs approval.',
        es: 'El presupuesto {budget} necesita aprobación.',
      };
      authored.messages['gate.i_budget.withheld'] = {
        en: 'The requested budget is withheld.',
        es: 'El presupuesto solicitado está oculto.',
      };
      return JSON.stringify(authored);
    });

    fireEvent.click(editButton('r_approval'));
    fireEvent.change(document.querySelector('#edit-rule-condition') as Element, {
      target: { value: 'f_budget <= 2000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    const stored = draft().rules?.find((rule) => rule.ruleId === 'r_approval');
    expect(stored?.gate).toEqual({
      hard: false,
      activeWhen: 'f_quantity > 0',
      onReadOnlyError: 'warn',
      items: [
        {
          itemId: 'i_budget',
          expr: 'f_budget <= 2000',
          messageKey: 'gate.i_budget',
          params: { budget: 'f_budget' },
          withheldMessageKey: 'gate.i_budget.withheld',
        },
      ],
    });
    // The sentence the alternate names is still the one the item reads when the argument is withheld.
    expect(draft().messages['gate.i_budget.withheld']).toEqual({
      en: 'The requested budget is withheld.',
      es: 'El presupuesto solicitado está oculto.',
    });
  });

  it('does not confuse whitespace inside a gate string literal with formatting', async () => {
    await openRequestWithSource((text) => {
      const authored = JSON.parse(text) as SourceDocument;
      const gate = gateOf(authored);
      const item = gate.gate.items[0];
      if (item === undefined) throw new Error('the fixture gate has no item');
      gate.expr = 'f_request_title == "urgentrequest"';
      item['expr'] = 'f_request_title == "urgent request"';
      return JSON.stringify(authored);
    });

    fireEvent.click(editButton('r_approval'));
    const own = document.querySelector<HTMLTextAreaElement>('#edit-rule-condition');
    // These expressions differ in the value they compare, not merely in their formatting.
    expect(own?.value).toBe('f_request_title == "urgentrequest"');
    fireEvent.change(document.querySelector('#edit-rule-condition-i_budget') as Element, {
      target: { value: 'f_request_title == "other request"' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    const stored = draft().rules?.find((rule) => rule.ruleId === 'r_approval');
    expect(stored?.expr).toBe('f_request_title == "urgentrequest"');
    expect(stored?.gate?.items[0]?.expr).toBe('f_request_title == "other request"');
  });

  it('keeps a gate condition the row does not display when an item is corrected', async () => {
    // A gate whose own expression states something its item does not: the row's sentence names the
    // budget, and a correction of that item must not drop the note requirement with it.
    await openRequestWithSource((text) => {
      const authored = JSON.parse(text) as SourceDocument;
      gateOf(authored).expr = 'len(f_approval_note) > 0 and f_budget <= 1000';
      return JSON.stringify(authored);
    });

    fireEvent.click(editButton('r_approval'));
    const own = document.querySelector<HTMLTextAreaElement>('#edit-rule-condition');
    if (own === null) throw new Error('the gate condition the row hides has no field');
    expect(own.value).toBe('len(f_approval_note) > 0 and f_budget <= 1000');
    fireEvent.change(document.querySelector('#edit-rule-condition-i_budget') as Element, {
      target: { value: 'f_budget <= 2000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    const stored = draft().rules?.find((rule) => rule.ruleId === 'r_approval');
    expect(stored?.gate?.items[0]?.expr).toBe('f_budget <= 2000');
    expect(stored?.expr).toContain('len(f_approval_note) > 0');
  });

  it('writes a corrected gate item message and the preview announces it', () => {
    openRequest();
    fireEvent.click(editButton('r_approval'));
    const message = document.querySelector<HTMLInputElement>('#edit-rule-item-message-i_budget');
    if (message === null) throw new Error('the gate item message is not mounted');
    expect(message.value).toBe('The requested budget is above the approval threshold.');
    fireEvent.change(message, { target: { value: 'Spend no more than 2000 without approval.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(draft().messages['gate.i_budget']?.['en']).toBe(
      'Spend no more than 2000 without approval.',
    );
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preview' }));
    fireEvent.change(screen.getByLabelText('Requested budget'), { target: { value: '2500' } });
    expect(
      within(screen.getByRole('alert')).getByText('Spend no more than 2000 without approval.'),
    ).toBeDefined();
  });

  it('keeps the panel open with a repair when the condition does not parse', () => {
    openRequest();
    fireEvent.click(editButton('r_quantity_positive'));
    fireEvent.change(document.querySelector('#edit-rule-condition') as Element, {
      target: { value: 'f_quantity >=' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByText('This condition is not written correctly.')).toBeDefined();
    expect(document.querySelector('#edit-rule-condition')).not.toBeNull();
    expect(draft().rules?.find((rule) => rule.ruleId === 'r_quantity_positive')?.expr).toBe(
      'f_quantity >= 1',
    );
  });

  it('keeps an in-progress edit when removing a published check is refused', () => {
    openRequest();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Settings' }), {
      pointerType: 'mouse',
      button: 0,
    });
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /published version/u }));
    fireEvent.click(editButton('r_quantity_positive'));
    fireEvent.change(document.querySelector('#edit-rule-message') as Element, {
      target: { value: 'This correction is still being edited.' },
    });
    const item = document.querySelector('[data-rule="r_quantity_positive"]');
    if (item === null) throw new Error('the quantity check is not mounted');

    fireEvent.click(within(item as HTMLElement).getByRole('button', { name: /^Remove / }));

    expect(document.querySelector('[data-refusal-code]')?.getAttribute('data-refusal-code')).toBe(
      'PUBLISHED_FIELD',
    );
    expect(document.querySelector<HTMLInputElement>('#edit-rule-message')?.value).toBe(
      'This correction is still being edited.',
    );
    expect(document.querySelector('[data-rule="r_quantity_positive"]')).not.toBeNull();
  });

  it('leaves the check untouched when the author cancels', () => {
    openRequest();
    fireEvent.click(editButton('r_quantity_positive'));
    fireEvent.change(document.querySelector('#edit-rule-message') as Element, {
      target: { value: 'This text is abandoned.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(document.querySelector('#edit-rule-message')).toBeNull();
    expect(document.querySelector('[data-rule="r_quantity_positive"]')?.textContent).not.toContain(
      'This text is abandoned.',
    );
    expect(document.querySelector('[data-rule="r_quantity_positive"]')?.textContent).toContain(
      'The quantity must be at least one.',
    );
  });

  it('undoes a document edit via keyboard shortcut while a select element has focus', () => {
    openRequest();
    fireEvent.click(editButton('r_quantity_positive'));
    const severity = document.querySelector<HTMLSelectElement>('#edit-rule-severity');
    expect(severity).not.toBeNull();
    fireEvent.change(severity as HTMLSelectElement, { target: { value: 'warn' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(draft().rules?.find((rule) => rule.ruleId === 'r_quantity_positive')?.severity).toBe(
      'warn',
    );

    const templateSelect = document.querySelector<HTMLSelectElement>('#new-rule-template');
    expect(templateSelect).not.toBeNull();
    templateSelect?.focus();
    expect(document.activeElement).toBe(templateSelect);

    fireEvent.keyDown(templateSelect as HTMLSelectElement, { key: 'z', ctrlKey: true });
    expect(draft().rules?.find((rule) => rule.ruleId === 'r_quantity_positive')?.severity).toBe(
      'block',
    );
  });
});

describe('reconcileRuleDraft across all template arms and stale targets', () => {
  const LIVE_CONTEXT: RuleContext = {
    fields: [
      { fieldId: 'f_retired', label: 'Retired', primitive: 'string', deprecated: true },
      { fieldId: 'f_name', label: 'Name', primitive: 'string' },
      { fieldId: 'f_count', label: 'Count', primitive: 'integer' },
      { fieldId: 'f_flag', label: 'Flag', primitive: 'boolean' },
      { fieldId: 'f_backup', label: 'Backup', primitive: 'integer' },
      {
        fieldId: 'f_lines',
        label: 'Lines',
        primitive: 'array',
        columns: [
          { fieldId: 'c_item', label: 'Item', primitive: 'string' },
          { fieldId: 'c_qty', label: 'Qty', primitive: 'integer' },
        ],
      },
    ],
    sections: [
      { sectionId: 's_empty', label: 'Empty', fieldIds: [] },
      { sectionId: 's_live', label: 'Live', fieldIds: ['f_name', 'f_count'] },
    ],
    tables: [
      {
        tableId: 't_rates',
        label: 'Rates',
        kind: 'decision_table',
        binding: 'data',
        columns: [
          { columnId: 'name', label: 'Name', primitive: 'string', role: 'key' },
          { columnId: 'rate', label: 'Rate', primitive: 'decimal', role: 'output' },
        ],
      },
    ],
  };

  it.each<{ readonly name: string; readonly stale: RuleTemplateDraft }>([
    {
      name: 'require with retired target and stale condition operand',
      stale: {
        template: 'require',
        fieldId: 'f_retired',
        condition: {
          kind: 'predicate',
          predicate: {
            fieldId: 'f_name',
            operator: 'equals',
            operand: { kind: 'field', fieldId: 'f_deleted' },
          },
        },
      },
    },
    {
      name: 'show-hide with emptied section and stale between operand',
      stale: {
        template: 'show-hide',
        mode: 'show',
        target: { kind: 'section', sectionId: 's_empty' },
        condition: {
          kind: 'predicate',
          predicate: {
            fieldId: 'f_count',
            operator: 'between',
            lower: { kind: 'field', fieldId: 'f_deleted' },
            upper: { kind: 'value', text: '10' },
          },
        },
      },
    },
    {
      name: 'calculate-total with deleted target, table, and column',
      stale: {
        template: 'calculate-total',
        fieldId: 'f_deleted',
        tableFieldId: 'f_deleted_table',
        columnFieldId: 'c_deleted',
      },
    },
    {
      name: 'calculate-count with deleted target and stale row predicate',
      stale: {
        template: 'calculate-count',
        fieldId: 'f_deleted',
        tableFieldId: 'f_lines',
        condition: {
          kind: 'predicate',
          predicate: { fieldId: 'c_deleted', operator: 'is_not_empty' },
        },
      },
    },
    {
      name: 'calculate-any with deleted table',
      stale: {
        template: 'calculate-any',
        fieldId: 'f_flag',
        tableFieldId: 'f_deleted_table',
        condition: {
          kind: 'predicate',
          predicate: { fieldId: 'c_deleted', operator: 'is_not_empty' },
        },
      },
    },
    {
      name: 'calculate-all with deleted target',
      stale: {
        template: 'calculate-all',
        fieldId: 'f_deleted',
        tableFieldId: 'f_lines',
        condition: {
          kind: 'predicate',
          predicate: { fieldId: 'c_item', operator: 'is_not_empty' },
        },
      },
    },
    {
      name: 'calculate-formula with retired target and deleted overrideFieldId',
      stale: {
        template: 'calculate-formula',
        fieldId: 'f_retired',
        overrideFieldId: 'f_deleted',
        source: '10',
      },
    },
    {
      name: 'check with stale table operand',
      stale: {
        template: 'check',
        messageKey: 'rule.check',
        validation: {
          fieldId: 'f_name',
          operator: 'one_of',
          operand: { kind: 'table', tableId: 't_deleted' },
        },
      },
    },
    {
      name: 'no-duplicate with deleted column',
      stale: {
        template: 'no-duplicate',
        messageKey: 'rule.unique',
        tableFieldId: 'f_lines',
        columnFieldId: 'c_deleted',
      },
    },
    {
      name: 'block-submission with stale nested condition operand',
      stale: {
        template: 'block-submission',
        messageKey: 'rule.gate',
        hard: true,
        condition: {
          kind: 'not',
          operand: {
            kind: 'predicate',
            predicate: {
              fieldId: 'f_name',
              operator: 'one_of',
              operand: { kind: 'field', fieldId: 'f_deleted' },
            },
          },
        },
      },
    },
    {
      name: 'choose-from-table with stale outputColumnId and key field',
      stale: {
        template: 'choose-from-table',
        messageKey: 'rule.choose',
        fieldId: 'f_name',
        tableId: 't_rates',
        keyFieldIds: ['f_deleted'],
        outputColumnId: 'c_deleted_output',
      },
    },
  ])('repairs $name into a buildable draft', ({ stale }) => {
    const repaired = reconcileRuleDraft(stale, LIVE_CONTEXT);
    expect(repaired.template).toBe(stale.template);
    render(
      <RuleBuilder
        value={repaired}
        context={LIVE_CONTEXT}
        onChange={() => undefined}
        onCommit={() => undefined}
      />,
    );
    const commitButton = screen.getByRole('button', { name: 'Add check' }) as HTMLButtonElement;
    expect(commitButton.disabled).toBe(false);
    if (repaired.template === 'show-hide') {
      expect(repaired.target).toEqual({ kind: 'section', sectionId: 's_live' });
    }
    if (repaired.template === 'choose-from-table') {
      expect(repaired.outputColumnId).toBeUndefined();
      expect(repaired.keyFieldIds).toEqual(['f_name']);
    }
    if (repaired.template === 'calculate-formula') {
      expect(repaired.overrideFieldId).toBeUndefined();
      expect(repaired.fieldId).toBe('f_name');
    }
  });
});
