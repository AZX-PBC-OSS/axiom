import { describe, expect, it } from 'vitest';
import { createCancellationPort } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, CompiledSchema, OptionPage, WireValue } from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';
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
        readable: true,
        signature: 'sig-r1-a',
      },
      25,
    );
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
    expect(pages.domains().size).toBe(2);

    // Pure `domainsFor` filters without mutating entries or cached domains.
    const beforeDomains = pages.domains();
    const filtered = pages.domainsFor((entry) => entry.rowKey === 'r1');
    expect(filtered.size).toBe(1);
    expect(filtered.has('f_row_choice@r1')).toBe(true);
    expect(pages.domains()).toBe(beforeDomains);
    expect(pages.stateOf('f_row_choice@r0').offered).toHaveLength(1);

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
    expect(pages.stateOf('f_row_choice@r1').offered).toHaveLength(1);
    expect(pages.controls('f_row_choice@r0')).toBe(controlsRow0);

    // `resetSession` resets all entries in place without notifying synchronously, preserving refcounts.
    expect(pages.resetSession()).toBe(true);
    expect(notified).toBe(0);
    expect(pages.domains().size).toBe(0);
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
});
