import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  canonicalHashOwned,
  canonicalizeRestricted,
  createEngine,
  explain,
  fieldKey,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  AccessOverlay,
  ArtifactShape,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  SubmissionExportResult,
  SubmissionRowIdentity,
  WireRecord,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { sealsPerformed } from '@azx-pbc/axiom-runtime/testing';
import { FormStore } from '../form-store.js';
import type { FormHandle, FormSummary, PublishTrace } from '../form-store.js';
import { seededIdFactory } from '../store/ids.js';
import type { TypedFormHandle } from '../typed.js';
import { HOOKS_ACCESS, HOOKS_SCHEMA, HOOKS_VALUES, WITHHELD_SIGNATURE } from './hooks-fixture.js';
import {
  evidenceOf,
  PRE_OVERRIDE_ACCESS,
  PRE_OVERRIDE_SCHEMA,
  PRE_OVERRIDE_VALUES,
  ruleEntryOf,
} from './pre-override-fixture.js';

function open(): FormStore {
  return new FormStore(
    {
      compiled: HOOKS_SCHEMA,
      initialValues: HOOKS_VALUES,
      access: HOOKS_ACCESS,
    },
    'test',
  );
}

describe('the handle’s session operations', () => {
  it('applies a write, a null and a removal through the engine’s own operations', () => {
    const store = open();
    const handle = store.handle();

    expect(handle.setValue('f_note', 'typed').outcome).toBe('committed');
    expect(store.getFieldProps('f_note').value).toBe('typed');

    expect(handle.setNull('f_note').outcome).toBe('committed');
    expect(store.getFieldProps('f_note').value).toBeNull();

    expect(handle.removeValue('f_note').outcome).toBe('committed');
    expect(store.getFieldProps('f_note').value).toBeUndefined();
  });

  it('marks a write that filled an empty binding as a visit', () => {
    const store = open();
    // `f_note` opens absent, so the first write is the one that moves its value. A control
    // blurs; the handle does not, so the write itself has to be the visit it is.
    expect(store.getFieldProps('f_note').touched).toBe(false);

    expect(store.handle().setValue('f_note', 'typed').outcome).toBe('committed');

    expect(store.getFieldProps('f_note').touched).toBe(true);
    expect(store.getFormSummary().touchedFields).toEqual(['f_note']);
  });

  it('stages one batch atomically', () => {
    const store = open();
    const handle = store.handle();

    const outcome = handle.batch([
      { kind: 'value', ref: { fieldId: 'f_name' }, value: 'Grace', origin: 'user' },
      { kind: 'value', ref: { fieldId: 'f_note' }, value: 'batched', origin: 'user' },
    ]);

    expect(outcome.outcome).toBe('committed');
    expect(store.getFieldProps('f_name').value).toBe('Grace');
    expect(store.getFieldProps('f_note').value).toBe('batched');
  });

  it('reports a refusal instead of throwing', () => {
    const store = open();
    const handle = store.handle();

    expect(handle.setValue('f_hidden', 'x')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_hidden',
    });
    expect(handle.setValue('f_note', 7 as never)).toMatchObject({ code: 'INVALID_VALUE' });
    expect(handle.setContext('undeclared_root', 'x')).toMatchObject({
      code: 'UNKNOWN_CONTEXT_ROOT',
    });
  });

  it('applies an environment change to the session', () => {
    const store = open();

    // The tier decides whether a server-tier rule runs or defers; `imperative-inputs.test.ts`
    // proves the effect and its precedence over the props.
    expect(store.handle().setEnv({ tier: 'server' }).outcome).toBe('committed');
  });

  it('explains one binding and its dependency closure', () => {
    const store = open();
    const handle = store.handle();

    expect(handle.explainField('f_total').fieldId).toBe('f_total');
    expect(handle.inspectFieldDeps('f_total').rules.length).toBeGreaterThan(0);
    expect(handle.getField('f_total').computation).toEqual({ kind: 'value', value: '3' });
  });

  it('returns an empty row manifest when the schema declares no assigned arrays', () => {
    const store = open();

    expect(store.handle().getRowManifest()).toEqual({});
  });

  it('leaves the session usable when an imperative overlay is refused', () => {
    const store = new FormStore({ compiled: HOOKS_SCHEMA, initialValues: HOOKS_VALUES }, 'test');
    const handle = store.handle();

    expect(() =>
      handle.setAccess({ accessVersion: 1, defaultAccess: 'sometimes' as never, rules: [] }),
    ).toThrow();
    expect(() => store.configure({})).not.toThrow();
    expect(store.getFieldProps('f_note').access).toBe('read_only');
  });

  it('owns an imperative overlay after the caller mutates its input', () => {
    const store = new FormStore({ compiled: HOOKS_SCHEMA, initialValues: HOOKS_VALUES }, 'test');
    const overlay: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };
    store.handle().setAccess(overlay);

    Reflect.set(overlay, 'defaultAccess', 'hidden');
    store.configure({ env: {} });

    expect(store.getFieldProps('f_note').access).toBe('read_write');
  });

  it('does not touch a hidden failure that does not block the submission', async () => {
    const rules: readonly CompiledRule[] = [
      ...(HOOKS_SCHEMA.rules ?? []),
      {
        ruleId: 'r_name_hidden',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_name',
        evaluateOn: 'client',
        expr: { kind: 'literal', domain: 'boolean', value: false },
      },
      {
        ruleId: 'r_name_hidden_failure',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_name',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.hidden_name',
        expr: { kind: 'literal', domain: 'boolean', value: false },
      },
    ];
    const store = new FormStore(
      {
        compiled: { ...HOOKS_SCHEMA, rules },
        initialValues: HOOKS_VALUES,
        access: HOOKS_ACCESS,
      },
      'test',
    );

    await store.handle().handleSubmit(() => undefined);

    // The missing visible note blocks; the hidden name does not. A later reveal must not show
    // a touch fact for a binding that never stopped this submit.
    expect(store.getFormSummary().touchedFields).toEqual(['f_note']);
  });
});

