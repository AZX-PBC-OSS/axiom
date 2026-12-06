import { describe, expect, it } from 'vitest';
import { createAuthoringStore, createEmptySchema } from '@azx-pbc/axiom-builder';
import type { AuthoringCommand, AuthoringStore } from '@azx-pbc/axiom-builder';

function dispatchOk(store: AuthoringStore, command: AuthoringCommand): void {
  const outcome = store.dispatch(command);
  if (!outcome.ok) {
    throw new Error(
      `${command.kind} refused (${outcome.refusal.code} at ${outcome.refusal.path}): ${outcome.refusal.detail}`,
    );
  }
}

function storeWithSharedKeyGate(): AuthoringStore {
  const store = createAuthoringStore(
    createEmptySchema({
      schemaId: 'gate_item_rekey',
      locales: ['en', 'es'],
      defaultLocale: 'en',
    }),
  );
  dispatchOk(store, {
    kind: 'addField',
    field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
  });
  dispatchOk(store, {
    kind: 'addRule',
    rule: {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      messageKey: 'shared.gate',
      expression: { mode: 'advanced', source: 'true' },
      gate: {
        hard: true,
        items: [
          {
            itemId: 'i_note',
            messageKey: 'shared.gate',
            expression: { mode: 'advanced', source: 'present(f_note)' },
          },
        ],
      },
    },
  });
  dispatchOk(store, {
    kind: 'setMessageText',
    messageKey: 'shared.gate',
    locale: 'en',
    text: 'Shared gate message.',
  });
  dispatchOk(store, {
    kind: 'setMessageText',
    messageKey: 'shared.gate',
    locale: 'es',
    text: 'Mensaje compartido.',
  });
  return store;
}

