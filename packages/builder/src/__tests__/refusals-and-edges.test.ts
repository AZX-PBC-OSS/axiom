import { describe, expect, it } from 'vitest';
import { MESSAGE_SLOTS } from '@azx-pbc/axiom-compiler/testing';
import {
  compilePreview,
  createAuthoringStore,
  diagnosticCardField,
  exportMissingTranslations,
  importTranslations,
  parseCommand,
  unattachedDiagnostics,
} from '@azx-pbc/axiom-builder';
import type { AuthoringCommand, AuthoringDocument, AuthoringStore } from '@azx-pbc/axiom-builder';
import { commitTranslations, emptyFourLocale } from './fixtures.js';

/**
 * The refusals and edges a host reaches by sending what a form state actually holds.
 *
 * A command arrives from a UI, a stored draft or a JSON round trip, so the store validates every
 * member before it builds anything. These cases are the door's own contract — each one states the
 * member, the type and the repair — plus the edges of the document helpers and the locale
 * fallbacks that the happy-path cases do not touch.
 */

/**
 * A command as untyped input, which is what a JSON round trip or a form state hands the store.
 * The assertion is the test's subject: every case below is something the store must refuse.
 */
function malformed(value: Readonly<Record<string, unknown>>): AuthoringCommand {
  return value as unknown as AuthoringCommand;
}

/** A member tree `depth` records deep, each record wrapping the next, as a form state may hold it. */
function deepMember(depth: number): unknown {
  let member: unknown = {
    kind: 'field',
    field: { fieldId: 'f_leaf', label: 'Leaf', primitive: 'string', control: 'text' },
  };
  for (let index = 0; index < depth; index += 1) {
    member = { kind: 'record', recordId: `r_${String(index)}`, members: [member] };
  }
  return member;
}

function measureStore(): AuthoringStore {
  const store = createAuthoringStore(emptyFourLocale());
  store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_measure', label: 'Measure', primitive: 'decimal', control: 'decimal' },
  });
  return store;
}

describe('malformed commands', () => {
  it.each([
    ['not an object at all', 'addField'],
    ['no kind', {}],
    ['an unknown kind', { kind: 'archiveField' }],
    ['a field that is not an object', { kind: 'addField', field: 'f_measure' }],
    ['an unknown command member', { kind: 'addField', field: {}, extra: true }],
    [
      'a field id that is not an identifier',
      {
        kind: 'addField',
        field: { fieldId: 'F Measure', label: 'M', primitive: 'decimal', control: 'decimal' },
      },
    ],
    [
      'an empty label',
      {
        kind: 'addField',
        field: { fieldId: 'f_a', label: '  ', primitive: 'decimal', control: 'decimal' },
      },
    ],
    [
      'a primitive the contract has no entry for',
      {
        kind: 'addField',
        field: { fieldId: 'f_a', label: 'A', primitive: 'number', control: 'text' },
      },
    ],
    [
      'a control the primitive does not pair with',
      {
        kind: 'addField',
        field: { fieldId: 'f_a', label: 'A', primitive: 'boolean', control: 'textarea' },
      },
    ],
    [
      'an array with no item declaration',
      {
        kind: 'addField',
        field: { fieldId: 'f_a', label: 'A', primitive: 'array', control: 'multiselect' },
      },
    ],
    [
      'a scalar that declares items',
      {
        kind: 'addField',
        field: {
          fieldId: 'f_a',
          label: 'A',
          primitive: 'string',
          control: 'text',
          items: 'string',
        },
      },
    ],
    [
      'money with no currency',
      {
        kind: 'addField',
        field: { fieldId: 'f_a', label: 'A', primitive: 'money', control: 'money', scale: 2 },
      },
    ],
    [
      'money with a lower-case currency',
      {
        kind: 'addField',
        field: {
          fieldId: 'f_a',
          label: 'A',
          primitive: 'money',
          control: 'money',
          currency: 'usd',
          scale: 2,
        },
      },
    ],
    [
      'money with no scale',
      {
        kind: 'addField',
        field: {
          fieldId: 'f_a',
          label: 'A',
          primitive: 'money',
          control: 'money',
          currency: 'USD',
        },
      },
    ],
    [
      'a colSpan outside the grammar',
      {
        kind: 'addField',
        field: { fieldId: 'f_a', label: 'A', primitive: 'string', control: 'text', colSpan: 9 },
      },
    ],
    [
      'a layout parent that is not a list',
      {
        kind: 'addField',
        field: { fieldId: 'f_a', label: 'A', primitive: 'string', control: 'text', parent: 0 },
      },
    ],
    [
      'a layout parent with a negative step',
      {
        kind: 'addField',
        field: { fieldId: 'f_a', label: 'A', primitive: 'string', control: 'text', parent: [-1] },
      },
    ],
    [
      'an annotation whose value is not a boolean or a code',
      {
        kind: 'addField',
        field: {
          fieldId: 'f_a',
          label: 'A',
          primitive: 'string',
          control: 'text',
          annotations: { pii: 3 },
        },
      },
    ],
    ['an option with no code', { kind: 'addOption', fieldId: 'f_measure', label: 'A' }],
    [
      'an option code that is a fraction',
      { kind: 'addOption', fieldId: 'f_measure', code: 1.5, label: 'A' },
    ],
    [
      'an initial option code that is negative zero',
      {
        kind: 'addField',
        field: {
          fieldId: 'f_rating',
          label: 'Rating',
          primitive: 'integer',
          control: 'rating',
          options: [{ code: -0, label: 'Zero' }],
        },
      },
    ],
    [
      'a money scale that is negative zero',
      {
        kind: 'addField',
        field: {
          fieldId: 'f_money',
          label: 'Money',
          primitive: 'money',
          control: 'money',
          currency: 'USD',
          scale: -0,
        },
      },
    ],
    [
      'a rule with no scope',
      {
        kind: 'addRule',
        rule: {
          ruleId: 'r_a',
          kind: 'compute',
          expression: { mode: 'advanced', source: 'f_measure' },
        },
      },
    ],
    [
      'a rule with an unknown kind',
      {
        kind: 'addRule',
        rule: {
          ruleId: 'r_a',
          kind: 'gate',
          scope: 'record',
          expression: { mode: 'advanced', source: 'true' },
        },
      },
    ],
    [
      'a rule parameter that is not a source',
      {
        kind: 'addRule',
        rule: {
          ruleId: 'r_a',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_measure',
          expression: { mode: 'advanced', source: 'f(1)' },
          params: { n: 1 },
        },
      },
    ],
    ['an empty message text', { kind: 'setMessageText', messageKey: 'm', locale: 'en', text: ' ' }],
    ['a row key with no mode', { kind: 'setRowKey', fieldId: 'f_measure', rowKey: {} }],
    [
      'a natural row key with no member',
      { kind: 'setRowKey', fieldId: 'f_measure', rowKey: { mode: 'natural' } },
    ],
    [
      'an assigned row key with a member',
      { kind: 'setRowKey', fieldId: 'f_measure', rowKey: { mode: 'assigned', fieldId: 'f_a' } },
    ],
    ['a group path that is not a list', { kind: 'setGroupColumns', group: 'one', columns: 2 }],
    ['a group path that is missing', { kind: 'setGroupColumns', columns: 2 }],
    ['a row key that is missing', { kind: 'setRowKey', fieldId: 'f_measure' }],
    ['a column count the grammar refuses', { kind: 'setGroupColumns', group: [0], columns: 5 }],
    ['a layout node that is not an object', { kind: 'addLayoutNode', node: 'heading' }],
    [
      'a member that is neither a field nor a record',
      { kind: 'addRowMember', arrayFieldId: 'f_a', member: { kind: 'heading' } },
    ],
    [
      'a record member with no members',
      {
        kind: 'addRecordMember',
        parentFieldId: 'f_a',
        member: { kind: 'record', recordId: 'r_a', members: [] },
      },
    ],
    [
      'a record array with no row key',
      {
        kind: 'addRecordArray',
        array: {
          fieldId: 'f_rows',
          members: [
            {
              kind: 'field',
              field: { fieldId: 'f_code', label: 'Code', primitive: 'string', control: 'text' },
            },
          ],
        },
      },
    ],
    [
      'a translation entry with an unknown member',
      {
        kind: 'importTranslations',
        translations: [{ messageKey: 'm', locale: 'es', text: 'M', note: 'x' }],
      },
    ],
    ['an empty translation batch', { kind: 'importTranslations', translations: [] }],
  ])('refuses %s and commits nothing', (_label, command) => {
    const store = measureStore();
    const before = store.getState();

    // The untrusted door: a form state or a JSON round trip is `unknown`, and the parse refuses
    // it on its own, so a host with untyped input never needs a cast to reach the store.
    const parsed = parseCommand(command);
    expect(parsed.ok ? 'parsed' : parsed.refusal.code).toBe('MALFORMED_COMMAND');

    // A host that skipped the parse cannot commit it either.
    const outcome = store.dispatch(malformed(command as Readonly<Record<string, unknown>>));

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('MALFORMED_COMMAND');
    expect(store.getState()).toBe(before);
  });

  it('refuses a member tree deeper than the stated nesting bound, through a JSON round trip', () => {
    const store = measureStore();
    const before = store.getState();

    // A stored draft is JSON text; depth 500 is >30x past `MAX_MEMBER_NESTING` (16) while
    // staying inside Node 24 V8's recursive `JSON.stringify` stack limit, and depth 5,000 in
    // memory proves the command reader itself never overflows its own recursion stack.
    const stored: unknown = JSON.parse(JSON.stringify(deepMember(500)));
    for (const member of [stored, deepMember(5_000)]) {
      const command: unknown = { kind: 'addRowMember', arrayFieldId: 'f_measure', member };

      const parsed = parseCommand(command);
      expect(parsed.ok ? 'parsed' : parsed.refusal.code).toBe('MALFORMED_COMMAND');
      expect(parsed.ok ? undefined : parsed.refusal.path).toContain('members');

      // The store's own door is total: a host that hands the same value straight to `dispatch`
      // receives a refusal, not a stack overflow.
      expect(() => store.dispatch(command as unknown as AuthoringCommand)).not.toThrow();
      const outcome = store.dispatch(command as unknown as AuthoringCommand);
      expect(outcome.ok ? undefined : outcome.refusal.code).toBe('MALFORMED_COMMAND');
      expect(store.getState()).toBe(before);
    }
  });

  it('accepts a nested member tree within the bound', () => {
    const store = measureStore();
    const parsed = parseCommand({
      kind: 'addRecordMember',
      parentFieldId: 'f_measure',
      member: deepMember(3),
    });

    expect(parsed.ok ? undefined : parsed.refusal.detail).toBeUndefined();
    // A well-formed tree still reaches the store and is refused for the right reason: the
    // target is a decimal field, not a record.
    if (parsed.ok) {
      expect(store.dispatch(parsed.command).ok).toBe(false);
    }
  });
});

