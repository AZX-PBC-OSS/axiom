import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import {
  HISTORY_LIMIT,
  compilePreview,
  createAuthoringStore,
  createEmptySchema,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type {
  AuthoringDocument,
  AuthoringField,
  AuthoringLayoutNode,
} from '@azx-pbc/axiom-builder';
import { shareDiagnostics } from '../store/history.js';
import { previewCompiles } from '../../dist/preview/measurement.js';
import { heldPreviewArtifact, heldPreviewSlots } from '../../dist/preview/held.js';
import type { HeldPreviewArtifact, HeldPreviewSlot } from '../../dist/preview/held.js';

/**
 * What the history's diagnostic sharing retains, and what it costs.
 *
 * A step holds a document and the diagnostics a compile of it reports. The values are immutable,
 * so an equal diagnostic is the same reason and the previous step's object states it: the chain
 * retains one object per reason over any number of steps, and the list itself when nothing moved.
 * Sharing needs a value identity for each diagnostic, and that identity is computed once per
 * object rather than once per dispatch: a reason read for the two-hundredth time must not be
 * serialised for the two-hundredth time. Two different reasons never become one object.
 *
 * The other retention surface here is the preview's artifact hold. A dispatch compiles its
 * candidate and files that artifact, with the whole verdict that produced it, for the preview,
 * the store's opening diagnostics and a default build of the state it committed; the hold keeps
 * one slot rather than one entry per document. The chain retains every document, so a per-document
 * hold costs one compiled artifact per step — the leak the last cases state as an artifact count
 * and a byte budget rather than a description, over every member the slot actually retains.
 */

/** A diagnostic whose `detail` read is counted, to measure how often its key is computed. */
function countedDiagnostic(onRead: () => void): SchemaDiagnostic {
  const diagnostic: SchemaDiagnostic = {
    code: 'MESSAGE_LOCALE',
    path: '$.messages["field.f_measure"]',
    detail: 'the entry has no `pt` text',
  };
  Object.defineProperty(diagnostic, 'detail', {
    enumerable: true,
    get() {
      onRead();
      return 'the entry has no `pt` text';
    },
  });
  return diagnostic;
}

/** The same reason as a fresh object, as one compile of the unchanged draft reports it. */
function freshDiagnostic(): SchemaDiagnostic {
  return {
    code: 'MESSAGE_LOCALE',
    path: '$.messages["field.f_measure"]',
    detail: 'the entry has no `pt` text',
  };
}

/** A distinct reason per step, so different values cannot be shared with one another. */
function diagnosticAt(step: number): SchemaDiagnostic {
  return {
    code: 'MESSAGE_LOCALE',
    path: `$.messages["field.f_${String(step)}"]`,
    detail: `the entry has no \`pt\` text at step ${String(step)}`,
  };
}

describe('a diagnostic’s value identity is computed once', () => {
  it('does not serialise a retained reason again on each of two hundred dispatches', () => {
    let reads = 0;
    const retained = countedDiagnostic(() => {
      reads += 1;
    });

    shareDiagnostics([retained], [freshDiagnostic()]);
    // The identity is computed once per object, ever: one read of the reason's members on the
    // first pass, and none on any later one.
    const firstPass = reads;
    expect(firstPass).toBe(1);

    for (let step = 1; step < 200; step += 1) shareDiagnostics([retained], [freshDiagnostic()]);

    // Every later dispatch reuses that key instead of stringifying the same immutable diagnostic.
    expect(reads).toBe(firstPass);
  });

  it('keeps a different reason a different object on each of two hundred steps', () => {
    let previous: readonly SchemaDiagnostic[] = [];
    const retained = new Set<SchemaDiagnostic>();

    for (let step = 0; step < 200; step += 1) {
      // One compile of a draft that gained a reason: every earlier reason is a fresh equal
      // object, and the new one is the only value the step's verdict did not already state.
      const next = Array.from({ length: step + 1 }, (_unused, index) => diagnosticAt(index));
      const shared = shareDiagnostics(previous, next);

      expect(shared).toHaveLength(step + 1);
      expect(new Set(shared).size).toBe(shared.length);
      for (const reason of shared) retained.add(reason);
      expect(retained.size).toBe(step + 1);
      previous = shared;
    }

    expect(retained.size).toBe(200);
  });
});

/** A store whose one label is missing its one translation, so its verdict states a gap. */
function gappedTwoLocaleStore() {
  const store = createAuthoringStore(
    createEmptySchema({ schemaId: 'retention_form', defaultLocale: 'en', locales: ['en', 'pt'] }),
  );
  const added = store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_0', label: 'Zero', primitive: 'string', control: 'text' },
  });
  if (!added.ok) throw new Error(added.refusal.detail);
  return store;
}

