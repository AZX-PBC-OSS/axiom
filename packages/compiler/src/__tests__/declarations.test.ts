import { describe, expect, it } from 'vitest';
import { checkSchema, compile } from '@azx-pbc/axiom-compiler';

/**
 * Declaration-level probes: document facts the closed metaschema cannot express, because
 * they relate one declaration to another. Each probe mutates a freshly built document tree
 * and serialises it, so no probe can pass by failing to find the text it meant to change.
 */
interface ProbeField {
  fieldId: string;
  primitive: string;
  control?: string;
  rowKey?: { mode: 'natural' | 'assigned'; fieldId?: string };
  fields?: ProbeField[];
  options?: { code: string | number; labelKey: string }[];
  annotations?: Record<string, unknown>;
}

interface ProbeRule {
  ruleId: string;
  kind: string;
  scope: string;
  fieldId?: string;
  severity?: string;
  messageKey?: string;
  evaluateOn: string;
  expr: unknown;
}

interface ProbeDocument {
  schemaId: string;
  schemaVersion: number;
  exprVersion: number;
  context: { roots: { path: string; primitive: string }[] };
  fields: ProbeField[];
  messages: Record<string, Record<string, string>>;
  rules: ProbeRule[];
}

/** A document whose natural row key is valid, so a red probe is attributable to its mutation. */
function probeDocument(): ProbeDocument {
  return {
    schemaId: 'probe_declarations',
    schemaVersion: 1,
    exprVersion: 1,
    context: { roots: [{ path: 'subject', primitive: 'string' }] },
    fields: [
      {
        fieldId: 'f_measures',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        fields: [
          {
            fieldId: 'f_code',
            primitive: 'string',
            control: 'select',
            options: [{ code: 'M01', labelKey: 'msg.label' }],
          },
          { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
        ],
      },
      { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
    ],
    messages: { 'msg.label': { en: 'Label' } },
    rules: [
      {
        ruleId: 'r_total',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total',
        evaluateOn: 'client',
        expr: { kind: 'literal', domain: 'decimal', value: '1' },
      },
    ],
  };
}

function source(document: ProbeDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

function diagnosticKeys(source_text: string): readonly string[] {
  const compiled = compile(source_text);
  if (compiled.ok) return ['ACCEPTED'];
  return compiled.diagnostics.map((diagnostic) => `${diagnostic.code} ${diagnostic.path}`);
}

function diagnosticDetails(source_text: string): readonly string[] {
  const compiled = compile(source_text);
  return compiled.ok ? [] : compiled.diagnostics.map((diagnostic) => diagnostic.detail);
}

describe('declaration checks', () => {
  it('accepts the probe document before any mutation', () => {
    // The control: every probe below differs from this document by one declaration only.
    expect(diagnosticKeys(source(probeDocument()))).toEqual(['ACCEPTED']);
    expect(checkSchema(source(probeDocument())).ok).toBe(true);
  });

  it('refuses a natural rowKey that names no member of the item declaration', () => {
    const document = probeDocument();
    const array = document.fields[0];
    if (array?.rowKey === undefined) throw new Error('the probe array lost its rowKey');
    array.rowKey.fieldId = 'f_measure_code';
    expect(diagnosticKeys(source(document))).toContain(
      'INVALID_ROW_KEY $.fields[0].rowKey.fieldId',
    );
    expect(diagnosticDetails(source(document)).join('\n')).toContain(
      'declare that `fieldId` on this array',
    );
    expect(checkSchema(source(document)).ok).toBe(false);
  });

  it('refuses a natural rowKey whose member is neither a string nor an integer', () => {
    const document = probeDocument();
    const array = document.fields[0];
    if (array?.rowKey === undefined) throw new Error('the probe array lost its rowKey');
    array.rowKey.fieldId = 'f_flag';
    expect(diagnosticKeys(source(document))).toContain(
      'INVALID_ROW_KEY $.fields[0].rowKey.fieldId',
    );
    expect(diagnosticDetails(source(document)).join('\n')).toContain(
      'declare a `string` or `integer` member',
    );
  });

  it('refuses a natural rowKey whose member is computed', () => {
    const document = probeDocument();
    document.rules.push({
      ruleId: 'r_code_computed',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_code',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'string', value: 'M01' },
    });
    expect(diagnosticKeys(source(document))).toContain(
      'INVALID_ROW_KEY $.fields[0].rowKey.fieldId',
    );
    expect(diagnosticDetails(source(document)).join('\n')).toContain(
      'choose an uncomputed member as the key',
    );
  });

  it('refuses two options declaring one code in the same field', () => {
    const document = probeDocument();
    const codeField = document.fields[0]?.fields?.[0];
    if (codeField?.options === undefined) throw new Error('the probe field lost its options');
    codeField.options.push({ code: 'M01', labelKey: 'msg.label' });
    expect(diagnosticKeys(source(document))).toContain(
      'DUPLICATE_IDENTIFIER $.fields[0].fields[0].options[1].code',
    );
  });

  it('refuses two context roots declaring one path', () => {
    const document = probeDocument();
    document.context.roots.push({ path: 'subject', primitive: 'integer' });
    expect(diagnosticKeys(source(document))).toContain(
      'DUPLICATE_IDENTIFIER $.context.roots[1].path',
    );
  });

  it('refuses two rules writing one field', () => {
    const document = probeDocument();
    document.rules.push({
      ruleId: 'r_total_again',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_total',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'decimal', value: '2' },
    });
    expect(diagnosticKeys(source(document))).toContain('DUPLICATE_WRITER $.rules[1].fieldId');
  });

  it('refuses a required rule on a deprecated field', () => {
    // EVOL-3.1.3: a deprecated field must not become required. The other half of the clause
    // needs the retained declaration to compare against, which one document does not carry.
    const document = probeDocument();
    document.fields.push({
      fieldId: 'f_legacy',
      primitive: 'string',
      control: 'text',
      annotations: { deprecated: true },
    });
    document.rules.push({
      ruleId: 'r_legacy',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_legacy',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'msg.label',
      expr: 'true',
    });
    const diagnostics = diagnosticKeys(source(document));
    expect(diagnostics).toContain('SCHEMA_INVALID $.rules[1].fieldId');
  });
});