const PRE_OVERRIDE_INPUT: EvaluationInput = {
  values: PRE_OVERRIDE_VALUES,
  access: PRE_OVERRIDE_ACCESS,
};

function openPreOverride(): FormStore {
  return new FormStore(
    {
      compiled: PRE_OVERRIDE_SCHEMA,
      initialValues: PRE_OVERRIDE_VALUES,
      access: PRE_OVERRIDE_ACCESS,
    },
    'test',
  );
}

describe('the handle’s pre-override explanation option', () => {
  it('forwards the opt-in and states the same evidence as explain() and the engine', () => {
    const session = createEngine(PRE_OVERRIDE_SCHEMA, { input: PRE_OVERRIDE_INPUT });
    const handle = openPreOverride().handle();
    const reportHash = handle.getReport().reportHash;
    const options = { includePreOverrideDefaults: true };
    const expected = {
      ruleId: 'r_total',
      targetFieldId: 'f_total',
      overrideFieldId: 'f_override',
      overridden: true,
      outcome: 'value',
      value: 20,
      canonicalDigest: canonicalHashOwned(20),
    } as const;

    expect(
      evidenceOf(explain(PRE_OVERRIDE_SCHEMA, PRE_OVERRIDE_INPUT, {}, options), 'r_total'),
    ).toEqual(expected);
    expect(evidenceOf(session.explainField('f_total', undefined, options), 'r_total')).toEqual(
      expected,
    );
    expect(evidenceOf(handle.explainField('f_total', undefined, options), 'r_total')).toEqual(
      expected,
    );
    // The evidence is explanation-only: the committed report is the one the session already held.
    expect(handle.getReport().reportHash).toBe(reportHash);
  });

  it('omits the evidence unless the caller opts in', () => {
    const handle = openPreOverride().handle();

    for (const explanation of [
      handle.explainField('f_total'),
      handle.explainField('f_total', undefined, {}),
      handle.explainField('f_total', undefined, { includePreOverrideDefaults: false }),
    ]) {
      const rule = ruleEntryOf(explanation, 'r_total');
      expect(Object.hasOwn(rule, 'preOverrideDefault')).toBe(false);
    }
    // The override still kept the stored value a commit states.
    expect(handle.getField('f_total').value).toEqual({ kind: 'value', value: 77 });
  });

  it('selects the explained row’s evidence rather than a sibling’s', () => {
    const handle = openPreOverride().handle();
    const options = { includePreOverrideDefaults: true };
    const expected = {
      ruleId: 'r_line',
      targetFieldId: 'f_line_value',
      overrideFieldId: 'f_line_override',
      rowKey: 'a',
      overridden: true,
      outcome: 'value',
      value: 20,
      canonicalDigest: canonicalHashOwned(20),
    } as const;

    expect(evidenceOf(handle.explainField('f_line_value', 'a', options), 'r_line', 'a')).toEqual(
      expected,
    );
    expect(
      evidenceOf(explain(PRE_OVERRIDE_SCHEMA, PRE_OVERRIDE_INPUT, {}, options), 'r_line', 'a'),
    ).toEqual(expected);
    // The sibling row was never overridden, so its default applied and displaced nothing.
    const siblingRule = ruleEntryOf(
      handle.explainField('f_line_value', 'b', options),
      'r_line',
      'b',
    );
    expect(Object.hasOwn(siblingRule, 'preOverrideDefault')).toBe(false);
  });
});

