import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  AxiomError,
  evaluate,
  evaluateSubmission,
  exportSubmission,
  signatureBinding,
  tryExportSubmission,
  verifySignature,
} from '@azx-pbc/axiom-runtime';
import { exportSubmission as exportSubmissionFromEvaluateDoor } from '@azx-pbc/axiom-runtime/evaluate';
import type { CompiledSchema, EvaluationInput } from '@azx-pbc/axiom-runtime';

/**
 * The submission projection, `spec/semantics/canonical-v1.md` section 6: what a hidden field's
 * captured value does, and the refusal that keeps a signature from travelling
 * without the values it binds.
 *
 * Every document is compiled, so the policy the projection reads is the policy the artifact
 * carries, and every call goes through the public `exportSubmission`.
 */

interface Declaration {
  readonly fieldId: string;
  readonly primitive?: string;
  readonly control?: string;
  readonly fields?: readonly Declaration[];
  readonly rowKey?:
    | { readonly mode: 'natural'; readonly fieldId: string }
    | { readonly mode: 'assigned' };
  readonly onHide?: string;
  readonly covers?: readonly string[];
  readonly minItems?: number;
  readonly maxItems?: number;
}

const FIELDS: readonly Declaration[] = [
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_note', primitive: 'string', control: 'text' },
  { fieldId: 'f_keep', primitive: 'string', control: 'text' },
  {
    fieldId: 'f_signature',
    primitive: 'signature_ref',
    control: 'signature_capture',
    covers: ['f_note'],
  },
  {
    fieldId: 'f_address',
    primitive: 'record',
    fields: [
      { fieldId: 'f_street', primitive: 'string', control: 'text' },
      { fieldId: 'f_region', primitive: 'string', control: 'text' },
    ],
  },
  {
    fieldId: 'f_lines',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row' },
    fields: [
      { fieldId: 'f_row', primitive: 'string', control: 'text' },
      { fieldId: 'f_line_note', primitive: 'string', control: 'text' },
      { fieldId: 'f_line_token', primitive: 'string', control: 'text' },
    ],
  },
];

/** Every declaration with `fieldId` re-stated with `onHide`, at any nesting level. */
function withOnHide(
  fields: readonly Declaration[],
  fieldId: string,
  onHide: string,
): readonly Declaration[] {
  return fields.map((field) => ({
    ...field,
    ...(field.fieldId === fieldId ? { onHide } : {}),
    ...(field.fields === undefined ? {} : { fields: withOnHide(field.fields, fieldId, onHide) }),
  }));
}

/** A `visible` rule that hides its targets while `f_flag` is false. */
function hides(targets: readonly string[] | string): unknown {
  const expr = 'f_flag';
  return Array.isArray(targets)
    ? {
        ruleId: 'r_visible',
        kind: 'visible',
        scope: 'record',
        evaluateOn: 'client',
        fieldIds: targets,
        expr,
      }
    : {
        ruleId: 'r_visible',
        kind: 'visible',
        scope: 'field',
        evaluateOn: 'client',
        fieldId: targets,
        expr,
      };
}

function compileDocument(authored: {
  readonly fields?: readonly Declaration[];
  readonly rules?: readonly unknown[];
  readonly onHide?: string;
  readonly messages?: Readonly<Record<string, unknown>>;
}): CompiledSchema {
  const result = compile(
    JSON.stringify({
      schemaId: 'submission_projection',
      schemaVersion: 1,
      exprVersion: 1,
      ...(authored.onHide === undefined ? {} : { onHide: authored.onHide }),
      fields: authored.fields ?? FIELDS,
      rules: authored.rules ?? [],
      ...(authored.messages === undefined ? {} : { messages: authored.messages }),
    }),
  );
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.schema;
}

function signature(covered: readonly { fieldId: string; rowKey?: string }[]): unknown {
  return {
    id: 'sig_01',
    mediaRefId: 'media_01',
    signerRole: 'OPERATOR',
    signedAt: '2026-11-20T14:06:00.000Z',
    schemaVersion: 1,
    coveredTargets: covered,
    dataHash: '3a7bd3e2360a3d29eea436fcfb7e44c735d117c42d1c1835420b6b9942dd4f1b',
    status: 'SIGNED',
  };
}

/** `f_flag` is false, so every `visible` rule here hides what it names. */
const HIDDEN: EvaluationInput = {
  values: { f_flag: false, f_note: 'captured', f_keep: 'kept' },
};

/** `f_flag` is true, so the same rules decide nothing. */
const SHOWN: EvaluationInput = {
  values: { f_flag: true, f_note: 'captured', f_keep: 'kept' },
};

/** The refusal an export raised, failing loudly when it did not raise one. */
function refusalOf(action: () => unknown): AxiomError {
  try {
    action();
  } catch (error) {
    if (error instanceof AxiomError) return error;
    throw error;
  }
  throw new Error('the export succeeded when it should have been refused');
}

describe('a hidden field under the document policy', () => {
  const hiding = [hides('f_note')];

  it('is preserved by default', () => {
    expect(exportSubmission(compileDocument({ rules: hiding }), HIDDEN)).toEqual({
      f_flag: false,
      f_note: 'captured',
      f_keep: 'kept',
    });
  });

  it('is preserved when the document says so', () => {
    expect(
      exportSubmission(compileDocument({ rules: hiding, onHide: 'preserve' }), HIDDEN),
    ).toEqual({ f_flag: false, f_note: 'captured', f_keep: 'kept' });
  });

  it('is excluded when the document says so', () => {
    expect(exportSubmission(compileDocument({ rules: hiding, onHide: 'exclude' }), HIDDEN)).toEqual(
      { f_flag: false, f_keep: 'kept' },
    );
  });

  it('is exported while the rule leaves it visible, whatever the policy', () => {
    // the policy decides what a hidden value means, not what a visible one does.
    expect(exportSubmission(compileDocument({ rules: hiding, onHide: 'exclude' }), SHOWN)).toEqual({
      f_flag: true,
      f_note: 'captured',
      f_keep: 'kept',
    });
  });

  it('keeps the captured value in the caller record', () => {
    const input: EvaluationInput = { values: { f_flag: false, f_note: 'captured' } };
    exportSubmission(compileDocument({ rules: hiding, onHide: 'exclude' }), input);
    expect(input.values).toEqual({ f_flag: false, f_note: 'captured' });
  });
});

