import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  createAuthoringStore,
  createEmptySchema,
  readDocument,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type { AuthoringCommand, AuthoringStore } from '@azx-pbc/axiom-builder';

/**
 * The document the compiler admits, authored by commands.
 *
 * Every test here starts from `createEmptySchema` and reaches a whole form through `dispatch`
 * alone: no fixture splices members into the document, because a member the command set cannot
 * write is the defect this suite exists to catch. The commands carry the metaschema's own
 * members — a gate's `items`/`hard`/`activeWhen`, a screen's `reasons`, a rule's `testCases`,
 * a `covers` list — rather than a parallel shape the store would have to translate.
 */

function emptyStore(): AuthoringStore {
  return createAuthoringStore(
    createEmptySchema({ schemaId: 'admitted_form', defaultLocale: 'en', locales: ['en'] }),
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

/** A command as an untrusted form state hands it over: the parse is the door under test. */
function untyped(value: Readonly<Record<string, unknown>>): AuthoringCommand {
  return value as unknown as AuthoringCommand;
}

/** One text field declared without a placement, so a later `placeField` places it. */
const UNPLACED_NOTE: AuthoringCommand = {
  kind: 'addField',
  field: {
    fieldId: 'f_note',
    label: 'Note',
    primitive: 'string',
    control: 'text',
    placement: 'none',
  },
};

/** The five-step wizard the acceptance authors, one step per module. */
function authorFiveSteps(store: AuthoringStore): void {
  dispatchOk(store, {
    kind: 'addLayoutNode',
    node: {
      kind: 'wizard',
      children: [1, 2, 3, 4, 5].map((index) => ({
        kind: 'step',
        stepId: `s_step_${String(index)}`,
        titleKey: `step.title_${String(index)}`,
        children: [],
      })),
    },
  });
  dispatchOk(store, {
    kind: 'importTranslations',
    translations: [1, 2, 3, 4, 5].map((index) => ({
      messageKey: `step.title_${String(index)}`,
      locale: 'en',
      text: `Step ${String(index)}`,
    })),
  });
}

describe('a form authored entirely by commands', () => {
  it('authors a five-step form with a hard gate, a dataset pin, context roots and a signature', () => {
    const store = emptyStore();

    // A first declaration commits the draft; the wizard below is presentation over it.
    dispatchOk(store, UNPLACED_NOTE);
    dispatchOk(store, {
      kind: 'addField',
      field: {
        fieldId: 'f_amount',
        label: 'Amount',
        primitive: 'decimal',
        control: 'decimal',
        placement: 'none',
      },
    });

    // The wizard and its five steps, each title named before its text is written.
    authorFiveSteps(store);

    // Two read-only context roots, one scalar and one money element.
    dispatchOk(store, {
      kind: 'setContextRoot',
      root: { path: 'tenant.region', primitive: 'string', nullability: 'required' },
    });
    dispatchOk(store, {
      kind: 'setContextRoot',
      root: {
        path: 'tenant.cap',
        primitive: 'array',
        items: { primitive: 'money', currency: 'USD', scale: 2 },
      },
    });

    // A hard gate with two items; the store designates the first gate it meets as primary.
    dispatchOk(store, {
      kind: 'addRule',
      rule: {
        ruleId: 'r_gate_intake',
        kind: 'gate',
        scope: 'record',
        message: 'The intake requirements are not met',
        expression: { mode: 'advanced', source: 'true' },
        gate: {
          hard: true,
          activeWhen: { mode: 'advanced', source: 'f_note != "skip"' },
          items: [
            {
              itemId: 'i_reason',
              message: 'A reason is required',
              expression: { mode: 'advanced', source: 'f_note != "none"' },
            },
            {
              itemId: 'i_amount',
              message: 'The amount {amount} must be positive',
              params: { amount: 'f_amount' },
              expression: {
                mode: 'visual',
                visual: {
                  kind: 'comparison',
                  op: '>',
                  left: { kind: 'path', path: 'f_amount' },
                  right: { kind: 'literal', domain: 'decimal', value: '0' },
                },
              },
            },
          ],
        },
      },
    });

    // A screen with a referral condition and one declared reason.
    dispatchOk(store, {
      kind: 'addRule',
      rule: {
        ruleId: 'r_screen_review',
        kind: 'screen',
        scope: 'record',
        message: 'This record needs review',
        expression: { mode: 'advanced', source: 'true' },
        referWhen: { mode: 'advanced', source: 'f_amount > decimal "1000"' },
        reasons: [
          {
            code: 'AMOUNT_REVIEW',
            message: 'The amount {amount} needs a second look',
            params: { amount: 'f_amount' },
            when: { mode: 'advanced', source: 'f_amount > decimal "1000"' },
          },
        ],
      },
    });

    // A default writer with its companion override field.
    dispatchOk(store, {
      kind: 'addField',
      field: {
        fieldId: 'f_label',
        label: 'Label',
        primitive: 'string',
        control: 'text',
      },
    });
    dispatchOk(store, {
      kind: 'addField',
      field: {
        fieldId: 'f_label_override',
        label: 'Label override',
        primitive: 'string',
        control: 'text',
      },
    });
    dispatchOk(store, {
      kind: 'addRule',
      rule: {
        ruleId: 'd_label',
        kind: 'defaultCompute',
        scope: 'field',
        fieldId: 'f_label',
        overrideFieldId: 'f_label_override',
        expression: { mode: 'advanced', source: '"generated"' },
      },
    });

    // A dataset pin the document names.
    dispatchOk(store, { kind: 'pinDataset', tableId: 'risk_band', tableVersion: 3 });

    // The declarations the gate and signature read. A signature capture states its coverage
    // when it is added; `setSignatureCovers` changes that list until the field is published.
    dispatchOk(store, {
      kind: 'addField',
      field: {
        fieldId: 'f_signature',
        label: 'Signature',
        primitive: 'signature_ref',
        control: 'signature_capture',
        covers: ['f_note'],
      },
    });
    dispatchOk(store, {
      kind: 'setSignatureCovers',
      fieldId: 'f_signature',
      covers: ['f_note', 'f_amount'],
    });
    dispatchOk(store, { kind: 'placeField', fieldId: 'f_note', parent: [0, 0] });
    dispatchOk(store, { kind: 'placeField', fieldId: 'f_amount', parent: [0, 1] });

    // The document the compiler reads is the document the commands built.
    const document = store.getState().document;
    expect(document.context?.roots.map((root) => root.path)).toEqual([
      'tenant.region',
      'tenant.cap',
    ]);
    expect(document.datasets).toEqual([{ tableId: 'risk_band', tableVersion: 3 }]);
    expect(document.primaryGateId).toBe('r_gate_intake');
    expect(document.primaryScreenId).toBe('r_screen_review');
    expect(document.rules?.find((rule) => rule.ruleId === 'r_gate_intake')?.gate).toMatchObject({
      hard: true,
      items: [{ itemId: 'i_reason' }, { itemId: 'i_amount' }],
    });
    expect(
      document.rules?.find((rule) => rule.ruleId === 'r_screen_review')?.reasons,
    ).toMatchObject([{ code: 'AMOUNT_REVIEW' }]);
    expect(document.fields.find((field) => field.fieldId === 'f_signature')?.covers).toEqual([
      'f_note',
      'f_amount',
    ]);
    // The pin is the only reason the strict build may have no artifact: a table's bytes are
    // supplied to `compile`, not inferred from the document. Nothing else in the draft is a
    // defect, whether or not the compiler demands the bytes at this stage.
    const built = compile(serializeDocument(document));
    const codes = built.ok ? [] : built.diagnostics.map((diagnostic) => diagnostic.code);
    expect(codes.filter((code) => code !== 'DATASET_DECLARATION_MISSING')).toEqual([]);
    expect(
      store
        .getState()
        .diagnostics.map((diagnostic) => diagnostic.code)
        .filter((code) => code !== 'DATASET_DECLARATION_MISSING'),
    ).toEqual([]);

    // The document the commands built is one the store's own reader admits, member for member,
    // and the bytes the reader writes are the bytes the store wrote: a stored draft that changes
    // on a load-and-save changed without its author editing it.
    const source = serializeDocument(document);
    const reread = readDocument(JSON.parse(source) as unknown);
    if (!reread.ok) throw new Error(`${reread.refusal.path} ${reread.refusal.detail}`);
    expect(reread.document).toEqual(document);
    expect(serializeDocument(reread.document)).toBe(source);

    // The whole five-step form is one undo chain: every member above returns byte for byte and
    // comes back exactly as it was.
    const authoredBytes = serializeDocument(store.getState().document);
    while (store.canUndo()) expect(store.undo()).toMatchObject({ ok: true });
    while (store.canRedo()) expect(store.redo()).toMatchObject({ ok: true });
    expect(serializeDocument(store.getState().document)).toBe(authoredBytes);
  });

  it('authors the document title and hiding policy, and clears the policy with null', () => {
    const store = emptyStore();
    dispatchOk(store, UNPLACED_NOTE);

    dispatchOk(store, { kind: 'setDocumentTitle', text: 'Admitted form' });
    dispatchOk(store, { kind: 'setOnHide', onHide: 'exclude' });

    const document = store.getState().document;
    expect(document.titleKey).toBe('title');
    expect(document.messages['title']).toEqual({ en: 'Admitted form' });
    expect(document.onHide).toBe('exclude');

    dispatchOk(store, { kind: 'setOnHide', onHide: null });
    expect(store.getState().document.onHide).toBeUndefined();
  });

  it('authors an empty container as a draft and places a field into it afterwards', () => {
    const store = emptyStore();
    dispatchOk(store, UNPLACED_NOTE);
    dispatchOk(store, { kind: 'addLayoutNode', node: { kind: 'group', columns: 2, children: [] } });

    expect(store.getState().document.layout).toEqual([{ kind: 'group', columns: 2, children: [] }]);

    dispatchOk(store, { kind: 'placeField', fieldId: 'f_note', parent: [0], colSpan: 2 });

    expect(store.getState().document.layout).toEqual([
      {
        kind: 'group',
        columns: 2,
        children: [{ kind: 'field', fieldId: 'f_note', colSpan: 2 }],
      },
    ]);
  });

  it('moves a layout node and restores it byte for byte through undo and redo', () => {
    const store = emptyStore();
    dispatchOk(store, UNPLACED_NOTE);
    dispatchOk(store, {
      kind: 'addLayoutNode',
      node: { kind: 'section', titleKey: 'section.a', children: [] },
    });
    dispatchOk(store, {
      kind: 'addLayoutNode',
      node: { kind: 'section', titleKey: 'section.b', children: [] },
    });
    dispatchOk(store, { kind: 'placeField', fieldId: 'f_note', parent: [0] });
    const before = serializeDocument(store.getState().document);
    const beforeState = store.getState();

    dispatchOk(store, { kind: 'moveLayoutNode', target: [0, 0], parent: [1], index: 0 });

    expect(store.getState().document.layout).toEqual([
      { kind: 'section', titleKey: 'section.a', children: [] },
      {
        kind: 'section',
        titleKey: 'section.b',
        children: [{ kind: 'field', fieldId: 'f_note' }],
      },
    ]);

    expect(store.undo()).toMatchObject({ ok: true });
    expect(serializeDocument(store.getState().document)).toBe(before);
    expect(store.getState().document).toBe(beforeState.document);
  });

  it('reorders siblings with an index measured after the node leaves its place', () => {
    const store = emptyStore();
    dispatchOk(store, UNPLACED_NOTE);
    for (const suffix of ['a', 'b', 'c']) {
      dispatchOk(store, {
        kind: 'addLayoutNode',
        node: { kind: 'section', titleKey: `section.${suffix}`, children: [] },
      });
    }

    dispatchOk(store, { kind: 'moveLayoutNode', target: [0], index: 2 });

    expect(store.getState().document.layout.map((node) => node['titleKey'])).toEqual([
      'section.b',
      'section.c',
      'section.a',
    ]);
  });

  it('refuses a gate with no items, naming the member and the repair', () => {
    const store = emptyStore();
    const before = store.getState();

    const outcome = store.dispatch(
      untyped({
        kind: 'addRule',
        rule: {
          ruleId: 'r_gate_empty',
          kind: 'gate',
          scope: 'record',
          message: 'Nothing to check',
          expression: { mode: 'advanced', source: 'true' },
          gate: { hard: true, items: [] },
        },
      }),
    );

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('MALFORMED_COMMAND');
    expect(outcome.ok ? undefined : outcome.refusal.path).toContain('gate.items');
    expect(outcome.ok ? undefined : outcome.refusal.repair).not.toBe('');
    expect(store.getState()).toBe(before);
  });

  it('refuses a screen reason on a validate rule, naming the member', () => {
    const store = emptyStore();
    dispatchOk(store, {
      kind: 'addField',
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
    });

    const outcome = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_note',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_note',
        message: 'Note is required',
        expression: { mode: 'advanced', source: 'true' },
        reasons: [
          {
            code: 'WHY',
            message: 'because',
            when: { mode: 'advanced', source: 'true' },
          },
        ],
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('MALFORMED_COMMAND');
    expect(outcome.ok ? undefined : outcome.refusal.path).toContain('reasons');
  });

  it('undoes every authored member and redoes it byte-identically', () => {
    const store = emptyStore();
    const opening = serializeDocument(store.getState().document);

    dispatchOk(store, UNPLACED_NOTE);
    authorFiveSteps(store);
    dispatchOk(store, {
      kind: 'setContextRoot',
      root: { path: 'tenant.region', primitive: 'string' },
    });
    dispatchOk(store, { kind: 'pinDataset', tableId: 'risk_band', tableVersion: 1 });
    dispatchOk(store, { kind: 'setDocumentTitle', text: 'Admitted form' });
    dispatchOk(store, { kind: 'setOnHide', onHide: 'exclude' });
    const authored = serializeDocument(store.getState().document);
    expect(authored).not.toBe(opening);

    let undone = 0;
    while (store.canUndo()) {
      expect(store.undo()).toMatchObject({ ok: true });
      undone += 1;
    }
    expect(undone).toBeGreaterThan(0);
    expect(serializeDocument(store.getState().document)).toBe(opening);

    while (store.canRedo()) expect(store.redo()).toMatchObject({ ok: true });
    expect(serializeDocument(store.getState().document)).toBe(authored);
  });

  it('matches setContextRoot and removeContextRoot across bare and context.-prefixed paths while preserving authored path verbatim', () => {
    const store = emptyStore();
    dispatchOk(store, UNPLACED_NOTE);

    // Add bare `tenant` -> preserved verbatim.
    dispatchOk(store, {
      kind: 'setContextRoot',
      root: { path: 'tenant', primitive: 'string' },
    });
    expect(store.getState().document.context?.roots).toEqual([
      { path: 'tenant', primitive: 'string' },
    ]);

    // Update via `context.tenant` -> replaces in place (no duplicate) and preserves new authored path.
    dispatchOk(store, {
      kind: 'setContextRoot',
      root: { path: 'context.tenant', primitive: 'integer' },
    });
    expect(store.getState().document.context?.roots).toEqual([
      { path: 'context.tenant', primitive: 'integer' },
    ]);

    // Remove via bare `tenant` -> removes the `context.tenant` entry.
    dispatchOk(store, { kind: 'removeContextRoot', path: 'tenant' });
    expect(store.getState().document.context).toBeUndefined();

    // Reverse direction: add `context.tenant`, replace via `tenant`, remove via `context.tenant`.
    dispatchOk(store, {
      kind: 'setContextRoot',
      root: { path: 'context.tenant', primitive: 'string' },
    });
    expect(store.getState().document.context?.roots).toEqual([
      { path: 'context.tenant', primitive: 'string' },
    ]);
    dispatchOk(store, {
      kind: 'setContextRoot',
      root: { path: 'tenant', primitive: 'boolean' },
    });
    expect(store.getState().document.context?.roots).toEqual([
      { path: 'tenant', primitive: 'boolean' },
    ]);
    dispatchOk(store, { kind: 'removeContextRoot', path: 'context.tenant' });
    expect(store.getState().document.context).toBeUndefined();
  });
});
