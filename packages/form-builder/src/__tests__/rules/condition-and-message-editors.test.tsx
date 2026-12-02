// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConditionEditor, RuleMessageEditor } from '@azx-pbc/axiom-form-builder';
import type { ConditionDraft } from '../../rules/types.js';
import type { MessageCatalogue } from '../../rules/messages.js';
import { CONTEXT } from './fixtures.js';

/**
 * The two editors a rule's check and its words are authored in.
 *
 * A condition is a tree, and switching a node's mode must preserve what it meant where it can:
 * `not` wraps the node it replaced, `and` and `or` keep it as the first operand and add a fresh
 * predicate as the second. A message is a key and its text per declared locale, and the editor
 * never fills a missing translation with an invisible default: it flags the gap, copies only on
 * the author's own action, and never overwrites text that is already there.
 */
afterEach(cleanup);

const PREDICATE: ConditionDraft = {
  kind: 'predicate',
  predicate: {
    fieldId: 'f_amount',
    operator: 'greater_than',
    operand: { kind: 'value', text: '10' },
  },
};

function Harness({
  initial,
  onDraft,
}: {
  readonly initial: ConditionDraft;
  readonly onDraft?: (draft: ConditionDraft) => void;
}): ReactElement {
  const [value, setValue] = useState(initial);
  return (
    <ConditionEditor
      value={value}
      context={CONTEXT}
      onChange={(next) => {
        onDraft?.(next);
        setValue(next);
      }}
    />
  );
}

/** Switches one node's combine mode through the select the editor paints. */
function combine(mode: 'predicate' | 'and' | 'or' | 'not'): void {
  const select = screen.getAllByLabelText('Match')[0];
  if (select === undefined) throw new Error('the combine select is missing');
  fireEvent.change(select, { target: { value: mode } });
}

describe('the condition editor', () => {
  it('opens on the predicate it was given', () => {
    render(<Harness initial={PREDICATE} />);
    // The chrome names the tree and its mode; the mode is the one control that changes it.
    expect(screen.getByRole('group', { name: 'Condition' })).toBeDefined();
    expect((screen.getByLabelText('Match') as HTMLSelectElement).value).toBe('predicate');
    expect(document.querySelectorAll('.axb-condition__child')).toHaveLength(0);
  });

  it('describes the whole tree as a labelled group, never inside a control label', () => {
    const description = 'The question is shown or hidden while this condition is true.';
    render(
      <ConditionEditor
        value={PREDICATE}
        context={CONTEXT}
        description={description}
        onChange={() => undefined}
      />,
    );
    const group = screen.getByRole('group', { name: 'Condition' });
    const describedBy = group.getAttribute('aria-describedby');
    expect(describedBy === null ? null : document.getElementById(describedBy)?.textContent).toBe(
      description,
    );
    // The description is an aria-describedby sibling, so no control's accessible name absorbs it.
    for (const label of document.querySelectorAll('label')) {
      expect(label.textContent).not.toContain(description);
    }
  });

  it('omits the description hook when the host provides none', () => {
    render(<ConditionEditor value={PREDICATE} context={CONTEXT} onChange={() => undefined} />);
    expect(screen.getByRole('group', { name: 'Condition' }).getAttribute('aria-describedby')).toBe(
      null,
    );
  });

  it('wraps the current node when the mode becomes not, keeping what it meant', () => {
    const drafts: ConditionDraft[] = [];
    render(<Harness initial={PREDICATE} onDraft={(draft) => drafts.push(draft)} />);
    combine('not');
    const last = drafts.at(-1);
    expect(last?.kind).toBe('not');
    expect(last?.kind === 'not' ? last.operand : undefined).toEqual(PREDICATE);
    // The nested node is painted inside the one child fieldset the tree renders.
    expect(screen.getByText('Condition to negate')).toBeDefined();
    expect(document.querySelectorAll('.axb-condition__child')).toHaveLength(1);
  });

  it.each(['and', 'or'] as const)(
    'keeps the node first and adds a fresh predicate for %s',
    (mode) => {
      const drafts: ConditionDraft[] = [];
      render(<Harness initial={PREDICATE} onDraft={(draft) => drafts.push(draft)} />);
      combine(mode);
      const last = drafts.at(-1);
      expect(last?.kind).toBe(mode);
      if (last?.kind !== 'and' && last?.kind !== 'or') throw new Error('the mode did not change');
      expect(last.operands[0]).toEqual(PREDICATE);
      // The second operand is a predicate over a field the context declares, never an empty node.
      expect(last.operands[1].kind).toBe('predicate');
      expect(screen.getByText('First condition')).toBeDefined();
      expect(screen.getByText('Second condition')).toBeDefined();
      expect(document.querySelectorAll('.axb-condition__child')).toHaveLength(2);
    },
  );

  it('unwraps back to the innermost predicate when the mode becomes predicate again', () => {
    const drafts: ConditionDraft[] = [];
    render(<Harness initial={PREDICATE} onDraft={(draft) => drafts.push(draft)} />);
    combine('not');
    combine('predicate');
    expect(drafts.at(-1)).toEqual(PREDICATE);
    expect(document.querySelectorAll('.axb-condition__child')).toHaveLength(0);
  });

  it('takes the first predicate out of a conjunction', () => {
    const drafts: ConditionDraft[] = [];
    render(<Harness initial={PREDICATE} onDraft={(draft) => drafts.push(draft)} />);
    combine('and');
    combine('predicate');
    expect(drafts.at(-1)).toEqual(PREDICATE);
  });

  it('reports no change when the same mode is chosen again', () => {
    const drafts: ConditionDraft[] = [];
    render(<Harness initial={PREDICATE} onDraft={(draft) => drafts.push(draft)} />);
    combine('predicate');
    expect(drafts).toEqual([]);
  });

  it('is disabled as a whole when the host says so', () => {
    render(
      <ConditionEditor value={PREDICATE} context={CONTEXT} disabled onChange={() => undefined} />,
    );
    expect((screen.getByLabelText('Match') as HTMLSelectElement).disabled).toBe(true);
  });

  it('takes host words for its own chrome and keeps the rest', () => {
    render(
      <ConditionEditor
        value={PREDICATE}
        context={CONTEXT}
        labels={{ condition: 'Wenn', mode: 'Verknüpfen' }}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByText('Wenn')).toBeDefined();
    expect(screen.getByLabelText('Verknüpfen')).toBeDefined();
  });
});

