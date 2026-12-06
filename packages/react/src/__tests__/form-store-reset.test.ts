import { describe, expect, it } from 'vitest';
import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';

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
});
