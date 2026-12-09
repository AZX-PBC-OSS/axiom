// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildDocument } from '@azx-pbc/axiom-builder';
import type {
  AuthoringDocument,
  AuthoringRule,
  AuthoringSuggestionOperation,
  SuggestionSpec,
} from '@azx-pbc/axiom-builder';
import { App } from '../App.js';
import { StudioCopyContext, studioCopy } from '../copy.js';
import { SuggestionEditor } from '../editor/SuggestionEditor.js';

/**
 * The alternatives editor on its own.
 *
 * The Studio's own case drives the whole application for the journey an author takes; this one
 * states the three things the editor does with an operation the application's fixtures do not
 * reach: a kind it was not created as, a row key typed into a table whose rows are numbers, and a
 * write this panel cannot state but must not lose. Every case commits through the same
 * `onCommit` the application hands it, so what is asserted is the specification it produces.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
});

/** A form with a text-keyed table, a whole-number-keyed table and one answer a rule produces. */
const document: AuthoringDocument = {
  schemaId: 'suggestion_editor',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_answer',
      primitive: 'string',
      control: 'select',
      labelKey: 'field.f_answer',
      options: [
        { code: 'a', labelKey: 'option.f_answer.a' },
        { code: 'b', labelKey: 'option.f_answer.b' },
      ],
    },
    { fieldId: 'f_total', primitive: 'integer', control: 'integer', labelKey: 'field.f_total' },
    {
      fieldId: 'f_threads',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_topic' },
      labelKey: 'field.f_threads',
      fields: [
        { fieldId: 'f_topic', primitive: 'string', control: 'text', labelKey: 'field.f_topic' },
        {
          fieldId: 'f_topic_note',
          primitive: 'string',
          control: 'text',
          labelKey: 'field.f_topic_note',
        },
      ],
    },
    {
      fieldId: 'f_points',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_point' },
      labelKey: 'field.f_points',
      fields: [
        {
          fieldId: 'f_point',
          primitive: 'integer',
          control: 'integer',
          labelKey: 'field.f_point',
        },
        {
          fieldId: 'f_point_note',
          primitive: 'string',
          control: 'text',
          labelKey: 'field.f_point_note',
        },
      ],
    },
    {
      fieldId: 'f_choices',
      primitive: 'array',
      control: 'multiselect',
      items: { primitive: 'string' },
      labelKey: 'field.f_choices',
      options: [
        { code: 'a', labelKey: 'option.f_answer.a' },
        { code: 'b', labelKey: 'option.f_answer.b' },
      ],
    },
    {
      fieldId: 'f_scores',
      primitive: 'array',
      control: 'tags',
      items: { primitive: 'integer' },
      rowKey: { mode: 'assigned' },
      labelKey: 'field.f_scores',
    },
    {
      fieldId: 'f_profile',
      primitive: 'record',
      labelKey: 'field.f_profile',
      fields: [
        {
          fieldId: 'f_display_name',
          primitive: 'string',
          control: 'text',
          labelKey: 'field.f_display_name',
        },
      ],
    },
  ],
  layout: [
    { kind: 'field', fieldId: 'f_answer' },
    { kind: 'field', fieldId: 'f_total' },
    { kind: 'field', fieldId: 'f_threads' },
    { kind: 'field', fieldId: 'f_points' },
    { kind: 'field', fieldId: 'f_choices' },
    { kind: 'field', fieldId: 'f_scores' },
    { kind: 'field', fieldId: 'f_profile' },
  ],
  rules: [
    {
      ruleId: 'r_total',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_total',
      evaluateOn: 'client',
      expr: '1',
    },
  ],
  messages: {
    'field.f_answer': { en: 'Answer' },
    'field.f_total': { en: 'Total' },
    'field.f_threads': { en: 'Threads' },
    'field.f_topic': { en: 'Topic' },
    'field.f_topic_note': { en: 'Thread note' },
    'field.f_points': { en: 'Points' },
    'field.f_point': { en: 'Point' },
    'field.f_point_note': { en: 'Point note' },
    'field.f_choices': { en: 'Choices' },
    'field.f_scores': { en: 'Scores' },
    'field.f_profile': { en: 'Profile' },
    'field.f_display_name': { en: 'Display name' },
    'option.f_answer.a': { en: 'A' },
    'option.f_answer.b': { en: 'B' },
  },
};

