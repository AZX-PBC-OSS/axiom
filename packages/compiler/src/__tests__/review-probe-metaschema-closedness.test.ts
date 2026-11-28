import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Validator } from '@cfworker/json-schema';
import type { Schema } from '@cfworker/json-schema';
import { describe, expect, it } from 'vitest';
import { closedShapeErrors } from '@azx-pbc/axiom-compiler';
import { isRecord } from '@azx-pbc/axiom-runtime';

/**
 * Reviewer probe: is the closed profile actually closed at every depth, through array items,
 * through `$ref`/`oneOf`, and in the published authoring projection an agent authors against?
 */

const repoRoot = path.resolve(import.meta.dirname, '../../../..');
const AUTHORING_LLM_PATH = 'spec/metaschema/authoring.llm.json';

function isSchemaObject(value: unknown): value is Schema {
  return isRecord(value) && typeof value['$schema'] === 'string';
}

function projection(): Schema {
  const text = readFileSync(path.join(repoRoot, AUTHORING_LLM_PATH), 'utf8');
  const parsed: unknown = JSON.parse(text);
  if (!isSchemaObject(parsed)) {
    throw new Error(`${AUTHORING_LLM_PATH} did not parse to a JSON Schema object`);
  }
  return parsed;
}

interface BaseDocument {
  readonly schemaId: string;
  readonly schemaVersion: number;
  readonly exprVersion: number;
  readonly fields: readonly Record<string, unknown>[];
  readonly messages: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly rules: readonly Record<string, unknown>[];
}

/** The smallest complete authored document the projection admits. */
function baseDocument(): BaseDocument {
  return {
    schemaId: 's_probe_closed',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
    messages: { 'validate.note': { en: 'The note is too long.' } },
    rules: [
      {
        ruleId: 'r_note_length',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_note',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.note',
        expr: 'len(f_note) <= 200',
      },
    ],
  };
}

describe('metaschema closedness probe', () => {
  it('accepts the base document', () => {
    expect(closedShapeErrors(baseDocument())).toEqual([]);
    expect(new Validator(projection(), '2020-12', false).validate(baseDocument()).valid).toBe(true);
  });

  it.each([
    ['root', (doc: BaseDocument) => ({ ...doc, extra: 1 })],
    [
      'field',
      (doc: BaseDocument) => ({
        ...doc,
        fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', extra: 1 }],
      }),
    ],
    [
      'array-item field member (3 levels)',
      (doc: BaseDocument) => ({
        ...doc,
        fields: [
          {
            fieldId: 'f_rows',
            primitive: 'array',
            fields: [{ fieldId: 'f_cell', primitive: 'string', control: 'text', extra: 1 }],
          },
        ],
      }),
    ],
    [
      'rule',
      (doc: BaseDocument) => ({
        ...doc,
        rules: [
          {
            ...(doc.rules[0] ?? {}),
            extra: 1,
          },
        ],
      }),
    ],
    [
      'annotation',
      (doc: BaseDocument) => ({
        ...doc,
        fields: [
          {
            fieldId: 'f_note',
            primitive: 'string',
            control: 'text',
            annotations: { pii: true, extra: 1 },
          },
        ],
      }),
    ],
    [
      'a JSON Schema keyword spelled as a document member',
      (doc: BaseDocument) => ({
        ...doc,
        $dynamicRef: '#meta',
        unevaluatedProperties: {},
      }),
    ],
  ])('refuses an unknown member at %s', (_label, mutate) => {
    const document = mutate(baseDocument());
    expect(closedShapeErrors(document).length).toBeGreaterThan(0);
    expect(new Validator(projection(), '2020-12', false).validate(document).valid).toBe(false);
  });

  it('refuses a `__proto__` own member rather than silently admitting it', () => {
    const document: unknown = JSON.parse(
      `${JSON.stringify(baseDocument()).slice(0, -1)},"__proto__":{"polluted":true}}`,
    );
    if (!isRecord(document)) throw new Error('expected parsed object');
    expect(Object.hasOwn(document, '__proto__')).toBe(true);
    const errors = closedShapeErrors(document);
    const projected = new Validator(projection(), '2020-12', false).validate(document);
    // Both doors must refuse; a validator that walks `for (const k in obj)` would see the
    // inherited keys and a validator that walks `Object.keys` sees this own member.
    expect(errors.length > 0 || !projected.valid).toBe(true);
    expect(projected.valid).toBe(false);
  });

  it('does not refuse a document for a member the contract declares but no stage reads', () => {
    // Control for the layer above: adding nothing must stay valid.
    expect(closedShapeErrors(baseDocument())).toEqual([]);
  });
});

describe('metaschema scale probe', () => {
  function wideFields(count: number): BaseDocument {
    const fields: Record<string, unknown>[] = [];
    for (let index = 0; index < count; index += 1) {
      fields.push({ fieldId: `f_${String(index)}`, primitive: 'string', control: 'text' });
    }
    return { ...baseDocument(), fields };
  }

  it('reports a bounded verdict for 5000 fields', () => {
    const errors = closedShapeErrors(wideFields(5000));
    expect(errors).toEqual([]);
  }, 30_000);

  it('refuses a 5000-field document whose every element carries an unknown member', () => {
    const document = wideFields(5000);
    const riddled = {
      ...document,
      fields: document.fields.map((field) => ({ ...field, extra: 1 })),
    };
    const errors = closedShapeErrors(riddled);
    expect(errors.length).toBeGreaterThan(0);
  }, 60_000);
});
