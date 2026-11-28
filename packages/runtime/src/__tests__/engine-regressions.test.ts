import { describe, expect, it } from 'vitest';
import { canonicalizeRestricted, createEngine, evaluate } from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  Engine,
} from '@azx-pbc/axiom-runtime';

/**
 * Four defects of the stateful session, each pinned to the contract it broke: a container write
 * seeds every rule its value contains (`[ENGINE-3.1.4]`), a hydrate refusal is a tagged outcome
 * rather than a throw (`[ENGINE-2.1.10]`), a removed row's listener is released
 * (`[ENGINE-5.1.2]`), a delivered form state is frozen (`[ENGINE-7.1.6]`), and an unchanged
 * environment changes nothing (`[ENGINE-4.1.2]`).
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const compare = (op: '>=', left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op,
  args: [left, right],
});

const OPEN: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };

function schema(fields: readonly CompiledField[], rules: readonly CompiledRule[]): CompiledSchema {
  return { schemaId: 'test_engine_regressions', schemaVersion: 1, exprVersion: 1, fields, rules };
}

const RECORD_FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_rec',
    primitive: 'record',
    fields: [
      { fieldId: 'm_a', primitive: 'integer', control: 'integer' },
      {
        fieldId: 'm_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'r_id' },
        fields: [
          { fieldId: 'r_id', primitive: 'string', control: 'text' },
          { fieldId: 'r_qty', primitive: 'integer', control: 'integer' },
        ],
      },
    ],
  },
];

/** A blocking item check: every row's quantity must be non-negative. */
const RECORD_RULES: readonly CompiledRule[] = [
  {
    ruleId: 'r_qty_ok',
    kind: 'validate',
    scope: 'item',
    fieldId: 'm_rows',
    targetFieldId: 'r_qty',
    evaluateOn: 'client',
    messageKey: 'validate.qty',
    expr: compare('>=', path('$it.r_qty'), integer(0)),
  },
];

const ROW_FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_a', primitive: 'integer', control: 'integer' },
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_id' },
    fields: [
      { fieldId: 'f_id', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    ],
  },
];

const SIMPLE_FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_a', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_b', primitive: 'integer', control: 'integer' },
];

describe('a container write seeds the rules its value contains', () => {
  it('evaluates the item rule a written record holds, matching a stateless evaluation', () => {
    const compiled = schema(RECORD_FIELDS, RECORD_RULES);
    const session = createEngine(compiled, {
      input: { values: { f_rec: { m_a: 0, m_rows: [{ r_id: 'a', r_qty: 1 }] } }, overlay: OPEN },
      ports: {},
    });
    expect(session.report().status).toBe('PASS');

    // A record control writes its whole value: the row quantity becomes negative. The value
    // written to `f_rec` contains `m_rows[0].r_qty`, so the item rule reading it is stale.
    const outcome = session.setValue(
      { fieldId: 'f_rec' },
      { m_a: 0, m_rows: [{ r_id: 'a', r_qty: -5 }] },
      'user',
    );
    expect(outcome.outcome).toBe('committed');

    // The rule was actually re-evaluated in the pass, not merely retained as it stood.
    expect(session.lastPass().ruleEvaluations['r_qty_ok']).toBeGreaterThan(0);
    expect(session.report().status).toBe('FAIL');

    const stateless = evaluate(compiled, { values: session.values(), overlay: OPEN }, {});
    expect(stateless.status).toBe('FAIL');
    expect(session.report().reportHash).toBe(stateless.reportHash);
    expect(canonicalizeRestricted(session.report())).toBe(canonicalizeRestricted(stateless));
  });
});

const HYDRATE_FIELDS: readonly CompiledField[] = ROW_FIELDS;

function hydrateSession(): Engine {
  return createEngine(schema(HYDRATE_FIELDS, []), {
    input: { values: { f_a: 1, f_rows: [{ f_id: 'r0', f_qty: 1 }] }, overlay: OPEN },
    ports: {},
  });
}

/** The payloads the record boundary refuses, each with the path the refusal names. */
const REFUSED_PAYLOADS: readonly {
  readonly label: string;
  readonly payload: unknown;
  readonly path: string;
}[] = [
  { label: 'undeclared field', payload: { f_a: 1, f_nope: 2 }, path: '$.values.f_nope' },
  { label: 'wrong primitive', payload: { f_a: 'one' }, path: '$.values.f_a' },
  {
    label: 'undeclared row member',
    payload: { f_rows: [{ f_id: 'x', f_qty: 1, f_extra: 3 }] },
    path: '$.values.f_rows[0]',
  },
  { label: 'a non-record payload', payload: null, path: '$.values' },
];