describe('a field policy overriding the document', () => {
  const hiding = [hides('f_note')];

  it('excludes one field of a preserving document', () => {
    const schema = compileDocument({
      fields: withOnHide(FIELDS, 'f_note', 'exclude'),
      rules: hiding,
    });
    expect(exportSubmission(schema, HIDDEN)).toEqual({ f_flag: false, f_keep: 'kept' });
  });

  it('preserves one field of an excluding document', () => {
    const schema = compileDocument({
      fields: withOnHide(FIELDS, 'f_note', 'preserve'),
      rules: hiding,
      onHide: 'exclude',
    });
    expect(exportSubmission(schema, HIDDEN)).toEqual({
      f_flag: false,
      f_note: 'captured',
      f_keep: 'kept',
    });
  });
});

describe('a rule naming a container', () => {
  const input: EvaluationInput = {
    values: { f_flag: false, f_address: { f_street: 'Main', f_region: 'NSW' } },
  };

  it('hides the members it declares, so a member policy still applies', () => {
    // The container is preserved and the member it hides is excluded by its own policy: hiding
    // cascades to what the container declares and the leaf decides its own
    // value.
    const schema = compileDocument({
      fields: withOnHide(FIELDS, 'f_street', 'exclude'),
      rules: [hides(['f_address'])],
    });
    expect(exportSubmission(schema, input)).toEqual({
      f_flag: false,
      f_address: { f_region: 'NSW' },
    });
  });

  it('never consults a member of a container it excludes', () => {
    // The container's own policy drops the whole value, so the member's `preserve` has nothing
    // to keep: a leaf decides a value that is still projected.
    const schema = compileDocument({
      fields: withOnHide(FIELDS, 'f_street', 'preserve'),
      rules: [hides(['f_address'])],
      onHide: 'exclude',
    });
    expect(exportSubmission(schema, input)).toEqual({ f_flag: false });
  });
});

describe('hiding cascades into an array', () => {
  it('excludes a member of every row when the array is preserved', () => {
    const schema = compileDocument({
      fields: withOnHide(FIELDS, 'f_line_note', 'exclude'),
      rules: [hides(['f_lines'])],
    });
    expect(
      exportSubmission(schema, {
        values: {
          f_flag: false,
          f_lines: [{ f_row: 'r_1', f_line_note: 'one', f_line_token: 't_1' }],
        },
      }),
    ).toEqual({ f_flag: false, f_lines: [{ f_row: 'r_1', f_line_token: 't_1' }] });
  });
});

describe('access still decides before any policy', () => {
  it('omits a stored write_only value under a preserving policy', () => {
    expect(
      exportSubmission(compileDocument({ onHide: 'preserve' }), {
        values: { f_note: 'stored-secret' },
        access: [{ fieldId: 'f_note', access: 'write_only' }],
      }),
    ).toEqual({});
  });

  it('omits a hidden value that is also write_only', () => {
    expect(
      exportSubmission(compileDocument({ rules: [hides('f_note')], onHide: 'preserve' }), {
        values: { f_flag: false, f_note: 'captured' },
        access: [{ fieldId: 'f_note', access: 'write_only' }],
      }),
    ).toEqual({ f_flag: false });
  });

  it('omits an array carrying a server-redacted row rather than re-exporting a partial list', () => {
    // A row-scoped redaction on a declared array collapses to the whole array declaration
    // (`[ACCESS-3.1.2]`), so submission export withholds the entire array rather than shipping
    // a silently shortened list.
    expect(
      exportSubmission(compileDocument({}), {
        values: {
          f_lines: [
            { f_row: 'r_1', f_line_note: 'one', f_line_token: 't_1' },
            { f_row: 'r_2', f_line_note: 'two', f_line_token: 't_2' },
          ],
        },
        redacted: [{ fieldId: 'f_lines', rowKey: 'r_1' }],
      }),
    ).toEqual({});
  });

  it('refuses a signature covering a row the server redacted', () => {
    expect(() =>
      exportSubmission(compileDocument({}), {
        values: {
          f_lines: [{ f_row: 'r_1', f_line_note: 'one', f_line_token: 't_1' }],
          f_signature: signature([{ fieldId: 'f_lines' }]),
        },
        redacted: [{ fieldId: 'f_lines', rowKey: 'r_1' }],
      }),
    ).toThrow(/must not travel/);
  });
});

