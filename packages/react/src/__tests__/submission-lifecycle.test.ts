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
      () =>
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

    const next = vi.fn(async () => undefined);
    await lifecycle.runShared(next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('releases the in-flight attempt when it rejects', async () => {
    const lifecycle = createSubmissionLifecycle();
    const refused = lifecycle.runShared(async () => {
      throw new Error('the handler refused');
    });

    await expect(refused).rejects.toThrow('the handler refused');

    // A rejection is an ended attempt: the next call posts its own rather than returning the
    // promise that already failed.
    const next = vi.fn(async () => undefined);
    await lifecycle.runShared(next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('resets the record-scoped facts and keeps both sequences counting', () => {
    const lifecycle = createSubmissionLifecycle();
    lifecycle.begin();
    lifecycle.refuse();
    expect(lifecycle.state()).toEqual({
      submitCount: 1,
      isSubmitting: true,
      submitSucceeded: false,
      verdictStated: true,
      verdictSequence: 1,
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
    lifecycle.refuse();
    expect(lifecycle.state().verdictSequence).toBe(2);
    expect(lifecycle.claimVerdictAnnouncement(2)).toBe(true);
  });

  it('answers the last attempt, clearing a settled success when the next one begins', () => {
    const lifecycle = createSubmissionLifecycle();
    lifecycle.begin();
    lifecycle.succeed();
    expect(lifecycle.state()).toMatchObject({ isSubmitting: true, submitSucceeded: true });

    lifecycle.finish();
    expect(lifecycle.state()).toMatchObject({ isSubmitting: false, submitSucceeded: true });

    lifecycle.begin();
    expect(lifecycle.state()).toMatchObject({
      submitCount: 2,
      isSubmitting: true,
      submitSucceeded: false,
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

  it('keeps the state identity when clearing states nothing', () => {
    const lifecycle = createSubmissionLifecycle();
    const untouched = lifecycle.state();
    // Every user edit clears an absent verdict, and the summary cache keys on this record: a
    // clear that changes nothing must not look like a transition.
    lifecycle.clearVerdict();
    expect(lifecycle.state()).toBe(untouched);

    lifecycle.refuse();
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
