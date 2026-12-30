import { describe, expect, it, vi } from 'vitest';
import { AxiomError, createCancellationPort, createEngine } from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  CompiledSchema,
  OptionDomain,
  OptionDomainEntry,
  OptionPage,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';
import type { SessionWriteSnapshot } from '../form-store.js';
import { fieldFacts } from '../store/fields.js';
import { seededIdFactory } from '../store/ids.js';
import { resolveSessionInputs } from '../store/inputs.js';
import { basisMatcherFor, formBasisMatcher } from '../store/option-lifecycle.js';
import { OptionPages } from '../store/option-pages.js';
import type { OptionRequest } from '../store/option-pages.js';
import { ADVANCED_ACCESS, ADVANCED_SCHEMA, ADVANCED_VALUES } from './advanced-fixture.js';

/**
 * A reset is a new session, not only a new engine.
 *
 * `reset()` re-baselines the record and clears the session's own writes, but every per-binding
 * cache holds a `FieldProps` (or a value, or a writer closure) derived from the session that just
 * ended. A binding nobody re-reads would keep the old props alive, including a `write_only`
 * value the user typed. The caches a churned list is already counted by are the same ones a reset
 * must clear.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'react_form_store_reset',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_secret', primitive: 'string', control: 'text' }],
  rules: [],
};

const ACCESS: readonly AccessEntry[] = [{ fieldId: 'f_secret', access: 'read_write' }];

const SENTINEL = 'SENTINEL-WRITE-ONLY-RESET';

function isOptionDomain(entry: OptionDomainEntry | undefined): entry is OptionDomain {
  return entry !== undefined && !Array.isArray(entry);
}

/**
 * An artifact whose two advisory rules read host-supplied limits, so the same record states other
 * warnings under other limits: the shape a preview with a moved context derives.
 */