describe('a signature that would outlive a value it binds', () => {
  const covering = (covered: readonly { fieldId: string; rowKey?: string }[]): EvaluationInput => ({
    values: {
      f_flag: false,
      f_note: 'captured',
      f_keep: 'kept',
      f_signature: signature(covered),
    },
  });

  it('refuses to export while excluding a covered target', () => {
    const schema = compileDocument({ rules: [hides('f_note')], onHide: 'exclude' });
    expect(() => exportSubmission(schema, covering([{ fieldId: 'f_note' }]))).toThrow(
      /must not travel/,
    );
    try {
      exportSubmission(schema, covering([{ fieldId: 'f_note' }]));
    } catch (error) {
      expect((error as { code?: string }).code).toBe('SIGNATURE_COVER_EXCLUDED');
    }
  });

  it.each(['first', 'last'] as const)(
    'refuses wherever the signature is declared (%s)',
    (order) => {
      // the preflight covers the whole projection, so declaring the signature
      // before the excluded target (`first`) or after it (`last`) must yield the same refusal.
      const others = FIELDS.filter((field) => field.fieldId !== 'f_signature');
      const declaration = FIELDS.find((field) => field.fieldId === 'f_signature');
      if (declaration === undefined) throw new Error('missing f_signature fixture');
      const fields = order === 'first' ? [declaration, ...others] : [...others, declaration];
      const schema = compileDocument({
        fields,
        rules: [hides('f_note')],
        onHide: 'exclude',
      });
      let code: string | undefined;
      try {
        exportSubmission(schema, covering([{ fieldId: 'f_note' }]));
      } catch (error) {
        code = (error as { code?: string }).code;
      }
      expect(code).toBe('SIGNATURE_COVER_EXCLUDED');
    },
  );

  it('exports when the covered value is preserved', () => {
    const schema = compileDocument({ rules: [hides('f_note')], onHide: 'preserve' });
    const exported = exportSubmission(schema, covering([{ fieldId: 'f_note' }]));
    expect(exported).toEqual({
      f_flag: false,
      f_note: 'captured',
      f_keep: 'kept',
      f_signature: signature([{ fieldId: 'f_note' }]),
    });
  });

  it('exports when the signature is excluded with the value', () => {
    const schema = compileDocument({
      fields: withOnHide(FIELDS, 'f_signature', 'exclude'),
      rules: [hides(['f_note', 'f_signature'])],
      onHide: 'exclude',
    });
    expect(exportSubmission(schema, covering([{ fieldId: 'f_note' }]))).toEqual({
      f_flag: false,
      f_keep: 'kept',
    });
  });

  it('refuses when a covered row is withheld', () => {
    const input: EvaluationInput = {
      values: {
        f_lines: [
          { f_row: 'r_1', f_line_note: 'one', f_line_token: 't_1' },
          { f_row: 'r_2', f_line_note: 'two', f_line_token: 't_2' },
        ],
        f_signature: signature([{ fieldId: 'f_line_token', rowKey: 'r_2' }]),
      },
      access: [
        { fieldId: 'f_lines', access: 'read_only' },
        { fieldId: 'f_line_token', rowKey: 'r_2', access: 'write_only' },
      ],
    };
    expect(() => exportSubmission(compileDocument({}), input)).toThrow(/must not travel/);
  });

  it('refuses when the array that holds a covered row is withheld', () => {
    // The whole container is dropped, so the row it holds never travels — the target is
    // resolved to the array above it rather than to a row that was never projected.
    const schema = compileDocument({
      rules: [hides(['f_lines'])],
      onHide: 'exclude',
    });
    const input: EvaluationInput = {
      values: {
        f_flag: false,
        f_lines: [{ f_row: 'r_1', f_line_note: 'one', f_line_token: 't_1' }],
        f_signature: signature([{ fieldId: 'f_line_token', rowKey: 'r_1' }]),
      },
    };
    expect(() => exportSubmission(schema, input)).toThrow(/must not travel/);
  });

  it('exports when the covered row travels', () => {
    const input: EvaluationInput = {
      values: {
        f_lines: [
          { f_row: 'r_1', f_line_note: 'one', f_line_token: 't_1' },
          { f_row: 'r_2', f_line_note: 'two', f_line_token: 't_2' },
        ],
        f_signature: signature([{ fieldId: 'f_line_token', rowKey: 'r_1' }]),
      },
      access: [
        { fieldId: 'f_lines', access: 'read_only' },
        { fieldId: 'f_line_token', rowKey: 'r_2', access: 'write_only' },
      ],
    };
    expect(exportSubmission(compileDocument({}), input)).toMatchObject({
      f_lines: [
        { f_row: 'r_1', f_line_note: 'one', f_line_token: 't_1' },
        { f_row: 'r_2', f_line_note: 'two' },
      ],
    });
  });
});

describe('the projection derives its own snapshot', () => {
  it('reads visibility from the tier the call evaluates on', () => {
    // A server-tier `visible` rule is `DEFERRED` on a device, and a deferred
    // rule leaves the field visible, so the excluding document withholds the
    // value on the server and exports it on a device. No caller-supplied report can claim the
    // other answer, because none is accepted.
    const schema = compileDocument({
      rules: [{ ...(hides('f_note') as object), evaluateOn: 'server' }],
      onHide: 'exclude',
    });
    const input: EvaluationInput = { values: { f_flag: false, f_note: 'captured' } };
    // The projection agrees with the report it projects, in both directions.
    expect(evaluate(schema, input, { tier: 'server' }).rules[0]?.status).toBe('FAIL');
    expect(evaluate(schema, input, { tier: 'client' }).rules[0]?.status).toBe('DEFERRED');
    expect(exportSubmission(schema, input, { tier: 'server' })).toEqual({ f_flag: false });
    expect(exportSubmission(schema, input, { tier: 'client' })).toEqual({
      f_flag: false,
      f_note: 'captured',
    });
  });
});