describe('a hydrate the record boundary refuses is a tagged outcome', () => {
  it.each(REFUSED_PAYLOADS)(
    'refuses $label without throwing and leaves the session alone',
    (entry) => {
      const session = hydrateSession();
      const valuesBefore = canonicalizeRestricted(session.values());
      const reportBefore = session.report().reportHash;
      const passBefore = canonicalizeRestricted(session.lastPass());

      // `[ENGINE-2.1.10]`: every operation returns patches or a tagged `refused` outcome; invalid
      // stored data is not a programmer error, so it does not throw.
      expect(session.hydrate(entry.payload)).toEqual({
        outcome: 'refused',
        code: 'INVALID_VALUE',
        path: entry.path,
      });

      expect(canonicalizeRestricted(session.values())).toBe(valuesBefore);
      expect(session.report().reportHash).toBe(reportBefore);
      expect(canonicalizeRestricted(session.lastPass())).toBe(passBefore);
    },
  );
});

describe('a removed row releases its subscription', () => {
  it('does not fire the removed binding when a later row reuses its key', () => {
    const session = createEngine(schema(ROW_FIELDS, []), {
      input: {
        values: {
          f_a: 1,
          f_rows: [
            { f_id: 'r0', f_qty: 1 },
            { f_id: 'r1', f_qty: 2 },
          ],
        },
        overlay: OPEN,
      },
      ports: {},
    });
    let heard = 0;
    session.subscribe('f_qty', 'r0', () => {
      heard += 1;
    });
    expect(session.subscriptionCount('f_qty', 'r0')).toBe(1);

    expect(session.remove('f_rows', 'r0', 'user').outcome).toBe('committed');
    // The binding is no longer delivered, so `[ENGINE-5.1.2]` releases it rather than muting it.
    expect(session.subscriptionCount('f_qty', 'r0')).toBe(0);

    // A new row may reuse the key; the stale listener must not learn about it.
    expect(session.append('f_rows', { f_id: 'r0', f_qty: 9 }, 'user').outcome).toBe('committed');
    expect(heard).toBe(0);
    expect(session.subscriptionCount('f_qty', 'r0')).toBe(0);
  });
});

describe('the delivered form state is frozen', () => {
  it('freezes the form, its field list and its entries, so a host cannot corrupt a later pass', () => {
    const session = createEngine(schema(SIMPLE_FIELDS, []), {
      input: { values: { f_a: 1, f_b: 2 }, overlay: OPEN },
      ports: {},
    });
    const form = session.getFormState();
    expect(Object.isFrozen(form)).toBe(true);
    expect(Object.isFrozen(form.fields)).toBe(true);
    expect(form.fields.map((entry) => Object.isFrozen(entry))).toEqual([true, true]);

    // A renderer that sorts or splices the array it was handed must not edit committed state.
    expect(() => Reflect.apply(Array.prototype.splice, form.fields, [0, 1])).toThrow(TypeError);
    expect(form.fields.map((entry) => entry.fieldId)).toEqual(['f_a', 'f_b']);

    // The next pass reads the same field list, so the write is still enabled and commits.
    expect(session.setValue({ fieldId: 'f_a' }, 7, 'user').outcome).toBe('committed');
    expect(session.values()['f_a']).toBe(7);
  });
});

const ENV_FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_a', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_t', primitive: 'integer', control: 'integer' },
];

const ENV_RULES: readonly CompiledRule[] = [
  {
    ruleId: 'r_t',
    kind: 'compute',
    scope: 'field',
    fieldId: 'f_t',
    evaluateOn: 'client',
    expr: { kind: 'call', op: '+', args: [path('f_a'), integer(1)] },
  },
];

describe('an environment that changes nothing notifies nobody', () => {
  function envSession(): Engine {
    return createEngine(schema(ENV_FIELDS, ENV_RULES), {
      input: { values: { f_a: 1 }, overlay: OPEN },
      ports: {},
    });
  }

  it('short-circuits an environment equal to the committed one', () => {
    const session = envSession();
    let formFires = 0;
    session.subscribeForm(() => {
      formFires += 1;
    });
    const reportBefore = session.report().reportHash;

    expect(session.setEnv({})).toEqual({ outcome: 'committed', patches: [] });

    // Nothing derives from the environment, so an equal one invalidates no rule and states no
    // fact `[ENGINE-4.1.2]`.
    expect(session.lastPass().ruleEvaluations).toEqual({});
    expect(session.lastPass().notified).toEqual([]);
    expect(formFires).toBe(0);
    expect(session.report().reportHash).toBe(reportBefore);
  });

  it('does not notify a form when a different environment assembles the same body', () => {
    const session = envSession();
    let formFires = 0;
    session.subscribeForm(() => {
      formFires += 1;
    });
    const reportBefore = session.report().reportHash;

    // No rule reads a capability, so every rule is re-evaluated and every report byte is equal.
    expect(session.setEnv({ capabilities: ['offline'] }).outcome).toBe('committed');
    expect(session.lastPass().ruleEvaluations['r_t']).toBe(1);
    expect(formFires).toBe(0);
    expect(session.report().reportHash).toBe(reportBefore);
  });
});
