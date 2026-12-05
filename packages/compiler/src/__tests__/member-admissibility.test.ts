import { describe, expect, it } from 'vitest';
import { checkSchema, inspectSchemaDocument } from '@azx-pbc/axiom-compiler';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';

/**
 * The member restrictions the compiler restates where the member is declared. Most are
 * `allOf`/`not` pairs in the metaschema, whose generic `not: Instance matched "not" schema.`
 * names neither the member that caused it nor the repair; a mandatory member such as a
 * signature's `covers` is a `then.required` whose keyword names the member but not the
 * repair; and `ACCESS-6.1.2` is a restriction the metaschema does not state at all. The
 * metaschema clause stays as the backstop for anything the curated pass does not cover.
 */

interface AdmissibilityDocument {
  schemaId: string;
  schemaVersion: number;
  exprVersion: number;
  fields: Record<string, unknown>[];
  messages: Record<string, Record<string, string>>;
  rules: Record<string, unknown>[];
  primaryGateId?: string;
}

function baseDocument(): AdmissibilityDocument {
  return {
    schemaId: 'member_admissibility',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_email', primitive: 'string', control: 'text' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_status',
        primitive: 'string',
        control: 'select',
        options: [
          { code: 'LOW', labelKey: 'msg.low' },
          { code: 'HIGH', labelKey: 'msg.high' },
        ],
      },
    ],
    messages: {
      'msg.low': { en: 'Low' },
      'msg.high': { en: 'High' },
      'msg.check': { en: 'Check' },
    },
    rules: [],
  };
}

function diagnosticsOf(document: AdmissibilityDocument): readonly SchemaDiagnostic[] {
  const result = checkSchema(JSON.stringify(document));
  return result.ok ? [] : result.diagnostics;
}

function validateRule(document: AdmissibilityDocument): Record<string, unknown> {
  const rule = {
    ruleId: 'r_check',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_email',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'msg.check',
    expr: 'true',
  };
  document.rules.push(rule);
  return rule;
}

/** A gate rule a test case can adjust, designated primary so the section states no other gap. */
function gateRule(document: AdmissibilityDocument): Record<string, unknown> {
  document.primaryGateId = 'r_gate';
  const rule = {
    ruleId: 'r_gate',
    kind: 'gate',
    scope: 'record',
    evaluateOn: 'client',
    messageKey: 'msg.check',
    expr: 'true',
    gate: {
      hard: false,
      items: [{ itemId: 'i_check', messageKey: 'msg.check', expr: 'true' }],
    },
  };
  document.rules.push(rule);
  return rule;
}

