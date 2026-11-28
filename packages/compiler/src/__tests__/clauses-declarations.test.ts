import { describe, expect, it } from 'vitest';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import type { DatasetDiagnostic, SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The written contract for the closed document, the wire primitives and the rule metadata
 * (`spec/semantics/model-v1.md`, `spec/semantics/rules-v1.md`), and for the dataset document
 * (`spec/semantics/datasets-v1.md`).
 *
 * Each case names the clause it proves and states the refusal the compiler must produce, so a
 * clause cannot be satisfied by a diagnostic that happens to be adjacent.
 */

function compiled(document: unknown): CompiledSchema {
  const result = compile(JSON.stringify(document));
  if (!result.ok) {
    throw new Error(
      `the fixture did not compile: ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}`)
        .join(', ')}`,
    );
  }
  return result.schema;
}

function refusals(document: unknown): readonly SchemaDiagnostic[] {
  const result = compile(JSON.stringify(document));
  if (result.ok) throw new Error('the document compiled but the clause refuses it');
  return result.diagnostics;
}

function datasetRefusals(document: unknown): readonly DatasetDiagnostic[] {
  const result = compileDataset({ format: 'json', text: JSON.stringify(document) });
  if (result.ok) throw new Error('the dataset compiled but the clause refuses it');
  return result.diagnostics;
}

const FIELDS = [{ fieldId: 'f_note', primitive: 'string', control: 'text' }] as const;

function documentWith(extra: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  return {
    schemaId: 'clause_document',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    messages: {},
    ...extra,
  };
}

function validateRule(
  over: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> {
  return {
    ruleId: 'r_note',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_note',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'm_note',
    expr: 'true',
    ...over,
  };
}

const LOOKUP = {
  tableId: 't_band',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'lookup',
  hitPolicy: 'UNIQUE',
  columns: [
    { columnId: 'band', primitive: 'string', role: 'key' },
    { columnId: 'rate', primitive: 'decimal', role: 'output' },
  ],
  rows: [{ rowId: 'row_a', key: ['a'], output: { rate: '1.5' } }],
} as const;

describe('model clauses', () => {
  it('[MODEL-1.1.1] an unknown keyword at any depth is refused, never ignored', () => {
    const top = refusals(documentWith({ nope: true }));
    expect(top[0]?.code).toBe('SCHEMA_INVALID');
    expect(top[0]?.path).toBe('$.nope');

    const nested = refusals(documentWith({ fields: [{ ...FIELDS[0], nope: true }] }));
    expect(nested[0]?.code).toBe('SCHEMA_INVALID');
    expect(nested[0]?.path).toBe('$.fields[0].nope');
  });

  it('[MODEL-1.1.3] exprVersion is 1, and schemaVersion is a positive integer', () => {
    const version = refusals(documentWith({ exprVersion: 2 }));
    expect(version[0]?.code).toBe('SCHEMA_INVALID');
    expect(version[0]?.path).toBe('$.exprVersion');

    const zero = refusals(documentWith({ schemaVersion: 0 }));
    expect(zero[0]?.code).toBe('SCHEMA_INVALID');
    expect(zero[0]?.path).toBe('$.schemaVersion');
  });

  it('[MODEL-1.1.4] a document declares at least one field, and fieldId is unique at every depth', () => {
    const empty = refusals(documentWith({ fields: [] }));
    expect(empty[0]?.code).toBe('SCHEMA_INVALID');
    expect(empty[0]?.path).toBe('$.fields');

    const duplicate = refusals(documentWith({ fields: [FIELDS[0], FIELDS[0]] }));
    expect(duplicate[0]?.code).toBe('DUPLICATE_IDENTIFIER');
    expect(duplicate[0]?.path).toBe('$.fields[1].fieldId');

    const nested = refusals(
      documentWith({
        fields: [
          {
            fieldId: 'f_outer',
            primitive: 'record',
            fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
          },
          FIELDS[0],
        ],
      }),
    );
    expect(nested[0]?.code).toBe('DUPLICATE_IDENTIFIER');
    expect(nested[0]?.path).toBe('$.fields[1].fieldId');
  });

  it('[MODEL-1.1.6] locales and defaultLocale are a pair, and every message states every locale', () => {
    const missingDefault = refusals(documentWith({ locales: ['en', 'mi'] }));
    expect(missingDefault[0]?.code).toBe('SCHEMA_INVALID');
    expect(missingDefault[0]?.path).toBe('$');

    const notAMember = refusals(documentWith({ locales: ['en'], defaultLocale: 'mi' }));
    expect(notAMember[0]?.code).toBe('MESSAGE_LOCALE');
    expect(notAMember[0]?.path).toBe('$.defaultLocale');

    const mismatch = refusals(
      documentWith({
        locales: ['en'],
        defaultLocale: 'en',
        messages: { m_note: { mi: 'Kia ora' } },
      }),
    );
    expect(mismatch.map((entry) => entry.code)).toEqual(['MESSAGE_LOCALE', 'MESSAGE_LOCALE']);
    expect(mismatch[0]?.path).toBe('$.messages.m_note');
    expect(mismatch[1]?.path).toBe('$.messages.m_note.mi');
  });

  it('[MODEL-2.1.12] no JSON float appears in a canonical document', () => {
    const float = refusals(documentWith({ rules: [validateRule({ expr: 1.5 })] }));
    expect(float[0]?.code).toBe('JSON_INGEST_ERROR');
    expect(float[0]?.detail).toContain('not a canonical JSON integer');
  });

  it('[MODEL-2.1.14] a scalar array’s items admit a scalar primitive, never a record', () => {
    const recordItems = refusals(
      documentWith({
        fields: [
          {
            fieldId: 'f_list',
            primitive: 'array',
            control: 'multiselect',
            items: { primitive: 'record' },
          },
        ],
      }),
    );
    expect(recordItems.some((entry) => entry.code === 'SCHEMA_INVALID')).toBe(true);
    // The oneOf branch that admits a record array is the other shape; the scalar-array branch
    // names the item primitive it refuses.
    expect(
      recordItems.some(
        (entry) =>
          entry.path === '$.fields[0].items.primitive' && entry.detail.includes('`record`'),
      ),
    ).toBe(true);
  });
});

describe('rules clauses', () => {
  it('[RULES-1.1.2] ruleId is unique within a schema', () => {
    const duplicate = refusals(
      documentWith({
        messages: { m_note: { en: 'ok' } },
        rules: [validateRule(), validateRule()],
      }),
    );
    expect(duplicate[0]?.code).toBe('DUPLICATE_IDENTIFIER');
    expect(duplicate[0]?.path).toBe('$.rules[1].ruleId');
    expect(duplicate[0]?.detail).toContain('r_note');
  });

  it('[RULES-1.1.3] kind is exactly the eight declared rule kinds', () => {
    const unknown = refusals(documentWith({ rules: [validateRule({ kind: 'nope' })] }));
    expect(unknown[0]?.code).toBe('SCHEMA_INVALID');
    expect(unknown[0]?.path).toBe('$.rules[0].kind');
    for (const kind of [
      'validate',
      'visible',
      'required',
      'enabled',
      'compute',
      'defaultCompute',
      'gate',
      'screen',
    ]) {
      expect(unknown[0]?.detail).toContain(`\`${kind}\``);
    }
  });

  it('[RULES-1.1.4] a visible rule’s fieldIds are a non-empty, duplicate-free list', () => {
    const duplicate = refusals(
      documentWith({
        fields: [FIELDS[0], { fieldId: 'f_other', primitive: 'string', control: 'text' }],
        rules: [
          {
            ruleId: 'r_visible',
            kind: 'visible',
            scope: 'record',
            fieldIds: ['f_note', 'f_note'],
            evaluateOn: 'client',
            expr: 'true',
          },
        ],
      }),
    );
    expect(duplicate[0]?.code).toBe('SCHEMA_INVALID');
    expect(duplicate[0]?.path).toBe('$.rules[0].fieldIds');

    const bothTargets = refusals(
      documentWith({
        rules: [
          {
            ruleId: 'r_visible',
            kind: 'visible',
            scope: 'record',
            fieldId: 'f_note',
            fieldIds: ['f_note'],
            evaluateOn: 'client',
            expr: 'true',
          },
        ],
      }),
    );
    expect(bothTargets[0]?.code).toBe('SCHEMA_INVALID');
    expect(bothTargets[0]?.path).toBe('$.rules[0]');
  });

  it('[RULES-5.1.1] the compiler emits fieldIds in code-point order, so target order is not behaviour', () => {
    const fields = [
      FIELDS[0],
      { fieldId: 'f_alpha', primitive: 'string', control: 'text' },
    ] as const;
    const rule = (fieldIds: readonly string[]): Readonly<Record<string, unknown>> => ({
      ruleId: 'r_visible',
      kind: 'visible',
      scope: 'record',
      fieldIds,
      evaluateOn: 'client',
      expr: 'true',
    });
    const ascending = compiled(documentWith({ fields, rules: [rule(['f_alpha', 'f_note'])] }));
    const descending = compiled(documentWith({ fields, rules: [rule(['f_note', 'f_alpha'])] }));
    const fieldIdsOf = (schema: CompiledSchema): readonly string[] | undefined => {
      const entry = schema.rules?.[0];
      return entry?.kind === 'visible' ? entry.fieldIds : undefined;
    };
    expect(fieldIdsOf(ascending)).toEqual(['f_alpha', 'f_note']);
    expect(fieldIdsOf(descending)).toEqual(['f_alpha', 'f_note']);
  });

  it('[RULES-1.1.8] a messageKey that resolves to no declared message is a compile error', () => {
    const unresolved = refusals(
      documentWith({ messages: {}, rules: [validateRule({ messageKey: 'missing' })] }),
    );
    expect(unresolved[0]?.code).toBe('UNRESOLVED_MESSAGE_KEY');
    expect(unresolved[0]?.path).toBe('$.rules[0].messageKey');
    expect(unresolved[0]?.detail).toContain('missing');
  });
});