/** One alternative, rendered with the commits the editor states. */
function editor(
  suggestions: readonly SuggestionSpec[],
  itemFieldId?: string,
): {
  readonly commits: SuggestionSpec[][];
  readonly announcements: (string | undefined)[];
  readonly view: HTMLElement;
} {
  const commits: SuggestionSpec[][] = [];
  const announcements: (string | undefined)[] = [];
  const onCommit = (next: readonly SuggestionSpec[], announcement?: string): boolean => {
    commits.push([...next]);
    announcements.push(announcement);
    view.rerender(
      <SuggestionEditor
        document={document}
        locale="en"
        suggestions={next}
        owner="rule.r_check"
        itemFieldId={itemFieldId}
        onCommit={onCommit}
      />,
    );
    return true;
  };
  const view = render(
    <SuggestionEditor
      document={document}
      locale="en"
      suggestions={suggestions}
      owner="rule.r_check"
      itemFieldId={itemFieldId}
      onCommit={onCommit}
    />,
  );
  return { commits, announcements, view: view.container };
}

/** The last specification the editor committed. */
function lastCommit(commits: readonly SuggestionSpec[][]): SuggestionSpec {
  const [alternative] = commits.at(-1) ?? [];
  if (alternative === undefined) throw new Error('the editor committed nothing');
  return alternative;
}

const WRITE: SuggestionSpec = {
  label: { text: 'Use A' },
  operations: [{ kind: 'value', ref: { fieldId: 'f_answer' }, value: '"a"' }],
};

/** The committed alternative on the rule whose scope it was authored for, compiled strictly. */
function expectCompiles(alternative: SuggestionSpec, rule: AuthoringRule): void {
  const labelKey = `test.${rule.ruleId}.suggestion`;
  const label = alternative.label;
  const operations: readonly AuthoringSuggestionOperation[] = alternative.operations.map((op) => {
    switch (op.kind) {
      case 'append':
      case 'removeRow':
        return op;
      case 'value': {
        const ref =
          op.ref.rowKey === undefined
            ? { fieldId: op.ref.fieldId }
            : { fieldId: op.ref.fieldId, rowKey: op.ref.rowKey };
        return { kind: 'value', ref, value: op.value };
      }
      case 'null':
      case 'remove': {
        const ref =
          op.ref.rowKey === undefined
            ? { fieldId: op.ref.fieldId }
            : { fieldId: op.ref.fieldId, rowKey: op.ref.rowKey };
        return { kind: op.kind, ref };
      }
    }
  });
  const candidate: AuthoringDocument = {
    ...document,
    rules: [
      ...(document.rules ?? []),
      {
        ...rule,
        suggests: [{ labelKey, operations }],
      },
    ],
    messages: {
      ...document.messages,
      ...(rule.messageKey === undefined ? {} : { [rule.messageKey]: { en: 'The check failed.' } }),
      ...(typeof label === 'string'
        ? { [labelKey]: { en: label } }
        : 'text' in label
          ? { [labelKey]: { en: label.text } }
          : {}),
    },
  };
  const built = buildDocument(candidate);
  expect(built.ok ? [] : built.diagnostics).toEqual([]);
}

/** Types into one labelled control and leaves it, which is what commits the row. */
function writeRow(scope: HTMLElement, label: string, text: string): void {
  const control = within(scope).getByLabelText(label) as HTMLInputElement;
  fireEvent.change(control, { target: { value: text } });
  fireEvent.blur(control);
}