/**
 * A record whose one failure depends on the host's environment rather than on the record.
 *
 * The note is required exactly while the environment states `note_required`, so an `env` update
 * can repair a refusal without the user editing a binding: the session input a host supplies and
 * the record the user edits are the two ways a form stops blocking, and only the second is an
 * edit.
 */
const CAPABILITY_SCHEMA: CompiledSchema = {
  schemaId: 'react_verdict_capability_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_tags',
      primitive: 'array',
      control: 'multiselect',
      items: { primitive: 'string' },
    },
  ],
  rules: [
    {
      ruleId: 'r_note_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_note',
      evaluateOn: 'client',
      expr: {
        kind: 'call',
        op: 'has_cap',
        args: [{ kind: 'literal', domain: 'string', value: 'note_required' }],
      },
    },
  ],
};

const CAPABILITY_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_note', access: 'read_write' },
  { fieldId: 'f_tags', access: 'read_write' },
];

function openBlocked(values: Readonly<Record<string, WireValue>> = {}): FormStore {
  return new FormStore(
    {
      compiled: CAPABILITY_SCHEMA,
      initialValues: values,
      access: CAPABILITY_ACCESS,
      env: { capabilities: ['note_required'] },
    },
    'test',
  );
}

describe('submission deduplication', () => {
  it('settles a nested submit started by its invalid handler without deadlocking or rerunning', async () => {
    const store = openBlocked();
    let invalidCalls = 0;
    let nestedSettled = false;
    const onInvalid = async (): Promise<void> => {
      invalidCalls += 1;
      await store.handle().handleSubmit(() => undefined, onInvalid);
      nestedSettled = true;
    };

    await store.handle().handleSubmit(() => undefined, onInvalid);

    expect(nestedSettled).toBe(true);
    expect(invalidCalls).toBe(1);
    expect(store.getFormSummary()).toMatchObject({
      submitCount: 1,
      isSubmitting: false,
    });
  });

  it('settles a nested submit started synchronously by onValid without deadlocking and allows a subsequent submit', async () => {
    const store = openBlocked({ f_note: 'filled' });
    let validCalls = 0;
    let nestedSettled = false;
    const onValid = async (): Promise<void> => {
      validCalls += 1;
      if (validCalls === 1) {
        await store.handle().handleSubmit(onValid);
        nestedSettled = true;
      }
    };

    await store.handle().handleSubmit(onValid);

    expect(nestedSettled).toBe(true);
    expect(validCalls).toBe(1);
    expect(store.getFormSummary()).toMatchObject({
      submitCount: 1,
      isSubmitting: false,
      isSubmitSuccessful: true,
    });

    await store.handle().handleSubmit(onValid);
    expect(validCalls).toBe(2);
    expect(store.getFormSummary()).toMatchObject({
      submitCount: 2,
      isSubmitting: false,
      isSubmitSuccessful: true,
    });
  });

  it('starts a fresh submission when a subscriber calls handleSubmit on the publish that clears isSubmitting', async () => {
    const store = openBlocked({ f_note: 'filled' });
    let validCalls = 0;
    let sawSubmitting = false;
    let followUp: Promise<void> | undefined;

    const unsubscribe = store.subscribeForm(() => {
      const { isSubmitting } = store.getFormSummary();
      if (isSubmitting) {
        sawSubmitting = true;
        return;
      }
      if (sawSubmitting && followUp === undefined) {
        followUp = store.handle().handleSubmit(() => {
          validCalls += 1;
        });
      }
    });

    try {
      const first = store.handle().handleSubmit(() => {
        validCalls += 1;
      });
      await first;
      expect(followUp).toBeDefined();
      expect(followUp).not.toBe(first);
      await followUp;
    } finally {
      unsubscribe();
    }

    expect(validCalls).toBe(2);
    expect(store.getFormSummary()).toMatchObject({
      submitCount: 2,
      isSubmitting: false,
      isSubmitSuccessful: true,
    });
  });

  it('starts a fresh submission when a subscriber reacts to isSubmitting clearing on a synchronous export refusal', async () => {
    const store = new FormStore(
      {
        compiled: HOOKS_SCHEMA,
        initialValues: { ...HOOKS_VALUES, f_note: 'ready', f_signature: WITHHELD_SIGNATURE },
        access: HOOKS_ACCESS,
      },
      'test',
    );
    let refusedCalls = 0;
    let sawSubmitting = false;
    let retried = false;
    let followUp: Promise<void> | undefined;

    const submitWithRefusalHandler = (): Promise<void> =>
      store.handle().handleSubmit(() => undefined, undefined, {
        onExportRefused: () => {
          refusedCalls += 1;
        },
      });

    const unsubscribe = store.subscribeForm(() => {
      const { isSubmitting } = store.getFormSummary();
      if (isSubmitting) {
        sawSubmitting = true;
        return;
      }
      if (sawSubmitting && !retried) {
        retried = true;
        followUp = submitWithRefusalHandler();
      }
    });

    try {
      const first = submitWithRefusalHandler();
      await first;
      expect(followUp).toBeDefined();
      expect(followUp).not.toBe(first);
      await followUp;
    } finally {
      unsubscribe();
    }

    expect(refusedCalls).toBe(2);
    expect(store.getFormSummary()).toMatchObject({
      submitCount: 2,
      isSubmitting: false,
      isSubmitSuccessful: false,
      verdictStated: true,
      verdictSequence: 2,
    });
  });
});

