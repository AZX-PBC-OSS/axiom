import { describe, expect, it } from 'vitest';
import { describeFormState } from '@azx-pbc/axiom-runtime';
import type { FormBlocker, FormFieldState } from '@azx-pbc/axiom-runtime';
import { compile } from '@azx-pbc/axiom-compiler';

/**
 * The declaration members that compile down to the rules an author writes by hand:
 * `required: true`, `minimum`, `maximum`, and the list cardinality `minItems`/`maxItems`
 * that is a fact of the shape rather than a rule.
 *
 * Each test targets a single declaration member, so a failure names the member rather than an incidental
 * mismatch elsewhere.
 */

interface TestField {
  fieldId: string;
  primitive: string;
  control?: string;
  rowKey?: { mode: 'natural' | 'assigned'; fieldId?: string };
  fields?: TestField[];
  required?: boolean;
  requiredMessageKey?: string;
  minItems?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  minimumMessageKey?: string;
  maximumMessageKey?: string;
}

interface RuleSpec {
  ruleId: string;
  kind: string;
  scope: string;
  fieldId?: string;
  targetFieldId?: string;
  severity?: string;
  messageKey?: string;
  evaluateOn: string;
  expr: unknown;
}

interface DeclarationDocument {
  schemaId: string;
  schemaVersion: number;
  exprVersion: number;
  fields: TestField[];
  messages: Record<string, Record<string, string>>;
  rules: RuleSpec[];
}

const TRUE = { kind: 'literal', domain: 'boolean', value: true } as const;

function baseDocument(): DeclarationDocument {
  return {
    schemaId: 'declaration_shapes',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_name', primitive: 'string', control: 'text', required: true },
      { fieldId: 'f_age', primitive: 'integer', control: 'integer' },
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        minItems: 2,
        maxItems: 3,
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
        ],
      },
    ],
    messages: {
      'required.name': { en: 'A name is required.' },
      'validate.low': { en: 'Too small.' },
      'validate.high': { en: 'Too large.' },
    },
    rules: [],
  };
}

function source(document: DeclarationDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

function expectOk(document: DeclarationDocument) {
  const compiled = compile(source(document));
  if (!compiled.ok) {
    throw new Error(JSON.stringify(compiled.diagnostics, null, 2));
  }
  return compiled.schema;
}

function diagnosticKeys(document: DeclarationDocument): readonly string[] {
  const compiled = compile(source(document));
  if (compiled.ok) return ['ACCEPTED'];
  return compiled.diagnostics.map((diagnostic) => `${diagnostic.code} ${diagnostic.path}`);
}

function fieldOf(fields: readonly FormFieldState[], fieldId: string): FormFieldState {
  const found = fields.find((field) => field.fieldId === fieldId);
  if (found === undefined) throw new Error(`the derived state carries no ${fieldId}`);
  return found;
}

describe('declaration members compile to the rules written by hand', () => {
  it('compiles required: true to the field-scope required rule', () => {
    const schema = expectOk(baseDocument());
    expect(schema.rules).toContainEqual({
      ruleId: 'r_f_name_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_name',
      evaluateOn: 'client',
      messageKey: undefined,
      expr: TRUE,
    });
  });

  it('compiles required: true on an item member to the item-scope rule', () => {
    const document = baseDocument();
    document.fields[2]?.fields?.push({
      fieldId: 'f_qty',
      primitive: 'decimal',
      control: 'decimal',
      required: true,
    });
    const schema = expectOk(document);
    expect(schema.rules).toContainEqual({
      ruleId: 'r_f_qty_required',
      kind: 'required',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_qty',
      evaluateOn: 'client',
      expr: TRUE,
    });
  });

  it('compiles minimum to the inclusive validate rule', () => {
    const document = baseDocument();
    document.fields[1] = {
      ...(document.fields[1] as TestField),
      minimum: 2,
      minimumMessageKey: 'validate.low',
    };
    const schema = expectOk(document);
    expect(schema.rules).toContainEqual({
      ruleId: 'r_f_age_minimum',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_age',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.low',
      expr: {
        kind: 'or',
        args: [
          { kind: 'call', op: 'empty', args: [{ kind: 'path', path: 'f_age' }] },
          {
            kind: 'compare',
            op: '>=',
            args: [
              { kind: 'path', path: 'f_age' },
              { kind: 'literal', domain: 'integer', value: 2 },
            ],
          },
        ],
      },
    });
  });

  it('carries minItems/maxItems on the compiled field rather than a rule', () => {
    const document = baseDocument();
    document.fields = [document.fields[2] as TestField];
    const schema = expectOk(document);
    const rows = schema.fields.find((field) => field.fieldId === 'f_rows');
    expect(rows?.minItems).toBe(2);
    expect(rows?.maxItems).toBe(3);
    expect(schema.rules).toBeUndefined();
  });
});

describe('a declaration is refused at the member that cannot mean it', () => {
  it('refuses minItems on a scalar field and points at minimum', () => {
    const document = baseDocument();
    document.fields[1] = { ...(document.fields[1] as TestField), minItems: 1 };
    const compiled = compile(source(document));
    if (compiled.ok) throw new Error('the document compiled');
    const diagnostic = compiled.diagnostics.find((entry) => entry.path === '$.fields[1].minItems');
    expect(diagnostic?.detail).toContain('counts entries');
    expect(diagnostic?.detail).toContain('did you mean `minimum`');
  });

  it('refuses minimum on an array field and points at minItems', () => {
    const document = baseDocument();
    document.fields[2] = { ...(document.fields[2] as TestField), minimum: 1 };
    const compiled = compile(source(document));
    if (compiled.ok) throw new Error('the document compiled');
    const diagnostic = compiled.diagnostics.find((entry) => entry.path === '$.fields[2].minimum');
    expect(diagnostic?.detail).toContain('bounds a value');
    expect(diagnostic?.detail).toContain('minItems');
  });

  it('refuses a minimum greater than the maximum', () => {
    const document = baseDocument();
    document.fields[1] = {
      ...(document.fields[1] as TestField),
      minimum: 5,
      maximum: 2,
      minimumMessageKey: 'validate.low',
      maximumMessageKey: 'validate.high',
    };
    expect(diagnosticKeys(document)).toContain('SCHEMA_INVALID $.fields[1].minimum');
  });
});

describe('the absent, empty and in-range list are three decided counts', () => {
  const document = (): DeclarationDocument => {
    const doc = baseDocument();
    doc.fields = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        minItems: 1,
        maxItems: 2,
        fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }],
      },
    ];
    return doc;
  };

  it('blocks an absent array as zero entries, an empty array as zero, and accepts one row', () => {
    const schema = expectOk(document());
    const absent = describeFormState(schema, { values: {} });
    expect(fieldOf(absent.fields, 'f_rows').cardinality).toEqual({
      kind: 'belowMin',
      count: 0,
      minItems: 1,
    });
    expect(absent.blockers).toContainEqual({
      kind: 'cardinality',
      fieldId: 'f_rows',
      bound: 'minItems',
      count: 0,
      limit: 1,
    });

    const empty = describeFormState(schema, { values: { f_rows: [] } });
    expect(fieldOf(empty.fields, 'f_rows').cardinality).toEqual({
      kind: 'belowMin',
      count: 0,
      minItems: 1,
    });

    const one = describeFormState(schema, { values: { f_rows: [{ f_key: 'a' }] } });
    expect(fieldOf(one.fields, 'f_rows').cardinality).toEqual({
      kind: 'within',
      count: 1,
      minItems: 1,
      maxItems: 2,
    });
    expect(one.blockers).toEqual([]);
  });

  it('blocks three rows against maxItems: 2 and states the count', () => {
    const schema = expectOk(document());
    const state = describeFormState(schema, {
      values: { f_rows: [{ f_key: 'a' }, { f_key: 'b' }, { f_key: 'c' }] },
    });
    expect(fieldOf(state.fields, 'f_rows').cardinality).toEqual({
      kind: 'aboveMax',
      count: 3,
      maxItems: 2,
    });
    expect(state.blockers).toContainEqual({
      kind: 'cardinality',
      fieldId: 'f_rows',
      bound: 'maxItems',
      count: 3,
      limit: 2,
    });
  });
});

