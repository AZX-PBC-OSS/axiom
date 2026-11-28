import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Validator } from '@cfworker/json-schema';
import type { OutputUnit, Schema } from '@cfworker/json-schema';
import { describe, expect, it } from 'vitest';
import { parseRestrictedJson } from '@azx-pbc/axiom-runtime';

/**
 * The closed metaschema's own admissions, read directly rather than through the compiler's
 * semantic walkers.
 *
 * Two conditions cannot be expressed as a member's own type: `suggests` belongs to a `validate`
 * rule only, and the symbolic row `current` is not a literal key. Both are structural refusals,
 * so this suite asks the published `schema.v1.json` and asserts the member the author must fix.
 */

const repoRoot = path.resolve(import.meta.dirname, '../../../..');

const validator = new Validator(
  parseRestrictedJson(
    readFileSync(path.join(repoRoot, 'spec/metaschema/schema.v1.json'), 'utf8'),
  ) as Schema,
  '2020-12',
  false,
);

type Json = Record<string, unknown>;

/** A document the metaschema accepts before one member is added. */
function baseDocument(): Json {
  return {
    schemaId: 'probe_schema_admission',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_rows',
        primitive: 'array',
        control: 'tags',
        items: { primitive: 'string' },
        rowKey: { mode: 'assigned' },
      },
    ],
    messages: { 'm.note': { en: 'Note' } },
    rules: [],
  };
}

/** A `validate` rule, the only kind that admits `suggests`. */
function validateRule(): Json {
  return {
    ruleId: 'r_note',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_note',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'm.note',
    expr: 'true',
  };
}

const ALTERNATIVE = {
  labelKey: 'm.note',
  operations: [{ kind: 'value', ref: { fieldId: 'f_note' }, value: 'true' }],
} as const;

/** Whether an error sits at one instance location, in the validator's fragment spelling. */
function refusedAt(errors: readonly OutputUnit[], location: string): boolean {
  return errors.some((error) => error.instanceLocation === location);
}

describe('the published schema contract', () => {
  it('accepts the base document before a conditional member is added', () => {
    const result = validator.validate(baseDocument());
    expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('refuses `suggests` on a rule kind that states no verdict', () => {
    const document = baseDocument();
    document['rules'] = [
      {
        ruleId: 'r_show',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_note',
        evaluateOn: 'client',
        expr: 'true',
        suggests: [ALTERNATIVE],
      },
    ];
    const result = validator.validate(document);
    expect(result.valid).toBe(false);
    expect(refusedAt(result.errors, '#/rules/0/suggests')).toBe(true);
  });

  it('accepts `suggests` on a `validate` rule', () => {
    const document = baseDocument();
    document['rules'] = [{ ...validateRule(), suggests: [ALTERNATIVE] }];
    const result = validator.validate(document);
    expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('refuses the literal string `current` where a resolved row key is required', () => {
    const document = baseDocument();
    document['rules'] = [
      {
        ...validateRule(),
        testCases: [
          {
            caseId: 'c_redacted',
            values: {},
            redacted: [{ fieldId: 'f_rows', rowKey: 'current' }],
            expected: 'PASS',
          },
        ],
      },
    ];
    const result = validator.validate(document);
    expect(result.valid).toBe(false);
    expect(refusedAt(result.errors, '#/rules/0/testCases/0/redacted/0/rowKey')).toBe(true);
  });

  it('accepts the symbolic `current` row on a suggested reference and removeRow', () => {
    const document = baseDocument();
    document['rules'] = [
      {
        ...validateRule(),
        suggests: [
          {
            labelKey: 'm.note',
            operations: [
              { kind: 'value', ref: { fieldId: 'f_rows', rowKey: 'current' }, value: 'true' },
              { kind: 'removeRow', fieldId: 'f_rows', rowKey: 'current' },
            ],
          },
        ],
      },
    ];
    const result = validator.validate(document);
    expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
    expect(result.valid).toBe(true);
  });
});
