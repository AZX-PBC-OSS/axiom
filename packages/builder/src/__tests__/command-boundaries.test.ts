import { describe, expect, it } from 'vitest';
import {
  createAuthoringStore,
  createEmptySchema,
  readDocument,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type {
  AuthoringDocument,
  AuthoringCommand,
  AuthoringRule,
  AuthoringStore,
} from '@azx-pbc/axiom-builder';

/**
 * The command families' closed boundaries, reached through `dispatch`.
 *
 * A command is a narrow constructor of authoring intent: it refuses a member the union does not
 * state, a value the metaschema cannot carry, and two authorities for one fact, at the member the
 * author would repair. The cases below name that member and assert the document and history are
 * untouched, because a refusal that committed anything would be a second, unreported outcome.
 * The successful case proves the rich vector slots — field references, an access overlay, a civil
 * date and capabilities — survive the round trip the store's reader admits.
 */

function emptyStore(): AuthoringStore {
  return createAuthoringStore(
    createEmptySchema({ schemaId: 'command_boundaries', defaultLocale: 'en', locales: ['en'] }),
  );
}

function dispatchOk(store: AuthoringStore, command: AuthoringCommand): void {
  const outcome = store.dispatch(command);
  if (!outcome.ok) {
    throw new Error(
      `${command.kind} was refused: ${outcome.refusal.path} ${outcome.refusal.detail}`,
    );
  }
}

function baseStore(): AuthoringStore {
  const store = emptyStore();
  for (const command of [
    {
      kind: 'addField',
      field: { fieldId: 'f_text', label: 'Text', primitive: 'string', control: 'text' },
    },
    {
      kind: 'addField',
      field: { fieldId: 'f_int', label: 'Count', primitive: 'integer', control: 'integer' },
    },
    {
      kind: 'addField',
      field: {
        fieldId: 'f_rows',
        label: 'Rows',
        primitive: 'array',
        control: 'multiselect',
        items: 'integer',
        rowKey: { mode: 'assigned' },
      },
    },
    {
      kind: 'addRule',
      rule: {
        ruleId: 'r_note',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_text',
        message: 'The text is required',
        expression: { mode: 'advanced', source: 'present(f_text)' },
      },
    },
  ] satisfies readonly AuthoringCommand[]) {
    dispatchOk(store, command);
  }
  return store;
}

/** A command as an untrusted form state hands it over: the parse is the door under test. */
function untyped(value: Readonly<Record<string, unknown>>): AuthoringCommand {
  return value as unknown as AuthoringCommand;
}

interface RefusalCase {
  readonly label: string;
  readonly command: AuthoringCommand;
  readonly code: 'MALFORMED_COMMAND' | 'UNKNOWN_RULE';
  /** A member the refusal must name in its path or detail. */
  readonly member: string;
}

const CASES: readonly RefusalCase[] = [
  // The document family.
  {
    label: 'a context-root path that is not text',
    command: untyped({ kind: 'setContextRoot', root: { path: 7, primitive: 'string' } }),
    code: 'MALFORMED_COMMAND',
    member: 'path',
  },
  {
    label: 'a context-root path that is not dotted lower case',
    command: untyped({
      kind: 'setContextRoot',
      root: { path: 'Tenant.Region', primitive: 'string' },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'dotted lower-case',
  },
  {
    label: 'a reserved context root',
    command: { kind: 'setContextRoot', root: { path: 'record_date', primitive: 'date' } },
    code: 'MALFORMED_COMMAND',
    member: 'reserved',
  },
  {
    label: 'context-root items on a scalar root',
    command: untyped({
      kind: 'setContextRoot',
      root: { path: 'site', primitive: 'string', items: { primitive: 'string' } },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'items',
  },
  {
    label: 'a dataset version below one',
    command: { kind: 'pinDataset', tableId: 'rates', tableVersion: 0 },
    code: 'MALFORMED_COMMAND',
    member: 'tableVersion',
  },
  {
    label: 'a hiding policy outside the vocabulary',
    command: untyped({ kind: 'setOnHide', onHide: 'drop' }),
    code: 'MALFORMED_COMMAND',
    member: 'onHide',
  },
  {
    label: 'an empty locale set',
    command: untyped({ kind: 'setLocales', locales: [], defaultLocale: 'en' }),
    code: 'MALFORMED_COMMAND',
    member: 'locale',
  },
  {
    label: 'a primary rule kind outside gate and screen',
    command: untyped({ kind: 'setPrimary', ruleKind: 'validate', ruleId: 'r_note' }),
    code: 'MALFORMED_COMMAND',
    member: 'ruleKind',
  },
  {
    label: 'a signature coverage list with no target',
    command: untyped({ kind: 'setSignatureCovers', fieldId: 'f_text', covers: [] }),
    code: 'MALFORMED_COMMAND',
    member: 'covers',
  },
  {
    label: 'a document title that is only whitespace',
    command: untyped({ kind: 'setDocumentTitle', text: ' ' }),
    code: 'MALFORMED_COMMAND',
    member: 'text',
  },
  {
    label: 'a translation under a non-identifier key',
    command: untyped({
      kind: 'importTranslations',
      translations: [{ messageKey: 'Not A Key', locale: 'en', text: 'Text' }],
    }),
    code: 'MALFORMED_COMMAND',
    member: 'messageKey',
  },
  {
    label: 'message text under a non-identifier key',
    command: untyped({ kind: 'setMessageText', messageKey: 'Not A Key', locale: 'en', text: 'X' }),
    code: 'MALFORMED_COMMAND',
    member: 'messageKey',
  },

  // The layout family.
  {
    label: 'a layout edit that states the tree below the node',
    command: untyped({
      kind: 'editLayoutNode',
      target: [0],
      node: { kind: 'group', children: [] },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'children',
  },
  {
    label: 'a layout edit that states a group’s columns',
    command: untyped({
      kind: 'editLayoutNode',
      target: [0],
      node: { kind: 'group', columns: 2 },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'columns',
  },
  {
    label: 'a layout edit whose kind is not text',
    command: untyped({ kind: 'editLayoutNode', target: [0], node: { kind: 2 } }),
    code: 'MALFORMED_COMMAND',
    member: 'kind',
  },
  {
    label: 'a layout edit that changes nothing',
    command: untyped({ kind: 'editLayoutNode', target: [0], node: {} }),
    code: 'MALFORMED_COMMAND',
    member: 'at least one member',
  },
  {
    label: 'a negative layout move index',
    command: untyped({ kind: 'moveLayoutNode', target: [0], index: -1 }),
    code: 'MALFORMED_COMMAND',
    member: 'index',
  },
  {
    label: 'a column span wider than the layout states',
    command: untyped({ kind: 'placeField', fieldId: 'f_text', colSpan: 9 }),
    code: 'MALFORMED_COMMAND',
    member: 'colSpan',
  },

  // The rule family.
  {
    label: 'a gate that names one item id twice',
    command: untyped({
      kind: 'addRule',
      rule: {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        message: 'The gate did not pass',
        expression: { mode: 'advanced', source: 'true' },
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_same',
              message: 'First',
              expression: { mode: 'advanced', source: 'true' },
            },
            {
              itemId: 'i_same',
              message: 'Second',
              expression: { mode: 'advanced', source: 'true' },
            },
          ],
        },
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'itemId',
  },
  {
    label: 'a gate that states no gate payload',
    command: untyped({
      kind: 'addRule',
      rule: {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        message: 'The gate did not pass',
        expression: { mode: 'advanced', source: 'true' },
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'gate',
  },
  {
    label: 'a validate rule that states a gate payload',
    command: untyped({
      kind: 'addRule',
      rule: {
        ruleId: 'r_validate',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_text',
        message: 'No',
        expression: { mode: 'advanced', source: 'true' },
        gate: {
          hard: true,
          items: [{ itemId: 'i', message: 'I', expression: { mode: 'advanced', source: 'true' } }],
        },
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'gate',
  },
  {
    label: 'a default writer without its override field',
    command: untyped({
      kind: 'addRule',
      rule: {
        ruleId: 'r_default',
        kind: 'defaultCompute',
        scope: 'field',
        fieldId: 'f_int',
        expression: { mode: 'advanced', source: '1' },
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'overrideFieldId',
  },
  {
    label: 'a non-writer that states an override field',
    command: untyped({
      kind: 'addRule',
      rule: {
        ruleId: 'r_validate',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_text',
        message: 'No',
        expression: { mode: 'advanced', source: 'true' },
        overrideFieldId: 'f_int',
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'overrideFieldId',
  },
  {
    label: 'a non-screen that states a referral condition',
    command: untyped({
      kind: 'addRule',
      rule: {
        ruleId: 'r_validate',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_text',
        message: 'No',
        expression: { mode: 'advanced', source: 'true' },
        referWhen: { mode: 'advanced', source: 'true' },
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'referWhen',
  },
  {
    label: 'a record-scoped visible rule that names several fields outside record scope',
    command: untyped({
      kind: 'addRule',
      rule: {
        ruleId: 'r_visible',
        kind: 'visible',
        scope: 'field',
        fieldIds: ['f_text', 'f_int'],
        expression: { mode: 'advanced', source: 'true' },
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'fieldIds',
  },
  {
    label: 'a rule that names its target twice',
    command: untyped({
      kind: 'addRule',
      rule: {
        ruleId: 'r_visible',
        kind: 'visible',
        scope: 'record',
        fieldId: 'f_text',
        fieldIds: ['f_text', 'f_int'],
        expression: { mode: 'advanced', source: 'true' },
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'fieldIds',
  },
  {
    label: 'a visible rule that names no target',
    command: untyped({
      kind: 'addRule',
      rule: {
        ruleId: 'r_visible',
        kind: 'visible',
        scope: 'record',
        expression: { mode: 'advanced', source: 'true' },
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'fieldIds',
  },
  {
    label: 'a field-scoped rule with no field',
    command: untyped({
      kind: 'addRule',
      rule: {
        ruleId: 'r_compute',
        kind: 'compute',
        scope: 'field',
        expression: { mode: 'advanced', source: '1' },
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'fieldId',
  },
  {
    label: 'an embedded case list with no case',
    command: untyped({
      kind: 'addRule',
      rule: {
        ruleId: 'r_validate',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_text',
        message: 'No',
        expression: { mode: 'advanced', source: 'true' },
        testCases: [],
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'testCases',
  },
  {
    label: 'a screen with no declared reason',
    command: untyped({
      kind: 'addRule',
      rule: {
        ruleId: 'r_screen',
        kind: 'screen',
        scope: 'record',
        message: 'Review',
        expression: { mode: 'advanced', source: 'true' },
        reasons: [],
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'reasons',
  },
  {
    label: 'a screen reason code that is not diagnostic-shaped',
    command: untyped({
      kind: 'addRule',
      rule: {
        ruleId: 'r_screen',
        kind: 'screen',
        scope: 'record',
        message: 'Review',
        expression: { mode: 'advanced', source: 'true' },
        reasons: [
          {
            code: 'lower',
            message: 'Because',
            when: { mode: 'advanced', source: 'true' },
          },
        ],
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'code',
  },
  {
    label: 'a rule whose message key is not a key',
    command: untyped({
      kind: 'addRule',
      rule: {
        ruleId: 'r_validate',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_text',
        messageKey: 'Check Amount',
        expression: { mode: 'advanced', source: 'true' },
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'messageKey',
  },
  {
    label: 'a rule alternate with no arguments to replace',
    command: untyped({
      kind: 'addRule',
      rule: {
        ruleId: 'r_validate',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_text',
        message: 'No',
        expression: { mode: 'advanced', source: 'true' },
        withheldMessageKey: 'validate.withheld',
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'params',
  },
  {
    label: 'a gate item alternate beside an empty argument block',
    command: untyped({
      kind: 'addRule',
      rule: {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        message: 'The gate did not pass',
        expression: { mode: 'advanced', source: 'true' },
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_one',
              message: 'First',
              expression: { mode: 'advanced', source: 'true' },
              params: {},
              withheldMessageKey: 'gate.withheld',
            },
          ],
        },
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'params',
  },
  {
    label: 'a screen reason alternate with no arguments to replace',
    command: untyped({
      kind: 'addRule',
      rule: {
        ruleId: 'r_screen',
        kind: 'screen',
        scope: 'record',
        message: 'Review',
        expression: { mode: 'advanced', source: 'true' },
        reasons: [
          {
            code: 'REVIEW',
            message: 'Because',
            when: { mode: 'advanced', source: 'true' },
            withheldMessageKey: 'screen.withheld',
          },
        ],
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'params',
  },
  {
    label: 'a gate item that states neither text nor a key',
    command: untyped({
      kind: 'addRule',
      rule: {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        message: 'The gate did not pass',
        expression: { mode: 'advanced', source: 'true' },
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_one',
              expression: { mode: 'advanced', source: 'true' },
            },
          ],
        },
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'gate.items[0].message',
  },
  {
    label: 'a test case that is not an object',
    command: untyped({ kind: 'addRuleTestCase', ruleId: 'r_note', testCase: [] }),
    code: 'MALFORMED_COMMAND',
    member: 'test case',
  },
  {
    label: 'a test case with no values',
    command: untyped({
      kind: 'addRuleTestCase',
      ruleId: 'r_note',
      testCase: { caseId: 'c', expected: 'PASS' },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'values',
  },
  {
    label: 'a test case whose record date is not a civil date',
    command: untyped({
      kind: 'addRuleTestCase',
      ruleId: 'r_note',
      testCase: { caseId: 'c', values: {}, expected: 'PASS', recordDate: '31-01-2026' },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'recordDate',
  },
  {
    label: 'a test case with an empty capability name',
    command: untyped({
      kind: 'addRuleTestCase',
      ruleId: 'r_note',
      testCase: { caseId: 'c', values: {}, expected: 'PASS', capabilities: [''] },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'capabilities',
  },
  {
    label: 'a test case whose redacted list is not a list',
    command: untyped({
      kind: 'addRuleTestCase',
      ruleId: 'r_note',
      testCase: { caseId: 'c', values: {}, expected: 'PASS', redacted: 'f_text' },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'redacted',
  },
  {
    label: 'a test case whose redacted row key is not a key',
    command: untyped({
      kind: 'addRuleTestCase',
      ruleId: 'r_note',
      testCase: {
        caseId: 'c',
        values: {},
        expected: 'PASS',
        redacted: [{ fieldId: 'f_text', rowKey: {} }],
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'rowKey',
  },
  {
    label: 'a test case whose access overlay is not an overlay',
    command: untyped({
      kind: 'addRuleTestCase',
      ruleId: 'r_note',
      testCase: {
        caseId: 'c',
        values: {},
        expected: 'PASS',
        accessOverlay: { accessVersion: 1, rules: [{ kind: 'nope' }] },
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'accessOverlay',
  },
  {
    label: 'an embedded case on a rule the document does not declare',
    command: {
      kind: 'addRuleTestCase',
      ruleId: 'r_absent',
      testCase: { caseId: 'c', values: {}, expected: 'PASS' },
    },
    code: 'UNKNOWN_RULE',
    member: 'r_absent',
  },

  // The field family.
  {
    label: 'a field declared without a placement that states a parent',
    command: untyped({
      kind: 'addField',
      field: {
        fieldId: 'f_new',
        label: 'New',
        primitive: 'string',
        control: 'text',
        placement: 'none',
        parent: [0],
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'placement',
  },
  {
    label: 'a record with no members',
    command: untyped({
      kind: 'addField',
      field: { fieldId: 'f_record', label: 'Record', primitive: 'record' },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'members',
  },
  {
    label: 'a scalar that states record members',
    command: untyped({
      kind: 'addField',
      field: {
        fieldId: 'f_scalar',
        label: 'Scalar',
        primitive: 'string',
        control: 'text',
        members: [
          {
            kind: 'field',
            field: { fieldId: 'f_member', label: 'Member', primitive: 'string', control: 'text' },
          },
        ],
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'members',
  },
  {
    label: 'a field with two option authorities',
    command: untyped({
      kind: 'addField',
      field: {
        fieldId: 'f_choice',
        label: 'Choice',
        primitive: 'string',
        control: 'select',
        options: [{ code: 'a', label: 'A' }],
        optionSource: { kind: 'host', sourceId: 'sites' },
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'optionSource',
  },
  {
    label: 'an option domain on a decimal field',
    command: untyped({
      kind: 'addField',
      field: {
        fieldId: 'f_decimal',
        label: 'Decimal',
        primitive: 'decimal',
        control: 'decimal',
        options: [{ code: 'a', label: 'A' }],
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'options',
  },
  {
    label: 'a money field with no currency',
    command: untyped({
      kind: 'addField',
      field: { fieldId: 'f_money', label: 'Money', primitive: 'money', control: 'money', scale: 2 },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'currency',
  },
  {
    label: 'a money field whose currency is not ISO 4217',
    command: untyped({
      kind: 'addField',
      field: {
        fieldId: 'f_money',
        label: 'Money',
        primitive: 'money',
        control: 'money',
        currency: 'usd',
        scale: 2,
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'currency',
  },
  {
    label: 'a money field with no scale',
    command: untyped({
      kind: 'addField',
      field: {
        fieldId: 'f_money',
        label: 'Money',
        primitive: 'money',
        control: 'money',
        currency: 'USD',
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'scale',
  },
  {
    label: 'an option source outside host and field',
    command: untyped({
      kind: 'addField',
      field: {
        fieldId: 'f_choice',
        label: 'Choice',
        primitive: 'string',
        control: 'combobox',
        optionSource: { kind: 'cache', sourceId: 'sites' },
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'optionSource.kind',
  },
  {
    label: 'a host option source with no source id',
    command: untyped({
      kind: 'addField',
      field: {
        fieldId: 'f_choice',
        label: 'Choice',
        primitive: 'string',
        control: 'combobox',
        optionSource: { kind: 'host' },
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'optionSource',
  },
  {
    label: 'an array with no element declaration',
    command: untyped({
      kind: 'addField',
      field: { fieldId: 'f_array', label: 'Array', primitive: 'array', control: 'tags' },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'items',
  },
  {
    label: 'a scalar that states array items',
    command: untyped({
      kind: 'addField',
      field: {
        fieldId: 'f_scalar',
        label: 'Scalar',
        primitive: 'string',
        control: 'text',
        items: 'string',
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'items',
  },
  {
    label: 'an array identified by a row key and an option domain',
    command: untyped({
      kind: 'addField',
      field: {
        fieldId: 'f_array',
        label: 'Array',
        primitive: 'array',
        control: 'multiselect',
        items: 'string',
        rowKey: { mode: 'assigned' },
        options: [{ code: 'a', label: 'A' }],
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'rowKey',
  },
  {
    label: 'a natural row key with no field',
    command: untyped({
      kind: 'setRowKey',
      fieldId: 'f_rows',
      rowKey: { mode: 'natural' },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'fieldId',
  },
  {
    label: 'an assigned row key that names a field',
    command: untyped({
      kind: 'setRowKey',
      fieldId: 'f_rows',
      rowKey: { mode: 'assigned', fieldId: 'f_int' },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'fieldId',
  },
  {
    label: 'a container member that states its own placement',
    command: untyped({
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_rows_new',
        rowKey: { mode: 'assigned' },
        members: [
          {
            kind: 'field',
            field: {
              fieldId: 'f_child',
              label: 'Child',
              primitive: 'string',
              control: 'text',
              parent: [0],
            },
          },
        ],
      },
    }),
    code: 'MALFORMED_COMMAND',
    member: 'placement',
  },
];

describe('every command family refuses an out-of-contract shape with the repair stated', () => {
  it.each(CASES)('$label', ({ command, code, member }) => {
    const store = baseStore();
    const before = store.getState();

    const outcome = store.dispatch(command);

    expect(outcome).toMatchObject({
      ok: false,
      refusal: { code, repair: expect.any(String) },
    });
    if (outcome.ok) return;
    expect(`${outcome.refusal.path} ${outcome.refusal.detail}`).toContain(member);
    expect(store.getState()).toBe(before);
    expect(store.canUndo()).toBe(true); // only the setup's commits remain
    expect(store.canRedo()).toBe(false);
  });
});

describe('a rich embedded vector is authored and read back whole', () => {
  function ruleOf(document: AuthoringDocument): AuthoringRule | undefined {
    return document.rules?.find((rule) => rule.ruleId === 'r_note');
  }

  it('writes field references, an access overlay, a record date and capabilities', () => {
    const store = baseStore();
    const testCase: NonNullable<AuthoringRule['testCases']>[number] = {
      caseId: 'c_rich',
      values: { f_text: 'x' },
      context: { site: 'north' },
      redacted: [{ fieldId: 'f_text' }, { fieldId: 'f_int', rowKey: 2 }],
      sessionWrites: [{ fieldId: 'f_rows', rowKey: 'row_1' }],
      accessOverlay: {
        accessVersion: 4,
        allowMaskedRead: ['f_text'],
        rules: [{ kind: 'exact', match: 'f_text', access: 'masked' }],
      },
      recordDate: '2026-01-31',
      capabilities: ['review'],
      tier: 'server',
      expected: 'PASS',
    };

    expect(store.dispatch({ kind: 'addRuleTestCase', ruleId: 'r_note', testCase })).toMatchObject({
      ok: true,
    });

    expect(ruleOf(store.getState().document)?.testCases).toEqual([testCase]);

    const read = readDocument(JSON.parse(serializeDocument(store.getState().document)) as unknown);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(ruleOf(read.document)?.testCases).toEqual([testCase]);
    expect(ruleOf(read.document)?.testCases?.[0]?.accessOverlay).not.toHaveProperty(
      'defaultAccess',
    );
  });

  it('keeps an explicitly stated default access rather than inventing one', () => {
    const store = baseStore();
    const testCase: NonNullable<AuthoringRule['testCases']>[number] = {
      caseId: 'c_default',
      values: { f_text: 'x' },
      expected: 'PASS',
      accessOverlay: {
        accessVersion: 1,
        defaultAccess: 'masked',
        rules: [{ kind: 'exact', match: 'f_text', access: 'masked' }],
      },
    };

    expect(store.dispatch({ kind: 'addRuleTestCase', ruleId: 'r_note', testCase })).toMatchObject({
      ok: true,
    });
    expect(ruleOf(store.getState().document)?.testCases?.[0]?.accessOverlay).toMatchObject({
      defaultAccess: 'masked',
    });
  });
});
