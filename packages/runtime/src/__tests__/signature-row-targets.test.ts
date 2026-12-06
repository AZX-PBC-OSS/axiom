import { describe, expect, it } from 'vitest';
import { evaluate, signatureBinding, verifySignature } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  StoredSignature,
} from '@azx-pbc/axiom-runtime';

/**
 * Adversarial regressions for row-scoped rules, comprehension reads and tamper-evident
 * digests. Each case names the assumption it attacks, not the code path it covers.
 */

const string = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });
const int = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const fieldPath = (value: string): ExprNode => ({ kind: 'path', path: value });
const equal = (left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op: '==',
  args: [left, right],
});
const digest = (targets: readonly ExprNode[], version: number): ExprNode => ({
  kind: 'call',
  op: 'digest',
  args: [{ kind: 'list', items: targets }, int(version)],
});

function schema(
  fields: readonly CompiledField[],
  rules: readonly CompiledRule[],
  schemaVersion = 1,
): CompiledSchema {
  return {
    schemaId: 'signature_row_targets',
    schemaVersion,
    exprVersion: 1,
    // `verifySignature` is checked against the field the signature was captured at, so every
    // case carries the declaration even when it never verifies one.
    fields: [
      ...fields,
      { fieldId: 'f_signature', primitive: 'signature_ref', control: 'signature_capture' },
    ],
    rules,
  };
}

/** The one retained artifact a verification resolves by its recorded version. */
function catalogueOf(compiled: CompiledSchema): ReadonlyMap<number, CompiledSchema> {
  return new Map([[compiled.schemaVersion, compiled]]);
}

function itemRule(fieldId: string, expr: ExprNode): CompiledRule {
  return {
    ruleId: 'r_row',
    kind: 'validate',
    scope: 'item',
    fieldId,
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.row',
    expr,
  };
}

const NESTED_ADDRESS: readonly CompiledField[] = [
  {
    fieldId: 'f_address',
    primitive: 'record',
    fields: [{ fieldId: 'f_street', primitive: 'string', control: 'text' }],
  },
];

