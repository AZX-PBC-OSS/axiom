import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  canonicalizeRestricted,
  evaluate,
  evaluateExpr,
  evaluateSubmission,
  inspectDeps,
  isRecord,
  toContextRoots,
  toEvaluationContext,
} from '@azx-pbc/axiom-runtime';
import type { CompiledExpression, CompiledSchema, ContextRoot } from '@azx-pbc/axiom-runtime';

/**
 * The context record's shape, at the boundary.
 *
 * A declared root is supplied under its whole path — the path without the `context.` prefix — as
 * one key of the context record. A host that nests it under the first segment (`{ policy: {
 * exposure_cap: 5000000 } }` for `policy.exposure_cap`) supplies nothing the reader looks up, so
 * a required root reads `UNKNOWN` and every rule and gate that depended on it folds `UNKNOWN`
 * with no cause. That is the same answer as a root no connector has supplied yet, and the two
 * must be distinguishable: the wrong shape is now a refusal naming the key, while an absent
 * declared root keeps the definite `UNKNOWN` answer `CTX-2.1.4` defines.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'context_shape_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' }],
  context: {
    roots: [
      { path: 'policy.exposure_cap', primitive: 'integer' },
      { path: 'applicant', primitive: 'record', nullability: 'optional' },
    ],
  },
  rules: [
    {
      ruleId: 'r_cap',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.cap',
      expr: {
        kind: 'compare',
        op: '>',
        args: [
          { kind: 'path', path: 'context.policy.exposure_cap' },
          { kind: 'literal', domain: 'integer', value: 0 },
        ],
      },
    },
  ],
};

const FLAT = { 'policy.exposure_cap': 5 } as const;

function thrown(read: () => unknown): AxiomError {
  try {
    read();
  } catch (error) {
    if (error instanceof AxiomError) return error;
    throw error;
  }
  throw new Error('the call accepted a context record it must refuse');
}

describe('a declared context root is keyed by its whole path', () => {
  it('reads a root supplied under the key the artifact declares', () => {
    const report = evaluate(SCHEMA, { values: { f_flag: true }, context: FLAT }, {});
    expect(report.status).toBe('PASS');
    expect(report.rules.map((rule) => rule.status)).toEqual(['PASS']);
  });

  it('refuses a root nested under its first segment, naming the key and the declared path', () => {
    const error = thrown(() =>
      evaluate(
        SCHEMA,
        { values: { f_flag: true }, context: { policy: { exposure_cap: 5_000_000 } } },
        {},
      ),
    );
    expect(error.code).toBe('ENGINE_ERROR');
    expect(error.path).toBe('$.context.policy');
    expect(error.message).toContain('the artifact declares `policy.exposure_cap`');
    expect(error.message).toContain('"policy.exposure_cap" as a key');
    expect(error.message).toContain('rather than nesting `policy`');
  });

  it('names an undeclared key that is not a prefix of a declared root', () => {
    const error = thrown(() =>
      evaluate(SCHEMA, { values: { f_flag: true }, context: { vetting: 'approved' } }, {}),
    );
    expect(error.path).toBe('$.context.vetting');
    expect(error.message).toContain('declares no context root `vetting`');
  });

  it('keeps a declared record root’s own nested value legal', () => {
    // The whole-path rule closes the *keys* of the context record; the value under a declared
    // `record` root is the record's own shape, and nesting inside it is the value, not a key.
    expect(toEvaluationContext(SCHEMA, { applicant: { name: 'Aroha' } })).toEqual({
      applicant: { name: 'Aroha' },
    });
  });

  it('refuses a reserved root, which the environment supplies', () => {
    const error = thrown(() =>
      evaluate(SCHEMA, { values: { f_flag: true }, context: { record_date: '2026-06-01' } }, {}),
    );
    expect(error.path).toBe('$.context.record_date');
    expect(error.message).toContain('supplied by the environment');
  });

  it('refuses a context that is not a record, and leaves an omitted one undefined', () => {
    expect(toEvaluationContext(SCHEMA, undefined)).toBeUndefined();
    const error = thrown(() => toEvaluationContext(SCHEMA, []));
    expect(error.path).toBe('$.context');
    expect(error.message).toContain('context must be an object');
  });

  it('keeps an absent declared root a definite UNKNOWN, not a refusal', () => {
    // `CTX-2.1.4`: a required root the host has not supplied reads UNKNOWN, and the report names
    // the rule that depended on it. A connector may answer later, so refusing this would break
    // incremental hydration; the boundary now separates it from a wrong shape instead.
    const report = evaluate(SCHEMA, { values: { f_flag: true } }, {});
    expect(report.status).toBe('UNKNOWN');
    expect(report.rules.map((rule) => rule.status)).toEqual(['UNKNOWN']);

    // The other half of the definite answer: the dependency inspection names the root the rule
    // reads, so an operator holding an UNKNOWN can name the connector that has not answered.
    const inspected = inspectDeps(SCHEMA);
    expect(inspected.ok).toBe(true);
    if (!inspected.ok) return;
    const rule = inspected.report.rules.find((entry) => entry.ruleId === 'r_cap');
    expect(rule?.contextReads).toEqual(['context.policy.exposure_cap']);
  });
});

describe('the submission door reports the context shape as data', () => {
  it('refuses a nested root from the host authority, at the key that is not declared', () => {
    const outcome = evaluateSubmission(
      SCHEMA,
      { values: { f_flag: true } },
      {},
      {
        context: { policy: { exposure_cap: 5_000_000 } },
      },
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.code).toBe('ENGINE_ERROR');
    expect(outcome.refusal.path).toBe('authority.context.policy');
    expect(outcome.refusal.detail).toContain('`policy.exposure_cap`');
  });

  it('hands a flat authority context to the evaluation, key for key', () => {
    const outcome = evaluateSubmission(
      SCHEMA,
      { values: { f_flag: true } },
      {},
      {
        context: FLAT,
      },
    );
    expect(outcome.outcome).toBe('evaluated');
    if (outcome.outcome === 'refused') return;
    expect(outcome.input.context).toEqual(FLAT);
    expect(outcome.report.status).toBe('PASS');
  });

  it('answers an absent root as UNKNOWN rather than a refusal', () => {
    const outcome = evaluateSubmission(SCHEMA, { values: { f_flag: true } });
    expect(outcome.outcome).toBe('evaluated');
    if (outcome.outcome === 'refused') return;
    expect(outcome.input.context).toBeUndefined();
    expect(outcome.report.status).toBe('UNKNOWN');
  });

  it('refuses a reserved root from the authority as data', () => {
    const outcome = evaluateSubmission(
      SCHEMA,
      { values: { f_flag: true } },
      {},
      {
        context: { record_date: '2026-06-01' },
      },
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.path).toBe('authority.context.record_date');
  });
});

/** The same declared root as a standalone guard's declaration set. */
const GUARD: CompiledExpression = {
  exprVersion: 1,
  expr: {
    kind: 'compare',
    op: '>',
    args: [
      { kind: 'path', path: 'context.policy.exposure_cap' },
      { kind: 'literal', domain: 'integer', value: 0 },
    ],
  },
  declarations: {
    context: { roots: [{ path: 'policy.exposure_cap', primitive: 'integer' }] },
  },
};

