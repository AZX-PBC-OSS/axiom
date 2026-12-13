import { printExpr } from '@azx-pbc/axiom-compiler';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  buildDocument,
  createAuthoringStore,
  createEmptySchema,
  parseCommand,
  readDocument,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type {
  AuthoredMessage,
  AuthoringDocument,
  AuthoringStore,
  DispatchOutcome,
  OptionAvailabilitySpec,
} from '@azx-pbc/axiom-builder';
import { optionAvailabilityMessageKey, suggestionMessageKey } from '../schema/document.js';

/**
 * The journey an author takes to limit a choice, end to end.
 *
 * The store writes the authored text; the compiler compiles it onto the option the runtime reads;
 * and the undo step behind the edit restores the exact bytes the document had, so an author can
 * take an availability back without a byte of the document moving. The refusals for these members
 * are the compiler's own suite's; what is proved here is that the three doors agree.
 */

const CPU = 'f_cpu';
const SHARED_WITHHELD = 'option.shared.withheld';

function commit(store: AuthoringStore, outcome: DispatchOutcome): void {
  if (!outcome.ok) throw new Error(`${outcome.refusal.path}: ${outcome.refusal.detail}`);
}

function documentOf(store: AuthoringStore) {
  return store.getState().document;
}

/** A store with two processors declared, the second limited to the smaller machine. */
function store(): AuthoringStore {
  const created = createAuthoringStore(
    createEmptySchema({ schemaId: 's_available', defaultLocale: 'en', locales: ['en'] }),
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
  return created;
}

/** Two options that legitimately share one imported, parameter-free sentence. */
function storeWithSharedAlternate(): AuthoringStore {
  const base = documentOf(store());
  const [field] = base.fields;
  if (field === undefined) throw new Error('the fixture lost its processor field');
  const imported: AuthoringDocument = {
    ...base,
    fields: [
      {
        ...field,
        options: (field.options ?? []).map((option) => ({
          ...option,
          availableWhen: `f_cpu != "${String(option.code)}"`,
          unavailableMessageKey: `option.f_cpu.${String(option.code)}.unavailable`,
          unavailableParams: { selected: 'f_cpu' },
          unavailableWithheldMessageKey: SHARED_WITHHELD,
        })),
      },
    ],
    messages: {
      ...base.messages,
      'option.f_cpu.c40.unavailable': { en: 'Not with the {selected} processor.' },
      'option.f_cpu.c24.unavailable': { en: 'Not with the {selected} processor.' },
      [SHARED_WITHHELD]: { en: 'The processor requirement is restricted.' },
    },
  };
  const read = readDocument(JSON.parse(JSON.stringify(imported)));
  if (!read.ok) throw new Error(read.refusal.detail);
  return createAuthoringStore(read.document);
}

/** The compiled option, read from the artifact a device receives. */
function compiledOption(schema: CompiledSchema, code: string) {
  return schema.fields
    .find((field) => field.fieldId === CPU)
    ?.options?.find((option) => option.code === code);
}

/** The artifact, or the diagnostics that stopped it. */
function buildArtifact(document: ReturnType<typeof documentOf>): CompiledSchema {
  const built = buildDocument(document);
  if (!built.ok) {
    throw new Error(built.diagnostics.map((entry) => `${entry.code} ${entry.detail}`).join('\n'));
  }
  return built.schema;
}

describe('authoring an option’s availability', () => {
  it('states a sentence as text or as a key, never both', () => {
    expectTypeOf<string>().toExtend<AuthoredMessage>();
    expectTypeOf<{ readonly text: string }>().toExtend<AuthoredMessage>();
    expectTypeOf<{ readonly key: string }>().toExtend<AuthoredMessage>();
    expectTypeOf<{
      readonly text: string;
      readonly key: string;
    }>().not.toExtend<AuthoredMessage>();
  });

  it('writes, reloads and compiles the condition, the reason and the alternative', () => {
    const authoring = store();
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability: {
          availableWhen: 'f_cpu != "c40"',
          reason: { text: 'The {selected} processor does not support this.' },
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

    // The authored JSON is what a host saves, and it reads back into the same document.
    const bytes = serializeDocument(documentOf(authoring));
    const loaded = readDocument(JSON.parse(bytes));
    if (!loaded.ok) throw new Error(`${loaded.refusal.path}: ${loaded.refusal.detail}`);
    expect(serializeDocument(loaded.document)).toBe(bytes);

    const schema = buildArtifact(loaded.document);
    const option = compiledOption(schema, 'c24');
    const condition = option?.availableWhen;
    if (condition === undefined) throw new Error('the artifact states no availability');
    const printed = printExpr(condition);
    expect(printed.ok && printed.source).toBe('f_cpu != "c40"');
    expect(option?.unavailableMessageKey).toBe(optionAvailabilityMessageKey([CPU], 'c24'));
    expect(option?.unavailableParams?.['selected']).toBeDefined();
    const alternative = option?.suggests?.[0];
    expect(alternative?.labelKey).toBe(
      suggestionMessageKey('option.f_cpu.c24', 'Switch to the 40-core processor'),
    );
    expect(alternative?.operations).toMatchObject([
      { kind: 'value', ref: { fieldId: CPU }, value: { kind: 'literal', value: 'c40' } },
    ]);
  });

  it('writes, reloads and compiles the parameter-free sentence for a withheld reason', () => {
    const authoring = store();
    const alternateKey = 'option.f_cpu.c24.withheld';
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability: {
          availableWhen: 'f_cpu != "c40"',
          reason: { text: 'The {selected} processor does not support this.' },
          params: { selected: 'f_cpu' },
          withheldMessageKey: alternateKey,
        },
      }),
    );
    // The alternate is key-only: the host files its sentence, and the store writes no text of its
    // own under it.
    expect(documentOf(authoring).messages[alternateKey]).toBeUndefined();
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setMessageText',
        messageKey: alternateKey,
        locale: 'en',
        text: 'A hidden processor does not support this.',
      }),
    );

    const bytes = serializeDocument(documentOf(authoring));
    const loaded = readDocument(JSON.parse(bytes));
    if (!loaded.ok) throw new Error(`${loaded.refusal.path}: ${loaded.refusal.detail}`);
    expect(serializeDocument(loaded.document)).toBe(bytes);

    const option = compiledOption(buildArtifact(loaded.document), 'c24');
    expect(option?.unavailableWithheldMessageKey).toBe(alternateKey);

    // Clearing the availability removes the alternate with the reason and arguments it replaced.
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability: null,
      }),
    );
    expect(documentOf(authoring).fields[0]?.options?.find((entry) => entry.code === 'c24')).toEqual(
      {
        code: 'c24',
        labelKey: 'option.f_cpu.c24',
      },
    );
    expect(documentOf(authoring).messages[alternateKey]).toBeUndefined();
  });

  it('keeps a shared alternate retained when only the condition moves', () => {
    const sharedKey = SHARED_WITHHELD;
    const authoring = storeWithSharedAlternate();

    const outcome = authoring.dispatch({
      kind: 'setOptionAvailability',
      fieldId: CPU,
      code: 'c24',
      availability: {
        availableWhen: 'f_cpu == "c40"',
        reason: { key: 'option.f_cpu.c24.unavailable' },
        params: { selected: 'f_cpu' },
        withheldMessageKey: sharedKey,
      },
    });

    expect(outcome.ok, outcome.ok ? '' : outcome.refusal.detail).toBe(true);
    const options = documentOf(authoring).fields[0]?.options ?? [];
    expect(options.find((option) => option.code === 'c24')?.availableWhen).toBe('f_cpu == "c40"');
    expect(options.map((option) => option.unavailableWithheldMessageKey)).toEqual([
      sharedKey,
      sharedKey,
    ]);
    expect(documentOf(authoring).messages[sharedKey]).toEqual({
      en: 'The processor requirement is restricted.',
    });
    expect(buildArtifact(documentOf(authoring))).toBeDefined();
  });

  it('refuses a changed alternate that adopts another option’s message key', () => {
    const authoring = storeWithSharedAlternate();
    const before = authoring.getState();

    const outcome = authoring.dispatch({
      kind: 'setOptionAvailability',
      fieldId: CPU,
      code: 'c24',
      availability: {
        availableWhen: 'f_cpu == "c40"',
        reason: { key: 'option.f_cpu.c24.unavailable' },
        params: { selected: 'f_cpu' },
        withheldMessageKey: 'option.f_cpu.c40.unavailable',
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('DUPLICATE_ID');
    expect(authoring.getState()).toBe(before);
  });

  it('refuses an alternate with no reason or arguments to replace', () => {
    const authoring = store();
    const before = authoring.getState();
    const refused = authoring.dispatch({
      kind: 'setOptionAvailability',
      fieldId: CPU,
      code: 'c24',
      availability: { availableWhen: 'true', withheldMessageKey: 'option.f_cpu.c24.withheld' },
    });
    expect(refused.ok ? undefined : refused.refusal.code).toBe('MALFORMED_COMMAND');
    expect(refused.ok ? undefined : refused.refusal.detail).toContain('`withheldMessageKey`');
    expect(authoring.getState()).toBe(before);
  });

  it('refuses an alternate beside an empty argument block', () => {
    const authoring = store();
    const before = authoring.getState();
    const refused = authoring.dispatch({
      kind: 'setOptionAvailability',
      fieldId: CPU,
      code: 'c24',
      availability: {
        availableWhen: 'true',
        reason: 'Not with this processor.',
        params: {},
        withheldMessageKey: 'option.f_cpu.c24.withheld',
      },
    });
    expect(refused.ok ? undefined : refused.refusal.code).toBe('MALFORMED_COMMAND');
    expect(refused.ok ? undefined : refused.refusal.detail).toContain('`withheldMessageKey`');
    expect(authoring.getState()).toBe(before);
  });

  it('undoes, redoes and re-reads the bytes the document had', () => {
    const authoring = store();
    const before = serializeDocument(documentOf(authoring));
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability: {
          availableWhen: 'f_cpu != "c40"',
          reason: { text: 'Only the small machine.' },
        },
      }),
    );
    const edited = serializeDocument(documentOf(authoring));
    expect(edited).not.toBe(before);
    const reasonKey = optionAvailabilityMessageKey([CPU], 'c24');
    expect(documentOf(authoring).messages[reasonKey]).toEqual({ en: 'Only the small machine.' });

    authoring.undo();
    expect(serializeDocument(documentOf(authoring))).toBe(before);
    // The reason's sentence leaves the catalogue with the member that named it.
    expect(documentOf(authoring).messages).not.toHaveProperty(reasonKey);

    authoring.redo();
    expect(serializeDocument(documentOf(authoring))).toBe(edited);
    // The saved JSON is a document, not a store state: what a host reloads re-serialises to the
    // same bytes, so the edit survives the round trip rather than only the undo chain.
    const loaded = readDocument(JSON.parse(edited));
    if (!loaded.ok) throw new Error(`${loaded.refusal.path}: ${loaded.refusal.detail}`);
    expect(serializeDocument(loaded.document)).toBe(edited);
  });

  it('keeps two consecutive availability dispatches as two undo steps', () => {
    const authoring = store();
    const before = serializeDocument(documentOf(authoring));
    const first = authoring.dispatch({
      kind: 'setOptionAvailability',
      fieldId: CPU,
      code: 'c24',
      availability: { availableWhen: 'f_cpu != "c40"' },
    });
    commit(authoring, first);
    const afterFirst = serializeDocument(documentOf(authoring));
    const second = authoring.dispatch({
      kind: 'setOptionAvailability',
      fieldId: CPU,
      code: 'c24',
      availability: { availableWhen: 'f_cpu == "c24"' },
    });
    commit(authoring, second);
    const afterSecond = serializeDocument(documentOf(authoring));

    // `coalesceKeyOf` states none for this command, so these guard a future change rather than
    // witness one.
    expect(first.ok && first.effects.coalesced).toBe(false);
    expect(second.ok && second.effects.coalesced).toBe(false);
    expect(afterSecond).not.toBe(afterFirst);

    // Two edits, two steps: the first undo reaches the first edit, the second the opening bytes.
    authoring.undo();
    expect(serializeDocument(documentOf(authoring))).toBe(afterFirst);
    authoring.undo();
    expect(serializeDocument(documentOf(authoring))).toBe(before);
  });

  it('refuses arguments without the sentence they fill, at the authored member', () => {
    const authoring = store();
    const refused = authoring.dispatch({
      kind: 'setOptionAvailability',
      fieldId: CPU,
      code: 'c24',
      availability: { availableWhen: 'false', params: { selected: CPU } },
    });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.refusal.code).toBe('MALFORMED_COMMAND');
    expect(refused.refusal.path).toBe('#.availability');
    expect(refused.refusal.detail).toContain('`params`');
    expect(refused.refusal.detail).toContain('`reason`');
  });

  it('keeps a reason slot and its arguments when no text is written in this language yet', () => {
    const initial = documentOf(store());
    const custom: AuthoringDocument = {
      ...initial,
      locales: ['en', 'es'],
      fields: initial.fields.map((field) => ({
        ...field,
        ...(field.options === undefined
          ? {}
          : {
              options: field.options.map((option) =>
                option.code === 'c24'
                  ? {
                      ...option,
                      availableWhen: 'true',
                      unavailableMessageKey: 'suggest.unavailable',
                    }
                  : option,
              ),
            }),
      })),
      messages: { ...initial.messages, 'suggest.unavailable': { es: 'No con este procesador' } },
    };
    const authoring = createAuthoringStore(custom);

    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability: {
          availableWhen: 'false',
          reason: { key: 'suggest.unavailable' },
          params: { selected: CPU },
        },
      }),
    );

    const edited = documentOf(authoring)
      .fields.find((field) => field.fieldId === CPU)
      ?.options?.find((declared) => declared.code === 'c24');
    expect(edited?.unavailableMessageKey).toBe('suggest.unavailable');
    expect(edited?.unavailableParams).toEqual({ selected: CPU });
    // The slot keeps the sentence it holds and gains nothing the author did not write.
    expect(documentOf(authoring).messages['suggest.unavailable']).toEqual({
      es: 'No con este procesador',
    });
  });

  it('continues to accept literal reason and alternative text from existing callers', () => {
    const availability = {
      availableWhen: 'f_cpu != "c40"',
      reason: 'Only the large processor supports this.',
      suggests: [
        {
          label: 'Switch to the 40-core processor',
          operations: [{ kind: 'value' as const, ref: { fieldId: CPU }, value: '"c40"' }],
        },
      ],
    } satisfies OptionAvailabilitySpec;
    const authoring = store();

    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability,
      }),
    );

    const option = documentOf(authoring)
      .fields.find((field) => field.fieldId === CPU)
      ?.options?.find((declared) => declared.code === 'c24');
    expect(documentOf(authoring).messages[String(option?.unavailableMessageKey)]?.['en']).toBe(
      'Only the large processor supports this.',
    );
    expect(documentOf(authoring).messages[String(option?.suggests?.[0]?.labelKey)]?.['en']).toBe(
      'Switch to the 40-core processor',
    );
  });

  it('refuses two key-only alternatives that claim one message slot', () => {
    const authoring = store();
    const before = serializeDocument(documentOf(authoring));
    const label = { key: 'suggest.shared' } as const;

    const refused = authoring.dispatch({
      kind: 'setOptionAvailability',
      fieldId: CPU,
      code: 'c24',
      availability: {
        availableWhen: 'false',
        suggests: [
          {
            label,
            operations: [{ kind: 'value', ref: { fieldId: CPU }, value: '"c40"' }],
          },
          {
            label,
            operations: [{ kind: 'value', ref: { fieldId: CPU }, value: '"c24"' }],
          },
        ],
      },
    });

    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.refusal.code).toBe('DUPLICATE_ID');
    expect(serializeDocument(documentOf(authoring))).toBe(before);
  });

  it('refuses an alternative that claims the reason text written by the same command', () => {
    const authoring = store();
    const reasonKey = optionAvailabilityMessageKey([CPU], 'c24');

    const refused = authoring.dispatch({
      kind: 'setOptionAvailability',
      fieldId: CPU,
      code: 'c24',
      availability: {
        availableWhen: 'false',
        reason: { text: 'Not with this processor.' },
        suggests: [
          {
            label: { key: reasonKey },
            operations: [{ kind: 'value', ref: { fieldId: CPU }, value: '"c40"' }],
          },
        ],
      },
    });

    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.refusal.code).toBe('DUPLICATE_ID');
    expect(documentOf(authoring).messages[reasonKey]).toBeUndefined();
  });

  it('refuses a reason key another member already states', () => {
    const authoring = store();
    const refused = authoring.dispatch({
      kind: 'setOptionAvailability',
      fieldId: CPU,
      code: 'c24',
      availability: { availableWhen: 'false', reason: { key: 'option.f_cpu.c40' } },
    });

    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.refusal.code).toBe('DUPLICATE_ID');
    expect(refused.refusal.path).toBe('$.fields');
  });

  it.each([
    ['a text and a key', { text: 'Not with this processor', key: 'suggest.unavailable' }],
    ['neither', {}],
  ])('refuses a reason that states %s', (_case, reason) => {
    const parsed = parseCommand({
      kind: 'setOptionAvailability',
      fieldId: CPU,
      code: 'c24',
      availability: { availableWhen: 'false', reason },
    });

    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.refusal.code).toBe('MALFORMED_COMMAND');
    expect(parsed.refusal.path).toBe('#.availability.reason');
  });

  it('keys an alternative without inventing the sentence it does not have', () => {
    const authoring = store();
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability: {
          availableWhen: 'false',
          suggests: [
            {
              label: { key: 'suggest.switch' },
              operations: [{ kind: 'value', ref: { fieldId: CPU }, value: '"c40"' }],
            },
          ],
        },
      }),
    );

    const option = documentOf(authoring)
      .fields.find((declared) => declared.fieldId === CPU)
      ?.options?.find((declared) => declared.code === 'c24');
    expect(option?.suggests?.[0]?.labelKey).toBe('suggest.switch');
    expect(documentOf(authoring).messages['suggest.switch']).toBeUndefined();
  });

  it('keeps imported reason and alternative keys and translations when the condition changes', () => {
    const initial = documentOf(store());
    const custom: AuthoringDocument = {
      ...initial,
      locales: ['en', 'es'],
      fields: initial.fields.map((field) => ({
        ...field,
        ...(field.options === undefined
          ? {}
          : {
              options: field.options.map((option) =>
                option.code === 'c24'
                  ? {
                      ...option,
                      availableWhen: 'true',
                      unavailableMessageKey: 'suggest.unavailable',
                      suggests: [
                        {
                          labelKey: 'suggest.processor',
                          operations: [{ kind: 'value', ref: { fieldId: CPU }, value: '"c40"' }],
                        },
                      ],
                    }
                  : option,
              ),
            }),
      })),
      messages: {
        ...initial.messages,
        'suggest.processor': { en: 'Switch the processor', es: 'Cambiar el procesador' },
        'suggest.unavailable': { en: 'Not with this processor', es: 'No con este procesador' },
      },
    };
    const authoring = createAuthoringStore(custom);

    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability: {
          availableWhen: 'false',
          reason: { text: 'Not with this processor' },
          suggests: [
            {
              label: { text: 'Switch the processor' },
              operations: [{ kind: 'value', ref: { fieldId: CPU }, value: '"c40"' }],
            },
          ],
        },
      }),
    );

    const edited = documentOf(authoring)
      .fields.find((field) => field.fieldId === CPU)
      ?.options?.find((declared) => declared.code === 'c24');
    expect(edited?.unavailableMessageKey).toBe('suggest.unavailable');
    expect(edited?.suggests?.[0]?.labelKey).toBe('suggest.processor');
    expect(documentOf(authoring).messages['suggest.unavailable']).toEqual({
      en: 'Not with this processor',
      es: 'No con este procesador',
    });
    expect(documentOf(authoring).messages['suggest.processor']).toEqual({
      en: 'Switch the processor',
      es: 'Cambiar el procesador',
    });
  });

  it('keeps the document identity when an always-available choice is cleared again', () => {
    const authoring = store();
    const before = authoring.getState();
    const history = authoring.history();

    const outcome = authoring.dispatch({
      kind: 'setOptionAvailability',
      fieldId: CPU,
      code: 'c24',
      availability: null,
    });
    commit(authoring, outcome);

    // A content-neutral command is not a history edit and must not hand the preview a fresh
    // artifact under the same draft key.
    expect(serializeDocument(documentOf(authoring))).toBe(serializeDocument(before.document));
    expect(documentOf(authoring)).toBe(before.document);
    expect(outcome.ok && outcome.state).toBe(before);
    expect(authoring.history()).toEqual(history);
  });

  it('mints one option’s reason key when another option already names the imported key', () => {
    const initial = documentOf(store());
    const shared = 'Only the big machine.';
    const custom: AuthoringDocument = {
      ...initial,
      fields: initial.fields.map((field) =>
        field.fieldId === CPU && field.options !== undefined
          ? {
              ...field,
              options: field.options.map((option) => ({
                ...option,
                availableWhen: 'true',
                unavailableMessageKey: 'shared.reason',
              })),
            }
          : field,
      ),
      messages: { ...initial.messages, 'shared.reason': { en: shared } },
    };
    const authoring = createAuthoringStore(custom);
    const reason = 'The small machine does not support this.';

    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability: { availableWhen: 'f_cpu != "c40"', reason: { text: reason } },
      }),
    );

    const options = documentOf(authoring).fields.find((field) => field.fieldId === CPU)?.options;
    const edited = options?.find((declared) => declared.code === 'c24');
    const minted = optionAvailabilityMessageKey([CPU], 'c24');
    expect(edited?.unavailableMessageKey).toBe(minted);
    // The key both options imported still says what it said; only c24 moved off it.
    expect(options?.find((declared) => declared.code === 'c40')?.unavailableMessageKey).toBe(
      'shared.reason',
    );
    expect(documentOf(authoring).messages['shared.reason']).toEqual({ en: shared });
    expect(documentOf(authoring).messages[minted]).toEqual({ en: reason });
  });

  it('clears every member when the condition is taken away', () => {
    const authoring = store();
    const before = serializeDocument(documentOf(authoring));
    commit(
      authoring,
      authoring.dispatch({
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability: {
          availableWhen: 'f_cpu != "c40"',
          reason: { text: 'Only the small machine.' },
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
        kind: 'setOptionAvailability',
        fieldId: CPU,
        code: 'c24',
        availability: null,
      }),
    );

    // Clearing states the option it was, and nothing about an availability that no longer exists.
    expect(serializeDocument(documentOf(authoring))).toBe(before);
  });
});
