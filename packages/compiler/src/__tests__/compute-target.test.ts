import { describe, expect, it } from 'vitest';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import type { CompiledDatasetDeclaration, SchemaDiagnostic } from '@azx-pbc/axiom-compiler';

/**
 * `compute` and `defaultCompute` target typing: the value a writer
 * produces reaches the field with no conversion, so an expression of another primitive is a
 * compile-time refusal rather than a value the host has to coerce or reject.
 */

const FIELDS = [
  { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
  { fieldId: 'f_amount_copy', primitive: 'decimal', control: 'decimal' },
  { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_count_copy', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_note', primitive: 'string', control: 'text' },
  { fieldId: 'f_note_copy', primitive: 'string', control: 'text' },
  { fieldId: 'f_today', primitive: 'date', control: 'date' },
  { fieldId: 'f_tomorrow', primitive: 'date', control: 'date' },
  { fieldId: 'f_price', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
  { fieldId: 'f_price_copy', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
  {
    fieldId: 'f_record',
    primitive: 'record',
    fields: [{ fieldId: 'f_nested_amount', primitive: 'decimal', control: 'decimal' }],
  },
  {
    fieldId: 'f_other_record',
    primitive: 'record',
    fields: [{ fieldId: 'f_nested_note', primitive: 'string', control: 'text' }],
  },
  {
    fieldId: 'f_lines',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_line_code' },
    fields: [{ fieldId: 'f_line_code', primitive: 'string', control: 'text' }],
  },
  {
    fieldId: 'f_lines_other',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_other_code' },
    fields: [{ fieldId: 'f_other_code', primitive: 'string', control: 'text' }],
  },
  {
    fieldId: 'f_scores',
    primitive: 'array',
    control: 'tags',
    items: { primitive: 'decimal' },
    rowKey: { mode: 'assigned' },
  },
  {
    fieldId: 'f_scores_other',
    primitive: 'array',
    control: 'tags',
    items: { primitive: 'decimal' },
    rowKey: { mode: 'assigned' },
  },
  {
    fieldId: 'f_names',
    primitive: 'array',
    control: 'tags',
    items: { primitive: 'string' },
    rowKey: { mode: 'assigned' },
  },
  { fieldId: 'f_nzd', primitive: 'money', currency: 'NZD', scale: 2, control: 'money' },
  { fieldId: 'f_aud0', primitive: 'money', currency: 'AUD', scale: 0, control: 'money' },
  {
    fieldId: 'f_kg',
    primitive: 'quantity',
    units: ['kg'],
    scale: 2,
    control: 'quantity',
  },
  { fieldId: 'f_lb', primitive: 'quantity', units: ['lb'], scale: 0, control: 'quantity' },
  {
    fieldId: 'f_kg0',
    primitive: 'quantity',
    units: ['kg'],
    scale: 0,
    control: 'quantity',
  },
  { fieldId: 'f_hours', primitive: 'duration', unit: 'hours', control: 'duration' },
  { fieldId: 'f_minutes', primitive: 'duration', control: 'duration' },
] as const;

function document(
  fieldId: string,
  expr: string,
  kind: 'compute' | 'defaultCompute' = 'compute',
  scope: 'field' | 'array' = 'field',
): string {
  return JSON.stringify({
    schemaId: 'compute_target',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    rules: [
      {
        ruleId: 'r_computed',
        kind,
        scope,
        fieldId,
        evaluateOn: 'client',
        expr,
        ...(kind === 'defaultCompute' ? { overrideFieldId: 'f_note_copy' } : {}),
      },
    ],
  });
}

function diagnostics(
  fieldId: string,
  expr: string,
  kind?: 'compute' | 'defaultCompute',
  scope?: 'field' | 'array',
): readonly SchemaDiagnostic[] {
  const result = compile(document(fieldId, expr, kind, scope));
  return result.ok ? [] : result.diagnostics;
}

function refusal(
  fieldId: string,
  expr: string,
  kind?: 'compute' | 'defaultCompute',
): SchemaDiagnostic {
  const found = diagnostics(fieldId, expr, kind);
  if (found.length === 0) throw new Error(`\`${expr}\` into ${fieldId} was accepted`);
  return found[0] as SchemaDiagnostic;
}

describe('a written value must produce the target field', () => {
  it.each([
    ['f_amount', 'f_amount_copy'],
    ['f_count', 'f_count_copy'],
    ['f_note', 'f_note_copy'],
    ['f_today', 'f_tomorrow'],
    ['f_price', 'f_price_copy'],
  ])('%s accepts a %s value', (target, source) => {
    expect(diagnostics(target, source)).toEqual([]);
  });

  it.each([
    ['f_amount', 'f_note'],
    ['f_count', 'f_amount'],
    ['f_note', 'f_count'],
    ['f_today', 'f_today'],
    ['f_price', 'f_amount'],
    ['f_record', 'f_note'],
    ['f_other_record', 'f_record'],
    ['f_lines', 'f_note'],
    // The target declares one item member, so a container whose rows carry another is a
    // value the wire reader would refuse rather than a value this field can hold.
    ['f_lines', 'f_lines_other'],
  ])('%s refuses a %s expression', (target, source) => {
    // `f_today` is the one cycle in the table: a writer may not read the field it writes,
    // so its refusal is the dependency check rather than this one.
    const found = diagnostics(target, source);
    expect(found.length).toBeGreaterThan(0);
    if (target === 'f_today') expect(found[0]?.code).toBe('CYCLE_DETECTED');
    else expect(found[0]?.code).toBe('TYPE_MISMATCH');
  });

  it('names the expected primitive, so a repair loop can act on it', () => {
    const refused = refusal('f_amount', 'f_note');
    expect(refused.path).toBe('$.rules[0].expr');
    expect(refused.expected).toBe('decimal');
    expect(refused.detail).toContain('f_amount');
    expect(refused.detail).toContain('whose primitive is decimal');
    expect(refused.detail).toContain('produces string');
  });

  it('refuses an integer where a decimal is declared, because no conversion runs', () => {
    expect(refusal('f_amount', 'f_count').expected).toBe('decimal');
    expect(refusal('f_amount', '1').expected).toBe('decimal');
  });

  it('accepts a value a built-in produces in the target domain', () => {
    expect(diagnostics('f_amount', 'to_decimal(f_count)')).toEqual([]);
    expect(diagnostics('f_price', 'f_price_copy + f_price_copy')).toEqual([]);
    expect(diagnostics('f_today', 'add_days(f_tomorrow, 1)')).toEqual([]);
    expect(diagnostics('f_note', 'upper(f_note_copy)')).toEqual([]);
  });

  it('accepts the empty value of every domain', () => {
    for (const fieldId of [
      'f_amount',
      'f_count',
      'f_note',
      'f_today',
      'f_price',
      'f_record',
      'f_lines',
    ]) {
      expect(diagnostics(fieldId, 'null'), fieldId).toEqual([]);
    }
    expect(diagnostics('f_lines', '[]')).toEqual([]);
  });

  it('checks a scalar array writer against its item domain', () => {
    expect(diagnostics('f_scores', 'f_scores_other')).toEqual([]);
    expect(diagnostics('f_scores', '[]')).toEqual([]);
    expect(diagnostics('f_scores', 'f_names').map((entry) => entry.code)).toEqual([
      'TYPE_MISMATCH',
    ]);
  });

  it.each([
    'context.entries',
    'if(true, context.entries, f_scores_other)',
    'context.entries ?? f_scores_other',
  ])('refuses an open array whose item domain the target cannot rely on: %s', (expr) => {
    const source = JSON.parse(document('f_scores', expr)) as Record<string, unknown>;
    source['context'] = {
      roots: [{ path: 'context.entries', primitive: 'array' }],
    };
    const result = compile(JSON.stringify(source));
    expect(result.ok ? [] : result.diagnostics.map((entry) => entry.code)).toEqual([
      'TYPE_MISMATCH',
    ]);
  });

  it.each(['context.entry', 'context.entry ?? f_other_record'])(
    'refuses an open record whose members the target cannot rely on: %s',
    (expr) => {
      const source = JSON.parse(document('f_record', expr)) as Record<string, unknown>;
      source['context'] = {
        roots: [{ path: 'context.entry', primitive: 'record' }],
      };
      const result = compile(JSON.stringify(source));
      expect(result.ok ? [] : result.diagnostics.map((entry) => entry.code)).toEqual([
        'TYPE_MISMATCH',
      ]);
    },
  );

  it('checks a computed default exactly as a computed value', () => {
    const refused = refusal('f_amount', 'f_note', 'defaultCompute');
    expect(refused.code).toBe('TYPE_MISMATCH');
    expect(refused.expected).toBe('decimal');
  });

  it('checks an array-scope writer, whose fieldId names the container it computes', () => {
    // /: an `array`-scope rule is about the container as a
    // whole, so its value is that field's value and governs it exactly as
    // it governs a `field`-scope writer.
    const refused = diagnostics('f_lines', 'f_note', 'compute', 'array');
    expect(refused.map((entry) => entry.code)).toEqual(['TYPE_MISMATCH']);
    expect(refused[0]?.path).toBe('$.rules[0].expr');
    expect(refused[0]?.expected).toBe('array');
    expect(refused[0]?.detail).toContain('produces string');
  });

  it('checks an array-scope computed default as well', () => {
    expect(
      diagnostics('f_lines', 'f_note', 'defaultCompute', 'array').map((entry) => entry.code),
    ).toEqual(['TYPE_MISMATCH']);
  });

  it('admits the empty value of an array-scope writer', () => {
    expect(diagnostics('f_lines', '[]', 'compute', 'array')).toEqual([]);
    expect(diagnostics('f_lines', 'null', 'compute', 'array')).toEqual([]);
  });

  it('reports an undeclared target once, as the identifier it does not resolve', () => {
    const found = diagnostics('f_missing', 'f_amount');
    expect(found.map((entry) => entry.code)).toEqual(['UNKNOWN_IDENTIFIER']);
  });
});

/**
 * A published lookup whose `price` output column is `money` with no declared currency or scale.
 *
 * A lookup column is the one money source an artifact declares without a spelling: the store
 * hands back the value's own `{minor,currency,scale}`. A writer into a pinned field must still
 * compile, because the runtime decides the value and refuses only a real mismatch.
 */
function unpinnedPriceTable(): CompiledDatasetDeclaration {
  const result = compileDataset({
    format: 'json',
    text: JSON.stringify({
      tableId: 't_rate',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'item', primitive: 'string', role: 'key' },
        { columnId: 'price', primitive: 'money', role: 'output' },
      ],
      rows: [
        {
          rowId: 'r_one',
          key: ['a'],
          output: { price: { minor: '100', currency: 'AUD', scale: 2 } },
        },
      ],
    }),
  });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.dataset.declaration;
}

/** A document whose one writer reads the unpinned lookup column into `fieldId`. */
function lookupDocument(fieldId: string): string {
  return JSON.stringify({
    schemaId: 'compute_target',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    datasets: [{ tableId: 't_rate', tableVersion: 1 }],
    rules: [
      {
        ruleId: 'r_computed',
        kind: 'compute',
        scope: 'field',
        fieldId,
        evaluateOn: 'client',
        expr: 'lookup(t_rate, [f_note]).price',
      },
    ],
  });
}

describe('a writer must produce the target value domain, not only its primitive', () => {
  it.each([
    {
      label: 'a different currency',
      target: 'f_price',
      source: 'f_nzd',
      targetDomain: 'money<AUD, 2>',
      sourceDomain: 'money<NZD, 2>',
    },
    {
      label: 'a different money scale',
      target: 'f_price',
      source: 'f_aud0',
      targetDomain: 'money<AUD, 2>',
      sourceDomain: 'money<AUD, 0>',
    },
    {
      label: 'a disjoint quantity unit',
      target: 'f_kg',
      source: 'f_lb',
      targetDomain: 'quantity<kg, 2>',
      sourceDomain: 'quantity<lb, 0>',
    },
    {
      label: 'a different duration unit',
      target: 'f_hours',
      source: 'f_minutes',
      targetDomain: 'duration<hours>',
      sourceDomain: 'duration<minutes>',
    },
  ])('refuses $label and names both domains', ({ target, source, targetDomain, sourceDomain }) => {
    const refused = refusal(target, source);
    expect(refused.code).toBe('TYPE_MISMATCH');
    expect(refused.path).toBe('$.rules[0].expr');
    expect(refused.detail).toContain(`whose domain is ${targetDomain}`);
    expect(refused.detail).toContain(`produces ${sourceDomain}`);
  });

  it('leaves two quantity scales to the runtime, because a scale does not prove the digits', () => {
    // `unifyQuantity` keeps an unpinned scale when two declarations state different ones: a
    // quantity is exact decimal text, so a declaration's scale does not prove a value's digits
    // exceed the other declaration's limit. The wire reader refuses an overflowing value at the
    // write boundary, where the digits are known.
    expect(diagnostics('f_kg', 'f_kg0')).toEqual([]);
  });

  it('accepts an unpinned lookup output, whose value the runtime decides', () => {
    const result = compile(lookupDocument('f_price'), { datasets: [unpinnedPriceTable()] });
    expect(result.ok, result.ok ? '' : JSON.stringify(result.diagnostics)).toBe(true);
  });
});
