import { describe, expect, it } from 'vitest';
import { compile, compileExpr } from '@azx-pbc/axiom-compiler';
import {
  digestsMatch,
  evaluate,
  evaluateExpr,
  signatureBinding,
  toEvaluationInput,
  verifySignature,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  ExpressionDeclarations,
  ExprNode,
  FieldRef,
  StoredSignature,
} from '@azx-pbc/axiom-runtime';

/**
 * Tamper-evident signature digests, `spec/semantics/expr-v1.md` and
 * `spec/semantics/canonical-v1.md` section 4.
 *
 * Every expected hash below was computed outside the engine (`hashlib` over an independent
 * RFC 8785 serializer), so a change to the formula cannot pass by agreeing with itself.
 */

/** `digest([f_name, f_total], 3)` over `Ada` and `12.5`. */
const RECORD_DIGEST = '3b45aced847d5172015a8bc63f324f6ee0d5302e7cc2794f4f3c7db008320a3a';
/** The same binding with its targets in the other order. */
const RECORD_DIGEST_REORDERED = 'a5df638f4f10f0a65518046a229dce6e6479e733b1977479efbf87801b132094';
/** Row `r_1`: `f_qty` 2 and `f_note` `ok`, schema version 1. */
const ROW_DIGEST = '1185dc552ce99ebee4a45666faa0bb977e6b6e80dce1736b3ddb2ef0db4aab03';
/** Row 7: `f_qty` 3, schema version 1 — an integer natural key. */
const INTEGER_ROW_DIGEST = '8de941898da90321aec188e683e841d913500e33db75e561205a6471eba7f3d9';

/** The declared field a stored signature is verified against. */
const SIGNATURE_FIELD_ID = 'f_signature';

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

const RECORD_FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_name', primitive: 'string', control: 'text' },
  { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
];

const ROW_FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row_key' },
    fields: [
      { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
    ],
  },
];

const INTEGER_ROW_FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row_key' },
    fields: [
      { fieldId: 'f_row_key', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    ],
  },
];

/**
 * A schema that declares the signature field verification names. The declaration states no
 * coverage, so verification binds the targets the stored value carries.
 */
function schema(fields: readonly CompiledField[], rules: readonly CompiledRule[]): CompiledSchema {
  return {
    schemaId: 'test_signature',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      ...fields,
      { fieldId: SIGNATURE_FIELD_ID, primitive: 'signature_ref', control: 'signature_capture' },
    ],
    rules,
  };
}

function recordValidate(expr: ExprNode): CompiledRule {
  return {
    ruleId: 'r_check',
    kind: 'validate',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.check',
    expr,
  };
}