describe('the money domain', () => {
  /**
   * The domain's legality is the closed metaschema's, so every case below is the compiler's own
   * refusal forwarded at the document path it names — including the scale range, which the store
   * used to restate.
   */
  const domainCases: readonly [string, AuthoringCommand, string][] = [
    [
      'a currency on a string field',
      {
        kind: 'addField',
        field: {
          fieldId: 'f_a',
          label: 'A',
          primitive: 'string',
          control: 'text',
          currency: 'USD',
        },
      },
      '$.fields[0].currency',
    ],
    [
      'a scale on a string field',
      {
        kind: 'addField',
        field: { fieldId: 'f_a', label: 'A', primitive: 'string', control: 'text', scale: 2 },
      },
      '$.fields[0].scale',
    ],
    [
      'a currency on an array of strings',
      {
        kind: 'addField',
        field: {
          fieldId: 'f_a',
          label: 'A',
          primitive: 'array',
          items: 'string',
          control: 'multiselect',
          options: [{ code: 'x', label: 'X' }],
          currency: 'USD',
        },
      },
      '$.fields[0].currency',
    ],
    [
      'a currency on a row member',
      {
        kind: 'addRecordArray',
        array: {
          fieldId: 'f_rows',
          rowKey: { mode: 'assigned' },
          members: [
            {
              kind: 'field',
              field: {
                fieldId: 'f_code',
                label: 'Code',
                primitive: 'string',
                control: 'text',
                currency: 'USD',
              },
            },
          ],
        },
      },
      '$.fields[0].fields[0].currency',
    ],
    [
      'a currency on a record',
      {
        kind: 'addField',
        field: {
          fieldId: 'f_panel',
          label: 'Panel',
          primitive: 'record',
          members: [
            {
              kind: 'field',
              field: { fieldId: 'f_inner', label: 'Inner', primitive: 'string', control: 'text' },
            },
          ],
          currency: 'USD',
        },
      },
      '$.fields[0].currency',
    ],
    [
      'a scale above the metaschema maximum',
      {
        kind: 'addField',
        field: {
          fieldId: 'f_amount',
          label: 'Amount',
          primitive: 'money',
          control: 'money',
          currency: 'USD',
          scale: 9,
        },
      },
      '$.fields[0].scale',
    ],
    [
      'a negative scale',
      {
        kind: 'addField',
        field: {
          fieldId: 'f_amount',
          label: 'Amount',
          primitive: 'money',
          control: 'money',
          currency: 'USD',
          scale: -1,
        },
      },
      '$.fields[0].scale',
    ],
  ];

  it.each(domainCases)(
    'refuses %s at the document path the metaschema names',
    (_label, command, path) => {
      const store = createAuthoringStore(emptyFourLocale());
      const before = store.getState();

      const outcome = store.dispatch(command);

      expect(outcome.ok ? undefined : outcome.refusal).toMatchObject({
        code: 'INVALID_STRUCTURE',
        path,
      });
      expect(store.getState()).toBe(before);
    },
  );

  it('keeps a command-shape refusal where the command omits or misspells the domain', () => {
    const store = createAuthoringStore(emptyFourLocale());
    const before = store.getState();

    // A money declaration that states no domain is a question the command can answer from the
    // refusal, so it is refused at the command member rather than forwarded to the document.
    const missingCurrency = store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_amount',
        label: 'Amount',
        primitive: 'money',
        control: 'money',
        scale: 2,
      },
    });
    expect(missingCurrency.ok ? undefined : missingCurrency.refusal).toMatchObject({
      code: 'MALFORMED_COMMAND',
      path: '#.field.currency',
    });

    const missingScale = store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_amount',
        label: 'Amount',
        primitive: 'money',
        control: 'money',
        currency: 'USD',
      },
    });
    expect(missingScale.ok ? undefined : missingScale.refusal).toMatchObject({
      code: 'MALFORMED_COMMAND',
      path: '#.field.scale',
    });

    // The spelling is the same kind of question: three upper-case letters is a repair the
    // command can state, and it names the member that carries it.
    const misspelled = store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_amount',
        label: 'Amount',
        primitive: 'money',
        control: 'money',
        currency: 'usd',
        scale: 2,
      },
    });
    expect(misspelled.ok ? undefined : misspelled.refusal).toMatchObject({
      code: 'MALFORMED_COMMAND',
      path: '#.field.currency',
    });

    expect(store.getState()).toBe(before);
  });
});

