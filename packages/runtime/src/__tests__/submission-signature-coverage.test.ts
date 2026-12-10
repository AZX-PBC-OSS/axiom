import { describe, expect, it } from 'vitest';
import {
  createAccessWindow,
  createEngine,
  evaluate,
  exportSubmission,
  signatureBinding,
  tryExportSubmission,
  tryProjectSubmission,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationInput, FieldRef } from '@azx-pbc/axiom-runtime';

/**
 * The signature preflight a submission export runs, `[CANON-6.1.5]`.
 *
 * A signature binds values, so it must not travel without them. The signature cases hand the
 * projection a carried signature whose covered target the export leaves out — because the host
 * redacted it and the payload never carried it, because the row it names cannot be addressed, or
 * because a keyless row cannot be matched to it — and require a refusal rather than a body whose
 * witness is missing. Adjacent cases pin `writableOnly` parity and malformed-redaction validation.
 */

describe('a redacted target the payload never carried is still withheld', () => {
  /** A record carrying one signature beside a value, or a record, the host may withhold. */
  const SIGNED_SCHEMA: CompiledSchema = {
    schemaId: 'absent_redacted_signature',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_box',
        primitive: 'record',
        fields: [{ fieldId: 'f_leaf', primitive: 'string', control: 'text' }],
      },
      {
        fieldId: 'f_sig',
        primitive: 'signature_ref',
        control: 'signature_capture',
        covers: ['f_note'],
      },
    ],
  };

  /** A signature this device holds over targets whose values it no longer holds. */
  function carriedSignature(covered: readonly FieldRef[]): Record<string, unknown> {
    return {
      id: 'sig_absent',
      mediaRefId: 'media_absent',
      signerRole: 'SIGNER',
      signedAt: '2026-01-01T00:00:00.000Z',
      schemaVersion: 1,
      coveredTargets: covered,
      dataHash: signatureBinding(
        covered.map((target) => ({ target, value: 'MARKER-held-value' })),
        1,
      ),
      status: 'SIGNED',
    };
  }

  it('refuses a carried signature covering a stripped redacted value on every export door', () => {
    const stripped = {
      values: { f_sig: carriedSignature([{ fieldId: 'f_note' }]) },
      redacted: [{ fieldId: 'f_note' }],
    };
    expect(() => exportSubmission(SIGNED_SCHEMA, stripped, {})).toThrow(
      /a signature must not travel without the values it binds/,
    );
    expect(tryExportSubmission(SIGNED_SCHEMA, stripped, {})).toMatchObject({
      ok: false,
      refusal: { code: 'SIGNATURE_COVER_EXCLUDED', path: '$.values.f_sig' },
    });

    const engine = createEngine(SIGNED_SCHEMA, { input: stripped });
    expect(() => engine.exportSubmission()).toThrow(
      /a signature must not travel without the values it binds/,
    );
    expect(engine.tryExportSubmission()).toMatchObject({
      ok: false,
      refusal: { code: 'SIGNATURE_COVER_EXCLUDED' },
    });
  });

  it('refuses a signature over a row of an assigned list its manifest cannot address', () => {
    const compiled: CompiledSchema = {
      schemaId: 'unaddressed_assigned_redacted_signature',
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
        {
          fieldId: 'f_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_note'],
        },
      ],
    };
    const covered = { fieldId: 'f_note', rowKey: 'srv-2' } satisfies FieldRef;
    const result = tryExportSubmission(compiled, {
      values: {
        f_lines: [{ f_item: 'a', f_note: 'MARKER-held-note' }, { f_item: 'b' }],
        f_sig: carriedSignature([covered]),
      },
      redacted: [covered],
    });
    // No manifest names the rows, so the redacted row cannot be placed: the list is withheld whole
    // and the signature that binds it must not travel.
    expect(result).toMatchObject({ ok: false, refusal: { code: 'SIGNATURE_COVER_EXCLUDED' } });
    expect(JSON.stringify(result)).not.toContain('MARKER-held-note');
  });

  it('refuses a signature over a row of a natural list with an unaddressable keyless row', () => {
    const compiled: CompiledSchema = {
      schemaId: 'keyless_natural_redacted_signature',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_lines',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_note', primitive: 'string', control: 'text' },
          ],
        },
        {
          fieldId: 'f_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_note'],
        },
      ],
    };
    const covered = { fieldId: 'f_note', rowKey: 'srv-2' } satisfies FieldRef;
    const result = tryExportSubmission(compiled, {
      values: {
        f_lines: [{ f_note: 'MARKER-held-note' }],
        f_sig: carriedSignature([covered]),
      },
      redacted: [covered],
    });
    // The keyless row cannot be matched to the covered row or distinguished from it. The list is
    // withheld whole rather than exporting a value the signature cannot resolve.
    expect(result).toMatchObject({ ok: false, refusal: { code: 'SIGNATURE_COVER_EXCLUDED' } });
    expect(JSON.stringify(result)).not.toContain('MARKER-held-note');
  });

  it('refuses a signature over a row of a nested unkeyed list', () => {
    const compiled: CompiledSchema = {
      schemaId: 'nested_unkeyed_redacted_signature',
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
              fields: [{ fieldId: 'f_inner_cell', primitive: 'string', control: 'text' }],
            },
          ],
        },
        {
          fieldId: 'f_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_inner_cell'],
        },
      ],
    };
    const covered = { fieldId: 'f_inner_cell', rowKey: 'inner-1' } satisfies FieldRef;
    const result = tryExportSubmission(compiled, {
      values: {
        f_outer: [{ f_outer_key: 'k1', f_inner: [{ f_inner_cell: 'MARKER-held-note' }] }],
        f_sig: carriedSignature([covered]),
      },
      redacted: [covered],
    });

    // The inner key names no single list, so the covered row cannot be resolved. The list is
    // withheld whole and the signature that binds its held cell must not travel.
    expect(result).toMatchObject({ ok: false, refusal: { code: 'SIGNATURE_COVER_EXCLUDED' } });
    expect(JSON.stringify(result)).not.toContain('MARKER-held-note');
  });

  it('refuses a carried signature covering the enclosing record of a stripped redacted value', () => {
    const stripped = {
      values: { f_sig: carriedSignature([{ fieldId: 'f_box' }]) },
      redacted: [{ fieldId: 'f_leaf' }],
    };
    expect(tryExportSubmission(SIGNED_SCHEMA, stripped, {})).toMatchObject({
      ok: false,
      refusal: { code: 'SIGNATURE_COVER_EXCLUDED', path: '$.values.f_sig' },
    });
  });

  it.each([false, true])(
    'withholds an absent redacted target identically under writableOnly: %s',
    (writableOnly) => {
      const input: EvaluationInput = {
        values: {},
        redacted: [{ fieldId: 'f_note' }, { fieldId: 'f_leaf' }],
      };
      const result = tryExportSubmission(SIGNED_SCHEMA, input, {}, { writableOnly });
      expect(result).toEqual({
        ok: true,
        values: {},
        rowManifest: {},
        rowIdentity: {},
        withheld: ['f_leaf', 'f_note'],
      });
    },
  );

  it('refuses a signature over an absent row when a field-wide redaction also has present rows', () => {
    const compiled: CompiledSchema = {
      schemaId: 'partially_absent_redacted_rows',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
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
          fieldId: 'f_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_note'],
        },
      ],
    };
    const covered = { fieldId: 'f_note', rowKey: 'k2' } satisfies FieldRef;
    const carried = {
      values: {
        f_rows: [{ f_key: 'k1', f_note: 'held' }, { f_key: 'k2' }],
        f_sig: carriedSignature([covered]),
      },
      redacted: [{ fieldId: 'f_note' }],
    };
    expect(() => exportSubmission(compiled, carried, {})).toThrow(
      /a signature must not travel without the values it binds/,
    );
    expect(tryExportSubmission(compiled, carried, {})).toMatchObject({
      ok: false,
      refusal: { code: 'SIGNATURE_COVER_EXCLUDED', path: '$.values.f_sig' },
    });
  });

  it('refuses a signature over an omitted row when its member or record is redacted field-wide', () => {
    const compiled: CompiledSchema = {
      schemaId: 'field_wide_redaction_omitted_row',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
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
        {
          fieldId: 'f_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_note'],
        },
      ],
    };
    const covered = { fieldId: 'f_note', rowKey: 'omitted-row' } satisfies FieldRef;
    const result = tryExportSubmission(compiled, {
      values: {
        f_rows: [
          { f_key: 'k1', f_note: 'first' },
          { f_key: 'k2', f_note: 'second' },
        ],
        f_sig: carriedSignature([covered]),
      },
      redacted: [{ fieldId: 'f_note' }],
    });

    expect(result).toMatchObject({
      ok: false,
      refusal: { code: 'SIGNATURE_COVER_EXCLUDED', path: '$.values.f_sig' },
    });

    const coveredDescendant = { fieldId: 'f_taken', rowKey: 'omitted-row' } satisfies FieldRef;
    const ancestor = tryExportSubmission(compiled, {
      values: {
        f_rows: [
          { f_key: 'k1', f_hold: { f_taken: 'first' } },
          { f_key: 'k2', f_hold: { f_taken: 'second' } },
        ],
        f_sig: carriedSignature([coveredDescendant]),
      },
      redacted: [{ fieldId: 'f_hold' }],
    });
    expect(ancestor).toMatchObject({
      ok: false,
      refusal: { code: 'SIGNATURE_COVER_EXCLUDED', path: '$.values.f_sig' },
    });

    const coveredRow = { fieldId: 'f_rows', rowKey: 'omitted-row' } satisfies FieldRef;
    const rowResult = tryExportSubmission(compiled, {
      values: {
        f_rows: [{ f_key: 'k1', f_note: 'first' }],
        f_sig: carriedSignature([coveredRow]),
      },
      redacted: [{ fieldId: 'f_note' }],
    });
    expect(rowResult).toMatchObject({
      ok: false,
      refusal: { code: 'SIGNATURE_COVER_EXCLUDED', path: '$.values.f_sig' },
    });

    const rowScoped = tryExportSubmission(compiled, {
      values: {
        f_rows: [
          { f_key: 'k1', f_note: 'first' },
          { f_key: 'k2', f_note: 'second' },
        ],
        f_sig: carriedSignature([{ fieldId: 'f_note', rowKey: 'k2' }]),
      },
      redacted: [{ fieldId: 'f_note', rowKey: 'k1' }],
    });
    expect(rowScoped.ok).toBe(true);
    if (rowScoped.ok) {
      expect(rowScoped.values['f_rows']).toEqual([
        { f_key: 'k1' },
        { f_key: 'k2', f_note: 'second' },
      ]);
    }
  });

  it('does not disclose an unquotable natural key when an absent redaction refuses a signature', () => {
    const secretRowKey = 'MARKER-absent-signature-row-key';
    const compiled: CompiledSchema = {
      schemaId: 'absent_redacted_signature_key_disclosure',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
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
          fieldId: 'f_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_note'],
        },
      ],
    };
    const covered = { fieldId: 'f_note', rowKey: secretRowKey } satisfies FieldRef;
    const result = tryExportSubmission(compiled, {
      values: {
        f_rows: [{ f_key: secretRowKey }],
        f_sig: carriedSignature([covered]),
      },
      redacted: [covered],
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_key', access: 'write_only' }],
      },
      sessionWrites: [{ fieldId: 'f_key' }, { fieldId: 'f_key', rowKey: secretRowKey }],
    });
    expect(result).toMatchObject({ ok: false, refusal: { code: 'SIGNATURE_COVER_EXCLUDED' } });
    expect(JSON.stringify(result)).not.toContain(secretRowKey);
  });

  it('refuses a malformed redacted entry even when the projection is handed a prebuilt window', () => {
    const compiled: CompiledSchema = {
      schemaId: 'absent_redacted_boundary',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_note', primitive: 'string', control: 'text' },
          ],
        },
      ],
    };
    const input: EvaluationInput = {
      values: { f_rows: [{ f_key: 'k1' }] },
      redacted: [{ fieldId: 'f_note', rowKey: 'k1' }],
    };
    const report = evaluate(compiled, input, {});
    const window = createAccessWindow(compiled.fields, input, {});
    const malformed = { ...input, redacted: [{ fieldId: 'f_note', rowKey: 1.5 }] };
    expect(
      tryProjectSubmission(compiled, malformed, {
        report,
        access: window.snapshotAccess(),
        window,
      }),
    ).toMatchObject({
      ok: false,
      refusal: { code: 'ENGINE_ERROR', path: '$.redacted[0].rowKey' },
    });
  });
});
