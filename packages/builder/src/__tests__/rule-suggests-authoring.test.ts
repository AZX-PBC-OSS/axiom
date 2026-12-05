import { printExpr } from '@azx-pbc/axiom-compiler';
import { describe, expect, it } from 'vitest';
import {
  buildDocument,
  createAuthoringStore,
  createEmptySchema,
  parseCommand,
  readDocument,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type {
  AuthoringCommand,
  AuthoringDocument,
  AuthoringStore,
  DispatchOutcome,
} from '@azx-pbc/axiom-builder';
import { suggestionMessageKey } from '../schema/document.js';

/**
 * The journey an author takes to offer a way past a failing check, end to end.
 *
 * A check's alternatives are authored as source, saved as JSON, read back, and compiled onto the
 * rule the runtime evaluates; the undo step behind the edit restores the exact bytes the document
 * had. The compiler's own refusals for these members are its suite's; this one proves the store,
 * the reader and the compiler agree about the same authored bytes.
 */

const CPU = 'f_cpu';
const RAM = 'f_ram';
const NOTE = 'f_note';

function commit(store: AuthoringStore, outcome: DispatchOutcome): void {
  if (!outcome.ok) throw new Error(`${outcome.refusal.path}: ${outcome.refusal.detail}`);
}

function documentOf(store: AuthoringStore) {
  return store.getState().document;
}

/** A store with one check whose alternatives name a choice and a note. */
function store(): AuthoringStore {
  const created = createAuthoringStore(
    createEmptySchema({ schemaId: 's_suggests', defaultLocale: 'en', locales: ['en'] }),
  );
  commit(
    created,
    created.dispatch({
      kind: 'addField',
      field: {
        fieldId: RAM,
        label: 'Memory',
        primitive: 'string',
        control: 'select',
        options: [
          { code: 'r128', label: '128 GB' },
          { code: 'r64', label: '64 GB' },
        ],
      },
    }),
  );
  commit(
    created,
    created.dispatch({
      kind: 'addField',
      field: { fieldId: CPU, label: 'Processor', primitive: 'string', control: 'text' },
    }),
  );
  commit(
    created,
    created.dispatch({
      kind: 'addField',
      field: { fieldId: NOTE, label: 'Note', primitive: 'string', control: 'text' },
    }),
  );
  commit(
    created,
    created.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_ram',
        kind: 'validate',
        scope: 'field',
        fieldId: RAM,
        message: 'Choose the memory this processor supports.',
        expression: { mode: 'advanced', source: 'f_ram != "r128" or f_cpu == "c40"' },
      },
    }),
  );
  return created;
}