describe('one write’s kind', () => {
  it('drops the answer when it stops setting one, and starts from the first code again', () => {
    const { commits, view } = editor([WRITE]);
    const kind = within(view).getByLabelText('Write') as HTMLSelectElement;

    fireEvent.change(kind, { target: { value: 'remove' } });
    expect(lastCommit(commits).operations).toEqual([
      { kind: 'remove', ref: { fieldId: 'f_answer' } },
    ]);

    // A cleared answer states no expression, so the operation that replaces it starts from the
    // target's own first code rather than from an expression the document no longer holds. The
    // row is keyed by its kind and binding, so changing the kind is a new row: the change is read
    // from the control that row now holds, not from the one the previous kind rendered.
    fireEvent.change(within(view).getByLabelText('Write'), { target: { value: 'value' } });
    expect(lastCommit(commits).operations).toEqual([
      { kind: 'value', ref: { fieldId: 'f_answer' }, value: '"a"' },
    ]);
  });
});

describe('adding to an alternative', () => {
  it('uses a label no existing alternative already holds', () => {
    const { view } = editor([
      { label: { text: 'Alternative 1' }, operations: WRITE.operations },
      { label: { text: 'Alternative 2' }, operations: WRITE.operations },
    ]);

    const firstRemove = within(view).getAllByRole('button', {
      name: 'Remove alternative 1',
    })[0];
    if (firstRemove === undefined) throw new Error('the first alternative is missing');
    fireEvent.click(firstRemove);
    fireEvent.click(within(view).getByRole('button', { name: 'Add an alternative' }));

    const added = within(view).getByRole('group', { name: 'Alternative 2' });
    expect((within(added).getByLabelText('Name') as HTMLInputElement).value).toBe('Alternative 3');
  });

  it('starts a new write from a binding this alternative does not already claim', () => {
    const { commits, view } = editor([WRITE]);

    fireEvent.click(within(view).getByRole('button', { name: 'Add a write' }));

    const alternative = lastCommit(commits);
    expect(alternative.operations).toEqual([
      ...WRITE.operations,
      { kind: 'value', ref: { fieldId: 'f_threads' }, value: 'null' },
    ]);
    expectCompiles(alternative, {
      ruleId: 'r_add_write',
      kind: 'validate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'rule.r_add_write',
      expr: 'true',
    });
  });
});

describe('changing the answer a row write names', () => {
  it('does not carry a key that belongs to another table', () => {
    const { commits, view } = editor([
      {
        label: { text: 'Move the note' },
        operations: [{ kind: 'value', ref: { fieldId: 'f_point_note', rowKey: 7 }, value: '"x"' }],
      },
    ]);

    fireEvent.change(within(view).getByLabelText('Answer'), {
      target: { value: 'f_topic_note' },
    });

    // Seven identifies a point, not a thread. The author chooses the new table's row explicitly.
    expect(lastCommit(commits).operations).toEqual([
      { kind: 'value', ref: { fieldId: 'f_topic_note' }, value: '"x"' },
    ]);
  });
});

describe('a write to a container', () => {
  it.each(['f_threads', 'f_profile', 'f_choices'])(
    'writes the whole %s value and compiles it',
    (fieldId) => {
      const { commits, view } = editor([WRITE]);

      fireEvent.change(within(view).getByLabelText('Answer'), { target: { value: fieldId } });

      const alternative = lastCommit(commits);
      expect(alternative.operations).toEqual([{ kind: 'value', ref: { fieldId }, value: 'null' }]);
      expectCompiles(alternative, {
        ruleId: 'r_container',
        kind: 'validate',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'rule.r_container',
        expr: 'true',
      });
    },
  );
});