describe('an undo step shares the diagnostics its command did not move', () => {
  it('retains the previous verdict list and its reason across two hundred steps', () => {
    const store = gappedTwoLocaleStore();
    const initial = store.getState();
    const firstGap = initial.diagnostics[0];
    if (firstGap === undefined) throw new Error('the fixture states no gap');
    // The control for the artifact gate: this draft's strict compile is refused by its `pt` gap,
    // so no dispatch can file an artifact, and the hold's footprint must not move at all.
    const heldBefore = retentionOf(heldPreviewSlots());

    for (let step = 0; step < 200; step += 1) {
      const edited = store.dispatch({
        kind: 'setMessageText',
        messageKey: 'field.f_0',
        locale: 'en',
        text: `Text ${String(step)}`,
      });
      if (!edited.ok) throw new Error(edited.refusal.detail);
      // The default text moved; the `pt` gap did not, so neither the reason nor the list is new.
      expect(edited.state.diagnostics).toBe(initial.diagnostics);
      expect(edited.state.diagnostics[0]).toBe(firstGap);
      expect(retentionOf(heldPreviewSlots())).toEqual(heldBefore);
    }
  });

  it('does not reuse a stale diagnostic key after a host edits the retained object', () => {
    const store = gappedTwoLocaleStore();
    const first = store.dispatch({
      kind: 'setMessageText',
      messageKey: 'field.f_0',
      locale: 'en',
      text: 'First',
    });
    if (!first.ok) throw new Error(first.refusal.detail);
    const retained = first.state.diagnostics[0];
    if (retained === undefined) throw new Error('the fixture states no retained gap');
    const expected = retained.detail;

    let refused: unknown;
    try {
      // JavaScript hosts receive the same object the history retains. If it is not frozen, an
      // edit must at least invalidate its cached identity rather than winning over the compiler.
      (retained as unknown as { detail: string }).detail = 'host-edited stale reason';
    } catch (error) {
      refused = error;
    }
    if (refused !== undefined) {
      expect(refused).toBeInstanceOf(TypeError);
      return;
    }

    const next = store.dispatch({
      kind: 'setMessageText',
      messageKey: 'field.f_0',
      locale: 'en',
      text: 'Second',
    });
    if (!next.ok) throw new Error(next.refusal.detail);
    expect(next.state.diagnostics[0]?.detail).toBe(expected);
  });
});

/** A valid one-locale draft of `count` fields, written directly so one step costs one compile. */
function documentWithFields(count: number): AuthoringDocument {
  const fields: AuthoringField[] = [];
  const layout: AuthoringLayoutNode[] = [];
  const messages: Record<string, Readonly<Record<string, string>>> = {};
  for (let index = 0; index < count; index += 1) {
    const fieldId = `f_${String(index)}`;
    const labelKey = `field.${fieldId}`;
    fields.push({ fieldId, primitive: 'string', control: 'text', labelKey });
    layout.push({ kind: 'field', fieldId });
    messages[labelKey] = { en: `Field ${String(index)}` };
  }
  return {
    schemaId: 'retention_hold',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    layout,
    messages,
    locales: ['en'],
    defaultLocale: 'en',
  };
}

/**
 * The one-artifact contract, stated once so the live hold and a planted double are judged alike.
 *
 * A hold either keeps the last dispatch's artifact and no more, or it is the leak this gate
 * exists for: the history retains every document, so a hold that files per document retains one
 * compiled artifact per step.
 */
/** What the hold retains, measured here so the shipped module carries no measurement surface. */
interface Retention {
  readonly artifacts: number;
  readonly bytes: number;
}

function bytesOf(slot: HeldPreviewArtifact): number {
  const measure = (text: string): number => new TextEncoder().encode(text).length;
  const result = slot.result;
  const schemaBytes = measure(JSON.stringify(slot.schema));
  if (result === undefined) return measure(slot.source) + schemaBytes;
  // The hold keeps the whole compile, not only the artifact it evaluated. Every member beside the
  // schema is retained and measured; the schema itself is the same object the slot names, so it is
  // counted once here rather than a second time through `result.schema`.
  const { schema: _schema, ...beside } = result;
  return measure(slot.source) + schemaBytes + measure(JSON.stringify(beside));
}

function retentionOf(slots: readonly HeldPreviewSlot[]): Retention {
  return {
    artifacts: slots.length,
    bytes: slots.reduce((total, slot) => total + bytesOf(slot), 0),
  };
}

function expectOneArtifactBudget(retention: Retention, oneArtifactBytes: number): void {
  expect(retention.artifacts).toBeLessThanOrEqual(1);
  expect(retention.bytes).toBeLessThanOrEqual(oneArtifactBytes);
}

/** The bytes one artifact of this document states, compiled fresh so the hold is not the source. */
function oneArtifactOf(document: AuthoringDocument): number {
  const source = serializeDocument(document);
  const compiled = compile(source);
  if (!compiled.ok)
    throw new Error(compiled.diagnostics[0]?.detail ?? 'the fixture did not compile');
  return bytesOf({ source, schema: compiled.schema, result: compiled });
}

