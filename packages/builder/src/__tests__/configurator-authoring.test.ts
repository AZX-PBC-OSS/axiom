import { describe, expect, it } from 'vitest';
import {
  createAuthoringStore,
  createEmptySchema,
  readDocument,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type { AuthoringStore, DispatchOutcome } from '@azx-pbc/axiom-builder';
import { describeCommand } from '../store/steps.js';
import {
  optionAvailabilityMessageKey,
  optionMessageKey,
  suggestionMessageKey,
} from '../schema/document.js';

/**
 * The two commands that author the configurator surface: a declared option's availability, and a
 * validate rule's alternatives.
 *
 * The store's job here is the authored document: the condition an option is limited to, the
 * sentence and arguments a reader is shown, the alternatives offered, and the message keys those
 * sentences are filed under. The compiler's refusals for the same members are its own suite's, so
 * this one proves the store writes what the closed metaschema admits and that a draft it wrote
 * loads back byte for byte.
 */

const CPU = 'f_cpu';
const RAM = 'f_ram';

function commit(store: AuthoringStore, outcome: DispatchOutcome): void {
  if (!outcome.ok) throw new Error(`${outcome.refusal.path}: ${outcome.refusal.detail}`);
}

function documentOf(store: AuthoringStore) {
  return store.getState().document;
}

function optionOf(store: AuthoringStore, fieldId: string, code: string) {
  return documentOf(store)
    .fields.find((field) => field.fieldId === fieldId)
    ?.options?.find((option) => option.code === code);
}

/** A store whose option domains and one validate rule are already declared. */
function store(): AuthoringStore {
  const created = createAuthoringStore(
    createEmptySchema({ schemaId: 's_configurator', defaultLocale: 'en', locales: ['en'] }),
  );
  commit(
    created,
    created.dispatch({
      kind: 'addField',
      field: {
        fieldId: CPU,
        label: 'Processor',
        primitive: 'string',
        control: 'select',
        options: [
          { code: 'c40', label: '40-core' },
          { code: 'c24', label: '24-core' },
        ],
      },
    }),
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
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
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

function storeWithOptionLabelKey(labelKey: string): AuthoringStore {
  const authoring = store();
  const document = documentOf(authoring);
  const option = document.fields
    .find((field) => field.fieldId === CPU)
    ?.options?.find((declared) => declared.code === 'c24');
  if (option === undefined) throw new Error('the fixture states no c24 option');
  return createAuthoringStore({
    ...document,
    fields: document.fields.map((field) =>
      field.fieldId === CPU
        ? {
            ...field,
            options: (field.options ?? []).map((declared) =>
              declared.code === 'c24' ? { ...declared, labelKey } : declared,
            ),
          }
        : field,
    ),
    messages: { ...document.messages, [labelKey]: { en: '24-core' } },
  });
}

function storeWithRuleMessageKey(messageKey: string): AuthoringStore {
  const authoring = store();
  const document = documentOf(authoring);
  const rule = document.rules?.find((declared) => declared.ruleId === 'r_ram');
  if (rule === undefined) throw new Error('the fixture states no r_ram rule');
  return createAuthoringStore({
    ...document,
    rules: [{ ...rule, messageKey }],
    messages: { ...document.messages, [messageKey]: { en: 'Original validation message' } },
  });
}

describe('setOptionAvailability', () => {
  it('states the condition, files its reason, and keeps the option identity', () => {
    const authoring = store();
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability: {
          availableWhen: 'f_cpu != "c40"',
          reason: { text: 'The 24-core processor does not support this configuration.' },
        },
      }),
    );
    const option = optionOf(authoring, CPU, 'c24');
    expect(option).toMatchObject({
      code: 'c24',
      labelKey: 'option.f_cpu.c24',
      availableWhen: 'f_cpu != "c40"',
      unavailableMessageKey: optionAvailabilityMessageKey([CPU], 'c24'),
    });
    // The sentence is filed in the document's one locale, so a renderer resolves the member.
    expect(documentOf(authoring).messages[optionAvailabilityMessageKey([CPU], 'c24')]?.['en']).toBe(
      'The 24-core processor does not support this configuration.',
    );
  });

  it('clears every member with null, and drops the sentence nothing names any more', () => {
    const authoring = store();
    const reasonKey = optionAvailabilityMessageKey([CPU], 'c24');
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability: { availableWhen: 'true', reason: { text: 'Not with this processor.' } },
      }),
    );
    expect(documentOf(authoring).messages[reasonKey]).toBeDefined();
    const cleared = authoring.dispatch({
      kind: 'setOptionAvailability',
      fieldId: CPU,
      code: 'c24',
      availability: null,
    });
    expect(cleared.ok && cleared.effects.coalesced).toBe(false);
    expect(optionOf(authoring, CPU, 'c24')).toEqual({
      code: 'c24',
      labelKey: 'option.f_cpu.c24',
    });
    expect(documentOf(authoring).messages[reasonKey]).toBeUndefined();
  });

  it('rewrites its own reason rather than colliding with the sentence it already filed', () => {
    const authoring = store();
    const restated = (reason: string): DispatchOutcome =>
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability: { availableWhen: 'f_cpu != "c40"', reason: { text: reason } },
      });
    commit(authoring, restated('First sentence.'));
    // The key belongs to this option, so stating a new sentence beside it is the edit rather than
    // a second filing under a key the catalogue already holds.
    commit(authoring, restated('Second sentence.'));
    expect(documentOf(authoring).messages[optionAvailabilityMessageKey([CPU], 'c24')]?.['en']).toBe(
      'Second sentence.',
    );
  });

  it('carries an option’s own alternatives, minting one label key per alternative', () => {
    const authoring = store();
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability: {
          availableWhen: 'f_cpu != "c40"',
          suggests: [
            {
              label: { text: 'Switch the processor' },
              operations: [{ kind: 'value', ref: { fieldId: CPU }, value: '"c40"' }],
            },
          ],
        },
      }),
    );
    const labelKey = suggestionMessageKey(optionMessageKey([CPU], 'c24'), 'Switch the processor');
    expect(optionOf(authoring, CPU, 'c24')?.suggests).toEqual([
      {
        labelKey,
        operations: [{ kind: 'value', ref: { fieldId: CPU }, value: '"c40"' }],
      },
    ]);
    expect(documentOf(authoring).messages[labelKey]?.['en']).toBe('Switch the processor');
  });

  it('keeps an availability reason distinct from another option’s label key', () => {
    const authoring = store();
    commit(
      authoring,
      authoring.dispatch({
        kind: 'addOption',
        fieldId: CPU,
        code: 'c24_unavailable',
        label: 'A different processor',
      }),
    );
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability: { availableWhen: 'false', reason: { text: 'Not with this processor.' } },
      }),
    );

    expect(optionOf(authoring, CPU, 'c24')?.unavailableMessageKey).not.toBe(
      optionOf(authoring, CPU, 'c24_unavailable')?.labelKey,
    );
    expect(documentOf(authoring).messages['option.f_cpu.c24_unavailable']?.['en']).toBe(
      'A different processor',
    );
  });

  it('refuses a reason that would overwrite the option’s own label', () => {
    const labelKey = optionAvailabilityMessageKey([CPU], 'c24');
    const authoring = storeWithOptionLabelKey(labelKey);
    const refused = authoring.dispatch({
      kind: 'setOptionAvailability',
      fieldId: CPU,
      code: 'c24',
      availability: { availableWhen: 'false', reason: { text: 'Not with this processor.' } },
    });

    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.refusal.code).toBe('DUPLICATE_ID');
    expect(documentOf(authoring).messages[labelKey]?.['en']).toBe('24-core');
  });

  it('refuses a code the field does not declare, naming the domain it does declare', () => {
    const authoring = store();
    const refused = authoring.dispatch({
      kind: 'setOptionAvailability',
      fieldId: CPU,
      code: 'c8',
      availability: { availableWhen: 'true' },
    });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.refusal.code).toBe('UNKNOWN_OPTION');
    expect(refused.refusal.detail).toContain('`c40`, `c24`');
  });

  it('refuses an argument list with no sentence to fill', () => {
    const authoring = store();
    const refused = authoring.dispatch({
      kind: 'setOptionAvailability',
      fieldId: CPU,
      code: 'c24',
      availability: { availableWhen: 'true', params: { cores: 'f_cpu' } },
    });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.refusal.code).toBe('MALFORMED_COMMAND');
    expect(refused.refusal.detail).toContain('`reason`');
  });

  it('refuses a published field, because availability is what a device reads', () => {
    const authoring = store();
    const published = createAuthoringStore(documentOf(authoring), {
      published: { schemaVersion: 1, fields: [CPU, RAM, 'f_note'], rules: ['r_ram'] },
    });
    const refused = published.dispatch({
      kind: 'setOptionAvailability',
      fieldId: CPU,
      code: 'c24',
      availability: { availableWhen: 'true' },
    });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.refusal.code).toBe('PUBLISHED_FIELD');
  });
});