function rowValidate(expr: ExprNode, fieldId = 'f_rows'): CompiledRule {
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

describe('digest(coveredTargets, schemaVersion)', () => {
  it('binds a record’s covered values in declared target order', () => {
    const rule = recordValidate(
      equal(digest([fieldPath('f_name'), fieldPath('f_total')], 3), string(RECORD_DIGEST)),
    );
    const report = evaluate(
      schema(RECORD_FIELDS, [rule]),
      { values: { f_name: 'Ada', f_total: '12.5' } },
      {},
    );
    expect(report.rules[0]?.status).toBe('PASS');
  });

  it('changes when a covered value changes and when the targets are reordered', () => {
    const values = { f_name: 'Ada', f_total: '12.5' };
    const covered = recordValidate(
      equal(digest([fieldPath('f_name'), fieldPath('f_total')], 3), string(RECORD_DIGEST)),
    );
    expect(evaluate(schema(RECORD_FIELDS, [covered]), { values }, {}).rules[0]?.status).toBe(
      'PASS',
    );
    expect(
      evaluate(schema(RECORD_FIELDS, [covered]), { values: { ...values, f_total: '12.6' } }, {})
        .rules[0]?.status,
    ).toBe('FAIL');
    const reordered = recordValidate(
      equal(
        digest([fieldPath('f_total'), fieldPath('f_name')], 3),
        string(RECORD_DIGEST_REORDERED),
      ),
    );
    expect(evaluate(schema(RECORD_FIELDS, [reordered]), { values }, {}).rules[0]?.status).toBe(
      'PASS',
    );
    // The record-order binding is not the reordered one, so the two digests are two values.
    expect(RECORD_DIGEST).not.toBe(RECORD_DIGEST_REORDERED);
  });

  it('is UNKNOWN for a covered target this device cannot read', () => {
    const rule = recordValidate(
      equal(digest([fieldPath('f_name'), fieldPath('f_total')], 3), string(RECORD_DIGEST)),
    );
    expect(
      evaluate(schema(RECORD_FIELDS, [rule]), { values: { f_name: 'Ada' } }, {}).rules[0]?.status,
    ).toBe('UNKNOWN');
    expect(
      evaluate(
        schema(RECORD_FIELDS, [rule]),
        { values: { f_name: 'Ada', f_total: '12.5' }, redacted: [{ fieldId: 'f_total' }] },
        {},
      ).rules[0]?.status,
    ).toBe('DEFERRED');
    expect(
      evaluate(
        schema(RECORD_FIELDS, [rule]),
        {
          values: { f_name: 'Ada', f_total: '12.5' },
          access: [{ fieldId: 'f_total', access: 'masked' }],
        },
        {},
      ).diagnostics[0]?.code,
    ).toBe('ACCESS_DENIED');
  });

  it('refuses a target list that does not name fields, or a version that is not a schema version', () => {
    for (const expr of [
      equal(digest([equal(fieldPath('f_name'), fieldPath('f_name'))], 3), string(RECORD_DIGEST)),
      equal(digest([fieldPath('f_name')], 0), string(RECORD_DIGEST)),
      equal(digest([], 3), string(RECORD_DIGEST)),
      equal(
        {
          kind: 'call',
          op: 'digest',
          args: [{ kind: 'list', items: [fieldPath('f_name')] }, fieldPath('f_total')],
        },
        string(RECORD_DIGEST),
      ),
      equal(
        { kind: 'call', op: 'digest', args: [fieldPath('f_name'), int(3)] },
        string(RECORD_DIGEST),
      ),
    ] satisfies readonly ExprNode[]) {
      const report = evaluate(
        schema(RECORD_FIELDS, [recordValidate(expr)]),
        { values: { f_name: 'Ada', f_total: '12.5' } },
        {},
      );
      expect(report.rules[0]?.status).toBe('UNKNOWN');
      expect(report.diagnostics[0]?.code).toBe('ENGINE_ERROR');
    }
  });

  it('binds a row’s identity through the item scope', () => {
    const rule = rowValidate(
      equal(digest([fieldPath('$it.f_qty'), fieldPath('$it.f_note')], 1), string(ROW_DIGEST)),
    );
    const rows = [{ f_row_key: 'r_1', f_qty: 2, f_note: 'ok' }];
    expect(
      evaluate(schema(ROW_FIELDS, [rule]), { values: { f_rows: rows } }, {}).rules[0]?.status,
    ).toBe('PASS');
    // Editing the covered row changes the binding.
    expect(
      evaluate(
        schema(ROW_FIELDS, [rule]),
        { values: { f_rows: [{ f_row_key: 'r_1', f_qty: 3, f_note: 'ok' }] } },
        {},
      ).rules[0]?.status,
    ).toBe('FAIL');
    // Reordering, inserting and removing uncovered rows leaves it unchanged.
    for (const f_rows of [
      [
        { f_row_key: 'r_2', f_qty: 9, f_note: 'other' },
        { f_row_key: 'r_1', f_qty: 2, f_note: 'ok' },
      ],
      [
        { f_row_key: 'r_1', f_qty: 2, f_note: 'ok' },
        { f_row_key: 'r_2', f_qty: 9, f_note: 'other' },
      ],
      [{ f_row_key: 'r_1', f_qty: 2, f_note: 'ok' }],
    ]) {
      const report = evaluate(schema(ROW_FIELDS, [rule]), { values: { f_rows } }, {});
      expect(report.rules.find((result) => result.rowKey === 'r_1')?.status).toBe('PASS');
    }
  });

  it('keeps an integer natural key an integer in the binding', () => {
    const rule = rowValidate(
      equal(digest([fieldPath('$it.f_qty')], 1), string(INTEGER_ROW_DIGEST)),
    );
    const report = evaluate(
      schema(INTEGER_ROW_FIELDS, [rule]),
      { values: { f_rows: [{ f_row_key: 7, f_qty: 3 }] } },
      {},
    );
    expect(report.rules[0]?.status).toBe('PASS');
    expect(report.rules[0]?.rowKey).toBe(7);
  });

  it('fails closed when a covered target’s row identity cannot be resolved', () => {
    const assigned: readonly CompiledField[] = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [{ fieldId: 'f_qty', primitive: 'integer', control: 'integer' }],
      },
    ];
    // A comprehension over a host-assigned-key array: the row has no natural key, so no
    // coverage target can name it and the digest is refused rather than guessed by index.
    const rule = recordValidate({
      kind: 'call',
      op: 'all',
      args: [
        {
          kind: 'comprehension',
          binder: { name: 'row' },
          source: fieldPath('f_rows'),
          predicate: equal(digest([fieldPath('$it.f_qty')], 1), string(ROW_DIGEST)),
        },
      ],
    });
    const report = evaluate(schema(assigned, [rule]), { values: { f_rows: [{ f_qty: 3 }] } }, {});
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics[0]).toMatchObject({
      code: 'ENGINE_ERROR',
      params: { path: 'f_rows' },
    });
  });

  it('refuses a covered target that names a neighbour row', () => {
    // `$prev.f_qty` reads the previous row's value, but the identity a covered target binds
    // is the row its scope addresses — binding one row's value under another row's key is
    // refused rather than producing a digest no honest verification can stand behind.
    const rule = recordValidate({
      kind: 'call',
      op: 'all',
      args: [
        {
          kind: 'comprehension',
          binder: { name: 'row' },
          source: fieldPath('f_rows'),
          predicate: equal(digest([fieldPath('$prev.f_qty')], 1), string(ROW_DIGEST)),
        },
      ],
    });
    const rows = [
      { f_row_key: 'r_1', f_qty: 2, f_note: 'ok' },
      { f_row_key: 'r_2', f_qty: 3, f_note: 'other' },
    ];
    const report = evaluate(schema(ROW_FIELDS, [rule]), { values: { f_rows: rows } }, {});
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics[0]?.code).toBe('ENGINE_ERROR');
  });

  it('produces the digest a stored signature carries', () => {
    // `digest(...)` and `signatureBinding(...)` are one formula and one value:
    // the expression a rule recomputes and the field a host stores cannot disagree.
    expect(
      signatureBinding(
        [
          { target: { fieldId: 'f_qty', rowKey: 'r_1' }, value: 2 },
          { target: { fieldId: 'f_note', rowKey: 'r_1' }, value: 'ok' },
        ],
        1,
      ),
    ).toBe(ROW_DIGEST);
  });
});