describe('computed values in the submission', () => {
  const COMPUTED_FIELDS: readonly Declaration[] = [
    { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
    { fieldId: 'f_base', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
    {
      fieldId: 'f_signature',
      primitive: 'signature_ref',
      control: 'signature_capture',
      covers: ['f_total'],
    },
  ];

  /** `f_total` is `f_base + 1`, so the writer owns the field the submission must carry. */
  const totalRule = {
    ruleId: 'r_total',
    kind: 'compute',
    scope: 'field',
    fieldId: 'f_total',
    evaluateOn: 'client',
    expr: 'f_base + 1',
  };

  it('carries a decided computed value the submission never held', () => {
    const schema = compileDocument({ fields: COMPUTED_FIELDS, rules: [totalRule] });
    expect(exportSubmission(schema, { values: { f_base: '11' } })).toEqual({
      f_base: '11',
      f_total: '12',
    });
  });

  it('exports a computed-covered signature and verifies it against the export', () => {
    const schema = compileDocument({ fields: COMPUTED_FIELDS, rules: [totalRule] });
    const coveredTargets = [{ fieldId: 'f_total' }];
    // The digest binds the computed value, not the submission's absence of it.
    const dataHash = signatureBinding([{ target: { fieldId: 'f_total' }, value: '12' }], 1);
    const stored = { ...(signature(coveredTargets) as object), dataHash };

    const exported = exportSubmission(schema, {
      values: { f_base: '11', f_signature: stored },
    });
    expect(exported['f_total']).toBe('12');
    expect(
      verifySignature(
        new Map([[schema.schemaVersion, schema]]),
        { values: exported },
        'f_signature',
        {
          coveredTargets,
          schemaVersion: 1,
          dataHash,
        },
      ),
    ).toEqual({ kind: 'verified', dataHash });
  });

  it('omits a hidden computed target under the excluding policy', () => {
    const schema = compileDocument({
      fields: withOnHide(COMPUTED_FIELDS, 'f_total', 'exclude'),
      rules: [totalRule, hides('f_total')],
    });
    const input: EvaluationInput = { values: { f_base: '11', f_flag: false } };
    // The report still states the writer's result; the projection does not carry the value.
    expect(
      evaluate(schema, input, {}).rules.find((result) => result.ruleId === 'r_total'),
    ).toMatchObject({ status: 'PASS', value: '12' });
    expect(exportSubmission(schema, input)).toEqual({ f_base: '11', f_flag: false });
  });

  it('refuses a signature whose computed target the projection withholds', () => {
    const schema = compileDocument({
      fields: withOnHide(COMPUTED_FIELDS, 'f_total', 'exclude'),
      rules: [totalRule, hides('f_total')],
    });
    const stored = signature([{ fieldId: 'f_total' }]);
    expect(() =>
      exportSubmission(schema, {
        values: { f_base: '11', f_flag: false, f_signature: stored },
      }),
    ).toThrow(/covers f_total, which the submission leaves out/);
  });
});

/**
 * The effective policy, whichever layer states it, and the refusal's own safety:
 * `[CANON-6.1.5]` excludes a hidden field only when its effective policy is `exclude`, and
 * `[CANON-6.1.1]` makes the projection a function that never mutates `input`. The refusal is
 * built from the target *reference* the signature names, never from the value it binds, so the
 * withheld value cannot reach the diagnostic `[EXPR-18.1.3]`.
 */
describe('the effective policy and the refusal it can raise', () => {
  const SECRET = 'sk_live_value_that_must_not_be_quoted';
  const input = (): EvaluationInput => ({
    values: { f_flag: false, f_note: SECRET, f_keep: 'kept' },
  });

  it.each([
    { policy: 'exclude', expected: { f_flag: false, f_keep: 'kept' } },
    { policy: 'preserve', expected: { f_flag: false, f_note: SECRET, f_keep: 'kept' } },
  ])(
    'applies the field\'s own `onHide: "$policy"` once the rule hides it',
    ({ policy, expected }) => {
      // The document says nothing, so the field's declaration is the only policy in play.
      const schema = compileDocument({
        fields: withOnHide(FIELDS, 'f_note', policy),
        rules: [hides('f_note')],
      });
      const exported = exportSubmission(schema, input());
      expect(exported).toEqual(expected);
      expect(Object.hasOwn(exported, 'f_note')).toBe(policy === 'preserve');
    },
  );

  it.each([
    { label: 'the document', schema: { rules: [hides('f_note')], onHide: 'exclude' } },
    {
      label: 'the field',
      schema: {
        fields: withOnHide(FIELDS, 'f_note', 'exclude'),
        rules: [hides('f_note')],
      },
    },
  ])(
    'refuses under `onHide: "exclude"` from $label, naming the code and the signature path',
    ({ schema }) => {
      // The covered value does not travel, so exporting its signature must not return a
      // submission quietly missing it: the refusal carries the named code and locates the
      // `signature_ref` the caller would have exported.
      const covered: EvaluationInput = {
        values: {
          f_flag: false,
          f_note: SECRET,
          f_signature: signature([{ fieldId: 'f_note' }]),
        },
      };
      const refusal = refusalOf(() => exportSubmission(compileDocument(schema), covered));
      expect(refusal.code).toBe('SIGNATURE_COVER_EXCLUDED');
      expect(refusal.path).toBe('$.values.f_signature');
      // It names the covered field, which is what the caller has to act on.
      expect(refusal.message).toContain('f_note');
    },
  );

  it('refuses without mutating the input or quoting the withheld value', () => {
    // Access entries and a nested record are part of the input too, so a mutation anywhere
    // would show up in the snapshot the comparison takes.
    const schema = compileDocument({
      rules: [hides('f_note')],
      onHide: 'exclude',
    });
    const supplied: EvaluationInput = {
      values: {
        f_flag: false,
        f_note: SECRET,
        f_keep: 'kept',
        f_address: { f_street: 'Main', f_region: 'NSW' },
        f_signature: signature([{ fieldId: 'f_note' }]),
      },
      access: [
        { fieldId: 'f_address', access: 'read_only' },
        { fieldId: 'f_note', access: 'read_write' },
      ],
      sessionWrites: [{ fieldId: 'f_note' }],
    };
    const before = structuredClone(supplied);

    const refusal = refusalOf(() => exportSubmission(schema, supplied));

    expect(supplied).toEqual(before);
    // The diagnostic says which target it covers, never the value behind it.
    expect(refusal.message).not.toContain(SECRET);
    expect(String(refusal)).not.toContain(SECRET);
  });
});

/**
 * An array whose row ids only the session holds (`[IDENT-2.1.4]`): no member of the record carries
 * the key, so a row-addressed rule, access entry, redaction or covered target resolves only
 * through the manifest `exportSubmission` forwards.
 */
describe('projecting a host-assigned array', () => {
  const ASSIGNED_FIELDS: readonly Declaration[] = [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
      ],
    },
    {
      fieldId: 'f_signature',
      primitive: 'signature_ref',
      control: 'signature_capture',
      // A declared target names a field, never one row of it, so the capture binds the whole
      // list and a signature that travels beside a shortened list is refused below.
      covers: ['f_rows'],
    },
  ];

  const ROWS = [
    { f_qty: 2, f_note: 'first' },
    { f_qty: 3, f_note: 'second' },
  ];

  /** The session's manifest for the one assigned array, in array order. */
  const assignedRowKeys = (fieldId: string): readonly string[] | undefined =>
    fieldId === 'f_rows' ? ['row-a', 'row-b'] : undefined;

  /** One row-scoped writer: `f_total` is `$it.f_qty * 2` for every row the manifest names. */
  const rowTotalRule = {
    ruleId: 'r_row_total',
    kind: 'compute',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_total',
    evaluateOn: 'client',
    expr: '$it.f_qty * 2',
  };

  /** The rows as the record holds them: no writer owns a member and none is withheld. */
  const plainRows = {
    f_rows: [
      { f_qty: 2, f_note: 'first' },
      { f_qty: 3, f_note: 'second' },
    ],
  };

  /** The same rows beside the per-row totals their writer decided. */
  const rowsWithTotals = {
    f_rows: [
      { f_qty: 2, f_total: 4, f_note: 'first' },
      { f_qty: 3, f_total: 6, f_note: 'second' },
    ],
  };

  it('carries a per-row computed value, and omits it when no manifest names the rows', () => {
    const schema = compileDocument({ fields: ASSIGNED_FIELDS, rules: [rowTotalRule] });
    const input: EvaluationInput = { values: { f_rows: ROWS } };
    expect(exportSubmission(schema, input, {}, { assignedRowKeys })).toEqual(rowsWithTotals);
    // A stateless call without the manifest cannot name a row, so the sole writer's value is not
    // the submission's to state: the member is omitted rather than paired by list position.
    expect(exportSubmission(schema, input)).toEqual(plainRows);
  });

  it('applies a row-scoped access entry and the row-scoped session write that unlocks it', () => {
    const schema = compileDocument({ fields: ASSIGNED_FIELDS });
    const input: EvaluationInput = {
      values: { f_rows: ROWS },
      access: [
        { fieldId: 'f_note', access: 'read_write' },
        { fieldId: 'f_note', rowKey: 'row-a', access: 'write_only' },
      ],
    };
    expect(exportSubmission(schema, input, {}, { assignedRowKeys })).toEqual({
      f_rows: [{ f_qty: 2 }, { f_qty: 3, f_note: 'second' }],
    });
    // The session wrote row-a, so that value is the device's own and travels.
    expect(
      exportSubmission(
        schema,
        { ...input, sessionWrites: [{ fieldId: 'f_note', rowKey: 'row-a' }] },
        {},
        { assignedRowKeys },
      ),
    ).toEqual(plainRows);
    // Without the manifest the row entry addresses no row, and a member whose rows the answer
    // cannot address is withheld everywhere rather than read as if the entry did not exist.
    expect(exportSubmission(schema, input)).toEqual({
      f_rows: [{ f_qty: 2 }, { f_qty: 3 }],
    });
  });

  it('withholds a member the host redacted for one row', () => {
    const schema = compileDocument({ fields: ASSIGNED_FIELDS });
    const input: EvaluationInput = {
      values: { f_rows: ROWS },
      redacted: [{ fieldId: 'f_note', rowKey: 'row-b' }],
    };
    expect(exportSubmission(schema, input, {}, { assignedRowKeys })).toEqual({
      f_rows: [{ f_qty: 2, f_note: 'first' }, { f_qty: 3 }],
    });
    // Without the manifest no row can be addressed, so the redaction names no row the export can
    // place its held value in: the list is withheld whole rather than exported under its
    // declaration with the redacted member still in place.
    expect(exportSubmission(schema, input)).toEqual({});
  });

  it('refuses a signature whose covered list the projection does not carry whole', () => {
    const schema = compileDocument({ fields: ASSIGNED_FIELDS });
    const input: EvaluationInput = {
      values: { f_rows: ROWS, f_signature: signature([{ fieldId: 'f_rows' }]) },
      redacted: [{ fieldId: 'f_note', rowKey: 'row-b' }],
    };
    // The capture binds the whole list, so the row the projection carries without its redacted
    // member is a value the digest was not computed over.
    const refusal = refusalOf(() => exportSubmission(schema, input, {}, { assignedRowKeys }));
    expect(refusal.code).toBe('SIGNATURE_COVER_EXCLUDED');
    expect(refusal.path).toBe('$.values.f_signature');
    expect(refusal.message).toContain('f_rows');

    // No manifest names the rows, so no row can be addressed and the list is withheld whole: a
    // capture over it binds a value the body does not carry, so it must not travel either.
    const unaddressed = refusalOf(() => exportSubmission(schema, input));
    expect(unaddressed.code).toBe('SIGNATURE_COVER_EXCLUDED');
    expect(unaddressed.path).toBe('$.values.f_signature');
    expect(unaddressed.message).toContain('f_rows');
  });

  it('refuses a stored blob that names a row whose member is withheld', () => {
    // The wire contract admits a row key on a covered target, so the projection must decide one
    // rather than assume every blob names a field: the member it binds is withheld, and exporting
    // the blob would describe a value the submission does not carry.
    const schema = compileDocument({ fields: ASSIGNED_FIELDS });
    const refusal = refusalOf(() =>
      exportSubmission(
        schema,
        {
          values: {
            f_rows: ROWS,
            f_signature: signature([{ fieldId: 'f_note', rowKey: 'row-b' }]),
          },
          redacted: [{ fieldId: 'f_note', rowKey: 'row-b' }],
        },
        {},
        { assignedRowKeys },
      ),
    );
    expect(refusal.code).toBe('SIGNATURE_COVER_EXCLUDED');
    expect(refusal.message).toContain('f_note@string:row-b');
  });

  it('carries a signature over the covered list when every row member travels', () => {
    const schema = compileDocument({ fields: ASSIGNED_FIELDS, rules: [rowTotalRule] });
    expect(
      exportSubmission(
        schema,
        {
          values: {
            f_rows: ROWS,
            f_signature: signature([{ fieldId: 'f_rows' }]),
          },
        },
        {},
        { assignedRowKeys },
      ),
    ).toMatchObject({
      ...rowsWithTotals,
      f_signature: { coveredTargets: [{ fieldId: 'f_rows' }] },
    });
  });

  it('carries an enclosing assigned list when a row-scoped redaction targets a nested natural-keyed list', () => {
    const schema = compileDocument({
      fields: [
        {
          fieldId: 'f_orders',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [
            {
              fieldId: 'f_lines',
              primitive: 'array',
              rowKey: { mode: 'natural', fieldId: 'f_line_code' },
              fields: [
                { fieldId: 'f_line_code', primitive: 'string', control: 'text' },
                { fieldId: 'f_line_text', primitive: 'string', control: 'text' },
              ],
            },
          ],
        },
      ],
    });
    const input: EvaluationInput = {
      values: {
        f_orders: [
          {
            f_lines: [
              { f_line_code: 'L1', f_line_text: 'HELD' },
              { f_line_code: 'L2', f_line_text: 'carried' },
            ],
          },
        ],
      },
      overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      redacted: [{ fieldId: 'f_line_text', rowKey: 'L1' }],
    };
    const carried = {
      f_orders: [
        { f_lines: [{ f_line_code: 'L1' }, { f_line_code: 'L2', f_line_text: 'carried' }] },
      ],
    };

    // With a manifest, the outer assigned rows carry identity and the inner natural list honours
    // its row-scoped redaction.
    expect(tryExportSubmission(schema, input, {}, { assignedRowKeys: () => ['srv-1'] })).toEqual({
      ok: true,
      values: carried,
      rowManifest: { f_orders: ['srv-1'] },
      rowIdentity: { f_orders: { mode: 'assigned', keys: ['srv-1'] } },
      withheld: ['f_line_text'],
    });

    // Without a manifest for `f_orders`, the redaction still belongs to `f_lines` (its nearest
    // enclosing array), so `f_orders` is carried and only the redacted inner member is withheld.
    expect(tryExportSubmission(schema, input)).toEqual({
      ok: true,
      values: carried,
      rowManifest: {},
      rowIdentity: {},
      withheld: ['f_line_text'],
    });

    // When an inner natural row lacks its key, only `f_lines` fails closed and `f_orders` still travels.
    expect(
      tryExportSubmission(schema, {
        ...input,
        values: {
          f_orders: [{ f_lines: [{ f_line_text: 'HELD' }] }],
        },
      }),
    ).toEqual({
      ok: true,
      values: { f_orders: [{}] },
      rowManifest: {},
      rowIdentity: {},
      withheld: ['f_lines'],
    });
  });

  it('withholds an unaddressed assigned list when a row-scoped redaction targets a record member inside its rows', () => {
    const schema = compileDocument({
      fields: [
        {
          fieldId: 'f_orders',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [
            {
              fieldId: 'f_meta',
              primitive: 'record',
              fields: [{ fieldId: 'f_order_note', primitive: 'string', control: 'text' }],
            },
          ],
        },
      ],
    });
    const input: EvaluationInput = {
      values: {
        f_orders: [{ f_meta: { f_order_note: 'HELD' } }, { f_meta: { f_order_note: 'open' } }],
      },
      overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      redacted: [{ fieldId: 'f_order_note', rowKey: 'srv-1' }],
    };

    expect(
      tryExportSubmission(schema, input, {}, { assignedRowKeys: () => ['srv-1', 'srv-2'] }),
    ).toEqual({
      ok: true,
      values: {
        f_orders: [{ f_meta: {} }, { f_meta: { f_order_note: 'open' } }],
      },
      rowManifest: { f_orders: ['srv-1', 'srv-2'] },
      rowIdentity: { f_orders: { mode: 'assigned', keys: ['srv-1', 'srv-2'] } },
      withheld: ['f_order_note@string:srv-1'],
    });

    // `f_orders` is the nearest enclosing array of `f_order_note` (through `f_meta`), so omitting
    // its manifest makes that redaction unaddressable and withholds `f_orders` whole.
    expect(tryExportSubmission(schema, input)).toEqual({
      ok: true,
      values: {},
      rowManifest: {},
      rowIdentity: {},
      withheld: ['f_orders'],
    });
  });

  it('projects the same submission through the evaluate door', () => {
    const schema = compileDocument({ fields: ASSIGNED_FIELDS, rules: [rowTotalRule] });
    expect(
      exportSubmissionFromEvaluateDoor(
        schema,
        { values: { f_rows: ROWS } },
        {},
        { assignedRowKeys },
      ),
    ).toEqual(rowsWithTotals);
  });
});

