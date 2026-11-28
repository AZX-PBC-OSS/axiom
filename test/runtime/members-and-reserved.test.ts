import { describe, expect, it } from 'vitest';
import { compile, compileExpr } from '@azx-pbc/axiom-compiler';
import { evaluate, evaluateExpr } from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationInput,
  ExpressionDeclarations,
} from '@azx-pbc/axiom-runtime';

/**
 * Two read channels this language adds: the intrinsic members of a `money`, `media_ref` or
 * `signature_ref` value () and the reserved
 * context roots `context.record_date` and `context.schema_version`.
 *
 * Both are members of a value rather than declared record fields, so the projection a host
 * renders from, and the access overlay it computes, must not grow an entry for a member.
 */

function compileDocument(schema: Record<string, unknown>): CompiledSchema {
  const result = compile(JSON.stringify(schema));
  if (!result.ok) {
    throw new Error(
      `the fixture document did not compile: ${result.diagnostics.map((entry) => `${entry.code} ${entry.detail}`).join('; ')}`,
    );
  }
  return result.schema;
}

function refusal(schema: Record<string, unknown>): readonly string[] {
  const result = compile(JSON.stringify(schema));
  return result.ok ? [] : result.diagnostics.map((entry) => `${entry.code} ${entry.path}`);
}

const money = { minor: '1050', currency: 'AUD', scale: 2 };

const mediaRef = {
  id: 'media_1',
  sha256: 'a'.repeat(64),
  mime: 'image/png',
  byteSize: 2048,
  tags: ['site', 'before'],
  status: 'STORED',
  geo: { lat: '10.5', lon: '20.25', accuracyM: '3' },
};

const signatureRef = {
  id: 'sig_1',
  mediaRefId: 'media_1',
  signerRole: 'CUSTOMER',
  signedAt: '2026-03-01T10:00:00.000Z',
  schemaVersion: 4,
  coveredTargets: [{ fieldId: 'f_fee' }],
  dataHash: 'b'.repeat(64),
  status: 'SIGNED',
};

function document(
  rules: readonly Record<string, unknown>[],
  context?: Record<string, unknown>,
): Record<string, unknown> {
  return {
    schemaId: 'demo_members',
    schemaVersion: 5,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_fee', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
      { fieldId: 'f_photo', primitive: 'media_ref', control: 'media_capture' },
      {
        fieldId: 'f_sig',
        primitive: 'signature_ref',
        control: 'signature_capture',
        covers: ['f_fee'],
      },
    ],
    ...(context === undefined ? {} : { context }),
    messages: Object.fromEntries(
      rules.map((rule) => [rule['messageKey'], { en: 'The value is not acceptable.' }]),
    ),
    rules,
  };
}

function validateRule(ruleId: string, fieldId: string, expr: string): Record<string, unknown> {
  return {
    ruleId,
    kind: 'validate',
    scope: 'field',
    fieldId,
    severity: 'block',
    evaluateOn: 'client',
    messageKey: `validate.${ruleId}`,
    expr,
  };
}

const record: EvaluationInput = {
  values: { f_fee: money, f_photo: mediaRef, f_sig: signatureRef },
};