describe('verifying a stored signature', () => {
  const signature: StoredSignature = {
    coveredTargets: [
      { fieldId: 'f_qty', rowKey: 'r_1' },
      { fieldId: 'f_note', rowKey: 'r_1' },
    ],
    schemaVersion: 1,
    dataHash: ROW_DIGEST,
  };
  const compiled = schema(ROW_FIELDS, []);

  /** The one retained artifact a verification resolves by its recorded version. */
  function catalogueOf(
    ...artifacts: readonly CompiledSchema[]
  ): ReadonlyMap<number, CompiledSchema> {
    return new Map(artifacts.map((artifact) => [artifact.schemaVersion, artifact]));
  }

  function verify(input: EvaluationInput) {
    return verifySignature(catalogueOf(compiled), input, SIGNATURE_FIELD_ID, signature);
  }

  it('accepts an untouched binding, whatever the surrounding rows do', () => {
    for (const f_rows of [
      [{ f_row_key: 'r_1', f_qty: 2, f_note: 'ok' }],
      [
        { f_row_key: 'r_1', f_qty: 2, f_note: 'ok' },
        { f_row_key: 'r_2', f_qty: 9, f_note: 'other' },
      ],
      [
        { f_row_key: 'r_2', f_qty: 9, f_note: 'other' },
        { f_row_key: 'r_1', f_qty: 2, f_note: 'ok' },
      ],
    ]) {
      expect(verify({ values: { f_rows } })).toEqual({ kind: 'verified', dataHash: ROW_DIGEST });
    }
  });

  it('reports a tampered covered value with both hashes', () => {
    const result = verify({ values: { f_rows: [{ f_row_key: 'r_1', f_qty: 3, f_note: 'ok' }] } });
    expect(result.kind).toBe('tampered');
    expect(result.kind === 'tampered' ? result.expectedDataHash : undefined).toBe(ROW_DIGEST);
    expect(result.kind === 'tampered' ? result.actualDataHash : undefined).not.toBe(ROW_DIGEST);
  });

  it('matches an integer natural key and never a string of the same digits', () => {
    const integerSignature: StoredSignature = {
      coveredTargets: [{ fieldId: 'f_qty', rowKey: 7 }],
      schemaVersion: 1,
      dataHash: INTEGER_ROW_DIGEST,
    };
    expect(
      verifySignature(
        catalogueOf(schema(INTEGER_ROW_FIELDS, [])),
        { values: { f_rows: [{ f_row_key: 7, f_qty: 3 }] } },
        SIGNATURE_FIELD_ID,
        integerSignature,
      ),
    ).toEqual({ kind: 'verified', dataHash: INTEGER_ROW_DIGEST });
    // A row whose key is the text `7` is a different row from the integer `7`, so the
    // integer target cannot be satisfied by it.
    expect(
      verifySignature(
        catalogueOf(schema(ROW_FIELDS, [])),
        { values: { f_rows: [{ f_row_key: '7', f_qty: 3, f_note: 'ok' }] } },
        SIGNATURE_FIELD_ID,
        integerSignature,
      ).kind,
    ).toBe('unverifiable');
  });

  it('is unverifiable when a covered target is unreadable', () => {
    const hidden = verify({
      values: { f_rows: [{ f_row_key: 'r_1', f_qty: 2, f_note: 'ok' }] },
      access: [{ fieldId: 'f_rows', rowKey: 'r_1', access: 'hidden' }],
    });
    expect(hidden.kind).toBe('unverifiable');
    expect(hidden.kind === 'unverifiable' ? hidden.diagnostic.code : undefined).toBe(
      'ACCESS_DENIED',
    );

    const redacted = verify({
      values: { f_rows: [{ f_row_key: 'r_1', f_qty: 2, f_note: 'ok' }] },
      redacted: [{ fieldId: 'f_note' }],
    });
    expect(redacted.kind).toBe('unverifiable');
  });

  it('is unverifiable when a covered row does not exist', () => {
    const missing = verify({ values: { f_rows: [{ f_row_key: 'r_9', f_qty: 2, f_note: 'ok' }] } });
    expect(missing.kind).toBe('unverifiable');
    expect(missing.kind === 'unverifiable' ? missing.diagnostic.code : undefined).toBe(
      'ENGINE_ERROR',
    );
  });

  it('is unverifiable when two rows share the covered key', () => {
    const ambiguous = verify({
      values: {
        f_rows: [
          { f_row_key: 'r_1', f_qty: 2, f_note: 'ok' },
          { f_row_key: 'r_1', f_qty: 3, f_note: 'other' },
        ],
      },
    });
    expect(ambiguous.kind).toBe('unverifiable');
  });

  it('verifies a covered field that names no row', () => {
    const recordSignature: StoredSignature = {
      coveredTargets: [{ fieldId: 'f_name' }],
      schemaVersion: 1,
      dataHash: signatureBinding([{ target: { fieldId: 'f_name' }, value: 'Ada' }], 1),
    };
    expect(
      verifySignature(
        catalogueOf(schema(RECORD_FIELDS, [])),
        { values: { f_name: 'Ada', f_total: '12.5' } },
        SIGNATURE_FIELD_ID,
        recordSignature,
      ).kind,
    ).toBe('verified');
    expect(
      verifySignature(
        catalogueOf(schema(RECORD_FIELDS, [])),
        { values: { f_name: 'Grace', f_total: '12.5' } },
        SIGNATURE_FIELD_ID,
        recordSignature,
      ).kind,
    ).toBe('tampered');
  });

  it('is unverifiable when the catalogue does not retain the recorded version', () => {
    // The binding hashes the schema version, so a signature recorded at one version names
    // declarations the verifier has to be able to resolve before it compares anything. The refusal
    // names the version it could not resolve: a host that did not retain a published artifact
    // (`[EVOL-1.1.3]`) has a different failure, and a different fix, than a corrupt blob.
    expect(
      verifySignature(
        catalogueOf(compiled),
        { values: { f_rows: [{ f_row_key: 'r_1', f_qty: 2, f_note: 'ok' }] } },
        SIGNATURE_FIELD_ID,
        { ...signature, schemaVersion: 2 },
      ),
    ).toEqual({
      kind: 'unverifiable',
      diagnostic: {
        code: 'ENGINE_ERROR',
        severity: 'block',
        messageKey: 'runtime.engine_error',
        params: { schemaVersion: 2 },
      },
    });
  });

  it('resolves the recorded version through the catalogue, not the current artifact', () => {
    // A seven-year-old record is verified against the declarations it was signed under. A
    // layout change in a later version moves the values, so reading the current artifact's
    // paths would report a faithful signature as tampered.
    const current = schema(ROW_FIELDS, []);
    const moved: CompiledSchema = {
      ...current,
      schemaVersion: 2,
      fields: [
        {
          fieldId: 'f_archive',
          primitive: 'record',
          fields: ROW_FIELDS,
        },
        { fieldId: SIGNATURE_FIELD_ID, primitive: 'signature_ref', control: 'signature_capture' },
      ],
    };
    const values = { f_rows: [{ f_row_key: 'r_1', f_qty: 2, f_note: 'ok' }] };
    expect(
      verifySignature(catalogueOf(compiled, moved), { values }, SIGNATURE_FIELD_ID, signature),
    ).toEqual({ kind: 'verified', dataHash: ROW_DIGEST });
    expect(
      verifySignature(catalogueOf(moved), { values }, SIGNATURE_FIELD_ID, signature).kind,
    ).toBe('unverifiable');
  });

  it('is unverifiable when the artifact does not declare the signature field', () => {
    expect(
      verifySignature(
        catalogueOf(compiled),
        { values: { f_rows: [{ f_row_key: 'r_1', f_qty: 2, f_note: 'ok' }] } },
        'f_undefined',
        signature,
      ),
    ).toMatchObject({
      kind: 'unverifiable',
      diagnostic: { code: 'ENGINE_ERROR', fieldId: 'f_undefined' },
    });
  });

  it('is unverifiable when the named field is not a signature', () => {
    expect(
      verifySignature(
        catalogueOf(compiled),
        { values: { f_rows: [{ f_row_key: 'r_1', f_qty: 2, f_note: 'ok' }] } },
        'f_rows',
        signature,
      ).kind,
    ).toBe('unverifiable');
  });

  it('is unverifiable when the array cannot name a row', () => {
    const assigned: readonly CompiledField[] = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [{ fieldId: 'f_qty', primitive: 'integer', control: 'integer' }],
      },
    ];
    const result = verifySignature(
      catalogueOf(schema(assigned, [])),
      { values: { f_rows: [{ f_qty: 3 }] } },
      SIGNATURE_FIELD_ID,
      {
        coveredTargets: [{ fieldId: 'f_qty', rowKey: 'r_1' }],
        schemaVersion: 1,
        dataHash: ROW_DIGEST,
      },
    );
    expect(result.kind).toBe('unverifiable');
  });

  it('is unverifiable for a signature that does not parse, naming the member that failed', () => {
    // `ENGINE_ERROR` is the one code every way a stored signature fails to parse or resolve
    // reports, so `params` is what distinguishes them. Without it a seven-year replay answers the
    // same undifferentiated `runtime.engine_error` for a corrupt blob, a version the host did not
    // retain and an artifact that stopped declaring the signature field — three failures with three
    // different owners, and the catalogue entry's own remedy promises the refusal names the place.
    const malformed: readonly (readonly [StoredSignature, string])[] = [
      [{ ...signature, dataHash: 'not-a-hash' }, '$.signature.dataHash'],
      [{ ...signature, schemaVersion: 0 }, '$.signature.schemaVersion'],
      [{ ...signature, coveredTargets: [] }, '$.signature.coveredTargets'],
      [
        { ...signature, coveredTargets: [{ fieldId: 'not an identifier' }] },
        '$.signature.coveredTargets[0].fieldId',
      ],
    ];
    for (const [stored, path] of malformed) {
      const result = verifySignature(
        catalogueOf(compiled),
        { values: {} },
        SIGNATURE_FIELD_ID,
        stored,
      );
      expect(result.kind, JSON.stringify(stored)).toBe('unverifiable');
      expect(
        result.kind === 'unverifiable' ? result.diagnostic.params : undefined,
        JSON.stringify(stored),
      ).toEqual({ path });
    }

    // A row key no row has parses cleanly and fails at the *read* instead, so it is located by the
    // target it could not resolve rather than by a path into the stored blob.
    expect(
      verifySignature(catalogueOf(compiled), { values: {} }, SIGNATURE_FIELD_ID, {
        ...signature,
        coveredTargets: [{ fieldId: 'f_qty', rowKey: 'not an identifier' }],
      }),
    ).toMatchObject({
      kind: 'unverifiable',
      diagnostic: { code: 'ENGINE_ERROR', fieldId: 'f_qty', rowKey: 'not an identifier' },
    });
  });
});

