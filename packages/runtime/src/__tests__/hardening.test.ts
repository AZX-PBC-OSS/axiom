import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  canonicalHash,
  evaluate,
  exportSubmission,
  moneyAdd,
  parseDecimal,
  parseInstant,
  roundDecimal,
  sumDecimalTexts,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  ExprNode,
  FieldRef,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore, toProvenance } from '@azx-pbc/axiom-runtime/lookup';
import type { LookupTableDocument, ScalarPrimitive } from '@azx-pbc/axiom-runtime/lookup';

/**
 * Adversarial input at the boundaries this engine owns: the wire value reader, the
 * submission projection, the lookup store and the numeric primitives. Each case is a
 * value or table a real caller can produce, and each one has to fail closed with the
 * path of the offending value rather than travel into a report or a hash.
 */

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
  { fieldId: 'f_note', primitive: 'string', control: 'text' },
  { fieldId: 'f_secret', primitive: 'string', control: 'text' },
  {
    fieldId: 'f_wrap',
    primitive: 'record',
    fields: [
      { fieldId: 'f_inner', primitive: 'string', control: 'text' },
      { fieldId: 'f_hidden', primitive: 'string', control: 'text' },
    ],
  },
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row_key' },
    fields: [
      { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_row_note', primitive: 'string', control: 'text' },
    ],
  },
  { fieldId: 'f_photo', primitive: 'media_ref', control: 'media_capture' },
  { fieldId: 'f_at', primitive: 'instant', control: 'datetime' },
];

function schema(rules: readonly CompiledRule[] = []): CompiledSchema {
  return { schemaId: 'test_hardening', schemaVersion: 1, exprVersion: 1, fields: FIELDS, rules };
}

function validateRule(expr: ExprNode, fieldId = 'f_note'): CompiledRule {
  return {
    ruleId: 'r_check',
    kind: 'validate',
    scope: 'field',
    fieldId,
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.check',
    expr,
  };
}

const isBoolean = (path: string): ExprNode => ({
  kind: 'compare',
  op: '==',
  args: [
    { kind: 'path', path },
    { kind: 'literal', domain: 'string', value: 'x' },
  ],
});

const readsNote = validateRule(isBoolean('f_note'));

/** Runs an expression against one record and returns the ENGINE_ERROR detail, if any. */
function engineError(
  expr: ExprNode,
  values: Readonly<Record<string, unknown>>,
): string | undefined {
  const report = evaluate(schema([validateRule(expr)]), { values }, {});
  if (report.rules[0]?.status !== 'UNKNOWN') return undefined;
  const diagnostic = report.diagnostics.find((entry) => entry.code === 'ENGINE_ERROR');
  const path = diagnostic?.params?.['path'];
  return typeof path === 'string' ? path : diagnostic === undefined ? undefined : '';
}