describe('the refused-verdict announcement', () => {
  it('states nothing until a submit is refused, and states each repeated refusal afresh', async () => {
    const store = openBlocked();
    expect(store.getFormSummary()).toMatchObject({ verdictStated: false, verdictSequence: 0 });

    await store.handle().handleSubmit(() => undefined);
    expect(store.getFormSummary()).toMatchObject({ verdictStated: true, verdictSequence: 1 });

    // Nothing about the record moved, so the second refusal is a new announcement: the sequence
    // is the fact a live region can key on to say the sentence again.
    await store.handle().handleSubmit(() => undefined);
    expect(store.getFormSummary()).toMatchObject({ verdictStated: true, verdictSequence: 2 });
    expect(store.getFormSummary().isSubmitting).toBe(false);
  });

  it('states nothing on a submit that passes, and nothing after it', async () => {
    const store = openBlocked();
    store.handle().setEnv({ capabilities: [] });

    await store.handle().handleSubmit(() => undefined);

    expect(store.getFormSummary()).toMatchObject({ verdictStated: false, verdictSequence: 0 });
  });

  it('retires the statement on the next committed write, without moving the sequence', async () => {
    const store = openBlocked();
    await store.handle().handleSubmit(() => undefined);
    expect(store.getFormSummary().verdictStated).toBe(true);

    expect(store.handle().setValue('f_note', 'written').outcome).toBe('committed');

    expect(store.getFormSummary()).toMatchObject({ verdictStated: false, verdictSequence: 1 });
  });

  it('retires the statement on committed null and removal writes', async () => {
    const store = openBlocked();
    for (const write of [
      () => store.handle().setNull('f_note'),
      () => store.handle().removeValue('f_note'),
    ]) {
      await store.handle().handleSubmit(() => undefined);
      const sequence = store.getFormSummary().verdictSequence;
      expect(store.getFormSummary().verdictStated).toBe(true);

      expect(write().outcome).toBe('committed');

      expect(store.getFormSummary()).toMatchObject({
        verdictStated: false,
        verdictSequence: sequence,
      });
    }
  });

  it('retires the statement on a control’s array write', async () => {
    const store = openBlocked();
    await store.handle().handleSubmit(() => undefined);
    expect(store.getFormSummary().verdictStated).toBe(true);

    store.arrayControls('f_tags').append('one');

    expect(store.getFormSummary()).toMatchObject({ verdictStated: false, verdictSequence: 1 });
  });

  it('retires the statement when a control replaces a whole array', async () => {
    const store = openBlocked({ f_tags: ['before'] });
    await store.handle().handleSubmit(() => undefined);

    store.arrayControls('f_tags').replace(['after']);

    expect(store.handle().getValues()['f_tags']).toEqual(['after']);
    expect(store.getFormSummary()).toMatchObject({ verdictStated: false, verdictSequence: 1 });
  });

  it('retires the statement on a positional move inside a scalar array', async () => {
    const store = openBlocked({ f_tags: ['a', 'b'] });
    await store.handle().handleSubmit(() => undefined);
    expect(store.getFormSummary().verdictStated).toBe(true);

    // A scalar array carries no row identity, so a positional move reaches the engine's own call
    // rather than an identity-addressed operation. It still changes the record.
    store.arrayControls('f_tags').move(0, 1);

    expect(store.handle().getValues()['f_tags']).toEqual(['b', 'a']);
    expect(store.getFormSummary()).toMatchObject({ verdictStated: false, verdictSequence: 1 });
  });

  it('retires the statement on a structural operation in a batch', async () => {
    const store = openBlocked();
    await store.handle().handleSubmit(() => undefined);
    expect(store.getFormSummary().verdictStated).toBe(true);

    const outcome = store
      .handle()
      .batch([{ kind: 'append', fieldId: 'f_tags', value: 'one', origin: 'user' }]);

    expect(outcome.outcome).toBe('committed');
    expect(store.getFormSummary()).toMatchObject({ verdictStated: false, verdictSequence: 1 });
  });

  it('leaves the statement standing through a blur and a refused write', async () => {
    const store = openBlocked();
    await store.handle().handleSubmit(() => undefined);

    store.blurFor('f_note')();
    expect(store.getFormSummary().verdictStated).toBe(true);

    // The record never took the value, so the sentence the user was told is still true.
    expect(store.handle().setValue('f_note', 7 as never).outcome).toBe('refused');
    expect(store.getFormSummary().verdictStated).toBe(true);
    expect(store.getFormSummary().verdictSequence).toBe(1);
  });

  it('leaves the statement standing when a session input changes', async () => {
    const store = openBlocked();
    await store.handle().handleSubmit(() => undefined);

    // The capability is why the note is required, so removing it repairs the record without the
    // user acting. Only a submit answers the refusal the user was told about.
    expect(store.handle().setEnv({ capabilities: [] }).outcome).toBe('committed');
    expect(store.getFormSummary().verdictStated).toBe(true);
  });

  it('leaves the statement standing through a system-origin write', async () => {
    const store = openBlocked();
    await store.handle().handleSubmit(() => undefined);

    expect(
      store
        .handle()
        .batch([{ kind: 'value', ref: { fieldId: 'f_note' }, value: 'captured', origin: 'system' }])
        .outcome,
    ).toBe('committed');

    expect(store.getFormSummary()).toMatchObject({ verdictStated: true, verdictSequence: 1 });
  });

  it('retires the statement when a later submit passes, without moving the sequence', async () => {
    const store = openBlocked();
    await store.handle().handleSubmit(() => undefined);
    expect(store.getFormSummary().verdictSequence).toBe(1);

    store.handle().setEnv({ capabilities: [] });
    const bodies: Readonly<Record<string, unknown>>[] = [];
    await store.handle().handleSubmit((values) => {
      bodies.push(values);
    });

    expect(bodies).toHaveLength(1);
    // The record passed validation and export, so the refusal it contradicted is retired. The
    // sequence stays where it was: nothing new is being stated.
    expect(store.getFormSummary()).toMatchObject({ verdictStated: false, verdictSequence: 1 });
  });

  it('retires a prior refusal when onValid runs, even when that handler throws', async () => {
    const store = openBlocked();
    await store.handle().handleSubmit(() => undefined);
    store.handle().setEnv({ capabilities: [] });
    const failure = new Error('the server rejected the valid submission');
    let statedInHandler: boolean | undefined;

    await expect(
      store.handle().handleSubmit(() => {
        statedInHandler = store.handle().getState().verdictStated;
        throw failure;
      }),
    ).rejects.toBe(failure);

    // Validation and export have already answered the old refusal. A host handler's failure is
    // not a record refusal and must not leave that stale sentence announced.
    expect(statedInHandler).toBe(false);
    expect(store.getFormSummary()).toMatchObject({
      isSubmitSuccessful: false,
      verdictStated: false,
      verdictSequence: 1,
    });
  });

  it('publishes the retired refusal while a valid onValid handler is pending', async () => {
    const store = openBlocked();
    await store.handle().handleSubmit(() => undefined);
    const published: FormSummary[] = [];
    const unsubscribe = store.subscribeForm(() => {
      published.push(store.getFormSummary());
    });
    store.handle().setEnv({ capabilities: [] });
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const run = store.handle().handleSubmit(async () => {
      await gate;
    });
    try {
      // Reaching onValid is the transition that retires the refusal. The live region must not
      // keep its stale sentence for the whole server wait merely because isSubmitting is true.
      expect(published.at(-1)).toMatchObject({
        isSubmitting: true,
        verdictStated: false,
        verdictSequence: 1,
      });
    } finally {
      release();
      unsubscribe();
      await run;
    }
  });
});