describe('intrinsic member reads', () => {
  const schema = compileDocument(
    document([
      validateRule('r_currency', 'f_fee', 'f_fee.currency == "AUD"'),
      validateRule('r_minor', 'f_fee', 'f_fee.minor > 1000'),
      validateRule('r_scale', 'f_fee', 'f_fee.scale == 2'),
      validateRule('r_mime', 'f_photo', 'f_photo.mime == "image/png"'),
      validateRule('r_geo', 'f_photo', 'f_photo.geo.lat > 0'),
      validateRule('r_byte_size', 'f_photo', 'f_photo.byteSize == 2048'),
      validateRule('r_status', 'f_photo', 'f_photo.status == "STORED"'),
      validateRule('r_tags', 'f_photo', 'len(f_photo.tags) == 2'),
      validateRule('r_contains_tag', 'f_photo', '"site" in f_photo.tags'),
      validateRule('r_sig_version', 'f_sig', 'f_sig.schemaVersion == 4'),
      validateRule('r_targets', 'f_sig', 'len(f_sig.coveredTargets) == 1'),
      validateRule('r_data_hash', 'f_sig', 'len(f_sig.dataHash) == 64'),
    ]),
  );

  it('evaluates every declared member of the three primitives', () => {
    const report = evaluate(schema, record, {});
    expect(report.diagnostics).toEqual([]);
    const failed = report.rules.filter((rule) => rule.status !== 'PASS').map((rule) => rule.ruleId);
    expect(failed).toEqual([]);
  });

  it('names the field that holds the value, never the member, in the access projection', () => {
    const report = evaluate(schema, record, {});
    // a member read is a read of the value's field, so the host's overlay
    // is asked about `f_fee`, not about a `currency` field that does not exist.
    expect(report.access.map((entry) => entry.fieldId)).toEqual(['f_fee', 'f_photo', 'f_sig']);
  });

  it('is a compile error to read a member the shape does not declare', () => {
    expect(refusal(document([validateRule('r_bad', 'f_fee', 'f_fee.amount > 0')]))).toContainEqual(
      expect.stringContaining('UNKNOWN_IDENTIFIER $.rules[0].expr'),
    );
    expect(
      refusal(document([validateRule('r_bad', 'f_sig', 'f_sig.signer == "X"')])),
    ).toContainEqual(expect.stringContaining('UNKNOWN_IDENTIFIER $.rules[0].expr'));
    expect(
      refusal(document([validateRule('r_bad', 'f_photo', 'f_photo.geo.zip > 0')])),
    ).toContainEqual(expect.stringContaining('UNKNOWN_IDENTIFIER'));
  });

  it('lifts a member of an empty value to undecided, never to a decided answer', () => {
    const report = evaluate(schema, { values: { ...record.values, f_fee: null } }, {});
    // The first three rules read `f_fee`'s members; lifts each to `UNKNOWN`.
    for (const ruleId of ['r_currency', 'r_minor', 'r_scale']) {
      expect(report.rules.find((rule) => rule.ruleId === ruleId)?.status).toBe('UNKNOWN');
    }
    expect(report.rules.find((rule) => rule.ruleId === 'r_mime')?.status).toBe('PASS');
  });

  it('refuses a member value outside its declared domain at the wire boundary', () => {
    const report = evaluate(
      schema,
      { values: { ...record.values, f_fee: { ...money, minor: '1.50' } } },
      {},
    );
    // A decimal's canonical spelling is the contract, so the read fails loudly rather than
    // comparing a spelling the language never produces.
    expect(report.rules.find((rule) => rule.ruleId === 'r_minor')?.status).toBe('UNKNOWN');
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'ENGINE_ERROR', ruleId: 'r_minor' }),
    );
  });
});

describe('an intrinsic array member is an open list', () => {
  const declarations: ExpressionDeclarations = {
    fields: [
      { fieldId: 'f_photo', primitive: 'media_ref' },
      { fieldId: 'f_sig', primitive: 'signature_ref' },
    ],
  };

  it('does not invent a record element for a member with no item declaration', () => {
    // `tags` and `coveredTargets` declare no item domain in the contract, so an expression
    // may read them as a list but cannot claim an element is a record with no members.
    for (const source of ['"x" in f_photo.tags', '"x" in f_sig.coveredTargets']) {
      const result = compileExpr(source, declarations);
      expect(result.ok, source).toBe(true);
    }
  });

  it('still refuses the one-argument form over the open list', () => {
    const result = compileExpr('is_unique(f_photo.tags)', declarations);
    expect(result.ok ? 'compiled' : result.diagnostics[0]?.code).toBe('TYPE_MISMATCH');
  });
});

describe('the reserved context roots', () => {
  const schema = compileDocument(
    document(
      [
        validateRule('r_version', 'f_fee', 'context.schema_version == 5'),
        validateRule(
          'r_date',
          'f_fee',
          'days_between(context.record_date, date "2026-03-01") == 0',
        ),
      ],
      { roots: [] },
    ),
  );

  it('reads the artifact version and the host record date without a declaration', () => {
    const report = evaluate(schema, record, { recordDate: '2026-03-01' });
    expect(report.rules.find((rule) => rule.ruleId === 'r_version')?.status).toBe('PASS');
    expect(report.rules.find((rule) => rule.ruleId === 'r_date')?.status).toBe('PASS');
    expect(report.diagnostics).toEqual([]);
  });

  it('answers an unsupplied record date as undetermined', () => {
    const report = evaluate(schema, record, {});
    expect(report.rules.find((rule) => rule.ruleId === 'r_date')?.status).toBe('UNKNOWN');
    expect(report.rules.find((rule) => rule.ruleId === 'r_version')?.status).toBe('PASS');
  });

  it('refuses a schema that re-declares a reserved root', () => {
    for (const path of ['record_date', 'context.record_date', 'schema_version']) {
      expect(
        refusal(
          document([validateRule('r_version', 'f_fee', 'context.schema_version == 5')], {
            roots: [{ path, primitive: 'integer' }],
          }),
        ),
      ).toContainEqual(expect.stringContaining('SCHEMA_INVALID $.context.roots[0]'));
    }
  });

  it('reads the version a standalone guard was compiled against', () => {
    const compiled = compileExpr('context.schema_version == 5', { schemaVersion: 5 });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const evaluated = evaluateExpr(compiled.expression, { values: {} }, {});
    expect(evaluated).toMatchObject({ kind: 'outcome', outcome: 'PASS' });
  });
});