describe('a standalone guard reads its context through the same door', () => {
  it('decides a flat context', () => {
    const evaluation = evaluateExpr(GUARD, { values: {}, context: FLAT });
    expect(evaluation.kind).toBe('outcome');
    if (evaluation.kind !== 'outcome') return;
    expect(evaluation.outcome).toBe('PASS');
  });

  it('folds a nested context refusal into failed with the path and detail the schema door states', () => {
    const nestedContext = { policy: { exposure_cap: 5_000_000 } };
    const fromSchema = thrown(() =>
      evaluate(SCHEMA, { values: { f_flag: true }, context: nestedContext }, {}),
    );
    const fromGuard = evaluateExpr(GUARD, { values: {}, context: nestedContext });
    expect(fromGuard.kind).toBe('failed');
    if (fromGuard.kind !== 'failed') return;
    expect(fromGuard.outcome).toBe('UNKNOWN');
    expect(fromGuard.diagnostic.code).toBe('ENGINE_ERROR');
    expect(fromGuard.diagnostic.params?.['path']).toBe('$.context.policy');
    // One reader: the guard and `evaluate` state the same path and cause, suggestion and all.
    expect([
      fromGuard.diagnostic.params?.['path'],
      fromGuard.diagnostic.params?.['detail'],
    ]).toEqual([fromSchema.path, fromSchema.detail]);
  });

  it('keeps an absent declared root UNKNOWN, not a refusal', () => {
    const evaluation = evaluateExpr(GUARD, { values: {} });
    expect(evaluation.kind).toBe('outcome');
    if (evaluation.kind !== 'outcome') return;
    expect(evaluation.outcome).toBe('UNKNOWN');
  });
});