describe('a write into one row', () => {
  it('states the current element of an assigned scalar array and compiles it', () => {
    const { commits, view } = editor([WRITE], 'f_scores');

    fireEvent.change(within(view).getByLabelText('Answer'), {
      target: { value: 'f_scores[]' },
    });

    const alternative = lastCommit(commits);
    expect(alternative.operations).toEqual([
      { kind: 'value', ref: { fieldId: 'f_scores', rowKey: 'current' }, value: 'null' },
    ]);
    const row = within(view).getByLabelText('Row') as HTMLInputElement;
    expect(row.value).toBe('current');
    expect(row.hasAttribute('readonly')).toBe(true);

    expectCompiles(alternative, {
      ruleId: 'r_score',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_scores',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'rule.r_score',
      expr: '$it > 0',
    });
  });

  it('states a whole-number key as the number its table holds', () => {
    const { commits, view } = editor([
      {
        label: { text: 'Note the first point' },
        operations: [{ kind: 'value', ref: { fieldId: 'f_point_note' }, value: '"x"' }],
      },
    ]);
    // The write names no row yet, so the compiler asks for one; the input that states it is here.
    writeRow(view, 'Row', '7');
    expect(lastCommit(commits).operations).toEqual([
      { kind: 'value', ref: { fieldId: 'f_point_note', rowKey: 7 }, value: '"x"' },
    ]);
  });

  it('leaves a text key as the text that was typed', () => {
    const { commits, view } = editor([
      {
        label: { text: 'Note the first thread' },
        operations: [{ kind: 'value', ref: { fieldId: 'f_topic_note' }, value: '"x"' }],
      },
    ]);
    writeRow(view, 'Row', '7');
    expect(lastCommit(commits).operations).toEqual([
      { kind: 'value', ref: { fieldId: 'f_topic_note', rowKey: '7' }, value: '"x"' },
    ]);
  });

  it('takes a row back out of the write when its key is cleared', () => {
    const { commits, view } = editor([
      {
        label: { text: 'Note the first thread' },
        operations: [
          { kind: 'value', ref: { fieldId: 'f_topic_note', rowKey: 'current' }, value: '"x"' },
        ],
      },
    ]);
    writeRow(view, 'Row', '');
    expect(lastCommit(commits).operations).toEqual([
      { kind: 'value', ref: { fieldId: 'f_topic_note' }, value: '"x"' },
    ]);
  });
});