describe('wire values reaching a report', () => {
  it('refuses a sparse array instead of letting the report hash throw', () => {
    // A sparse payload: a hole at index 0, produced without a sparse literal.
    const sparse: unknown[] = [];
    sparse.length = 2;
    sparse[1] = 'x';
    expect(engineError(readsNote.expr, { f_note: sparse })).toBe('f_note[0]');
  });

  it('refuses a value whose string has an unpaired surrogate', () => {
    expect(engineError(readsNote.expr, { f_note: '\ud800' })).toBe('f_note');
  });

  it('refuses a non-plain object such as a class instance', () => {
    class Wrapped {
      readonly value = 'x';
    }
    expect(engineError(readsNote.expr, { f_note: new Wrapped() })).toBe('f_note');
  });

  it('refuses a JSON float where a canonical value is required', () => {
    expect(engineError(readsNote.expr, { f_note: 1.5 })).toBe('f_note');
  });

  it('keeps a member named __proto__ as data and refuses it when undeclared', () => {
    // Reading the container validates its declared members, so the smuggled member is
    // refused instead of becoming the record's prototype.
    const declared = validateRule(isBoolean('f_wrap'), 'f_wrap');
    const proto = JSON.parse('{"__proto__": {"polluted": true}}') as Record<string, unknown>;
    const report = evaluate(schema([declared]), { values: { f_wrap: proto } }, {});
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics[0]?.code).toBe('ENGINE_ERROR');
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('refuses an undeclared record member and an undeclared array item member', () => {
    const record = validateRule(isBoolean('f_wrap'), 'f_wrap');
    const undeclaredMember = evaluate(
      schema([record]),
      { values: { f_wrap: { f_inner: 'x', f_extra: 'y' } } },
      {},
    );
    expect(undeclaredMember.diagnostics[0]?.code).toBe('ENGINE_ERROR');
    expect(undeclaredMember.rules[0]?.status).toBe('UNKNOWN');

    const item = validateRule(isBoolean('f_rows'), 'f_rows');
    const undeclaredItemMember = evaluate(
      schema([item]),
      { values: { f_rows: [{ f_row_key: 'r1', f_row_note: 'x', f_extra: 'y' }] } },
      {},
    );
    expect(undeclaredItemMember.diagnostics[0]?.code).toBe('ENGINE_ERROR');
  });

  it('refuses an impossible instant and an open media_ref', () => {
    expect(engineError(isBoolean('f_at'), { f_at: '2026-02-30T00:00:00.000Z' })).toBe('f_at');
    expect(
      engineError(isBoolean('f_photo'), {
        f_photo: {
          id: 'm_photo',
          sha256: 'a'.repeat(64),
          mime: 'image/jpeg',
          byteSize: 1,
          tags: [],
          status: 'READY',
          geo: { lat: '1.5', lon: '2', accuracyM: '3' },
          surprise: true,
        },
      }),
    ).toBe('f_photo');
    expect(
      engineError(isBoolean('f_photo'), {
        f_photo: {
          id: 'm_photo',
          sha256: 'a'.repeat(64),
          mime: 'image/jpeg',
          byteSize: 1,
          tags: [],
          status: 'READY',
          geo: { lat: 1.5, lon: '2', accuracyM: '3' },
        },
      }),
    ).toBe('f_photo.geo.lat');
  });

  it('refuses a malformed host projection instead of hashing it', () => {
    expect(() =>
      evaluate(
        schema([readsNote]),
        {
          values: { f_note: 'x' },
          access: [{ fieldId: 'f_note', access: 'anything' } as never],
        },
        {},
      ),
    ).toThrow(AxiomError);
    expect(() =>
      evaluate(schema([readsNote]), { values: {}, sessionWrites: [{ fieldId: 7 } as never] }, {}),
    ).toThrow(AxiomError);
  });

  it('compares a null decimal as a value, not as an engine error', () => {
    const report = evaluate(
      schema([
        validateRule({
          kind: 'compare',
          op: '==',
          args: [
            { kind: 'path', path: 'f_amount' },
            { kind: 'literal', domain: 'decimal', value: '0' },
          ],
        }),
      ]),
      { values: { f_amount: null } },
      {},
    );
    expect(report.rules[0]?.status).toBe('FAIL');
    expect(report.diagnostics).toEqual([]);
  });

  it('does not compare a string with a decimal as equal', () => {
    const report = evaluate(
      schema([
        validateRule({
          kind: 'compare',
          op: '==',
          args: [
            { kind: 'literal', domain: 'decimal', value: '1.5' },
            { kind: 'literal', domain: 'string', value: '1.5' },
          ],
        }),
      ]),
      { values: {} },
      {},
    );
    expect(report.rules[0]?.status).toBe('FAIL');
  });
});

describe('required rules that cannot read their input', () => {
  it('reports the requirement as unsatisfied and records REQUIRED_UNKNOWN once', () => {
    // The rule kind is what decides the handling, so the expression only has to be one
    // that cannot be decided on this device. `present()` is the expression the compiler
    // will emit for a required rule once the language parser lands; the walking skeleton
    // does not implement it, and a comparison over an absent reading is the same state.
    const required: CompiledRule = {
      ruleId: 'r_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_note',
      evaluateOn: 'client',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'f_note' },
          { kind: 'literal', domain: 'string', value: 'x' },
        ],
      },
    };
    const report = evaluate(schema([required]), { values: {} }, {});
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics).toEqual([
      {
        code: 'REQUIRED_UNKNOWN',
        severity: 'warn',
        messageKey: 'runtime.required_unknown',
        ruleId: 'r_required',
        fieldId: 'f_note',
      },
    ]);
  });
});

