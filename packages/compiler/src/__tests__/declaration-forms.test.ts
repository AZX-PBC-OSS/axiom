import { describe, expect, it } from 'vitest';
import { canonicalizeRestricted, describeFormState } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, FormFieldState } from '@azx-pbc/axiom-runtime';
import { compile } from '@azx-pbc/axiom-compiler';

/**
 * The declared and written forms of one requirement are one behaviour.
 *
 * Each case compiles two documents that differ only in *how* the requirement is stated — a
 * field declaration, or the rule an author writes by hand — and compares the reports the
 * runtime produces for the same record. The ids are deterministic, so "same bytes" is a
 * checkable claim rather than a similarity.
 */

interface Field {
  fieldId: string;
  primitive: string;
  control?: string;
  rowKey?: { mode: 'natural' | 'assigned'; fieldId?: string };
  items?: { primitive: string };
  fields?: Field[];
  minimum?: number;
  maximum?: number;
  minimumMessageKey?: string;
  maximumMessageKey?: string;
  minLengthMessageKey?: string;
  maxLengthMessageKey?: string;
  minItems?: number;
  maxItems?: number;
  visibleWhen?: string;
  requiredWhen?: string;
  required?: boolean;
  requiredMessageKey?: string;
  minLength?: number;
  maxLength?: number;
}

interface Rule {
  ruleId: string;
  kind: string;
  scope: string;
  fieldId?: string;
  targetFieldId?: string;
  severity?: string;
  messageKey?: string;
  evaluateOn: string;
  expr: unknown;
  gate?: unknown;
}

interface Doc {
  schemaId: string;
  schemaVersion: number;
  exprVersion: number;
  fields: Field[];
  messages: Record<string, Record<string, string>>;
  rules?: Rule[];
  primaryGateId?: string;
  layout?: readonly unknown[];
}

function source(doc: Doc): string {
  return `${JSON.stringify(doc, null, 2)}\n`;
}

function compileOk(doc: Doc): CompiledSchema {
  const result = compile(source(doc));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.schema;
}

function reportOf(schema: CompiledSchema, values: Readonly<Record<string, unknown>>): string {
  return canonicalizeRestricted(describeFormState(schema, { values }).report);
}

function fieldOf(fields: readonly FormFieldState[], fieldId: string): FormFieldState {
  const found = fields.find((field) => field.fieldId === fieldId);
  if (found === undefined) throw new Error(`the derived state carries no ${fieldId}`);
  return found;
}

const PET_FIELDS: Field[] = [
  { fieldId: 'f_has_pet', primitive: 'boolean', control: 'switch' },
  {
    fieldId: 'f_pet_kinds',
    primitive: 'array',
    control: 'multiselect',
    rowKey: { mode: 'assigned' },
    items: { primitive: 'string' },
  },
  {
    fieldId: 'f_pet_other',
    primitive: 'string',
    control: 'text',
    visibleWhen: 'f_has_pet == true and "other" in f_pet_kinds',
    requiredWhen: 'f_has_pet == true and "other" in f_pet_kinds',
    requiredMessageKey: 'm.other',
  },
];

const PET_MESSAGES = {
  'm.other': { en: 'Name the other pet.' },
  'gate.pet': { en: 'Finish the pet details.' },
  'gate.item.pet': { en: 'The other pet needs a name.' },
};

const PET_VALUES = {
  f_has_pet: true,
  f_pet_kinds: ['dog', 'other'],
  f_pet_other: null,
};

/**
 * The same document with the declarations replaced by the rules they mean. The predicates are
 * authored text in both forms, so the compiler's expression stage is the same one.
 */
