import { describe, expect, it } from 'vitest';
import {
  canonicalizeRestricted,
  copyRestricted,
  evaluate,
  evaluateSubmission,
  exportSubmission,
  parseRestrictedJson,
  resolveOverlay,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { formatCatalogueMessage, formatMessage } from '@azx-pbc/axiom-runtime/messages';

/**
 * Hostile records at the runtime's own boundaries.
 *
 * A host hands this package a JSON body from an unauthenticated or semi-trusted client, so every
 * map a caller can key is exercised with the three names that reach `Object.prototype` if a
 * write is routed through the prototype chain: `__proto__` (the accessor), `constructor` and
 * `prototype` (inherited data members a bare read can return as if they were the caller's value).
 *
 * Two answers are acceptable at each boundary and both are asserted here: the name is refused by
 * name, or it is admitted as inert data. What is never acceptable is a changed global prototype,
 * a value read from a member the record does not carry, or a second call in the same process
 * answering differently because the first one mutated a shared object. Every case therefore ends
 * with the same two checks: `({}).polluted` and `Object.prototype.polluted` are untouched, and
 * the *next* read of an absent member is still absent.
 *
 * The `constructor` spelling matters more than `__proto__` here: the metaschema's identifier
 * pattern (`^[a-z][a-z0-9_]{0,63}$`) admits it as a field id, rule id, message key and param
 * name, so an artifact may legitimately declare one. A read of an absent `constructor` member
 * that walks the prototype chain returns `Object.prototype.constructor` — a function where the
 * record had nothing — so the absent case is a case of its own below.
 */

const PROTO_NAMES = ['__proto__', 'constructor', 'prototype'] as const;

/** A record holding `key` as an own enumerable member, the way `JSON.parse` builds one. */
function own(text: string): Record<string, unknown> {
  const parsed = parseRestrictedJson(text);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('the input text is not a record');
  }
  return parsed as Record<string, unknown>;
}

/** The invariant every case below shares: nothing was installed on `Object.prototype`. */
function expectNoGlobalPollution(): void {
  expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
  // An absent member is still absent, so a later read cannot be answered by an earlier case.
  expect(Object.hasOwn({}, 'polluted')).toBe(false);
}

const NOTE_RULE: CompiledRule = {
  ruleId: 'r_note',
  kind: 'validate',
  scope: 'field',
  fieldId: 'f_note',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'validate.note',
  expr: { kind: 'path', path: 'f_note' },
};

function schema(
  fields: readonly CompiledField[],
  rules: readonly CompiledRule[] = [],
): CompiledSchema {
  return { schemaId: 'hostile_boundaries', schemaVersion: 1, exprVersion: 1, fields, rules };
}

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_note', primitive: 'string', control: 'text' },
];

/**
 * A declaration set that names the two identifiers the metaschema admits and `Object.prototype`
 * also carries. An artifact may legitimately declare these, so the reader must answer with the
 * record's own member — including "absent" when the record carries none.
 */
const LEGAL_ID_FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_note', primitive: 'string', control: 'text' },
  { fieldId: 'constructor', primitive: 'string', control: 'text' },
  { fieldId: 'prototype', primitive: 'string', control: 'text' },
];