describe('authoring a check’s alternatives', () => {
  it('writes, reloads and compiles the alternative onto the rule', async () => {
    const authoring = store();
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setRuleSuggests',
        ruleId: 'r_ram',
        suggests: [
          {
            label: { text: 'Use 64 GB' },
            operations: [
              { kind: 'value', ref: { fieldId: RAM }, value: '"r64"' },
              { kind: 'remove', ref: { fieldId: NOTE } },
            ],
          },
        ],
      }),
    );

    const bytes = serializeDocument(documentOf(authoring));
    const loaded = readDocument(JSON.parse(bytes));
    if (!loaded.ok) throw new Error(`${loaded.refusal.path}: ${loaded.refusal.detail}`);
    expect(serializeDocument(loaded.document)).toBe(bytes);

    const built = buildDocument(loaded.document);
    if (!built.ok) {
      throw new Error(built.diagnostics.map((entry) => `${entry.code} ${entry.detail}`).join('\n'));
    }
    const rule = (built.schema.rules ?? []).find((entry) => entry.ruleId === 'r_ram');
    const alternative = rule?.suggests?.[0];
    expect(alternative?.labelKey).toBe(suggestionMessageKey('rule.r_ram', 'Use 64 GB'));
    expect(alternative?.operations).toMatchObject([
      { kind: 'value', ref: { fieldId: RAM }, value: { kind: 'literal', value: 'r64' } },
      { kind: 'remove', ref: { fieldId: NOTE } },
    ]);
    const write = alternative?.operations[0];
    const printed =
      write !== undefined && write.kind === 'value' ? printExpr(write.value) : undefined;
    expect(printed !== undefined && printed.ok && printed.source).toBe('"r64"');
  });

  it('keeps an imported alternative key and its translations when an operation changes', () => {
    const initial = documentOf(store());
    const custom: AuthoringDocument = {
      ...initial,
      locales: ['en', 'es'],
      rules: (initial.rules ?? []).map((rule) =>
        rule.ruleId === 'r_ram'
          ? {
              ...rule,
              suggests: [
                {
                  labelKey: 'suggest.memory',
                  operations: [{ kind: 'value', ref: { fieldId: RAM }, value: '"r64"' }],
                },
              ],
            }
          : rule,
      ),
      messages: {
        ...initial.messages,
        'suggest.memory': { en: 'Use 64 GB', es: 'Usa 64 GB' },
      },
    };
    const authoring = createAuthoringStore(custom);

    commit(
      authoring,
      authoring.dispatch({
        kind: 'setRuleSuggests',
        ruleId: 'r_ram',
        suggests: [
          {
            label: { text: 'Use 64 GB' },
            operations: [
              { kind: 'value', ref: { fieldId: RAM }, value: '"r64"' },
              { kind: 'remove', ref: { fieldId: NOTE } },
            ],
          },
        ],
      }),
    );

    const rule = documentOf(authoring).rules?.find((declared) => declared.ruleId === 'r_ram');
    expect(rule?.suggests?.[0]?.labelKey).toBe('suggest.memory');
    expect(documentOf(authoring).messages['suggest.memory']).toEqual({
      en: 'Use 64 GB',
      es: 'Usa 64 GB',
    });
  });

  it('keeps an alternative’s key when its label is written in a language this command does not state', () => {
    const initial = documentOf(store());
    const custom: AuthoringDocument = {
      ...initial,
      locales: ['en', 'es'],
      rules: (initial.rules ?? []).map((rule) =>
        rule.ruleId === 'r_ram'
          ? {
              ...rule,
              suggests: [
                {
                  labelKey: 'suggest.memory',
                  operations: [{ kind: 'value', ref: { fieldId: RAM }, value: '"r64"' }],
                },
              ],
            }
          : rule,
      ),
      messages: { ...initial.messages, 'suggest.memory': { es: 'Usa 64 GB' } },
    };
    const authoring = createAuthoringStore(custom);

    commit(
      authoring,
      authoring.dispatch({
        kind: 'setRuleSuggests',
        ruleId: 'r_ram',
        suggests: [
          {
            label: { key: 'suggest.memory' },
            operations: [
              { kind: 'value', ref: { fieldId: RAM }, value: '"r64"' },
              { kind: 'remove', ref: { fieldId: NOTE } },
            ],
          },
        ],
      }),
    );

    const rule = documentOf(authoring).rules?.find((declared) => declared.ruleId === 'r_ram');
    expect(rule?.suggests?.[0]?.labelKey).toBe('suggest.memory');
    // The slot keeps the one sentence it holds: no English text is invented to fill a gap nobody
    // has written yet.
    expect(documentOf(authoring).messages['suggest.memory']).toEqual({ es: 'Usa 64 GB' });
  });

  it('refuses a label key another member already states', () => {
    const authoring = store();
    const messageKey = documentOf(authoring).rules?.find(
      (declared) => declared.ruleId === 'r_ram',
    )?.messageKey;
    if (messageKey === undefined) throw new Error('the fixture rule states a message key');

    const refused = authoring.dispatch({
      kind: 'setRuleSuggests',
      ruleId: 'r_ram',
      suggests: [
        {
          label: { key: messageKey },
          operations: [{ kind: 'value', ref: { fieldId: RAM }, value: '"r64"' }],
        },
      ],
    });

    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.refusal.code).toBe('DUPLICATE_ID');
    expect(refused.refusal.detail).toContain('already');
  });

  it.each(['addRule', 'setRuleSuggests'] as const)(
    'refuses two key-only alternatives that claim one slot through %s',
    (commandKind) => {
      const authoring = store();
      const label = { key: 'suggest.shared' } as const;
      const suggests = [
        {
          label,
          operations: [{ kind: 'value' as const, ref: { fieldId: RAM }, value: '"r64"' }],
        },
        {
          label,
          operations: [{ kind: 'remove' as const, ref: { fieldId: NOTE } }],
        },
      ];
      const command: AuthoringCommand =
        commandKind === 'addRule'
          ? {
              kind: 'addRule',
              rule: {
                ruleId: 'r_keyed',
                kind: 'validate',
                scope: 'field',
                fieldId: RAM,
                message: 'Choose supported memory.',
                expression: { mode: 'advanced', source: 'f_ram != "r128"' },
                suggests,
              },
            }
          : { kind: 'setRuleSuggests', ruleId: 'r_ram', suggests };

      const refused = authoring.dispatch(command);

      expect(refused.ok).toBe(false);
      if (refused.ok) return;
      expect(refused.refusal.code).toBe('DUPLICATE_ID');
      expect(documentOf(authoring).messages['suggest.shared']).toBeUndefined();
      if (commandKind === 'addRule') {
        expect(documentOf(authoring).rules?.some((rule) => rule.ruleId === 'r_keyed')).toBe(false);
      }
    },
  );

  it('refuses a key-only alternative that claims a literal sibling’s slot when adding a rule', () => {
    const authoring = store();
    const text = 'Use 64 GB';
    const shared = suggestionMessageKey('rule.r_keyed', text);

    const refused = authoring.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_keyed',
        kind: 'validate',
        scope: 'field',
        fieldId: RAM,
        message: 'Choose supported memory.',
        expression: { mode: 'advanced', source: 'f_ram != "r128"' },
        suggests: [
          {
            label: { text },
            operations: [{ kind: 'value', ref: { fieldId: RAM }, value: '"r64"' }],
          },
          {
            label: { key: shared },
            operations: [{ kind: 'remove', ref: { fieldId: NOTE } }],
          },
        ],
      },
    });

    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.refusal.code).toBe('DUPLICATE_ID');
    expect(documentOf(authoring).rules?.some((rule) => rule.ruleId === 'r_keyed')).toBe(false);
    expect(documentOf(authoring).messages[shared]).toBeUndefined();
  });

  it('refuses a literal alternative that mints the rule’s key-only message slot', () => {
    const authoring = store();
    const text = 'Use 64 GB';
    const shared = suggestionMessageKey('rule.r_keyed', text);

    const refused = authoring.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_keyed',
        kind: 'validate',
        scope: 'field',
        fieldId: RAM,
        messageKey: shared,
        expression: { mode: 'advanced', source: 'f_ram != "r128"' },
        suggests: [
          {
            label: { text },
            operations: [{ kind: 'value', ref: { fieldId: RAM }, value: '"r64"' }],
          },
        ],
      },
    });

    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.refusal.code).toBe('DUPLICATE_ID');
    expect(documentOf(authoring).rules?.some((rule) => rule.ruleId === 'r_keyed')).toBe(false);
    expect(documentOf(authoring).messages[shared]).toBeUndefined();
  });

  it.each([
    ['a text and a key', { text: 'Use 64 GB', key: 'suggest.memory' }],
    ['neither', {}],
  ])('refuses a label that states %s', (_case, label) => {
    const parsed = parseCommand({
      kind: 'setRuleSuggests',
      ruleId: 'r_ram',
      suggests: [{ label, operations: [{ kind: 'value', ref: { fieldId: RAM }, value: '"r64"' }] }],
    });

    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.refusal.code).toBe('MALFORMED_COMMAND');
    expect(parsed.refusal.path).toBe('#.suggests[0].label');
    expect(parsed.refusal.detail).toContain('`text`');
    expect(parsed.refusal.detail).toContain('`key`');
  });

  it('undoes, redoes and re-reads the bytes the document had', () => {
    const authoring = store();
    const before = serializeDocument(documentOf(authoring));
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setRuleSuggests',
        ruleId: 'r_ram',
        suggests: [
          {
            label: { text: 'Use 64 GB' },
            operations: [{ kind: 'value', ref: { fieldId: RAM }, value: '"r64"' }],
          },
        ],
      }),
    );
    const edited = serializeDocument(documentOf(authoring));
    expect(edited).not.toBe(before);
    // The alternative's sentence is filed under the check's own namespace.
    expect(documentOf(authoring).messages).toHaveProperty(
      suggestionMessageKey('rule.r_ram', 'Use 64 GB'),
    );

    authoring.undo();
    expect(serializeDocument(documentOf(authoring))).toBe(before);
    expect(documentOf(authoring).messages).not.toHaveProperty(
      suggestionMessageKey('rule.r_ram', 'Use 64 GB'),
    );

    authoring.redo();
    expect(serializeDocument(documentOf(authoring))).toBe(edited);
    // A reload is what the host saves and reads back, so the edit is proved by the bytes rather
    // than by the store state that produced them.
    const loaded = readDocument(JSON.parse(edited));
    if (!loaded.ok) throw new Error(`${loaded.refusal.path}: ${loaded.refusal.detail}`);
    expect(serializeDocument(loaded.document)).toBe(edited);
  });

  it('keeps two consecutive alternative-list dispatches as two undo steps', () => {
    const authoring = store();
    const before = serializeDocument(documentOf(authoring));
    const first = authoring.dispatch({
      kind: 'setRuleSuggests',
      ruleId: 'r_ram',
      suggests: [
        {
          label: { text: 'Use 64 GB' },
          operations: [{ kind: 'value', ref: { fieldId: RAM }, value: '"r64"' }],
        },
      ],
    });
    commit(authoring, first);
    const afterFirst = serializeDocument(documentOf(authoring));
    const second = authoring.dispatch({
      kind: 'setRuleSuggests',
      ruleId: 'r_ram',
      suggests: [
        {
          label: { text: 'Switch to the 40-core processor' },
          operations: [{ kind: 'value', ref: { fieldId: CPU }, value: '"c40"' }],
        },
      ],
    });
    commit(authoring, second);
    const afterSecond = serializeDocument(documentOf(authoring));

    // `coalesceKeyOf` states none for this command, so these guard a future change rather than
    // witness one.
    expect(first.ok && first.effects.coalesced).toBe(false);
    expect(second.ok && second.effects.coalesced).toBe(false);
    expect(afterSecond).not.toBe(afterFirst);

    authoring.undo();
    expect(serializeDocument(documentOf(authoring))).toBe(afterFirst);
    authoring.undo();
    expect(serializeDocument(documentOf(authoring))).toBe(before);
  });

  it('states the same document and the same refusal as the edit it delegates to', () => {
    const SUGGESTS = [
      {
        label: { text: 'Use 64 GB' },
        operations: [{ kind: 'value' as const, ref: { fieldId: RAM }, value: '"r64"' }],
      },
    ];
    const viaCommand = store();
    const viaEdit = store();
    commit(
      viaCommand,
      viaCommand.dispatch({ kind: 'setRuleSuggests', ruleId: 'r_ram', suggests: SUGGESTS }),
    );
    commit(
      viaEdit,
      viaEdit.dispatch({ kind: 'editRule', ruleId: 'r_ram', rule: { suggests: SUGGESTS } }),
    );
    expect(serializeDocument(documentOf(viaCommand))).toBe(serializeDocument(documentOf(viaEdit)));

    // The command has no refusal of its own: an unknown rule is refused exactly as `editRule`
    // refuses it, with the same code, path and repair.
    const missingCommand = viaCommand.dispatch({
      kind: 'setRuleSuggests',
      ruleId: 'r_absent',
      suggests: SUGGESTS,
    });
    const missingEdit = viaEdit.dispatch({
      kind: 'editRule',
      ruleId: 'r_absent',
      rule: { suggests: SUGGESTS },
    });
    if (missingCommand.ok) throw new Error('an absent rule was accepted by setRuleSuggests');
    if (missingEdit.ok) throw new Error('an absent rule was accepted by editRule');
    expect(missingCommand.refusal).toEqual(missingEdit.refusal);
    expect(missingCommand.refusal.path).toBe('$.rules');
  });

  it('refuses a non-validate rule even when the list is cleared, as the command states', () => {
    const authoring = store();
    commit(
      authoring,
      authoring.dispatch({
        kind: 'addRule',
        rule: {
          ruleId: 'r_compute',
          kind: 'compute',
          scope: 'field',
          fieldId: CPU,
          expression: { mode: 'advanced', source: '"c40"' },
        },
      }),
    );

    const refused = authoring.dispatch({
      kind: 'setRuleSuggests',
      ruleId: 'r_compute',
      suggests: null,
    });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.refusal.code).toBe('MALFORMED_COMMAND');
    expect(refused.refusal.path).toBe('$.rules');
    expect(refused.refusal.detail).toBe(
      'rule `r_compute` is a `compute`; only a `validate` rule offers alternatives, because the other kinds state a branch rather than a verdict',
    );
  });

  it('mints a label key rather than reusing one the rule message already names', () => {
    const initial = documentOf(store());
    const rule = initial.rules?.find((declared) => declared.ruleId === 'r_ram');
    if (rule?.messageKey === undefined) throw new Error('the fixture rule states a message key');
    const messageKey = rule.messageKey;
    const label = initial.messages[messageKey]?.['en'];
    if (label === undefined) throw new Error('the fixture files the rule message');
    const operations = [{ kind: 'value' as const, ref: { fieldId: RAM }, value: '"r64"' }];
    // A hand-authored document may file an alternative's label under the rule's own message key.
    // Its text then matches a new label of the same words, but that sentence is the rule's to state,
    // so the alternative gets its canonical key instead of rewriting it.
    const custom: AuthoringDocument = {
      ...initial,
      rules: (initial.rules ?? []).map((declared) =>
        declared.ruleId === 'r_ram'
          ? { ...declared, suggests: [{ labelKey: messageKey, operations }] }
          : declared,
      ),
    };
    const authoring = createAuthoringStore(custom);

    commit(
      authoring,
      authoring.dispatch({
        kind: 'setRuleSuggests',
        ruleId: 'r_ram',
        suggests: [{ label: { text: label }, operations }],
      }),
    );

    const edited = documentOf(authoring).rules?.find((declared) => declared.ruleId === 'r_ram');
    const minted = suggestionMessageKey('rule.r_ram', label);
    expect(edited?.messageKey).toBe(messageKey);
    expect(edited?.suggests?.[0]?.labelKey).toBe(minted);
    expect(documentOf(authoring).messages[messageKey]).toEqual({ en: label });
    expect(documentOf(authoring).messages[minted]).toEqual({ en: label });
  });
});
