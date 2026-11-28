import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { CompileResult } from '@azx-pbc/axiom-compiler';
import { signatureBinding, toEvaluationInput, verifySignature } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledSchema,
  EvaluationInput,
  FieldRef,
  StoredSignature,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * What a declared signature coverage binds, `spec/semantics/canonical-v1.md`
 *
 *
 * A `covers` entry names a field and cannot name a row, so a stored target that names one row
 * of a declared field binds a subset of what the artifact declares. Verification refuses it
 * rather than reporting a signature whose unbound values could then be edited, and the
 * compiler refuses the declaration that would leave the target unreadable. The digest a rule
 * recomputes is held to the artifact's own version for the same reason: a rule reads the values
 * the artifact evaluates, so a binding to the signature's recorded version would compare a value
 * binding computed from current values against the version other values were recorded at. A
 * stored record is verified from the values it was recorded with, through the catalogue.
 */

const SIGNATURE = 'f_signature';
const SCHEMA_VERSION = 4;

function compileOrThrow(document: Record<string, unknown>): CompiledSchema {
  const result = compile(JSON.stringify(document));
  if (!result.ok) {
    throw new Error(
      `fixture did not compile: ${result.diagnostics
        .map((entry) => `${entry.code} ${entry.path} ${entry.detail}`)
        .join('; ')}`,
    );
  }
  return result.schema;
}

function failures(
  result: CompileResult,
): readonly { code: string; path: string; detail: string }[] {
  if (result.ok) throw new Error('the document compiled when it should not have');
  return result.diagnostics;
}

