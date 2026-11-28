import { describe, expect, it } from 'vitest';
import { compile as compileDocument, compileExpr } from '@azx-pbc/axiom-compiler';
import { evaluate as evaluateDocument, evaluateExpr } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  EvaluationInput,
  ExpressionDeclarations,
  Outcome,
} from '@azx-pbc/axiom-runtime';

/**
 * `is_unique(xs, key)` over declared records answers the same through both doors.
 *
 * The standalone expression door (`evaluateExpr`) reads operand values and does not carry a
 * per-element member map for a literal of record fields; the document door reads the same
 * declarations through a schema. A keyed member's domain is its declared primitive, so a
 * duplicate must answer `FAIL` rather than a refusal in both.
 *
 * A document's `fieldId`s are unique across the whole schema, so three record fields cannot
 * share one `f_key` member. The document door therefore states the same three equal rows as
 * the one declared record repeated; the distinct-record spelling and its six orders are pinned
 * on the expression door (and by `test/runtime/uniqueness.test.ts`, which this change keeps).
 */

const RECORD_FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_left',
    primitive: 'record',
    fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }],
  },
  {
    fieldId: 'f_right',
    primitive: 'record',
    fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }],
  },
  {
    fieldId: 'f_third',
    primitive: 'record',
    fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }],
  },
  {
    fieldId: 'f_qtys',
    primitive: 'array',
    rowKey: { mode: 'assigned' },
    items: { primitive: 'quantity', units: ['kg', 'lb'], scale: 2 },
  },
];

/** The document door's record shape: one declared record, repeated as the same three rows. */
const DOCUMENT_RECORD_FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_row',
    primitive: 'record',
    fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }],
  },
];

/** The document door's quantity list. */
const DOCUMENT_QUANTITY_FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_qtys',
    primitive: 'array',
    rowKey: { mode: 'assigned' },
    control: 'multiselect',
    items: { primitive: 'quantity', units: ['kg', 'lb'], scale: 2 },
  },
];

const DECLARATIONS: ExpressionDeclarations = { fields: RECORD_FIELDS };

const MEMBERS = ['f_left', 'f_right', 'f_third'] as const;

type Member = (typeof MEMBERS)[number];

function valuesWithKeys(keys: Readonly<Record<Member, string>>): Readonly<Record<string, unknown>> {
  return {
    f_left: { f_key: keys.f_left },
    f_right: { f_key: keys.f_right },
    f_third: { f_key: keys.f_third },
  };
}

const SAME_KEY = valuesWithKeys({ f_left: 'A', f_right: 'A', f_third: 'A' });

function expressionOutcome(source: string, input: EvaluationInput): Outcome | 'value' | 'failed' {
  const compiled = compileExpr(source, DECLARATIONS);
  if (!compiled.ok) throw new Error(compiled.diagnostics[0]?.detail);
  const result = evaluateExpr(compiled.expression, input, {});
  return result.kind === 'outcome' ? result.outcome : result.kind;
}

/** The one document shape each document-door case evaluates. */
function documentFor(source: string, fields: readonly CompiledField[]) {
  const compiled = compileDocument(
    JSON.stringify({
      schemaId: 'unique_doors',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      messages: { 'validate.unique': { en: 'unique' } },
      rules: [
        {
          ruleId: 'r_unique',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.unique',
          expr: source,
        },
      ],
    }),
  );
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  return compiled.schema;
}

function documentOutcome(
  source: string,
  fields: readonly CompiledField[],
  values: Readonly<Record<string, unknown>>,
): { readonly status: string; readonly codes: readonly string[] } {
  const report = evaluateDocument(documentFor(source, fields), { values }, {});
  return {
    status: report.rules[0]?.status ?? 'missing',
    codes: [...new Set(report.diagnostics.map((diagnostic) => diagnostic.code))],
  };
}

function permutations<T>(items: readonly T[]): readonly (readonly T[])[] {
  if (items.length <= 1) return [[...items]];
  const orders: (readonly T[])[] = [];
  for (const [index, item] of items.entries()) {
    const rest = [...items.slice(0, index), ...items.slice(index + 1)];
    for (const tail of permutations(rest)) orders.push([item, ...tail]);
  }
  return orders;
}

describe('the keyed record form answers a duplicate through both doors', () => {
  it('answers FAIL for three equal keys through the standalone door', () => {
    // The member is declared `string`; the standalone door carries no member map, so the
    // element record's own declaration is what makes key `A` text rather than uncomparable.
    expect(
      expressionOutcome('is_unique([f_left, f_right, f_third], f_key)', { values: SAME_KEY }),
    ).toBe('FAIL');
  });

  it('answers FAIL for the same three equal keys through the document door', () => {
    expect(
      documentOutcome('is_unique([f_row, f_row, f_row], f_key)', DOCUMENT_RECORD_FIELDS, {
        f_row: { f_key: 'A' },
      }),
    ).toEqual({ status: 'FAIL', codes: [] });
  });

  it('decides one outcome for all six orders through the standalone door', () => {
    const outcomes = new Set<string>();
    for (const order of permutations(MEMBERS)) {
      const source = `is_unique([${order.join(', ')}], f_key)`;
      outcomes.add(expressionOutcome(source, { values: SAME_KEY }));
    }
    expect([...outcomes]).toEqual(['FAIL']);
  });
});

describe('a mixed measurement still refuses through both doors', () => {
  const MIXED = {
    f_qtys: [
      { value: '1', unit: 'kg' },
      { value: '1', unit: 'lb' },
    ],
  };

  it('refuses through the standalone door', () => {
    expect(expressionOutcome('is_unique(f_qtys)', { values: MIXED })).toBe('failed');
  });

  it('refuses through the document door', () => {
    expect(documentOutcome('is_unique(f_qtys)', DOCUMENT_QUANTITY_FIELDS, MIXED)).toEqual({
      status: 'UNKNOWN',
      codes: ['ENGINE_ERROR'],
    });
  });
});