describe('admission of rows the submission projection never delivered', () => {
  /** A top-level assigned list whose rows each hold a nested assigned list with a masked member. */
  const maskedNestedSchema = () =>
    compileDocument({
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [
            { fieldId: 'f_item', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_sub',
              primitive: 'array',
              rowKey: { mode: 'assigned' },
              fields: [
                { fieldId: 'f_sub_note', primitive: 'string', control: 'text' },
                { fieldId: 'f_sub_secret', primitive: 'string', control: 'password' },
              ],
            },
          ],
        },
      ],
    });

  /** `f_sub_secret` is masked to delivery but lifted for rule reads. */
  const maskedOverlay = {
    accessVersion: 1,
    defaultAccess: 'read_write' as const,
    rules: [{ kind: 'exact' as const, match: 'f_sub_secret', access: 'masked' as const }],
    allowMaskedRead: ['f_sub_secret'],
  };

  const maskedHeldValues = {
    f_rows: [{ f_item: 'A', f_sub: [{ f_sub_note: 'note', f_sub_secret: 'stored-secret' }] }],
  };

  const maskedAccessEntries = [
    { fieldId: 'f_rows', access: 'read_write' },
    { fieldId: 'f_item', access: 'read_write' },
    { fieldId: 'f_sub', access: 'read_write' },
    { fieldId: 'f_sub_note', access: 'read_write' },
    { fieldId: 'f_sub_secret', access: 'masked' },
  ] as const;

  it('keeps a nested assigned list with a masked member withheld when masked reads are lifted and preserves it at admission', () => {
    const schema = maskedNestedSchema();
    const exported = tryExportSubmission(
      schema,
      { values: maskedHeldValues, overlay: maskedOverlay },
      {},
      { writableOnly: true, assignedRowKeys: () => ['row-1'] },
    );

    // The lifted mask decides rule reads, never delivery: the masked value does not travel and
    // the nested list that holds it is not replaceable by the writable body that omits it.
    expect(exported).toEqual({
      ok: true,
      values: { f_rows: [{ f_item: 'A' }] },
      rowManifest: { f_rows: ['row-1'] },
      rowIdentity: { f_rows: { mode: 'assigned', keys: ['row-1'] } },
      withheld: ['f_sub@string:row-1'],
    });
    expect(JSON.stringify(exported)).not.toContain('stored-secret');

    if (!exported.ok) throw new Error('expected writable export to succeed');
    const admitted = evaluateSubmission(
      schema,
      { values: exported.values, rowManifest: exported.rowManifest },
      { tier: 'server' },
      { heldValues: maskedHeldValues },
      { kind: 'access', entries: maskedAccessEntries },
      { identity: new Map([['f_rows', ['row-1']]]) },
    );

    if (admitted.outcome !== 'evaluated') throw new Error(JSON.stringify(admitted.refusal));
    expect(admitted.input.values['f_rows']).toEqual(maskedHeldValues.f_rows);
    expect(admitted.rowManifest).toEqual({ f_rows: ['row-1'] });
    expect(JSON.stringify(admitted.report)).not.toContain('stored-secret');

    const forgedReplace = evaluateSubmission(
      schema,
      { values: { f_rows: [{ f_item: 'A', f_sub: [] }] }, rowManifest: { f_rows: ['row-1'] } },
      { tier: 'server' },
      { heldValues: maskedHeldValues },
      { kind: 'access', entries: maskedAccessEntries },
      { identity: new Map([['f_rows', ['row-1']]]) },
    );
    expect(forgedReplace.outcome).toBe('refused');
    if (forgedReplace.outcome !== 'refused') throw new Error('expected refusal');
    expect(forgedReplace.refusal.code).toBe('ACCESS_DENIED');
    expect(JSON.stringify(forgedReplace.refusal)).not.toContain('stored-secret');
  });

  function assignedRowAdmissionFixture() {
    const schema = compileDocument({
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          minItems: 2,
          maxItems: 2,
          fields: [
            { fieldId: 'f_label', primitive: 'string', control: 'text' },
            { fieldId: 'f_secret', primitive: 'string', control: 'password' },
          ],
        },
      ],
      messages: { m_secret: { en: 'A secret is required.' } },
      rules: [
        {
          ruleId: 'r_secret_required',
          kind: 'required',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_secret',
          evaluateOn: 'server',
          messageKey: 'm_secret',
          expr: 'true',
        },
      ],
    });
    const entries = [
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_label', access: 'read_write' },
      { fieldId: 'f_secret', access: 'write_only' },
    ] as const;
    const heldValues = {
      f_rows: [{ f_secret: 'held-one' }, { f_label: 'visible', f_secret: 'held-two' }],
    };
    const identity = new Map([['f_rows', ['row-1', 'row-2']]]);
    return { schema, entries, heldValues, identity };
  }

  it('evaluates a server item rule over preserved and visible assigned rows', () => {
    const { schema, entries, heldValues, identity } = assignedRowAdmissionFixture();
    const admitted = evaluateSubmission(
      schema,
      { values: { f_rows: [{ f_label: 'edited' }] }, rowManifest: { f_rows: ['row-2'] } },
      { tier: 'server' },
      { heldValues },
      { kind: 'access', entries },
      { identity },
    );

    if (admitted.outcome !== 'evaluated') throw new Error(JSON.stringify(admitted.refusal));
    expect(admitted.input.values['f_rows']).toEqual([
      { f_secret: 'held-one' },
      { f_label: 'edited', f_secret: 'held-two' },
    ]);
    expect(admitted.rowManifest).toEqual({ f_rows: ['row-1', 'row-2'] });
    expect(admitted.report.rules).toMatchObject([
      { ruleId: 'r_secret_required', status: 'PASS', rowKey: 'row-1' },
      { ruleId: 'r_secret_required', status: 'PASS', rowKey: 'row-2' },
    ]);
    expect(admitted.readiness.verdict).toBe('SUBMIT');
    expect(JSON.stringify(admitted.report)).not.toContain('held-one');
    expect(JSON.stringify(admitted.report)).not.toContain('held-two');
  });

  it('blocks an added row beyond maxItems after preserving an unseen assigned row', () => {
    const { schema, entries, heldValues, identity } = assignedRowAdmissionFixture();
    const overLimit = evaluateSubmission(
      schema,
      {
        values: {
          f_rows: [{ f_label: 'edited' }, { f_label: 'new', f_secret: 'client-written' }],
        },
        rowManifest: { f_rows: ['row-2', 'row-3'] },
      },
      { tier: 'server' },
      {
        heldValues,
        sessionWrites: [{ fieldId: 'f_secret', rowKey: 'row-3' }],
      },
      { kind: 'access', entries },
      { identity },
    );

    if (overLimit.outcome !== 'evaluated') throw new Error(JSON.stringify(overLimit.refusal));
    expect(overLimit.input.values['f_rows']).toHaveLength(3);
    expect(overLimit.rowManifest).toEqual({ f_rows: ['row-1', 'row-2', 'row-3'] });
    expect(overLimit.readiness.verdict).toBe('BLOCKED');
    expect(overLimit.readiness.blockers).toContainEqual({
      kind: 'cardinality',
      fieldId: 'f_rows',
      bound: 'maxItems',
      count: 3,
      limit: 2,
    });
  });

  it('evaluates a server item rule over a wholly withheld natural-keyed row without disclosing its key or secret in reports or refusals', () => {
    const secretKey = 'stored-natural-key';
    const secretValue = 'stored-natural-secret';
    const schema = compileDocument({
      fields: [
        {
          fieldId: 'f_lines',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_code' },
          fields: [
            { fieldId: 'f_code', primitive: 'string', control: 'password' },
            { fieldId: 'f_secret', primitive: 'string', control: 'password' },
          ],
        },
      ],
      messages: { m_secret: { en: 'A secret is required.' } },
      rules: [
        {
          ruleId: 'r_secret_required',
          kind: 'required',
          scope: 'item',
          fieldId: 'f_lines',
          targetFieldId: 'f_secret',
          evaluateOn: 'server',
          messageKey: 'm_secret',
          expr: 'true',
        },
      ],
    });
    const entries = [
      { fieldId: 'f_lines', access: 'read_write' },
      { fieldId: 'f_code', access: 'write_only' },
      { fieldId: 'f_secret', access: 'write_only' },
    ] as const;
    const heldValues = { f_lines: [{ f_code: secretKey, f_secret: secretValue }] };

    const outcome = evaluateSubmission(
      schema,
      { values: { f_lines: [] } },
      { tier: 'server' },
      { heldValues },
      { kind: 'access', entries },
    );

    if (outcome.outcome !== 'evaluated') throw new Error(JSON.stringify(outcome.refusal));
    expect(outcome.input.values['f_lines']).toEqual([{ f_code: secretKey, f_secret: secretValue }]);
    expect(outcome.rowManifest).toEqual({});
    expect(outcome.report.rules[0]?.rowKey).toBeUndefined();
    expect(JSON.stringify(outcome.report)).not.toContain(secretKey);
    expect(JSON.stringify(outcome.report)).not.toContain(secretValue);
    expect(JSON.stringify(outcome.readiness)).not.toContain(secretKey);
    expect(JSON.stringify(outcome.readiness)).not.toContain(secretValue);
    expect(outcome.readiness.verdict).toBe('SUBMIT');
    expect(outcome.report.rules).toMatchObject([{ ruleId: 'r_secret_required', status: 'PASS' }]);

    const cleared = evaluateSubmission(
      schema,
      { values: { f_lines: null } },
      { tier: 'server' },
      { heldValues },
      { kind: 'access', entries },
    );
    expect(cleared.outcome).toBe('refused');
    if (cleared.outcome !== 'refused') throw new Error('expected refusal');
    expect(cleared.refusal.code).toBe('ACCESS_DENIED');
    expect(cleared.refusal.cause?.kind).toBe('write');
    if (cleared.refusal.cause?.kind === 'write') {
      expect(cleared.refusal.cause.write.rowKey).toBeUndefined();
    }
    expect(JSON.stringify(cleared.refusal)).not.toContain(secretKey);
    expect(JSON.stringify(cleared.refusal)).not.toContain(secretValue);

    // When the required secret is absent on the preserved withheld row, readiness must block with
    // a keyless required blocker rather than failing open to SUBMIT.
    const missingSecret = evaluateSubmission(
      schema,
      { values: { f_lines: [] } },
      { tier: 'server' },
      { heldValues: { f_lines: [{ f_code: secretKey }] } },
      { kind: 'access', entries },
    );
    if (missingSecret.outcome !== 'evaluated') {
      throw new Error(JSON.stringify(missingSecret.refusal));
    }
    expect(missingSecret.readiness.verdict).toBe('BLOCKED');
    expect(missingSecret.readiness.blockers).toEqual([
      { kind: 'required', fieldId: 'f_secret', messageKey: 'm_secret' },
    ]);
    expect(JSON.stringify(missingSecret.report)).not.toContain(secretKey);
    expect(JSON.stringify(missingSecret.readiness)).not.toContain(secretKey);

    // A failing server validate rule on a preserved withheld natural-key row blocks with a keyless
    // rule blocker and discloses neither the key nor the secret.
    const validatedSchema = compileDocument({
      fields: [
        {
          fieldId: 'f_lines',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_code' },
          fields: [
            { fieldId: 'f_code', primitive: 'string', control: 'password' },
            { fieldId: 'f_note', primitive: 'string', control: 'text' },
            { fieldId: 'f_secret', primitive: 'string', control: 'password' },
          ],
        },
      ],
      messages: { m_note_min: { en: 'Note is too short.' } },
      rules: [
        {
          ruleId: 'r_note_min',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_lines',
          targetFieldId: 'f_note',
          severity: 'block',
          evaluateOn: 'server',
          messageKey: 'm_note_min',
          expr: 'len($it.f_note) >= 5',
        },
      ],
    });
    const failedValidate = evaluateSubmission(
      validatedSchema,
      { values: { f_lines: [] } },
      { tier: 'server' },
      {
        heldValues: { f_lines: [{ f_code: secretKey, f_note: 'no', f_secret: secretValue }] },
      },
      {
        kind: 'access',
        entries: [
          { fieldId: 'f_lines', access: 'read_write' },
          { fieldId: 'f_code', access: 'write_only' },
          { fieldId: 'f_note', access: 'read_write' },
          { fieldId: 'f_secret', access: 'write_only' },
        ],
      },
    );
    if (failedValidate.outcome !== 'evaluated') {
      throw new Error(JSON.stringify(failedValidate.refusal));
    }
    expect(failedValidate.readiness.verdict).toBe('BLOCKED');
    expect(failedValidate.readiness.blockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_note_min',
        fieldId: 'f_note',
        messageKey: 'm_note_min',
      },
    ]);
    expect(JSON.stringify(failedValidate.report)).not.toContain(secretKey);
    expect(JSON.stringify(failedValidate.report)).not.toContain(secretValue);
    expect(JSON.stringify(failedValidate.readiness)).not.toContain(secretKey);
    expect(JSON.stringify(failedValidate.readiness)).not.toContain(secretValue);
  });
});