describe('a list that loses the control it was edited with', () => {
  /** Three writes, each to its own answer, so a removal deletes only the pressed row. */
  const THREE_WRITES: SuggestionSpec = {
    label: { text: 'Three changes' },
    operations: [
      { kind: 'value', ref: { fieldId: 'f_answer' }, value: '"a"' },
      { kind: 'value', ref: { fieldId: 'f_topic_note' }, value: '"x"' },
      { kind: 'value', ref: { fieldId: 'f_point_note' }, value: '"y"' },
    ],
  };

  it('keeps the pending edit of a write the removal did not delete', () => {
    const { view } = editor([THREE_WRITES]);
    const values = within(view).getAllByLabelText('Value');
    const second = values[1];
    if (!(second instanceof HTMLInputElement)) throw new Error('the second write has no value row');
    fireEvent.change(second, { target: { value: '"thread"' } });

    fireEvent.click(within(view).getByRole('button', { name: 'Remove item 1 from alternative 1' }));

    const survivors = within(view).getAllByLabelText('Value');
    expect(survivors).toHaveLength(2);
    const survivor = survivors[0];
    if (!(survivor instanceof HTMLInputElement)) throw new Error('the write has no value row');
    // The row that held the unfinished sentence is the same row; an index key would have handed
    // its state to the write above it and thrown the sentence away.
    expect(survivor.value).toBe('"thread"');
  });

  it('moves focus to the next remove control and says how many writes remain', () => {
    const { announcements, view } = editor([THREE_WRITES]);

    fireEvent.click(within(view).getByRole('button', { name: 'Remove item 1 from alternative 1' }));

    const active = globalThis.document.activeElement;
    expect(active?.getAttribute('aria-label')).toBe('Remove item 1 from alternative 1');
    expect(announcements.at(-1)).toBe('Write 1 removed. 2 writes remain.');

    fireEvent.click(within(view).getByRole('button', { name: 'Remove item 1 from alternative 1' }));
    expect(announcements.at(-1)).toBe('Write 1 removed. 1 write remains.');

    const last = within(view).getByRole('button', { name: 'Remove item 1 from alternative 1' });
    expect(last.hasAttribute('disabled')).toBe(true);
    const add = within(view).getByRole('button', { name: 'Add a write' });
    expect(globalThis.document.activeElement).toBe(add);
    expect(announcements.at(-1)).toBe('Write 1 removed. 1 write remains.');
  });

  it('moves focus to the previous remove control when the last write goes', () => {
    const { announcements, view } = editor([THREE_WRITES]);

    fireEvent.click(within(view).getByRole('button', { name: 'Remove item 3 from alternative 1' }));

    // The pressed control is gone, the next one does not exist, so the previous one carries the
    // author forward rather than dropping focus to the page body.
    const active = globalThis.document.activeElement;
    expect(active?.getAttribute('aria-label')).toBe('Remove item 2 from alternative 1');
    expect(announcements.at(-1)).toBe('Write 3 removed. 2 writes remain.');
  });

  it('moves focus through the remaining alternatives, then to the add action', () => {
    const { announcements, view } = editor([
      {
        label: { text: 'Use A' },
        operations: [{ kind: 'value', ref: { fieldId: 'f_answer' }, value: '"a"' }],
      },
      {
        label: { text: 'Note the thread' },
        operations: [{ kind: 'value', ref: { fieldId: 'f_topic_note' }, value: '"x"' }],
      },
    ]);

    fireEvent.click(within(view).getByRole('button', { name: 'Remove alternative 1' }));

    const active = globalThis.document.activeElement;
    expect(active instanceof HTMLButtonElement ? active.textContent?.trim() : '').toBe(
      'Remove alternative 1',
    );
    expect(announcements.at(-1)).toBe('Alternative 1 removed. 1 alternative remains.');

    fireEvent.click(within(view).getByRole('button', { name: 'Remove alternative 1' }));
    expect(globalThis.document.activeElement).toBe(
      within(view).getByRole('button', { name: 'Add an alternative' }),
    );
    expect(announcements.at(-1)).toBe('Alternative 1 removed.');
  });

  it('does not add an alternative the store did not accept', () => {
    let calls = 0;
    const view = render(
      <SuggestionEditor
        document={document}
        locale="en"
        suggestions={[WRITE]}
        owner="rule.r_check"
        onCommit={() => {
          calls += 1;
          return false;
        }}
      />,
    );

    fireEvent.click(within(view.container).getByRole('button', { name: 'Add an alternative' }));

    expect(calls).toBe(1);
    expect(within(view.container).getAllByRole('group', { name: /^Alternative /u })).toHaveLength(
      1,
    );
    expect(within(view.container).queryByRole('group', { name: 'Alternative 2' })).toBeNull();
    expect(globalThis.document.activeElement?.tagName).not.toBe('INPUT');
  });

  it('puts focus on a new alternative’s name and announces it', () => {
    const { announcements, view } = editor([WRITE]);
    fireEvent.click(within(view).getByRole('button', { name: 'Add an alternative' }));

    const second = within(view).getByRole('group', { name: 'Alternative 2' });
    const name = within(second).getByLabelText('Name');
    expect(globalThis.document.activeElement).toBe(name);
    expect(announcements.at(-1)).toBe('Alternative 2 added.');
  });

  it('leaves focus on the alternatives region when no target can take it', () => {
    const withoutFields: AuthoringDocument = { ...document, fields: [], layout: [] };
    const commits: SuggestionSpec[][] = [];
    const view = render(
      <SuggestionEditor
        document={withoutFields}
        locale="en"
        suggestions={[WRITE]}
        owner="rule.r_check"
        onCommit={(next) => {
          commits.push([...next]);
          view.rerender(
            <SuggestionEditor
              document={withoutFields}
              locale="en"
              suggestions={next}
              owner="rule.r_check"
              onCommit={(after) => {
                commits.push([...after]);
                return true;
              }}
            />,
          );
          return true;
        }}
      />,
    );

    fireEvent.click(within(view.container).getByRole('button', { name: 'Remove alternative 1' }));

    // Every target is gone, so the add action does not exist either. The editor root is the named,
    // focusable fallback rather than `<body>`.
    const region = within(view.container).getByRole('group', { name: 'Alternatives' });
    expect(globalThis.document.activeElement).toBe(region);
    expect(region.tabIndex).toBe(-1);
    expect(commits.at(-1)).toEqual([]);
  });
});