describe('a record member', () => {
  it.each(PROTO_NAMES)('refuses %s as an undeclared member and leaves its value out', (name) => {
    const body = own(`{"values":{"${name}":"MARKER-${name}"}}`);
    const outcome = evaluateSubmission(schema(FIELDS), body);
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.path).toBe(`$.values.${name}`);
    expect(outcome.refusal.code).toBe('ENGINE_ERROR');
    expect(JSON.stringify(outcome)).not.toContain(`MARKER-${name}`);
    expectNoGlobalPollution();
  });

  it('reads a declared member spelled `constructor` as its own value', () => {
    // The identifier pattern admits `constructor`, so an artifact may declare it. The value has
    // to be the one the record carries, not the function `Object.prototype` holds.
    const rule: CompiledRule = {
      ...NOTE_RULE,
      ruleId: 'r_ctor',
      kind: 'compute',
      fieldId: 'constructor',
      expr: { kind: 'path', path: 'constructor' },
    };
    const report = evaluate(
      schema(LEGAL_ID_FIELDS, [rule]),
      { values: { constructor: 'held' } },
      {},
    );
    expect(report.diagnostics).toEqual([]);
    expect(report.rules[0]?.status).toBe('PASS');
    expect(report.rules[0]?.value).toBe('held');
    expectNoGlobalPollution();

    // Absent is absent: nothing may read `Object.prototype.constructor` as the value.
    const absent = evaluate(schema(LEGAL_ID_FIELDS, [rule]), { values: {} }, {});
    expect(absent.rules[0]?.status).toBe('UNKNOWN');
    expect(absent.rules[0]?.value).toBeNull();
    expectNoGlobalPollution();
  });

  it('refuses a smuggled member inside a declared record container', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_wrap',
        primitive: 'record',
        fields: [{ fieldId: 'f_inner', primitive: 'string', control: 'text' }],
      },
    ];
    const rule: CompiledRule = {
      ...NOTE_RULE,
      kind: 'compute',
      fieldId: 'f_wrap',
      expr: { kind: 'path', path: 'f_wrap' },
    };
    const body = own('{"values":{"f_wrap":{"f_inner":"x","__proto__":{"polluted":true}}}}');
    const report = evaluate(schema(fields, [rule]), body as EvaluationInput, {});
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics[0]?.code).toBe('ENGINE_ERROR');
    expect(report.diagnostics[0]?.params?.['path']).toBe('f_wrap');
    expectNoGlobalPollution();
  });

  it('copies and hashes an own `__proto__` as data, never as an assignment', () => {
    // The one place a plain assignment would go through the accessor is a container fill; the
    // reader, the copier and the canonicaliser share `setOwn` for exactly this case.
    const parsed = own('{"__proto__":{"polluted":true},"a":1}');
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
    const copied = copyRestricted(parsed);
    expect(canonicalizeRestricted(copied)).toBe('{"__proto__":{"polluted":true},"a":1}');
    expectNoGlobalPollution();
  });
});

describe('a context root', () => {
  it.each(PROTO_NAMES)('refuses %s as an undeclared root', (name) => {
    const context = own(`{"${name}":{"polluted":true}}`);
    const outcome = evaluateSubmission(schema(FIELDS), { values: {} }, {}, { context });
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.path).toBe(`authority.context.${name}`);
    expectNoGlobalPollution();
  });

  it('carries a declared root spelled `constructor` as its own value', () => {
    const compiled: CompiledSchema = {
      ...schema(FIELDS),
      context: { roots: [{ path: 'context.constructor', primitive: 'string' }] },
    };
    const rule: CompiledRule = {
      ...NOTE_RULE,
      ruleId: 'r_root',
      kind: 'compute',
      fieldId: 'f_note',
      expr: { kind: 'path', path: 'context.constructor' },
    };
    const report = evaluate(
      { ...compiled, rules: [rule] },
      { values: {}, context: { constructor: 'held' } },
      {},
    );
    expect(report.rules[0]?.status).toBe('PASS');
    expect(report.rules[0]?.value).toBe('held');
    expectNoGlobalPollution();
  });
});

describe('a host reference', () => {
  it('refuses `__proto__` as a redacted field id by name', () => {
    const outcome = evaluateSubmission(
      schema(FIELDS),
      { values: {} },
      {},
      { redacted: [{ fieldId: '__proto__' }] },
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.path).toBe('authority.redacted[0].fieldId');
    expect(outcome.refusal.detail).toMatch(/lower-case identifier/);
    expectNoGlobalPollution();
  });

  it.each(['constructor', 'prototype'] as const)(
    'treats the legal identifier %s as an inert reference',
    (fieldId) => {
      const outcome = evaluateSubmission(
        schema(LEGAL_ID_FIELDS),
        { values: {} },
        {},
        { redacted: [{ fieldId }] },
      );
      // It is a legal field id, so the reference is admitted; it withholds an absent value and
      // nothing else. What matters is that the report is built from own members only.
      expect(outcome.outcome).toBe('evaluated');
      if (outcome.outcome === 'refused') return;
      expect(outcome.input.redacted).toEqual([{ fieldId }]);
      expectNoGlobalPollution();
    },
  );

  it('refuses `__proto__` as an access entry field id', () => {
    expect(() =>
      exportSubmission(schema(FIELDS), {
        values: {},
        access: [{ fieldId: '__proto__', access: 'hidden' }],
      }),
    ).toThrow(/fieldId must be a lower-case identifier/);
    expectNoGlobalPollution();
  });
});