describe('the committed report', () => {
  const REPORT_SCHEMA: CompiledSchema = {
    schemaId: 'react_report_fixture',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_open', primitive: 'string', control: 'text' }],
    rules: [
      {
        ruleId: 'r_record_warn',
        kind: 'validate',
        scope: 'record',
        severity: 'warn',
        evaluateOn: 'client',
        messageKey: 'validate.record_warn',
        expr: {
          kind: 'compare',
          op: '==',
          args: [
            { kind: 'path', path: 'f_open' },
            { kind: 'literal', domain: 'string', value: 'closed' },
          ],
        },
      },
      {
        ruleId: 'r_server_check',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'server',
        messageKey: 'validate.server_check',
        expr: { kind: 'literal', domain: 'boolean', value: true },
      },
    ],
  };

  it('states a record-scoped warning and changes nothing', () => {
    const store = new FormStore(
      {
        compiled: REPORT_SCHEMA,
        initialValues: { f_open: 'open' } satisfies Readonly<Record<string, WireValue>>,
        access: [{ fieldId: 'f_open', access: 'read_write' }],
      },
      'test',
    );
    const published: PublishTrace[] = [];
    store.observePublishes((trace) => published.push(trace));
    const summary = store.getFormSummary();

    const report = store.handle().getReport();

    // A warning attached to no binding is exactly what a host cannot see in the summary, and it
    // is the reason this door exists rather than a staged empty change set.
    expect(report.rules).toContainEqual(
      expect.objectContaining({
        ruleId: 'r_record_warn',
        scope: 'record',
        severity: 'warn',
        status: 'FAIL',
      }),
    );
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'DEFERRED_SERVER_CHECK', ruleId: 'r_server_check' }),
    );
    expect(summary.errors).toEqual([]);
    // Read-only: no publish, no new summary object, no touched mark, no submit counter.
    expect(published).toEqual([]);
    expect(store.getFormSummary()).toBe(summary);
    expect(summary.isSubmitting).toBe(false);
    expect(summary.submitCount).toBe(0);
    expect(store.handle().getValues()).toEqual({ f_open: 'open' });
  });

  it('seals the report of the state a write left behind', () => {
    const store = open();
    const before = store.handle().getReport();

    store.handle().setValue('f_amount', '2.5');

    expect(store.handle().getReport().reportHash).not.toBe(before.reportHash);
  });
});