/**
 * The declarations a conversion is read against: a two-level root, a three-level root, a record
 * root, and a record root with one of its members declared beside it. The first declaration
 * carries the `context.` prefix an authored artifact may state, so one fixture proves both
 * spellings reach the same key.
 */
const HOST: Pick<CompiledSchema, 'context'> = {
  context: {
    roots: [
      { path: 'context.policy.exposure_cap', primitive: 'integer' },
      { path: 'policy.region', primitive: 'string' },
      { path: 'subject.address.region', primitive: 'string' },
      { path: 'subject.region', primitive: 'string' },
      { path: 'applicant', primitive: 'record' },
      { path: 'customer', primitive: 'record' },
      { path: 'customer.name', primitive: 'string' },
    ],
  },
};

/**
 * The flat record a conversion produced. A supplied context converts to `undefined` only when it
 * *is* `undefined`, so an `undefined` here is a bug in the test rather than a value to inspect.
 */
function convert(
  compiled: Pick<CompiledSchema, 'context'>,
  value: unknown,
): Readonly<Record<string, unknown>> {
  const roots = toContextRoots(compiled, value);
  if (roots === undefined) throw new Error('a supplied context must convert to a record');
  return roots;
}

describe('a nested host context converts to the flat record an evaluation reads', () => {
  it('keys a root by its whole path whether supplied flat, nested, partially dotted or mixed', () => {
    expect(convert(HOST, { 'policy.exposure_cap': 5 })).toEqual({ 'policy.exposure_cap': 5 });
    expect(convert(HOST, { policy: { exposure_cap: 5 } })).toEqual({ 'policy.exposure_cap': 5 });
    expect(convert(HOST, { subject: { 'address.region': 'TAS' } })).toEqual({
      'subject.address.region': 'TAS',
    });
    expect(convert(HOST, { 'subject.address': { region: 'TAS' } })).toEqual({
      'subject.address.region': 'TAS',
    });
    expect(convert(HOST, { policy: { exposure_cap: 5 }, 'subject.region': 'US' })).toEqual({
      'policy.exposure_cap': 5,
      'subject.region': 'US',
    });
  });

  it('descends one, two and three navigation segments', () => {
    expect(convert(HOST, { applicant: { name: 'Aroha' } })).toEqual({
      applicant: { name: 'Aroha' },
    });
    expect(convert(HOST, { subject: { region: 'US' } })).toEqual({ 'subject.region': 'US' });
    expect(convert(HOST, { subject: { address: { region: 'TAS' } } })).toEqual({
      'subject.address.region': 'TAS',
    });
  });

  it('is idempotent on the record it produced', () => {
    const nested = { policy: { exposure_cap: 5 }, subject: { address: { region: 'TAS' } } };
    const once = convert(HOST, nested);
    const twice = convert(HOST, once);
    expect(twice).toEqual(once);
    expect(canonicalizeRestricted(twice)).toBe(canonicalizeRestricted(once));
  });

  it('states the same canonical record whatever order siblings arrive in', () => {
    const forward = convert(HOST, { policy: { exposure_cap: 5 }, 'subject.region': 'US' });
    const reversed = convert(HOST, { 'subject.region': 'US', policy: { exposure_cap: 5 } });
    expect(forward).toEqual(reversed);
    expect(canonicalizeRestricted(forward)).toBe(canonicalizeRestricted(reversed));
  });

  it('strips the context. prefix a declaration may carry, never one an input key carries', () => {
    expect(convert(HOST, { 'policy.exposure_cap': 9 })).toEqual({ 'policy.exposure_cap': 9 });

    const error = thrown(() => toContextRoots(HOST, { 'context.policy.exposure_cap': 9 }));
    expect(error.path).toBe('$.context.context.policy.exposure_cap');
    expect(error.message).toContain('declares no context root `context.policy.exposure_cap`');
  });

  it('keeps a parent record root and a declared member root independent', () => {
    // The parent is declared, so the walk stops at it: its own members are the value, not keys.
    expect(convert(HOST, { customer: { name: 'Aroha', tier: 'gold' } })).toEqual({
      customer: { name: 'Aroha', tier: 'gold' },
    });
    // The child is declared in its own right, so a flat key supplies it without the parent.
    expect(convert(HOST, { 'customer.name': 'Aroha' })).toEqual({ 'customer.name': 'Aroha' });
    // Both may travel together, and neither is read out of the other.
    expect(convert(HOST, { customer: { name: 'Aroha' }, 'customer.name': 'Tane' })).toEqual({
      customer: { name: 'Aroha' },
      'customer.name': 'Tane',
    });
  });

  it('keeps an omitted context undefined and an empty one an empty record', () => {
    expect(toContextRoots(HOST, undefined)).toBeUndefined();
    expect(convert(HOST, {})).toEqual({});
    // An empty navigation record is a legal way of supplying no descendant.
    expect(convert(HOST, { policy: {} })).toEqual({});
    // An explicit null is a leaf the wire reader judges, not a navigation record.
    expect(convert(HOST, { applicant: null })).toEqual({ applicant: null });
    expect(convert(HOST, { 'subject.region': null })).toEqual({ 'subject.region': null });
  });
});