describe('the two counts are different refusals', () => {
  it('blocks one row against minItems: 2 on a field with the count stated', () => {
    const document = baseDocument();
    const rows = { ...(document.fields[2] as TestField), minItems: 2 };
    delete (rows as { maxItems?: number }).maxItems;
    document.fields[2] = rows;
    const schema = expectOk(document);
    const state = describeFormState(schema, {
      values: { f_rows: [{ f_key: 'a' }] },
    });
    expect(fieldOf(state.fields, 'f_rows').cardinality).toEqual({
      kind: 'belowMin',
      count: 1,
      minItems: 2,
    });
    expect(state.blockers).toContainEqual({
      kind: 'cardinality',
      fieldId: 'f_rows',
      bound: 'minItems',
      count: 1,
      limit: 2,
    });
    expect(state.ready).toBe(false);
  });

  it('blocks value 1 against minimum: 2 on a numeric field with the value stated', () => {
    const document = baseDocument();
    document.fields[1] = {
      ...(document.fields[1] as TestField),
      minimum: 2,
      minimumMessageKey: 'validate.low',
    };
    document.fields[2] = {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [
        { fieldId: 'f_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
      ],
    };
    const schema = expectOk(document);
    const state = describeFormState(schema, { values: { f_age: 1 } });
    const age = fieldOf(state.fields, 'f_age');
    expect(age.cardinality).toBeUndefined();
    expect(state.blockers).toContainEqual({
      kind: 'rule',
      ruleId: 'r_f_age_minimum',
      fieldId: 'f_age',
      messageKey: 'validate.low',
    });
    expect(state.blockers.some((blocker: FormBlocker) => blocker.kind === 'cardinality')).toBe(
      false,
    );
  });
});

describe('the aggregate names are untouched', () => {
  it('still compiles and evaluates min([f_a, f_b])', () => {
    const document = baseDocument();
    document.fields.push(
      { fieldId: 'f_a', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_b', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_lo', primitive: 'integer', control: 'integer' },
    );
    document.rules.push({
      ruleId: 'r_lo',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_lo',
      evaluateOn: 'client',
      expr: 'min([f_a, f_b])',
    });
    const schema = expectOk(document);
    const state = describeFormState(schema, { values: { f_a: 4, f_b: 2 } });
    expect(fieldOf(state.fields, 'f_lo').value).toEqual({ kind: 'value', value: 2 });
  });
});