describe('the refusals a command target earns', () => {
  it('refuses a row member on a scalar array', () => {
    const store = createAuthoringStore(emptyFourLocale());
    const setup = store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_tags',
        label: 'Tags',
        primitive: 'array',
        control: 'tags',
        items: 'string',
        rowKey: { mode: 'assigned' },
      },
    });
    if (!setup.ok) throw new Error(setup.refusal.detail);

    const outcome = store.dispatch({
      kind: 'addRowMember',
      arrayFieldId: 'f_tags',
      member: {
        kind: 'field',
        field: { fieldId: 'f_x', label: 'X', primitive: 'string', control: 'text' },
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('MALFORMED_COMMAND');
  });

  it.each([
    [
      'a row member on a missing array',
      {
        kind: 'addRowMember',
        arrayFieldId: 'f_none',
        member: {
          kind: 'field',
          field: { fieldId: 'f_x', label: 'X', primitive: 'string', control: 'text' },
        },
      },
    ],
    [
      'a record member on a missing parent',
      {
        kind: 'addRecordMember',
        parentFieldId: 'f_none',
        member: {
          kind: 'field',
          field: { fieldId: 'f_x', label: 'X', primitive: 'string', control: 'text' },
        },
      },
    ],
    [
      'a row key on a missing field',
      { kind: 'setRowKey', fieldId: 'f_none', rowKey: { mode: 'assigned' } },
    ],
    ['a deprecation of a missing field', { kind: 'deprecateField', fieldId: 'f_none' }],
    [
      'an option on a missing field',
      { kind: 'addOption', fieldId: 'f_none', code: 'a', label: 'A' },
    ],
  ])('refuses %s', (_label, command) => {
    const store = measureStore();

    const outcome = store.dispatch(malformed(command as Readonly<Record<string, unknown>>));

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('UNKNOWN_FIELD');
  });

  it('refuses a negative-zero option code on a field that admits options', () => {
    const store = measureStore();
    store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_rating',
        label: 'Rating',
        primitive: 'integer',
        control: 'rating',
        options: [{ code: 1, label: 'One' }],
      },
    });
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'addOption',
      fieldId: 'f_rating',
      code: -0,
      label: 'Zero',
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('MALFORMED_COMMAND');
    expect(store.getState()).toBe(before);
  });

  it.each([
    ['two codes whose slugs file one key', ['a b', 'a_b']],
    ['the same code twice', ['a', 'a']],
  ])('refuses %s before it can file two texts under one key', (_label, codes) => {
    const store = createAuthoringStore(emptyFourLocale());

    const outcome = store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_grade',
        label: 'Grade',
        primitive: 'string',
        control: 'select',
        options: codes.map((code) => ({ code, label: code })),
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal).toMatchObject({
      code: 'DUPLICATE_ID',
      detail: expect.stringContaining('twice'),
    });
  });

  it.each(['parent', 'colSpan'] as const)(
    'refuses %s on a row field instead of dropping the placement',
    (placement) => {
      const store = measureStore();
      store.dispatch({
        kind: 'addRecordArray',
        array: {
          fieldId: 'f_rows',
          rowKey: { mode: 'assigned' },
          members: [
            {
              kind: 'field',
              field: { fieldId: 'f_code', label: 'Code', primitive: 'string', control: 'text' },
            },
          ],
        },
      });
      const before = store.getState();
      const field = {
        fieldId: 'f_extra',
        label: 'Extra',
        primitive: 'string',
        control: 'text',
        ...(placement === 'parent' ? { parent: [0] } : { colSpan: 2 }),
      };

      const outcome = store.dispatch(
        malformed({
          kind: 'addRowMember',
          arrayFieldId: 'f_rows',
          member: { kind: 'field', field },
        }),
      );

      expect(outcome.ok ? undefined : outcome.refusal.code).toBe('MALFORMED_COMMAND');
      expect(store.getState()).toBe(before);
    },
  );

  it('makes each member command name its own container kind', () => {
    const store = createAuthoringStore(emptyFourLocale());
    store.dispatch({
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_rows',
        rowKey: { mode: 'assigned' },
        members: [
          {
            kind: 'record',
            recordId: 'f_panel',
            members: [
              {
                kind: 'field',
                field: { fieldId: 'f_code', label: 'Code', primitive: 'string', control: 'text' },
              },
            ],
          },
        ],
      },
    });
    const member = {
      kind: 'field',
      field: { fieldId: 'f_extra', label: 'Extra', primitive: 'string', control: 'text' },
    } as const;

    // `addRecordMember` extends a record; a record array's rows are `addRowMember`'s business.
    const onArray = store.dispatch({ kind: 'addRecordMember', parentFieldId: 'f_rows', member });
    expect(onArray.ok ? undefined : onArray.refusal.detail).toContain('use `addRowMember`');

    // And the converse: a nested record is not a row.
    const onRecord = store.dispatch({ kind: 'addRowMember', arrayFieldId: 'f_panel', member });
    expect(onRecord.ok ? undefined : onRecord.refusal.detail).toContain('use `addRecordMember`');
  });

  it('refuses a record parent that is a scalar field', () => {
    const store = measureStore();

    const outcome = store.dispatch({
      kind: 'addRecordMember',
      parentFieldId: 'f_measure',
      member: {
        kind: 'field',
        field: { fieldId: 'f_x', label: 'X', primitive: 'string', control: 'text' },
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('MALFORMED_COMMAND');
  });

  it('refuses a row key on a scalar field', () => {
    const store = measureStore();

    const outcome = store.dispatch({
      kind: 'setRowKey',
      fieldId: 'f_measure',
      rowKey: { mode: 'assigned' },
    });

    expect(outcome.ok ? undefined : outcome.refusal.detail).toContain('not a record array');
  });

  it.each([
    [
      'a freeform array gaining an option domain',
      {
        kind: 'addField',
        field: {
          fieldId: 'f_tags',
          label: 'Tags',
          primitive: 'array',
          items: 'string',
          control: 'tags',
          rowKey: { mode: 'assigned' },
        },
      },
      { kind: 'addOption', fieldId: 'f_tags', code: 'a', label: 'A' },
    ],
    [
      'a record gaining an option',
      {
        kind: 'addRecordArray',
        array: {
          fieldId: 'f_rows',
          rowKey: { mode: 'assigned' },
          members: [
            {
              kind: 'field',
              field: { fieldId: 'f_code', label: 'Code', primitive: 'string', control: 'text' },
            },
          ],
        },
      },
      { kind: 'addOption', fieldId: 'f_rows', code: 'a', label: 'A' },
    ],
    [
      'an option-bearing array gaining a row key',
      {
        kind: 'addField',
        field: {
          fieldId: 'f_areas',
          label: 'Areas',
          primitive: 'array',
          items: 'string',
          control: 'multiselect',
          options: [{ code: 'a', label: 'A' }],
        },
      },
      { kind: 'setRowKey', fieldId: 'f_areas', rowKey: { mode: 'assigned' } },
    ],
  ])('refuses %s', (_label, setupCommand, command) => {
    const store = createAuthoringStore(emptyFourLocale());
    const setup = store.dispatch(malformed(setupCommand as Readonly<Record<string, unknown>>));
    if (!setup.ok) throw new Error(setup.refusal.detail);

    const outcome = store.dispatch(malformed(command as Readonly<Record<string, unknown>>));

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('MALFORMED_COMMAND');
  });

  it('refuses a published array a new row identity', () => {
    const store = createAuthoringStore(emptyFourLocale());
    store.dispatch({
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_rows',
        rowKey: { mode: 'assigned' },
        members: [
          {
            kind: 'field',
            field: { fieldId: 'f_code', label: 'Code', primitive: 'string', control: 'text' },
          },
        ],
      },
    });
    commitTranslations(store);
    const published = createAuthoringStore(store.getState().document, {
      published: { schemaVersion: 1, fields: ['f_rows', 'f_code'] },
    });

    const outcome = published.dispatch({
      kind: 'setRowKey',
      fieldId: 'f_rows',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('PUBLISHED_FIELD');
  });

  it('refuses a member that is already declared, or declared twice by one command', () => {
    const store = createAuthoringStore(emptyFourLocale());
    store.dispatch({
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_rows',
        rowKey: { mode: 'assigned' },
        members: [
          {
            kind: 'field',
            field: { fieldId: 'f_code', label: 'Code', primitive: 'string', control: 'text' },
          },
        ],
      },
    });

    const twice = store.dispatch({
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_other',
        rowKey: { mode: 'assigned' },
        members: [
          {
            kind: 'field',
            field: { fieldId: 'f_a', label: 'A', primitive: 'string', control: 'text' },
          },
          {
            kind: 'field',
            field: { fieldId: 'f_a', label: 'A again', primitive: 'string', control: 'text' },
          },
        ],
      },
    });
    expect(twice.ok ? undefined : twice.refusal.code).toBe('DUPLICATE_ID');

    const taken = store.dispatch({
      kind: 'addRowMember',
      arrayFieldId: 'f_rows',
      member: {
        kind: 'field',
        field: { fieldId: 'f_code', label: 'Again', primitive: 'string', control: 'text' },
      },
    });
    expect(taken.ok ? undefined : taken.refusal.code).toBe('DUPLICATE_ID');
  });

  it('refuses a group path that names a node which is not a group, or does not exist', () => {
    const store = measureStore();

    expect(store.dispatch({ kind: 'setGroupColumns', group: [0, 0], columns: 2 })).toMatchObject({
      ok: false,
      refusal: { code: 'UNKNOWN_LAYOUT' },
    });
    expect(store.dispatch({ kind: 'setGroupColumns', group: [0], columns: 2 })).toMatchObject({
      ok: false,
      refusal: { code: 'INVALID_LAYOUT' },
    });
  });

  it('clamps a nested group through the rebuilt branch above it', () => {
    const store = measureStore();
    store.dispatch({
      kind: 'addLayoutNode',
      node: { kind: 'group', columns: 4, children: [] },
    });
    store.dispatch({
      kind: 'addLayoutNode',
      node: { kind: 'group', columns: 4, children: [] },
      parent: [1],
    });
    store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_wide',
        label: 'Wide',
        primitive: 'string',
        control: 'text',
        parent: [1, 0],
        colSpan: 4,
      },
    });

    const outcome = store.dispatch({ kind: 'setGroupColumns', group: [1, 0], columns: 3 });

    expect(outcome).toMatchObject({
      ok: true,
      effects: { clamped: [{ fieldId: 'f_wide', from: 4, to: 3 }] },
    });
    const outer = store.getState().document.layout[1];
    expect(outer?.['children']).toMatchObject([{ kind: 'group', columns: 3 }]);
  });

  it('refuses a rule parameter named __proto__ instead of dropping it at the command boundary', () => {
    const store = measureStore();
    const before = store.getState();
    const params: unknown = JSON.parse('{"__proto__":"f_measure"}');

    const outcome = store.dispatch(
      malformed({
        kind: 'addRule',
        rule: {
          ruleId: 'r_measure',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_measure',
          expression: { mode: 'advanced', source: 'f_measure > 0' },
          severity: 'block',
          message: 'Measure {__proto__}',
          params,
        },
      }),
    );
    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('INVALID_STRUCTURE');
    expect(store.getState()).toBe(before);
  });

  it('refuses an annotation named __proto__ instead of dropping it at the command boundary', () => {
    const store = measureStore();
    const before = store.getState();
    const annotations: unknown = JSON.parse('{"__proto__":true}');

    const outcome = store.dispatch(
      malformed({
        kind: 'addField',
        field: {
          fieldId: 'f_bad',
          label: 'Bad',
          primitive: 'string',
          control: 'text',
          annotations,
        },
      }),
    );

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('UNKNOWN_PROPERTY');
    expect(store.getState()).toBe(before);
  });

  it('refuses a layout member named __proto__ instead of losing it to the prototype setter', () => {
    const store = measureStore();
    const before = store.getState();
    const node: unknown = JSON.parse('{"kind":"field","__proto__":true}');

    const command = malformed({ kind: 'editLayoutNode', target: [0], node });
    const parsed = parseCommand(command);
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.command.kind === 'editLayoutNode') {
      expect(Object.hasOwn(parsed.command.node, '__proto__')).toBe(true);
    }
    const outcome = store.dispatch(command);

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('UNKNOWN_PROPERTY');
    expect(store.getState()).toBe(before);
  });

  it('refuses an annotation member the metaschema does not declare on a nested field', () => {
    const store = createAuthoringStore(emptyFourLocale());
    store.dispatch({
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_rows',
        rowKey: { mode: 'assigned' },
        members: [
          {
            kind: 'field',
            field: { fieldId: 'f_code', label: 'Code', primitive: 'string', control: 'text' },
          },
        ],
      },
    });

    const outcome = store.dispatch({
      kind: 'addRowMember',
      arrayFieldId: 'f_rows',
      member: {
        kind: 'field',
        field: {
          fieldId: 'f_bad',
          label: 'Bad',
          primitive: 'string',
          control: 'text',
          annotations: { unknownAnnotation: true },
        },
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('UNKNOWN_PROPERTY');
  });

  it('mints an option label from a nested field path', () => {
    const store = createAuthoringStore(emptyFourLocale());
    store.dispatch({
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_rows',
        rowKey: { mode: 'assigned' },
        members: [
          {
            kind: 'field',
            field: {
              fieldId: 'f_grade',
              label: 'Grade',
              primitive: 'string',
              control: 'select',
              options: [{ code: 'z', label: 'Fail' }],
            },
          },
        ],
      },
    });

    const outcome = store.dispatch({
      kind: 'addOption',
      fieldId: 'f_grade',
      code: 'a',
      label: 'Pass',
    });

    expect(outcome).toMatchObject({ ok: true });
    expect(store.getState().document.messages['option.f_rows.f_grade.a']).toEqual({ en: 'Pass' });
  });
});