/**
 * One declaration per structured wire primitive, with a value of that primitive whole.
 *
 * A naive flattener descends into every object it meets, which turns one leaf into several
 * keys: `money.minor`, `address.city`, `media_ref.tags`. The conversion is declaration-guided,
 * so a path the artifact declares is a value whatever its members are.
 */
const STRUCTURED_ROOTS = [
  {
    name: 'money',
    declaration: { path: 'root', primitive: 'money', currency: 'AUD', scale: 2 },
    value: { minor: '1050', currency: 'AUD', scale: 2 },
  },
  {
    name: 'quantity',
    declaration: { path: 'root', primitive: 'quantity', units: ['sqm'], scale: 2 },
    value: { value: '5.00', unit: 'sqm' },
  },
  {
    name: 'duration',
    declaration: { path: 'root', primitive: 'duration' },
    value: { amount: 30, unit: 'minutes' },
  },
  {
    name: 'address',
    declaration: { path: 'root', primitive: 'address' },
    value: { line1: '1 Main Street', city: 'Hobart', country: 'AU' },
  },
  {
    name: 'coordinate',
    declaration: { path: 'root', primitive: 'coordinate' },
    value: { latitude: '51.4545', longitude: '-0.0012' },
  },
  {
    name: 'timeslot',
    declaration: { path: 'root', primitive: 'timeslot' },
    value: {
      slotId: 'slot_1',
      localDate: '2026-06-01',
      start: '2026-06-01T00:00:00Z',
      end: '2026-06-01T01:00:00Z',
    },
  },
  {
    name: 'media_ref',
    declaration: { path: 'root', primitive: 'media_ref' },
    value: {
      id: 'media_1',
      sha256: 'a'.repeat(64),
      mime: 'image/png',
      byteSize: 1024,
      tags: ['front'],
      status: 'CLEAN',
    },
  },
  {
    name: 'signature_ref',
    declaration: { path: 'root', primitive: 'signature_ref' },
    value: {
      id: 'signature_1',
      mediaRefId: 'media_1',
      signerRole: 'APPLICANT',
      signedAt: '2026-06-01T00:00:00Z',
      schemaVersion: 1,
      coveredTargets: [{ fieldId: 'f_flag' }],
      dataHash: 'b'.repeat(64),
      status: 'VALID',
    },
  },
  {
    name: 'record',
    declaration: { path: 'root', primitive: 'record' },
    value: { total: 1050, note: 'paid' },
  },
  {
    name: 'array',
    declaration: { path: 'root', primitive: 'array', items: { primitive: 'string' } },
    value: ['US', 'NZ'],
  },
] as const;

describe('the conversion keeps every declared leaf whole', () => {
  it.each(STRUCTURED_ROOTS)('does not descend into a $name root', ({ declaration, value }) => {
    const converted = convert({ context: { roots: [declaration] } }, { root: value });
    expect(Object.keys(converted)).toEqual(['root']);
    expect(converted['root']).toEqual(value);
  });
});

