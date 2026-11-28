// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useReducer } from 'react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildDocument, createAuthoringStore, createEmptySchema } from '@azx-pbc/axiom-builder';
import type {
  AuthoringCommand,
  AuthoringDocument,
  AuthoringField,
  AuthoringStore,
} from '@azx-pbc/axiom-builder';
import type { InspectorChange } from '@azx-pbc/axiom-form-builder';
import { Rail } from '../editor/Rail.js';
import { commandsForInspectorChange } from '../studio/inspector-commands.js';

/**
 * A choice's code is what a stored record holds.
 *
 * The choices textarea used to give each line the code at its own index, so prepending a line
 * renamed every code beneath it and a record written yesterday began to mean a different answer.
 * These cases drive the real rail, map its change through the Studio's inspector commands and
 * dispatch into a real store: the codes a record names must survive an insertion, and a numeric
 * domain (a rating's points) must gain the next number rather than a string the compiler refuses.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
});

/** A rail over one real store, so the change it reports is judged by the store the page uses. */
function ChoiceRail(props: {
  readonly store: AuthoringStore;
  readonly fieldId: string;
  readonly onOutcome: (text: string) => void;
  readonly onCommands: (commands: readonly AuthoringCommand[]) => void;
}): ReactElement {
  const [, bump] = useReducer((count: number) => count + 1, 0);
  const change = (intent: InspectorChange): void => {
    const outcome = commandsForInspectorChange(props.store.getState().document, intent, 'en');
    props.onCommands(outcome.commands);
    if (outcome.commands.length === 0) {
      props.onOutcome(outcome.note ?? 'no command');
      return;
    }
    for (const command of outcome.commands) {
      const result = props.store.dispatch(command);
      if (!result.ok) {
        props.onOutcome(result.refusal.detail);
        return;
      }
    }
    props.onOutcome('ok');
    bump();
  };
  return (
    <Rail
      document={props.store.getState().document}
      locale="en"
      selection={{ kind: 'field', fieldId: props.fieldId }}
      onSelect={() => undefined}
      onChange={change}
      onCommand={() => ({ accepted: true })}
      onOpenChecks={() => undefined}
    />
  );
}

/** The one declared field of a fresh store. */
function fieldOf(store: AuthoringStore, fieldId: string): AuthoringField {
  const field = store.getState().document.fields.find((entry) => entry.fieldId === fieldId);
  if (field === undefined) throw new Error(`the store declares no field \`${fieldId}\``);
  return field;
}

/** The English text of one declared option. */
function labelOf(document: AuthoringDocument, fieldId: string, code: string | number): string {
  const option = document.fields
    .find((field) => field.fieldId === fieldId)
    ?.options?.find((entry) => String(entry.code) === String(code));
  if (option === undefined) throw new Error(`the field declares no option \`${String(code)}\``);
  return document.messages[option.labelKey]?.['en'] ?? '';
}

/** A chooser declaring `A` and `B` under the codes `option_1` and `option_2`. */
function chooserStore(): AuthoringStore {
  const store = createAuthoringStore(
    createEmptySchema({ schemaId: 'choice_codes', defaultLocale: 'en', locales: ['en'] }),
  );
  const added = store.dispatch({
    kind: 'addField',
    field: {
      fieldId: 'f_choice',
      label: 'Choice',
      primitive: 'string',
      control: 'select',
      options: [
        { code: 'option_1', label: 'A' },
        { code: 'option_2', label: 'B' },
      ],
    },
  });
  if (!added.ok) throw new Error(added.refusal.detail);
  return store;
}

/** A five-point rating whose codes are the points a record stores. */
function ratingStore(): AuthoringStore {
  const store = createAuthoringStore(
    createEmptySchema({ schemaId: 'rating_points', defaultLocale: 'en', locales: ['en'] }),
  );
  const added = store.dispatch({
    kind: 'addField',
    field: {
      fieldId: 'f_rating',
      label: 'Rating',
      primitive: 'integer',
      control: 'rating',
      options: [1, 2, 3, 4, 5].map((point) => ({ code: point, label: String(point) })),
    },
  });
  if (!added.ok) throw new Error(added.refusal.detail);
  return store;
}

/** Types one choices list into the rail's textarea and commits it on blur. */
function commitChoices(lines: readonly string[]): void {
  const textarea = screen.getByLabelText('Choices, one per line');
  fireEvent.change(textarea, { target: { value: lines.join('\n') } });
  fireEvent.blur(textarea);
}

describe('the choices textarea and the codes a record holds', () => {
  it('keeps A and B’s codes when a line is prepended, minting exactly one new code', () => {
    const store = chooserStore();
    const reported: AuthoringCommand[] = [];
    const outcomes: string[] = [];
    render(
      <ChoiceRail
        store={store}
        fieldId="f_choice"
        onOutcome={(text) => outcomes.push(text)}
        onCommands={(commands) => reported.push(...commands)}
      />,
    );

    commitChoices(['New', 'A', 'B']);

    expect(outcomes.at(-1)).toBe('ok');
    const document = store.getState().document;
    const options = fieldOf(store, 'f_choice').options ?? [];
    expect(options).toHaveLength(3);
    expect(labelOf(document, 'f_choice', 'option_1')).toBe('A');
    expect(labelOf(document, 'f_choice', 'option_2')).toBe('B');
    const minted = options.filter(
      (option) => option.code !== 'option_1' && option.code !== 'option_2',
    );
    expect(minted).toHaveLength(1);
    expect(labelOf(document, 'f_choice', minted[0]?.code ?? '')).toBe('New');
    // One option was declared, with a code no existing record names.
    expect(reported).toHaveLength(1);
    expect(reported[0]).toMatchObject({ kind: 'addOption', fieldId: 'f_choice', label: 'New' });
  });

  it('renames in place without minting a code, so its text stays under the same identity', () => {
    const store = chooserStore();
    const outcomes: string[] = [];
    render(
      <ChoiceRail
        store={store}
        fieldId="f_choice"
        onOutcome={(text) => outcomes.push(text)}
        onCommands={() => undefined}
      />,
    );

    commitChoices(['Fix', 'B']);

    expect(outcomes.at(-1)).toBe('ok');
    const options = fieldOf(store, 'f_choice').options ?? [];
    expect(options.map((option) => option.code)).toEqual(['option_1', 'option_2']);
    expect(labelOf(store.getState().document, 'f_choice', 'option_1')).toBe('Fix');
  });

  it('adds a sixth point to an integer rating as the number 6 and still builds', () => {
    const store = ratingStore();
    const reported: AuthoringCommand[] = [];
    const outcomes: string[] = [];
    render(
      <ChoiceRail
        store={store}
        fieldId="f_rating"
        onOutcome={(text) => outcomes.push(text)}
        onCommands={(commands) => reported.push(...commands)}
      />,
    );

    commitChoices(['1', '2', '3', '4', '5', '6']);

    expect(outcomes.at(-1)).toBe('ok');
    expect(reported).toHaveLength(1);
    expect(reported[0]).toMatchObject({ kind: 'addOption', fieldId: 'f_rating', code: 6 });
    const options = fieldOf(store, 'f_rating').options ?? [];
    expect(options.map((option) => option.code)).toEqual([1, 2, 3, 4, 5, 6]);
    const built = buildDocument(store.getState().document);
    expect(built.ok).toBe(true);
    expect(built.ok ? [] : built.diagnostics).toEqual([]);
  });
});