describe('submission export narrowing, tryExportSubmission, and writableOnly rowManifest', () => {
  const ASSIGNED_SCHEMA: CompiledSchema = {
    schemaId: 'react_assigned_export_fixture',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      { fieldId: 'f_readonly', primitive: 'string', control: 'text' },
      { fieldId: 'f_masked', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_writable_rows',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [{ fieldId: 'f_item', primitive: 'string', control: 'text' }],
      },
      {
        fieldId: 'f_readonly_rows',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [{ fieldId: 'f_ro_item', primitive: 'string', control: 'text' }],
      },
    ],
  };

  it('narrows FormHandle and TypedFormHandle submission values to WireRecord and exposes tryExportSubmission and getRowManifest options', () => {
    expectTypeOf<ReturnType<FormHandle['exportSubmission']>>().toEqualTypeOf<WireRecord>();
    expectTypeOf<
      ReturnType<FormHandle['tryExportSubmission']>
    >().toEqualTypeOf<SubmissionExportResult>();
    expectTypeOf<Parameters<FormHandle['handleSubmit']>[0]>().toEqualTypeOf<
      (values: WireRecord) => void | Promise<void>
    >();
    expectTypeOf<Parameters<FormHandle['submitHandler']>[0]>().toEqualTypeOf<
      (values: WireRecord) => void | Promise<void>
    >();
    expectTypeOf<Parameters<TypedFormHandle<ArtifactShape>['submitHandler']>[0]>().toEqualTypeOf<
      (values: WireRecord) => void | Promise<void>
    >();
    expectTypeOf<FormHandle['getRowManifest']>().toEqualTypeOf<
      (options?: {
        readonly writableOnly?: boolean | undefined;
      }) => Readonly<Record<string, readonly string[]>>
    >();
    expectTypeOf<FormHandle['getRowIdentity']>().toEqualTypeOf<
      (options?: { readonly writableOnly?: boolean | undefined }) => SubmissionRowIdentity
    >();
    expectTypeOf<TypedFormHandle<ArtifactShape>['getRowIdentity']>().toEqualTypeOf<
      FormHandle['getRowIdentity']
    >();
    expectTypeOf<TypedFormHandle<ArtifactShape>['tryExportSubmission']>().toEqualTypeOf<
      FormHandle['tryExportSubmission']
    >();
    expectTypeOf<TypedFormHandle<ArtifactShape>['getRowManifest']>().toEqualTypeOf<
      FormHandle['getRowManifest']
    >();
  });

  it('delegates tryExportSubmission and getRowManifest({ writableOnly }) cleanly to the engine', async () => {
    const store = new FormStore(
      {
        compiled: ASSIGNED_SCHEMA,
        initialValues: {
          f_note: 'editable',
          f_readonly: 'server-owned',
          f_masked: 'secret',
          f_writable_rows: [{ f_item: 'w1' }, { f_item: 'w2' }],
          f_readonly_rows: [{ f_ro_item: 'r1' }],
        },
        idFactory: seededIdFactory('export-test'),
        rowManifest: {
          f_writable_rows: ['w-id-1', 'w-id-2'],
          f_readonly_rows: ['r-id-1'],
        },
        access: [
          { fieldId: 'f_note', access: 'read_write' },
          { fieldId: 'f_readonly', access: 'read_only' },
          { fieldId: 'f_masked', access: 'masked' },
          { fieldId: 'f_writable_rows', access: 'read_write' },
          { fieldId: 'f_item', access: 'read_write' },
          { fieldId: 'f_readonly_rows', access: 'read_only' },
          { fieldId: 'f_ro_item', access: 'read_only' },
        ],
      },
      'test',
    );
    const handle = store.handle();

    // Unfiltered manifest retains every reconciled assigned array for lossless draft persistence.
    expect(handle.getRowManifest()).toEqual({
      f_writable_rows: ['w-id-1', 'w-id-2'],
      f_readonly_rows: ['r-id-1'],
    });
    expect(handle.getRowManifest({ writableOnly: undefined })).toEqual({
      f_writable_rows: ['w-id-1', 'w-id-2'],
      f_readonly_rows: ['r-id-1'],
    });
    expect(handle.getRowManifest({ writableOnly: false })).toEqual({
      f_writable_rows: ['w-id-1', 'w-id-2'],
      f_readonly_rows: ['r-id-1'],
    });
    // Writable projection aligns 1:1 with the exported writable rows.
    expect(handle.getRowManifest({ writableOnly: true })).toEqual({
      f_writable_rows: ['w-id-1', 'w-id-2'],
    });

    const full = handle.tryExportSubmission();
    expect(full).toEqual({
      ok: true,
      values: {
        f_note: 'editable',
        f_readonly: 'server-owned',
        f_writable_rows: [{ f_item: 'w1' }, { f_item: 'w2' }],
        f_readonly_rows: [{ f_ro_item: 'r1' }],
      },
      rowManifest: {
        f_writable_rows: ['w-id-1', 'w-id-2'],
        f_readonly_rows: ['r-id-1'],
      },
      rowIdentity: {
        f_writable_rows: { mode: 'assigned', keys: ['w-id-1', 'w-id-2'] },
        f_readonly_rows: { mode: 'assigned', keys: ['r-id-1'] },
      },
      withheld: ['f_masked'],
    });

    const writable = handle.tryExportSubmission({ writableOnly: true });
    expect(writable).toEqual({
      ok: true,
      values: {
        f_note: 'editable',
        f_writable_rows: [{ f_item: 'w1' }, { f_item: 'w2' }],
      },
      rowManifest: {
        f_writable_rows: ['w-id-1', 'w-id-2'],
      },
      rowIdentity: {
        f_writable_rows: { mode: 'assigned', keys: ['w-id-1', 'w-id-2'] },
      },
      withheld: ['f_masked'],
    });

    // `handleSubmit` and `submitHandler` both deliver the narrowed `WireRecord`.
    const submitted: WireRecord[] = [];
    await handle.handleSubmit((values) => {
      submitted.push(values);
    });
    await handle.submitHandler((values) => {
      submitted.push(values);
    })();
    expect(submitted).toEqual([
      { f_note: 'editable', f_writable_rows: [{ f_item: 'w1' }, { f_item: 'w2' }] },
      { f_note: 'editable', f_writable_rows: [{ f_item: 'w1' }, { f_item: 'w2' }] },
    ]);
  });

  it('returns { ok: false, refusal } from tryExportSubmission instead of throwing when signature coverage is withheld', () => {
    const store = new FormStore(
      {
        compiled: HOOKS_SCHEMA,
        initialValues: { ...HOOKS_VALUES, f_signature: WITHHELD_SIGNATURE },
        access: HOOKS_ACCESS,
      },
      'test',
    );

    const outcome = store.handle().tryExportSubmission();
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.refusal.code).toBe('SIGNATURE_COVER_EXCLUDED');
      expect(outcome.refusal.path).toBe('$.values.f_signature');
    }
    expect(() => store.handle().exportSubmission()).toThrow(/SIGNATURE_COVER_EXCLUDED|covers/u);
  });
});