describe('editing a gate item with a stated messageKey', () => {
  it('honors a newly stated item.messageKey instead of overwriting the old shared message slot', () => {
    const store = storeWithSharedKeyGate();

    dispatchOk(store, {
      kind: 'editRule',
      ruleId: 'r_gate',
      rule: {
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_note',
              messageKey: 'gate.r_gate.i_note_custom',
              message: 'Write at least six characters.',
              expression: { mode: 'advanced', source: 'len(f_note) > 5' },
            },
          ],
        },
      },
    });

    const document = store.getState().document;
    const rule = document.rules?.[0];
    expect(rule?.messageKey).toBe('shared.gate');
    expect(rule?.gate?.items[0]).toEqual({
      itemId: 'i_note',
      expr: 'len(f_note) > 5',
      messageKey: 'gate.r_gate.i_note_custom',
    });
    // The shared rule-level slot is preserved verbatim, while the item's new slot holds the new text.
    expect(document.messages['shared.gate']).toEqual({
      en: 'Shared gate message.',
      es: 'Mensaje compartido.',
    });
    expect(document.messages['gate.r_gate.i_note_custom']).toEqual({
      en: 'Write at least six characters.',
    });
  });

  it('moves an existing gate item to a textless messageKey and prunes its unshared prior slot', () => {
    const store = createAuthoringStore(
      createEmptySchema({
        schemaId: 'gate_item_rekey_textless',
        locales: ['en'],
        defaultLocale: 'en',
      }),
    );
    dispatchOk(store, {
      kind: 'addField',
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
    });
    dispatchOk(store, {
      kind: 'addRule',
      rule: {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        message: 'Gate blocked.',
        expression: { mode: 'advanced', source: 'true' },
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_note',
              message: 'Add a note.',
              expression: { mode: 'advanced', source: 'present(f_note)' },
            },
          ],
        },
      },
    });

    dispatchOk(store, {
      kind: 'editRule',
      ruleId: 'r_gate',
      rule: {
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_note',
              messageKey: 'gate.custom.note',
              expression: { mode: 'advanced', source: 'len(f_note) > 3' },
            },
          ],
        },
      },
    });

    const document = store.getState().document;
    expect(document.rules?.[0]?.gate?.items[0]?.messageKey).toBe('gate.custom.note');
    expect(document.messages).not.toHaveProperty('gate.r_gate.i_note');
    expect(document.messages['rule.r_gate']).toEqual({ en: 'Gate blocked.' });

    dispatchOk(store, {
      kind: 'setMessageText',
      messageKey: 'gate.custom.note',
      locale: 'en',
      text: 'Provide a longer note.',
    });
    expect(store.getState().document.messages['gate.custom.note']).toEqual({
      en: 'Provide a longer note.',
    });
  });

  it('keeps an existing gate item’s prior messageKey and translations when item.messageKey is omitted', () => {
    const store = storeWithSharedKeyGate();

    dispatchOk(store, {
      kind: 'editRule',
      ruleId: 'r_gate',
      rule: {
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_note',
              message: 'Updated shared gate message.',
              expression: { mode: 'advanced', source: 'len(f_note) > 2' },
            },
          ],
        },
      },
    });

    const document = store.getState().document;
    expect(document.rules?.[0]?.gate?.items[0]?.messageKey).toBe('shared.gate');
    expect(document.messages['shared.gate']).toEqual({
      en: 'Updated shared gate message.',
      es: 'Mensaje compartido.',
    });
  });

  it('refuses rekeying an existing gate item onto a foreign field’s or rule’s message slot', () => {
    const store = createAuthoringStore(
      createEmptySchema({
        schemaId: 'gate_item_rekey_foreign',
        locales: ['en'],
        defaultLocale: 'en',
      }),
    );
    dispatchOk(store, {
      kind: 'addField',
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
    });
    dispatchOk(store, {
      kind: 'addRule',
      rule: {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        message: 'Gate blocked.',
        expression: { mode: 'advanced', source: 'true' },
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_note',
              message: 'Add a note.',
              expression: { mode: 'advanced', source: 'present(f_note)' },
            },
          ],
        },
      },
    });
    const before = store.getState();

    // Adopting a field's catalogue slot (key-only) is refused.
    expect(
      store.dispatch({
        kind: 'editRule',
        ruleId: 'r_gate',
        rule: {
          gate: {
            hard: true,
            items: [
              {
                itemId: 'i_note',
                messageKey: 'field.f_note',
                expression: { mode: 'advanced', source: 'present(f_note)' },
              },
            ],
          },
        },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'DUPLICATE_ID', path: '$.rules' } });
    expect(store.getState()).toBe(before);

    // Adopting the rule's own protected messageKey without owning it is also refused.
    expect(
      store.dispatch({
        kind: 'editRule',
        ruleId: 'r_gate',
        rule: {
          gate: {
            hard: true,
            items: [
              {
                itemId: 'i_note',
                messageKey: 'rule.r_gate',
                expression: { mode: 'advanced', source: 'present(f_note)' },
              },
            ],
          },
        },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'DUPLICATE_ID', path: '$.rules' } });
    expect(store.getState()).toBe(before);
  });

  it('refuses two gate items in one edit colliding on a newly stated messageKey', () => {
    const store = createAuthoringStore(
      createEmptySchema({
        schemaId: 'gate_item_rekey_collision',
        locales: ['en'],
        defaultLocale: 'en',
      }),
    );
    dispatchOk(store, {
      kind: 'addField',
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
    });
    dispatchOk(store, {
      kind: 'addRule',
      rule: {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        message: 'Gate blocked.',
        expression: { mode: 'advanced', source: 'true' },
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_one',
              message: 'First item.',
              expression: { mode: 'advanced', source: 'present(f_note)' },
            },
            {
              itemId: 'i_two',
              message: 'Second item.',
              expression: { mode: 'advanced', source: 'len(f_note) > 2' },
            },
          ],
        },
      },
    });
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'editRule',
      ruleId: 'r_gate',
      rule: {
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_one',
              messageKey: 'gate.shared_new',
              expression: { mode: 'advanced', source: 'present(f_note)' },
            },
            {
              itemId: 'i_two',
              messageKey: 'gate.shared_new',
              expression: { mode: 'advanced', source: 'len(f_note) > 2' },
            },
          ],
        },
      },
    });

    expect(outcome).toMatchObject({
      ok: false,
      refusal: { code: 'DUPLICATE_ID', path: '$.rules' },
    });
    expect(store.getState()).toBe(before);
  });

  it('refuses a new gate item whose minted key collides with a restated item’s prior key and preserves the original message', () => {
    const store = createAuthoringStore(
      createEmptySchema({
        schemaId: 'gate_item_minted_collision',
        locales: ['en'],
        defaultLocale: 'en',
      }),
    );
    dispatchOk(store, {
      kind: 'addField',
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
    });
    dispatchOk(store, {
      kind: 'addRule',
      rule: {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        message: 'Gate blocked.',
        expression: { mode: 'advanced', source: 'true' },
        gate: {
          hard: true,
          items: [
            {
              itemId: 'item_a',
              messageKey: 'gate.r_gate.item_b',
              message: 'Original item A message.',
              expression: { mode: 'advanced', source: 'present(f_note)' },
            },
          ],
        },
      },
    });
    const before = store.getState();

    // `item_a` is restated textlessly under its prior key `gate.r_gate.item_b`, while new `item_b`
    // omits `messageKey` and would mint that same key `gate.r_gate.item_b`.
    const outcome = store.dispatch({
      kind: 'editRule',
      ruleId: 'r_gate',
      rule: {
        gate: {
          hard: true,
          items: [
            {
              itemId: 'item_a',
              messageKey: 'gate.r_gate.item_b',
              expression: { mode: 'advanced', source: 'present(f_note)' },
            },
            {
              itemId: 'item_b',
              message: 'New item B message.',
              expression: { mode: 'advanced', source: 'len(f_note) > 3' },
            },
          ],
        },
      },
    });

    expect(outcome).toMatchObject({
      ok: false,
      refusal: { code: 'DUPLICATE_ID', path: '$.rules' },
    });
    expect(store.getState()).toBe(before);
    expect(store.getState().document.messages['gate.r_gate.item_b']).toEqual({
      en: 'Original item A message.',
    });
  });
});