describe('setRuleSuggests', () => {
  const USE_64_GB = {
    label: { text: 'Use 64 GB' },
    operations: [{ kind: 'value' as const, ref: { fieldId: RAM }, value: '"r64"' }],
  };
  const SUGGESTS = [
    USE_64_GB,
    {
      label: { text: 'Switch to the 40-core processor' },
      operations: [{ kind: 'value' as const, ref: { fieldId: CPU }, value: '"c40"' }],
    },
  ];

  it('files one label key per alternative under the rule, and replaces the list whole', () => {
    const authoring = store();
    commit(
      authoring,
      authoring.dispatch({ kind: 'setRuleSuggests', ruleId: 'r_ram', suggests: SUGGESTS }),
    );
    const rule = documentOf(authoring).rules?.find((declared) => declared.ruleId === 'r_ram');
    const first = suggestionMessageKey('rule.r_ram', 'Use 64 GB');
    expect(rule?.suggests?.map((suggestion) => suggestion.labelKey)).toEqual([
      first,
      suggestionMessageKey('rule.r_ram', 'Switch to the 40-core processor'),
    ]);
    expect(documentOf(authoring).messages[first]?.['en']).toBe('Use 64 GB');

    // A shorter list drops the sentence it no longer names.
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setRuleSuggests',
        ruleId: 'r_ram',
        suggests: [USE_64_GB],
      }),
    );
    expect(
      documentOf(authoring).rules?.find((declared) => declared.ruleId === 'r_ram')?.suggests,
    ).toHaveLength(1);
    expect(
      documentOf(authoring).messages[
        suggestionMessageKey('rule.r_ram', 'Switch to the 40-core processor')
      ],
    ).toBeUndefined();
    expect(documentOf(authoring).messages[first]?.['en']).toBe('Use 64 GB');
  });

  it('clears the list with null and leaves the rule as it was otherwise', () => {
    const authoring = store();
    commit(
      authoring,
      authoring.dispatch({ kind: 'setRuleSuggests', ruleId: 'r_ram', suggests: SUGGESTS }),
    );
    const cleared = authoring.dispatch({
      kind: 'setRuleSuggests',
      ruleId: 'r_ram',
      suggests: null,
    });
    expect(cleared.ok).toBe(true);
    const rule = documentOf(authoring).rules?.find((declared) => declared.ruleId === 'r_ram');
    expect(rule).not.toHaveProperty('suggests');
    expect(rule?.messageKey).toBe('rule.r_ram');
  });

  it.each(['setRuleSuggests', 'editRule'] as const)(
    'refuses an alternative label that would overwrite the rule’s message through %s',
    (command) => {
      const messageKey = suggestionMessageKey('rule.r_ram', 'Use 64 GB');
      const authoring = storeWithRuleMessageKey(messageKey);
      const refused =
        command === 'setRuleSuggests'
          ? authoring.dispatch({ kind: 'setRuleSuggests', ruleId: 'r_ram', suggests: SUGGESTS })
          : authoring.dispatch({ kind: 'editRule', ruleId: 'r_ram', rule: { suggests: SUGGESTS } });

      expect(refused.ok).toBe(false);
      if (refused.ok) return;
      expect(refused.refusal.code).toBe('DUPLICATE_ID');
      expect(documentOf(authoring).messages[messageKey]?.['en']).toBe(
        'Original validation message',
      );
    },
  );

  it('refuses a rule whose kind states a branch rather than a verdict', () => {
    const authoring = store();
    commit(
      authoring,
      authoring.dispatch({
        kind: 'addRule',
        rule: {
          ruleId: 'r_visible',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_note',
          expression: { mode: 'advanced', source: 'f_cpu == "c40"' },
        },
      }),
    );
    const refused = authoring.dispatch({
      kind: 'setRuleSuggests',
      ruleId: 'r_visible',
      suggests: SUGGESTS,
    });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.refusal.code).toBe('MALFORMED_COMMAND');
    expect(refused.refusal.detail).toContain('only a `validate` rule offers alternatives');
  });

  it('refuses a rule the document does not declare', () => {
    const authoring = store();
    const refused = authoring.dispatch({
      kind: 'setRuleSuggests',
      ruleId: 'r_absent',
      suggests: SUGGESTS,
    });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.refusal.code).toBe('UNKNOWN_RULE');
  });

  it('refuses an empty list at the member, because an alternative list states one', () => {
    const authoring = store();
    const refused = authoring.dispatch({
      kind: 'setRuleSuggests',
      ruleId: 'r_ram',
      suggests: [],
    });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.refusal.code).toBe('MALFORMED_COMMAND');
    expect(refused.refusal.path).toBe('#.suggests');
  });

  it('refuses two alternatives whose labels file one message key', () => {
    const authoring = store();
    const refused = authoring.dispatch({
      kind: 'setRuleSuggests',
      ruleId: 'r_ram',
      suggests: [
        USE_64_GB,
        {
          label: { text: 'use 64 gb' },
          operations: [{ kind: 'value', ref: { fieldId: RAM }, value: '"r64"' }],
        },
      ],
    });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    // One label text per key: two alternatives that slug alike would file one sentence in two
    // places, and the second would be unreadable.
    expect(refused.refusal.code).toBe('DUPLICATE_ID');
    expect(refused.refusal.detail).toContain('file one text');
  });

  it('files distinct non-Latin alternatives under distinct keys', () => {
    const authoring = store();
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setRuleSuggests',
        ruleId: 'r_ram',
        suggests: [
          {
            label: { text: '使用大内存' },
            operations: [{ kind: 'value', ref: { fieldId: RAM }, value: '"r64"' }],
          },
          {
            label: { text: '更换处理器' },
            operations: [{ kind: 'value', ref: { fieldId: CPU }, value: '"c40"' }],
          },
        ],
      }),
    );

    const suggestions = documentOf(authoring).rules?.find(
      (rule) => rule.ruleId === 'r_ram',
    )?.suggests;
    expect(suggestions).toHaveLength(2);
    const firstKey = suggestions?.[0]?.labelKey;
    const secondKey = suggestions?.[1]?.labelKey;
    expect(firstKey).not.toBe(secondKey);
    expect(documentOf(authoring).messages[firstKey ?? '']?.['en']).toBe('使用大内存');
    expect(documentOf(authoring).messages[secondKey ?? '']?.['en']).toBe('更换处理器');
  });
});

