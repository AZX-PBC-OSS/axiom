import { createEngine } from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { describe, expect, it, vi } from 'vitest';
import { fieldFacts } from '../store/fields.js';
import { bindingErrors } from '../store/errors.js';
import { createSubmissionLifecycle, failingBindingsOf } from '../store/submit.js';
import type { SubmissionAttempt } from '../store/submit.js';

/**
 * The submission state machine, and the bindings a refused submit reveals.
 *
 * The store keeps the submission itself; what these protect is the bookkeeping around it: one
 * attempt for overlapping callers, counters whose reset is deliberate, a refusal sequence a live
 * region can key on, and the engine read that names the controls a failure touches.
 */

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_name', primitive: 'string', control: 'text' },
  { fieldId: 'f_extra', primitive: 'string', control: 'text' },
  {
    fieldId: 'f_items',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_item_key' },
    fields: [
      { fieldId: 'f_item_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_item_qty', primitive: 'integer', control: 'integer' },
    ],
  },
];

const RULES: readonly CompiledRule[] = [
  {
    ruleId: 'r_name_required',
    kind: 'required',
    scope: 'field',
    fieldId: 'f_name',
    evaluateOn: 'client',
    expr: { kind: 'literal', domain: 'boolean', value: true },
  },
  {
    ruleId: 'r_extra_hidden',
    kind: 'visible',
    scope: 'field',
    fieldId: 'f_extra',
    evaluateOn: 'client',
    expr: { kind: 'literal', domain: 'boolean', value: false },
  },
  {
    ruleId: 'r_extra_never',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_extra',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.extra',
    expr: { kind: 'literal', domain: 'boolean', value: false },
  },
  {
    ruleId: 'r_item_qty',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_items',
    targetFieldId: 'f_item_qty',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.item_qty',
    expr: {
      kind: 'compare',
      op: '>=',
      args: [
        { kind: 'path', path: '$it.f_item_qty' },
        { kind: 'literal', domain: 'integer', value: 1 },
      ],
    },
  },
];

const SCHEMA: CompiledSchema = {
  schemaId: 'react_submission_lifecycle',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
  rules: RULES,
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_name', access: 'read_write' },
  { fieldId: 'f_extra', access: 'read_write' },
  { fieldId: 'f_items', access: 'read_write' },
  { fieldId: 'f_item_key', access: 'read_write' },
  { fieldId: 'f_item_qty', access: 'read_write' },
];

/** A record missing its required name and holding one row the item rule rejects. */
const VALUES: Readonly<Record<string, WireValue>> = {
  f_items: [
    { f_item_key: 'a', f_item_qty: 0 },
    { f_item_key: 'b', f_item_qty: 2 },
  ],
};