describe('dataset clauses', () => {
  it('[DATA-1.1.3] a dataset document is closed', () => {
    const unknown = datasetRefusals({ ...LOOKUP, nope: true });
    expect(unknown[0]?.code).toBe('DATASET_INVALID');
    expect(unknown[0]?.path).toBe('$.nope');
  });

  it('[DATA-1.2.1] a set declares values and no rows, and a lookup declares rows and no values', () => {
    const set = compileDataset({
      format: 'json',
      text: JSON.stringify({
        tableId: 't_set',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
        values: ['a', 'b'],
      }),
    });
    expect(set.ok).toBe(true);

    const setWithRows = datasetRefusals({ ...LOOKUP, kind: 'set' });
    expect(setWithRows.map((entry) => entry.code)).toContain('DATASET_INVALID');
    expect(setWithRows.some((entry) => entry.path === '$.rows')).toBe(true);

    const badKind = datasetRefusals({ ...LOOKUP, kind: 'nope' });
    expect(badKind[0]?.code).toBe('DATASET_INVALID');
    expect(badKind[0]?.path).toBe('$.kind');
  });

  it('[DATA-1.2.2] columns are scalar, and role is exactly key or output', () => {
    const recordColumn = datasetRefusals({
      ...LOOKUP,
      columns: [{ columnId: 'band', primitive: 'record', role: 'key' }],
    });
    expect(recordColumn[0]?.code).toBe('DATASET_INVALID');
    expect(recordColumn[0]?.path).toBe('$.columns[0].primitive');

    const badRole = datasetRefusals({
      ...LOOKUP,
      columns: [{ columnId: 'band', primitive: 'string', role: 'nope' }],
    });
    expect(badRole[0]?.code).toBe('DATASET_INVALID');
    expect(badRole[0]?.path).toBe('$.columns[0].role');
  });

  it('[DATA-1.2.3] a row key states one value per key column, in declaration order', () => {
    const arity = datasetRefusals({
      ...LOOKUP,
      rows: [{ rowId: 'row_a', key: ['a', 'b'], output: { rate: '1.5' } }],
    });
    expect(arity[0]?.code).toBe('INVALID_ROW');
    expect(arity[0]?.path).toBe('$.rows[0].key');
    expect(arity[0]?.detail).toContain('one value per key column');
  });

  it('[DATA-2.1.1] binding is behavior or data', () => {
    const badBinding = datasetRefusals({ ...LOOKUP, binding: 'nope' });
    expect(badBinding[0]?.code).toBe('DATASET_INVALID');
    expect(badBinding[0]?.path).toBe('$.binding');
  });

  it('[DATA-2.1.2] a behavior table carries no effective range, and a data table declares one', () => {
    const windowed = datasetRefusals({
      ...LOOKUP,
      effectiveFrom: '2026-01-01',
      effectiveTo: '2026-02-01',
    });
    expect(windowed.map((entry) => entry.path)).toEqual(
      expect.arrayContaining(['$.effectiveFrom', '$.effectiveTo']),
    );

    const dataless = datasetRefusals({ ...LOOKUP, binding: 'data' });
    expect(dataless.map((entry) => entry.path)).toEqual(['$', '$']);
    expect(dataless.map((entry) => entry.detail)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('effectiveFrom'),
        expect.stringContaining('effectiveTo'),
      ]),
    );
  });

  it('[DATA-1.2.4] a lookup row declares its output, because a lookup row states no outcome', () => {
    const missing = datasetRefusals({
      ...LOOKUP,
      rows: [{ rowId: 'row_a', key: ['a'] }],
    });
    expect(missing[0]?.code).toBe('DATASET_INVALID');
    expect(missing[0]?.path).toBe('$.rows[0]');
    expect(missing[0]?.detail).toContain('output');
  });

  it('[DATA-3.1.5] COLLECT declares a collectLimit', () => {
    const missing = datasetRefusals({
      ...LOOKUP,
      kind: 'decision_table',
      hitPolicy: 'COLLECT',
      rows: [{ rowId: 'row_a', key: ['a'], outcome: 'PASS', output: { rate: '1.5' } }],
    });
    expect(missing.some((entry) => entry.path === '$')).toBe(true);
    expect(missing.some((entry) => entry.detail.includes('collectLimit'))).toBe(true);
  });
});
