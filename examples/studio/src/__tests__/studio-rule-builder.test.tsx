// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { DEFAULT_RULE_BUILDER_LABELS, RULE_TEMPLATES } from '@azx-pbc/axiom-form-builder';
import { App } from '../App.js';
import { studioCopy } from '../copy.js';
import { sourceEditorText } from './support/source-editor.js';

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
});