describe('membership', () => {
  it('matches by value under the equality rule, not by shape', () => {
    const inList = (left: ExprNode, items: readonly ExprNode[]): ExprNode => ({
      kind: 'compare',
      op: 'in',
      args: [left, { kind: 'list', items }],
    });
    const check = (expr: ExprNode): string =>
      evaluate(schema([validateRule(expr)]), { values: {} }, {}).rules[0]?.status ?? 'missing';

    expect(
      check(
        inList({ kind: 'path', path: 'f_note' }, [
          { kind: 'literal', domain: 'string', value: 'a' },
          { kind: 'literal', domain: 'string', value: 'x' },
        ]),
      ),
      'absent left operand is undecided',
    ).toBe('UNKNOWN');
    expect(
      check(
        inList({ kind: 'literal', domain: 'string', value: 'x' }, [
          { kind: 'literal', domain: 'string', value: 'x' },
        ]),
      ),
    ).toBe('PASS');
    // The same text in another domain is a different value.
    expect(
      check(
        inList({ kind: 'literal', domain: 'decimal', value: '1.5' }, [
          { kind: 'literal', domain: 'string', value: '1.5' },
        ]),
      ),
    ).toBe('FAIL');
    // An integer member is a decimal member.
    expect(
      check(
        inList({ kind: 'literal', domain: 'integer', value: 1 }, [
          { kind: 'literal', domain: 'decimal', value: '1' },
        ]),
      ),
    ).toBe('PASS');
    expect(
      check(
        inList({ kind: 'literal', domain: 'string', value: 'z' }, [
          { kind: 'literal', domain: 'string', value: 'x' },
        ]),
      ),
    ).toBe('FAIL');
  });

  it('does not decide membership from a member the device does not hold', () => {
    const inList = (items: readonly ExprNode[]): ExprNode => ({
      kind: 'compare',
      op: 'in',
      args: [
        { kind: 'path', path: 'f_note' },
        { kind: 'list', items },
      ],
    });
    const status = (items: readonly ExprNode[], values: Readonly<Record<string, unknown>>) =>
      evaluate(schema([validateRule(inList(items))]), { values }, {}).rules[0]?.status;

    // `f_secret` is not held, so the member cannot be ruled out: a decided FAIL here would
    // block a submission on a reading the device never had.
    expect(status([{ kind: 'path', path: 'f_secret' }], { f_note: 'x' })).toBe('UNKNOWN');
    // UNKNOWN wins over DEFERRED whichever order the members are written in
    // `f_amount` is redacted, `f_secret` is not held.
    const redacted: readonly FieldRef[] = [{ fieldId: 'f_amount' }];
    const deferredThenUnknown: readonly ExprNode[] = [
      { kind: 'path', path: 'f_amount' },
      { kind: 'path', path: 'f_secret' },
    ];
    expect(
      evaluate(
        schema([validateRule(inList(deferredThenUnknown))]),
        { values: { f_note: 'x' }, redacted },
        {},
      ).rules[0]?.status,
    ).toBe('UNKNOWN');
    expect(
      evaluate(
        schema([validateRule(inList([...deferredThenUnknown].reverse()))]),
        { values: { f_note: 'x' }, redacted },
        {},
      ).rules[0]?.status,
    ).toBe('UNKNOWN');
    // A decided match still wins over an undetermined member: membership is existential.
    expect(
      status(
        [
          { kind: 'path', path: 'f_secret' },
          { kind: 'literal', domain: 'string', value: 'x' },
        ],
        { f_note: 'x' },
      ),
    ).toBe('PASS');
  });

  it('refuses a right operand that is not a list', () => {
    const report = evaluate(
      schema([
        validateRule({
          kind: 'compare',
          op: 'in',
          args: [
            { kind: 'literal', domain: 'string', value: 'x' },
            { kind: 'path', path: 'f_note' },
          ],
        }),
      ]),
      { values: { f_note: 'x' } },
      {},
    );
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics[0]?.code).toBe('ENGINE_ERROR');
  });
});