describe('the conversion refuses a context it cannot convert exactly', () => {
  it('refuses an envelope that is not an object, naming the door it arrived on', () => {
    for (const value of [null, [], 'context', 5, true]) {
      const error = thrown(() => toContextRoots(HOST, value, 'authority.context'));
      expect(error.code).toBe('ENGINE_ERROR');
      expect(error.path).toBe('authority.context');
      expect(error.message).toContain('context must be an object');
    }
  });

  it('refuses a navigation path that holds no record', () => {
    for (const value of [null, 5, 'US', true, []]) {
      const error = thrown(() => toContextRoots(HOST, { policy: value }));
      expect(error.path).toBe('$.context.policy');
      expect(error.message).toContain('`policy` must be an object');
      expect(error.message).toContain('`policy.exposure_cap`');
    }
  });

  it('refuses a key no declaration covers, at the level it was supplied', () => {
    const top = thrown(() => toContextRoots(HOST, { vetting: 'approved' }));
    expect(top.path).toBe('$.context.vetting');
    expect(top.message).toContain('declares no context root `vetting`');

    const deep = thrown(() =>
      toContextRoots(HOST, { subject: { address: { region: 'TAS', suburb: 'Sandy Bay' } } }),
    );
    expect(deep.path).toBe('$.context.subject.address.suburb');
    expect(deep.message).toContain('declares no context root `subject.address.suburb`');

    // An artifact with no context declarations states that fact rather than naming a near miss,
    // whether it omits the whole block or carries an empty root list.
    for (const compiled of [{}, { context: { roots: [] } }] as const) {
      const none = thrown(() => toContextRoots(compiled, { tenant: 'acme' }));
      expect(none.path).toBe('$.context.tenant');
      expect(none.message).toContain(
        'the artifact declares no context root, so a context record cannot supply `tenant`',
      );
    }
  });

  it('names the door the whole record arrived on, not only its default', () => {
    const error = thrown(() => toContextRoots(HOST, { policy: null }, 'authority.context'));
    expect(error.path).toBe('authority.context.policy');
  });

  it('refuses a root the environment supplies', () => {
    const reserved: readonly [string, unknown][] = [
      ['record_date', '2026-06-01'],
      ['schema_version', 1],
    ];
    for (const [key, value] of reserved) {
      const error = thrown(() => toContextRoots(HOST, { [key]: value }));
      expect(error.path).toBe(`$.context.${key}`);
      expect(error.message).toContain('supplied by the environment');
    }
    // Only a root is reserved: the same name below a declared prefix is an ordinary unknown key.
    const nested = thrown(() => toContextRoots(HOST, { policy: { record_date: '2026-06-01' } }));
    expect(nested.path).toBe('$.context.policy.record_date');
    expect(nested.message).toContain('declares no context root `policy.record_date`');
  });

  it('refuses a declared root supplied twice, in either order and whatever the values', () => {
    const cases = [
      { 'policy.exposure_cap': 5, policy: { exposure_cap: 5 } },
      { policy: { exposure_cap: 5 }, 'policy.exposure_cap': 5 },
      { 'policy.exposure_cap': 5, policy: { exposure_cap: 6 } },
      { policy: { exposure_cap: 6 }, 'policy.exposure_cap': 5 },
    ];
    for (const value of cases) {
      const error = thrown(() => toContextRoots(HOST, value));
      expect(error.path).toBe('$.context.policy.exposure_cap');
      expect(error.message).toContain('is supplied twice');
    }
  });
});