/**
 * A hang guard, not a latency budget.
 *
 * The case compiles two hundred documents and previews each one, so its duration follows the
 * machine and whatever else is running; the assertions are counts and bytes. The budget exists so
 * a hold that stops answering fails the lane instead of hanging it.
 */
const HANG_GUARD_MS = 120_000;

describe('the preview artifact hold retains one artifact', { timeout: HANG_GUARD_MS }, () => {
  it('keeps one artifact, and one artifact’s bytes, across two hundred dispatches', () => {
    const store = createAuthoringStore(documentWithFields(24));
    const retained: Retention[] = [];
    let first: AuthoringDocument | undefined;

    for (let step = 0; step < 200; step += 1) {
      const dispatchedBefore = previewCompiles();
      const edited = store.dispatch({ kind: 'setSchemaVersion', schemaVersion: step + 2 });
      if (!edited.ok) throw new Error(edited.refusal.detail);
      first ??= edited.state.document;

      // The dispatch's gate compile is the artifact the preview evaluates: the counted gate in
      // `preview-reuse.test.ts` ("compiles once, not once per side") states it for one step; here
      // it holds at the two-hundredth, where a map of per-document entries used to answer instead.
      const preview = compilePreview(edited.state.document);
      if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');
      expect(previewCompiles()).toBe(dispatchedBefore);

      retained.push(retentionOf(heldPreviewSlots()));
    }

    const oneArtifactBytes = oneArtifactOf(store.getState().document);

    expect(retained).toHaveLength(200);
    for (const retention of retained) expectOneArtifactBudget(retention, oneArtifactBytes);

    // The bytes are asserted, not described: the hold states exactly one artifact's content, not
    // the running total of the two hundred artifacts the chain could have offered.
    expect(retentionOf(heldPreviewSlots())).toEqual({ artifacts: 1, bytes: oneArtifactBytes });
    // The history retains every document; the hold answers only for the one just dispatched.
    if (first === undefined) throw new Error('the store dispatched no step');
    expect(heldPreviewArtifact(first)).toBeUndefined();
  });

  it('fails the gate when a second slot is planted', () => {
    const store = createAuthoringStore(documentWithFields(1));
    const edited = store.dispatch({ kind: 'setSchemaVersion', schemaVersion: 2 });
    if (!edited.ok) throw new Error(edited.refusal.detail);

    const oneArtifactBytes = oneArtifactOf(store.getState().document);
    const [held] = heldPreviewSlots();
    if (held === undefined) throw new Error('the dispatch filed no artifact');

    // The live hold is inside the budget; the same judgement refuses the regression it guards.
    expectOneArtifactBudget(retentionOf(heldPreviewSlots()), oneArtifactBytes);
    const planted = retentionOf([held, { ...held, document: { ...held.document } }]);
    expect(planted.artifacts).toBe(2);
    expect(planted.bytes).toBeGreaterThan(oneArtifactBytes);
    expect(() => expectOneArtifactBudget(planted, oneArtifactBytes)).toThrow();
  });
});

/**
 * The undo depth is bounded, and the commit that bounds it says so.
 *
 * A chain keeps `HISTORY_LIMIT` undo steps: one more state than that is the state a full undo run
 * reaches. The commit that has to drop the oldest state is the one that forgets where the draft
 * started, so it reports `effects.truncated`; the case states both sides of that boundary and the
 * consequence a host reads.
 */
describe('the bound the undo chain reports', { timeout: 60_000 }, () => {
  it('states the commit that drops the oldest state, and only that one', () => {
    const store = createAuthoringStore(documentWithFields(1));

    for (let step = 0; step < HISTORY_LIMIT; step += 1) {
      const committed = store.dispatch({ kind: 'setSchemaVersion', schemaVersion: step + 2 });
      if (!committed.ok) throw new Error(committed.refusal.detail);
      expect(committed.effects.truncated).toBe(false);
    }

    // The retained chain holds the document the store opened plus one state per step. The next
    // commit is the first that cannot keep them all.
    const dropped = store.dispatch({
      kind: 'setSchemaVersion',
      schemaVersion: HISTORY_LIMIT + 2,
    });
    if (!dropped.ok) throw new Error(dropped.refusal.detail);
    expect(dropped.effects.truncated).toBe(true);

    // A full undo run reaches the state after the first commit, not the document the store
    // opened — the fact `truncated` reports rather than hides.
    let undos = 0;
    while (store.canUndo()) {
      store.undo();
      undos += 1;
    }
    expect(undos).toBe(HISTORY_LIMIT);
    expect(store.getState().document.schemaVersion).toBe(2);
  });
});