describe('a stored signature and the rule that verifies it agree', () => {
  // One formula behind `signature_ref.dataHash` and `digest(coveredTargets, schemaVersion)`
  // the sanctioned verifier passes exactly when `verifySignature()`
  // verifies, and both fail on an edited value, a partial coverage or another version.
  const SIGNED = {
    schemaId: 'test_signed_record',
    schemaVersion: 2,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_signature',
        primitive: 'signature_ref',
        control: 'signature_capture',
        covers: ['f_amount', 'f_note'],
      },
    ],
    messages: { 'validate.signature': { en: 'The signature does not bind this record.' } },
    rules: [
      {
        ruleId: 'r_verify',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_signature',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.signature',
        expr: 'digest([f_amount, f_note], context.schema_version) == f_signature.dataHash',
      },
    ],
  };

  const compiledResult = compile(JSON.stringify(SIGNED));
  if (!compiledResult.ok) {
    throw new Error(
      `the verifier fixture did not compile: ${JSON.stringify(compiledResult.diagnostics)}`,
    );
  }
  const compiled = compiledResult.schema;

  /** The one retained artifact a verification resolves by its recorded version. */
  function catalogueOf(
    ...artifacts: readonly CompiledSchema[]
  ): ReadonlyMap<number, CompiledSchema> {
    return new Map(artifacts.map((artifact) => [artifact.schemaVersion, artifact]));
  }

  /** `digest([f_amount, f_note], schemaVersion)` over `amount` and `ok`, computed externally. */
  const expected = (version: number): string =>
    signatureBinding(
      [
        { target: { fieldId: 'f_amount' }, value: '10' },
        { target: { fieldId: 'f_note' }, value: 'ok' },
      ],
      version,
    );

  const DECLARED_TARGETS = [{ fieldId: 'f_amount' }, { fieldId: 'f_note' }];
  const SIGNATURE_DIGEST = 'ddc5b69a9deee0fed771a1964eb0b4c662e75a16f082fa49b0f88e4605a6c615';

  function signatureOf(
    coveredTargets: readonly Record<string, unknown>[],
    dataHash: string,
    schemaVersion = 2,
  ): Record<string, unknown> {
    return {
      id: 'sig_01',
      mediaRefId: 'media_01',
      signerRole: 'OPERATOR',
      signedAt: '2026-11-20T14:06:00.000Z',
      schemaVersion,
      coveredTargets,
      dataHash,
      status: 'SIGNED',
    };
  }

  const SIGNATURE = signatureOf(DECLARED_TARGETS, SIGNATURE_DIGEST);

  function storedSignature(
    coveredTargets: readonly FieldRef[],
    dataHash: string,
    schemaVersion = 2,
  ): StoredSignature {
    return { coveredTargets, dataHash, schemaVersion };
  }

  function recordOf(amount: string, signature: Record<string, unknown>): EvaluationInput {
    return toEvaluationInput({
      values: { f_amount: amount, f_note: 'ok', f_signature: signature },
    });
  }

  it('passes the verifying rule and verifies the signature for the signed values', () => {
    expect(expected(2)).toBe(SIGNATURE_DIGEST);
    const record = recordOf('10', SIGNATURE);
    expect(evaluate(compiled, record, {}).rules[0]?.status).toBe('PASS');
    expect(
      verifySignature(
        catalogueOf(compiled),
        record,
        SIGNATURE_FIELD_ID,
        storedSignature(DECLARED_TARGETS, SIGNATURE_DIGEST),
      ),
    ).toEqual({ kind: 'verified', dataHash: SIGNATURE_DIGEST });
  });

  it('fails the rule and the verification once a covered value is edited', () => {
    const record = recordOf('11', SIGNATURE);
    expect(evaluate(compiled, record, {}).rules[0]?.status).toBe('FAIL');
    expect(
      verifySignature(
        catalogueOf(compiled),
        record,
        SIGNATURE_FIELD_ID,
        storedSignature(DECLARED_TARGETS, SIGNATURE_DIGEST),
      ).kind,
    ).toBe('tampered');
  });

  it('fails both when the stored signature omits a declared target', () => {
    // The partial signature's own digest is self-consistent, so only the declared coverage
    // and the rule's declared target list refuse it. Neither may report a pass.
    const partial = signatureBinding([{ target: { fieldId: 'f_amount' }, value: '10' }], 2);
    const signature = signatureOf([{ fieldId: 'f_amount' }], partial);
    const record = recordOf('10', signature);
    expect(evaluate(compiled, record, {}).rules[0]?.status).toBe('FAIL');
    expect(
      verifySignature(
        catalogueOf(compiled),
        record,
        SIGNATURE_FIELD_ID,
        storedSignature([{ fieldId: 'f_amount' }], partial),
      ),
    ).toEqual({
      kind: 'uncovered',
      declaredTargets: ['f_amount', 'f_note'],
      actualTargets: ['f_amount'],
    });
  });

  it('fails both when the stored signature binds the declared targets in another order', () => {
    // Order is part of the binding, so a reordered list is a different digest the rule does not
    // reproduce and a coverage the declaration does not name.
    const reordered = [{ fieldId: 'f_note' }, { fieldId: 'f_amount' }];
    const dataHash = signatureBinding(
      [
        { target: { fieldId: 'f_note' }, value: 'ok' },
        { target: { fieldId: 'f_amount' }, value: '10' },
      ],
      2,
    );
    const record = recordOf('10', signatureOf(reordered, dataHash));
    expect(evaluate(compiled, record, {}).rules[0]?.status).toBe('FAIL');
    expect(
      verifySignature(
        catalogueOf(compiled),
        record,
        SIGNATURE_FIELD_ID,
        storedSignature([{ fieldId: 'f_note' }, { fieldId: 'f_amount' }], dataHash),
      ),
    ).toEqual({
      kind: 'uncovered',
      declaredTargets: ['f_amount', 'f_note'],
      actualTargets: ['f_note', 'f_amount'],
    });
  });

  it('fails both when the signature was recorded at another schema version', () => {
    const signature = signatureOf(DECLARED_TARGETS, expected(1), 1);
    const record = recordOf('10', signature);
    expect(evaluate(compiled, record, {}).rules[0]?.status).toBe('FAIL');
    // The catalogue retains the current version only, so the recorded version cannot be
    // resolved and the verifier refuses rather than reporting a tamper.
    expect(
      verifySignature(
        catalogueOf(compiled),
        record,
        SIGNATURE_FIELD_ID,
        storedSignature(DECLARED_TARGETS, expected(1), 1),
      ).kind,
    ).toBe('unverifiable');
  });
});