function writtenPetDoc(): Doc {
  return {
    schemaId: 'declared_pet',
    schemaVersion: 1,
    exprVersion: 1,
    fields: PET_FIELDS.map(
      ({ visibleWhen: _v, requiredWhen: _r, requiredMessageKey: _m, ...field }) => field,
    ),
    messages: PET_MESSAGES,
    rules: [
      {
        ruleId: 'r_f_pet_other_visible',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_pet_other',
        evaluateOn: 'client',
        expr: 'f_has_pet == true and "other" in f_pet_kinds',
      },
      {
        ruleId: 'r_f_pet_other_required',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_pet_other',
        evaluateOn: 'client',
        messageKey: 'm.other',
        expr: 'f_has_pet == true and "other" in f_pet_kinds',
      },
    ],
  };
}

function declaredPetDoc(): Doc {
  return {
    schemaId: 'declared_pet',
    schemaVersion: 1,
    exprVersion: 1,
    fields: PET_FIELDS,
    messages: PET_MESSAGES,
  };
}

describe('visibleWhen and requiredWhen are the rules an author writes', () => {
  it('produces byte-identical reports for the same record', () => {
    const declared = compileOk(declaredPetDoc());
    const written = compileOk(writtenPetDoc());
    expect(reportOf(declared, PET_VALUES)).toBe(reportOf(written, PET_VALUES));
  });

  it('reveals and requires the same field in the derived state', () => {
    const declared = describeFormState(compileOk(declaredPetDoc()), { values: PET_VALUES });
    const written = describeFormState(compileOk(writtenPetDoc()), { values: PET_VALUES });
    const other = fieldOf(declared.fields, 'f_pet_other');
    expect(other.visible).toBe(true);
    expect(other.required).toBe(true);
    expect(other.missingRequired).toBe('missing');
    expect(declared.blockers).toEqual([
      { kind: 'required', fieldId: 'f_pet_other', messageKey: 'm.other' },
    ]);
    expect(declared.blockers).toEqual(written.blockers);
  });

  it('hides and does not require the field when the predicate is false', () => {
    const state = describeFormState(compileOk(declaredPetDoc()), {
      values: { f_has_pet: true, f_pet_kinds: ['dog'] },
    });
    const other = fieldOf(state.fields, 'f_pet_other');
    expect(other.visible).toBe(false);
    // A hidden field's requirement is a branch: it is not required now, so it cannot block.
    expect(other.required).toBe(false);
    expect(state.blockers).toEqual([]);
  });

  it('is still readable by is_relevant for a gate in both forms', () => {
    const gate = (doc: Doc): Doc => ({
      ...doc,
      primaryGateId: 'r_gate',
      rules: [
        ...(doc.rules ?? []),
        {
          ruleId: 'r_gate',
          kind: 'gate',
          scope: 'record',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'gate.pet',
          expr: 'true',
          gate: {
            hard: true,
            items: [
              {
                itemId: 'g_other',
                messageKey: 'gate.item.pet',
                expr: 'not is_relevant(f_pet_other) or f_pet_other != null',
              },
            ],
          },
        },
      ],
    });
    const declared = reportOf(compileOk(gate(declaredPetDoc())), PET_VALUES);
    const written = reportOf(compileOk(gate(writtenPetDoc())), PET_VALUES);
    expect(declared).toBe(written);
  });
});

describe('minLength and maxLength count code points and treat absent as no bound', () => {
  const doc = (overrides: Partial<Field> = {}): Doc => ({
    schemaId: 'length',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_note',
        primitive: 'string',
        control: 'textarea',
        minLength: 1,
        maxLength: 4,
        minLengthMessageKey: 'm.short',
        maxLengthMessageKey: 'm.long',
        ...overrides,
      },
    ],
    messages: { 'm.short': { en: 'Write something.' }, 'm.long': { en: 'Too long.' } },
  });

  it('passes both bounds on an absent value', () => {
    // Presence is `required`'s question (`RULES-2.1.5`); a length bound says what a present
    // value must be, not that one must be there.
    const state = describeFormState(compileOk(doc()), { values: {} });
    expect(fieldOf(state.fields, 'f_note').messages).toEqual([]);
  });

  it('fails minLength on the empty string, which is present', () => {
    const state = describeFormState(compileOk(doc()), { values: { f_note: '' } });
    expect(fieldOf(state.fields, 'f_note').messages.map((m) => [m.ruleId, m.status])).toEqual([
      ['r_f_note_min_length', 'FAIL'],
    ]);
  });

  it('fails maxLength on five code points', () => {
    const state = describeFormState(compileOk(doc()), { values: { f_note: 'abcde' } });
    expect(fieldOf(state.fields, 'f_note').messages.map((m) => [m.ruleId, m.status])).toEqual([
      ['r_f_note_max_length', 'FAIL'],
    ]);
  });

  it('counts code points, not UTF-16 units', () => {
    // "😀" is one code point and two UTF-16 units; `len` counts the code point.
    const state = describeFormState(compileOk(doc()), { values: { f_note: '😀' } });
    expect(fieldOf(state.fields, 'f_note').messages).toEqual([]);
  });
});

