import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
// The root workspace declares the builder as a dev dependency, so this suite imports the package
// door: the built entry a host resolves, which `pretest` rebuilds before the suite runs.
import {
  createAuthoringStore,
  createEmptySchema,
  exportMissingTranslations,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type {
  AuthoringCommand,
  AuthoringDocument,
  AuthoringField,
  AuthoringLayoutNode,
  AuthoringRule,
  AuthoringStore,
} from '@azx-pbc/axiom-builder';
import { artifactBehaviour } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * Does an authoring edit move `behaviorHash` only when behaviour moves?
 *
 * The authoring store is a fourth door onto the same closed document: a copy edit, a translation,
 * a layout node or a reordered declaration list are edits an author makes without changing what
 * the form decides. `behaviorHash` is the pin an approval and a publish report are bound to, so an
 * edit that moves it without moving a decision invalidates evidence for nothing, while an edit
 * that changes a decision without moving it lets stale evidence pass.
 *
 * Every case compiles through the same path a build uses: `serializeDocument` (plain JSON), the
 * compiler's restricted-JSON ingestion, and `compile()`. The comparison is the runtime's own
 * `artifactBehaviour`, never a digest derived in this file.
 */

function compiledOf(document: AuthoringDocument): CompiledSchema {
  const result = compile(serializeDocument(document));
  if (!result.ok) {
    throw new Error(
      `the document does not compile: ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
        .join('; ')}`,
    );
  }
  return result.schema;
}

function behaviourOf(document: AuthoringDocument): ReturnType<typeof artifactBehaviour> {
  return artifactBehaviour(compiledOf(document));
}

function hashOf(document: AuthoringDocument): string {
  return behaviourOf(document).behaviorHash;
}

function ruleHashesOf(document: AuthoringDocument): ReadonlyMap<string, string> {
  return new Map(behaviourOf(document).rules.map((rule) => [rule.ruleId, rule.ruleHash]));
}

/** Every message-key member the document names, so the catalogue can be made complete. */
const MESSAGE_KEY_MEMBERS: ReadonlySet<string> = new Set([
  'labelKey',
  'descriptionKey',
  'placeholderKey',
  'titleKey',
  'textKey',
  'messageKey',
]);

function messageKeysOf(value: unknown, keys: Set<string>): void {
  if (Array.isArray(value)) {
    for (const entry of value) messageKeysOf(entry, keys);
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  for (const [name, member] of Object.entries(value)) {
    if (MESSAGE_KEY_MEMBERS.has(name) && typeof member === 'string') keys.add(member);
    else messageKeysOf(member, keys);
  }
}

function catalogueFor(document: AuthoringDocument): AuthoringDocument['messages'] {
  const keys = new Set<string>();
  messageKeysOf(document, keys);
  return Object.fromEntries(
    [...keys].sort().map((key) => [key, { en: `Text for ${key}.`, fr: `Texte pour ${key}.` }]),
  );
}

function withCatalogue(document: AuthoringDocument): AuthoringDocument {
  return { ...document, messages: catalogueFor(document) };
}

/** Every field message key, translated, so the store-authored document compiles. */
function commitTranslations(store: AuthoringStore): void {
  const gaps = exportMissingTranslations(store.getState().document);
  if (gaps.length === 0) return;
  const outcome = store.dispatch({
    kind: 'importTranslations',
    translations: gaps.map((gap) => ({
      messageKey: gap.messageKey,
      locale: gap.locale,
      text: `${gap.locale}:${gap.sourceText}`,
    })),
  });
  if (!outcome.ok) throw new Error(outcome.refusal.detail);
}

// ---------------------------------------------------------------------------------------------
// The widened document
// ---------------------------------------------------------------------------------------------

const WIDE_FIELDS: readonly AuthoringField[] = [
  {
    fieldId: 'f_amount',
    primitive: 'decimal',
    control: 'decimal',
    labelKey: 'field.f_amount',
    descriptionKey: 'field.f_amount.help',
    placeholderKey: 'field.f_amount.placeholder',
    annotations: {
      pii: true,
      sectionId: 'sec_money',
      mergeClass: 'MONEY',
      retentionClass: 'R7',
      searchable: true,
      promote: false,
    },
    onHide: 'exclude',
  },
  {
    fieldId: 'f_note',
    primitive: 'string',
    control: 'textarea',
    labelKey: 'field.f_note',
    annotations: { deprecated: false },
  },
  { fieldId: 'f_flag', primitive: 'boolean', control: 'switch', labelKey: 'field.f_flag' },
  {
    fieldId: 'f_choice',
    primitive: 'string',
    control: 'combobox',
    labelKey: 'field.f_choice',
    optionSource: { kind: 'host', sourceId: 'choices', dependsOn: ['f_amount'] },
  },
  {
    fieldId: 'f_tags',
    primitive: 'array',
    control: 'tags',
    items: { primitive: 'string' },
    rowKey: { mode: 'assigned' },
    labelKey: 'field.f_tags',
  },
  {
    fieldId: 'f_derived',
    primitive: 'string',
    control: 'combobox',
    labelKey: 'field.f_derived',
    optionSource: { kind: 'field', fieldId: 'f_tags' },
  },
  {
    fieldId: 'f_amounts',
    primitive: 'array',
    control: 'tags',
    items: { primitive: 'money', currency: 'USD', scale: 2 },
    rowKey: { mode: 'assigned' },
    labelKey: 'field.f_amounts',
  },
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row_key' },
    labelKey: 'field.f_rows',
    fields: [
      { fieldId: 'f_row_key', primitive: 'string', control: 'text', labelKey: 'field.f_row_key' },
      {
        fieldId: 'f_row_qty',
        primitive: 'integer',
        control: 'integer',
        labelKey: 'field.f_row_qty',
        annotations: { pii: false },
      },
    ],
  },
  {
    fieldId: 'f_sig',
    primitive: 'signature_ref',
    control: 'signature_capture',
    covers: ['f_amount'],
    labelKey: 'field.f_sig',
  },
  { fieldId: 'f_override', primitive: 'decimal', control: 'decimal', labelKey: 'field.f_override' },
  { fieldId: 'f_total', primitive: 'decimal', control: 'decimal', labelKey: 'field.f_total' },
  { fieldId: 'f_default', primitive: 'decimal', control: 'decimal', labelKey: 'field.f_default' },
  {
    fieldId: 'f_mode',
    primitive: 'string',
    control: 'select',
    labelKey: 'field.f_mode',
    options: [
      { code: 'a', labelKey: 'option.f_mode.a' },
      { code: 'b', labelKey: 'option.f_mode.b', deprecated: true },
    ],
  },
];

const WIDE_LAYOUT: readonly AuthoringLayoutNode[] = [
  { kind: 'heading', titleKey: 'layout.heading' },
  {
    kind: 'section',
    sectionId: 'sec_money',
    titleKey: 'layout.section',
    descriptionKey: 'layout.section.help',
    columns: 2,
    collapsible: true,
    defaultExpanded: true,
    hideWhenEmpty: false,
    children: [
      {
        kind: 'group',
        titleKey: 'layout.group',
        columns: 2,
        children: [
          { kind: 'field', fieldId: 'f_amount', colSpan: 1 },
          { kind: 'field', fieldId: 'f_override', colSpan: 1 },
        ],
      },
      {
        kind: 'callout',
        tone: 'info',
        titleKey: 'layout.callout',
        textKey: 'layout.callout.text',
        params: { amount: 'f_amount' },
        visibleWhen: 'f_amount > 0',
      },
      { kind: 'divider' },
      {
        kind: 'sop_block',
        sectionId: 'sec_money',
        titleKey: 'layout.sop',
        textKey: 'layout.sop.text',
        params: { amount: 'f_amount' },
        visibleWhen: 'f_amount >= 0',
      },
      {
        kind: 'summary_card',
        sectionId: 'sec_money',
        titleKey: 'layout.summary',
        textKey: 'layout.summary.text',
        params: { amount: 'f_amount' },
        fields: ['f_amount', 'f_override'],
        readouts: [{ labelKey: 'layout.readout', value: 'f_amount * 2' }],
        visibleWhen: 'f_amount > 0',
      },
    ],
  },
  {
    kind: 'wizard',
    children: [
      {
        kind: 'step',
        stepId: 's_one',
        titleKey: 'layout.step',
        descriptionKey: 'layout.step.help',
        sectionId: 'sec_money',
        gateId: 'r_gate',
        hideWhenEmpty: false,
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_note' }],
      },
      {
        kind: 'step',
        stepId: 's_two',
        titleKey: 'layout.step.two',
        sectionId: 'sec_money',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_flag' }],
      },
    ],
  },
];

const WIDE_RULES: readonly AuthoringRule[] = [
  {
    ruleId: 'r_visible',
    kind: 'visible',
    scope: 'record',
    evaluateOn: 'client',
    expr: 'f_flag == true',
    fieldIds: ['f_note', 'f_amount'],
  },
  {
    ruleId: 'r_amount',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_amount',
    evaluateOn: 'client',
    severity: 'block',
    messageKey: 'rule.r_amount',
    params: { bound: 'f_amount' },
    expr: 'f_amount >= decimal "0"',
    testCases: [
      {
        caseId: 'c_below',
        expected: 'FAIL',
        values: { f_amount: '-1' },
        context: { region: 'metro' },
        redacted: [{ fieldId: 'f_amount' }],
        sessionWrites: [{ fieldId: 'f_amount', rowKey: 'r1' }],
        accessOverlay: {
          accessVersion: 1,
          allowMaskedRead: ['f_amount'],
          rules: [{ kind: 'exact', match: 'f_amount', access: 'read_write' }],
        },
        recordDate: '2026-01-02',
        capabilities: ['reviewer'],
        tier: 'client',
      },
      { caseId: 'c_at', expected: 'PASS', values: { f_amount: '0' } },
    ],
  },
  {
    ruleId: 'r_note',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_note',
    evaluateOn: 'client',
    severity: 'warn',
    messageKey: 'rule.r_note',
    expr: 'present(f_note)',
  },
  {
    ruleId: 'r_total',
    kind: 'compute',
    scope: 'field',
    fieldId: 'f_total',
    evaluateOn: 'client',
    expr: 'f_amount + decimal "1"',
  },
  {
    ruleId: 'r_default',
    kind: 'defaultCompute',
    scope: 'field',
    fieldId: 'f_default',
    overrideFieldId: 'f_override',
    evaluateOn: 'client',
    expr: 'decimal "0"',
  },
  {
    ruleId: 'r_item',
    kind: 'required',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_row_qty',
    evaluateOn: 'client',
    expr: '$it.f_row_key != ""',
  },
  {
    ruleId: 'r_gate',
    kind: 'gate',
    scope: 'record',
    evaluateOn: 'client',
    messageKey: 'rule.r_gate',
    expr: 'f_flag == true',
    gate: {
      hard: false,
      activeWhen: 'f_amount > 0',
      onReadOnlyError: 'warn',
      items: [
        { itemId: 'i_amount', expr: 'f_amount > 0', messageKey: 'gate.i_amount' },
        {
          itemId: 'i_note',
          expr: 'present(f_note)',
          messageKey: 'gate.i_note',
          params: { what: 'f_note' },
        },
      ],
    },
  },
  {
    ruleId: 'r_screen',
    kind: 'screen',
    scope: 'record',
    evaluateOn: 'client',
    messageKey: 'rule.r_screen',
    expr: 'f_amount > 0',
    referWhen: 'f_amount < 10',
    reasons: [
      {
        code: 'LOW',
        messageKey: 'screen.r_screen.low',
        when: 'f_amount < 1',
        params: { limit: 'f_amount' },
      },
    ],
  },
];

function wideDocument(): AuthoringDocument {
  const document: AuthoringDocument = {
    schemaId: 'authoring_hash',
    schemaVersion: 1,
    exprVersion: 1,
    titleKey: 'schema.title',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    context: {
      roots: [
        { path: 'context.region', primitive: 'string', nullability: 'optional' },
        { path: 'context.tags', primitive: 'array', items: { primitive: 'string' } },
      ],
    },
    fields: WIDE_FIELDS,
    layout: WIDE_LAYOUT,
    rules: WIDE_RULES,
    primaryGateId: 'r_gate',
    primaryScreenId: 'r_screen',
    messages: {},
    datasets: [{ tableId: 't_rates', tableVersion: 3 }],
    onHide: 'preserve',
  };
  return withCatalogue(document);
}

describe('serialize -> parse -> compile is lossless over the widened slots', () => {
  it('carries every widened field member into the artifact unchanged', () => {
    const document = wideDocument();
    const compiled = compiledOf(document);

    // `declaredFields` narrows each declaration member by member; a member it forgot would be
    // absent here even though the author wrote it.
    expect(compiled.fields).toEqual(document.fields);
  });

  it('carries the root, context and dataset slots unchanged', () => {
    const document = wideDocument();
    const compiled = compiledOf(document);

    expect(compiled.schemaId).toBe(document.schemaId);
    expect(compiled.schemaVersion).toBe(document.schemaVersion);
    expect(compiled.exprVersion).toBe(document.exprVersion);
    expect(compiled.titleKey).toBe(document.titleKey);
    expect(compiled.locales).toEqual(document.locales);
    expect(compiled.defaultLocale).toBe(document.defaultLocale);
    expect(compiled.primaryGateId).toBe(document.primaryGateId);
    expect(compiled.primaryScreenId).toBe(document.primaryScreenId);
    // The document wrote the default `preserve`; the artifact states no member because the
    // runtime applies exactly that policy to absence (`packages/runtime/src/eval/submission.ts`).
    expect(document.onHide).toBe('preserve');
    expect(compiled.onHide).toBeUndefined();
    expect(compiled.context).toEqual(document.context);
    // The document declares `t_rates`, but no rule reads it. A pin is a promise that a host
    // carries that table, so the artifact ships only the tables a rule can reach: a pin nothing
    // can resolve cannot affect a decision, and the client arm of the same rule is what keeps a
    // device from carrying a server-only table (`DATA-4.1.6`).
    expect(compiled.datasets).toBeUndefined();
  });

  it('carries every rule member the store cannot author through the compile', () => {
    const document = wideDocument();
    const compiled = compiledOf(document);
    const byId = new Map((compiled.rules ?? []).map((rule) => [rule.ruleId, rule]));

    expect(byId.get('r_visible')?.fieldIds).toEqual(['f_amount', 'f_note']);
    expect(byId.get('r_default')?.overrideFieldId).toBe('f_override');
    expect(byId.get('r_amount')?.params?.['bound']).toEqual({ kind: 'path', path: 'f_amount' });
    const screen = byId.get('r_screen');
    if (screen?.kind !== 'screen') throw new Error('r_screen compiled as another kind');
    // The referral condition is the authored comparison, compiled to the tree it spells.
    expect(screen.referWhen).toEqual({
      kind: 'compare',
      op: '<',
      args: [
        { kind: 'path', path: 'f_amount' },
        { kind: 'literal', domain: 'integer', value: 10 },
      ],
    });
    expect(screen.reasons?.map((reason) => reason.code)).toEqual(['LOW']);
    expect(screen.reasons?.[0]?.params?.['limit']).toEqual({
      kind: 'path',
      path: 'f_amount',
    });
    expect(byId.get('r_gate')?.gate).toMatchObject({
      hard: false,
      onReadOnlyError: 'warn',
    });
    // The condition is a compiled path, not merely a member that exists: an `activeWhen` that
    // compiled to the wrong tree would still be defined.
    expect(byId.get('r_gate')?.gate?.activeWhen).toEqual({
      kind: 'compare',
      op: '>',
      args: [
        { kind: 'path', path: 'f_amount' },
        { kind: 'literal', domain: 'integer', value: 0 },
      ],
    });
    expect(byId.get('r_gate')?.gate?.items.map((item) => item.itemId)).toEqual([
      'i_amount',
      'i_note',
    ]);
    expect(byId.get('r_gate')?.gate?.items[1]?.params?.['what']).toEqual({
      kind: 'path',
      path: 'f_note',
    });
    // Embedded vectors are authoring evidence, not a compiled shape: they travel as written.
    const authored = document.rules?.find((rule) => rule.ruleId === 'r_amount')?.testCases;
    expect(byId.get('r_amount')?.testCases).toEqual(authored);
  });

  it('round-trips the document text through JSON without loss', () => {
    const document = wideDocument();
    const text = serializeDocument(document);
    expect(JSON.parse(text) as unknown).toEqual(document);
  });
});

// ---------------------------------------------------------------------------------------------
// What an authoring edit moves
// ---------------------------------------------------------------------------------------------

/** A command as a host's stored form or form state hands it over: untrusted, so the store parses it. */
function untyped(value: Readonly<Record<string, unknown>>): AuthoringCommand {
  return value as unknown as AuthoringCommand;
}

function measureStore(): AuthoringStore {
  const store = createAuthoringStore(
    createEmptySchema({ schemaId: 'authored_measure', defaultLocale: 'en', locales: ['en', 'fr'] }),
  );
  for (const field of [
    { fieldId: 'f_amount', label: 'Amount', primitive: 'decimal', control: 'decimal' } as const,
    { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' } as const,
    { fieldId: 'f_flag', label: 'Flag', primitive: 'boolean', control: 'checkbox' } as const,
  ]) {
    const outcome = store.dispatch({ kind: 'addField', field });
    if (!outcome.ok) throw new Error(outcome.refusal.detail);
  }
  store.dispatch({
    kind: 'addRule',
    rule: {
      ruleId: 'r_amount',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      message: 'Amount must be zero or more',
      expression: { mode: 'advanced', source: 'f_amount >= decimal "0"' },
    },
  });
  store.dispatch({
    kind: 'addRule',
    rule: {
      ruleId: 'r_note',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_note',
      message: 'A note is required',
      expression: { mode: 'advanced', source: 'present(f_note)' },
    },
  });
  store.dispatch({
    kind: 'addRule',
    rule: {
      ruleId: 'r_flag',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_flag',
      expression: { mode: 'advanced', source: 'f_amount > decimal "0"' },
    },
  });
  commitTranslations(store);
  return store;
}

function documentOf(store: AuthoringStore): AuthoringDocument {
  return store.getState().document;
}

function dispatchOk(
  store: AuthoringStore,
  command: Parameters<AuthoringStore['dispatch']>[0],
): void {
  const outcome = store.dispatch(command);
  if (!outcome.ok) throw new Error(outcome.refusal.detail);
}

describe('an authoring edit moves behaviorHash only when behaviour moves', () => {
  it('a copy edit keeps behaviorHash', () => {
    const store = measureStore();
    const before = hashOf(documentOf(store));

    dispatchOk(store, {
      kind: 'setMessageText',
      messageKey: 'field.f_amount',
      locale: 'en',
      text: 'The amount',
    });

    expect(documentOf(store).messages['field.f_amount']?.['en']).toBe('The amount');
    expect(hashOf(documentOf(store))).toBe(before);
  });

  it('a translation edit keeps behaviorHash', () => {
    const store = measureStore();
    const before = hashOf(documentOf(store));

    dispatchOk(store, {
      kind: 'setMessageText',
      messageKey: 'field.f_note',
      locale: 'fr',
      text: 'Votre note',
    });

    expect(documentOf(store).messages['field.f_note']?.['fr']).toBe('Votre note');
    expect(hashOf(documentOf(store))).toBe(before);
  });

  it('a layout edit keeps behaviorHash', () => {
    const store = measureStore();
    const before = hashOf(documentOf(store));

    dispatchOk(store, {
      kind: 'addLayoutNode',
      node: { kind: 'callout', tone: 'info', textKey: 'field.f_note' },
    });

    expect(documentOf(store).layout).toHaveLength(4);
    expect(hashOf(documentOf(store))).toBe(before);
  });

  it('reordering independent rules keeps behaviorHash and every ruleHash', () => {
    const document = documentOf(measureStore());
    const reordered: AuthoringDocument = {
      ...document,
      rules: [...(document.rules ?? [])].reverse(),
    };

    const before = behaviourOf(document);
    const after = behaviourOf(reordered);

    // The edit is real: the artifact lists the rules in the new declaration order.
    expect((compiledOf(reordered).rules ?? []).map((rule) => rule.ruleId)).toEqual([
      'r_flag',
      'r_note',
      'r_amount',
    ]);
    expect(after.behaviorHash).toBe(before.behaviorHash);
    // The list a caller reads back follows the document, so compare the pairs by id: every rule
    // hash is the one it was, in the new declaration order.
    expect(new Map(after.rules.map((rule) => [rule.ruleId, rule.ruleHash]))).toEqual(
      new Map(before.rules.map((rule) => [rule.ruleId, rule.ruleHash])),
    );
  });

  it('a rule expression edit moves behaviorHash and only that ruleHash', () => {
    const store = measureStore();
    const beforeHash = hashOf(documentOf(store));
    const before = ruleHashesOf(documentOf(store));

    dispatchOk(store, {
      kind: 'setRuleExpr',
      ruleId: 'r_amount',
      expression: { mode: 'advanced', source: 'f_amount > decimal "0"' },
    });

    const after = ruleHashesOf(documentOf(store));
    expect(hashOf(documentOf(store))).not.toBe(beforeHash);
    expect(after.get('r_amount')).not.toBe(before.get('r_amount'));
    expect(after.get('r_note')).toBe(before.get('r_note'));
    expect(after.get('r_flag')).toBe(before.get('r_flag'));
  });

  it('a testCases edit neither renames nor moves a rule', () => {
    const document = documentOf(measureStore());
    const withCases: AuthoringDocument = {
      ...document,
      rules: (document.rules ?? []).map((rule) =>
        rule.ruleId === 'r_amount'
          ? {
              ...rule,
              testCases: [
                { caseId: 'c_below', expected: 'FAIL', values: { f_amount: '-1' } },
                { caseId: 'c_at', expected: 'PASS', values: { f_amount: '0' } },
              ],
            }
          : rule,
      ),
    };
    const changedCases: AuthoringDocument = {
      ...document,
      rules: (document.rules ?? []).map((rule) =>
        rule.ruleId === 'r_amount'
          ? {
              ...rule,
              testCases: [
                { caseId: 'c_zero', expected: 'PASS', values: { f_amount: '0' } },
                { caseId: 'c_ten', expected: 'PASS', values: { f_amount: '10' } },
              ],
            }
          : rule,
      ),
    };

    const before = behaviourOf(document);
    const first = behaviourOf(withCases);
    const second = behaviourOf(changedCases);

    expect(first.rules.map((rule) => rule.ruleId)).toEqual(before.rules.map((rule) => rule.ruleId));
    expect(second.rules.map((rule) => rule.ruleId)).toEqual(
      before.rules.map((rule) => rule.ruleId),
    );
    expect(first.behaviorHash).toBe(before.behaviorHash);
    expect(second.behaviorHash).toBe(before.behaviorHash);
    expect(ruleHashesOf(withCases).get('r_amount')).toBe(
      before.rules.find((rule) => rule.ruleId === 'r_amount')?.ruleHash,
    );
    expect((compiledOf(withCases).rules ?? []).map((rule) => rule.ruleId)).toEqual(
      (compiledOf(document).rules ?? []).map((rule) => rule.ruleId),
    );
  });
});

// ---------------------------------------------------------------------------------------------
// What the command set can carry, and what it refuses
// ---------------------------------------------------------------------------------------------

describe('a rule authors its embedded vectors through the command', () => {
  it('stores a testCases member the addRule command writes', () => {
    const store = measureStore();
    const before = documentOf(store);

    const outcome = store.dispatch(
      untyped({
        kind: 'addRule',
        rule: {
          ruleId: 'r_cases',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_amount',
          message: 'Has cases',
          expression: { mode: 'advanced', source: 'true' },
          testCases: [{ caseId: 'c_one', expected: 'PASS', values: { f_amount: '0' } }],
        },
      }),
    );

    expect(outcome.ok).toBe(true);
    // `testCases` is an authored slot, not a member the command set drops: the store writes the
    // vectors the publish gate executes. The old contract refused this member because no command
    // authored it; `addRule` and `addRuleTestCase` now do.
    const added = documentOf(store).rules?.find((rule) => rule.ruleId === 'r_cases');
    expect(added?.testCases).toEqual([
      { caseId: 'c_one', expected: 'PASS', values: { f_amount: '0' } },
    ]);
    expect(documentOf(store)).not.toBe(before);

    // The vector survives the document text and the compile, so the artifact a host publishes
    // carries the evidence the command wrote rather than a gap.
    commitTranslations(store);
    const compiled = compiledOf(documentOf(store)).rules?.find((rule) => rule.ruleId === 'r_cases');
    expect(compiled?.testCases).toEqual([
      { caseId: 'c_one', expected: 'PASS', values: { f_amount: '0' } },
    ]);
  });
});

describe('a slot the command cannot carry is refused rather than dropped', () => {
  it('refuses a gate member on an authored rule', () => {
    const store = measureStore();
    const before = store.getState();

    const outcome = store.dispatch(
      untyped({
        kind: 'addRule',
        rule: {
          ruleId: 'r_gate_authored',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_amount',
          message: 'Has a gate',
          expression: { mode: 'advanced', source: 'true' },
          gate: { hard: false, items: [] },
        },
      }),
    );

    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('MALFORMED_COMMAND');
    expect(store.getState()).toBe(before);
  });

  it('refuses a presentation key the field command cannot author', () => {
    const store = measureStore();
    const before = store.getState();

    const outcome = store.dispatch(
      untyped({
        kind: 'addField',
        field: {
          fieldId: 'f_described',
          label: 'Described',
          primitive: 'string',
          control: 'text',
          descriptionKey: 'field.f_described.help',
        },
      }),
    );

    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('MALFORMED_COMMAND');
    expect(store.getState()).toBe(before);
  });
});

// ---------------------------------------------------------------------------------------------
// Hiding policy boundary
// ---------------------------------------------------------------------------------------------

describe('hiding policy impact on behaviorHash', () => {
  /** The same document with its hiding policy spelled out at the document level. */
  function withDocumentOnHide(
    document: AuthoringDocument,
    onHide: 'preserve' | 'exclude',
  ): AuthoringDocument {
    return { ...document, onHide };
  }

  /** The same document with one field's hiding policy spelled out. */
  function withFieldOnHide(
    document: AuthoringDocument,
    fieldId: string,
    onHide: 'preserve' | 'exclude',
  ): AuthoringDocument {
    return {
      ...document,
      fields: (document.fields ?? []).map((field) =>
        field.fieldId === fieldId ? { ...field, onHide } : field,
      ),
    };
  }

  /** The policy the compiled artifact states for one field, or `undefined` when it states none. */
  function compiledFieldOnHide(document: AuthoringDocument, fieldId: string): unknown {
    return compiledOf(document).fields.find((field) => field.fieldId === fieldId)?.onHide;
  }

  it('a hiding policy that changes the projection moves behaviorHash', () => {
    // Positive control: the no-op spelling cannot pass by the compiler ignoring `onHide`.
    const document = documentOf(measureStore());
    const excluded: AuthoringDocument = { ...document, onHide: 'exclude' };

    expect(compiledOf(excluded).onHide).toBe('exclude');
    expect(hashOf(excluded)).not.toBe(hashOf(document));
  });

  it('a no-op hiding policy spelling keeps behaviorHash', () => {
    // `onHide: "preserve"` is the documented default. Writing the default explicitly is a
    // cosmetic edit: the document decides exactly what it decided before.
    //
    // One policy has one spelling in the artifact: `compile.ts` canonicalises the authored
    // default to an absent member, which is what the runtime already reads it as
    // (`eval/rule/prepare.ts:97`, `eval/submission.ts:543`). The authored spelling is still
    // real in the document text, so the two documents serialize differently and pin one
    // behaviour.
    const document = documentOf(measureStore());
    const explicit: AuthoringDocument = { ...document, onHide: 'preserve' };

    expect(serializeDocument(explicit)).not.toBe(serializeDocument(document));
    expect(compiledOf(document).onHide).toBeUndefined();
    expect(compiledOf(explicit).onHide).toBeUndefined();
    expect(hashOf(explicit)).toBe(hashOf(document));
  });

  it('a policy outside the closed vocabulary is refused rather than hashed', () => {
    // `remove` is not a hiding policy this version declares. A third spelling cannot become a
    // third pin because ingestion refuses it before the artifact exists.
    const document = documentOf(measureStore());
    const refused = compile(JSON.stringify({ ...document, onHide: 'remove' }));

    expect(refused.ok).toBe(false);
    expect(refused.ok ? [] : refused.diagnostics.map((diagnostic) => diagnostic.path)).toContain(
      '$.onHide',
    );
  });

  it('a field-level no-op spelling keeps behaviorHash', () => {
    const document = documentOf(measureStore());
    const explicit = withFieldOnHide(document, 'f_flag', 'preserve');

    expect(serializeDocument(explicit)).not.toBe(serializeDocument(document));
    expect(compiledFieldOnHide(document, 'f_flag')).toBeUndefined();
    expect(compiledFieldOnHide(explicit, 'f_flag')).toBeUndefined();
    expect(hashOf(explicit)).toBe(hashOf(document));
  });

  it('a field-level exclusion that changes the projection moves behaviorHash', () => {
    const document = documentOf(measureStore());
    const excluded = withFieldOnHide(document, 'f_flag', 'exclude');

    expect(compiledFieldOnHide(excluded, 'f_flag')).toBe('exclude');
    expect(hashOf(excluded)).not.toBe(hashOf(document));
  });

  it('a field exclude that repeats a document exclude keeps behaviorHash', () => {
    // The field would follow the document's `exclude` anyway, so the member is the default
    // spelled again rather than a second decision.
    const document = withDocumentOnHide(documentOf(measureStore()), 'exclude');
    const explicit = withFieldOnHide(document, 'f_flag', 'exclude');

    expect(compiledFieldOnHide(explicit, 'f_flag')).toBeUndefined();
    expect(hashOf(explicit)).toBe(hashOf(document));
  });

  it('a field preserve that overrides a document exclude moves behaviorHash', () => {
    // Here absence is *not* `preserve`: an absent member inherits the document's `exclude`. The
    // override keeps a hidden value the inherited policy would drop, so it is different
    // behaviour and must survive canonicalisation.
    const document = withDocumentOnHide(documentOf(measureStore()), 'exclude');
    const overriding = withFieldOnHide(document, 'f_flag', 'preserve');

    expect(compiledFieldOnHide(overriding, 'f_flag')).toBe('preserve');
    expect(hashOf(overriding)).not.toBe(hashOf(document));
  });

  it('a rule edit still moves behaviorHash beside an explicit default policy', () => {
    // Canonicalising the no-op must not collapse a real decision: the same document with one
    // rule's expression changed still moves the hash, and only that rule's hash.
    const document = withDocumentOnHide(documentOf(measureStore()), 'preserve');
    const edited: AuthoringDocument = {
      ...document,
      rules: (document.rules ?? []).map((rule) =>
        rule.ruleId === 'r_amount' ? { ...rule, expr: 'f_amount > decimal "0"' } : rule,
      ),
    };
    const before = ruleHashesOf(document);
    const after = ruleHashesOf(edited);

    expect(hashOf(edited)).not.toBe(hashOf(document));
    expect(after.get('r_amount')).not.toBe(before.get('r_amount'));
    expect(after.get('r_note')).toBe(before.get('r_note'));
    expect(after.get('r_flag')).toBe(before.get('r_flag'));
  });

  it('a copy, layout or testCases edit still keeps behaviorHash', () => {
    // The presentation channels stay outside the pin under either spelling of the default.
    const document = withDocumentOnHide(documentOf(measureStore()), 'preserve');
    const amountText = document.messages['field.f_amount'] ?? {};
    const edited: AuthoringDocument = {
      ...document,
      messages: {
        ...document.messages,
        'field.f_amount': { ...amountText, en: 'The amount' },
      },
      layout: [...(document.layout ?? []), { kind: 'divider' }],
      rules: (document.rules ?? []).map((rule) =>
        rule.ruleId === 'r_amount'
          ? {
              ...rule,
              testCases: [{ caseId: 'c_one', expected: 'PASS', values: { f_amount: '0' } }],
            }
          : rule,
      ),
    };

    expect(document.messages['field.f_amount']?.['en']).not.toBe('The amount');
    expect(hashOf(edited)).toBe(hashOf(document));
  });

  it('keeps the authored spelling through serialize -> parse, and canonicalises only the artifact', () => {
    const document = withDocumentOnHide(documentOf(measureStore()), 'preserve');
    const parsed: unknown = JSON.parse(serializeDocument(document));

    // The document keeps what the author wrote; the artifact keeps one spelling for one policy.
    expect(parsed).toEqual(document);
    expect(compiledOf(document).onHide).toBeUndefined();
  });
});
