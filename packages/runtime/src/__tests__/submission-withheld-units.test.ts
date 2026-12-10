import { describe, expect, it } from 'vitest';
import {
  canonicalizeRestricted,
  createAccessWindow,
  evaluate,
  fieldKey,
  signatureBinding,
  tryExportSubmission,
  tryProjectSubmission,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledSchema,
  EvaluationInput,
  FieldRef,
} from '@azx-pbc/axiom-runtime';
import { keyedRow, NATURAL_FIELDS, naturalRows, schema } from './row-identity-fixtures.js';

/**
 * The withholding a submission export states, `[ACCESS-1.3.4]`.
 *
 * `withheld` is the one list a host keys delivery placeholders off, so it has to name the unit
 * the export actually left out and never spell a value it is withholding: an unquotable natural
 * row key collapses to its declaration, and a redaction whose value the payload never carried is
 * stated as the same unit its presence would have produced. The parity cases answer with the walk
 * and with a prebuilt window, so the two modes cannot drift.
 */

/** A marker the export must never carry into any surface, present or withheld. */
const REDACTED_CELL = 'MARKER-redacted-cell-7d21';

describe('submission withheld output collapses unquotable natural row keys', () => {
  const NATURAL_EXPORT_SCHEMA: CompiledSchema = {
    schemaId: 'row_identity_export_withheld',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_z_masked', primitive: 'string', control: 'text' },
      { fieldId: 'f_a_masked', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_note', primitive: 'string', control: 'text' },
        ],
      },
      {
        fieldId: 'f_int_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        fields: [
          { fieldId: 'f_code', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_label', primitive: 'string', control: 'text' },
        ],
      },
    ],
  };

  it('collapses natural keys in withheld under [ACCESS-1.3.4], deduplicating and code-point sorting', () => {
    const secretA = 'SSN-ALPHA';
    const secretB = 'SSN-BETA';
    const input: EvaluationInput = {
      values: {
        f_z_masked: 'z',
        f_a_masked: 'a',
        f_rows: [
          { f_key: secretA, f_note: 'n1' },
          { f_key: secretB, f_note: 'n2' },
        ],
        f_int_rows: [{ f_code: 9001, f_label: 'secret-int' }],
      },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [
          { kind: 'exact', match: 'f_z_masked', access: 'masked' },
          { kind: 'exact', match: 'f_a_masked', access: 'hidden' },
          {
            kind: 'exact',
            match: fieldKey({ fieldId: 'f_rows', rowKey: secretA }),
            access: 'hidden',
          },
          {
            kind: 'exact',
            match: fieldKey({ fieldId: 'f_rows', rowKey: secretB }),
            access: 'masked',
          },
          { kind: 'exact', match: 'f_code', access: 'masked' },
          { kind: 'exact', match: 'f_label', access: 'masked' },
        ],
      },
    };

    const result = tryExportSubmission(NATURAL_EXPORT_SCHEMA, input);
    expect(result).toEqual({
      ok: true,
      values: { f_int_rows: [{}] },
      rowManifest: {},
      rowIdentity: { f_int_rows: naturalRows({ kind: 'withheld' }) },
      withheld: ['f_a_masked', 'f_code', 'f_label', 'f_rows', 'f_z_masked'],
    });
    const serialized = canonicalizeRestricted(result);
    expect(serialized).not.toContain(secretA);
    expect(serialized).not.toContain(secretB);
    expect(serialized).not.toContain('9001');
  });

  it('collapses a dropped natural-key row inside the array row loop to the container fieldId', () => {
    // A write_only natural array with a matching write_only row template and a container-level
    // session write passes the container gate and enters the row loop, where each row without
    // its own row-level session write is dropped and must collapse to `f_rows` rather than
    // spelling the row's natural key.
    const secretRowA = 'MARKER-dropped-natural-row-a';
    const secretRowB = 'MARKER-dropped-natural-row-b';
    const input: EvaluationInput = {
      values: {
        f_rows: [
          { f_key: secretRowA, f_cell: 'c1' },
          { f_key: secretRowB, f_cell: 'c2' },
        ],
      },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [
          { kind: 'exact', match: 'f_rows', access: 'write_only' },
          { kind: 'template', match: 'f_rows@*', access: 'write_only' },
        ],
      },
      sessionWrites: [{ fieldId: 'f_rows' }],
    };

    const result = tryExportSubmission(schema(NATURAL_FIELDS), input);
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows() },
      withheld: ['f_rows'],
    });
    const serialized = canonicalizeRestricted(result);
    expect(serialized).not.toContain(secretRowA);
    expect(serialized).not.toContain(secretRowB);
  });

  it('collapses session-written write_only natural keys in withheld because write_only is unquotable', () => {
    const secretKey = 'SECRET-KEY-42';
    const input: EvaluationInput = {
      values: {
        f_rows: [{ f_key: secretKey, f_note: 'hidden-note' }],
      },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [
          { kind: 'exact', match: 'f_key', access: 'write_only' },
          { kind: 'exact', match: 'f_note', access: 'masked' },
        ],
      },
      sessionWrites: [{ fieldId: 'f_key' }, { fieldId: 'f_key', rowKey: secretKey }],
    };

    const result = tryExportSubmission(NATURAL_EXPORT_SCHEMA, input);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.values).toEqual({ f_rows: [{ f_key: secretKey }] });
      // This session wrote the key, so the export carries it and the identity still does not state
      // it: `write_only` is never quotable, exactly as `withheld` collapses here.
      expect(result.rowIdentity).toEqual({
        f_rows: naturalRows({ kind: 'withheld' }),
      });
      expect(result.withheld).toEqual(['f_note']);
      expect(result.withheld.join(',')).not.toContain(secretKey);
    }
  });

  it('keeps row-qualified withheld keys for quotable natural keys when the row itself is exported', () => {
    const input: EvaluationInput = {
      values: {
        f_rows: [
          { f_key: 'public-b', f_note: 'n1' },
          { f_key: 'public-a', f_note: 'n2' },
        ],
      },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_note', access: 'masked' }],
      },
    };

    const result = tryExportSubmission(NATURAL_EXPORT_SCHEMA, input);
    expect(result).toEqual({
      ok: true,
      values: {
        f_rows: [{ f_key: 'public-b' }, { f_key: 'public-a' }],
      },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('public-b'), keyedRow('public-a')) },
      withheld: [
        fieldKey({ fieldId: 'f_note', rowKey: 'public-a' }),
        fieldKey({ fieldId: 'f_note', rowKey: 'public-b' }),
      ],
    });
  });

  it.each([
    {
      label: 'read_write natural key',
      keyAccess: 'read_write' as const,
      sessionWrites: [] as readonly { readonly fieldId: string; readonly rowKey?: string }[],
      redacted: [] as readonly { readonly fieldId: string }[],
    },
    {
      label: 'session-written write_only natural key',
      keyAccess: 'write_only' as const,
      sessionWrites: [{ fieldId: 'f_key' }, { fieldId: 'f_key', rowKey: 'k-check' }],
      redacted: [] as readonly { readonly fieldId: string }[],
    },
    {
      label: 'masked natural key',
      keyAccess: 'masked' as const,
      sessionWrites: [] as readonly { readonly fieldId: string }[],
      redacted: [] as readonly { readonly fieldId: string }[],
    },
    {
      label: 'redacted natural key',
      keyAccess: 'read_write' as const,
      sessionWrites: [] as readonly { readonly fieldId: string }[],
      redacted: [{ fieldId: 'f_key' }],
    },
  ])(
    'agrees with AccessWindow.mayQuote for $label whether snapshot.window is supplied or omitted',
    ({ keyAccess, sessionWrites, redacted }) => {
      const compiled = schema(NATURAL_FIELDS);
      const input: EvaluationInput = {
        values: { f_rows: [{ f_key: 'k-check', f_cell: 'secret' }] },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [
            { kind: 'exact', match: 'f_key', access: keyAccess },
            { kind: 'exact', match: 'f_cell', access: 'masked' },
          ],
        },
        ...(sessionWrites.length > 0 ? { sessionWrites } : {}),
        ...(redacted.length > 0 ? { redacted } : {}),
      };
      const report = evaluate(compiled, input, {});
      const window = createAccessWindow(compiled.fields, input, {});
      const withWindow = tryProjectSubmission(compiled, input, {
        report,
        access: window.snapshotAccess(),
        window,
      });
      const withoutWindow = tryProjectSubmission(compiled, input, {
        report,
        access: window.snapshotAccess(),
      });
      expect(withWindow).toEqual(withoutWindow);
      const quotable =
        window.mayQuote({ fieldId: 'f_key' }) &&
        window.mayQuote({ fieldId: 'f_key', rowKey: 'k-check' });
      expect(withWindow.ok).toBe(true);
      if (withWindow.ok) {
        expect(
          withWindow.withheld.includes(fieldKey({ fieldId: 'f_cell', rowKey: 'k-check' })),
        ).toBe(quotable);
        expect(withWindow.withheld.includes('f_cell')).toBe(!quotable);
      }
    },
  );

  it('matches AccessWindow redaction for ancestor-record and row-scoped ancestor redactions with or without snapshot.window', () => {
    // 1. Field-wide ancestor record redaction over a nested record and natural-key array, plus signature covering a descendant.
    const secretNestedKey = 'MARKER-ancestor-redacted-key';
    const ancestorSchema: CompiledSchema = {
      schemaId: 'ancestor_redaction_parity',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_box',
          primitive: 'record',
          fields: [
            { fieldId: 'f_leaf', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_nested_rows',
              primitive: 'array',
              rowKey: { mode: 'natural', fieldId: 'f_nkey' },
              fields: [
                { fieldId: 'f_nkey', primitive: 'string', control: 'text' },
                { fieldId: 'f_ncell', primitive: 'string', control: 'text' },
              ],
            },
          ],
        },
        {
          fieldId: 'f_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_leaf'],
        },
      ],
    };
    const sigBlob = {
      id: 'sig_1',
      mediaRefId: 'm_1',
      signerRole: 'SIGNER',
      signedAt: '2026-01-01T00:00:00.000Z',
      schemaVersion: 1,
      coveredTargets: [{ fieldId: 'f_leaf' }],
      dataHash: signatureBinding([{ target: { fieldId: 'f_leaf' }, value: 'secret-leaf' }], 1),
      status: 'SIGNED',
    };
    const ancestorInput: EvaluationInput = {
      values: {
        f_box: {
          f_leaf: 'secret-leaf',
          f_nested_rows: [{ f_nkey: secretNestedKey, f_ncell: 'secret-cell' }],
        },
      },
      redacted: [{ fieldId: 'f_box' }],
      overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
    };
    const ancestorReport = evaluate(ancestorSchema, ancestorInput, {});
    const ancestorWindow = createAccessWindow(ancestorSchema.fields, ancestorInput, {});
    const ancestorWithWindow = tryProjectSubmission(ancestorSchema, ancestorInput, {
      report: ancestorReport,
      access: ancestorWindow.snapshotAccess(),
      window: ancestorWindow,
    });
    const ancestorWithoutWindow = tryProjectSubmission(ancestorSchema, ancestorInput, {
      report: ancestorReport,
      access: ancestorWindow.snapshotAccess(),
    });
    expect(ancestorWithoutWindow).toEqual(ancestorWithWindow);
    expect(ancestorWithWindow).toEqual({
      ok: true,
      values: {},
      rowManifest: {},
      rowIdentity: {},
      withheld: ['f_box'],
    });
    expect(canonicalizeRestricted(ancestorWithoutWindow)).not.toContain(secretNestedKey);

    // Adding a signature covering `f_leaf` under redacted ancestor `f_box` refuses identically with or without window.
    const signedAncestorInput: EvaluationInput = {
      ...ancestorInput,
      values: { ...ancestorInput.values, f_sig: sigBlob },
    };
    const signedReport = evaluate(ancestorSchema, signedAncestorInput, {});
    const signedWindow = createAccessWindow(ancestorSchema.fields, signedAncestorInput, {});
    const signedWithWindow = tryProjectSubmission(ancestorSchema, signedAncestorInput, {
      report: signedReport,
      access: signedWindow.snapshotAccess(),
      window: signedWindow,
    });
    const signedWithoutWindow = tryProjectSubmission(ancestorSchema, signedAncestorInput, {
      report: signedReport,
      access: signedWindow.snapshotAccess(),
    });
    expect(signedWithoutWindow).toEqual(signedWithWindow);
    expect(signedWithWindow.ok).toBe(false);
    if (!signedWithWindow.ok) {
      expect(signedWithWindow.refusal.code).toBe('SIGNATURE_COVER_EXCLUDED');
    }

    // 2. Row-scoped ancestor record redaction inside an array row:
    // `f_inner_box` is redacted on row 'k1', so its descendant `f_secret` on row 'k1' must be
    // withheld and any signature covering `f_secret@k1` must be refused whether or not window is passed.
    const rowAncestorSchema: CompiledSchema = {
      schemaId: 'row_ancestor_redaction_parity',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_inner_box',
              primitive: 'record',
              fields: [{ fieldId: 'f_secret', primitive: 'string', control: 'text' }],
            },
          ],
        },
        {
          fieldId: 'f_row_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_secret'],
        },
      ],
    };
    const rowAncestorInput: EvaluationInput = {
      values: {
        f_rows: [
          { f_key: 'k1', f_inner_box: { f_secret: 'MARKER-row-secret-k1' } },
          { f_key: 'k2', f_inner_box: { f_secret: 'public-k2' } },
        ],
      },
      redacted: [{ fieldId: 'f_inner_box', rowKey: 'k1' }],
      overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
    };
    const rowReport = evaluate(rowAncestorSchema, rowAncestorInput, {});
    const rowWindow = createAccessWindow(rowAncestorSchema.fields, rowAncestorInput, {});
    const rowWithWindow = tryProjectSubmission(rowAncestorSchema, rowAncestorInput, {
      report: rowReport,
      access: rowWindow.snapshotAccess(),
      window: rowWindow,
    });
    const rowWithoutWindow = tryProjectSubmission(rowAncestorSchema, rowAncestorInput, {
      report: rowReport,
      access: rowWindow.snapshotAccess(),
    });
    expect(rowWithoutWindow).toEqual(rowWithWindow);
    expect(rowWithWindow).toEqual({
      ok: true,
      values: {
        f_rows: [{ f_key: 'k1' }, { f_key: 'k2', f_inner_box: { f_secret: 'public-k2' } }],
      },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('k1'), keyedRow('k2')) },
      withheld: [fieldKey({ fieldId: 'f_inner_box', rowKey: 'k1' })],
    });
    expect(canonicalizeRestricted(rowWithoutWindow)).not.toContain('MARKER-row-secret-k1');

    // Also test direct natural-key collapse when a row's key member sits inside a redacted record
    // ancestor or when a row-scoped record ancestor redaction interacts with signature coverage.
    const rowSigBlob = {
      ...sigBlob,
      coveredTargets: [{ fieldId: 'f_secret', rowKey: 'k1' }],
      dataHash: signatureBinding(
        [{ target: { fieldId: 'f_secret', rowKey: 'k1' }, value: 'MARKER-row-secret-k1' }],
        1,
      ),
    };
    const signedRowInput: EvaluationInput = {
      ...rowAncestorInput,
      values: { ...rowAncestorInput.values, f_row_sig: rowSigBlob },
    };
    const signedRowReport = evaluate(rowAncestorSchema, signedRowInput, {});
    const signedRowWindow = createAccessWindow(rowAncestorSchema.fields, signedRowInput, {});
    const signedRowWithWindow = tryProjectSubmission(rowAncestorSchema, signedRowInput, {
      report: signedRowReport,
      access: signedRowWindow.snapshotAccess(),
      window: signedRowWindow,
    });
    const signedRowWithoutWindow = tryProjectSubmission(rowAncestorSchema, signedRowInput, {
      report: signedRowReport,
      access: signedRowWindow.snapshotAccess(),
    });
    expect(signedRowWithoutWindow).toEqual(signedRowWithWindow);
    expect(signedRowWithWindow.ok).toBe(false);
    if (!signedRowWithWindow.ok) {
      expect(signedRowWithWindow.refusal.code).toBe('SIGNATURE_COVER_EXCLUDED');
    }

    // 3. Ancestor record redaction where the redacted ancestor holds a natural-key array whose
    // key member is checked by `mayQuote`: without snapshot.window, `f_key` must still not be
    // treated as quotable (natural key must not leak in `withheld`).
    const nestedKeySchema: CompiledSchema = {
      schemaId: 'ancestor_redacted_natural_key_quote',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_cell', primitive: 'string', control: 'text' },
          ],
        },
      ],
    };
    const secretRowKey = 'MARKER-row-redacted-key-99';
    const rowRedactedKeyInput: EvaluationInput = {
      values: { f_rows: [{ f_key: secretRowKey, f_cell: 'c1' }] },
      redacted: [{ fieldId: 'f_key', rowKey: secretRowKey }],
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_cell', access: 'masked' }],
      },
    };
    const keyReport = evaluate(nestedKeySchema, rowRedactedKeyInput, {});
    const keyWindow = createAccessWindow(nestedKeySchema.fields, rowRedactedKeyInput, {});
    const keyWithWindow = tryProjectSubmission(nestedKeySchema, rowRedactedKeyInput, {
      report: keyReport,
      access: keyWindow.snapshotAccess(),
      window: keyWindow,
    });
    const keyWithoutWindow = tryProjectSubmission(nestedKeySchema, rowRedactedKeyInput, {
      report: keyReport,
      access: keyWindow.snapshotAccess(),
    });
    expect(keyWithoutWindow).toEqual(keyWithWindow);
    expect(canonicalizeRestricted(keyWithoutWindow)).not.toContain(secretRowKey);
  });
});

