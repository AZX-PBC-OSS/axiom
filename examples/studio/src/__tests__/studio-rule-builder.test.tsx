// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { App } from '../App.js';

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
  const source = document.querySelector<HTMLTextAreaElement>('#source-text');
  if (source === null) throw new Error('the source panel is not mounted');
  const parsed: unknown = JSON.parse(source.value);
  const read = readDocument(parsed);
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