describe('an access overlay', () => {
  it.each(PROTO_NAMES)('grants nothing for a rule matching %s', (name) => {
    const overlay: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_only',
      rules: [
        { kind: 'exact', match: name, access: 'read_write' },
        { kind: 'container', match: `${name}.*`, access: 'read_write' },
        { kind: 'section', match: name, access: 'read_write' },
      ],
    };
    // No declaration carries the name, so the overlay is resolved into Maps keyed by the
    // declared field ids and a match naming none grants nothing: the fail-closed default holds.
    const resolved = resolveOverlay(FIELDS, overlay);
    for (const field of FIELDS)
      expect(resolved.entries.entries.get(field.fieldId)).toBe('read_only');
    expect(resolved.entries.entries.size).toBe(FIELDS.length);
    expectNoGlobalPollution();
  });

  it('does not let a match widen a field it does not name through a legal `constructor` id', () => {
    const resolved = resolveOverlay(LEGAL_ID_FIELDS, {
      accessVersion: 1,
      defaultAccess: 'read_only',
      rules: [{ kind: 'exact', match: 'constructor', access: 'read_write' }],
    });
    // The declaration exists, so this rule is honoured — as a grant to *that* field only.
    expect(resolved.entries.entries.get('constructor')).toBe('read_write');
    expect(resolved.entries.entries.get('f_note')).toBe('read_only');
    expect(resolved.entries.entries.size).toBe(LEGAL_ID_FIELDS.length);
    expectNoGlobalPollution();
  });
});

describe('a message catalogue', () => {
  function catalogue(entries: string): Record<string, unknown> {
    return own(entries);
  }

  it.each(PROTO_NAMES)('answers %s from an own member only', (name) => {
    const messages = catalogue(
      `{"${name}":{"en":{"source":"x","nodes":[{"kind":"content","value":"MARKER"}]}}}`,
    );
    const rendered = formatCatalogueMessage(
      { locales: ['en'], defaultLocale: 'en', messages: messages as never },
      name,
      'en',
    );
    expect(rendered).toBe('MARKER');
    expectNoGlobalPollution();

    // With no own member the key is refused by name rather than answered from the prototype.
    expect(() =>
      formatCatalogueMessage({ locales: ['en'], defaultLocale: 'en', messages: {} }, name, 'en'),
    ).toThrow(/is not in the catalogue/);
    expectNoGlobalPollution();
  });

  it('refuses an absent message key that names an inherited member', () => {
    expect(() =>
      formatCatalogueMessage(
        { locales: ['en'], defaultLocale: 'en', messages: {} },
        'toString',
        'en',
      ),
    ).toThrow(/is not in the catalogue/);
  });
});

describe('a message parameter', () => {
  it.each(PROTO_NAMES)('renders %s from an own parameter only', (name) => {
    const params = own(`{"${name}":"MARKER-${name}"}`) as Record<string, string>;
    const rendered = formatMessage(
      { source: 'x', nodes: [{ kind: 'argument', name }] },
      'en',
      params,
    );
    expect(rendered).toBe(`MARKER-${name}`);
    expectNoGlobalPollution();
  });

  it('refuses an absent parameter rather than rendering an inherited function', () => {
    // Without `Object.hasOwn`, `params['constructor']` would render the source of a function.
    expect(() =>
      formatMessage({ source: 'x', nodes: [{ kind: 'argument', name: 'constructor' }] }, 'en', {}),
    ).toThrow(/no argument named `constructor` was supplied/);
  });
});