const NESTED_LINES: readonly CompiledField[] = [
  {
    fieldId: 'f_contract',
    primitive: 'record',
    fields: [
      {
        fieldId: 'f_lines',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_line_key' },
        fields: [
          { fieldId: 'f_line_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        ],
      },
    ],
  },
];

const ROWS: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row_key' },
    fields: [
      { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    ],
  },
];

describe('a fieldId names a field, never a path', () => {
  it('verifies a signature over a field declared inside a record', () => {
    // makes fieldIds unique across nesting, and binds the value
    // behind the `(fieldId, rowKey?)` pair; verification therefore has to resolve the identifier
    // to the declaration path it names instead of reading it as a root-level path.
    const target = { fieldId: 'f_street' };
    // Computed independently (JCS + SHA-256) from the formula in, so a wrong
    // implementation cannot verify against itself.
    const dataHash = '7a10654e6ec28042bc132e1a98f250ac08da57aafa225503b8d62f08a9cc0e1f';
    const stored: StoredSignature = {
      coveredTargets: [target],
      schemaVersion: 2,
      dataHash,
    };
    expect(
      verifySignature(
        catalogueOf(schema(NESTED_ADDRESS, [], 2)),
        { values: { f_address: { f_street: 'Main St' } } },
        'f_signature',
        stored,
      ),
    ).toEqual({ kind: 'verified', dataHash });
  });

  it('verifies a covered value this session wrote over a redaction', () => {
    const target = { fieldId: 'f_street' };
    const dataHash = signatureBinding([{ target, value: 'Mine' }], 2);
    const stored: StoredSignature = {
      coveredTargets: [target],
      schemaVersion: 2,
      dataHash,
    };
    expect(
      verifySignature(
        catalogueOf(schema(NESTED_ADDRESS, [], 2)),
        {
          values: { f_address: { f_street: 'Mine' } },
          redacted: [{ fieldId: 'f_street' }],
          sessionWrites: [{ fieldId: 'f_street' }],
        },
        'f_signature',
        stored,
      ),
    ).toEqual({ kind: 'verified', dataHash });
  });

  it('produces the digest the same binding verifies for a record member', () => {
    const report = evaluate(
      schema(NESTED_ADDRESS, [
        {
          ruleId: 'r_digest',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.check',
          expr: equal(
            digest([fieldPath('f_address.f_street')], 2),
            string('7a10654e6ec28042bc132e1a98f250ac08da57aafa225503b8d62f08a9cc0e1f'),
          ),
        },
      ]),
      { values: { f_address: { f_street: 'Main St' } } },
      {},
    );
    expect(report.rules[0]?.status, JSON.stringify(report.diagnostics)).toBe('PASS');
  });

  it('evaluates an item rule over an array nested in a record', () => {
    const report = evaluate(
      schema(NESTED_LINES, [itemRule('f_lines', equal(fieldPath('$it.f_qty'), int(1)))]),
      {
        values: {
          f_contract: {
            f_lines: [
              { f_line_key: 'l_1', f_qty: 1 },
              { f_line_key: 'l_2', f_qty: 2 },
            ],
          },
        },
      },
      {},
    );
    expect(report.rules.map((result) => [result.rowKey, result.status])).toEqual([
      ['l_1', 'PASS'],
      ['l_2', 'FAIL'],
    ]);
  });

  it('binds a covered target of a row inside a nested array', () => {
    const values = { f_contract: { f_lines: [{ f_line_key: 'l_1', f_qty: 1 }] } };
    const report = evaluate(
      schema(NESTED_LINES, [
        itemRule(
          'f_lines',
          equal(
            digest([fieldPath('$it.f_qty')], 1),
            string('f6c92af79548a8a592984cdf655ee5532f562d58b14d25df717eddbb4baa83da'),
          ),
        ),
      ]),
      { values },
      {},
    );
    expect(report.rules[0]?.status, JSON.stringify(report.diagnostics)).toBe('PASS');
    expect(
      verifySignature(catalogueOf(schema(NESTED_LINES, [])), { values }, 'f_signature', {
        coveredTargets: [{ fieldId: 'f_qty', rowKey: 'l_1' }],
        schemaVersion: 1,
        dataHash: 'f6c92af79548a8a592984cdf655ee5532f562d58b14d25df717eddbb4baa83da',
      }),
    ).toEqual({
      kind: 'verified',
      dataHash: 'f6c92af79548a8a592984cdf655ee5532f562d58b14d25df717eddbb4baa83da',
    });
  });
});

describe('an assigned covered row uses the verification manifest', () => {
  it('verifies the value the session id names and refuses to guess without one', () => {
    const assigned: CompiledField = {
      fieldId: 'f_assigned',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [{ fieldId: 'f_assigned_qty', primitive: 'integer', control: 'integer' }],
    };
    const compiled = schema([assigned], []);
    const target = { fieldId: 'f_assigned_qty', rowKey: 'row-a' } as const;
    const dataHash = signatureBinding([{ target, value: 2 }], 1);
    const stored: StoredSignature = { coveredTargets: [target], schemaVersion: 1, dataHash };
    const input = { values: { f_assigned: [{ f_assigned_qty: 2 }] } };
    expect(verifySignature(catalogueOf(compiled), input, 'f_signature', stored).kind).toBe(
      'unverifiable',
    );
    expect(
      verifySignature(catalogueOf(compiled), input, 'f_signature', stored, {
        assignedRowKeys: (fieldId) => (fieldId === 'f_assigned' ? ['row-a'] : undefined),
      }),
    ).toEqual({ kind: 'verified', dataHash });
  });
});

describe('reads[] contains every path a comprehension read', () => {
  it('reports the member read through the prescribed `xs ?? []` source', () => {
    // tells an author who means "no items recorded" to write `xs ?? []`, so the
    // source a binder iterates is a `??` node rather than a bare path. still
    // requires every path read through the binder to be reported.
    const report = evaluate(
      schema(ROWS, [
        {
          ruleId: 'r_all',
          kind: 'validate',
          scope: 'array',
          fieldId: 'f_rows',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.rows',
          expr: {
            kind: 'call',
            op: 'all',
            args: [
              {
                kind: 'comprehension',
                binder: { name: 'row' },
                source: {
                  kind: 'coalesce',
                  args: [fieldPath('f_rows'), { kind: 'list', items: [] }],
                },
                predicate: equal(fieldPath('row.f_qty'), int(1)),
              },
            ],
          },
        },
      ]),
      { values: { f_rows: [{ f_row_key: 'r_1', f_qty: 1 }] } },
      {},
    );
    expect(report.rules[0]?.status).toBe('PASS');
    expect(report.rules[0]?.fields).toEqual([{ fieldId: 'f_qty' }, { fieldId: 'f_rows' }]);
  });
});

describe('a row-scoped read names a row of the item, not its container', () => {
  it('leaves the array field without a rowKey and keys the member it read', () => {
    // set is `(fieldId, rowKey?)`. The expression read row `r_1`'s `f_qty`;
    // the array `f_rows` is a container, so `f_rows@r_1` would name a member of a row that does
    // not exist and a host indexing dependencies by row would carry a phantom entry.
    const report = evaluate(
      schema(ROWS, [itemRule('f_rows', equal(fieldPath('$it.f_qty'), int(1)))]),
      { values: { f_rows: [{ f_row_key: 'r_1', f_qty: 1 }] } },
      {},
    );
    expect(report.rules[0]?.fields).toEqual([
      { fieldId: 'f_qty', rowKey: 'r_1' },
      { fieldId: 'f_rows' },
    ]);
  });
});

describe('a row target needs its row; a fieldId alone never selects one', () => {
  it('is unverifiable for an item member covered without a rowKey', () => {
    // Resolving `f_qty` to its declaration path must not turn an item member into a
    // record-level read of whatever member happens to share the identifier.
    const result = verifySignature(
      catalogueOf(schema(ROWS, [])),
      { values: { f_rows: [{ f_row_key: 'r_1', f_qty: 2 }] } },
      'f_signature',
      {
        coveredTargets: [{ fieldId: 'f_qty' }],
        schemaVersion: 1,
        dataHash: '9d7050e6b1c17cf5b43cdbb5c876d167bfe22a87fc7a52126ba29d564b0547cd',
      },
    );
    expect(result.kind).toBe('unverifiable');
  });

  it('is unverifiable when the row it names withholds one of its members', () => {
    // The row-target read indexes the item's members directly ( binds the value
    // behind the pair), so the only thing refusing a withheld member is the container read that
    // precedes it: one per-row entry makes the field-wide question `hidden`.
    const result = verifySignature(
      catalogueOf(schema(ROWS, [])),
      {
        values: { f_rows: [{ f_row_key: 'r_1', f_qty: 2 }] },
        access: [{ fieldId: 'f_qty', rowKey: 'r_1', access: 'hidden' }],
      },
      'f_signature',
      {
        coveredTargets: [{ fieldId: 'f_qty', rowKey: 'r_1' }],
        schemaVersion: 1,
        dataHash: '9d7050e6b1c17cf5b43cdbb5c876d167bfe22a87fc7a52126ba29d564b0547cd',
      },
    );
    expect(result.kind).toBe('unverifiable');
  });
});

describe('a coverage refusal names the row it refused', () => {
  it("keys the stored targets by the row key's wire type", () => {
    // The refusal is the only place a host learns which targets a stored signature bound, so it
    // has to spell a row the way every other reference is spelled. `String(rowKey)` made the
    // integer row `1` and the text row `"1"` one string, and the refusal then named one row twice
    // instead of the two it refused.
    const compiled: CompiledSchema = {
      schemaId: 'signature_row_targets',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        ...ROWS,
        {
          fieldId: 'f_signature',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_qty'],
        },
      ],
      rules: [],
    };
    const result = verifySignature(
      catalogueOf(compiled),
      { values: { f_rows: [{ f_row_key: 'r_1', f_qty: 2 }] } },
      'f_signature',
      {
        coveredTargets: [
          { fieldId: 'f_qty', rowKey: 1 },
          { fieldId: 'f_qty', rowKey: '1' },
        ],
        schemaVersion: 1,
        dataHash: '9d7050e6b1c17cf5b43cdbb5c876d167bfe22a87fc7a52126ba29d564b0547cd',
      },
    );
    if (result.kind !== 'uncovered') throw new Error(`expected uncovered, got ${result.kind}`);
    expect(result.declaredTargets).toEqual(['f_qty']);
    expect(result.actualTargets).toEqual(['f_qty@number:1', 'f_qty@string:1']);
  });
});