describe('required and bounded declarations are the rules an author writes', () => {
  const base = (): Doc => ({
    schemaId: 'declared_bounds',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_name', primitive: 'string', control: 'text' },
      { fieldId: 'f_age', primitive: 'integer', control: 'integer' },
    ],
    messages: { 'm.name': { en: 'A name is required.' }, 'm.low': { en: 'Too small.' } },
  });

  it('produces byte-identical reports for required: true and the written rule', () => {
    const declared = base();
    declared.fields[0] = {
      ...(declared.fields[0] as Field),
      required: true,
      requiredMessageKey: 'm.name',
    };
    const written = base();
    written.rules = [
      {
        ruleId: 'r_f_name_required',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_name',
        evaluateOn: 'client',
        messageKey: 'm.name',
        expr: 'true',
      },
    ];
    const values = { f_name: null, f_age: 1 };
    expect(reportOf(compileOk(declared), values)).toBe(reportOf(compileOk(written), values));
  });

  it('produces byte-identical reports for minimum: 2 and the written validate', () => {
    const declared = base();
    declared.fields[1] = {
      ...(declared.fields[1] as Field),
      minimum: 2,
      minimumMessageKey: 'm.low',
    };
    const written = base();
    written.rules = [
      {
        ruleId: 'r_f_age_minimum',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_age',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.low',
        expr: 'empty(f_age) or f_age >= 2',
      },
    ];
    const values = { f_name: 'Ada', f_age: 1 };
    expect(reportOf(compileOk(declared), values)).toBe(reportOf(compileOk(written), values));
  });
});

describe('required declarations state a sentence and a decided blocker', () => {
  it('carries requiredMessageKey into the field, the blocker and the binding shape', () => {
    const schema = compileOk({
      schemaId: 'required_message',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_name',
          primitive: 'string',
          control: 'text',
          required: true,
          requiredMessageKey: 'm.name',
        },
      ],
      messages: { 'm.name': { en: 'A name is required.' } },
    });
    const state = describeFormState(schema, { values: {} });
    expect(fieldOf(state.fields, 'f_name').missingRequired).toBe('missing');
    expect(fieldOf(state.fields, 'f_name').requiredMessageKey).toBe('m.name');
    expect(state.blockers).toEqual([{ kind: 'required', fieldId: 'f_name', messageKey: 'm.name' }]);
    expect(state.verdict).toBe('BLOCKED');
  });
});

describe('a record container carries a condition as a compiled visible rule', () => {
  it('admits visibleWhen on a record field and compiles one visible rule', () => {
    const schema = compileOk({
      schemaId: 'record_visible',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_show', primitive: 'boolean', control: 'switch' },
        {
          fieldId: 'f_address',
          primitive: 'record',
          visibleWhen: 'f_show == true',
          fields: [{ fieldId: 'f_street', primitive: 'string', control: 'text' }],
        },
      ],
      messages: {},
    });
    expect(schema.rules).toContainEqual({
      ruleId: 'r_f_address_visible',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_address',
      evaluateOn: 'client',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'f_show' },
          { kind: 'literal', domain: 'boolean', value: true },
        ],
      },
    });
  });
});