describe('an untrusted context cannot reach a prototype or lose a member', () => {
  it('refuses an own __proto__ key and leaves Object.prototype alone', () => {
    const hostile: unknown = JSON.parse('{"__proto__": {"polluted": true}}');
    const error = thrown(() => toContextRoots(HOST, hostile));
    expect(error.path).toBe('$.context.__proto__');
    expect(error.message).toContain('declares no context root `__proto__`');
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
  });

  it.each(['constructor', 'prototype'])('refuses an own %s key by name', (key) => {
    const error = thrown(() => toContextRoots(HOST, { [key]: { polluted: true } }));
    expect(error.path).toBe(`$.context.${key}`);
    expect(error.message).toContain(`declares no context root \`${key}\``);
  });

  it('accepts a declared constructor root as an own data key', () => {
    const compiled = {
      context: { roots: [{ path: 'constructor', primitive: 'string' }] },
    } as const;
    const converted = convert(compiled, { constructor: 'acme' });
    expect(Object.hasOwn(converted, 'constructor')).toBe(true);
    expect(converted).toEqual({ constructor: 'acme' });
    expect(convert(compiled, converted)).toEqual(converted);
  });

  it('accepts a record with no prototype at all', () => {
    const bare: Record<string, unknown> = Object.create(null);
    bare['subject'] = { region: 'US' };
    expect(convert(HOST, bare)).toEqual({ 'subject.region': 'US' });
  });

  it.each([
    {
      name: 'a class instance',
      make: () =>
        new (class Applicant {
          readonly name = 'Aroha';
        })(),
      detail: 'an instance of Applicant',
    },
    {
      name: 'an accessor',
      make: () => {
        const source = { applicant: { name: 'Aroha' } };
        Object.defineProperty(source, 'customer', {
          enumerable: true,
          get: () => ({ name: 'Tane' }),
        });
        return source;
      },
      detail: 'an accessor property (customer)',
    },
    {
      name: 'a symbol key',
      make: () => ({ applicant: null, [Symbol('hidden')]: 1 }),
      detail: 'a symbol key',
    },
    {
      name: 'a non-enumerable member',
      make: () => {
        const source = { applicant: null };
        Object.defineProperty(source, 'customer', { enumerable: false, value: { name: 'Tane' } });
        return source;
      },
      detail: 'a non-enumerable property (customer)',
    },
    {
      name: 'a callable toJSON',
      make: () => ({ applicant: null, toJSON: () => ({}) }),
      detail: 'a toJSON method',
    },
  ])('refuses $name outside the restricted profile', ({ make, detail }) => {
    const toJSONOnPrototype = Object.hasOwn(Object.prototype, 'toJSON');
    const error = thrown(() => toContextRoots(HOST, make()));
    expect(error.code).toBe('ENGINE_ERROR');
    expect(error.path).toBe('$.context');
    expect(error.message).toContain(detail);
    expect(Object.hasOwn(Object.prototype, 'toJSON')).toBe(toJSONOnPrototype);
  });

  it('keeps an own __proto__ member of a declared record as data', () => {
    const applicant: unknown = JSON.parse('{"__proto__": {"polluted": true}, "name": "Aroha"}');
    const converted: unknown = convert(HOST, { applicant })['applicant'];
    if (!isRecord(converted)) throw new Error('a declared record must convert to a record');
    expect(Object.keys(converted)).toEqual(['__proto__', 'name']);
    expect(Object.getPrototypeOf(converted)).toBe(Object.prototype);
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
  });

  it('writes a dotted root without invoking an inherited setter of the same name', () => {
    const key = 'policy.exposure_cap';
    const previous = Object.getOwnPropertyDescriptor(Object.prototype, key);
    let inheritedWrites = 0;
    Object.defineProperty(Object.prototype, key, {
      configurable: true,
      set: () => {
        inheritedWrites += 1;
      },
    });
    try {
      const converted = convert(HOST, { policy: { exposure_cap: 5 } });
      expect(Object.hasOwn(converted, key)).toBe(true);
      expect(converted[key]).toBe(5);
      expect(inheritedWrites).toBe(0);
    } finally {
      if (previous === undefined) Reflect.deleteProperty(Object.prototype, key);
      else Object.defineProperty(Object.prototype, key, previous);
    }
  });
});

describe('the conversion bounds and copies what it reads', () => {
  it('refuses a cycle rather than recursing until the stack fails', () => {
    const applicant: Record<string, unknown> = { name: 'Aroha' };
    applicant['self'] = applicant;
    const error = thrown(() => toContextRoots(HOST, { applicant }));
    expect(error.path).toBe('$.context.applicant.self');
    expect(error.message).toContain('a cycle');
  });

  it('admits 128 containers and refuses the 129th as a structured refusal', () => {
    // The profile's bound counts containers, and the envelope is one of them.
    const chain = (containers: number): Record<string, unknown> => {
      let value: Record<string, unknown> = { leaf: true };
      for (let level = 1; level < containers; level += 1) value = { child: value };
      return value;
    };
    expect(convert(HOST, { applicant: chain(127) })).toEqual({ applicant: chain(127) });

    const error = thrown(() => toContextRoots(HOST, { applicant: chain(128) }));
    // The refusal names the container that crossed the bound: the deepest of the chain, which
    // is the 129th container once the envelope counts.
    expect(error.path).toBe(`$.context.applicant${'.child'.repeat(127)}`);
    expect(error.message).toContain('nesting deeper than 128 levels');
  });

  it('returns a copy a caller cannot change afterwards', () => {
    const host = { applicant: { name: 'Aroha', tags: ['vip'] }, policy: { exposure_cap: 5 } };
    const converted = convert(HOST, host);
    host.applicant.name = 'Changed';
    host.applicant.tags.push('late');
    host.policy.exposure_cap = 6;

    expect(converted).toEqual({
      applicant: { name: 'Aroha', tags: ['vip'] },
      'policy.exposure_cap': 5,
    });
    expect(converted['applicant']).not.toBe(host.applicant);
  });
});

