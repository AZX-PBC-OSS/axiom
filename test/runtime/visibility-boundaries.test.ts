import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { evaluate, exportSubmission } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  Outcome,
} from '@azx-pbc/axiom-runtime';

/**
 * Boundary tests at the projection seam, `spec/semantics/canonical-v1.md`
 * a signature that travels must not outlive a value it binds, whichever
 * shape the covered target has.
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
}

const FIELDS: readonly Declaration[] = [
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_note', primitive: 'string', control: 'text' },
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
    ],
  },
];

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

function hides(targets: readonly string[]): unknown {
  return {
    ruleId: 'r_visible',
    kind: 'visible',
    scope: 'record',
    evaluateOn: 'client',
    fieldIds: targets,
    expr: 'f_flag',
  };
}

function compileDocument(authored: {
  readonly fields?: readonly Declaration[];
  readonly rules?: readonly unknown[];
  readonly onHide?: string;
}): CompiledSchema {
  const result = compile(
    JSON.stringify({
      schemaId: 'visibility_projection',
      schemaVersion: 1,
      exprVersion: 1,
      ...(authored.onHide === undefined ? {} : { onHide: authored.onHide }),
      fields: authored.fields ?? FIELDS,
      rules: authored.rules ?? [],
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

/** The named code a refusal carries, or the value the call returned instead of refusing. */
function refusedCode(action: () => unknown): string | undefined {
  try {
    action();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
}

describe('a signature over a container whose contents are withheld', () => {
  it('refuses to carry a record whose member the projection excludes', () => {
    // binds the value at the covered target: for `f_address` that is the whole
    // record. Excluding `f_street` leaves the exported record a value the digest was never
    // computed over, so the signature would travel without a value it binds.
    const schema = compileDocument({
      fields: withOnHide(FIELDS, 'f_street', 'exclude'),
      rules: [hides(['f_address'])],
    });
    const input: EvaluationInput = {
      values: {
        f_flag: false,
        f_address: { f_street: 'Main', f_region: 'NSW' },
        f_signature: signature([{ fieldId: 'f_address' }]),
      },
    };
    expect(refusedCode(() => exportSubmission(schema, input))).toBe('SIGNATURE_COVER_EXCLUDED');
  });

  it('refuses to carry an array whose row the projection shortens', () => {
    // The covered value of `f_lines` is the list; a member column the device may not export
    // leaves a row the digest was never computed over under the same signature.
    const schema = compileDocument({});
    const input: EvaluationInput = {
      values: {
        f_lines: [
          { f_row: 'r_1', f_line_note: 'one' },
          { f_row: 'r_2', f_line_note: 'two' },
        ],
        f_signature: signature([{ fieldId: 'f_lines' }]),
      },
      access: [{ fieldId: 'f_line_note', rowKey: 'r_2', access: 'write_only' }],
    };
    expect(refusedCode(() => exportSubmission(schema, input))).toBe('SIGNATURE_COVER_EXCLUDED');
  });

  it('refuses to carry a row whose member the projection withholds', () => {
    // A covered target bound to a row binds that row's value, so a member dropped from the
    // same row changes the value the digest was computed over.
    const schema = compileDocument({});
    const input: EvaluationInput = {
      values: {
        f_lines: [{ f_row: 'r_1', f_line_note: 'one' }],
        f_signature: signature([{ fieldId: 'f_lines', rowKey: 'r_1' }]),
      },
      access: [{ fieldId: 'f_line_note', rowKey: 'r_1', access: 'write_only' }],
    };
    expect(refusedCode(() => exportSubmission(schema, input))).toBe('SIGNATURE_COVER_EXCLUDED');
  });

  it('refuses when the array holding a covered row target is excluded whole', () => {
    // Covering `{ fieldId: "f_lines", rowKey: "r_1" }` binds that row; dropping `f_lines`
    // whole drops the row with it, so the signature must not travel.
    const schema = compileDocument({
      rules: [hides(['f_lines'])],
      onHide: 'exclude',
    });
    const input: EvaluationInput = {
      values: {
        f_flag: false,
        f_lines: [{ f_row: 'r_1', f_line_note: 'one' }],
        f_signature: signature([{ fieldId: 'f_lines', rowKey: 'r_1' }]),
      },
    };
    expect(refusedCode(() => exportSubmission(schema, input))).toBe('SIGNATURE_COVER_EXCLUDED');
  });

  it('refuses when an outer record inside an array row is withheld above a covered leaf', () => {
    // A row target nested through more than one record container (`f_lines.f_outer.f_inner.f_leaf`)
    // is withheld whenever any container on its path is withheld for that row.
    const nestedFields: readonly Declaration[] = [
      ...FIELDS,
      {
        fieldId: 'f_nested_lines',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_nested_row' },
        fields: [
          { fieldId: 'f_nested_row', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_outer_rec',
            primitive: 'record',
            onHide: 'exclude',
            fields: [
              {
                fieldId: 'f_inner_rec',
                primitive: 'record',
                fields: [{ fieldId: 'f_deep_leaf', primitive: 'string', control: 'text' }],
              },
            ],
          },
        ],
      },
    ];
    const schema = compileDocument({
      fields: nestedFields,
      rules: [hides(['f_outer_rec'])],
    });
    const input: EvaluationInput = {
      values: {
        f_flag: false,
        f_nested_lines: [
          { f_nested_row: 'r_1', f_outer_rec: { f_inner_rec: { f_deep_leaf: 'bound' } } },
        ],
        f_signature: signature([{ fieldId: 'f_deep_leaf', rowKey: 'r_1' }]),
      },
    };
    expect(refusedCode(() => exportSubmission(schema, input))).toBe('SIGNATURE_COVER_EXCLUDED');
  });

  it('refuses when a covered member of an assigned-key array is hidden and excluded', () => {
    // An assigned-key array carries no natural key for `projectValue` to tag `withheld` with,
    // so an excluded member is withheld field-wide across every row — a signature covering that
    // member or its row must still fail closed.
    const assignedFields: readonly Declaration[] = [
      ...FIELDS,
      {
        fieldId: 'f_assigned',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [
          { fieldId: 'f_assigned_label', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_assigned_note',
            primitive: 'string',
            control: 'text',
            onHide: 'exclude',
          },
        ],
      },
    ];
    const schema = compileDocument({
      fields: assignedFields,
      rules: [hides(['f_assigned'])],
    });
    const forMember: EvaluationInput = {
      values: {
        f_flag: false,
        f_assigned: [{ f_assigned_label: 'a', f_assigned_note: 'secret' }],
        f_signature: signature([{ fieldId: 'f_assigned_note', rowKey: 'row_assigned_1' }]),
      },
    };
    const forRow: EvaluationInput = {
      values: {
        f_flag: false,
        f_assigned: [{ f_assigned_label: 'a', f_assigned_note: 'secret' }],
        f_signature: signature([{ fieldId: 'f_assigned', rowKey: 'row_assigned_1' }]),
      },
    };
    expect(refusedCode(() => exportSubmission(schema, forMember))).toBe('SIGNATURE_COVER_EXCLUDED');
    expect(refusedCode(() => exportSubmission(schema, forRow))).toBe('SIGNATURE_COVER_EXCLUDED');
  });
});

describe('a signature over a target inside a withheld container', () => {
  it('refuses when the container that holds the target is excluded', () => {
    const schema = compileDocument({
      rules: [hides(['f_address'])],
      onHide: 'exclude',
    });
    const input: EvaluationInput = {
      values: {
        f_flag: false,
        f_address: { f_street: 'Main', f_region: 'NSW' },
        f_signature: signature([{ fieldId: 'f_street' }]),
      },
    };
    expect(refusedCode(() => exportSubmission(schema, input))).toBe('SIGNATURE_COVER_EXCLUDED');
  });

  it('refuses when the covered row member is excluded by its own policy', () => {
    const schema = compileDocument({
      fields: withOnHide(FIELDS, 'f_line_note', 'exclude'),
      rules: [hides(['f_lines'])],
    });
    const input: EvaluationInput = {
      values: {
        f_flag: false,
        f_lines: [{ f_row: 'r_1', f_line_note: 'one' }],
        f_signature: signature([{ fieldId: 'f_line_note', rowKey: 'r_1' }]),
      },
    };
    expect(refusedCode(() => exportSubmission(schema, input))).toBe('SIGNATURE_COVER_EXCLUDED');
  });
});

describe('a container the caller cleared', () => {
  it.each(['f_address', 'f_lines'] as const)(
    'projects %s as null rather than refusing the export',
    (fieldId) => {
      // `toWireValue` admits `null` for every declaration, and an explicitly cleared container
      // is a value a form holds: refusing the whole export would make a cleared record
      // unsubmittable.
      expect(exportSubmission(compileDocument({}), { values: { [fieldId]: null } })).toEqual({
        [fieldId]: null,
      });
    },
  );

  it('omits a cleared container the policy excludes instead of carrying null', () => {
    const schema = compileDocument({ rules: [hides(['f_address'])], onHide: 'exclude' });
    expect(exportSubmission(schema, { values: { f_flag: false, f_address: null } })).toEqual({
      f_flag: false,
    });
  });
});

describe('a path that reads an intrinsic member', () => {
  const fields: readonly CompiledField[] = [
    { fieldId: 'f_fee', primitive: 'money', control: 'money' },
    // A record field whose identifier happens to spell one of the money value's members.
    { fieldId: 'currency', primitive: 'string', control: 'text' },
  ];

  const checkRule = (op: 'is_relevant' | 'empty', path: string): CompiledRule => ({
    ruleId: `r_${op}`,
    kind: 'validate',
    scope: 'field',
    fieldId: 'currency',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.member_check',
    expr: { kind: 'call', op, args: [{ kind: 'path', path }] },
  });

  const VALUES = { f_fee: { minor: '1000', currency: 'USD', scale: 2 }, currency: 'stored' };

  /** The check's status per rule id, so the assertion never depends on declaration order. */
  function statusOf(hidden: 'masked' | 'hidden'): Readonly<Record<string, Outcome>> {
    const input: EvaluationInput = {
      values: VALUES,
      access: [{ fieldId: 'currency', access: hidden }],
    };
    const compiled: CompiledSchema = {
      schemaId: 'intrinsic_member_paths',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      rules: [checkRule('is_relevant', 'f_fee.currency'), checkRule('empty', 'f_fee.currency')],
    };
    return Object.fromEntries(
      evaluate(compiled, input, {}).rules.map((result): readonly [string, Outcome] => [
        result.ruleId,
        result.status,
      ]),
    );
  }

  it('is decided by the declaration it reaches, not by a field of the same name', () => {
    // `f_fee.currency` reads the money value's member. The record field named `currency` is a
    // different declaration, so masking or hiding it must not make the fee irrelevant or
    // unreadable — the verdict belongs to `f_fee`, the only declared field the path crosses.
    expect(statusOf('masked')).toEqual({ r_is_relevant: 'PASS', r_empty: 'FAIL' });
    expect(statusOf('hidden')).toEqual({ r_is_relevant: 'PASS', r_empty: 'FAIL' });
  });

  it('is still refused when the declaration it reaches is withheld', () => {
    // The same path under an overlay that withholds `f_fee` itself: relevance is false and
    // presence cannot be decided, because the value the member belongs to is not deliverable.
    const input: EvaluationInput = {
      values: VALUES,
      access: [{ fieldId: 'f_fee', access: 'hidden' }],
    };
    const compiled: CompiledSchema = {
      schemaId: 'intrinsic_member_paths',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      rules: [checkRule('is_relevant', 'f_fee.currency'), checkRule('empty', 'f_fee.currency')],
    };
    const statuses = Object.fromEntries(
      evaluate(compiled, input, {}).rules.map((result) => [result.ruleId, result.status]),
    );
    expect(statuses).toEqual({ r_is_relevant: 'FAIL', r_empty: 'UNKNOWN' });
  });
});
