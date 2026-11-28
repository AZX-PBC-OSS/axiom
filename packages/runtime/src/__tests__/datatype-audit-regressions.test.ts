import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import {
  canonicalHashOwned,
  canonicalizeOwned,
  createEngine,
  evaluate,
  evaluateExpr,
  isWireValue,
  parseRestrictedJson,
  SessionRefusedError,
  toAccessEntry,
  toFieldRef,
  upcastRecord,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledSchema,
  DatasetColumn,
  DurationUnit,
  EvaluationReport,
  ExpressionDeclarations,
  ExprNode,
  LookupTableDocument,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { readSealedReport } from '@azx-pbc/axiom-runtime/cache';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';

/**
 * The data-type boundary defects an adversarial audit found, one case per finding.
 *
 * Each case is written from the value the model promises and the value the runtime returns: a
 * domain change must be refused, a dataset scalar must be readable, a row key must be text the
 * restricted profile can carry, a composite address must be injective, a decimal the arithmetic
 * produces must be one it accepts, and a report payload must be a wire value. The cases live
 * beside one another because they share one subject — a value the type says the engine holds.
 */

function schemaOf(
  version: number,
  fields: readonly CompiledField[],
  rules: CompiledSchema['rules'] = [],
  messages?: CompiledSchema['messages'],
): CompiledSchema {
  return {
    schemaId: 'datatype_audit',
    schemaVersion: version,
    exprVersion: 1,
    fields,
    rules,
    ...(messages === undefined ? {} : { messages }),
  };
}

function catalogueOf(...schemas: readonly CompiledSchema[]): ReadonlyMap<number, CompiledSchema> {
  return new Map(schemas.map((schema) => [schema.schemaVersion, schema]));
}

/** One compiled expression, failing loudly when the source the case states does not compile. */
function expressionOf(source: string, declarations: ExpressionDeclarations) {
  const compiled = compileExpr(source, declarations);
  if (!compiled.ok) {
    throw new Error(`the fixture expression did not compile: ${compiled.diagnostics[0]?.detail}`);
  }
  return compiled.expression;
}

/** One hop with no upcasters: the domain is the only thing that can refuse. */
function hop(from: CompiledField, to: CompiledField, values: Record<string, unknown>) {
  return upcastRecord({
    values,
    from: 1,
    to: 2,
    catalogue: catalogueOf(schemaOf(1, [from]), schemaOf(2, [to])),
    upcasters: new Map(),
  });
}

describe('F4: an upcast refuses a quantity or duration domain change', () => {
  const quantity = (units: readonly string[], scale: number): CompiledField => ({
    fieldId: 'f_q',
    primitive: 'quantity',
    units,
    scale,
  });
  const duration = (unit: DurationUnit): CompiledField => ({
    fieldId: 'f_d',
    primitive: 'duration',
    unit,
  });
  const amount = { value: '5', unit: 'kg' };

  it('refuses a quantity unit domain change and names both domains', () => {
    const result = hop(quantity(['kg'], 2), quantity(['lb'], 2), { f_q: amount });
    expect(result).toMatchObject({ kind: 'field_unresolved', fieldId: 'f_q', from: 1, to: 2 });
    expect(result.kind === 'field_unresolved' ? result.detail : '').toContain('quantity:kg@2');
    expect(result.kind === 'field_unresolved' ? result.detail : '').toContain('quantity:lb@2');
  });

  it('refuses a quantity scale change', () => {
    expect(hop(quantity(['kg'], 2), quantity(['kg'], 0), { f_q: amount })).toMatchObject({
      kind: 'field_unresolved',
      fieldId: 'f_q',
    });
  });

  it('treats a reordered unit list as the same domain', () => {
    // `units` is a set of admitted codes; the declaration order is presentation, not value.
    expect(
      hop(quantity(['kg', 'lb'], 2), quantity(['lb', 'kg'], 2), { f_q: amount }),
    ).toMatchObject({ kind: 'upcasted', schemaVersion: 2 });
  });

  it('refuses a duration unit change', () => {
    const result = hop(duration('hours'), duration('minutes'), {
      f_d: { amount: 5, unit: 'hours' },
    });
    expect(result).toMatchObject({ kind: 'field_unresolved', fieldId: 'f_d' });
    expect(result.kind === 'field_unresolved' ? result.detail : '').toContain('duration:hours');
    expect(result.kind === 'field_unresolved' ? result.detail : '').toContain('duration:minutes');
  });

  it('refuses an item-domain change inside a scalar array', () => {
    const tags = (items: NonNullable<CompiledField['items']>): CompiledField => ({
      fieldId: 'f_tags',
      primitive: 'array',
      items,
    });
    expect(
      hop(
        tags({ primitive: 'quantity', units: ['kg'], scale: 2 }),
        tags({ primitive: 'quantity', units: ['lb'], scale: 2 }),
        {
          f_tags: [amount],
        },
      ),
    ).toMatchObject({ kind: 'field_unresolved', fieldId: 'f_tags' });
    expect(
      hop(
        tags({ primitive: 'duration', unit: 'hours' }),
        tags({ primitive: 'duration', unit: 'minutes' }),
        {
          f_tags: [{ amount: 5, unit: 'hours' }],
        },
      ),
    ).toMatchObject({ kind: 'field_unresolved', fieldId: 'f_tags' });
  });
});

describe('F10: a same-version upcast still requires the retained catalogue entry', () => {
  it('answers version_not_retained for a version the catalogue does not hold', () => {
    expect(
      upcastRecord({
        values: { a: 1 },
        from: 2,
        to: 2,
        catalogue: new Map(),
        upcasters: new Map(),
      }),
    ).toEqual({ kind: 'version_not_retained', from: 2, to: 2 });
  });

  it('answers upcasted for a retained same-version request', () => {
    const retained = catalogueOf(schemaOf(2, []));
    expect(
      upcastRecord({ values: { a: 1 }, from: 2, to: 2, catalogue: retained, upcasters: new Map() }),
    ).toEqual({ kind: 'upcasted', values: { a: 1 }, schemaVersion: 2 });
  });
});

describe('F5: quantity is a dataset scalar end to end', () => {
  const quantityField: CompiledField = {
    fieldId: 'f_q',
    primitive: 'quantity',
    control: 'quantity',
    units: ['kg'],
    scale: 2,
  };
  const amount = { value: '1.5', unit: 'kg' };

  it('resolves a lookup keyed by a quantity column', () => {
    const columns: readonly DatasetColumn[] = [
      { columnId: 'k', primitive: 'quantity', role: 'key', units: ['kg'], scale: 2 },
      { columnId: 'o', primitive: 'string', role: 'output' },
    ];
    const document: LookupTableDocument = {
      tableId: 't_q',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns,
      rows: [{ rowId: 'row_kg', key: [amount], output: { o: 'match' } }],
    };
    const store = new MemoryLookupStore([document]);
    const expression = expressionOf('lookup(t_q, [f_q]).o', {
      fields: [quantityField],
      datasets: [
        { tableId: 't_q', kind: 'lookup', binding: 'behavior', hitPolicy: 'UNIQUE', columns },
      ],
    });
    const result = evaluateExpr(expression, { values: { f_q: amount } }, { lookup: store });
    expect(result.kind).toBe('value');
    if (result.kind !== 'value') return;
    expect(result.value).toBe('match');
  });

  it('answers in_set for a quantity member instead of UNKNOWN', () => {
    const document: LookupTableDocument = {
      tableId: 't_qset',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'set',
      values: [amount],
    };
    const store = new MemoryLookupStore([document]);
    const expression = expressionOf('in_set(t_qset, f_q)', {
      fields: [quantityField],
      datasets: [{ tableId: 't_qset', kind: 'set', binding: 'behavior' }],
    });
    const result = evaluateExpr(expression, { values: { f_q: amount } }, { lookup: store });
    expect(result.kind).toBe('outcome');
    if (result.kind !== 'outcome') return;
    expect(result.outcome).toBe('PASS');
    expect(result.value).toBe(true);
  });
});

describe('F7: a row key must be well-formed UTF-16 at every door', () => {
  const lone = '\ud800';

  it('refuses an unpaired surrogate in a host-supplied reference', () => {
    expect(() => toFieldRef({ fieldId: 'f_x', rowKey: lone }, '$.redacted[0]')).toThrow(
      /unpaired surrogate/,
    );
    expect(() =>
      toAccessEntry({ fieldId: 'f_x', rowKey: lone, access: 'read_only' }, '$.access[0]'),
    ).toThrow(/unpaired surrogate/);
  });

  it('refuses an assigned manifest id that is an unpaired surrogate', () => {
    const schema = schemaOf(1, [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [{ fieldId: 'f_qty', primitive: 'integer', control: 'integer' }],
      },
    ]);
    let refused: unknown;
    try {
      createEngine(schema, {
        input: {
          values: { f_rows: [{ f_qty: 1 }] },
          overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
        },
        identity: { f_rows: [lone] },
        ports: { idFactory: () => 'x' },
      });
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(SessionRefusedError);
    expect(refused instanceof SessionRefusedError ? refused.refusal.code : undefined).toBe(
      'IDENTITY_UNSUPPORTED',
    );
  });

  it('seals a session report that its own restricted reader admits', () => {
    const schema = schemaOf(1, [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [{ fieldId: 'f_qty', primitive: 'integer', control: 'integer' }],
      },
    ]);
    const session = createEngine(schema, {
      input: {
        values: { f_rows: [{ f_qty: 1 }] },
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
      identity: { f_rows: ['row_1'] },
      ports: { idFactory: () => 'x' },
    });
    const report = session.report();
    expect(() => parseRestrictedJson(canonicalizeOwned(report))).not.toThrow();
  });
});

describe('F9: the arithmetic and parse_decimal hold one exponent budget', () => {
  function evalOf(source: string) {
    return evaluateExpr(expressionOf(source, { fields: [] }), { values: {} });
  }

  it('accepts the widest value the budget states and consumes it', () => {
    const widest = '1'.padEnd(4096, '0');
    const powered = evalOf('pow(decimal "10", 4095)');
    expect(powered.kind).toBe('value');
    if (powered.kind !== 'value') return;
    expect(powered.value).toBe(widest);
    const summed = evalOf('pow(decimal "10", 4095) + decimal "0"');
    expect(summed.kind).toBe('value');
    if (summed.kind !== 'value') return;
    expect(summed.value).toBe(widest);
    expect(evalOf(`parse_decimal("${widest}")`)).toMatchObject({ kind: 'value', value: widest });
  });

  it('refuses the value one digit past the budget on every path', () => {
    const tooWide = '1'.padEnd(4097, '0');
    const powered = evalOf('pow(decimal "10", 4096)');
    expect(powered.kind).toBe('failed');
    if (powered.kind === 'failed') expect(powered.diagnostic.code).toBe('ENGINE_ERROR');
    const summed = evalOf('pow(decimal "10", 4096) + decimal "0"');
    expect(summed.kind).toBe('failed');
    expect(evalOf(`parse_decimal("${tooWide}")`)).toMatchObject({ kind: 'value', value: null });
  });
});

describe('F1 residue: a report payload is a wire value and a bad seal is a refusal', () => {
  const literal = (domain: 'boolean' | 'integer', value: WireValue): ExprNode => ({
    kind: 'literal',
    domain,
    value,
  });

  it('seals only parameters that are wire values', () => {
    // The payload path re-reads every argument through the wire reader, so the invariant a
    // consumer relies on is checkable on the sealed report itself.
    const schema = schemaOf(
      1,
      [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      [
        {
          ruleId: 'r_gap',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_note',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'm',
          expr: literal('boolean', true),
          params: { gap: literal('integer', 2) },
        },
      ],
      { m: { en: 'gap {gap}' } },
    );
    const report = evaluate(schema, { values: { f_note: 'n' } }, {});
    const params = report.rules[0]?.params;
    expect(params).toEqual({ gap: 2 });
    for (const value of Object.values(params ?? {})) expect(isWireValue(value)).toBe(true);
    expect(readSealedReport(report).ok).toBe(true);
  });

  it('answers a tagged refusal for a body its canonical reader refuses', () => {
    const report = evaluate(
      schemaOf(
        1,
        [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
        [
          {
            ruleId: 'r_gap',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_note',
            evaluateOn: 'client',
            severity: 'block',
            messageKey: 'm',
            expr: literal('boolean', true),
            params: { gap: literal('integer', 2) },
          },
        ],
        { m: { en: 'gap {gap}' } },
      ),
      { values: { f_note: 'n' } },
      {},
    );
    const rule = report.rules[0];
    if (rule === undefined) throw new Error('the fixture produced no rule result');
    const tampered = {
      ...report,
      rules: [{ ...rule, params: { gap: -0 } }],
    };
    const body = Object.fromEntries(
      Object.entries(tampered).filter(([member]) => member !== 'reportHash'),
    );
    const sealed = { ...body, reportHash: canonicalHashOwned(body) };
    const admission = readSealedReport(sealed as unknown as EvaluationReport);
    expect(admission.ok).toBe(false);
    if (admission.ok) return;
    expect(admission.refusal.code).toBe('ENGINE_ERROR');
    expect(admission.refusal.path).toBe('$.rules[0].params.gap');
  });
});
