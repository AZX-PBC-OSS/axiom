import { createEngine } from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  FieldRef,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';
import type { SessionEngine } from '../session-engine.js';
import { sessionSourceOf } from '../session-source.js';
import { bindingKey } from '../store/bindings.js';
import { bindingErrors } from '../store/errors.js';
import { fieldFacts } from '../store/fields.js';
import type { FieldFacts } from '../store/fields.js';
import {
  DEFAULT_POLICY,
  createVisibilityMemo,
  errorKey,
  reconcileReveal,
} from '../store/visibility.js';
import type { VisibilityMemo } from '../store/visibility.js';
import { SessionView, heldValuesOf } from '../store/view.js';

/**
 * The visibility answer of one binding is shared while its facts hold, and the failures a user
 * has already painted are reconciled against committed state rather than dropped.
 *
 * Both halves guard the same cost: a publish that moved an unrelated binding must not replace the
 * props of this one, and a sentence a user has seen must not flicker away because an operand they
 * supplied was cleared again.
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_min', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_max', primitive: 'integer', control: 'integer' },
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
    ruleId: 'r_min_within_max',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_min',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.min_within_max',
    // The minimum must not exceed the maximum, treating an absent ceiling as the floor zero: the
    // rule still fails when the operand is cleared, which is the state a sticky reveal exists for.
    expr: {
      kind: 'compare',
      op: '<=',
      args: [
        path('f_min'),
        {
          kind: 'coalesce',
          args: [path('f_max'), { kind: 'literal', domain: 'integer', value: 0 }],
        },
      ],
    },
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
  schemaId: 'react_visibility_memo',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
  rules: RULES,
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_min', access: 'read_write' },
  { fieldId: 'f_max', access: 'read_write' },
  { fieldId: 'f_items', access: 'read_write' },
  { fieldId: 'f_item_key', access: 'read_write' },
  { fieldId: 'f_item_qty', access: 'read_write' },
];

/** A record whose comparison fails and whose first row the item rule rejects. */
const VALUES: Readonly<Record<string, WireValue>> = {
  f_min: 5,
  f_max: 1,
  f_items: [
    { f_item_key: 'a', f_item_qty: 0 },
    { f_item_key: 'b', f_item_qty: 2 },
  ],
};

interface Open {
  readonly engine: SessionEngine;
  readonly facts: ReadonlyMap<string, FieldFacts>;
  readonly view: SessionView;
  readonly memo: VisibilityMemo;
}

/**
 * One session opened over the fixture: its engine, the artifact's facts, and the view and memo a
 * store would open beside them. The answered predicate is the view's own, as in production.
 */
function open(): Open {
  const facts = fieldFacts(SCHEMA.fields);
  const view = new SessionView();
  const memo = createVisibilityMemo({
    facts,
    ruleReads: sessionSourceOf({ compiled: SCHEMA }).ruleReads,
    isAnswered: (key) => view.isAnswered(key),
  });
  const engine = createEngine(SCHEMA, { input: { values: VALUES, access: ACCESS } });
  const form = engine.getFormState();
  view.capture(form, heldValuesOf(engine.values(), form, facts));
  return { engine, facts, view, memo };
}

/** The identity of the one blocking failure a binding states, as the reveal history keys it. */
function failureKeyOf(engine: SessionEngine, fieldId: string, rowKey?: string | number): string {
  const error = bindingErrors(engine.getField(fieldId, rowKey)).errors.find(
    (candidate) => candidate.blocking,
  );
  if (error === undefined) throw new Error(`${fieldId} states no blocking failure`);
  return errorKey(error);
}