describe('translations and locale fallbacks', () => {
  it.each([
    [
      'a text that is empty',
      [{ messageKey: 'field.f_measure', locale: 'es', text: ' ' }],
      'MALFORMED_COMMAND',
    ],
    [
      'a locale that is not a tag',
      [{ messageKey: 'field.f_measure', locale: 'spanish', text: 'S' }],
      'INVALID_LOCALE',
    ],
  ] as const)('refuses %s in an import', (_label, translations, code) => {
    const store = measureStore();
    const before = store.getState();

    const outcome = importTranslations(
      store.getState().document,
      translations as readonly { messageKey: string; locale: string; text: string }[],
    );

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe(code);
    // The pure import refuses the same batch the command does, and touches nothing.
    expect(store.dispatch(malformed({ kind: 'importTranslations', translations }))).toMatchObject({
      ok: false,
      refusal: { code },
    });
    expect(store.getState()).toBe(before);
  });

  it('reads the source text of a document that declares no default locale', () => {
    const store = measureStore();
    const document = store.getState().document;
    const gaps = exportMissingTranslations({
      schemaId: document.schemaId,
      schemaVersion: document.schemaVersion,
      exprVersion: document.exprVersion,
      fields: document.fields,
      layout: document.layout,
      messages: document.messages,
      locales: ['en', 'es'],
    });

    expect(gaps).toEqual([
      { messageKey: 'field.f_measure', locale: 'es', sourceText: 'Measure', sourceLocale: 'en' },
    ]);
  });

  it('does not lose a message named __proto__ to the object prototype setter', () => {
    const store = measureStore();
    const before = store.getState();
    // A layout node names the key, so reachability admits the write and the prototype-safety
    // question is what the test actually exercises; the closed metaschema still refuses the
    // spelling on the way into the store.
    const naming: AuthoringDocument = {
      ...before.document,
      layout: [{ kind: 'callout', textKey: '__proto__' }],
    };

    const translations = [{ messageKey: '__proto__', locale: 'en', text: 'Not a message key' }];
    const pure = importTranslations(naming, translations);
    expect(pure.ok && Object.hasOwn(pure.document.messages, '__proto__')).toBe(true);
    expect(Object.hasOwn(Object.prototype, 'en')).toBe(false);

    const outcome = store.dispatch({
      kind: 'setMessageText',
      messageKey: '__proto__',
      locale: 'en',
      text: 'Not a message key',
    });

    expect(outcome.ok).toBe(false);
    expect(store.getState()).toBe(before);

    const imported = store.dispatch({ kind: 'importTranslations', translations });
    expect(imported.ok).toBe(false);
    expect(store.getState()).toBe(before);
  });

  it('refuses a text for a message key no declaration, rule or layout node names', () => {
    const store = measureStore();
    const before = store.getState();

    const edited = store.dispatch({
      kind: 'setMessageText',
      messageKey: 'field.f_ghost',
      locale: 'en',
      text: 'Ghost',
    });
    expect(edited.ok ? undefined : edited.refusal.code).toBe('UNKNOWN_MESSAGE');
    expect(store.getState()).toBe(before);

    const imported = store.dispatch({
      kind: 'importTranslations',
      translations: [{ messageKey: 'field.f_ghost', locale: 'en', text: 'Ghost' }],
    });
    expect(imported.ok ? undefined : imported.refusal.code).toBe('UNKNOWN_MESSAGE');
    expect(store.getState()).toBe(before);

    // The refusal is the point: the typo cannot reserve the slot the field is about to take.
    const added = store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_ghost', label: 'Ghost', primitive: 'string', control: 'text' },
    });
    expect(added.ok ? undefined : added.refusal.code).toBeUndefined();
    expect(store.getState().document.messages['field.f_ghost']).toEqual({ en: 'Ghost' });
  });

  it('names a layout node’s title key, so its first text can be written', () => {
    const base = measureStore().getState().document;
    const store = createAuthoringStore({
      ...base,
      layout: [
        {
          kind: 'wizard',
          children: [
            {
              kind: 'step',
              stepId: 's_one',
              titleKey: 'step.s_one',
              children: [{ kind: 'field', fieldId: 'f_measure' }],
            },
          ],
        },
      ],
    });

    const titled = store.dispatch({
      kind: 'setMessageText',
      messageKey: 'step.s_one',
      locale: 'es',
      text: 'Paso uno',
    });

    expect(titled.ok ? undefined : titled.refusal.detail).toBeUndefined();
    expect(store.getState().document.messages['step.s_one']).toEqual({ es: 'Paso uno' });
  });

  it('names the document title key, so its first text can be written', () => {
    const base = measureStore().getState().document;
    const store = createAuthoringStore({ ...base, titleKey: 'schema.title' });

    const titled = store.dispatch({
      kind: 'setMessageText',
      messageKey: 'schema.title',
      locale: 'en',
      text: 'A titled form',
    });

    expect(titled.ok ? undefined : titled.refusal.detail).toBeUndefined();
    expect(store.getState().document.messages['schema.title']).toEqual({ en: 'A titled form' });
  });

  it('lets an entry the catalogue already holds be corrected, even if nothing names it', () => {
    const store = measureStore();
    const before = store.getState();
    const legacy: AuthoringDocument = {
      ...before.document,
      messages: { ...before.document.messages, 'legacy.slot': { en: 'Old text' } },
    };
    const withLegacy = createAuthoringStore(legacy);

    const corrected = withLegacy.dispatch({
      kind: 'setMessageText',
      messageKey: 'legacy.slot',
      locale: 'en',
      text: 'Corrected',
    });

    expect(corrected.ok ? undefined : corrected.refusal.detail).toBeUndefined();
    expect(withLegacy.getState().document.messages['legacy.slot']).toEqual({ en: 'Corrected' });
  });

  it('refuses two texts for one slot in one batch rather than keeping the last silently', () => {
    const store = measureStore();
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'importTranslations',
      translations: [
        { messageKey: 'field.f_measure', locale: 'es', text: 'Medida' },
        { messageKey: 'field.f_measure', locale: 'es', text: 'Medición' },
      ],
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('DUPLICATE_ID');
    expect(outcome.ok ? undefined : outcome.refusal.detail).toContain('twice');
    expect(store.getState()).toBe(before);
  });

  it('discovers every message slot in MESSAGE_SLOTS via setMessageText and ignores literal param names', () => {
    const SLOT_KEY_BY_PATH: Readonly<Record<string, string>> = {
      titleKey: 'slot.doc.title',
      'fields+.labelKey': 'slot.field.label',
      'fields+.descriptionKey': 'slot.field.description',
      'fields+.placeholderKey': 'slot.field.placeholder',
      'fields+.requiredMessageKey': 'slot.field.required',
      'fields+.minimumMessageKey': 'slot.field.minimum',
      'fields+.maximumMessageKey': 'slot.field.maximum',
      'fields+.minLengthMessageKey': 'slot.field.min_length',
      'fields+.maxLengthMessageKey': 'slot.field.max_length',
      'fields+.maxScaleMessageKey': 'slot.field.max_scale',
      'fields+.options.labelKey': 'slot.option.label',
      'fields+.options.unavailableMessageKey': 'slot.option.unavailable',
      'fields+.options.unavailableWithheldMessageKey': 'slot.option.unavailable_withheld',
      'fields+.options.suggests.labelKey': 'slot.option.suggest',
      'layout.children*.titleKey': 'slot.layout.title',
      'layout.children*.textKey': 'slot.layout.text',
      'layout.children*.descriptionKey': 'slot.layout.description',
      'layout.children*.readouts.labelKey': 'slot.layout.readout',
      'rules.messageKey': 'slot.rule.message',
      'rules.withheldMessageKey': 'slot.rule.withheld',
      'rules.gate.items.messageKey': 'slot.gate.item.message',
      'rules.gate.items.withheldMessageKey': 'slot.gate.item.withheld',
      'rules.reasons.messageKey': 'slot.screen.reason.message',
      'rules.reasons.withheldMessageKey': 'slot.screen.reason.withheld',
      'rules.suggests.labelKey': 'slot.rule.suggest',
    };

    expect(Object.keys(SLOT_KEY_BY_PATH).sort()).toEqual(
      MESSAGE_SLOTS.map((slot) => slot.path).sort(),
    );

    const fixture: AuthoringDocument = {
      schemaId: 'slot_contract_fixture',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      titleKey: 'slot.doc.title',
      fields: [
        {
          fieldId: 'f_text',
          primitive: 'string',
          control: 'text',
          labelKey: 'slot.field.label',
          descriptionKey: 'slot.field.description',
          placeholderKey: 'slot.field.placeholder',
          required: true,
          requiredMessageKey: 'slot.field.required',
          minLength: 1,
          minLengthMessageKey: 'slot.field.min_length',
          maxLength: 40,
          maxLengthMessageKey: 'slot.field.max_length',
        },
        {
          fieldId: 'f_dec',
          primitive: 'decimal',
          control: 'decimal',
          minimum: '0',
          minimumMessageKey: 'slot.field.minimum',
          maximum: '100',
          maximumMessageKey: 'slot.field.maximum',
          maxScale: 2,
          maxScaleMessageKey: 'slot.field.max_scale',
        },
        {
          fieldId: 'f_choice',
          primitive: 'string',
          control: 'select',
          options: [
            {
              code: 'a',
              labelKey: 'slot.option.label',
              availableWhen: 'f_text == "ok"',
              unavailableMessageKey: 'slot.option.unavailable',
              unavailableParams: { text: 'f_text' },
              unavailableWithheldMessageKey: 'slot.option.unavailable_withheld',
              suggests: [
                {
                  labelKey: 'slot.option.suggest',
                  operations: [{ kind: 'value', ref: { fieldId: 'f_text' }, value: '"ok"' }],
                },
              ],
            },
          ],
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'slot.layout.title',
          descriptionKey: 'slot.layout.description',
          columns: 1,
          children: [
            { kind: 'callout', tone: 'info', textKey: 'slot.layout.text' },
            {
              kind: 'summary_card',
              titleKey: 'slot.layout.title',
              readouts: [{ value: 'f_text', labelKey: 'slot.layout.readout' }],
            },
            { kind: 'field', fieldId: 'f_text', colSpan: 1 },
            { kind: 'field', fieldId: 'f_dec', colSpan: 1 },
            { kind: 'field', fieldId: 'f_choice', colSpan: 1 },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_val',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_text',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'slot.rule.message',
          withheldMessageKey: 'slot.rule.withheld',
          params: { messageKey: 'f_text', withheldMessageKey: 'f_dec' },
          expr: 'f_text == "ok"',
          suggests: [
            {
              labelKey: 'slot.rule.suggest',
              operations: [{ kind: 'value', ref: { fieldId: 'f_text' }, value: '"ok"' }],
            },
          ],
        },
        {
          ruleId: 'r_gate',
          kind: 'gate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'slot.rule.message',
          expr: 'true',
          gate: {
            hard: true,
            items: [
              {
                itemId: 'i_one',
                messageKey: 'slot.gate.item.message',
                withheldMessageKey: 'slot.gate.item.withheld',
                params: { text: 'f_text' },
                expr: 'true',
              },
            ],
          },
        },
        {
          ruleId: 'r_screen',
          kind: 'screen',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'slot.rule.message',
          expr: 'true',
          reasons: [
            {
              code: 'NEED_REVIEW',
              messageKey: 'slot.screen.reason.message',
              withheldMessageKey: 'slot.screen.reason.withheld',
              params: { text: 'f_text' },
              when: 'true',
            },
          ],
        },
      ],
      messages: {},
    };

    const store = createAuthoringStore(fixture);
    for (const [slotPath, messageKey] of Object.entries(SLOT_KEY_BY_PATH)) {
      const outcome = store.dispatch({
        kind: 'setMessageText',
        messageKey,
        locale: 'en',
        text: `Copy for ${slotPath}`,
      });
      expect(outcome.ok ? undefined : outcome.refusal, slotPath).toBeUndefined();
      expect(store.getState().document.messages[messageKey], slotPath).toEqual({
        en: `Copy for ${slotPath}`,
      });
    }

    // Values stored under literal `messageKey` / `withheldMessageKey` param entries are valid
    // message-key spellings, so reaching `UNKNOWN_MESSAGE` proves the typed walk ignores `params`.
    for (const shadowKey of ['f_text', 'f_dec']) {
      const refused = store.dispatch({
        kind: 'setMessageText',
        messageKey: shadowKey,
        locale: 'en',
        text: 'Should not be addressable',
      });
      expect(refused.ok ? undefined : refused.refusal.code, shadowKey).toBe('UNKNOWN_MESSAGE');
    }
    for (const literalParamName of ['messageKey', 'withheldMessageKey']) {
      const refused = store.dispatch({
        kind: 'setMessageText',
        messageKey: literalParamName,
        locale: 'en',
        text: 'Should not be addressable',
      });
      expect(refused.ok, literalParamName).toBe(false);
    }
  });

  it('names the actual locale of a fallback source text', () => {
    const store = measureStore();
    const document: AuthoringDocument = {
      ...store.getState().document,
      messages: { 'field.f_measure': { es: 'Solamente' } },
    };

    const work = exportMissingTranslations(document).find(
      (gap) => gap.messageKey === 'field.f_measure' && gap.locale === 'en',
    );

    expect(work).toMatchObject({ sourceText: 'Solamente', sourceLocale: 'es' });
  });

  it('refuses a minted label when the document declares no default locale', () => {
    const bare: AuthoringStore = createAuthoringStore({
      schemaId: 'bare_form',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [],
      layout: [],
      messages: {},
    });

    const outcome = bare.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
    });

    // Dropping the text would report an unresolved message key instead of the cause; the store
    // refuses and names the member that has to be declared.
    expect(outcome.ok ? undefined : outcome.refusal).toMatchObject({
      code: 'MALFORMED_COMMAND',
      path: '$.defaultLocale',
    });
    expect(bare.getState().document.messages).toEqual({});
  });

  it.each([
    ['a non-canonical locale', { messageKey: 'field.f_measure', locale: 'PT-br', text: 'M' }],
    ['a value that is not a tag', { messageKey: 'field.f_measure', locale: 'spanish', text: 'M' }],
  ])('refuses %s on a single message edit and on an import alike', (_label, entry) => {
    const store = measureStore();
    const before = store.getState();

    const edited = store.dispatch({ kind: 'setMessageText', ...entry });
    const imported = store.dispatch({ kind: 'importTranslations', translations: [entry] });

    expect(edited.ok ? undefined : edited.refusal).toMatchObject({
      code: 'INVALID_LOCALE',
      path: '#.locale',
    });
    expect(imported.ok ? undefined : imported.refusal.code).toBe('INVALID_LOCALE');
    expect(store.getState()).toBe(before);
  });

  it('refuses a preview of a document with no catalogue locale', () => {
    const document = {
      schemaId: 'bare_form',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [],
      layout: [],
      messages: {},
    } as const;

    const preview = compilePreview(document);

    expect(preview.ok).toBe(false);
    expect(preview.ok ? [] : preview.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'MESSAGE_LOCALE',
    ]);
  });

  it('does not drop a prototype-named catalogue entry while building a preview', () => {
    const document = measureStore().getState().document;
    const messages = Object.fromEntries([
      ...Object.entries(document.messages),
      ['__proto__', { en: 'Not a message key' }],
    ]);

    const preview = compilePreview({ ...document, messages });

    expect(preview.ok).toBe(false);
    expect(preview.ok ? [] : preview.diagnostics.map((entry) => entry.code)).toContain(
      'SCHEMA_INVALID',
    );
  });

  it('refuses a preview request that is not a locale tag', () => {
    const preview = compilePreview(measureStore().getState().document, { locale: 'english' });

    expect(preview.ok ? [] : preview.diagnostics[0]?.detail).toContain('is not a locale tag');
  });
});