describe('submission projection', () => {
  it('does not leak a write_only member through a container of the wrong shape', () => {
    // `f_wrap` is declared as a record; an array payload would previously have been
    // exported verbatim, carrying `f_hidden` with it.
    expect(() =>
      exportSubmission(schema(), { values: { f_wrap: [{ f_hidden: 'stored-secret' }] } }),
    ).toThrow(AxiomError);
  });

  it('omits a write_only member from a readable record', () => {
    const exported = exportSubmission(schema(), {
      values: { f_wrap: { f_inner: 'visible', f_hidden: 'stored-secret' } },
      access: [{ fieldId: 'f_hidden', access: 'write_only' }],
    });
    expect(exported).toEqual({ f_wrap: { f_inner: 'visible' } });
  });

  it('never validates a value it may not export, so its shape cannot leak either', () => {
    expect(
      exportSubmission(schema(), {
        values: { f_wrap: [1, 2, 3] },
        access: [{ fieldId: 'f_wrap', access: 'hidden' }],
      }),
    ).toEqual({});
  });

  it('unlocks only the row written in this session', () => {
    const values = {
      f_rows: [
        { f_row_key: 'r_1', f_row_note: 'written now' },
        { f_row_key: 'r_2', f_row_note: 'stored secret' },
      ],
    };
    const access = [{ fieldId: 'f_row_note', access: 'write_only' as const }];
    expect(exportSubmission(schema(), { values, access })).toEqual({
      f_rows: [{ f_row_key: 'r_1' }, { f_row_key: 'r_2' }],
    });
    expect(
      exportSubmission(schema(), {
        values,
        access,
        sessionWrites: [{ fieldId: 'f_row_note', rowKey: 'r_1' }],
      }),
    ).toEqual({
      f_rows: [{ f_row_key: 'r_1', f_row_note: 'written now' }, { f_row_key: 'r_2' }],
    });
  });

  it('refuses a projection that states one reference twice', () => {
    expect(() =>
      evaluate(
        schema([readsNote]),
        {
          values: {},
          access: [
            { fieldId: 'f_note', access: 'read_only' },
            { fieldId: 'f_note', access: 'read_write' },
          ],
        },
        {},
      ),
    ).toThrow(/projected twice/);
  });

  it('fails closed when the projection states access only per row', () => {
    const report = evaluate(
      schema([readsNote]),
      {
        values: { f_note: 'secret' },
        access: [{ fieldId: 'f_note', rowKey: 'r_1', access: 'read_write' }],
      },
      {},
    );
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics[0]?.code).toBe('ACCESS_DENIED');
  });

  it('reports both container and member for a nested read', () => {
    const report = evaluate(
      schema([validateRule(isBoolean('f_wrap.f_inner'), 'f_wrap')]),
      { values: { f_wrap: { f_inner: 'x' } } },
      {},
    );
    expect(report.rules[0]?.fields).toEqual([{ fieldId: 'f_inner' }, { fieldId: 'f_wrap' }]);
  });

  it('refuses a read that goes through a hidden container, and reports every segment', () => {
    // `f_deep` is a record inside a record, so the read of `f_deep_mid.f_deep_leaf`
    // traverses `f_deep_mid`: a `hidden` field is not delivered at all,
    // so reading *through* one is refused rather than only reading it as a target.
    const deep: readonly CompiledField[] = [
      {
        fieldId: 'f_deep',
        primitive: 'record',
        fields: [
          {
            fieldId: 'f_deep_mid',
            primitive: 'record',
            fields: [{ fieldId: 'f_deep_leaf', primitive: 'string', control: 'text' }],
          },
        ],
      },
    ];
    const deepSchema: CompiledSchema = {
      schemaId: 'test_deep',
      schemaVersion: 1,
      exprVersion: 1,
      fields: deep,
      // A compute rule, so the value the read reached would be reported, not just its
      // outcome: this is the shape in which a hidden member's value leaves the device.
      rules: [
        {
          ruleId: 'r_deep',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_deep_leaf',
          evaluateOn: 'client',
          expr: { kind: 'path', path: 'f_deep.f_deep_mid.f_deep_leaf' },
        },
      ],
    };
    const values = { f_deep: { f_deep_mid: { f_deep_leaf: 'x' } } };

    const readable = evaluate(deepSchema, { values }, {});
    expect(readable.rules[0]?.status).toBe('PASS');
    expect(readable.rules[0]?.value).toBe('x');
    expect(readable.rules[0]?.fields).toEqual([
      { fieldId: 'f_deep' },
      { fieldId: 'f_deep_leaf' },
      { fieldId: 'f_deep_mid' },
    ]);
    expect(readable.access.map((entry) => entry.fieldId)).toEqual([
      'f_deep',
      'f_deep_leaf',
      'f_deep_mid',
    ]);

    const hiddenMiddle = evaluate(
      deepSchema,
      {
        values,
        access: [{ fieldId: 'f_deep_mid', access: 'hidden' }],
      },
      {},
    );
    expect(hiddenMiddle.rules[0]?.status).toBe('UNKNOWN');
    // The value never reaches the report, and the refusal is named.
    expect(hiddenMiddle.rules[0]?.value).toBeNull();
    expect(hiddenMiddle.diagnostics).toEqual([
      expect.objectContaining({ code: 'ACCESS_DENIED', fieldId: 'f_deep_mid' }),
    ]);
    expect(hiddenMiddle.access.find((entry) => entry.fieldId === 'f_deep_mid')?.access).toBe(
      'hidden',
    );

    // A container redacted in the middle defers the read rather than answering it
    // (: redaction is resolved per field, never inherited).
    const redactedMiddle = evaluate(
      deepSchema,
      {
        values,
        redacted: [{ fieldId: 'f_deep_mid' }],
      },
      {},
    );
    expect(redactedMiddle.rules[0]?.status).toBe('DEFERRED');
    expect(redactedMiddle.rules[0]?.value).toBeNull();
  });

  it('withholds an array container that has a row-scoped restriction beside a field-wide entry', () => {
    const values = {
      f_rows: [
        { f_row_key: 'r_1', f_row_note: 'visible' },
        { f_row_key: 'r_2', f_row_note: 'restricted' },
      ],
    };
    const access = [
      { fieldId: 'f_rows', access: 'read_write' as const },
      { fieldId: 'f_rows', rowKey: 'r_2', access: 'hidden' as const },
    ];
    // a container read carries every row, so the field-wide entry cannot
    // answer for it while one row is restricted. The read is refused rather than answered
    // with both rows, and the restricted one never reaches the report.
    const report = evaluate(
      schema([validateRule(isBoolean('f_rows'), 'f_rows')]),
      { values, access },
      {},
    );
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.rules[0]?.value).toBeUndefined();
    expect(report.diagnostics).toEqual([
      expect.objectContaining({ code: 'ACCESS_DENIED', fieldId: 'f_rows' }),
    ]);
    // The submission projection applies the same answer: the container is withheld whole.
    expect(exportSubmission(schema(), { values, access })).toEqual({});
  });

  it('reads and exports a container whose per-row entry withholds no value', () => {
    // /: `read_only` permits the read and refuses only the
    // write, so a row that is merely locked withholds nothing a container read would
    // deliver. The container's own entry states `read_write`, and the host asked to export
    // a submission whose every row this caller may read.
    const values = {
      f_rows: [
        { f_row_key: 'r_1', f_row_note: 'first' },
        { f_row_key: 'r_2', f_row_note: 'second' },
      ],
    };
    const access = [
      { fieldId: 'f_rows', access: 'read_write' as const },
      { fieldId: 'f_rows', rowKey: 'r_2', access: 'read_only' as const },
    ];
    const report = evaluate(
      schema([validateRule(isBoolean('f_rows'), 'f_rows')]),
      { values, access },
      {},
    );
    // The read happened: comparing a list with a string is false, and no read was denied.
    expect(report.diagnostics).toEqual([]);
    expect(report.rules[0]?.status).toBe('FAIL');
    expect(report.access).toEqual([{ fieldId: 'f_rows', access: 'read_write' }]);
    expect(exportSubmission(schema(), { values, access })).toEqual({ f_rows: values.f_rows });
  });

  it('withholds one member of a restricted row and decides the container', () => {
    const values = {
      f_rows: [
        { f_row_key: 'r_1', f_row_note: 'first' },
        { f_row_key: 'r_2', f_row_note: 'restricted' },
      ],
    };
    // The entry restricts one member of one row. Access is answered for a
    // `(member, rowKey)` reference, so the container read carries every member it may read and
    // removes the one it may not: the rule about the container decides, and `restricted` never
    // reaches the report. A field-level read of the member itself cannot name a row, so that
    // read still fails closed; the submission drops only the member, because the row itself
    // may be written.
    const access = [{ fieldId: 'f_row_note', rowKey: 'r_2', access: 'hidden' as const }];
    const report = evaluate(
      schema([validateRule(isBoolean('f_rows'), 'f_rows')]),
      { values, access },
      {},
    );
    // The container was read: a list compared with a string is false, and no row was withheld
    // whole for a restriction on one member of one row.
    expect(report.rules[0]?.status).toBe('FAIL');
    expect(report.diagnostics).toEqual([
      expect.objectContaining({ code: 'ACCESS_DENIED', fieldId: 'f_row_note' }),
    ]);
    expect(JSON.stringify(report)).not.toContain('restricted');

    const member = evaluate(
      schema([validateRule(isBoolean('f_row_note'), 'f_row_note')]),
      { values, access },
      {},
    );
    expect(member.rules[0]?.status).toBe('UNKNOWN');

    expect(exportSubmission(schema(), { values, access })).toEqual({
      f_rows: [{ f_row_key: 'r_1', f_row_note: 'first' }, { f_row_key: 'r_2' }],
    });
  });

  it('withholds a container until the session writes the write_only row it carries', () => {
    const values = {
      f_rows: [
        { f_row_key: 'r_1', f_row_note: 'first' },
        { f_row_key: 'r_2', f_row_note: 'typed now' },
      ],
    };
    const access = [
      { fieldId: 'f_rows', access: 'read_write' as const },
      { fieldId: 'f_rows', rowKey: 'r_2', access: 'write_only' as const },
    ];
    const sessionWrites = [{ fieldId: 'f_rows', rowKey: 'r_2' }];
    const reads = (writes: readonly FieldRef[]): ReturnType<typeof evaluate> =>
      evaluate(
        schema([validateRule(isBoolean('f_rows'), 'f_rows')]),
        { values, access, sessionWrites: writes },
        {},
      );

    // a stored write-only value is withheld, so the container cannot carry
    // its row and the read is refused rather than answered with every row including it.
    expect(reads([]).rules[0]?.status).toBe('UNKNOWN');
    expect(exportSubmission(schema(), { values, access })).toEqual({});

    // Once the session wrote that row its value is deliverable, so the container is too.
    expect(reads(sessionWrites).rules[0]?.status).toBe('FAIL');
    expect(reads(sessionWrites).diagnostics).toEqual([]);
    expect(exportSubmission(schema(), { values, access, sessionWrites })).toEqual({
      f_rows: values.f_rows,
    });
  });

  it('defers a container whose member is redacted for one row', () => {
    // The host holds `f_row_note` for row `r_2` server-side, so it omits that member from
    // the row it sends. makes `redacted` per `(fieldId, rowKey?)` and
    // makes a read of a redacted path `DEFERRED`; the container carries that
    // row, so delivering the list would let a rule decide on a value the server holds
    // instead of deferring it.
    const values = {
      f_rows: [{ f_row_key: 'r_1', f_row_note: 'first' }, { f_row_key: 'r_2' }],
    };
    const read = (redacted: readonly { readonly fieldId: string; readonly rowKey: string }[]) =>
      evaluate(schema([validateRule(isBoolean('f_rows'), 'f_rows')]), { values, redacted }, {});

    for (const redacted of [
      [{ fieldId: 'f_row_note', rowKey: 'r_2' }],
      [{ fieldId: 'f_rows', rowKey: 'r_2' }],
    ]) {
      const report = read(redacted);
      expect(report.diagnostics).toEqual([]);
      expect(report.rules[0]?.status).toBe('DEFERRED');
    }
  });
});