describe('visibility memo', () => {
  it('reuses one answer while the state, the painted failures and the missing operands hold', () => {
    const { engine, memo } = open();
    const state = engine.getField('f_min');
    const revealed: ReadonlySet<string> = new Set<string>();

    const answer = memo.read(engine, state, 'f_min', undefined, revealed);

    expect(memo.read(engine, state, 'f_min', undefined, revealed)).toBe(answer);
  });

  it('states the operands the user has not supplied, and shares them while they hold', () => {
    const { engine, memo, view } = open();
    // Clearing the ceiling leaves the rule failing against the floor zero with an operand the
    // user has not supplied, which is what makes the answer incomplete rather than decided.
    engine.removeValue({ fieldId: 'f_max' }, 'user');
    const state = engine.getField('f_min');

    const first = memo.read(engine, state, 'f_min', undefined, new Set<string>());
    expect([...first.incompleteRules]).toEqual(['r_min_within_max']);
    expect(memo.read(engine, state, 'f_min', undefined, first.revealedErrors)).toBe(first);

    // A gained paint is a new answer that keeps the operand set its members share.
    const painted: ReadonlySet<string> = new Set([
      'validate:r_min_within_max:validate.min_within_max',
    ]);
    const second = memo.read(engine, state, 'f_min', undefined, painted);
    expect(second).not.toBe(first);
    expect(second.incompleteRules).toBe(first.incompleteRules);
    expect(second.revealedErrors).toBe(painted);

    // Supplying the operand completes the rule, so the answer and its set both move on.
    view.markTouched(bindingKey('f_max', undefined), { fieldId: 'f_max' });
    const third = memo.read(engine, state, 'f_min', undefined, painted);
    expect(third).not.toBe(second);
    expect(third.incompleteRules.size).toBe(0);
  });

  it('re-derives the binding whose key is dropped and every binding on a clear', () => {
    const { engine, memo } = open();
    const revealed: ReadonlySet<string> = new Set<string>();
    const min = engine.getField('f_min');
    const max = engine.getField('f_max');

    const minAnswer = memo.read(engine, min, 'f_min', undefined, revealed);
    const maxAnswer = memo.read(engine, max, 'f_max', undefined, revealed);

    memo.delete(bindingKey('f_min', undefined));
    expect(memo.read(engine, min, 'f_min', undefined, revealed)).not.toBe(minAnswer);
    // A rename or a removal invalidates one address, not the session's whole answer.
    expect(memo.read(engine, max, 'f_max', undefined, revealed)).toBe(maxAnswer);

    memo.clear();
    expect(memo.read(engine, min, 'f_min', undefined, revealed)).not.toBe(minAnswer);
    expect(memo.read(engine, max, 'f_max', undefined, revealed)).not.toBe(maxAnswer);
  });
});

describe('reveal reconciliation', () => {
  it('keeps a painted failure while its operand is cleared and drops it once it is corrected', () => {
    const { engine, view, memo } = open();
    const ref: FieldRef = { fieldId: 'f_min' };
    const key = bindingKey(ref.fieldId, ref.rowKey);
    const failure = failureKeyOf(engine, ref.fieldId);
    view.markTouched(key, ref);
    view.setRevealed(ref, new Set([failure]));

    // The ceiling is cleared, so the failure is now incomplete rather than decided: a sentence
    // the user already saw must not flicker out around their next keystroke.
    engine.removeValue({ fieldId: 'f_max' }, 'user');
    reconcileReveal({
      engine,
      memo,
      reveal: view,
      policy: DEFAULT_POLICY,
      submitted: false,
      submitting: false,
    });
    expect(view.revealedOf(key).has(failure)).toBe(true);

    // The same incomplete failure is not something a binding without that history may start
    // painting: the policy waits for the operand the user has not supplied.
    view.setRevealed(ref, new Set());
    reconcileReveal({
      engine,
      memo,
      reveal: view,
      policy: DEFAULT_POLICY,
      submitted: false,
      submitting: false,
    });
    expect(view.revealedOf(key).size).toBe(0);

    // Correcting the failure removes its key, so a later, different failure is judged fresh.
    engine.setValue({ fieldId: 'f_min' }, 0, 'user');
    reconcileReveal({
      engine,
      memo,
      reveal: view,
      policy: DEFAULT_POLICY,
      submitted: false,
      submitting: false,
    });
    expect(view.revealedOf(key).size).toBe(0);
  });

  it('clears the painted failures of a row committed state no longer addresses', () => {
    const { engine, view, memo } = open();
    const ref: FieldRef = { fieldId: 'f_item_qty', rowKey: 'a' };
    const key = bindingKey(ref.fieldId, ref.rowKey);
    const failure = failureKeyOf(engine, ref.fieldId, ref.rowKey);
    view.markTouched(key, ref);
    view.setRevealed(ref, new Set([failure]));

    engine.batch([{ kind: 'removeRow', fieldId: 'f_items', rowKey: 'a', origin: 'user' }]);
    // The read this reconciliation needs has no answer for the removed row, which is exactly
    // why the entry is cleared instead of the reconciliation failing on a row that is gone.
    expect(() => engine.getField(ref.fieldId, ref.rowKey)).toThrow();
    reconcileReveal({
      engine,
      memo,
      reveal: view,
      policy: DEFAULT_POLICY,
      submitted: false,
      submitting: false,
    });
    expect(view.revealedOf(key).size).toBe(0);
  });

  it('leaves the paint lists alone under a policy that holds no history', () => {
    const { engine, view, memo } = open();
    const ref: FieldRef = { fieldId: 'f_min' };
    const key = bindingKey(ref.fieldId, ref.rowKey);
    view.setRevealed(ref, new Set(['painted']));
    engine.setValue({ fieldId: 'f_min' }, 0, 'user');

    reconcileReveal({
      engine,
      memo,
      reveal: view,
      policy: 'always',
      submitted: true,
      submitting: false,
    });

    expect(view.revealedOf(key)).toEqual(new Set(['painted']));
  });
});
