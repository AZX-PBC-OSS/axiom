import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { describeFormState } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The declaration→rule emitter refuses the members it cannot honour, and a bound it does emit
 * passes on an absent value.
 *
 * Each case states one of the audit's high-severity declarations: a row member's
 * `visibleWhen` (which the runtime cannot apply per row), a `requiredWhen` that reads its own
 * target, and a bound that used to fail closed on absence. The test name names the clause the
 * declaration is held to.
 */

interface Doc {
  readonly schemaId: string;
  readonly schemaVersion: number;
  readonly exprVersion: number;
  readonly fields: readonly unknown[];
  readonly messages?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly rules?: readonly unknown[];
  readonly layout?: readonly unknown[];
}

function source(doc: Doc): string {
  return JSON.stringify(doc);
}

function compileOk(doc: Doc): CompiledSchema {
  const result = compile(source(doc));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.schema;
}

describe('a row member’s visibleWhen', () => {
  const document: Doc = {
    schemaId: 'row_member_visible',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_show', primitive: 'boolean', control: 'switch' },
      {
        fieldId: 'f_rows',
        primitive: 'array',
        onHide: 'exclude',
        rowKey: { mode: 'natural', fieldId: 'f_note' },
        fields: [
          {
            fieldId: 'f_note',
            primitive: 'string',
            control: 'text',
            visibleWhen: 'f_show',
          },
        ],
      },
    ],
  };

  it('is refused as an item-scoped visible rule the runtime cannot apply', () => {
    // `RULES-1.1.10` refuses `visible` at item scope. The emitter used to write
    // `scope: "item"`, which `visibility.ts` skips, so a hidden row value still travelled.
    const result = compile(source(document));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const diagnostic = result.diagnostics.find((entry) => entry.code === 'INVALID_RULE_SCOPE');
    expect(diagnostic?.path).toBe('$.fields[1].fields[0].visibleWhen');
    expect(diagnostic?.detail).toContain('visibleWhen');
    expect(diagnostic?.detail).toContain('row');
  });
});

describe('a declaration requiredWhen that reads its own target', () => {
  it('is refused with the same CYCLE_DETECTED the written rule receives', () => {
    // `RULES-5.1.3` applies "at every scope". A condition that reads the field it makes
    // required can never make it required; the written form is refused, so the declared form
    // must be too.
    const document: Doc = {
      schemaId: 'self_reading_required_when',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_note',
          primitive: 'string',
          control: 'text',
          requiredWhen: 'f_note != ""',
          requiredMessageKey: 'm.required',
        },
      ],
      messages: { 'm.required': { en: 'State a note.' } },
    };
    const result = compile(source(document));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const diagnostic = result.diagnostics.find((entry) => entry.code === 'CYCLE_DETECTED');
    expect(diagnostic?.path).toBe('$.fields[0].requiredWhen');
    expect(diagnostic?.detail).toContain('f_note');
  });

  it('accepts a condition over a sibling field', () => {
    const document: Doc = {
      schemaId: 'sibling_reading_required_when',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_show', primitive: 'boolean', control: 'switch' },
        {
          fieldId: 'f_note',
          primitive: 'string',
          control: 'text',
          requiredWhen: 'f_show == true',
          requiredMessageKey: 'm.required',
        },
      ],
      messages: { 'm.required': { en: 'State a note.' } },
    };
    expect(compileOk(document).rules?.map((rule) => rule.ruleId)).toEqual(['r_f_note_required']);
  });
});