describe('submission lifecycle', () => {
  it('hands an overlapping caller the attempt in flight and starts a new one once it settles', async () => {
    const lifecycle = createSubmissionLifecycle();
    let release = (): void => {};
    const run = vi.fn(
      (_attempt: SubmissionAttempt) =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );

    const first = lifecycle.runShared(run);
    const second = lifecycle.runShared(run);
    // One attempt: the second caller is answered by the call already running, not by its own.
    expect(second).toBe(first);
    expect(run).toHaveBeenCalledTimes(1);

    release();
    await first;

    const next = vi.fn(async (_attempt: SubmissionAttempt) => undefined);
    await lifecycle.runShared(next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('settles a synchronous re-entrant call immediately without rerunning', async () => {
    const lifecycle = createSubmissionLifecycle();
    let calls = 0;
    let nestedSettled = false;

    await lifecycle.runShared(async (attempt) => {
      calls += 1;
      attempt.begin();
      await lifecycle.runShared(async () => {
        calls += 1;
      });
      nestedSettled = true;
      attempt.succeed();
      attempt.finish();
    });

    expect(nestedSettled).toBe(true);
    expect(calls).toBe(1);
    expect(lifecycle.state()).toMatchObject({
      submitCount: 1,
      isSubmitting: false,
      submitSucceeded: true,
    });
  });

  it('starts a fresh attempt when reset is called synchronously inside run', async () => {
    const lifecycle = createSubmissionLifecycle();
    let nestedRuns = 0;
    let outerActiveAfterReset = true;

    await lifecycle.runShared(async (outer) => {
      outer.begin();
      lifecycle.reset();
      outerActiveAfterReset = outer.isActive();
      await lifecycle.runShared(async (inner) => {
        nestedRuns += 1;
        inner.begin();
        inner.succeed();
        inner.finish();
      });
      // Late transitions on the invalidated outer attempt are ignored.
      outer.refuse();
      outer.finish();
    });

    expect(outerActiveAfterReset).toBe(false);
    expect(nestedRuns).toBe(1);
    expect(lifecycle.state()).toEqual({
      submitCount: 1,
      isSubmitting: false,
      submitSucceeded: true,
      verdictStated: false,
      verdictSequence: 0,
    });
  });

  it('inactivates the attempt on finish and allows a fresh submission before the outer promise settles', async () => {
    const lifecycle = createSubmissionLifecycle();
    let releaseOuter = (): void => {};
    let outerAttempt: SubmissionAttempt | undefined;
    let activeAfterFinish = true;
    let stateAfterStaleCalls: ReturnType<typeof lifecycle.state> | undefined;
    let syncFollowUpRuns = 0;
    let syncFollowUp: Promise<void> | undefined;

    // Synchronously finishing inside run clears both `inFlight` and `invokingGeneration`, so
    // further transitions on the finished attempt are no-ops and a follow-up `runShared` starts a
    // brand-new attempt rather than returning `Promise.resolve()` or the finished promise.
    const first = lifecycle.runShared((attempt) => {
      outerAttempt = attempt;
      attempt.begin();
      attempt.refuse();
      attempt.finish();
      activeAfterFinish = attempt.isActive();

      // Every transition on a finished attempt is a no-op.
      attempt.begin();
      attempt.refuse();
      attempt.clearVerdict();
      attempt.succeed();
      attempt.finish();
      stateAfterStaleCalls = lifecycle.state();

      syncFollowUp = lifecycle.runShared((next) => {
        syncFollowUpRuns += 1;
        next.begin();
        next.clearVerdict();
        next.succeed();
        next.finish();
        return Promise.resolve();
      });

      return new Promise<void>((resolve) => {
        releaseOuter = resolve;
      });
    });

    expect(activeAfterFinish).toBe(false);
    expect(outerAttempt?.isActive()).toBe(false);
    expect(stateAfterStaleCalls).toEqual({
      submitCount: 1,
      isSubmitting: false,
      submitSucceeded: false,
      verdictStated: true,
      verdictSequence: 1,
    });
    expect(syncFollowUp).toBeDefined();
    expect(syncFollowUp).not.toBe(first);
    expect(syncFollowUpRuns).toBe(1);
    await syncFollowUp;
    expect(lifecycle.state()).toEqual({
      submitCount: 2,
      isSubmitting: false,
      submitSucceeded: true,
      verdictStated: false,
      verdictSequence: 1,
    });

    // Finishing after an await also releases the slot before the outer runner resolves.
    let releaseAsyncOuter = (): void => {};
    let releaseFollowUp = (): void => {};
    let notifyAsyncOuterFinished = (): void => {};
    const asyncOuterFinished = new Promise<void>((resolve) => {
      notifyAsyncOuterFinished = resolve;
    });
    const asyncOuter = lifecycle.runShared(async (attempt) => {
      attempt.begin();
      await Promise.resolve();
      attempt.finish();
      expect(attempt.isActive()).toBe(false);
      notifyAsyncOuterFinished();
      await new Promise<void>((resolve) => {
        releaseAsyncOuter = resolve;
      });
    });

    await asyncOuterFinished;
    const followUp = lifecycle.runShared(async (attempt) => {
      attempt.begin();
      await new Promise<void>((resolve) => {
        releaseFollowUp = resolve;
      });
      attempt.succeed();
      attempt.finish();
    });
    expect(followUp).not.toBe(asyncOuter);
    expect(lifecycle.state()).toMatchObject({
      submitCount: 4,
      isSubmitting: true,
      submitSucceeded: false,
    });

    releaseOuter();
    releaseAsyncOuter();
    await first;
    await asyncOuter;
    // Settling the already-finished outer promises must not clear the newer in-flight attempt.
    expect(lifecycle.state()).toMatchObject({
      submitCount: 4,
      isSubmitting: true,
      submitSucceeded: false,
    });

    releaseFollowUp();
    await followUp;
    expect(lifecycle.state()).toMatchObject({
      submitCount: 4,
      isSubmitting: false,
      submitSucceeded: true,
    });
  });

  it('releases the in-flight attempt when it rejects or throws synchronously', async () => {
    const lifecycle = createSubmissionLifecycle();
    const refused = lifecycle.runShared(async () => {
      throw new Error('the handler refused');
    });

    await expect(refused).rejects.toThrow('the handler refused');

    // A synchronous throw releases the slot too, so subsequent submissions are never wedged.
    const syncThrown = lifecycle.runShared(() => {
      throw new Error('synchronous failure');
    });
    await expect(syncThrown).rejects.toThrow('synchronous failure');

    // A rejection is an ended attempt: the next call posts its own rather than returning the
    // promise that already failed.
    const next = vi.fn(async () => undefined);
    await lifecycle.runShared(next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('invalidates an in-flight attempt on reset and ignores its stale transitions', async () => {
    const lifecycle = createSubmissionLifecycle();
    let releaseFirst = (): void => {};
    let firstAttempt: SubmissionAttempt | undefined;

    const first = lifecycle.runShared((attempt) => {
      firstAttempt = attempt;
      attempt.begin();
      return new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
    });

    expect(firstAttempt?.isActive()).toBe(true);
    expect(lifecycle.state().isSubmitting).toBe(true);

    lifecycle.reset();

    expect(firstAttempt?.isActive()).toBe(false);
    expect(lifecycle.state()).toEqual({
      submitCount: 0,
      isSubmitting: false,
      submitSucceeded: false,
      verdictStated: false,
      verdictSequence: 0,
    });

    // Stale transitions on the invalidated attempt are no-ops.
    firstAttempt?.begin();
    firstAttempt?.refuse();
    firstAttempt?.succeed();
    firstAttempt?.finish();
    expect(lifecycle.state()).toEqual({
      submitCount: 0,
      isSubmitting: false,
      submitSucceeded: false,
      verdictStated: false,
      verdictSequence: 0,
    });

    // A post-reset run starts immediately rather than sharing the stale promise.
    let releaseSecond = (): void => {};
    const second = lifecycle.runShared((attempt) => {
      attempt.begin();
      return new Promise<void>((resolve) => {
        releaseSecond = resolve;
      });
    });
    expect(second).not.toBe(first);
    expect(lifecycle.state().isSubmitting).toBe(true);

    releaseFirst();
    await first;
    // Settling the first promise neither clears the second attempt nor marks it complete.
    expect(lifecycle.state()).toMatchObject({
      submitCount: 1,
      isSubmitting: true,
      submitSucceeded: false,
    });

    releaseSecond();
    await second;
  });

  it('abandons an in-flight attempt and returns false when idle', async () => {
    const lifecycle = createSubmissionLifecycle();
    expect(lifecycle.abandon()).toBe(false);

    let release = (): void => {};
    let captured: SubmissionAttempt | undefined;
    const pending = lifecycle.runShared((attempt) => {
      captured = attempt;
      attempt.begin();
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    });

    expect(lifecycle.abandon()).toBe(true);
    expect(lifecycle.abandon()).toBe(false);
    expect(captured?.isActive()).toBe(false);
    expect(lifecycle.state()).toMatchObject({
      submitCount: 1,
      isSubmitting: false,
      submitSucceeded: false,
    });

    // Stale transitions after abandon are ignored.
    captured?.succeed();
    captured?.refuse();
    release();
    await pending;
    expect(lifecycle.state()).toMatchObject({
      submitCount: 1,
      isSubmitting: false,
      submitSucceeded: false,
      verdictStated: false,
      verdictSequence: 0,
    });

    // A fresh attempt can run after abandon.
    const next = vi.fn(async (attempt: SubmissionAttempt) => {
      attempt.begin();
      attempt.succeed();
      attempt.finish();
    });
    await lifecycle.runShared(next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(lifecycle.state()).toMatchObject({
      submitCount: 2,
      isSubmitting: false,
      submitSucceeded: true,
    });
  });

  it('resets the record-scoped facts and keeps both sequences counting', async () => {
    const lifecycle = createSubmissionLifecycle();
    await lifecycle.runShared(async (attempt) => {
      attempt.begin();
      attempt.refuse();
      expect(lifecycle.state()).toEqual({
        submitCount: 1,
        isSubmitting: true,
        submitSucceeded: false,
        verdictStated: true,
        verdictSequence: 1,
      });
      attempt.finish();
    });
    expect(lifecycle.claimVerdictAnnouncement(1)).toBe(true);

    lifecycle.reset();

    expect(lifecycle.state()).toEqual({
      submitCount: 0,
      isSubmitting: false,
      submitSucceeded: false,
      verdictStated: false,
      verdictSequence: 1,
    });
    // The sequence a live region already announced is spent, so the next refusal of the new
    // record is a fresh number rather than a replay.
    expect(lifecycle.claimVerdictAnnouncement(1)).toBe(false);
    await lifecycle.runShared(async (attempt) => {
      attempt.begin();
      attempt.refuse();
      attempt.finish();
    });
    expect(lifecycle.state().verdictSequence).toBe(2);
    expect(lifecycle.claimVerdictAnnouncement(2)).toBe(true);
  });

  it('answers the last attempt, clearing a settled success when the next one begins', async () => {
    const lifecycle = createSubmissionLifecycle();
    await lifecycle.runShared(async (attempt) => {
      attempt.begin();
      attempt.succeed();
      expect(lifecycle.state()).toMatchObject({ isSubmitting: true, submitSucceeded: true });
      attempt.finish();
    });
    expect(lifecycle.state()).toMatchObject({ isSubmitting: false, submitSucceeded: true });

    await lifecycle.runShared(async (attempt) => {
      attempt.begin();
      expect(lifecycle.state()).toMatchObject({
        submitCount: 2,
        isSubmitting: true,
        submitSucceeded: false,
      });
      attempt.finish();
    });
  });

  it('claims each monotonic sequence once and refuses one it cannot key on', () => {
    const lifecycle = createSubmissionLifecycle();
    expect(lifecycle.claimVerdictAnnouncement(0)).toBe(false);
    expect(lifecycle.claimVerdictAnnouncement(-1)).toBe(false);
    expect(lifecycle.claimVerdictAnnouncement(1.5)).toBe(false);
    expect(lifecycle.claimVerdictAnnouncement(Number.NaN)).toBe(false);
    expect(lifecycle.claimVerdictAnnouncement(Number.POSITIVE_INFINITY)).toBe(false);
    expect(lifecycle.claimVerdictAnnouncement(2)).toBe(true);
    expect(lifecycle.claimVerdictAnnouncement(2)).toBe(false);
    expect(lifecycle.claimVerdictAnnouncement(1)).toBe(false);
    expect(lifecycle.claimVerdictAnnouncement(3)).toBe(true);
    expect(lifecycle.claimVerdictAnnouncement(Number.MAX_SAFE_INTEGER + 1)).toBe(false);
    expect(lifecycle.claimVerdictAnnouncement(Number.MAX_SAFE_INTEGER)).toBe(true);
    expect(lifecycle.claimVerdictAnnouncement(Number.MAX_SAFE_INTEGER)).toBe(false);
  });

  it('keeps the state identity when clearing states nothing', async () => {
    const lifecycle = createSubmissionLifecycle();
    const untouched = lifecycle.state();
    // Every user edit clears an absent verdict, and the summary cache keys on this record: a
    // clear that changes nothing must not look like a transition.
    lifecycle.clearVerdict();
    expect(lifecycle.state()).toBe(untouched);

    await lifecycle.runShared(async (attempt) => {
      attempt.begin();
      attempt.refuse();
      attempt.finish();
    });
    const stated = lifecycle.state();
    lifecycle.clearVerdict();
    expect(lifecycle.state()).not.toBe(stated);
    expect(lifecycle.state()).toEqual({ ...stated, verdictStated: false });
  });

  it('names the visible scalar and row bindings a refused submit would reveal', () => {
    const engine = createEngine(SCHEMA, { input: { values: VALUES, access: ACCESS } });
    // The hidden binding holds a decided failure and is still not a reveal target: only a
    // failure the user can see and repair is a control the submit marks visited.
    expect(engine.getField('f_extra').visible).toBe(false);
    expect(bindingErrors(engine.getField('f_extra')).invalid).toBe(true);

    // Read from the engine's committed state alone: a binding whose props the submit is about
    // is not derived here, so the publish that follows still sees it change.
    expect(failingBindingsOf(engine, fieldFacts(FIELDS))).toEqual([
      { fieldId: 'f_name' },
      { fieldId: 'f_item_qty', rowKey: 'a' },
    ]);
  });
});