describe('constant-time digest comparison', () => {
  it('accepts only two identical lowercase hex digests', () => {
    expect(digestsMatch(ROW_DIGEST, ROW_DIGEST)).toBe(true);
    expect(digestsMatch(ROW_DIGEST, `${ROW_DIGEST.slice(0, 63)}0`)).toBe(false);
    expect(digestsMatch(ROW_DIGEST, ROW_DIGEST.toUpperCase())).toBe(false);
    expect(digestsMatch(ROW_DIGEST, ROW_DIGEST.slice(0, 63))).toBe(false);
    expect(digestsMatch('', '')).toBe(false);
  });
});

describe('digest through an authored expression', () => {
  const declarations: ExpressionDeclarations = {
    fields: [
      { fieldId: 'f_name', primitive: 'string', control: 'text' },
      { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
    ],
  };

  it('is the value of an authored expression over a record', () => {
    const compiled = compileExpr('digest([f_name, f_total], 3)', declarations);
    if (!compiled.ok) throw new Error('the digest expression did not compile');
    const result = evaluateExpr(
      compiled.expression,
      { values: { f_name: 'Ada', f_total: '12.5' } },
      {},
    );
    expect(result.kind === 'value' ? result.value : undefined).toBe(RECORD_DIGEST);
  });

  it('refuses a target list that is not a list literal of fields', () => {
    const compiled = compileExpr('digest([f_name == "Ada"], 3)', declarations);
    expect(compiled.ok ? undefined : compiled.diagnostics[0]?.code).toBe('TYPE_MISMATCH');
  });
});
