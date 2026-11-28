import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { artifactBehaviour, canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { CompileResult, SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * A hang guard for the signature-coverage child, never a latency budget.
 *
 * The assertions here read what the child printed or the exit code it returned; none
 * compares elapsed time. The default 5 s per-test budget is a machine-speed claim this
 * file does not mean to make.
 */
vi.setConfig({ testTimeout: 60_000 });

/**
 * The coverage a `signature_capture` field declares.
 *
 * The artifact states a signature's targets once, on the field; the `digest(...)` that
 * verifies a stored signature recomputes the same binding. A target the document does not
 * declare, the signature itself, and a digest naming another list are refused at compile
 * time, so an artifact cannot ship a coverage the binding does not reproduce.
 */

const repoRoot = path.resolve(import.meta.dirname, '../../../..');
const oraclePath = path.join(repoRoot, 'spec/corpus/tools/compute_golden_hash.py');

const FIELDS: readonly Record<string, unknown>[] = [
  { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
  { fieldId: 'f_note', primitive: 'string', control: 'text' },
  {
    fieldId: 'f_signature',
    primitive: 'signature_ref',
    control: 'signature_capture',
    covers: ['f_amount', 'f_note'],
  },
];

/** A validation rule that recomputes a stored signature's binding. */
function verifies(targets = '[f_amount, f_note]'): Record<string, unknown> {
  return {
    ruleId: 'r_verify',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_signature',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.signature',
    expr: `digest(${targets}, context.schema_version) == f_signature.dataHash`,
  };
}

function documentOf(
  rules: readonly unknown[],
  fields: readonly Record<string, unknown>[] = FIELDS,
): Record<string, unknown> {
  return {
    schemaId: 'signature_coverage',
    schemaVersion: 2,
    exprVersion: 1,
    fields,
    messages: { 'validate.signature': { en: 'The signature does not bind this record.' } },
    rules,
  };
}

function compileDocument(
  rules: readonly unknown[],
  fields: readonly Record<string, unknown>[] = FIELDS,
): CompileResult {
  return compile(JSON.stringify(documentOf(rules, fields)));
}

function schemaOf(result: CompileResult): CompiledSchema {
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.schema;
}

function failures(result: CompileResult): readonly SchemaDiagnostic[] {
  if (result.ok) throw new Error('the document compiled when it should not have');
  return result.diagnostics;
}

/** The signature field declaration with one member replaced. */
function signatureWith(extra: Record<string, unknown>): readonly Record<string, unknown>[] {
  return FIELDS.map((field) =>
    field['fieldId'] === 'f_signature' ? { ...field, ...extra } : field,
  );
}

/** The behaviorHash the independent Python oracle computes for one artifact. */
function oracleBehaviorHash(schema: CompiledSchema): string {
  const run = spawnSync(
    'python3',
    [
      '-c',
      [
        'import importlib.util, json, sys',
        'spec = importlib.util.spec_from_file_location("oracle", sys.argv[1])',
        'module = importlib.util.module_from_spec(spec)',
        'spec.loader.exec_module(module)',
        'print(module.behaviour_hash(json.load(sys.stdin)))',
      ].join('\n'),
      oraclePath,
    ],
    { encoding: 'utf8', input: canonicalizeRestricted(schema) },
  );
  expect(run.error).toBeUndefined();
  expect(run.status, run.stderr).toBe(0);
  return run.stdout.trim();
}

describe('a signature_capture field', () => {
  it('carries its declared coverage into the artifact', () => {
    const compiled = schemaOf(compileDocument([verifies()]));
    expect(compiled.fields.find((field) => field.fieldId === 'f_signature')?.covers).toEqual([
      'f_amount',
      'f_note',
    ]);
  });

  it('fails compile when it declares no coverage at all', () => {
    // A signature is only as strong as the coverage it declares, so the list is mandatory:
    // the closed metaschema refuses the capture, and the refusal names the member and repair
    // rather than leaving the author with the abstract `required` keyword.
    const result = compileDocument([], signatureWith({ covers: undefined }));
    expect(failures(result)).toEqual([
      expect.objectContaining({ code: 'SCHEMA_INVALID', path: '$.fields[2]', keyword: 'required' }),
    ]);
    expect(failures(result)[0]?.detail).toContain('`covers`');
    expect(failures(result)[0]?.detail).toContain(
      'state the fields and context roots this signature binds',
    );
  });

  it('compiles when no rule verifies it, because the host produces the signature', () => {
    // A schema may declare coverage without recomputing the binding itself; the digest
    // agreement is only checkable where an expression states one.
    expect(compileDocument([]).ok).toBe(true);
  });

  it('fails compile when it covers itself', () => {
    // The covered value would contain the digest of the coverage: a binding that depends on
    // its own result can never be computed.
    const result = compileDocument([], signatureWith({ covers: ['f_amount', 'f_signature'] }));
    expect(failures(result)).toEqual([
      expect.objectContaining({ code: 'SIGNATURE_COVERAGE', path: '$.fields[2].covers[1]' }),
      // The verification expression covers `f_note`, which the artifact still declares, so
      // nothing else about the document is wrong.
    ]);
  });

  it('fails compile when it covers a target the document does not declare', () => {
    const result = compileDocument([], signatureWith({ covers: ['f_missing'] }));
    expect(failures(result)).toEqual([
      expect.objectContaining({ code: 'SIGNATURE_COVERAGE', path: '$.fields[2].covers[0]' }),
    ]);
  });

  it('fails compile when the list is empty', () => {
    // The closed metaschema refuses an empty coverage before any semantic check runs: a
    // signature the runtime contract requires at least one target for is not an artifact.
    const result = compileDocument([], signatureWith({ covers: [] }));
    expect(failures(result)[0]?.code).toBe('SCHEMA_INVALID');
    expect(failures(result)[0]?.path).toContain('covers');
  });

  it('fails compile when a field without signature_capture declares coverage', () => {
    const fields = FIELDS.map((field) =>
      field['fieldId'] === 'f_note' ? { ...field, covers: ['f_amount'] } : field,
    );
    expect(failures(compileDocument([], fields))[0]?.code).toBe('SCHEMA_INVALID');
  });

  it('fails compile when a gate item verifies the signature with other targets', () => {
    // A gate is a natural place to verify a signature, so the agreement is checked there too:
    // the target list a slot's `digest(...)` binds is compared with the coverage of the
    // signature whose `dataHash` that same slot reads.
    const result = compile(
      JSON.stringify({
        ...documentOf([]),
        messages: {
          'gate.blocked': { en: 'The gate is not satisfied.' },
          'gate.signature': { en: 'The signature does not bind this record.' },
        },
        primaryGateId: 'r_gate',
        rules: [
          {
            ruleId: 'r_gate',
            kind: 'gate',
            scope: 'record',
            evaluateOn: 'client',
            severity: 'block',
            messageKey: 'gate.blocked',
            expr: 'true',
            gate: {
              hard: false,
              items: [
                {
                  itemId: 'g_signature',
                  expr: 'digest([f_note], context.schema_version) == f_signature.dataHash',
                  messageKey: 'gate.signature',
                },
              ],
            },
          },
        ],
      }),
    );
    expect(failures(result)).toEqual([
      expect.objectContaining({
        code: 'SIGNATURE_COVERAGE',
        path: '$.rules[0].gate.items[0].expr',
      }),
    ]);
  });

  it('fails compile when the digest binds other targets', () => {
    const result = compileDocument([verifies('[f_note]')]);
    expect(failures(result)).toEqual([
      expect.objectContaining({ code: 'SIGNATURE_COVERAGE', path: '$.rules[0].expr' }),
    ]);
  });

  it('fails compile when the digest binds the same targets in another order', () => {
    // The order is part of the binding, so a reordered list describes a
    // different digest under the same declared coverage.
    const result = compileDocument([verifies('[f_note, f_amount]')]);
    expect(failures(result)).toEqual([
      expect.objectContaining({ code: 'SIGNATURE_COVERAGE', path: '$.rules[0].expr' }),
    ]);
  });

  it('fails compile when a second digest binds other targets beside a correct one', () => {
    // The check used to be existential: any digest binding the coverage satisfied the slot, so a
    // mismatched digest joined by `or` rode along and the rule passed while the verifier would
    // refuse. Every digest in a verifying slot now has to bind a declared coverage.
    const rule = verifies('[f_amount, f_note]');
    rule['expr'] =
      'digest([f_amount, f_note], context.schema_version) == f_signature.dataHash or digest([f_note], context.schema_version) == f_signature.dataHash';
    const result = compileDocument([rule]);
    expect(failures(result)).toEqual([
      expect.objectContaining({ code: 'SIGNATURE_COVERAGE', path: '$.rules[0].expr' }),
    ]);
  });

  it('fails compile when the digest and the comparison live in two rules', () => {
    // Splitting the recomputation into a compute rule and the comparison into a validate rule
    // leaves the comparison naming no digest at all, so nothing states which targets the value
    // it compares was computed over. A partial or arbitrary digest would verify silently.
    const compute = {
      ruleId: 'r_hash',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_hash',
      evaluateOn: 'client',
      expr: 'digest([f_note], context.schema_version)',
    };
    const check = {
      ruleId: 'r_check',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_signature',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.signature',
      expr: 'f_hash == f_signature.dataHash',
    };
    const fields = [...FIELDS, { fieldId: 'f_hash', primitive: 'string', control: 'text' }];
    const result = compileDocument([compute, check], fields);
    expect(failures(result)).toEqual([
      expect.objectContaining({ code: 'SIGNATURE_COVERAGE', path: '$.rules[1].expr' }),
    ]);
  });

  it('fails compile when a comparison reads a stored dataHash with no digest at all', () => {
    const rule = verifies();
    rule['expr'] = 'f_note == f_signature.dataHash';
    expect(failures(compileDocument([rule]))).toEqual([
      expect.objectContaining({ code: 'SIGNATURE_COVERAGE', path: '$.rules[0].expr' }),
    ]);
  });

  it('still compiles the form that recomputes the declared coverage', () => {
    const compiled = schemaOf(compileDocument([verifies()]));
    expect(compiled.rules?.map((rule) => rule.ruleId)).toEqual(['r_verify']);
  });

  it('admits one expression that verifies two signatures with their own coverage', () => {
    // Each digest answers one signature, so agreement is per signature rather than between
    // every digest and every signer in the slot.
    const fields = [
      FIELDS[0],
      FIELDS[1],
      { ...FIELDS[2], fieldId: 'f_signature_a', covers: ['f_amount'] },
      { ...FIELDS[2], fieldId: 'f_signature_b', covers: ['f_note'] },
    ] as readonly Record<string, unknown>[];
    const rule = {
      ...verifies(),
      scope: 'record',
      fieldId: undefined,
      expr: 'digest([f_amount], context.schema_version) == f_signature_a.dataHash and digest([f_note], context.schema_version) == f_signature_b.dataHash',
    };
    const compiled = schemaOf(compileDocument([rule], fields));
    expect(compiled.fields.find((field) => field.fieldId === 'f_signature_b')?.covers).toEqual([
      'f_note',
    ]);
  });
});

describe('a signature_capture field nested in a record', () => {
  const NESTED: readonly Record<string, unknown>[] = [
    { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    {
      fieldId: 'f_block',
      primitive: 'record',
      fields: [
        {
          fieldId: 'f_signature',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_amount'],
        },
      ],
    },
  ];

  /** The same declaration with a different, equally valid coverage target. */
  const alternativeNested: readonly Record<string, unknown>[] = [
    ...NESTED,
    { fieldId: 'f_other', primitive: 'string', control: 'text' },
  ].map((field) =>
    field['fieldId'] === 'f_block'
      ? {
          ...field,
          fields: (field['fields'] as readonly Record<string, unknown>[]).map((member) =>
            member['fieldId'] === 'f_signature' ? { ...member, covers: ['f_other'] } : member,
          ),
        }
      : field,
  );

  function nestedVerification(targets: string): Record<string, unknown> {
    return {
      ruleId: 'r_verify',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.signature',
      expr: `digest(${targets}, context.schema_version) == f_block.f_signature.dataHash`,
    };
  }

  it('is found by the compile checks and hashed into behaviorHash', () => {
    // A record that carries a signature is a normal shape, so both the declaration checks and
    // the `(fieldId, covers)` behaviour pairs must reach nested declarations.
    expect(failures(compileDocument([nestedVerification('[f_block]')], NESTED))[0]?.code).toBe(
      'SIGNATURE_COVERAGE',
    );
    const declared = schemaOf(compileDocument([], NESTED));
    const alternative = schemaOf(compileDocument([], alternativeNested));
    expect(artifactBehaviour(alternative).behaviorHash).not.toBe(
      artifactBehaviour(declared).behaviorHash,
    );
  });

  it('admits a digest that binds its declared coverage', () => {
    expect(compileDocument([nestedVerification('[f_amount]')], NESTED).ok).toBe(true);
  });

  it('fails compile when it covers the record container that holds it', () => {
    // The container's value holds the signature itself, including its digest, so covering an
    // ancestor container has the same fixed-point cycle as covering itself directly.
    const selfContainer: readonly Record<string, unknown>[] = NESTED.map((field) =>
      field['fieldId'] === 'f_block'
        ? {
            ...field,
            fields: (field['fields'] as readonly Record<string, unknown>[]).map((member) =>
              member['fieldId'] === 'f_signature' ? { ...member, covers: ['f_block'] } : member,
            ),
          }
        : field,
    );
    expect(failures(compileDocument([], selfContainer))).toEqual([
      expect.objectContaining({
        code: 'SIGNATURE_COVERAGE',
        path: '$.fields[1].fields[0].covers[0]',
      }),
    ]);
  });
});

describe('the declared coverage is behaviour', () => {
  it('changes behaviorHash when a field declares coverage', () => {
    // Both documents are valid captures, and only the declared target list differs: no rule
    // recomputes either binding, so nothing else about the artifact's behaviour moved.
    const wide = schemaOf(compileDocument([], FIELDS));
    const narrow = schemaOf(compileDocument([], signatureWith({ covers: ['f_note'] })));
    expect(artifactBehaviour(narrow).behaviorHash).not.toBe(artifactBehaviour(wide).behaviorHash);
  });

  it('leaves behaviorHash alone when nothing else changes', () => {
    const first = schemaOf(compileDocument([verifies()]));
    const second = schemaOf(compileDocument([verifies()]));
    expect(artifactBehaviour(second).behaviorHash).toBe(artifactBehaviour(first).behaviorHash);
  });

  it('is reproduced by the independent Python oracle', () => {
    const compiled = schemaOf(compileDocument([verifies()]));
    expect(oracleBehaviorHash(compiled)).toBe(artifactBehaviour(compiled).behaviorHash);
  });

  it('is reproduced by the independent Python oracle for a client-target artifact', () => {
    // The tier is packaging, not a decision: where it changes what the artifact carries (a client
    // stub in place of a server rule) the rules already hash differently. A server artifact never
    // states the member, so only a client one exercises the exclusion, and the oracle must agree
    // with the runtime or an offline artifact's identity would differ from the server's.
    const compiled = schemaOf(
      compile(JSON.stringify(documentOf([verifies()])), { target: 'client' }),
    );
    expect(compiled.target).toBe('client');
    expect(oracleBehaviorHash(compiled)).toBe(artifactBehaviour(compiled).behaviorHash);
  });
});