describe('lookup clock binding', () => {
  const behaviorTable: LookupTableDocument = {
    tableId: 't_threshold',
    tableVersion: 1,
    binding: 'behavior',
    kind: 'lookup',
    hitPolicy: 'UNIQUE',
    columns: [
      { columnId: 'c_band', primitive: 'string', role: 'key' },
      { columnId: 'c_limit', primitive: 'decimal', role: 'output' },
    ],
    rows: [{ rowId: 'row_a', key: ['a'], output: { c_limit: '10' } }],
  };

  const dataTable: LookupTableDocument = {
    tableId: 't_price',
    tableVersion: 1,
    binding: 'data',
    kind: 'lookup',
    hitPolicy: 'UNIQUE',
    effectiveFrom: '2026-01-01',
    effectiveTo: '2027-01-01',
    columns: [
      { columnId: 'c_code', primitive: 'string', role: 'key' },
      { columnId: 'c_price', primitive: 'money', role: 'output' },
    ],
    rows: [
      {
        rowId: 'row_1',
        key: ['A1'],
        output: { c_price: { minor: '1050', currency: 'AUD', scale: 2 } },
      },
    ],
  };

  it('refuses an effective range on a behavior table', () => {
    expect(
      () =>
        new MemoryLookupStore([
          { ...behaviorTable, effectiveFrom: '2026-01-01', effectiveTo: '2027-01-01' },
        ]),
    ).toThrow(/behavior-bound/);
  });

  it('refuses a data table without both bounds, or with an empty range', () => {
    const noUpperBound: LookupTableDocument = { ...dataTable };
    delete (noUpperBound as { effectiveTo?: string }).effectiveTo;
    expect(() => new MemoryLookupStore([noUpperBound])).toThrow(
      /must declare effectiveFrom and effectiveTo/,
    );
    expect(
      () =>
        new MemoryLookupStore([
          { ...dataTable, effectiveFrom: '2027-01-01', effectiveTo: '2027-01-01' },
        ]),
    ).toThrow(/empty effective range/);
  });

  it.each<{
    readonly primitive: ScalarPrimitive;
    readonly value: string;
    readonly expected: RegExp;
  }>([
    { primitive: 'decimal', value: '1.50', expected: /column c_code:.*canonical decimal/ },
    { primitive: 'date', value: '2026-02-30', expected: /column c_code:.*not a civil date/ },
    {
      primitive: 'instant',
      value: '2026-11-20T14:05:00Z',
      expected: /column c_code:.*instant must be YYYY-MM-DDTHH:mm:ss\.sssZ/,
    },
  ])(
    'refuses a $primitive key spelled non-canonically as $value',
    ({ primitive, value, expected }) => {
      // the column primitive decides the spelling, and a non-canonical one
      // would index the row under a key no caller can ever reproduce.
      const table: LookupTableDocument = {
        ...dataTable,
        columns: [
          { columnId: 'c_code', primitive, role: 'key' },
          { columnId: 'c_price', primitive: 'money', role: 'output' },
        ],
        rows: [
          {
            rowId: 'row_1',
            key: [value],
            output: { c_price: { minor: '1050', currency: 'AUD', scale: 2 } },
          },
        ],
      };
      expect(() => new MemoryLookupStore([table])).toThrow(expected);
    },
  );

  it('refuses an output column value spelled non-canonically', () => {
    // The output side shares the same check: a value indexed under no key still records
    // provenance, so it has to be the one canonical spelling a verifier can reproduce.
    const table: LookupTableDocument = {
      ...dataTable,
      columns: [
        { columnId: 'c_code', primitive: 'string', role: 'key' },
        { columnId: 'c_price', primitive: 'decimal', role: 'output' },
      ],
      rows: [{ rowId: 'row_1', key: ['A1'], output: { c_price: '1.50' } }],
    };
    expect(() => new MemoryLookupStore([table])).toThrow(/column c_price:.*canonical decimal/);
  });

  it('refuses a row whose key or output does not match its declared column primitive', () => {
    expect(
      () =>
        new MemoryLookupStore([
          {
            ...dataTable,
            rows: [
              {
                rowId: 'row_1',
                key: ['A1'],
                output: { c_price: { minor: '1050', currency: 'AUD', scale: 2 } },
              },
            ],
            columns: [
              { columnId: 'c_code', primitive: 'decimal', role: 'key' },
              { columnId: 'c_price', primitive: 'money', role: 'output' },
            ],
          },
        ]),
    ).toThrow(/column c_code/);
    expect(
      () =>
        new MemoryLookupStore([
          {
            ...dataTable,
            rows: [{ rowId: 'row_1', key: ['A1'], output: { c_price: 'not money' } }],
          },
        ]),
    ).toThrow(/column c_price/);
    expect(
      () =>
        new MemoryLookupStore([
          {
            ...dataTable,
            rows: [{ rowId: 'row_1', key: ['A1'], output: { c_other: 'x' } }],
          },
        ]),
    ).toThrow(/output members do not match/);
  });

  it('refuses an as-of date on a behavior table and records none in provenance', () => {
    const store = new MemoryLookupStore([behaviorTable]);
    expect(() => store.resolve('t_threshold', ['a'], '2026-05-01')).toThrow(/behavior-bound/);
    const hit = store.resolve('t_threshold', ['a']);
    expect(hit.outcome).toBe('HIT');
    if (hit.outcome !== 'HIT') return;
    expect(hit.table).not.toHaveProperty('asOfDate');
    expect(toProvenance(hit)).not.toHaveProperty('asOfDate');
  });

  it('requires an as-of date on a data table and records it in provenance', () => {
    const store = new MemoryLookupStore([dataTable]);
    expect(store.resolve('t_price', ['A1'])).toEqual({
      outcome: 'STALE',
      reason: 'missing_as_of',
      tableId: 't_price',
    });
    const hit = store.resolve('t_price', ['A1'], '2026-06-01');
    expect(hit.outcome).toBe('HIT');
    if (hit.outcome !== 'HIT') return;
    expect(hit.table.asOfDate).toBe('2026-06-01');
    expect(toProvenance(hit)).toMatchObject({ asOfDate: '2026-06-01', hit: true });
  });
});