const LINE_FIELD: CompiledField = {
  fieldId: 'f_lines',
  primitive: 'array',
  rowKey: { mode: 'natural', fieldId: 'f_row_key' },
  fields: [
    { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
    { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
  ],
};

const SIGNATURE_FIELD: CompiledField = {
  fieldId: SIGNATURE,
  primitive: 'signature_ref',
  control: 'signature_capture',
};

/** The artifact an earlier compiler produced for a coverage over an array member. */
function rowCoverageArtifact(): CompiledSchema {
  return {
    schemaId: 'signature_row_coverage',
    schemaVersion: SCHEMA_VERSION,
    exprVersion: 1,
    fields: [LINE_FIELD, { ...SIGNATURE_FIELD, covers: ['f_amount'] }],
    rules: [],
  };
}

function rowDigest(amount: string, rowKey: string): string {
  return signatureBinding([{ target: { fieldId: 'f_amount', rowKey }, value: amount }], 4);
}

/** The one retained artifact a verification resolves by its recorded version. */
function catalogueOf(compiled: CompiledSchema): ReadonlyMap<number, CompiledSchema> {
  return new Map([[compiled.schemaVersion, compiled]]);
}

function signatureRef(
  coveredTargets: readonly FieldRef[],
  dataHash: string,
  schemaVersion = SCHEMA_VERSION,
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

function stored(coveredTargets: readonly FieldRef[], dataHash: string): StoredSignature {
  return { coveredTargets, dataHash, schemaVersion: SCHEMA_VERSION };
}

const ROWS: readonly Record<string, unknown>[] = [
  { f_row_key: 'r_1', f_amount: '10' },
  { f_row_key: 'r_2', f_amount: '20' },
];

function rowRecord(rows: readonly Record<string, unknown>[], signature: unknown): EvaluationInput {
  return toEvaluationInput({ values: { f_lines: rows, [SIGNATURE]: signature } });
}

describe('a declared coverage names a field, never one row of it', () => {
  const coveredRow: readonly FieldRef[] = [{ fieldId: 'f_amount', rowKey: 'r_1' }];

  it('refuses a stored signature that binds one row of the declared field', () => {
    // The stored coverage is self-consistent over `r_1`, but the artifact declares that the
    // signature binds `f_amount` — every row of it. One row is a subset of the declaration,
    // which verification refuses rather than reporting as verified.
    const dataHash = rowDigest('10', 'r_1');
    const record = rowRecord(ROWS, signatureRef(coveredRow, dataHash));
    expect(
      verifySignature(
        catalogueOf(rowCoverageArtifact()),
        record,
        SIGNATURE,
        stored(coveredRow, dataHash),
      ),
    ).toEqual({
      kind: 'uncovered',
      declaredTargets: ['f_amount'],
      // `fieldKey` spelling: the row key carries its wire type, so a refusal names the row it
      // refused rather than a string the text row `"1"` and the integer row `1` would share.
      actualTargets: ['f_amount@string:r_1'],
    });
  });

  it('does not report verified after a row the stored signature never bound is edited', () => {
    // `f_amount` is the row's own value, edited after signing. Every row the signature did not
    // bind is a value a host would otherwise treat as covered.
    const dataHash = rowDigest('10', 'r_1');
    const edited = rowRecord(
      [
        { f_row_key: 'r_1', f_amount: '10' },
        { f_row_key: 'r_2', f_amount: '999' },
      ],
      signatureRef(coveredRow, dataHash),
    );
    expect(
      verifySignature(
        catalogueOf(rowCoverageArtifact()),
        edited,
        SIGNATURE,
        stored(coveredRow, dataHash),
      ).kind,
    ).toBe('uncovered');
  });

  it('fails compile when a coverage names a member of an array', () => {
    // The declaration cannot name the row, and the one stored target that could satisfy it
    // reads nothing, so the compiler points the author at the container instead of admitting a
    // coverage no signature can reproduce.
    const result = compile(
      JSON.stringify({
        schemaId: 'signature_row_coverage',
        schemaVersion: SCHEMA_VERSION,
        exprVersion: 1,
        fields: [
          LINE_FIELD,
          {
            fieldId: SIGNATURE,
            primitive: 'signature_ref',
            control: 'signature_capture',
            covers: ['f_amount'],
          },
        ],
        rules: [],
      }),
    );
    const [diagnostic] = failures(result);
    expect(diagnostic).toMatchObject({
      code: 'SIGNATURE_COVERAGE',
      path: '$.fields[1].covers[0]',
    });
    expect(diagnostic?.detail).toContain('`f_lines`');
  });

  it('verifies a declaration over the container and fails once any row is edited', () => {
    // Binding every row of an array is declared over the array: one rowless target whose value
    // is the whole container.
    const compiled = compileOrThrow({
      schemaId: 'signature_container_coverage',
      schemaVersion: SCHEMA_VERSION,
      exprVersion: 1,
      fields: [LINE_FIELD, { ...SIGNATURE_FIELD, covers: ['f_lines'] }],
      messages: { 'validate.signature': { en: 'The signature does not bind the lines.' } },
      rules: [
        {
          ruleId: 'r_verify',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.signature',
          expr: `digest([f_lines], context.schema_version) == ${SIGNATURE}.dataHash`,
        },
      ],
    });
    const dataHash = signatureBinding(
      [{ target: { fieldId: 'f_lines' }, value: ROWS as unknown as WireValue }],
      SCHEMA_VERSION,
    );
    const coveredContainer: readonly FieldRef[] = [{ fieldId: 'f_lines' }];
    expect(
      verifySignature(
        catalogueOf(compiled),
        rowRecord(ROWS, signatureRef(coveredContainer, dataHash)),
        SIGNATURE,
        stored(coveredContainer, dataHash),
      ),
    ).toEqual({ kind: 'verified', dataHash });
    const edited = rowRecord(
      [
        { f_row_key: 'r_1', f_amount: '10' },
        { f_row_key: 'r_2', f_amount: '21' },
      ],
      signatureRef(coveredContainer, dataHash),
    );
    expect(
      verifySignature(catalogueOf(compiled), edited, SIGNATURE, stored(coveredContainer, dataHash))
        .kind,
    ).toBe('tampered');
  });
});

describe('a verifying digest recomputes at the artifact version', () => {
  const VERIFIER: Record<string, unknown> = {
    schemaId: 'signature_version_binding',
    schemaVersion: 2,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      {
        fieldId: SIGNATURE,
        primitive: 'signature_ref',
        control: 'signature_capture',
        covers: ['f_amount', 'f_note'],
      },
    ],
    messages: { 'validate.signature': { en: 'The signature does not bind this record.' } },
  };

  function verifierOf(expr: string): CompileResult {
    return compile(
      JSON.stringify({
        ...VERIFIER,
        rules: [
          {
            ruleId: 'r_verify',
            kind: 'validate',
            scope: 'field',
            fieldId: SIGNATURE,
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'validate.signature',
            expr,
          },
        ],
      }),
    );
  }

  const verifies = (version: string): string =>
    `digest([f_amount, f_note], ${version}) == ${SIGNATURE}.dataHash`;

  it('fails compile when the digest binds the signature’s recorded version', () => {
    // Recomputed at the stored version, the rule compares a binding over the values the current
    // artifact reads against the version those values were not recorded at; `verifySignature`
    // reads the recorded values under the recorded version instead, so the two operations would
    // disagree about the same signature.
    const [diagnostic] = failures(verifierOf(verifies(`${SIGNATURE}.schemaVersion`)));
    expect(diagnostic).toMatchObject({ code: 'SIGNATURE_COVERAGE', path: '$.rules[0].expr' });
    expect(diagnostic?.detail).toContain('context.schema_version');
  });

  it('admits the artifact version and refuses a version literal that can go stale', () => {
    expect(verifierOf(verifies('context.schema_version')).ok).toBe(true);
    expect(verifierOf(verifies('2')).ok).toBe(false);
  });

  it('leaves a digest that binds other targets to its own rule', () => {
    // Two digests in one expression answer two questions. Only the one binding the declared
    // coverage verifies the signature, so the other keeps whatever version its own rule needs.
    expect(
      verifierOf(
        `digest([f_note], 1) != ${SIGNATURE}.dataHash and ${verifies('context.schema_version')}`,
      ).ok,
    ).toBe(true);
  });
});