describe('two writes with one identity', () => {
  const DUPLICATE: SuggestionSpec = {
    label: { text: 'Write the same answer twice' },
    operations: [
      { kind: 'value', ref: { fieldId: 'f_answer' }, value: '"a"' },
      { kind: 'value', ref: { fieldId: 'f_answer' }, value: '"b"' },
    ],
  };

  it('renders both, and renumbers the survivor when the first is removed', () => {
    const { view } = editor([DUPLICATE]);

    const values = within(view).getAllByLabelText('Value');
    expect(values.map((value) => (value as HTMLInputElement).value)).toEqual(['"a"', '"b"']);

    fireEvent.click(within(view).getByRole('button', { name: 'Remove item 1 from alternative 1' }));

    const survivors = within(view).getAllByLabelText('Value');
    expect(survivors).toHaveLength(1);
    expect((survivors[0] as HTMLInputElement).value).toBe('"b"');
    const remaining = within(view).getByRole('button', {
      name: 'Remove item 1 from alternative 1',
    });
    expect(remaining.hasAttribute('disabled')).toBe(true);
  });
});

describe('a write this panel cannot state', () => {
  const ALTERNATIVES: readonly SuggestionSpec[] = [
    {
      label: { text: 'Start a thread and total it' },
      operations: [
        { kind: 'append', fieldId: 'f_threads', row: { f_topic: '"first"' } },
        { kind: 'removeRow', fieldId: 'f_threads', rowKey: 'second' },
        // A computed answer has one writer, so this write is the compiler's to refuse and this
        // panel's to leave alone.
        { kind: 'value', ref: { fieldId: 'f_total' }, value: '2' },
      ],
    },
  ];

  it('keeps the only write when removing it would leave an empty alternative', () => {
    const { view } = editor([
      {
        label: { text: 'Start a thread' },
        operations: [{ kind: 'append', fieldId: 'f_threads', row: { f_topic: '"first"' } }],
      },
    ]);

    const remove = within(view).getByRole('button', {
      name: 'Remove item 1 from alternative 1',
    });
    expect(remove.hasAttribute('disabled')).toBe(true);
    expect(view.textContent).not.toContain('Write 1 removed');
  });

  it('says what each write does instead of guessing at one', () => {
    const { view } = editor(ALTERNATIVES);
    const notes = [...view.querySelectorAll('.ui-inline-note')].map((note) => note.textContent);
    expect(notes).toEqual([
      'Adds a row to Threads.',
      'Removes row second from Threads.',
      'Writes an answer this panel does not edit.',
    ]);
  });

  it('carries them through untouched when the alternative is renamed', () => {
    const { commits, view } = editor(ALTERNATIVES);
    writeRow(view, 'Name', 'Start a thread');
    const [alternative] = commits.at(-1) ?? [];
    expect(alternative?.label).toEqual({ text: 'Start a thread' });
    expect(alternative?.operations).toEqual(ALTERNATIVES[0]?.operations);
  });

  it('keeps the ones an author did not remove', () => {
    const { commits, view } = editor(ALTERNATIVES);
    fireEvent.click(
      within(view).getByRole('button', {
        name: 'Remove item 1 from alternative 1',
      }),
    );
    expect(lastCommit(commits).operations).toEqual(ALTERNATIVES[0]?.operations.slice(1));
  });
});