describe('a converted context reaches the evaluation doors', () => {
  const nested = { policy: { exposure_cap: 5_000_000 } };

  it('admits an empty-root context declaration through the receipt', () => {
    const emptyRoots: CompiledSchema = { ...SCHEMA, context: { roots: [] }, rules: [] };
    const report = evaluate(emptyRoots, { values: { f_flag: true } }, {});
    expect(report.status).toBe('PASS');
  });

  it('decides a nested context through evaluate', () => {
    const report = evaluate(
      SCHEMA,
      { values: { f_flag: true }, context: convert(SCHEMA, nested) },
      {},
    );
    expect(report.status).toBe('PASS');
    expect(report.rules.map((rule) => rule.status)).toEqual(['PASS']);
  });

  it('carries a converted context on the submission authority', () => {
    const outcome = evaluateSubmission(
      SCHEMA,
      { values: { f_flag: true } },
      {},
      { context: convert(SCHEMA, nested) },
    );
    expect(outcome.outcome).toBe('evaluated');
    if (outcome.outcome === 'refused') return;
    expect(outcome.input.context).toEqual({ 'policy.exposure_cap': 5_000_000 });
    expect(outcome.report.status).toBe('PASS');
  });

  it('decides a nested context through a standalone guard', () => {
    const evaluation = evaluateExpr(GUARD, {
      values: {},
      context: convert(GUARD.declarations, nested),
    });
    expect(evaluation.kind).toBe('outcome');
    if (evaluation.kind !== 'outcome') return;
    expect(evaluation.outcome).toBe('PASS');
  });

  it('treats an omitted conversion as an absent evaluation context', () => {
    // The un-narrowed return also checks the exact-optional input contract: `undefined` is an
    // admitted context value, not a property the caller must conditionally spread away.
    const context = toContextRoots(SCHEMA, undefined);
    const report = evaluate(SCHEMA, { values: { f_flag: true }, context }, {});
    expect(report.status).toBe('UNKNOWN');
  });

  it('leaves a leaf domain to the wire reader that owns it', () => {
    // The conversion copies and indexes; it does not decide what an `integer` root admits.
    const converted = convert(SCHEMA, { policy: { exposure_cap: 'five' } });
    expect(converted).toEqual({ 'policy.exposure_cap': 'five' });
    const report = evaluate(SCHEMA, { values: { f_flag: true }, context: converted }, {});
    expect(report.diagnostics.map((entry) => entry.code)).toContain('LATE_BOUND_TYPE_MISMATCH');
  });
});

/** One declaration of a two-level path whose first segment is unique to it. */
function declaredRoot(path: string): ContextRoot {
  return { path, primitive: 'string' };
}

describe('a prefix-disjoint declaration set round-trips', () => {
  it('supplies every declared root however the host nests it, and stays idempotent', () => {
    const paths = ['applicant', 'policy.member', 'subject.region', 'tenant'] as const;
    // The conversion is declaration-guided but domain-agnostic, so any restricted leaf travels
    // through it: the wire reader is what judges a value against the declared primitive.
    const leaf = fc.constantFrom(0, 7, -3, 'US', '', true, false, null);
    const example = fc.uniqueArray(fc.tuple(fc.constantFrom(...paths), leaf), {
      selector: (entry) => entry[0],
      minLength: 1,
      maxLength: paths.length,
    });

    fc.assert(
      fc.property(example, (entries) => {
        const roots = entries.map(([path]) => declaredRoot(path));
        // Each first segment is unique, so the nested host object never collides with a sibling.
        const host: Record<string, unknown> = {};
        for (const [path, value] of entries) {
          const [head, ...rest] = path.split('.');
          if (head === undefined) continue;
          if (rest.length === 0) host[head] = value;
          else host[head] = { [rest.join('.')]: value };
        }
        const expected = Object.fromEntries(entries);
        const converted = convert({ context: { roots } }, host);
        expect(converted).toEqual(expected);
        expect(convert({ context: { roots } }, converted)).toEqual(expected);
      }),
      { numRuns: 40 },
    );
  });
});