describe('a dataset table', () => {
  const KEY: CompiledField['primitive'] = 'string';

  function table(columnId: string): never {
    return {
      tableId: 't_columns',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'c_key', primitive: KEY, role: 'key' },
        { columnId, primitive: 'string', role: 'output' },
      ],
      rows: [own(`{"rowId":"r","key":["a"],"output":{"${columnId}":"v"}}`)],
    } as never;
  }

  it('refuses a column named __proto__, which the identifier grammar never admits', () => {
    // `_` never starts the metaschema's identifier, so `__proto__` cannot name a column at all: a
    // hand-built table carrying it is refused at admission rather than indexed. Its neighbours
    // below are legal identifiers and reach the inert-data case.
    expect(() => new MemoryLookupStore([table('__proto__')])).toThrow(
      /columnId must be a lower-case identifier/,
    );
    expectNoGlobalPollution();
  });

  it.each(['constructor', 'prototype'] as const)(
    'resolves a legal column named %s without touching a prototype',
    (columnId) => {
      // The compiler's document front door admits `constructor` and `prototype` as `columnId`s, so
      // an artifact may legitimately declare one and the store has to treat it as inert data.
      const store = new MemoryLookupStore([table(columnId)]);
      const hit = store.resolve('t_columns', ['a']);
      expect(hit.outcome).toBe('HIT');
      if (hit.outcome !== 'HIT') return;
      expect(hit.rows[0]?.output?.[columnId]).toBe('v');
      expectNoGlobalPollution();
    },
  );

  it('refuses an output member that names no declared column', () => {
    // A row output keyed by a name the columns do not declare is refused rather than carried:
    // the output record is the table's answer, not a bag a document may extend.
    const rows = [
      own('{"rowId":"r","key":["a"],"output":{"c_out":"v","__proto__":{"polluted":true}}}'),
    ];
    expect(
      () =>
        new MemoryLookupStore([
          {
            tableId: 't_extra',
            tableVersion: 1,
            binding: 'behavior',
            kind: 'lookup',
            hitPolicy: 'UNIQUE',
            columns: [
              { columnId: 'c_key', primitive: 'string', role: 'key' },
              { columnId: 'c_out', primitive: 'string', role: 'output' },
            ],
            rows,
          } as never,
        ]),
    ).toThrow(/output members do not match/);
    expectNoGlobalPollution();
  });

  it('decides a decision-table key from an own input member only', () => {
    // `constructor` is a legal column id. An absent input member must read as absent, never as
    // the function `Object.prototype` carries — a decided match from a value nobody submitted
    // would be a decision the record does not support.
    const store = new MemoryLookupStore([
      {
        tableId: 't_decide',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'decision_table',
        hitPolicy: 'FIRST',
        columns: [
          { columnId: 'constructor', primitive: 'string', role: 'key' },
          { columnId: 'c_out', primitive: 'string', role: 'output' },
        ],
        rows: [{ rowId: 'r', key: ['a'], outcome: 'PASS', output: { c_out: 'v' } }],
      } as never,
    ]);
    expect(store.decide('t_decide', {})).toMatchObject({ outcome: 'UNDETERMINED' });
    expect(store.decide('t_decide', { constructor: 'a' })).toMatchObject({ outcome: 'HIT' });
    expectNoGlobalPollution();
  });
});

describe('resource bounds on a value', () => {
  it('refuses a 100,000-level nested list by name, not with a RangeError', () => {
    let deep: unknown = 'leaf';
    for (let level = 0; level < 100_000; level += 1) deep = [deep];
    const outcome = evaluateSubmission(
      schema([{ fieldId: 'f_note', primitive: 'array', items: { primitive: 'string' } }]),
      { values: { f_note: deep } },
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.code).toBe('ENGINE_ERROR');
    // The restriction walk names the depth it refuses and the path it reached it by.
    expect(outcome.refusal.detail).toMatch(/nesting deeper than 128 levels/);
    expect(outcome.refusal.path.startsWith('$.values.f_note')).toBe(true);
    expectNoGlobalPollution();
  });

  it('refuses 100,000 nested containers in text at the reader, before a value exists', () => {
    expect(() => parseRestrictedJson('['.repeat(100_000) + ']'.repeat(100_000))).toThrow(
      /nesting deeper than 128 levels/,
    );
  });

  it('refuses an undeclared member of a 200,000-key record at the first name', () => {
    // The record is not walked to the end: the first key the artifact does not declare is the
    // refusal. The per-case timeout is the hang guard; the wall clock belongs to the performance
    // lane, where one worker and no instrumentation make it mean something.
    const many = Object.fromEntries(
      Array.from({ length: 200_000 }, (_, index) => [`k${String(index)}`, index]),
    );
    const outcome = evaluateSubmission(schema(FIELDS), { values: many });
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'refused') expect(outcome.refusal.path).toBe('$.values.k0');
    expectNoGlobalPollution();
  });

  it('decides a 200,000-element comprehension source in bounded time', () => {
    // The element cap follows the declared rows (`eval/budget.ts`): a source no declaration
    // backs has a 10,000 floor, and a declared array earns its own row count up to 1,000,000.
    // The permanent case is 200,000 so the suite stays quick; a 1,000,000-element list measured
    // PASS in 5.3 s on this machine, and the node budget is what bounds it from there. What this
    // test defends is that the answer is a report — never a hang, an OOM or a RangeError.
    const rows = Array.from({ length: 200_000 }, (_, index) => `v${String(index)}`);
    const rule: CompiledRule = {
      ...NOTE_RULE,
      ruleId: 'r_count',
      kind: 'validate',
      scope: 'array',
      fieldId: 'f_rows',
      expr: {
        kind: 'compare',
        op: '>=',
        args: [
          {
            kind: 'call',
            op: 'count_where',
            args: [
              {
                kind: 'comprehension',
                binder: { name: 'x' },
                source: { kind: 'path', path: 'f_rows' },
                predicate: { kind: 'literal', domain: 'boolean', value: true },
              },
            ],
          },
          { kind: 'literal', domain: 'integer', value: 0 },
        ],
      },
    } as CompiledRule;
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_rows', primitive: 'array', items: { primitive: 'string' } },
    ];
    const report = evaluate(schema(fields, [rule]), { values: { f_rows: rows } }, {});
    expect(report.diagnostics).toEqual([]);
    expect(report.rules[0]?.status).toBe('PASS');
    // The 20 s case timeout is the hang guard; this case asserts the report, not the clock.
  }, 20_000);
});