/**
 * The editor in a language that is not English.
 *
 * Keyboard focus restoration is the interesting part: the first version of this editor found the
 * control to hand focus to by reading the words on it, so translating those words silently broke
 * the cursor. These cases translate every label and assert that focus still lands where a
 * keyboard author needs it, by the markup the editor states rather than by its text.
 */
describe('the alternatives editor in Spanish', () => {
  /** Three writes, each to its own answer, so a removal deletes only the pressed row. */
  const THREE_WRITES: SuggestionSpec = {
    label: { text: 'Tres cambios' },
    operations: [
      { kind: 'value', ref: { fieldId: 'f_answer' }, value: '"a"' },
      { kind: 'value', ref: { fieldId: 'f_thread_note' }, value: '"x"' },
      { kind: 'value', ref: { fieldId: 'f_point_note' }, value: '"y"' },
    ],
  };

  /** The same editor the application mounts, under the Spanish catalogue. */
  function spanishEditor(
    suggestions: readonly SuggestionSpec[],
    documentValue: AuthoringDocument = document,
    localeValue = 'en',
  ): {
    readonly commits: SuggestionSpec[][];
    readonly announcements: (string | undefined)[];
    readonly view: HTMLElement;
  } {
    const copy = studioCopy('es');
    const commits: SuggestionSpec[][] = [];
    const announcements: (string | undefined)[] = [];
    const onCommit = (next: readonly SuggestionSpec[], announcement?: string): boolean => {
      commits.push([...next]);
      announcements.push(announcement);
      view.rerender(
        <StudioCopyContext.Provider value={copy}>
          <SuggestionEditor
            document={documentValue}
            locale={localeValue}
            suggestions={next}
            owner="rule.r_check"
            onCommit={onCommit}
          />
        </StudioCopyContext.Provider>,
      );
      return true;
    };
    const view = render(
      <StudioCopyContext.Provider value={copy}>
        <SuggestionEditor
          document={documentValue}
          locale={localeValue}
          suggestions={suggestions}
          owner="rule.r_check"
          onCommit={onCommit}
        />
      </StudioCopyContext.Provider>,
    );
    return { commits, announcements, view: view.container };
  }

  it('states every control’s words in Spanish', () => {
    const copy = studioCopy('es').suggestions;
    const { view } = spanishEditor([WRITE]);
    const scope = within(view);

    expect(scope.getByRole('group', { name: copy.name(1) })).toBeDefined();
    expect(scope.getByLabelText(copy.nameLabel)).toHaveProperty('value', 'Use A');
    expect(scope.getByLabelText(copy.valueLabel)).toHaveProperty('value', '"a"');
    expect(scope.getByRole('button', { name: copy.addWrite })).toBeDefined();
    expect(scope.getByRole('button', { name: copy.addAlternative })).toBeDefined();
    expect(scope.getByRole('button', { name: copy.remove(1) })).toBeDefined();
    // The kinds the write offers are the host's words, not the package's.
    const kinds = [...scope.getAllByRole('combobox')][0] as HTMLSelectElement;
    expect(scope.getAllByLabelText(copy.writeLabel)).toHaveLength(1);
    expect(scope.getAllByLabelText(copy.answerLabel)).toHaveLength(1);
    expect([...kinds.options].map((option) => option.textContent)).toEqual([
      copy.writeKind.value,
      copy.writeKind.null,
      copy.writeKind.remove,
    ]);
  });

  it('names a new alternative in the document’s English rather than the page’s Spanish', () => {
    const copy = studioCopy('es').suggestions;
    const { commits, view } = spanishEditor([WRITE]);

    fireEvent.click(within(view).getByRole('button', { name: copy.addAlternative }));

    expect(commits.at(-1)?.[1]?.label).toEqual({
      text: studioCopy(document.defaultLocale).suggestions.name(2),
    });
  });

  it('does not reuse a default-language name hidden by a translated label', () => {
    const translated = {
      ...document,
      locales: ['en', 'es'],
      messages: {
        ...document.messages,
        'rule.r_check.suggestion.one': { en: 'Alternative 2', es: 'Alternativa 1' },
      },
    } satisfies AuthoringDocument;
    const existing: SuggestionSpec = {
      label: { key: 'rule.r_check.suggestion.one' },
      operations: WRITE.operations,
    };
    const copy = studioCopy('es').suggestions;
    const { commits, view } = spanishEditor([existing], translated, 'es');

    fireEvent.click(within(view).getByRole('button', { name: copy.addAlternative }));

    expect(commits.at(-1)?.[1]?.label).toEqual({
      text: studioCopy('en').suggestions.name(3),
    });
  });

  it('wires translated alternatives through the real Spanish rail', () => {
    const copy = studioCopy('es');
    const { container } = render(<App />);
    fireEvent.click(container.querySelector('[data-fixture="multi_locale_feedback"]') as Element);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preview' }), { button: 0 });
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Language' })).getByText('es'));
    fireEvent.mouseDown(screen.getByRole('tab', { name: copy.section.fields }), { button: 0 });
    fireEvent.click(
      container.querySelector('[data-question-row="f_score"] .studio-row__label') as Element,
    );

    const rail = screen.getByRole('complementary', { name: copy.rail.selectedQuestion });
    const availability = rail.querySelector('[data-availability="5"]');
    if (availability === null) throw new Error('the score choice has no availability editor');
    fireEvent.click(availability.querySelector('summary') as Element);
    const condition = within(availability as HTMLElement).getByLabelText(copy.rail.pickedOnlyWhen);
    fireEvent.change(condition, { target: { value: 'f_ease >= 4' } });
    fireEvent.blur(condition);
    const add = within(availability as HTMLElement).getByRole('button', {
      name: copy.suggestions.addAlternative,
    });
    fireEvent.click(add);

    const name = within(availability as HTMLElement).getByLabelText(copy.suggestions.nameLabel);
    expect(name).toHaveProperty('value', studioCopy('en').suggestions.name(1));
    expect(globalThis.document.activeElement).toBe(name);
  });

  it('hands focus to the next remove control and announces it in Spanish', () => {
    const copy = studioCopy('es').suggestions;
    const { announcements, view } = spanishEditor([THREE_WRITES]);
    fireEvent.click(within(view).getByRole('button', { name: copy.removeItem(1, 1) }));

    const active = globalThis.document.activeElement;
    expect(active?.hasAttribute('data-suggestion-write-remove')).toBe(true);
    expect(active?.getAttribute('aria-label')).toBe(copy.removeItem(1, 1));
    expect(announcements.at(-1)).toBe(copy.writeRemoved(1, 2));
  });

  it('hands focus to the add action once the last write is gone', () => {
    const copy = studioCopy('es').suggestions;
    const { view } = spanishEditor([
      {
        label: { text: 'Una escritura' },
        operations: [{ kind: 'value', ref: { fieldId: 'f_answer' }, value: '"a"' }],
      },
    ]);
    // A single write cannot be removed, so the alternative itself is removed instead: focus goes
    // to the action that adds the next one, which is the only place left to continue from.
    fireEvent.click(within(view).getByRole('button', { name: copy.remove(1) }));

    expect(globalThis.document.activeElement).toBe(
      within(view).getByRole('button', { name: copy.addAlternative }),
    );
  });
});