describe('an absent redacted reference is withheld as the unit its payload withholds', () => {
  /**
   * A record whose redacted parts a host can strip from `values` while still naming them in
   * `redacted`: a top-level scalar, a nested record, and a member of a natural-key array row.
   */
  const ABSENT_FIELDS: readonly CompiledField[] = [
    { fieldId: 'f_public', primitive: 'string', control: 'text' },
    { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_box',
      primitive: 'record',
      fields: [
        { fieldId: 'f_leaf', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_inner',
          primitive: 'record',
          fields: [{ fieldId: 'f_deep', primitive: 'string', control: 'text' }],
        },
      ],
    },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [
        { fieldId: 'f_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_hold',
          primitive: 'record',
          fields: [{ fieldId: 'f_taken', primitive: 'string', control: 'text' }],
        },
      ],
    },
  ];

  /** An outer array whose rows carry an inner array, so a row key names no single list. */
  const NESTED_ROWS_FIELDS: readonly CompiledField[] = [
    {
      fieldId: 'f_outer',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_outer_key' },
      fields: [
        { fieldId: 'f_outer_key', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_inner',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_inner_key' },
          fields: [
            { fieldId: 'f_inner_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_inner_cell', primitive: 'string', control: 'text' },
          ],
        },
      ],
    },
  ];

  /** An array addressed by an integer key, so `1` and `'1'` name two different rows. */
  const INTEGER_KEY_FIELDS: readonly CompiledField[] = [
    {
      fieldId: 'f_int_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      fields: [
        { fieldId: 'f_code', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_label', primitive: 'string', control: 'text' },
      ],
    },
  ];

  it('withholds a stripped scalar, record and row member exactly as the payload that carries them', () => {
    const compiled = schema(ABSENT_FIELDS);
    const redacted: readonly FieldRef[] = [
      { fieldId: 'f_secret' },
      { fieldId: 'f_box' },
      { fieldId: 'f_note', rowKey: 'k1' },
    ];
    const carried = tryExportSubmission(compiled, {
      values: {
        f_public: 'p',
        f_secret: 'MARKER-stripped-scalar',
        f_box: { f_leaf: 'MARKER-stripped-leaf', f_inner: { f_deep: 'MARKER-stripped-deep' } },
        f_rows: [
          { f_key: 'k1', f_note: 'MARKER-stripped-note' },
          { f_key: 'k2', f_note: 'kept' },
        ],
      },
      redacted,
    });
    const stripped = tryExportSubmission(compiled, {
      values: { f_public: 'p', f_rows: [{ f_key: 'k1' }, { f_key: 'k2', f_note: 'kept' }] },
      redacted,
    });

    const expected = {
      ok: true,
      values: { f_public: 'p', f_rows: [{ f_key: 'k1' }, { f_key: 'k2', f_note: 'kept' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('k1'), keyedRow('k2')) },
      withheld: ['f_box', fieldKey({ fieldId: 'f_note', rowKey: 'k1' }), 'f_secret'],
    };
    expect(stripped).toEqual(expected);
    expect(carried).toEqual(expected);
  });

  it('records only the highest withheld ancestor whichever order the redaction list states it', () => {
    const compiled = schema(ABSENT_FIELDS);
    const descendantFirst = tryExportSubmission(compiled, {
      values: {},
      redacted: [{ fieldId: 'f_leaf' }, { fieldId: 'f_deep' }, { fieldId: 'f_box' }],
    });
    const ancestorFirst = tryExportSubmission(compiled, {
      values: {},
      redacted: [{ fieldId: 'f_box' }, { fieldId: 'f_leaf' }, { fieldId: 'f_deep' }],
    });
    expect(descendantFirst).toEqual(ancestorFirst);
    expect(descendantFirst).toEqual({
      ok: true,
      values: {},
      rowManifest: {},
      rowIdentity: {},
      withheld: ['f_box'],
    });
  });

  it.each([
    ['ancestor first', [{ fieldId: 'f_box' }, { fieldId: 'f_leaf', rowKey: 'k1' }]],
    ['descendant first', [{ fieldId: 'f_leaf', rowKey: 'k1' }, { fieldId: 'f_box' }]],
  ] satisfies readonly (readonly [string, readonly FieldRef[]])[])(
    'records only the enclosing record for a row key outside arrays: %s',
    (_label, redacted) => {
      const result = tryExportSubmission(schema(ABSENT_FIELDS), { values: {}, redacted });
      expect(result).toEqual({
        ok: true,
        values: {},
        rowManifest: {},
        rowIdentity: {},
        withheld: ['f_box'],
      });
    },
  );

  it.each([
    ['ancestor first', [{ fieldId: 'f_hold' }, { fieldId: 'f_taken' }]],
    ['descendant first', [{ fieldId: 'f_taken' }, { fieldId: 'f_hold' }]],
  ] satisfies readonly (readonly [string, readonly FieldRef[]])[])(
    'records a field-wide row ancestor once per carried row: %s',
    (_label, redacted) => {
      const result = tryExportSubmission(schema(ABSENT_FIELDS), {
        values: {
          f_rows: [
            { f_key: 'k1', f_hold: { f_taken: 'one' } },
            { f_key: 'k2', f_hold: { f_taken: 'two' } },
          ],
        },
        redacted,
      });
      expect(result).toEqual({
        ok: true,
        values: { f_rows: [{ f_key: 'k1' }, { f_key: 'k2' }] },
        rowManifest: {},
        rowIdentity: { f_rows: naturalRows(keyedRow('k1'), keyedRow('k2')) },
        withheld: [
          fieldKey({ fieldId: 'f_hold', rowKey: 'k1' }),
          fieldKey({ fieldId: 'f_hold', rowKey: 'k2' }),
        ],
      });
    },
  );

  it('records a stripped row member as the enclosing row record that withholds it', () => {
    const compiled = schema(ABSENT_FIELDS);
    const result = tryExportSubmission(compiled, {
      values: { f_rows: [{ f_key: 'k1' }] },
      redacted: [
        { fieldId: 'f_taken', rowKey: 'k1' },
        { fieldId: 'f_hold', rowKey: 'k1' },
      ],
    });
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [{ f_key: 'k1' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('k1')) },
      withheld: [fieldKey({ fieldId: 'f_hold', rowKey: 'k1' })],
    });
  });

  it('collapses a stripped row member to its declaration when the natural key is unquotable', () => {
    // The key is readable because this session wrote it, and a `write_only` value is never
    // quotable: the row key it would be qualified by cannot be restated in `withheld`.
    const secretKey = 'MARKER-absent-unquotable-key';
    const result = tryExportSubmission(schema(NATURAL_FIELDS), {
      values: { f_rows: [{ f_key: secretKey }] },
      redacted: [{ fieldId: 'f_cell', rowKey: secretKey }],
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_key', access: 'write_only' }],
      },
      sessionWrites: [{ fieldId: 'f_key' }, { fieldId: 'f_key', rowKey: secretKey }],
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.values).toEqual({ f_rows: [{ f_key: secretKey }] });
      expect(result.withheld).toEqual(['f_cell']);
      expect(result.withheld.join(',')).not.toContain(secretKey);
    }
  });

  it('collapses a stripped row member to the container when its row is not delivered', () => {
    const hiddenKey = 'MARKER-hidden-row-key';
    const result = tryExportSubmission(schema(NATURAL_FIELDS), {
      values: { f_rows: [{ f_key: hiddenKey }, { f_key: 'k2' }] },
      redacted: [{ fieldId: 'f_cell', rowKey: hiddenKey }],
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [
          {
            kind: 'exact',
            match: fieldKey({ fieldId: 'f_rows', rowKey: hiddenKey }),
            access: 'hidden',
          },
        ],
      },
    });
    expect(result).toEqual({
      ok: true,
      values: {},
      rowManifest: {},
      rowIdentity: {},
      withheld: ['f_rows'],
    });
    expect(canonicalizeRestricted(result)).not.toContain(hiddenKey);
  });

  it.each([
    {
      label: 'the enclosing array',
      rules: [{ kind: 'exact' as const, match: 'f_rows', access: 'write_only' as const }],
      sessionWrites: [{ fieldId: 'f_rows' }, { fieldId: 'f_rows', rowKey: 'k1' }],
    },
    {
      label: 'the enclosing row',
      rules: [
        {
          kind: 'exact' as const,
          match: fieldKey({ fieldId: 'f_rows', rowKey: 'k1' }),
          access: 'write_only' as const,
        },
      ],
      sessionWrites: [{ fieldId: 'f_rows', rowKey: 'k1' }],
    },
  ])(
    'collapses a stripped row member to its declaration when $label is not quotable',
    ({ rules, sessionWrites }) => {
      // The row travels because this session wrote what carries it, and a `write_only` reference is
      // never quotable: the row key it would be qualified by cannot be restated in `withheld`.
      const result = tryExportSubmission(schema(NATURAL_FIELDS), {
        values: { f_rows: [{ f_key: 'k1' }] },
        redacted: [{ fieldId: 'f_cell', rowKey: 'k1' }],
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules },
        sessionWrites,
      });
      expect(result).toEqual({
        ok: true,
        values: { f_rows: [{ f_key: 'k1' }] },
        rowManifest: {},
        rowIdentity: { f_rows: naturalRows(keyedRow('k1')) },
        withheld: ['f_cell'],
      });
    },
  );

  it('collapses a stripped row member to its declaration when an intermediate record is unquotable', () => {
    // The row travels because this session wrote its enclosing record, and a `write_only` value is
    // never quotable: the row key it would be qualified by cannot be restated in `withheld`.
    const result = tryExportSubmission(schema(ABSENT_FIELDS), {
      values: { f_rows: [{ f_key: 'k1' }] },
      redacted: [{ fieldId: 'f_taken', rowKey: 'k1' }],
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_hold', access: 'write_only' }],
      },
      sessionWrites: [{ fieldId: 'f_hold', rowKey: 'k1' }],
    });
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [{ f_key: 'k1' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('k1')) },
      withheld: ['f_taken'],
    });
  });

  it('collapses a stripped inner-array member to its declaration because a nested row key names no single list', () => {
    const secretKey = 'MARKER-absent-nested-row-key';
    const result = tryExportSubmission(schema(NESTED_ROWS_FIELDS), {
      values: {},
      redacted: [{ fieldId: 'f_inner_cell', rowKey: secretKey }],
    });
    expect(result).toEqual({
      ok: true,
      values: {},
      rowManifest: {},
      rowIdentity: {},
      withheld: ['f_inner_cell'],
    });
    expect(canonicalizeRestricted(result)).not.toContain(secretKey);
  });

  it('collapses a stripped nested array row without reusing its key for an outer row', () => {
    const secretInnerKey = 'MARKER-absent-inner-array-row-key';
    const compiled = schema([
      {
        fieldId: 'f_outer',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_outer_key' },
        fields: [
          { fieldId: 'f_outer_key', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_hold',
            primitive: 'record',
            fields: [
              {
                fieldId: 'f_inner',
                primitive: 'array',
                rowKey: { mode: 'natural', fieldId: 'f_inner_key' },
                fields: [
                  { fieldId: 'f_inner_key', primitive: 'string', control: 'text' },
                  { fieldId: 'f_inner_cell', primitive: 'string', control: 'text' },
                ],
              },
            ],
          },
        ],
      },
    ]);
    const result = tryExportSubmission(compiled, {
      values: {},
      redacted: [{ fieldId: 'f_inner', rowKey: secretInnerKey }],
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [
          { kind: 'exact', match: 'f_hold', access: 'masked' },
          { kind: 'exact', match: 'f_inner_key', access: 'hidden' },
        ],
      },
    });

    // The inner key names no outer row. The field-wide outer record is the highest withheld
    // ancestor, but qualifying it with the inner key would attribute it to a row that does not
    // exist and spell a key the inner column forbids.
    expect(result).toEqual({
      ok: true,
      values: {},
      rowManifest: {},
      rowIdentity: {},
      withheld: ['f_hold'],
    });
    expect(canonicalizeRestricted(result)).not.toContain(secretInnerKey);
  });

  it('refuses a signature over an outer row when a nested redaction collapses to its record', () => {
    const secretInnerKey = 'MARKER-absent-inner-key-signature-coverage';
    const covered = { fieldId: 'f_hold', rowKey: 'outer-row' } satisfies FieldRef;
    const compiled = schema([
      {
        fieldId: 'f_outer',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_outer_key' },
        fields: [
          { fieldId: 'f_outer_key', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_hold',
            primitive: 'record',
            fields: [
              {
                fieldId: 'f_inner',
                primitive: 'array',
                rowKey: { mode: 'natural', fieldId: 'f_inner_key' },
                fields: [
                  { fieldId: 'f_inner_key', primitive: 'string', control: 'text' },
                  { fieldId: 'f_inner_cell', primitive: 'string', control: 'text' },
                ],
              },
            ],
          },
        ],
      },
      {
        fieldId: 'f_sig',
        primitive: 'signature_ref',
        control: 'signature_capture',
        covers: ['f_hold'],
      },
    ]);
    const result = tryExportSubmission(compiled, {
      values: {
        f_sig: {
          id: 'sig_nested_absent',
          mediaRefId: 'media_nested_absent',
          signerRole: 'SIGNER',
          signedAt: '2026-01-01T00:00:00.000Z',
          schemaVersion: 1,
          coveredTargets: [covered],
          dataHash: signatureBinding([{ target: covered, value: {} }], 1),
          status: 'SIGNED',
        },
      },
      redacted: [{ fieldId: 'f_inner', rowKey: secretInnerKey }],
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [
          { kind: 'exact', match: 'f_hold', access: 'masked' },
          { kind: 'exact', match: 'f_inner_key', access: 'hidden' },
        ],
      },
    });

    expect(result).toMatchObject({
      ok: false,
      refusal: { code: 'SIGNATURE_COVER_EXCLUDED', path: '$.values.f_sig' },
    });
    expect(JSON.stringify(result)).not.toContain(secretInnerKey);
  });

  it('collapses a stripped nested array row beneath a withheld assigned outer row', () => {
    const secretInnerKey = 'MARKER-absent-inner-key-assigned-outer';
    const compiled = schema([
      {
        fieldId: 'f_outer',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [
          {
            fieldId: 'f_inner',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_inner_key' },
            fields: [
              { fieldId: 'f_inner_key', primitive: 'string', control: 'text' },
              { fieldId: 'f_inner_cell', primitive: 'string', control: 'text' },
            ],
          },
        ],
      },
    ]);
    const result = tryExportSubmission(compiled, {
      values: {},
      redacted: [{ fieldId: 'f_inner', rowKey: secretInnerKey }],
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [
          { kind: 'exact', match: 'f_outer', access: 'write_only' },
          { kind: 'template', match: 'f_outer@*', access: 'write_only' },
        ],
      },
      sessionWrites: [{ fieldId: 'f_outer' }],
    });

    expect(result).toEqual({
      ok: true,
      values: {},
      rowManifest: {},
      rowIdentity: {},
      withheld: ['f_outer'],
    });
    expect(canonicalizeRestricted(result)).not.toContain(secretInnerKey);
  });

  it('states a field-wide redaction of an inner-array member as its declaration', () => {
    // An inner row key names no single list, so the per-row walk cannot be replayed from the
    // declaration: two outer rows may carry the same inner key. The declaration is the unit the
    // walk states, and the one a signature over any inner row is checked against.
    const result = tryExportSubmission(schema(NESTED_ROWS_FIELDS), {
      values: {
        f_outer: [
          {
            f_outer_key: 'k1',
            f_inner: [
              { f_inner_key: 'i1', f_inner_cell: 'c1' },
              { f_inner_key: 'i2', f_inner_cell: 'c2' },
            ],
          },
        ],
      },
      redacted: [{ fieldId: 'f_inner_cell' }],
    });
    expect(result).toEqual({
      ok: true,
      values: {
        f_outer: [{ f_outer_key: 'k1', f_inner: [{ f_inner_key: 'i1' }, { f_inner_key: 'i2' }] }],
      },
      rowManifest: {},
      rowIdentity: { f_outer: naturalRows(keyedRow('k1')) },
      withheld: ['f_inner_cell'],
    });
  });

  it('states a field-wide redaction of a row member once, never beside the rows it already stated', () => {
    const carried = tryExportSubmission(schema(NATURAL_FIELDS), {
      values: {
        f_rows: [
          { f_key: 'k1', f_cell: 'c1' },
          { f_key: 'k2', f_cell: 'c2' },
        ],
      },
      redacted: [{ fieldId: 'f_cell' }],
    });
    expect(carried).toEqual({
      ok: true,
      values: { f_rows: [{ f_key: 'k1' }, { f_key: 'k2' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('k1'), keyedRow('k2')) },
      withheld: [
        fieldKey({ fieldId: 'f_cell', rowKey: 'k1' }),
        fieldKey({ fieldId: 'f_cell', rowKey: 'k2' }),
      ],
    });

    const stripped = tryExportSubmission(schema(NATURAL_FIELDS), {
      values: { f_rows: [{ f_key: 'k1' }, { f_key: 'k2' }] },
      redacted: [{ fieldId: 'f_cell' }],
    });
    expect(stripped).toEqual({
      ok: true,
      values: { f_rows: [{ f_key: 'k1' }, { f_key: 'k2' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('k1'), keyedRow('k2')) },
      withheld: ['f_cell'],
    });

    // One row kept its value and the other lost it, so the declaration is the one unit that names
    // what this export leaves out: the walk stated no answer for `k2` to sit beside `k1`'s.
    const partial = tryExportSubmission(schema(NATURAL_FIELDS), {
      values: {
        f_rows: [{ f_key: 'k1', f_cell: 'c1' }, { f_key: 'k2' }],
      },
      redacted: [{ fieldId: 'f_cell' }],
    });
    expect(partial).toEqual({
      ok: true,
      values: { f_rows: [{ f_key: 'k1' }, { f_key: 'k2' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('k1'), keyedRow('k2')) },
      withheld: ['f_cell'],
    });
  });

  it('withholds an assigned list whole when a row redaction names a row its manifest cannot address', () => {
    const compiled: CompiledSchema = {
      schemaId: 'absent_assigned_row_redaction',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_lines',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [
            { fieldId: 'f_item', primitive: 'string', control: 'text' },
            { fieldId: 'f_note', primitive: 'string', control: 'text' },
          ],
        },
      ],
    };
    const values = { f_lines: [{ f_item: 'a' }, { f_item: 'b' }] };
    const redacted = [{ fieldId: 'f_note', rowKey: 'srv-2' }];

    const addressed = tryExportSubmission(
      compiled,
      { values, redacted },
      {},
      { assignedRowKeys: () => ['srv-1', 'srv-2'] },
    );
    expect(addressed).toEqual({
      ok: true,
      values,
      rowManifest: { f_lines: ['srv-1', 'srv-2'] },
      rowIdentity: { f_lines: { mode: 'assigned', keys: ['srv-1', 'srv-2'] } },
      withheld: [fieldKey({ fieldId: 'f_note', rowKey: 'srv-2' })],
    });

    // No manifest names the rows, so no row of the list can be addressed: the redaction names one
    // the projection cannot find, and a list whose held value it cannot place is not a value this
    // device was given. The declaration is the one unit that covers every row it carries.
    const unaddressed = tryExportSubmission(compiled, { values, redacted });
    expect(unaddressed).toEqual({
      ok: true,
      values: {},
      rowManifest: {},
      rowIdentity: {},
      withheld: ['f_lines'],
    });

    // A manifest that names a different number of rows does not reconcile either, so the list is
    // answered the same way rather than pairing a stored id with an element by position.
    const miscounted = tryExportSubmission(
      compiled,
      { values, redacted },
      {},
      { assignedRowKeys: () => ['srv-1'] },
    );
    expect(miscounted).toEqual(unaddressed);

    // A cleared list carries no row the redaction's value could sit in, so nothing is left out of
    // the body: the redaction is stated by its own row unit and no list is exported.
    const cleared = tryExportSubmission(compiled, {
      values: { f_lines: [] },
      redacted,
    });
    expect(cleared).toEqual({
      ok: true,
      values: { f_lines: [] },
      rowManifest: {},
      rowIdentity: {},
      withheld: [fieldKey({ fieldId: 'f_note', rowKey: 'srv-2' })],
    });
  });

  it.each([
    {
      label: 'a field that declares no rows',
      values: { f_secret: 'carried' },
      expectedValues: {},
      redacted: [{ fieldId: 'f_secret', rowKey: 'k1' }],
      withheld: ['f_secret'],
    },
    {
      label: 'a member of a record that declares no rows',
      values: { f_box: { f_leaf: 'carried' } },
      expectedValues: { f_box: {} },
      redacted: [{ fieldId: 'f_leaf', rowKey: 'k1' }],
      withheld: ['f_leaf'],
    },
  ])(
    'treats a row key on $label as a field-wide redaction',
    ({ values, expectedValues, redacted, withheld }) => {
      const result = tryExportSubmission(schema(ABSENT_FIELDS), { values, redacted });
      expect(result).toEqual({
        ok: true,
        values: expectedValues,
        rowManifest: {},
        rowIdentity: {},
        withheld,
      });
      expect(canonicalizeRestricted(result)).not.toContain('carried');

      const stripped = tryExportSubmission(schema(ABSENT_FIELDS), { values: {}, redacted });
      expect(stripped).toEqual({
        ok: true,
        values: {},
        rowManifest: {},
        rowIdentity: {},
        withheld,
      });
    },
  );

  it('withholds a nested assigned list whole when a row redaction names a row it cannot address', () => {
    const compiled: CompiledSchema = {
      schemaId: 'absent_nested_assigned_row',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_outer',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_outer_key' },
          fields: [
            { fieldId: 'f_outer_key', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_inner',
              primitive: 'array',
              rowKey: { mode: 'assigned' },
              fields: [{ fieldId: 'f_inner_cell', primitive: 'string', control: 'text' }],
            },
          ],
        },
      ],
    };
    const result = tryExportSubmission(compiled, {
      values: {
        f_outer: [{ f_outer_key: 'k1', f_inner: [{ f_inner_cell: REDACTED_CELL }] }],
      },
      redacted: [{ fieldId: 'f_inner_cell', rowKey: 'srv-1' }],
    });
    // A nested assigned list has no v1 composite identity at all, so the row the redaction names
    // is unnameable and the list is withheld whole rather than exporting the cell it holds.
    expect(result).toEqual({
      ok: true,
      values: { f_outer: [{ f_outer_key: 'k1' }] },
      rowManifest: {},
      rowIdentity: { f_outer: naturalRows(keyedRow('k1')) },
      withheld: ['f_inner'],
    });
    expect(canonicalizeRestricted(result)).not.toContain(REDACTED_CELL);
  });

  it('withholds a nested unkeyed list whose row redaction it cannot address', () => {
    const compiled = schema([
      {
        fieldId: 'f_outer',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_outer_key' },
        fields: [
          { fieldId: 'f_outer_key', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_inner',
            primitive: 'array',
            fields: [{ fieldId: 'f_inner_cell', primitive: 'string', control: 'text' }],
          },
        ],
      },
    ]);
    const redacted = [{ fieldId: 'f_inner_cell', rowKey: 'inner-1' }];
    const carried = tryExportSubmission(compiled, {
      values: {
        f_outer: [{ f_outer_key: 'k1', f_inner: [{ f_inner_cell: REDACTED_CELL }] }],
      },
      redacted,
    });
    const stripped = tryExportSubmission(compiled, {
      values: { f_outer: [{ f_outer_key: 'k1', f_inner: [{}] }] },
      redacted,
    });
    const expected = {
      ok: true,
      values: { f_outer: [{ f_outer_key: 'k1' }] },
      rowManifest: {},
      rowIdentity: { f_outer: naturalRows(keyedRow('k1')) },
      withheld: ['f_inner'],
    };

    // An inner row key names no single list, so the unkeyed list cannot honour the redaction at
    // one row. It is withheld whole whether the caller carried the held cell or stripped it.
    expect(carried).toEqual(expected);
    expect(stripped).toEqual(expected);
    expect(canonicalizeRestricted(carried)).not.toContain(REDACTED_CELL);
  });

  it('keeps an undeclared redacted reference by its field id and refuses nothing', () => {
    const result = tryExportSubmission(schema(ABSENT_FIELDS), {
      values: {},
      redacted: [{ fieldId: 'f_undeclared', rowKey: 'k1' }],
    });
    expect(result).toEqual({
      ok: true,
      values: {},
      rowManifest: {},
      rowIdentity: {},
      withheld: ['f_undeclared'],
    });
  });

  it.each([
    {
      label: 'a field-wide write to a scalar',
      values: { f_secret: 'typed' },
      redacted: { fieldId: 'f_secret', rowKey: 'k1' },
      sessionWrite: { fieldId: 'f_secret' },
      expectedValues: { f_secret: 'typed' },
    },
    {
      label: 'a field-wide write to a record member',
      values: { f_box: { f_leaf: 'typed' } },
      redacted: { fieldId: 'f_leaf', rowKey: 'k1' },
      sessionWrite: { fieldId: 'f_leaf' },
      expectedValues: { f_box: { f_leaf: 'typed' } },
    },
    {
      label: 'an exact row-qualified write to a scalar',
      values: { f_secret: 'typed' },
      redacted: { fieldId: 'f_secret', rowKey: 'k1' },
      sessionWrite: { fieldId: 'f_secret', rowKey: 'k1' },
      expectedValues: { f_secret: 'typed' },
    },
  ] satisfies readonly {
    readonly label: string;
    readonly values: Readonly<Record<string, unknown>>;
    readonly redacted: FieldRef;
    readonly sessionWrite: FieldRef;
    readonly expectedValues: Readonly<Record<string, unknown>>;
  }[])('unlocks a redaction outside arrays with $label', (fixture) => {
    const result = tryExportSubmission(schema(ABSENT_FIELDS), {
      values: fixture.values,
      redacted: [fixture.redacted],
      sessionWrites: [fixture.sessionWrite],
    });

    // A row key on a field outside every array names the field itself, for the redaction and for
    // the session's ordinary top-level write alike.
    expect(result).toEqual({
      ok: true,
      values: fixture.expectedValues,
      rowManifest: {},
      rowIdentity: {},
      withheld: [],
    });
  });

  it.each<{
    readonly label: string;
    readonly written: string | number;
    readonly withheld: readonly string[];
  }>([
    { label: 'a text key leaves the integer row withheld', written: '1', withheld: ['f_code'] },
    { label: 'the exact integer key unlocks its row', written: 1, withheld: [] },
  ])('$label', ({ written, withheld }) => {
    const result = tryExportSubmission(schema(INTEGER_KEY_FIELDS), {
      values: {},
      redacted: [{ fieldId: 'f_code', rowKey: 1 }],
      sessionWrites: [{ fieldId: 'f_code', rowKey: written }],
    });
    expect(result).toEqual({ ok: true, values: {}, rowManifest: {}, rowIdentity: {}, withheld });
  });

  it('suppresses a redacted nested array beneath a record withheld from the same row', () => {
    const compiled = schema([
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_hold',
            primitive: 'record',
            fields: [
              {
                fieldId: 'f_inner',
                primitive: 'array',
                rowKey: { mode: 'natural', fieldId: 'f_inner_key' },
                fields: [
                  { fieldId: 'f_inner_key', primitive: 'string', control: 'text' },
                  { fieldId: 'f_inner_cell', primitive: 'string', control: 'text' },
                ],
              },
            ],
          },
        ],
      },
    ]);
    const result = tryExportSubmission(compiled, {
      values: {},
      redacted: [
        { fieldId: 'f_hold', rowKey: 'k1' },
        { fieldId: 'f_inner', rowKey: 'k1' },
      ],
    });
    expect(result).toEqual({
      ok: true,
      values: {},
      rowManifest: {},
      rowIdentity: {},
      withheld: [fieldKey({ fieldId: 'f_hold', rowKey: 'k1' })],
    });
  });

  it('states a field-wide row redaction once when a present row has no key', () => {
    const result = tryExportSubmission(schema(NATURAL_FIELDS), {
      values: { f_rows: [{ f_key: 'k1', f_cell: 'one' }, { f_cell: 'two' }] },
      redacted: [{ fieldId: 'f_cell' }],
    });
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [{ f_key: 'k1' }, {}] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('k1'), { kind: 'unresolved' }) },
      withheld: ['f_cell'],
    });
  });

  it('withholds a stripped row when its keyed siblings remain', () => {
    const result = tryExportSubmission(schema(NATURAL_FIELDS), {
      values: { f_rows: [{ f_key: 'k2', f_cell: 'carried' }] },
      redacted: [{ fieldId: 'f_cell', rowKey: 'k1' }],
    });
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [{ f_key: 'k2', f_cell: 'carried' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('k2')) },
      withheld: [fieldKey({ fieldId: 'f_cell', rowKey: 'k1' })],
    });
  });

  it.each([
    { label: 'a keyless row', rows: [{ f_cell: 'carried' }] },
    {
      label: 'duplicate keys before a keyless row',
      rows: [
        { f_key: 'k1', f_cell: 'first' },
        { f_key: 'k1', f_cell: 'second' },
        { f_cell: 'carried' },
      ],
    },
  ])(
    'withholds a natural list with $label whole rather than matching a redacted row',
    ({ rows }) => {
      const result = tryExportSubmission(schema(NATURAL_FIELDS), {
        values: { f_rows: rows },
        redacted: [{ fieldId: 'f_cell', rowKey: 'k1' }],
      });
      expect(result).toEqual({
        ok: true,
        values: {},
        rowManifest: {},
        rowIdentity: {},
        withheld: ['f_rows'],
      });
      expect(canonicalizeRestricted(result)).not.toContain('carried');
    },
  );

  it('withholds a redacted member from duplicate rows without dropping their list', () => {
    const result = tryExportSubmission(schema(NATURAL_FIELDS), {
      values: {
        f_rows: [
          { f_key: 'k1', f_cell: 'first' },
          { f_key: 'k1', f_cell: 'second' },
          { f_key: 'k2', f_cell: 'kept' },
        ],
      },
      redacted: [{ fieldId: 'f_cell', rowKey: 'k1' }],
    });
    expect(result).toEqual({
      ok: true,
      values: {
        f_rows: [{ f_key: 'k1' }, { f_key: 'k1' }, { f_key: 'k2', f_cell: 'kept' }],
      },
      rowManifest: {},
      rowIdentity: {
        f_rows: naturalRows({ kind: 'unresolved' }, { kind: 'unresolved' }, keyedRow('k2')),
      },
      withheld: [fieldKey({ fieldId: 'f_cell', rowKey: 'k1' })],
    });
  });

  it('agrees with the redaction state whether snapshot.window is supplied or omitted', () => {
    const compiled = schema(ABSENT_FIELDS);
    const input: EvaluationInput = {
      values: { f_public: 'p', f_rows: [{ f_key: 'k1' }, { f_key: 'k2' }] },
      redacted: [
        { fieldId: 'f_secret' },
        { fieldId: 'f_box' },
        { fieldId: 'f_taken', rowKey: 'k1' },
      ],
      overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
    };
    const report = evaluate(compiled, input, {});
    const window = createAccessWindow(compiled.fields, input, {});
    const withWindow = tryProjectSubmission(compiled, input, {
      report,
      access: window.snapshotAccess(),
      window,
    });
    const withoutWindow = tryProjectSubmission(compiled, input, {
      report,
      access: window.snapshotAccess(),
    });
    expect(withWindow).toEqual(withoutWindow);
    expect(withWindow).toEqual({
      ok: true,
      values: { f_public: 'p', f_rows: [{ f_key: 'k1' }, { f_key: 'k2' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('k1'), keyedRow('k2')) },
      withheld: ['f_box', 'f_secret', fieldKey({ fieldId: 'f_taken', rowKey: 'k1' })],
    });
  });
});