describe('numeric primitives', () => {
  it('counts significant digits, not padded zeros', () => {
    // 10^34 has one significant digit and is exactly representable at 34 digits.
    expect(parseDecimal(`1${'0'.repeat(34)}`).toFixed()).toBe(`1${'0'.repeat(34)}`);
    // 35 significant digits is over budget and must fail rather than round.
    expect(() => parseDecimal('12345678901234567890123456789012345')).toThrow(/significant digits/);
  });

  it('refuses non-canonical decimal text instead of normalising it', () => {
    expect(() => sumDecimalTexts(['01' as never])).toThrow(/canonical decimal/);
    expect(() => sumDecimalTexts(['1.50' as never])).toThrow(/canonical decimal/);
  });

  it('refuses an unknown rounding mode instead of defaulting to half_up', () => {
    expect(() => roundDecimal('1.5' as never, 0, 'nearest' as never)).toThrow(/rounding mode/);
  });

  it('normalises a negative-zero money scale', () => {
    expect(
      moneyAdd(
        { minor: '1', currency: 'AUD', scale: -0 },
        { minor: '1', currency: 'AUD', scale: 0 },
      ).scale,
    ).toBe(0);
    expect(
      canonicalHash(
        moneyAdd(
          { minor: '1', currency: 'AUD', scale: -0 },
          { minor: '1', currency: 'AUD', scale: 0 },
        ),
      ),
    ).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses a civil date whose year the wire cannot spell', () => {
    expect(() => parseInstant('9999-12-31T23:59:59.999Z')).not.toThrow();
    expect(() => parseInstant('2026-12-31T24:00:00.000Z')).toThrow(/instant/);
  });

  it('refuses an own property whose value is undefined instead of reading it as absent', () => {
    // makes `undefined` invalid input. Treating `{ f_note: undefined }` as
    // absent would let a caller make `absent(f_note)` true by supplying a malformed value
    // rather than omitting the member.
    const input = { values: { f_note: undefined } } as unknown as EvaluationInput;
    const report = evaluate(schema([validateRule({ kind: 'path', path: 'f_note' })]), input, {});
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics.map((diagnostic) => diagnostic.code)).toContain('ENGINE_ERROR');
  });

  it('refuses a nested member whose value is undefined', () => {
    const input = {
      values: { f_wrap: { f_inner: undefined } },
    } as unknown as EvaluationInput;
    const report = evaluate(
      schema([validateRule({ kind: 'path', path: 'f_wrap.f_inner' })]),
      input,
      {},
    );
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics.map((diagnostic) => diagnostic.code)).toContain('ENGINE_ERROR');
  });
});