const CATALOGUE: MessageCatalogue = {
  locales: ['en', 'de'],
  defaultLocale: 'en',
  messages: { 'rule.r_amount': { en: 'Enter an amount above ten.' } },
};

function MessageHarness({
  initialKey,
  initialCatalogue,
  editable,
}: {
  readonly initialKey: string;
  readonly initialCatalogue: MessageCatalogue;
  readonly editable?: { readonly onKey: (key: string) => void } | undefined;
}): ReactElement {
  const [catalogue, setCatalogue] = useState(initialCatalogue);
  const [key, setKey] = useState(initialKey);
  return (
    <RuleMessageEditor
      messageKey={key}
      catalogue={catalogue}
      onChange={setCatalogue}
      {...(editable === undefined
        ? {}
        : {
            onMessageKeyChange: (next: string) => {
              editable.onKey(next);
              setKey(next);
            },
          })}
    />
  );
}

describe('the rule message editor', () => {
  it('flags the locale with no text and keeps the one that has it', () => {
    render(<MessageHarness initialKey="rule.r_amount" initialCatalogue={CATALOGUE} />);
    const rows = [...document.querySelectorAll('tbody tr')];
    expect(rows).toHaveLength(2);
    expect(screen.getByText('Enter an amount above ten.')).toBeDefined();
    expect(screen.getByText('Missing')).toBeDefined();
    expect(screen.getByText('Main language')).toBeDefined();
  });

  it('copies the main language into the gap the author chose to fill', () => {
    render(<MessageHarness initialKey="rule.r_amount" initialCatalogue={CATALOGUE} />);
    const germanRow = screen.getAllByText('Missing')[0]?.closest('tr');
    if (germanRow === null || germanRow === undefined) throw new Error('the missing row is gone');
    const copy = within(germanRow).getByRole('button', { name: 'Copy from the main language' });
    expect((copy as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(copy);
    // Both locales now hold the main sentence, and the gap is gone.
    expect(screen.getAllByDisplayValue('Enter an amount above ten.')).toHaveLength(2);
    expect(screen.queryByText('Missing')).toBeNull();
  });

  it('copies into every gap at once from the toolbar', () => {
    render(<MessageHarness initialKey="rule.r_amount" initialCatalogue={CATALOGUE} />);
    const copyAll = screen.getByRole('button', {
      name: 'Copy the main text into the languages with no text',
    });
    expect((copyAll as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(copyAll);
    expect(screen.queryByText('Missing')).toBeNull();
  });

  it('stores what the author types in one locale only', () => {
    render(<MessageHarness initialKey="rule.r_amount" initialCatalogue={CATALOGUE} />);
    const fields = screen.getAllByRole('textbox');
    const german = fields.at(-1);
    if (german === undefined) throw new Error('the German field is missing');
    fireEvent.change(german, { target: { value: 'Geben Sie einen Betrag ein.' } });
    expect(screen.getByDisplayValue('Geben Sie einen Betrag ein.')).toBeDefined();
    expect(screen.getByDisplayValue('Enter an amount above ten.')).toBeDefined();
  });

  it('refuses to edit a language before the message has a name', () => {
    render(<MessageHarness initialKey="" initialCatalogue={CATALOGUE} />);
    expect(screen.getByText('Name this message before you edit a language.')).toBeDefined();
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    // With no key the read-only spelling states the absence instead of an em-dash.
    expect(screen.getByText('No message name yet')).toBeDefined();
  });

  it('names the read-only key with aria-labelledby, never a label pointing at code', () => {
    render(<MessageHarness initialKey="rule.r_amount" initialCatalogue={CATALOGUE} />);
    const code = screen.getByText('rule.r_amount');
    expect(code.tagName).toBe('CODE');
    const labelledBy = code.getAttribute('aria-labelledby');
    expect(labelledBy === null ? null : document.getElementById(labelledBy)?.textContent).toBe(
      'Message name',
    );
    // `<code>` is not a labelable element, so no `for` may point at it.
    expect(document.querySelector(`label[for="${code.id}"]`)).toBeNull();
    expect(document.body.textContent).not.toContain('—');
  });

  it('offers the key as text when the host cannot rename it, and as a field when it can', () => {
    render(<MessageHarness initialKey="rule.r_amount" initialCatalogue={CATALOGUE} />);
    expect(screen.getByText('rule.r_amount')).toBeDefined();
    cleanup();
    const keys: string[] = [];
    render(
      <MessageHarness
        initialKey="rule.r_amount"
        initialCatalogue={CATALOGUE}
        editable={{ onKey: (key) => keys.push(key) }}
      />,
    );
    const keyField = screen.getByLabelText('Message name');
    fireEvent.change(keyField, { target: { value: 'rule.r_total' } });
    expect(keys).toEqual(['rule.r_total']);
  });

  it('localises the read-only empty key placeholder', () => {
    render(
      <RuleMessageEditor
        messageKey=""
        catalogue={CATALOGUE}
        labels={{ keyEmpty: 'Noch kein Nachrichtenname' }}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByText('Noch kein Nachrichtenname')).toBeDefined();
    expect(screen.queryByText('No message name yet')).toBeNull();
  });

  it('states that the main language has no text rather than copying nothing', () => {
    render(
      <MessageHarness
        initialKey="rule.r_other"
        initialCatalogue={{ locales: ['en', 'de'], defaultLocale: 'en', messages: {} }}
      />,
    );
    expect(screen.getByText('The main language has no text for this message.')).toBeDefined();
    expect(
      (
        screen.getByRole('button', {
          name: 'Copy the main text into the languages with no text',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it('disables every write when the host says so', () => {
    render(
      <RuleMessageEditor
        messageKey="rule.r_amount"
        catalogue={CATALOGUE}
        disabled
        onChange={() => undefined}
      />,
    );
    for (const field of screen.getAllByRole('textbox')) {
      expect((field as HTMLTextAreaElement).disabled).toBe(true);
    }
    expect(
      (
        screen.getByRole('button', {
          name: 'Copy the main text into the languages with no text',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it('takes host words for its chrome', () => {
    render(
      <RuleMessageEditor
        messageKey="rule.r_amount"
        catalogue={CATALOGUE}
        labels={{ title: 'Meldung', locale: 'Sprache' }}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Meldung' })).toBeDefined();
    expect(screen.getByRole('columnheader', { name: 'Sprache' })).toBeDefined();
  });
});