const WARNING_SCHEMA: CompiledSchema = {
  schemaId: 'react_form_store_reset_warnings',
  schemaVersion: 1,
  exprVersion: 1,
  context: {
    roots: [
      { path: 'soft', primitive: 'decimal', nullability: 'required' },
      { path: 'hard', primitive: 'decimal', nullability: 'required' },
    ],
  },
  fields: [{ fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' }],
  rules: [
    {
      ruleId: 'r_amount_soft',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'validate.amount_soft',
      expr: {
        kind: 'compare',
        op: '<=',
        args: [
          { kind: 'path', path: 'f_amount' },
          { kind: 'path', path: 'context.soft' },
        ],
      },
    },
  ],
};

const DEFERRED_SCHEMA: CompiledSchema = {
  ...SCHEMA,
  schemaId: 'react_form_store_reset_deferred',
  rules: [
    {
      ruleId: 'r_secret_server',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_secret',
      severity: 'block',
      evaluateOn: 'server',
      messageKey: 'validate.secret_server',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
  ],
};

const WARNING_ACCESS: readonly AccessEntry[] = [{ fieldId: 'f_amount', access: 'read_write' }];
const WARNING_LIMITS: Readonly<Record<string, unknown>> = { soft: '5', hard: '100' };
const WARNING_VALUES: Readonly<Record<string, WireValue>> = { f_amount: '20' };

describe('FormStore.reset', () => {
  it('drops every per-binding cache, so no typed value survives the session', () => {
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: { f_secret: 'opening' } satisfies Readonly<Record<string, WireValue>>,
        access: ACCESS,
      },
      'test',
    );

    // Fill the caches the way a mounted control does: props, a watched value and a writer.
    store.getFieldProps('f_secret');
    store.getValueState('f_secret');
    store.setValueFor('f_secret')(SENTINEL);
    expect(JSON.stringify(store.getFieldProps('f_secret'))).toContain(SENTINEL);
    expect(store.retainedBindings().snapshots).toBeGreaterThan(0);
    expect(store.retainedBindings().writers).toBeGreaterThan(0);

    store.reset();

    expect(store.retainedBindings()).toEqual({
      snapshots: 0,
      values: 0,
      writers: 0,
      attemptWriters: 0,
      views: 0,
      rowRefs: 0,
      touched: 0,
      changed: 0,
      written: 0,
    });
    // A fresh read derives from the record, never from the session that held the sentinel.
    expect(JSON.stringify(store.getFieldProps('f_secret'))).not.toContain(SENTINEL);
    expect(store.getFieldProps('f_secret').value).toBe('opening');
  });

  it('keeps a layout subscription live across the reset and re-derives its views from the new session', () => {
    const store = new FormStore(
      {
        compiled: ADVANCED_SCHEMA,
        initialValues: ADVANCED_VALUES,
        access: ADVANCED_ACCESS,
      },
      'test',
    );
    let notified = 0;
    const release = store.subscribeLayout(() => {
      notified += 1;
    });

    const views = store.layoutViews(undefined);
    store.reset();

    // The mounted consumer keeps its registration across the reset and hears the new session.
    expect(notified).toBe(1);
    expect(store.layoutViews(undefined)).not.toBe(views);
    store.handle().setValue('f_line', '7');
    expect(notified).toBe(2);

    release();
    store.handle().setValue('f_line', '8');
    expect(notified).toBe(2);
  });

  it('re-derives warnings after the reset without announcing the list a live region already holds', () => {
    const store = new FormStore(
      {
        compiled: WARNING_SCHEMA,
        initialValues: WARNING_VALUES,
        access: WARNING_ACCESS,
        context: WARNING_LIMITS,
      },
      'test',
    );
    const listener = vi.fn();
    store.subscribeWarnings(listener);
    const warnings = store.getWarnings();
    expect(warnings).toHaveLength(1);

    store.reset();

    // The rebuild states the same warning, so the identity a live region holds is kept.
    expect(store.getWarnings()).toBe(warnings);
    expect(listener).not.toHaveBeenCalled();

    // A change that clears the warning after reset announces the updated list.
    store.handle().setValue('f_amount', '2');
    expect(store.getWarnings()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('invalidates an in-flight submission on reset so a new submit runs and late settlement mutates nothing', async () => {
    const store = new FormStore(
      {
        compiled: DEFERRED_SCHEMA,
        initialValues: { f_secret: 'opening' } satisfies Readonly<Record<string, WireValue>>,
        access: ACCESS,
      },
      'test',
    );
    let resolveFirst = (): void => undefined;
    const firstGate = new Promise<void>((resolve) => {
      resolveFirst = resolve;
    });
    let resolveSecond = (): void => undefined;
    const secondGate = new Promise<void>((resolve) => {
      resolveSecond = resolve;
    });
    let firstCalls = 0;
    let secondCalls = 0;

    expect(store.getFieldProps('f_secret').a11y.busy).toBe(false);
    const first = store.handle().handleSubmit(async () => {
      firstCalls += 1;
      await firstGate;
    });
    expect(firstCalls).toBe(1);
    expect(store.getFormSummary().isSubmitting).toBe(true);
    expect(store.getFieldProps('f_secret').a11y.busy).toBe(true);

    store.reset({ f_secret: 'restarted' });

    // Reset immediately clears both form-level and control-level submitting state.
    expect(store.getFormSummary()).toMatchObject({
      submitCount: 0,
      isSubmitting: false,
      isSubmitSuccessful: false,
    });
    expect(store.getFieldProps('f_secret').a11y.busy).toBe(false);

    // A post-reset submit runs its handler immediately instead of joining the stale promise.
    const second = store.handle().handleSubmit(async () => {
      secondCalls += 1;
      await secondGate;
    });
    expect(second).not.toBe(first);
    expect(secondCalls).toBe(1);
    expect(store.getFormSummary().isSubmitting).toBe(true);
    expect(store.getFieldProps('f_secret').a11y.busy).toBe(true);

    // Resolving the stale first attempt leaves the second attempt active and undecided.
    resolveFirst();
    await first;
    expect(store.getFormSummary()).toMatchObject({
      submitCount: 1,
      isSubmitting: true,
      isSubmitSuccessful: false,
    });
    expect(store.getFieldProps('f_secret').a11y.busy).toBe(true);

    // Settling the second attempt finishes cleanly.
    resolveSecond();
    await second;
    expect(store.getFormSummary()).toMatchObject({
      submitCount: 1,
      isSubmitting: false,
      isSubmitSuccessful: true,
    });
    expect(store.getFieldProps('f_secret').a11y.busy).toBe(false);

    // Rejecting a stale first attempt after reset still rejects its caller while keeping the new record clean.
    let rejectThird: (reason: Error) => void = () => undefined;
    const thirdGate = new Promise<void>((_resolve, reject) => {
      rejectThird = reject;
    });
    const third = store.handle().handleSubmit(async () => {
      await thirdGate;
    });
    expect(store.getFormSummary().isSubmitting).toBe(true);
    expect(store.getFieldProps('f_secret').a11y.busy).toBe(true);
    store.reset({ f_secret: 'clean' });
    expect(store.getFormSummary()).toMatchObject({
      submitCount: 0,
      isSubmitting: false,
      isSubmitSuccessful: false,
    });
    expect(store.getFieldProps('f_secret').a11y.busy).toBe(false);

    const failure = new Error('stale submission failed');
    rejectThird(failure);
    await expect(third).rejects.toBe(failure);
    expect(store.getFormSummary()).toMatchObject({
      submitCount: 0,
      isSubmitting: false,
      isSubmitSuccessful: false,
    });
    expect(store.getFieldProps('f_secret').a11y.busy).toBe(false);
  });

  it('abandons an in-flight submission on unmount without publishing and allows a fresh submit after remount', async () => {
    const store = new FormStore(
      {
        compiled: DEFERRED_SCHEMA,
        initialValues: { f_secret: 'opening' } satisfies Readonly<Record<string, WireValue>>,
        access: ACCESS,
      },
      'test',
    );
    const formListener = vi.fn();
    store.subscribeForm(formListener);

    let releaseFirst = (): void => undefined;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const first = store.handle().handleSubmit(async () => {
      await firstGate;
    });
    expect(store.getFormSummary().isSubmitting).toBe(true);
    expect(store.getFieldProps('f_secret').a11y.busy).toBe(true);
    const callsBeforeUnmount = formListener.mock.calls.length;

    store.unmount();

    // Unmount abandons the in-flight attempt without publishing to subscribers.
    expect(formListener).toHaveBeenCalledTimes(callsBeforeUnmount);
    expect(store.getFormSummary().isSubmitting).toBe(false);
    expect(store.getFieldProps('f_secret').a11y.busy).toBe(false);

    // Late settlement of the abandoned attempt mutates nothing and publishes nothing.
    releaseFirst();
    await first;
    expect(formListener).toHaveBeenCalledTimes(callsBeforeUnmount);
    expect(store.getFormSummary()).toMatchObject({
      submitCount: 1,
      isSubmitting: false,
      isSubmitSuccessful: false,
    });

    // After remount, a new submit runs cleanly.
    store.mount();
    let secondCalls = 0;
    await store.handle().handleSubmit(() => {
      secondCalls += 1;
    });
    expect(secondCalls).toBe(1);
    expect(store.getFormSummary()).toMatchObject({
      submitCount: 2,
      isSubmitting: false,
      isSubmitSuccessful: true,
    });
    expect(store.getFieldProps('f_secret').a11y.busy).toBe(false);
  });

  it('keeps a top-level control mounted across the reset and mints its rows anew', () => {
    const store = new FormStore(
      {
        compiled: ADVANCED_SCHEMA,
        initialValues: ADVANCED_VALUES,
        access: ADVANCED_ACCESS,
      },
      'test',
    );
    const topBefore = store.getFieldProps('f_line');
    const rowsBefore = new Map(
      store.getArrayView('f_rows').rows.map((row) => [row.rowKey, row.renderKey]),
    );
    expect(rowsBefore.size).toBeGreaterThan(0);

    store.reset();

    const topAfter = store.getFieldProps('f_line');
    // The declaration is the same control in a new session: a reset replaces the writer behind it
    // and keeps the element the user is looking at mounted.
    expect(topAfter.renderKey).toBe(topBefore.renderKey);
    expect(topAfter.setValue).not.toBe(topBefore.setValue);
    // A row instance is not: the record it was shown from is gone, so every row is a new row.
    for (const row of store.getArrayView('f_rows').rows) {
      expect(row.renderKey, String(row.rowKey)).not.toBe(rowsBefore.get(row.rowKey));
    }
  });

  it('retires the stated refusal and keeps the sequence it counted', async () => {
    const store = new FormStore(
      {
        compiled: {
          ...SCHEMA,
          schemaId: 'react_form_store_reset_blocked',
          rules: [
            {
              ruleId: 'r_secret_required',
              kind: 'required',
              scope: 'field',
              fieldId: 'f_secret',
              evaluateOn: 'client',
              expr: { kind: 'literal', domain: 'boolean', value: true },
            },
          ],
        },
        initialValues: {},
        access: ACCESS,
      },
      'test',
    );
    await store.handle().handleSubmit(() => undefined);
    await store.handle().handleSubmit(() => undefined);
    expect(store.getFormSummary()).toMatchObject({ verdictStated: true, verdictSequence: 2 });

    store.reset();

    // The record the refusals were about is gone, so the statement is too. The sequence keeps
    // counting, because the next refusal of the new record must still announce as a fresh one.
    expect(store.getFormSummary()).toMatchObject({ verdictStated: false, verdictSequence: 2 });

    await store.handle().handleSubmit(() => undefined);
    expect(store.getFormSummary()).toMatchObject({ verdictStated: true, verdictSequence: 3 });
  });

  it('keeps preview() pure and reconciles mismatched option entries in place without breaking siblings or retain refcounts', async () => {
    const requests: OptionRequest[] = [];
    const pages = new OptionPages(
      {
        s_row_choice: (request) => {
          requests.push(request);
          return Promise.resolve({
            items: [
              { value: `opt-${String(request.dependsOn['f_row_kind'])}`, labelKey: 'option.a' },
            ],
            nextCursor: null,
          } satisfies OptionPage);
        },
      },
      createCancellationPort,
    );

    const releaseRow0 = pages.retain('f_row_choice@r0', 'f_row_choice', 'r0');
    const releaseRow1 = pages.retain('f_row_choice@r1', 'f_row_choice', 'r1');
    const controlsRow0 = pages.controls('f_row_choice@r0');

    pages.ensure(
      'f_row_choice@r0',
      {
        fieldId: 'f_row_choice',
        rowKey: 'r0',
        sourceId: 's_row_choice',
        dependsOn: { f_row_kind: 'a' },
        context: {},
        readable: true,
        signature: 'sig-r0-a',
      },
      25,
    );
    pages.ensure(
      'f_row_choice@r1',
      {
        fieldId: 'f_row_choice',
        rowKey: 'r1',
        sourceId: 's_row_choice',
        dependsOn: { f_row_kind: 'a' },
        context: {},
        readable: true,
        signature: 'sig-r1-a',
      },
      25,
    );
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
    expect(pages.domains().size).toBe(2);
    const r0Domain = pages.domains().get('f_row_choice@r0');
    const r1Domain = pages.domains().get('f_row_choice@r1');
    if (!isOptionDomain(r0Domain) || !isOptionDomain(r1Domain)) {
      throw new Error('expected both page entries to publish OptionDomain objects');
    }
    expect(r0Domain.complete).toBe(true);
    expect(r1Domain.complete).toBe(true);
    expect(Object.isFrozen(r0Domain)).toBe(true);
    expect(Object.isFrozen(r1Domain)).toBe(true);
    expect(pages.stateOf('f_row_choice@r0').domainComplete).toBe(true);
    expect(pages.stateOf('f_row_choice@r1').domainComplete).toBe(true);

    // Pure `domainsFor` filters without mutating entries or cached domains.
    const beforeDomains = pages.domains();
    const filtered = pages.domainsFor((entry) => entry.rowKey === 'r1');
    expect(filtered.size).toBe(1);
    expect(filtered.has('f_row_choice@r1')).toBe(true);
    expect(filtered.get('f_row_choice@r1')).toBe(r1Domain);
    expect(pages.domains()).toBe(beforeDomains);
    expect(pages.domains().get('f_row_choice@r0')).toBe(r0Domain);
    expect(pages.stateOf('f_row_choice@r0').offered).toHaveLength(1);
    expect(pages.stateOf('f_row_choice@r0').domainComplete).toBe(true);

    // Mutating `reconcile` resets only r0 in place, preserving r1 and r0's stable controls & retain refcount.
    let notified = 0;
    const unsubscribe = pages.subscribe(() => {
      notified += 1;
    });
    const surviving = pages.reconcile((entry) => entry.rowKey === 'r1');
    expect(notified).toBe(0);
    expect(surviving.size).toBe(1);
    expect(surviving.has('f_row_choice@r1')).toBe(true);
    expect(pages.stateOf('f_row_choice@r0').offered).toHaveLength(0);
    expect(pages.stateOf('f_row_choice@r0').domainComplete).toBe(false);
    expect(pages.stateOf('f_row_choice@r0').resolved).toBe(false);
    expect(pages.domains().has('f_row_choice@r0')).toBe(false);
    expect(pages.domains().get('f_row_choice@r1')).toBe(r1Domain);
    expect(pages.stateOf('f_row_choice@r1').offered).toHaveLength(1);
    expect(pages.controls('f_row_choice@r0')).toBe(controlsRow0);

    // `resetSession` resets all entries in place without notifying synchronously, preserving refcounts.
    expect(pages.resetSession()).toBe(true);
    expect(notified).toBe(0);
    expect(pages.domains().size).toBe(0);
    expect(pages.stateOf('f_row_choice@r1').domainComplete).toBe(false);
    expect(pages.stateOf('f_row_choice@r1').offered).toEqual([]);
    expect(pages.controls('f_row_choice@r0')).toBe(controlsRow0);

    // Releasing the original retain handles still evicts entries cleanly.
    releaseRow0();
    releaseRow1();
    expect(pages.hasEntries()).toBe(false);
    unsubscribe();
  });

  it('keeps uncommitted FormStore.preview() side-effect-free and enforces STALE_BASIS on shadow proposals', async () => {
    const store = new FormStore(
      {
        compiled: ADVANCED_SCHEMA,
        initialValues: { ...ADVANCED_VALUES, f_kind: 'a', f_choice: 'c-a' },
        access: ADVANCED_ACCESS,
        optionSources: {
          s_choice: (request) =>
            Promise.resolve({
              items: [{ value: `c-${String(request.dependsOn['f_kind'])}`, labelKey: 'option.a' }],
              nextCursor: null,
            }),
        },
      },
      'test',
    );
    const release = store.retainOptions('f_choice');
    store.ensureOptions('f_choice', undefined, 20);
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();

    // Load a stale value check: setting `f_choice` to `c-b` while `f_kind` is still `a` fails.
    store.handle().setValue('f_choice', 'c-b');
    expect(
      store.getFormSummary().errors.filter((error) => error.kind === 'invalid-value'),
    ).toHaveLength(1);

    // Uncommitted `preview()` with a moved `recordDate` derives clean candidate state without
    // mutating committed option pages or clearing the committed session's error.
    const candidate = store.preview({
      access: ADVANCED_ACCESS,
      env: { recordDate: '2026-04-01' },
    });
    expect(
      store
        .getCandidateFormSummary(candidate)
        .errors.filter((error) => error.kind === 'invalid-value'),
    ).toHaveLength(0);
    expect(
      store.getFormSummary().errors.filter((error) => error.kind === 'invalid-value'),
    ).toHaveLength(1);
    expect(store.optionState('f_choice').offered).toHaveLength(1);

    // Shadow proposal moving `f_kind` to `b` sees zero invalid-value, and becomes STALE_BASIS if
    // committed state moves before `applyProposal`.
    const proposal = store.propose([
      { kind: 'value', ref: { fieldId: 'f_kind' }, value: 'b', origin: 'user' },
    ]);
    expect(proposal.outcome).toBe('proposed');
    if (proposal.outcome === 'proposed') {
      expect(
        proposal.candidate.form.blockers.filter((blocker) => blocker.kind === 'invalidOption'),
      ).toHaveLength(0);
      store.handle().setValue('f_other', 'intervening write');
      const refused = store.applyProposal(proposal);
      expect(refused).toMatchObject({ outcome: 'refused', code: 'STALE_BASIS' });
    }
    release();
  });

  it('keeps preview() and propose() from mutating incomplete option page entries', async () => {
    const requests: OptionRequest[] = [];
    const store = new FormStore(
      {
        compiled: ADVANCED_SCHEMA,
        initialValues: { ...ADVANCED_VALUES, f_kind: 'a', f_choice: 'option-19' },
        access: ADVANCED_ACCESS,
        optionSources: {
          s_choice: (request) => {
            requests.push(request);
            return Promise.resolve({
              items: Array.from({ length: 10 }, (_, index) => ({
                value: `option-${String(index)}`,
                labelKey: 'option.a',
              })),
              nextCursor: '10',
            });
          },
        },
      },
      'test',
    );
    const release = store.retainOptions('f_choice');
    store.ensureOptions('f_choice', undefined, 10);
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();

    const beforeState = store.optionState('f_choice');
    expect(beforeState.domainComplete).toBe(false);
    expect(beforeState.hasMore).toBe(true);
    expect(
      store.getFormSummary().errors.filter((error) => error.kind === 'invalid-value'),
    ).toHaveLength(0);

    const candidate = store.preview({
      access: ADVANCED_ACCESS,
      env: { recordDate: '2026-04-01' },
    });
    expect(
      store
        .getCandidateFormSummary(candidate)
        .errors.filter((error) => error.kind === 'invalid-value'),
    ).toHaveLength(0);
    expect(store.optionState('f_choice')).toBe(beforeState);
    expect(requests).toHaveLength(1);

    const proposal = store.propose([
      { kind: 'value', ref: { fieldId: 'f_kind' }, value: 'b', origin: 'user' },
    ]);
    expect(proposal.outcome).toBe('proposed');
    expect(store.optionState('f_choice')).toBe(beforeState);
    expect(requests).toHaveLength(1);
    release();
  });

  it('commits a staged proposal when the first option consumer mounts after reset() and avoids spurious fresh-session re-derivation', () => {
    let resolveLoad: ((page: OptionPage) => void) | undefined;
    const store = new FormStore(
      {
        compiled: ADVANCED_SCHEMA,
        initialValues: { ...ADVANCED_VALUES, f_kind: 'a', f_choice: 'c-a' },
        access: ADVANCED_ACCESS,
        optionSources: {
          s_choice: () =>
            new Promise<OptionPage>((resolve) => {
              resolveLoad = resolve;
            }),
        },
      },
      'test',
    );

    let publishes = 0;
    store.observePublishes(() => {
      publishes += 1;
    });

    // Fresh session: retaining and starting the first option load before any page settles
    // changes no option domain and must not re-open the engine or emit a spurious publish.
    const releaseFresh = store.retainOptions('f_choice');
    store.ensureOptions('f_choice', undefined, 20);
    expect(publishes).toBe(0);
    releaseFresh();

    // Reset with no retained entries, stage a proposal, then mount an option consumer before
    // applying the proposal: empty domains must stay canonical so the proposal commits cleanly.
    store.reset({ ...ADVANCED_VALUES, f_kind: 'a', f_choice: 'c-a' });
    publishes = 0;
    const proposal = store.propose([
      {
        kind: 'value',
        ref: { fieldId: 'f_other' },
        value: 'confirmed-after-reset',
        origin: 'user',
      },
    ]);
    expect(proposal.outcome).toBe('proposed');
    if (proposal.outcome !== 'proposed') return;

    const releasePostReset = store.retainOptions('f_choice');
    store.ensureOptions('f_choice', undefined, 20);
    expect(publishes).toBe(0);

    const applied = store.applyProposal(proposal);
    expect(applied.outcome).toBe('committed');
    expect(store.getFieldProps('f_other').value).toBe('confirmed-after-reset');

    // Reset again while an option consumer is already retained, stage another proposal, and
    // re-ensure before applying: both empty-domain reset arms behave identically.
    store.reset({ ...ADVANCED_VALUES, f_kind: 'a', f_choice: 'c-a' });
    publishes = 0;
    const secondProposal = store.propose([
      {
        kind: 'value',
        ref: { fieldId: 'f_other' },
        value: 'confirmed-with-retained',
        origin: 'user',
      },
    ]);
    expect(secondProposal.outcome).toBe('proposed');
    if (secondProposal.outcome !== 'proposed') return;

    store.ensureOptions('f_choice', undefined, 20);
    expect(publishes).toBe(0);
    expect(store.applyProposal(secondProposal).outcome).toBe('committed');
    expect(store.getFieldProps('f_other').value).toBe('confirmed-with-retained');

    resolveLoad?.({ items: [{ value: 'c-a', labelKey: 'option.a' }], nextCursor: null });
    releasePostReset();
  });

  it('propose() with an env recordDate operation filters stale loaded option domains', async () => {
    const store = new FormStore(
      {
        compiled: ADVANCED_SCHEMA,
        initialValues: { ...ADVANCED_VALUES, f_kind: 'a', f_choice: 'c-a' },
        access: ADVANCED_ACCESS,
        env: { recordDate: '2026-03-01' },
        optionSources: {
          s_choice: () =>
            Promise.resolve({
              items: [{ value: 'c-a', labelKey: 'option.a' }],
              nextCursor: null,
            }),
        },
      },
      'test',
    );
    const release = store.retainOptions('f_choice');
    store.ensureOptions('f_choice', undefined, 20);
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();

    store.handle().setValue('f_choice', 'c-b');
    expect(
      store.getFormSummary().errors.filter((error) => error.kind === 'invalid-value'),
    ).toHaveLength(1);

    const proposal = store.propose([{ kind: 'env', env: { recordDate: '2026-04-01' } }]);
    expect(proposal.outcome).toBe('proposed');
    if (proposal.outcome === 'proposed') {
      expect(
        proposal.candidate.form.blockers.filter((blocker) => blocker.kind === 'invalidOption'),
      ).toHaveLength(0);
      expect(store.applyProposal(proposal).outcome).toBe('committed');
      expect(
        store.getFormSummary().errors.filter((error) => error.kind === 'invalid-value'),
      ).toHaveLength(0);
    }
    release();
  });

  it('notifies option page listeners after session publish completes on reset and reconciliation', async () => {
    const store = new FormStore(
      {
        compiled: ADVANCED_SCHEMA,
        initialValues: { ...ADVANCED_VALUES, f_kind: 'a', f_choice: 'c-a' },
        access: ADVANCED_ACCESS,
        optionSources: {
          s_choice: (request) =>
            Promise.resolve({
              items: [{ value: `c-${String(request.dependsOn['f_kind'])}`, labelKey: 'option.a' }],
              nextCursor: null,
            }),
        },
      },
      'test',
    );
    const release = store.retainOptions('f_choice');
    store.ensureOptions('f_choice', undefined, 20);
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();

    const order: string[] = [];
    store.observePublishes(() => {
      order.push(`publish:${String(store.getFieldProps('f_kind').value)}`);
    });
    const unsubscribePages = store.subscribeOptionPages(() => {
      order.push(`option-pages:${String(store.getFieldProps('f_kind').value)}`);
    });

    store.handle().setValue('f_kind', 'b');
    expect(order).toEqual(['publish:b', 'option-pages:b']);

    order.length = 0;
    store.reset({ ...ADVANCED_VALUES, f_kind: 'a', f_choice: 'c-a' });
    expect(order).toEqual(['publish:a', 'option-pages:a']);

    unsubscribePages();
    release();
  });

  it('basisMatcherFor returns false for a disappeared row and throws on real derivation defects', () => {
    const facts = fieldFacts(ADVANCED_SCHEMA.fields);
    const engine = createEngine(ADVANCED_SCHEMA, {
      input: {
        values: {
          ...ADVANCED_VALUES,
          f_rows: [{ f_row_id: 'r0', f_row_kind: 'a', f_row_choice: 'c-a', f_row_value: 'v' }],
        },
        access: ADVANCED_ACCESS,
      },
    });
    const inputs = resolveSessionInputs({ access: ADVANCED_ACCESS });
    const matcher = basisMatcherFor(facts, ADVANCED_SCHEMA.schemaId, engine, inputs);
    const dummyBasis = {
      fieldId: 'f_row_choice',
      rowKey: 'r_gone',
      sourceId: 's_row_choice',
      dependsOn: { f_row_kind: 'a' },
      context: {},
      readable: true,
      signature: 'sig',
    };

    // An unaddressed row cleanly reports a non-matching basis.
    expect(
      matcher({
        key: 'f_row_choice@r_gone',
        fieldId: 'f_row_choice',
        rowKey: 'r_gone',
        basis: dummyBasis,
      }),
    ).toBe(false);

    // Real derivation defects (undeclared field, field with no host source, or missing dependency
    // entry in form state) throw loudly instead of being swallowed as silent resets.
    expect(() =>
      matcher({
        key: 'f_unknown',
        fieldId: 'f_unknown',
        basis: { ...dummyBasis, fieldId: 'f_unknown' },
      }),
    ).toThrow(AxiomError);
    expect(() =>
      matcher({
        key: 'f_other',
        fieldId: 'f_other',
        basis: { ...dummyBasis, fieldId: 'f_other' },
      }),
    ).toThrow(AxiomError);

    const baseForm = engine.getFormState();
    const brokenForm = {
      ...baseForm,
      fields: baseForm.fields.filter((field) => field.fieldId !== 'f_row_kind'),
    };
    const brokenMatcher = formBasisMatcher(
      facts,
      ADVANCED_SCHEMA.schemaId,
      brokenForm,
      undefined,
      undefined,
    );
    expect(() =>
      brokenMatcher({
        key: 'f_row_choice@r0',
        fieldId: 'f_row_choice',
        rowKey: 'r0',
        basis: { ...dummyBasis, rowKey: 'r0' },
      }),
    ).toThrow(AxiomError);
  });

  it('keeps loaded option pages and domains intact when reset refuses malformed inputs', async () => {
    const assignedSchema: CompiledSchema = {
      ...ADVANCED_SCHEMA,
      schemaId: 'react_form_store_reset_atomic_options',
      fields: [
        ...ADVANCED_SCHEMA.fields,
        {
          fieldId: 'f_assigned_tags',
          primitive: 'array',
          control: 'tags',
          items: { primitive: 'string' },
          rowKey: { mode: 'assigned' },
        },
      ],
    };
    const store = new FormStore(
      {
        compiled: assignedSchema,
        initialValues: { ...ADVANCED_VALUES, f_kind: 'a', f_choice: 'c-a', f_assigned_tags: [] },
        access: [...ADVANCED_ACCESS, { fieldId: 'f_assigned_tags', access: 'read_write' }],
        idFactory: seededIdFactory('reset'),
        optionSources: {
          s_choice: (request) =>
            Promise.resolve({
              items: [{ value: `c-${String(request.dependsOn['f_kind'])}`, labelKey: 'option.a' }],
              nextCursor: null,
            }),
        },
      },
      'test',
    );
    const release = store.retainOptions('f_choice');
    store.ensureOptions('f_choice', undefined, 20);
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();

    expect(store.optionState('f_choice').domainComplete).toBe(true);
    expect(store.optionState('f_choice').offered).toHaveLength(1);

    // An unrecognised sessionWrites snapshot is refused before opening a replacement and must
    // leave the active session's option pages and domains intact.
    const handBuilt = [{ fieldId: 'f_kind' }] as unknown as SessionWriteSnapshot;
    expect(() => store.handle().reset(undefined, undefined, handBuilt)).toThrow(AxiomError);
    expect(store.optionState('f_choice').domainComplete).toBe(true);
    expect(store.optionState('f_choice').offered).toHaveLength(1);

    // Malformed rowManifest (duplicate id for an assigned array) also throws inside open() and
    // must not clear loaded option state.
    expect(() =>
      store
        .handle()
        .reset(
          { ...ADVANCED_VALUES, f_kind: 'a', f_choice: 'c-a', f_assigned_tags: ['one', 'two'] },
          { f_assigned_tags: ['dup', 'dup'] },
        ),
    ).toThrow();
    expect(store.optionState('f_choice').domainComplete).toBe(true);
    expect(store.optionState('f_choice').offered).toHaveLength(1);

    // Active domain validation must still reflect the loaded domain after refused resets.
    expect(store.handle().setValue('f_choice', 'c-b').outcome).toBe('committed');
    expect(
      store.getFormSummary().errors.filter((error) => error.kind === 'invalid-value'),
    ).toHaveLength(1);

    release();
  });
});