describe('document paths a card reader cannot place', () => {
  it.each([
    ['no root', 'fields[0]'],
    ['a truncated index', '$.fields['],
    ['a quoted member that is not JSON', '$.messages[oops]'],
    ['a member after a non-index step on layout', '$.layout.note.colSpan'],
    ['a number where a quoted key should be', '$.messages[0]'],
  ])('leaves a diagnostic with %s unattached', (_label, path) => {
    const document = measureStore().getState().document;
    const diagnostic = { code: 'SCHEMA_INVALID', path, detail: 'invalid path' } as const;

    expect(diagnosticCardField(document, diagnostic)).toBeUndefined();
    expect(unattachedDiagnostics(document, [diagnostic])).toEqual([diagnostic]);
  });
});

describe('bounded option refusal details', () => {
  function storeWithOptions(codes: readonly string[]): AuthoringStore {
    const store = createAuthoringStore(emptyFourLocale());
    const added = store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_plan',
        label: 'Plan',
        primitive: 'string',
        control: 'select',
        options: codes.map((code, index) => ({ code, label: `Option ${String(index)}` })),
      },
    });
    expect(added.ok).toBe(true);
    return store;
  }

  it('bounds over-long option codes on empty-domain, non-empty-domain, and already-deprecated refusals', () => {
    const longMissing = `${'m'.repeat(70)}_missing_tail`;
    const longDeclared = `${'d'.repeat(70)}_declared_tail`;

    const noDomainStore = measureStore();
    const emptyDomain = noDomainStore.dispatch({
      kind: 'deprecateOption',
      fieldId: 'f_measure',
      code: longMissing,
    });
    expect(emptyDomain.ok).toBe(false);
    if (!emptyDomain.ok) {
      expect(emptyDomain.refusal.code).toBe('UNKNOWN_OPTION');
      expect(emptyDomain.refusal.detail).toContain(`\`${'m'.repeat(64)}...\``);
      expect(emptyDomain.refusal.detail).not.toContain('_missing_tail');
    }

    const withDomainStore = storeWithOptions([longDeclared]);
    const unknown = withDomainStore.dispatch({
      kind: 'deprecateOption',
      fieldId: 'f_plan',
      code: longMissing,
    });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) {
      expect(unknown.refusal.code).toBe('UNKNOWN_OPTION');
      expect(unknown.refusal.detail).toContain(`\`${'m'.repeat(64)}...\``);
      expect(unknown.refusal.detail).toContain(`\`${'d'.repeat(64)}...\``);
      expect(unknown.refusal.detail).not.toContain('_missing_tail');
      expect(unknown.refusal.detail).not.toContain('_declared_tail');
    }

    expect(
      withDomainStore.dispatch({ kind: 'deprecateOption', fieldId: 'f_plan', code: longDeclared })
        .ok,
    ).toBe(true);
    const alreadyDeprecated = withDomainStore.dispatch({
      kind: 'deprecateOption',
      fieldId: 'f_plan',
      code: longDeclared,
    });
    expect(alreadyDeprecated.ok).toBe(false);
    if (!alreadyDeprecated.ok) {
      expect(alreadyDeprecated.refusal.code).toBe('ALREADY_DEPRECATED');
      expect(alreadyDeprecated.refusal.detail).toContain(`\`${'d'.repeat(64)}...\``);
      expect(alreadyDeprecated.refusal.detail).not.toContain('_declared_tail');
    }
  });

  it('caps wide option domains at 12 inline entries and leaves exact-12 domains uncapped', () => {
    const exactCodes = Array.from(
      { length: 12 },
      (_, index) => `opt_${String(index).padStart(2, '0')}`,
    );
    const exactStore = storeWithOptions(exactCodes);
    const exactRefusal = exactStore.dispatch({
      kind: 'deprecateOption',
      fieldId: 'f_plan',
      code: 'missing',
    });
    expect(exactRefusal.ok).toBe(false);
    if (!exactRefusal.ok) {
      expect(exactRefusal.refusal.code).toBe('UNKNOWN_OPTION');
      for (const code of exactCodes) {
        expect(exactRefusal.refusal.detail).toContain(`\`${code}\``);
      }
      expect(exactRefusal.refusal.detail).not.toContain('more');
    }

    const wideCodes = Array.from(
      { length: 15 },
      (_, index) => `opt_${String(index).padStart(2, '0')}`,
    );
    const wideStore = storeWithOptions(wideCodes);
    const wideRefusal = wideStore.dispatch({
      kind: 'deprecateOption',
      fieldId: 'f_plan',
      code: 'missing',
    });
    expect(wideRefusal.ok).toBe(false);
    if (!wideRefusal.ok) {
      expect(wideRefusal.refusal.code).toBe('UNKNOWN_OPTION');
      expect(wideRefusal.refusal.detail).toContain('`opt_00`');
      expect(wideRefusal.refusal.detail).toContain('`opt_11`');
      expect(wideRefusal.refusal.detail).toContain(', and 3 more');
      expect(wideRefusal.refusal.detail).not.toContain('opt_12');
      expect(wideRefusal.refusal.detail).not.toContain('opt_14');
    }
  });

  it('bounds over-long duplicate option codes on addOption refusals', () => {
    const longDuplicate = `${'x'.repeat(70)}_dup_tail`;
    const store = storeWithOptions(['initial']);

    expect(
      store.dispatch({
        kind: 'addOption',
        fieldId: 'f_plan',
        code: longDuplicate,
        label: 'First',
      }).ok,
    ).toBe(true);

    const duplicate = store.dispatch({
      kind: 'addOption',
      fieldId: 'f_plan',
      code: longDuplicate,
      label: 'Second',
    });
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) {
      expect(duplicate.refusal.code).toBe('DUPLICATE_ID');
      expect(duplicate.refusal.detail).toContain(`\`${'x'.repeat(64)}...\``);
      expect(duplicate.refusal.detail).not.toContain('_dup_tail');
    }
  });

  it('preserves astral surrogate pairs at the 64-code-point refusal boundary', () => {
    const astralCode = `${'a'.repeat(63)}\u{1F600}Z`;
    expect(Array.from(astralCode)).toHaveLength(65);

    const store = measureStore();
    const refused = store.dispatch({
      kind: 'deprecateOption',
      fieldId: 'f_measure',
      code: astralCode,
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.refusal.code).toBe('UNKNOWN_OPTION');
      expect(refused.refusal.detail).toContain(`\`${'a'.repeat(63)}\u{1F600}...\``);
      expect(refused.refusal.detail).not.toContain('\u{1F600}Z');
      const hasLoneSurrogate = Array.from(refused.refusal.detail).some((character) => {
        const codePoint = character.codePointAt(0) ?? 0;
        return codePoint >= 0xd800 && codePoint <= 0xdfff;
      });
      expect(hasLoneSurrogate).toBe(false);
    }
  });

  it('bounds over-long invalid duration option codes through parseCommand and store.dispatch', () => {
    const longInvalid = `${'u'.repeat(70)}_tail`;
    const command: AuthoringCommand = {
      kind: 'addField',
      field: {
        fieldId: 'f_wait',
        label: 'Wait',
        primitive: 'duration',
        control: 'select',
        unit: 'minutes',
        options: [{ code: longInvalid, label: 'Invalid' }],
      },
    };

    const parsed = parseCommand(command);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.refusal.code).toBe('MALFORMED_COMMAND');
      expect(parsed.refusal.detail).toContain(`\`${'u'.repeat(64)}...\``);
      expect(parsed.refusal.detail).not.toContain('_tail');
    }

    const store = createAuthoringStore(emptyFourLocale());
    const dispatched = store.dispatch(command);
    expect(dispatched.ok).toBe(false);
    if (!dispatched.ok) {
      expect(dispatched.refusal.code).toBe('MALFORMED_COMMAND');
      expect(dispatched.refusal.detail).toContain(`\`${'u'.repeat(64)}...\``);
      expect(dispatched.refusal.detail).not.toContain('_tail');
    }
  });
});