describe('the added rule and rule edit carry alternatives too', () => {
  it('adds a validate rule with alternatives and refuses them on another kind', () => {
    const authoring = store();
    commit(
      authoring,
      authoring.dispatch({
        kind: 'addRule',
        rule: {
          ruleId: 'r_ram_alt',
          kind: 'validate',
          scope: 'field',
          fieldId: RAM,
          message: 'The memory is not supported.',
          expression: { mode: 'advanced', source: 'f_ram != "r128"' },
          suggests: [
            {
              label: { text: 'Use 64 GB' },
              operations: [{ kind: 'value', ref: { fieldId: RAM }, value: '"r64"' }],
            },
          ],
        },
      }),
    );
    expect(
      documentOf(authoring).rules?.find((declared) => declared.ruleId === 'r_ram_alt')?.suggests,
    ).toHaveLength(1);

    const refused = authoring.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_enabled_alt',
        kind: 'enabled',
        scope: 'field',
        fieldId: 'f_note',
        expression: { mode: 'advanced', source: 'true' },
        suggests: [
          {
            label: { text: 'Nothing to enable' },
            operations: [{ kind: 'remove', ref: { fieldId: 'f_note' } }],
          },
        ],
      },
    });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.refusal.code).toBe('MALFORMED_COMMAND');
    expect(refused.refusal.path).toBe('#.rule.suggests');
  });

  it('keeps alternatives through an unrelated edit and clears them when stated null', () => {
    const authoring = store();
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
    commit(
      authoring,
      authoring.dispatch({ kind: 'editRule', ruleId: 'r_ram', rule: { severity: 'warn' } }),
    );
    const kept = documentOf(authoring).rules?.find((declared) => declared.ruleId === 'r_ram');
    expect(kept?.severity).toBe('warn');
    expect(kept?.suggests).toHaveLength(1);

    commit(
      authoring,
      authoring.dispatch({ kind: 'editRule', ruleId: 'r_ram', rule: { suggests: null } }),
    );
    expect(
      documentOf(authoring).rules?.find((declared) => declared.ruleId === 'r_ram'),
    ).not.toHaveProperty('suggests');
  });
});