describe('a blank declaration condition', () => {
  /** The rival spelling a reader might reach for when a condition is "on". */
  const BLANKS = ['', ' ', '  ', '\t', '\n'] as const;

  it.each(BLANKS)(
    'refuses requiredWhen %j with the condition to name and the unconditional alternative',
    (requiredWhen) => {
      // An empty string is present enough for the metaschema's `minLength` but decides nothing:
      // the generated `required` rule reached the report as `PASS` and the field stayed optional.
      // A blank string is present too, and parses to no expression at all. Both are refused at
      // the member with the two spellings that make the author's intent explicit.
      const document: Doc = {
        schemaId: 'blank_required_when',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_note',
            primitive: 'string',
            control: 'text',
            requiredWhen,
            requiredMessageKey: 'm.required',
          },
        ],
        messages: { 'm.required': { en: 'State a note.' } },
      };
      const result = compile(source(document));
      expect(result.ok).toBe(false);
      if (result.ok) return;
      const diagnostic = result.diagnostics.find(
        (entry) => entry.path === '$.fields[0].requiredWhen',
      );
      expect(diagnostic?.code).toBe('SCHEMA_INVALID');
      expect(diagnostic?.detail).toContain('states no condition');
      expect(diagnostic?.detail).toContain('required: true');
    },
  );

  it.each(BLANKS)('refuses visibleWhen %j with the condition to name', (visibleWhen) => {
    const document: Doc = {
      schemaId: 'blank_visible_when',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_note',
          primitive: 'string',
          control: 'text',
          visibleWhen,
        },
      ],
    };
    const result = compile(source(document));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const diagnostic = result.diagnostics.find((entry) => entry.path === '$.fields[0].visibleWhen');
    expect(diagnostic?.code).toBe('SCHEMA_INVALID');
    expect(diagnostic?.detail).toContain('states no condition');
    expect(diagnostic?.detail).toContain('remove');
  });

  it('still admits a named condition and the unconditional requirement', () => {
    const named: Doc = {
      schemaId: 'named_condition',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_show', primitive: 'boolean', control: 'switch' },
        {
          fieldId: 'f_note',
          primitive: 'string',
          control: 'text',
          requiredWhen: 'f_show == true',
          requiredMessageKey: 'm.required',
        },
      ],
      messages: { 'm.required': { en: 'State a note.' } },
    };
    expect(compileOk(named).rules?.map((rule) => rule.ruleId)).toEqual(['r_f_note_required']);

    const unconditional: Doc = {
      schemaId: 'unconditional_requirement',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', required: true }],
    };
    expect(compileOk(unconditional).rules?.map((rule) => rule.ruleId)).toEqual([
      'r_f_note_required',
    ]);
  });
});

/** One integer field carrying one bound, and the messages a violation raises. */
function boundedField(field: Readonly<Record<string, unknown>>): Doc {
  return {
    schemaId: 'absent_bound',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [field],
    messages: {
      'm.low': { en: 'Too small.' },
      'm.high': { en: 'Too large.' },
      'm.short': { en: 'Too short.' },
      'm.long': { en: 'Too long.' },
    },
  };
}

describe('a declaration bound on an absent optional value', () => {
  const cases: readonly {
    readonly name: string;
    readonly field: Readonly<Record<string, unknown>>;
    readonly present: Readonly<Record<string, unknown>>;
  }[] = [
    {
      name: 'maximum',
      field: {
        fieldId: 'f_pct',
        primitive: 'integer',
        control: 'integer',
        maximum: 100,
        maximumMessageKey: 'm.high',
      },
      present: { f_pct: 101 },
    },
    {
      name: 'minimum',
      field: {
        fieldId: 'f_amount',
        primitive: 'integer',
        control: 'integer',
        minimum: 1,
        minimumMessageKey: 'm.low',
      },
      present: { f_amount: 0 },
    },
    {
      name: 'minLength',
      field: {
        fieldId: 'f_note',
        primitive: 'string',
        control: 'text',
        minLength: 1,
        minLengthMessageKey: 'm.short',
      },
      present: { f_note: '' },
    },
    {
      name: 'maxLength',
      field: {
        fieldId: 'f_text',
        primitive: 'string',
        control: 'text',
        maxLength: 5,
        maxLengthMessageKey: 'm.long',
      },
      present: { f_text: 'too long' },
    },
  ];

  it.each(cases)('$name passes when the optional value is absent', ({ field }) => {
    // `RULES-2.1.5` guards a comparison with `empty(p)` and a length with `absent(p) or p == null`:
    // presence is `required`'s question, and a bound that fails closed on absence makes an optional
    // validated field unsubmittable.
    const schema = compileOk(boundedField(field));
    const state = describeFormState(schema, { values: {} });
    expect(state.verdict).toBe('SUBMIT');
    expect(state.blockers).toEqual([]);
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.fields[0]?.messages).toEqual([]);
  });

  it.each(cases)('$name still refuses a present value outside the bound', ({ field, present }) => {
    const schema = compileOk(boundedField(field));
    const state = describeFormState(schema, { values: present });
    expect(state.verdict).toBe('BLOCKED');
    expect(state.fields[0]?.messages).toHaveLength(1);
    expect(state.fields[0]?.messages[0]?.status).toBe('FAIL');
  });
});