describe('export-aligned row identity on the handle', () => {
  const IDENTITY_SCHEMA: CompiledSchema = {
    schemaId: 'react_row_identity_fixture',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_people',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_person_name' },
        fields: [
          { fieldId: 'f_person_name', primitive: 'string', control: 'text' },
          { fieldId: 'f_person_note', primitive: 'string', control: 'text' },
        ],
      },
      {
        fieldId: 'f_owned',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [{ fieldId: 'f_owned_note', primitive: 'string', control: 'text' }],
      },
      {
        fieldId: 'f_server',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [{ fieldId: 'f_server_note', primitive: 'string', control: 'text' }],
      },
    ],
  };

  const IDENTITY_VALUES: Readonly<Record<string, WireValue>> = {
    f_people: [
      { f_person_name: 'ada', f_person_note: 'first' },
      { f_person_name: 'grace', f_person_note: 'second' },
    ],
    f_owned: [{ f_owned_note: 'a' }],
    f_server: [{ f_server_note: 'server' }],
  };

  const IDENTITY_ACCESS: readonly AccessEntry[] = [
    { fieldId: 'f_people', access: 'read_write' },
    { fieldId: 'f_person_name', access: 'read_write' },
    { fieldId: 'f_person_note', access: 'read_write' },
    { fieldId: 'f_owned', access: 'read_write' },
    { fieldId: 'f_owned_note', access: 'read_write' },
    { fieldId: 'f_server', access: 'read_only' },
    { fieldId: 'f_server_note', access: 'read_only' },
  ];

  function openIdentity(access: readonly AccessEntry[] = IDENTITY_ACCESS): FormStore {
    return new FormStore(
      {
        compiled: IDENTITY_SCHEMA,
        initialValues: IDENTITY_VALUES,
        access,
        idFactory: seededIdFactory('identity'),
        rowManifest: { f_owned: ['own-1'], f_server: ['srv-1'] },
      },
      'test',
    );
  }

  it('returns the identity of the rows the exported body carries, with rowManifest unchanged', () => {
    const handle = openIdentity().handle();
    const before = sealsPerformed();

    const full = handle.tryExportSubmission();
    if (!full.ok) throw new Error('the fixture record exports');
    expect(handle.getRowIdentity()).toEqual(full.rowIdentity);
    expect(handle.getRowIdentity({ writableOnly: false })).toEqual(full.rowIdentity);
    expect(full.rowIdentity).toEqual({
      f_people: {
        mode: 'natural',
        rows: [
          { kind: 'key', rowKey: 'ada' },
          { kind: 'key', rowKey: 'grace' },
        ],
      },
      f_owned: { mode: 'assigned', keys: ['own-1'] },
      f_server: { mode: 'assigned', keys: ['srv-1'] },
    });
    expect(handle.getRowManifest()).toEqual({ f_owned: ['own-1'], f_server: ['srv-1'] });

    const writable = handle.tryExportSubmission({ writableOnly: true });
    if (!writable.ok) throw new Error('the fixture record exports');
    expect(handle.getRowIdentity({ writableOnly: true })).toEqual(writable.rowIdentity);
    expect(writable.rowIdentity).toEqual({
      f_people: {
        mode: 'natural',
        rows: [
          { kind: 'key', rowKey: 'ada' },
          { kind: 'key', rowKey: 'grace' },
        ],
      },
      f_owned: { mode: 'assigned', keys: ['own-1'] },
    });
    expect(handle.getRowManifest({ writableOnly: true })).toEqual({ f_owned: ['own-1'] });
    expect(sealsPerformed() - before).toBe(0);
  });

  it('states a natural-key column the policy withholds as withheld, never as its keys', () => {
    const access = IDENTITY_ACCESS.map((entry) =>
      entry.fieldId === 'f_person_name'
        ? ({ fieldId: entry.fieldId, access: 'hidden' } as const)
        : entry,
    );
    const handle = openIdentity(access).handle();

    const identity = handle.getRowIdentity();
    expect(identity).toEqual({
      f_people: {
        mode: 'natural',
        rows: [{ kind: 'withheld' }, { kind: 'withheld' }],
      },
      f_owned: { mode: 'assigned', keys: ['own-1'] },
      f_server: { mode: 'assigned', keys: ['srv-1'] },
    });
    // The `[ACCESS-1.3.4]` collapse: the map names the rows and states no key it may not quote.
    expect(canonicalizeRestricted(identity)).not.toContain('ada');
    expect(canonicalizeRestricted(identity)).not.toContain('grace');

    const exported = handle.tryExportSubmission();
    if (!exported.ok) throw new Error('the fixture record exports');
    expect(exported.withheld).toEqual(['f_person_name']);
    expect(exported.rowIdentity).toEqual(identity);
  });

  it('reports a redacted member the payload never carried with the row it was stated for', () => {
    const store = new FormStore(
      {
        compiled: IDENTITY_SCHEMA,
        // Row `ada` carries no note at all; the host still states that the whole member is
        // redacted for that row, so the refusal to carry it is part of the exported answer.
        initialValues: {
          f_people: [{ f_person_name: 'ada' }, { f_person_name: 'grace', f_person_note: 'b' }],
          f_owned: [{ f_owned_note: 'a' }],
          f_server: [{ f_server_note: 'server' }],
        },
        access: IDENTITY_ACCESS,
        redacted: [{ fieldId: 'f_person_note', rowKey: 'ada' }],
        idFactory: seededIdFactory('identity'),
        rowManifest: { f_owned: ['own-1'], f_server: ['srv-1'] },
      },
      'test',
    );
    const handle = store.handle();

    const exported = handle.tryExportSubmission();
    if (!exported.ok) throw new Error('the fixture record exports');
    expect(exported.withheld).toEqual([fieldKey({ fieldId: 'f_person_note', rowKey: 'ada' })]);
    expect(exported.rowIdentity['f_people']).toEqual({
      mode: 'natural',
      rows: [
        { kind: 'key', rowKey: 'ada' },
        { kind: 'key', rowKey: 'grace' },
      ],
    });
    expect(handle.getRowIdentity()).toEqual(exported.rowIdentity);
  });
});