describe('member admissibility', () => {
  it('accepts the base document before any member is added', () => {
    expect(diagnosticsOf(baseDocument())).toEqual([]);
  });

  it('names `fieldIds` and the kinds that admit it', () => {
    const document = baseDocument();
    const rule = validateRule(document);
    rule['fieldIds'] = ['f_note'];
    const diagnostics = diagnosticsOf(document);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.code).toBe('SCHEMA_INVALID');
    expect(diagnostics[0]?.path).toBe('$.rules[0].fieldIds');
    expect(diagnostics[0]?.detail).toContain('`fieldIds`');
    expect(diagnostics[0]?.detail).toContain('`visible`');
    expect(diagnostics[0]?.detail).toContain('`enabled`');
    expect(diagnostics[0]?.detail).toContain('remove `fieldIds`');
  });

  it('refuses `reasons` on a rule that is not a screen', () => {
    const document = baseDocument();
    const rule = validateRule(document);
    rule['reasons'] = [{ code: 'REASON', messageKey: 'msg.check', when: 'true' }];
    const diagnostics = diagnosticsOf(document);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.path).toBe('$.rules[0].reasons');
    expect(diagnostics[0]?.detail).toContain('`reasons`');
    expect(diagnostics[0]?.detail).toContain('`screen`');
  });

  it('refuses `gate` on a rule that is not a gate', () => {
    const document = baseDocument();
    const rule = validateRule(document);
    rule['gate'] = {
      hard: true,
      items: [{ itemId: 'i_check', messageKey: 'msg.check', expr: 'true' }],
    };
    const diagnostics = diagnosticsOf(document);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.path).toBe('$.rules[0].gate');
    expect(diagnostics[0]?.detail).toContain('`gate`');
    expect(diagnostics[0]?.detail).toContain('`kind: "gate"`');
  });

  it('refuses a field stating both option authorities', () => {
    const document = baseDocument();
    const field = document.fields[2];
    if (field === undefined) throw new Error('the fixture lost its option field');
    field['optionSource'] = { kind: 'host', sourceId: 's_status' };
    const diagnostics = diagnosticsOf(document);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.path).toBe('$.fields[2].optionSource');
    expect(diagnostics[0]?.detail).toContain('`options`');
    expect(diagnostics[0]?.detail).toContain('`optionSource`');
    expect(diagnostics[0]?.detail).toContain('remove');
  });

  it('refuses `covers` on a control that is not a signature capture', () => {
    const document = baseDocument();
    const field = document.fields[0];
    if (field === undefined) throw new Error('the fixture lost its first field');
    field['covers'] = ['f_note'];
    const diagnostics = diagnosticsOf(document);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.path).toBe('$.fields[0].covers');
    expect(diagnostics[0]?.detail).toContain('`covers`');
    expect(diagnostics[0]?.detail).toContain('`signature_capture`');
    expect(diagnostics[0]?.detail).toContain('`text`');
  });

  it('refuses a signature capture that declares no coverage', () => {
    // `covers` is mandatory, not merely admitted: a capture that names no target binds
    // nothing, so the refusal states the missing member and the repair rather than leaving
    // the author with the metaschema's `required` keyword.
    const document = baseDocument();
    document.fields.push({
      fieldId: 'f_signature',
      primitive: 'signature_ref',
      control: 'signature_capture',
    });
    const diagnostics = diagnosticsOf(document);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.code).toBe('SCHEMA_INVALID');
    expect(diagnostics[0]?.path).toBe('$.fields[3]');
    expect(diagnostics[0]?.keyword).toBe('required');
    expect(diagnostics[0]?.detail).toContain('`covers`');
    expect(diagnostics[0]?.detail).toContain(
      'state the fields and context roots this signature binds',
    );
  });

  it('refuses a read-only policy a hard gate could only ignore', () => {
    // `ACCESS-6.1.2`: a hard gate always blocks, so it "declares no policy". Left admitted, the
    // policy has no effect on the verdict while still taking part in the rule's hash, and the
    // author who wrote `warn` believes the gate can let a refusal through.
    const document = baseDocument();
    const rule = gateRule(document);
    const gate = rule['gate'] as Record<string, unknown>;
    gate['hard'] = true;
    gate['onReadOnlyError'] = 'warn';
    const diagnostics = diagnosticsOf(document);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.code).toBe('SCHEMA_INVALID');
    expect(diagnostics[0]?.path).toBe('$.rules[0].gate.onReadOnlyError');
    expect(diagnostics[0]?.detail).toContain('`onReadOnlyError`');
    expect(diagnostics[0]?.detail).toContain('hard gate always blocks');
    expect(diagnostics[0]?.detail).toContain('remove `onReadOnlyError`');
  });

  it('admits the policy on a non-hard gate', () => {
    const document = baseDocument();
    const rule = gateRule(document);
    const gate = rule['gate'] as Record<string, unknown>;
    gate['onReadOnlyError'] = 'defer';
    expect(diagnosticsOf(document)).toEqual([]);
  });

  it('carries the superseded clause as the closed-shape stage’s own answer', () => {
    const document = baseDocument();
    const field = document.fields[2];
    if (field === undefined) throw new Error('the fixture lost its option field');
    field['optionSource'] = { kind: 'host', sourceId: 's_status' };

    const inspection = inspectSchemaDocument(JSON.stringify(document));
    expect(inspection.ok).toBe(false);
    if (inspection.ok) return;
    // The report names the member and the repair.
    expect(inspection.diagnostics.map((entry) => entry.path)).toEqual(['$.fields[2].optionSource']);
    // The walk's own clause stays available beside it, so a caller whose contract decides that
    // stage before the compile refuses the same document it refused when it ran the walk itself.
    expect(inspection.closedShape.map((entry) => entry.path)).toEqual(['$.fields[2]']);
    expect(inspection.closedShape[0]?.code).toBe('SCHEMA_INVALID');
    expect(inspection.closedShape[0]?.keyword).toBe('not');
  });

  it('carries no closed-shape answer when that walk was not reached', () => {
    // Ingestion refuses first, so the metaschema never reads the document and the failing
    // inspection has no closed-shape answer to offer a caller that decides that stage.
    const inspection = inspectSchemaDocument('{"schemaId": "a", "schemaId": "b"}');
    expect(inspection.ok).toBe(false);
    if (inspection.ok) return;
    expect(inspection.diagnostics.map((entry) => entry.code)).toEqual(['JSON_INGEST_ERROR']);
    expect(inspection.closedShape).toEqual([]);
  });

  it('keeps every other metaschema reason when a curated refusal replaces one clause', () => {
    const document = baseDocument();
    document.fields[0] = {
      ...document.fields[0],
      fieldId: 'fBadId',
      covers: ['f_note'],
    };
    const diagnostics = diagnosticsOf(document);
    expect(diagnostics.map((entry) => entry.path)).toEqual([
      '$.fields[0].covers',
      '$.fields[0].fieldId',
    ]);
    expect(diagnostics[1]?.keyword).toBe('pattern');
  });
});