describe('a submitted value in a refusal', () => {
  const MARKER = 'MARKER-write-only-6b21';

  it('is never repeated by a date-field refusal, hidden or not', () => {
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_dob', primitive: 'date', control: 'date' },
    ];
    const read = (authority: Record<string, unknown>): string => {
      const outcome = evaluateSubmission(
        schema(fields),
        { values: { f_dob: MARKER } },
        {},
        authority as never,
      );
      if (outcome.outcome === 'evaluated') throw new Error('expected a refusal');
      return JSON.stringify(outcome.refusal);
    };
    for (const authority of [{}, { access: [{ fieldId: 'f_dob', access: 'write_only' }] }]) {
      const text = read(authority);
      expect(text).not.toContain(MARKER);
      expect(text).toContain('$.values.f_dob');
      expect(text).toContain('not a plain date');
    }
  });

  it('names the calendar component of an impossible date instead of the date', () => {
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_dob', primitive: 'date', control: 'date' },
    ];
    const outcome = evaluateSubmission(schema(fields), { values: { f_dob: '2026-02-30' } });
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    // `2026-02-30` is the value; the refusal states which component is wrong and nothing else.
    expect(outcome.refusal.detail).toBe('not a civil date: the day is outside the calendar');
  });

  it('is never repeated by a decimal, string-shape, media, instant or timeslot refusal', () => {
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_photo', primitive: 'media_ref' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      { fieldId: 'f_at', primitive: 'instant', control: 'datetime' },
      { fieldId: 'f_slot', primitive: 'timeslot' },
    ];
    const cases: readonly Record<string, unknown>[] = [
      { f_amount: MARKER },
      {
        f_photo: {
          id: 'm',
          sha256: 'a'.repeat(64),
          mime: MARKER,
          byteSize: 1,
          tags: [],
          status: 'READY',
        },
      },
      { f_note: '\ud800' },
      { f_at: MARKER },
      { f_slot: { slotId: 's', localDate: MARKER, start: MARKER, end: MARKER } },
    ];
    for (const values of cases) {
      const outcome = evaluateSubmission(schema(fields), { values }, {}, {
        access: fields.map((field) => ({ fieldId: field.fieldId, access: 'write_only' })),
      } as never);
      expect(outcome.outcome).toBe('refused');
      expect(JSON.stringify(outcome)).not.toContain(MARKER);
    }
  });

  it('is absent from every engine diagnostic the report carries', () => {
    // The evaluation path turns a refused value into `ENGINE_ERROR` with the path only. A report
    // is what a host logs, so the value must not survive there either.
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_dob', primitive: 'date', control: 'date' },
    ];
    const rule: CompiledRule = {
      ...NOTE_RULE,
      ruleId: 'r_dob',
      fieldId: 'f_dob',
      expr: { kind: 'path', path: 'f_dob' },
    };
    const report = evaluate(schema(fields, [rule]), { values: { f_dob: MARKER } }, {});
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(JSON.stringify(report)).not.toContain(MARKER);
    expect(report.diagnostics).toEqual([
      expect.objectContaining({
        code: 'ENGINE_ERROR',
        params: expect.objectContaining({ path: 'f_dob', detail: 'not a plain date' }),
      }),
    ]);
  });
});