describe('the authored document round-trips', () => {
  it('loads back byte for byte and commits at the candidate gate', () => {
    const authoring = store();
    // A record array gives the alternative a row to add and remove; its natural key is the member
    // a row is identified by, so the template states it.
    commit(
      authoring,
      authoring.dispatch({
        kind: 'addRecordArray',
        array: {
          fieldId: 'f_rows',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          members: [
            {
              kind: 'field',
              field: { fieldId: 'f_key', label: 'Key', primitive: 'string', control: 'text' },
            },
          ],
        },
      }),
    );
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability: {
          availableWhen: 'f_cpu != "c40"',
          reason: { text: 'The {selected} processor does not support this configuration.' },
          params: { selected: 'f_cpu' },
          suggests: [
            {
              label: { text: 'Switch to the 40-core processor' },
              operations: [{ kind: 'value', ref: { fieldId: CPU }, value: '"c40"' }],
            },
          ],
        },
      }),
    );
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
          {
            label: { text: 'Reset the memory and drop the note' },
            operations: [
              { kind: 'null', ref: { fieldId: RAM } },
              { kind: 'remove', ref: { fieldId: 'f_note' } },
              { kind: 'append', fieldId: 'f_rows', row: { f_key: '"row_1"' } },
              { kind: 'removeRow', fieldId: 'f_rows', rowKey: 'row_2' },
            ],
          },
        ],
      }),
    );
    expect(authoring.getState().diagnostics).toEqual([]);
    const bytes = serializeDocument(documentOf(authoring));
    const loaded = readDocument(JSON.parse(bytes));
    if (!loaded.ok) throw new Error(`${loaded.refusal.path}: ${loaded.refusal.detail}`);
    // The reader keeps every member the writer wrote, so a saved draft reloads as the same bytes.
    expect(serializeDocument(loaded.document)).toBe(bytes);
    const loadedOption = loaded.document.fields
      .find((field) => field.fieldId === CPU)
      ?.options?.find((option) => option.code === 'c24');
    expect(loadedOption?.availableWhen).toBe('f_cpu != "c40"');
    expect(loadedOption?.unavailableParams).toEqual({ selected: 'f_cpu' });
  });

  it('is named by the field-removal check through every reference it states', () => {
    const authoring = store();
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: RAM,
        code: 'r128',
        availability: { availableWhen: 'f_cpu == "c40"' },
      }),
    );
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setRuleSuggests',
        ruleId: 'r_ram',
        suggests: [
          {
            label: { text: 'Switch the processor' },
            operations: [
              { kind: 'value', ref: { fieldId: CPU }, value: '"c40"' },
              { kind: 'remove', ref: { fieldId: 'f_note' } },
            ],
          },
        ],
      }),
    );
    // A field's remove is refused while any slot reads it, so the availability condition and the
    // alternative's write and read each keep their field.
    const readByAvailability = authoring.dispatch({ kind: 'removeField', fieldId: CPU });
    expect(readByAvailability.ok).toBe(false);
    if (readByAvailability.ok) return;
    expect(readByAvailability.refusal.code).toBe('INVALID_STRUCTURE');
    expect(readByAvailability.refusal.detail).toContain('reads `f_cpu`');

    // A field only an alternative writes has no other reference, so the alternative's own path is
    // the one the refusal names.
    const writtenBySuggestion = authoring.dispatch({ kind: 'removeField', fieldId: 'f_note' });
    expect(writtenBySuggestion.ok).toBe(false);
    if (writtenBySuggestion.ok) return;
    expect(writtenBySuggestion.refusal.code).toBe('INVALID_STRUCTURE');
    expect(writtenBySuggestion.refusal.path).toBe(
      '$.rules[0].suggests[0].operations[1].ref.fieldId',
    );
    expect(writtenBySuggestion.refusal.detail).toContain('still names `f_note`');
  });

  function rowMemberReadRemoval(availableWhen: string): DispatchOutcome {
    const authoring = createAuthoringStore(
      createEmptySchema({ schemaId: 's_row_configurator', defaultLocale: 'en', locales: ['en'] }),
    );
    commit(
      authoring,
      authoring.dispatch({
        kind: 'addRecordArray',
        array: {
          fieldId: 'f_rows',
          rowKey: { mode: 'assigned' },
          members: [
            {
              kind: 'field',
              field: {
                fieldId: 'f_choice',
                label: 'Choice',
                primitive: 'string',
                control: 'select',
                options: [{ code: 'a', label: 'A' }],
              },
            },
            {
              kind: 'field',
              field: {
                fieldId: 'f_other',
                label: 'Other',
                primitive: 'string',
                control: 'text',
              },
            },
          ],
        },
      }),
    );
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: 'f_choice',
        code: 'a',
        availability: {
          availableWhen,
          suggests: [
            {
              label: { text: 'Copy the other value' },
              operations: [
                {
                  kind: 'value',
                  ref: { fieldId: 'f_choice', rowKey: 'current' },
                  value: '$it.f_other',
                },
              ],
            },
          ],
        },
      }),
    );

    return authoring.dispatch({ kind: 'removeField', fieldId: 'f_other' });
  }

  it('refuses to remove a row member read through $it by option availability', () => {
    const removed = rowMemberReadRemoval('$it.f_other == "x"');
    expect(removed.ok).toBe(false);
    if (removed.ok) return;
    expect(removed.refusal.code).toBe('INVALID_STRUCTURE');
    expect(removed.refusal.path).toBe('$.fields[0].fields[0].options[0].availableWhen');
    expect(removed.refusal.detail).toContain('reads `f_other`');
  });

  it('refuses to remove a row member read through $it by an option suggestion', () => {
    const removed = rowMemberReadRemoval('true');
    expect(removed.ok).toBe(false);
    if (removed.ok) return;
    expect(removed.refusal.code).toBe('INVALID_STRUCTURE');
    expect(removed.refusal.path).toBe(
      '$.fields[0].fields[0].options[0].suggests[0].operations[0].value',
    );
    expect(removed.refusal.detail).toContain('reads `f_other`');
  });

  it('refuses to remove a row member named by an append template', () => {
    const authoring = createAuthoringStore(
      createEmptySchema({
        schemaId: 's_append_configurator',
        defaultLocale: 'en',
        locales: ['en'],
      }),
    );
    commit(
      authoring,
      authoring.dispatch({
        kind: 'addRecordArray',
        array: {
          fieldId: 'f_rows',
          rowKey: { mode: 'assigned' },
          members: [
            {
              kind: 'field',
              field: {
                fieldId: 'f_choice',
                label: 'Choice',
                primitive: 'string',
                control: 'select',
                options: [{ code: 'a', label: 'A' }],
              },
            },
            {
              kind: 'field',
              field: {
                fieldId: 'f_other',
                label: 'Other',
                primitive: 'string',
                control: 'text',
              },
            },
          ],
        },
      }),
    );
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: 'f_choice',
        code: 'a',
        availability: {
          availableWhen: 'true',
          suggests: [
            {
              label: { text: 'Append a row' },
              operations: [{ kind: 'append', fieldId: 'f_rows', row: { f_other: '"written"' } }],
            },
          ],
        },
      }),
    );

    const removed = authoring.dispatch({ kind: 'removeField', fieldId: 'f_other' });
    expect(removed.ok).toBe(false);
    if (removed.ok) return;
    expect(removed.refusal.code).toBe('INVALID_STRUCTURE');
    expect(removed.refusal.path).toBe(
      '$.fields[0].fields[0].options[0].suggests[0].operations[0].row.f_other',
    );
    expect(removed.refusal.detail).toContain('still names `f_other`');
  });

  it('removes a field together with the availability and alternatives it owns', () => {
    const authoring = store();
    commit(authoring, authoring.dispatch({ kind: 'removeRule', ruleId: 'r_ram' }));
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: RAM,
        code: 'r128',
        availability: {
          availableWhen: 'f_ram == "r128"',
          suggests: [
            {
              label: { text: 'Use 64 GB' },
              operations: [{ kind: 'value', ref: { fieldId: RAM }, value: '"r64"' }],
            },
          ],
        },
      }),
    );

    // These references live inside the declaration being removed, so they disappear with it.
    // Only a reference left behind in another declaration or rule can dangle.
    const removed = authoring.dispatch({ kind: 'removeField', fieldId: RAM });
    expect(removed.ok).toBe(true);
    expect(documentOf(authoring).fields.some((field) => field.fieldId === RAM)).toBe(false);
  });

  it('keeps what a surviving code states about itself when the value domain is retyped', () => {
    const authoring = store();
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability: {
          availableWhen: 'f_cpu != "c40"',
          reason: { text: 'Not with the 40-core processor.' },
          suggests: [
            {
              label: { text: 'Switch the processor' },
              operations: [{ kind: 'value', ref: { fieldId: CPU }, value: '"c40"' }],
            },
          ],
        },
      }),
    );
    commit(authoring, authoring.dispatch({ kind: 'deprecateOption', fieldId: CPU, code: 'c40' }));
    // A multi-select of the same codes is a new value domain with the same option identities, so
    // everything each code states about itself travels with the code.
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setFieldPrimitive',
        fieldId: CPU,
        field: {
          primitive: 'array',
          items: 'string',
          control: 'multiselect',
          options: [
            { code: 'c40', label: '40-core' },
            { code: 'c24', label: '24-core' },
            { code: 'c8', label: '8-core' },
          ],
        },
      }),
    );
    expect(optionOf(authoring, CPU, 'c24')).toMatchObject({
      availableWhen: 'f_cpu != "c40"',
      unavailableMessageKey: optionAvailabilityMessageKey([CPU], 'c24'),
    });
    expect(optionOf(authoring, CPU, 'c24')?.suggests).toHaveLength(1);
    expect(optionOf(authoring, CPU, 'c40')?.deprecated).toBe(true);
    // A code the new domain introduces states nothing about itself yet.
    expect(optionOf(authoring, CPU, 'c8')).toEqual({ code: 'c8', labelKey: 'option.f_cpu.c8' });
  });

  it('drops a dropped code’s label, reason and alternatives from the catalogue', () => {
    const authoring = store();
    const reasonKey = optionAvailabilityMessageKey([CPU], 'c24');
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability: {
          availableWhen: 'f_cpu != "c40"',
          reason: { text: 'Not with the 40-core processor.' },
          suggests: [
            {
              label: { text: 'Switch the processor' },
              operations: [{ kind: 'value', ref: { fieldId: CPU }, value: '"c40"' }],
            },
          ],
        },
      }),
    );
    const suggestionKey = suggestionMessageKey(
      optionMessageKey([CPU], 'c24'),
      'Switch the processor',
    );
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setFieldPrimitive',
        fieldId: CPU,
        field: {
          primitive: 'array',
          items: 'string',
          control: 'multiselect',
          options: [{ code: 'c8', label: '8-core' }],
        },
      }),
    );
    expect(optionOf(authoring, CPU, 'c24')).toBeUndefined();
    expect(documentOf(authoring).messages[reasonKey]).toBeUndefined();
    expect(documentOf(authoring).messages[suggestionKey]).toBeUndefined();
    expect(documentOf(authoring).messages['option.f_cpu.c24']).toBeUndefined();
    expect(documentOf(authoring).messages['option.f_cpu.c8']?.['en']).toBe('8-core');
  });

  it('describes both commands by the declaration they address', () => {
    expect(
      describeCommand({
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability: { availableWhen: 'true' },
      }),
    ).toBe('state when option `c24` of `f_cpu` is available');
    expect(
      describeCommand({
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability: null,
      }),
    ).toBe('make option `c24` of `f_cpu` always available');
    expect(
      describeCommand({
        kind: 'setRuleSuggests',
        ruleId: 'r_ram',
        suggests: [{ label: { text: 'Use 64 GB' }, operations: [] }],
      }),
    ).toBe('state 1 alternative for rule `r_ram`');
    expect(describeCommand({ kind: 'setRuleSuggests', ruleId: 'r_ram', suggests: null })).toBe(
      'remove the alternatives of rule `r_ram`',
    );
  });
});
