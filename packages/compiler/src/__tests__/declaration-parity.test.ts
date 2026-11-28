import { describe, expect, it } from 'vitest';
import {
  artifactBehaviour,
  canonicalizeRestricted,
  describeFormState,
  evaluate,
  submissionVerdict,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { compile } from '@azx-pbc/axiom-compiler';

/**
 * A declaration and the rule an author writes by hand are one behaviour, `MODEL-2.1.16`–`2.1.19`.
 *
 * Each pair states one requirement twice — once as a field declaration and once as the rule the
 * declaration is documented to compile to — and compares the two artifacts and the two reports.
 * The ids are deterministic and the report is sealed, so "one behaviour" is checkable as the same
 * canonical bytes rather than as a resemblance: a declaration that leaked a trace into the
 * artifact, or compiled a different literal, fails here.
 *
 * `minItems`/`maxItems` are the one member family the model states as a fact rather than a rule
 * (`MODEL-2.1.17`); their tests are separate and say what that costs.
 */

interface Field {
  fieldId: string;
  primitive: string;
  control?: string;
  currency?: string;
  scale?: number;
  rowKey?: { mode: 'natural' | 'assigned'; fieldId?: string };
  items?: { primitive: string };
  fields?: Field[];
  required?: boolean;
  requiredWhen?: string;
  visibleWhen?: string;
  requiredMessageKey?: string;
  minimum?: number | string;
  maximum?: number | string;
  minimumMessageKey?: string;
  maximumMessageKey?: string;
  minLength?: number;
  maxLength?: number;
  minLengthMessageKey?: string;
  maxLengthMessageKey?: string;
  minItems?: number;
  maxItems?: number;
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
  expr: string;
}

interface Doc {
  schemaId: string;
  schemaVersion: number;
  exprVersion: number;
  fields: Field[];
  messages: Record<string, Record<string, string>>;
  rules?: Rule[];
}

const MESSAGES: Record<string, Record<string, string>> = {
  'm.name': { en: 'A name is required.' },
  'm.low': { en: 'Too small.' },
  'm.high': { en: 'Too large.' },
  'm.short': { en: 'Too short.' },
  'm.long': { en: 'Too long.' },
};

const SWITCH: Field = { fieldId: 'f_has', primitive: 'boolean', control: 'switch' };

function doc(fields: Field[], rules?: Rule[]): Doc {
  return {
    schemaId: 'declaration_parity',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    messages: MESSAGES,
    ...(rules === undefined ? {} : { rules }),
  };
}

function source(document: Doc): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

function compileOk(document: Doc): CompiledSchema {
  const result = compile(source(document));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.schema;
}

/** The artifact with the presentation hints a compiled field carries removed. */
function withoutPresentationHints(schema: CompiledSchema): CompiledSchema {
  const strip = (fields: CompiledSchema['fields']): CompiledSchema['fields'] =>
    fields.map(({ minimum: _minimum, maximum: _maximum, step: _step, ...rest }) => ({
      ...rest,
      ...(rest.fields === undefined ? {} : { fields: strip(rest.fields) }),
    }));
  return { ...schema, fields: strip(schema.fields) };
}

function rule(
  ruleId: string,
  kind: string,
  fieldId: string,
  expr: string,
  extra: Partial<Rule> = {},
): Rule {
  return { ruleId, kind, scope: 'field', fieldId, evaluateOn: 'client', expr, ...extra };
}

function itemRule(
  ruleId: string,
  kind: string,
  arrayId: string,
  targetFieldId: string,
  expr: string,
  extra: Partial<Rule> = {},
): Rule {
  return {
    ruleId,
    kind,
    scope: 'item',
    fieldId: arrayId,
    targetFieldId,
    evaluateOn: 'client',
    expr,
    ...extra,
  };
}

function rows(member: Field): Field {
  return {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }, member],
  };
}

function rowValues(values: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  return { f_rows: [values] };
}

const TEXT: Field = { fieldId: 'f_name', primitive: 'string', control: 'text' };
const AGE: Field = { fieldId: 'f_age', primitive: 'integer', control: 'integer' };
const AMOUNT: Field = { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' };
const DAY: Field = { fieldId: 'f_day', primitive: 'date', control: 'date' };
const NOTE: Field = { fieldId: 'f_note', primitive: 'string', control: 'textarea' };

interface Pair {
  readonly name: string;
  readonly declared: () => Doc;
  readonly written: () => Doc;
  readonly values: Readonly<Record<string, unknown>>;
}

/**
 * The seven rule-backed spellings, one row each. `minimum`/`maximum` and `minLength`/`maxLength`
 * are separate rows rather than a loop over the member name because each compiles with its own
 * operator and its own id, and a failure should name the member that diverged.
 */
const RULE_PAIRS: readonly Pair[] = [
  {
    name: 'required',
    declared: () => doc([{ ...TEXT, required: true, requiredMessageKey: 'm.name' }]),
    written: () =>
      doc(
        [TEXT],
        [rule('r_f_name_required', 'required', 'f_name', 'true', { messageKey: 'm.name' })],
      ),
    values: { f_name: null },
  },
  {
    name: 'requiredWhen',
    declared: () =>
      doc([SWITCH, { ...TEXT, requiredWhen: 'f_has == true', requiredMessageKey: 'm.name' }]),
    written: () =>
      doc(
        [SWITCH, TEXT],
        [
          rule('r_f_name_required', 'required', 'f_name', 'f_has == true', {
            messageKey: 'm.name',
          }),
        ],
      ),
    values: { f_has: true, f_name: null },
  },
  {
    name: 'visibleWhen',
    declared: () => doc([SWITCH, { ...TEXT, visibleWhen: 'f_has == true' }]),
    written: () =>
      doc([SWITCH, TEXT], [rule('r_f_name_visible', 'visible', 'f_name', 'f_has == true')]),
    values: { f_has: false, f_name: 'Ada' },
  },
  {
    name: 'minimum',
    declared: () => doc([{ ...AGE, minimum: 2, minimumMessageKey: 'm.low' }]),
    written: () =>
      doc(
        [AGE],
        [
          rule('r_f_age_minimum', 'validate', 'f_age', 'empty(f_age) or f_age >= 2', {
            severity: 'block',
            messageKey: 'm.low',
          }),
        ],
      ),
    values: { f_age: 1 },
  },
  {
    name: 'maximum',
    declared: () => doc([{ ...AGE, maximum: 2, maximumMessageKey: 'm.high' }]),
    written: () =>
      doc(
        [AGE],
        [
          rule('r_f_age_maximum', 'validate', 'f_age', 'empty(f_age) or f_age <= 2', {
            severity: 'block',
            messageKey: 'm.high',
          }),
        ],
      ),
    values: { f_age: 3 },
  },
  {
    name: 'minimum (decimal, fractional)',
    declared: () => doc([{ ...AMOUNT, minimum: '2.5', minimumMessageKey: 'm.low' }]),
    written: () =>
      doc(
        [AMOUNT],
        [
          rule(
            'r_f_amount_minimum',
            'validate',
            'f_amount',
            'empty(f_amount) or f_amount >= decimal "2.5"',
            {
              severity: 'block',
              messageKey: 'm.low',
            },
          ),
        ],
      ),
    values: { f_amount: '2.4' },
  },
  {
    name: 'maximum (date)',
    declared: () => doc([{ ...DAY, maximum: '2026-01-31', maximumMessageKey: 'm.high' }]),
    written: () =>
      doc(
        [DAY],
        [
          rule(
            'r_f_day_maximum',
            'validate',
            'f_day',
            'empty(f_day) or f_day <= date "2026-01-31"',
            {
              severity: 'block',
              messageKey: 'm.high',
            },
          ),
        ],
      ),
    values: { f_day: '2026-02-01' },
  },
  {
    name: 'minLength',
    declared: () => doc([{ ...NOTE, minLength: 2, minLengthMessageKey: 'm.short' }]),
    written: () =>
      doc(
        [NOTE],
        [
          rule(
            'r_f_note_min_length',
            'validate',
            'f_note',
            'absent(f_note) or f_note == null or len(f_note ?? "") >= 2',
            {
              severity: 'block',
              messageKey: 'm.short',
            },
          ),
        ],
      ),
    values: { f_note: 'a' },
  },
  {
    name: 'maxLength',
    declared: () => doc([{ ...NOTE, maxLength: 2, maxLengthMessageKey: 'm.long' }]),
    written: () =>
      doc(
        [NOTE],
        [
          rule(
            'r_f_note_max_length',
            'validate',
            'f_note',
            'absent(f_note) or f_note == null or len(f_note ?? "") <= 2',
            {
              severity: 'block',
              messageKey: 'm.long',
            },
          ),
        ],
      ),
    values: { f_note: 'abc' },
  },
  {
    name: 'required (item scope)',
    declared: () =>
      doc([
        rows({
          fieldId: 'f_qty',
          primitive: 'integer',
          control: 'integer',
          required: true,
          requiredMessageKey: 'm.name',
        }),
      ]),
    written: () =>
      doc(
        [rows({ fieldId: 'f_qty', primitive: 'integer', control: 'integer' })],
        [
          itemRule('r_f_qty_required', 'required', 'f_rows', 'f_qty', 'true', {
            messageKey: 'm.name',
          }),
        ],
      ),
    values: rowValues({ f_key: 'a', f_qty: null }),
  },
  {
    name: 'minimum (item scope)',
    declared: () =>
      doc([
        rows({
          fieldId: 'f_qty',
          primitive: 'integer',
          control: 'integer',
          minimum: 2,
          minimumMessageKey: 'm.low',
        }),
      ]),
    written: () =>
      doc(
        [rows({ fieldId: 'f_qty', primitive: 'integer', control: 'integer' })],
        [
          itemRule(
            'r_f_qty_minimum',
            'validate',
            'f_rows',
            'f_qty',
            'empty($it.f_qty) or $it.f_qty >= 2',
            {
              severity: 'block',
              messageKey: 'm.low',
            },
          ),
        ],
      ),
    values: rowValues({ f_key: 'a', f_qty: 1 }),
  },
];

describe('a declaration compiles to the rule an author writes by hand', () => {
  it.each(RULE_PAIRS)('$name: the two artifacts are one artifact', ({ declared, written }) => {
    const declaredSchema = compileOk(declared());
    const writtenSchema = compileOk(written());

    // The rule the declaration compiles to is the written one: same ids, same order, same nodes.
    expect(declaredSchema.rules).toEqual(writtenSchema.rules);
    // The same rule binds the same hash and the same behaviour identity, which is what a gate and
    // a revision diff read.
    expect(artifactBehaviour(declaredSchema).rules).toEqual(artifactBehaviour(writtenSchema).rules);
    expect(artifactBehaviour(declaredSchema).behaviorHash).toBe(
      artifactBehaviour(writtenSchema).behaviorHash,
    );
    // The declaration leaves no *behavioural* trace: the only artifact members it adds are the
    // bounds' presentation hints (`MODEL-2.1.16`), which `behaviorHash` excludes.
    expect(canonicalizeRestricted(withoutPresentationHints(declaredSchema))).toBe(
      canonicalizeRestricted(withoutPresentationHints(writtenSchema)),
    );
  });
});

describe('a declaration and the written rule produce one report', () => {
  it.each(RULE_PAIRS)(
    '$name: the same values are one canonical report',
    ({ declared, written, values }) => {
      const declaredReport = evaluate(compileOk(declared()), { values });
      const writtenReport = evaluate(compileOk(written()), { values });

      expect(canonicalizeRestricted(declaredReport)).toBe(canonicalizeRestricted(writtenReport));
      expect(declaredReport.reportHash).toBe(writtenReport.reportHash);
      expect(declaredReport.diagnostics).toEqual(writtenReport.diagnostics);
      // The values exercise the requirement rather than passing beside it: a pair that decided
      // nothing would compare equal for the wrong reason.
      expect(declaredReport.rules).toHaveLength(1);
      expect(declaredReport.rules[0]?.status).toBe(writtenReport.rules[0]?.status);
    },
  );
});

const REQUIRED_RULE_ID = 'r_f_name_required';

const BOUND_KEY_CASES = [
  {
    member: 'minimumMessageKey',
    field: { ...AGE, minimum: 2 } as Field,
    expr: 'empty(f_age) or f_age >= 2',
    ruleId: 'r_f_age_minimum',
    values: { f_age: 1 },
  },
  {
    member: 'maximumMessageKey',
    field: { ...AGE, maximum: 2 } as Field,
    expr: 'empty(f_age) or f_age <= 2',
    ruleId: 'r_f_age_maximum',
    values: { f_age: 3 },
  },
  {
    member: 'minLengthMessageKey',
    field: { ...NOTE, minLength: 2 } as Field,
    expr: 'absent(f_note) or f_note == null or len(f_note ?? "") >= 2',
    ruleId: 'r_f_note_min_length',
    values: { f_note: 'a' },
  },
  {
    member: 'maxLengthMessageKey',
    field: { ...NOTE, maxLength: 2 } as Field,
    expr: 'absent(f_note) or f_note == null or len(f_note ?? "") <= 2',
    ruleId: 'r_f_note_max_length',
    values: { f_note: 'abc' },
  },
] as const;

interface BoundKeyCase {
  readonly member: string;
  readonly field: Field;
  readonly expr: string;
  readonly ruleId: string;
  readonly values: Readonly<Record<string, unknown>>;
}

describe('one field’s declarations compile in one order', () => {
  it('emits minimum before maximum, the order the written rules name', () => {
    const declared = compileOk(
      doc([
        {
          ...AGE,
          minimum: 2,
          maximum: 4,
          minimumMessageKey: 'm.low',
          maximumMessageKey: 'm.high',
        },
      ]),
    );
    const written = compileOk(
      doc(
        [AGE],
        [
          rule('r_f_age_minimum', 'validate', 'f_age', 'empty(f_age) or f_age >= 2', {
            severity: 'block',
            messageKey: 'm.low',
          }),
          rule('r_f_age_maximum', 'validate', 'f_age', 'empty(f_age) or f_age <= 4', {
            severity: 'block',
            messageKey: 'm.high',
          }),
        ],
      ),
    );

    expect(declared.rules?.map((entry) => entry.ruleId)).toEqual([
      'r_f_age_minimum',
      'r_f_age_maximum',
    ]);
    expect(declared.rules).toEqual(written.rules);
    expect(artifactBehaviour(declared).behaviorHash).toBe(artifactBehaviour(written).behaviorHash);
    expect(canonicalizeRestricted(withoutPresentationHints(declared))).toBe(
      canonicalizeRestricted(withoutPresentationHints(written)),
    );
  });
});

describe('a message key is carried by the declaration and the written rule alike', () => {
  it('carries requiredMessageKey to the rule, the blocker and the report in both forms', () => {
    const declared = compileOk(doc([{ ...TEXT, required: true, requiredMessageKey: 'm.name' }]));
    const written = compileOk(
      doc([TEXT], [rule(REQUIRED_RULE_ID, 'required', 'f_name', 'true', { messageKey: 'm.name' })]),
    );
    const values = { f_name: null };

    const declaredReport = evaluate(declared, { values });
    const writtenReport = evaluate(written, { values });
    const declaredState = describeFormState(declared, { values });
    const writtenState = describeFormState(written, { values });

    expect(declaredReport.rules[0]?.messageKey).toBe('m.name');
    expect(writtenReport.rules[0]?.messageKey).toBe('m.name');
    const blocker = { kind: 'required', fieldId: 'f_name', messageKey: 'm.name' };
    expect(declaredState.blockers).toEqual([blocker]);
    expect(writtenState.blockers).toEqual([blocker]);
  });

  it('a declaration without a message key has the shape of the rule without one', () => {
    const declared = compileOk(doc([{ ...TEXT, required: true }]));
    const written = compileOk(doc([TEXT], [rule(REQUIRED_RULE_ID, 'required', 'f_name', 'true')]));
    const values = { f_name: null };

    const declaredRule = declared.rules?.[0];
    const writtenRule = written.rules?.[0];
    expect(declaredRule).toBeDefined();
    expect(Object.hasOwn(declaredRule ?? {}, 'messageKey')).toBe(false);
    expect(declaredRule).toEqual(writtenRule);
    // The blocker states the same absence: a host writes the sentence when the author named none.
    expect(describeFormState(declared, { values }).blockers).toEqual(
      describeFormState(written, { values }).blockers,
    );
    expect(describeFormState(declared, { values }).blockers).toEqual([
      { kind: 'required', fieldId: 'f_name' },
    ]);
    expect(canonicalizeRestricted(evaluate(declared, { values }))).toBe(
      canonicalizeRestricted(evaluate(written, { values })),
    );
  });

  it.each(BOUND_KEY_CASES)(
    '$member reaches the rule and the blocker',
    (boundCase: BoundKeyCase) => {
      const declaredField = { ...boundCase.field, [boundCase.member]: 'm.low' } as Field;
      const writtenField = stripDeclaration(boundCase.field);
      const declared = compileOk(doc([declaredField]));
      const written = compileOk(
        doc(
          [writtenField],
          [
            rule(boundCase.ruleId, 'validate', boundCase.field.fieldId, boundCase.expr, {
              severity: 'block',
              messageKey: 'm.low',
            }),
          ],
        ),
      );

      expect(declared.rules?.[0]?.messageKey).toBe('m.low');
      expect(declared.rules).toEqual(written.rules);

      const { values } = boundCase;
      const declaredState = describeFormState(declared, { values });
      expect(declaredState.blockers).toEqual(describeFormState(written, { values }).blockers);
      expect(declaredState.blockers).toEqual([
        {
          kind: 'rule',
          ruleId: boundCase.ruleId,
          fieldId: boundCase.field.fieldId,
          messageKey: 'm.low',
        },
      ]);
    },
  );
});

interface UnresolvedCase {
  readonly member:
    | 'requiredMessageKey'
    | 'minimumMessageKey'
    | 'maximumMessageKey'
    | 'minLengthMessageKey'
    | 'maxLengthMessageKey';
  readonly field: Field;
  readonly written: Rule;
}

const UNRESOLVED_CASES: readonly UnresolvedCase[] = [
  {
    member: 'requiredMessageKey',
    field: { ...TEXT, required: true, requiredMessageKey: 'm.nope' },
    written: rule(REQUIRED_RULE_ID, 'required', 'f_name', 'true', { messageKey: 'm.nope' }),
  },
  {
    member: 'minimumMessageKey',
    field: { ...AGE, minimum: 2, minimumMessageKey: 'm.nope' },
    written: rule('r_f_age_minimum', 'validate', 'f_age', 'empty(f_age) or f_age >= 2', {
      severity: 'block',
      messageKey: 'm.nope',
    }),
  },
  {
    member: 'maximumMessageKey',
    field: { ...AGE, maximum: 2, maximumMessageKey: 'm.nope' },
    written: rule('r_f_age_maximum', 'validate', 'f_age', 'empty(f_age) or f_age <= 2', {
      severity: 'block',
      messageKey: 'm.nope',
    }),
  },
  {
    member: 'minLengthMessageKey',
    field: { ...NOTE, minLength: 2, minLengthMessageKey: 'm.nope' },
    written: rule(
      'r_f_note_min_length',
      'validate',
      'f_note',
      'absent(f_note) or f_note == null or len(f_note ?? "") >= 2',
      {
        severity: 'block',
        messageKey: 'm.nope',
      },
    ),
  },
  {
    member: 'maxLengthMessageKey',
    field: { ...NOTE, maxLength: 2, maxLengthMessageKey: 'm.nope' },
    written: rule(
      'r_f_note_max_length',
      'validate',
      'f_note',
      'absent(f_note) or f_note == null or len(f_note ?? "") <= 2',
      {
        severity: 'block',
        messageKey: 'm.nope',
      },
    ),
  },
];

describe('an unresolved message key is one compile error in both forms', () => {
  it.each(UNRESOLVED_CASES)(
    '$member naming a missing key is refused naming the key',
    (unresolved: UnresolvedCase) => {
      const declaredResult = compile(source(doc([unresolved.field])));
      const writtenResult = compile(
        source(doc([stripDeclaration(unresolved.field)], [unresolved.written])),
      );

      if (declaredResult.ok || writtenResult.ok) {
        throw new Error('a key the catalogue lacks compiled');
      }
      const declaredDiagnostic = declaredResult.diagnostics.find(
        (diagnostic) => diagnostic.code === 'UNRESOLVED_MESSAGE_KEY',
      );
      const writtenDiagnostic = writtenResult.diagnostics.find(
        (diagnostic) => diagnostic.code === 'UNRESOLVED_MESSAGE_KEY',
      );

      expect(declaredDiagnostic?.path).toBe(`$.fields[0].${unresolved.member}`);
      expect(declaredDiagnostic?.detail).toContain('m.nope');
      // The rule form refuses the same key with the same words, at the rule's own slot.
      expect(writtenDiagnostic?.detail).toBe(declaredDiagnostic?.detail);
      expect(writtenDiagnostic?.path).toBe('$.rules[0].messageKey');
    },
  );
});

/** The field with every declaration member removed: the shape the hand-written rule needs. */
function stripDeclaration(field: Field): Field {
  const {
    required: _required,
    requiredWhen: _requiredWhen,
    visibleWhen: _visibleWhen,
    requiredMessageKey: _requiredMessageKey,
    minimum: _minimum,
    maximum: _maximum,
    minimumMessageKey: _minimumMessageKey,
    maximumMessageKey: _maximumMessageKey,
    minLength: _minLength,
    maxLength: _maxLength,
    minLengthMessageKey: _minLengthMessageKey,
    maxLengthMessageKey: _maxLengthMessageKey,
    minItems: _minItems,
    maxItems: _maxItems,
    ...rest
  } = field;
  return rest;
}

describe('a requirement stated twice is refused where the ids collide', () => {
  it('refuses a written rule that compiles to the id the declaration emits', () => {
    const declaredDoc = doc(
      [{ ...AGE, minimum: 2, minimumMessageKey: 'm.low' }],
      [
        rule('r_f_age_minimum', 'validate', 'f_age', 'empty(f_age) or f_age >= 2', {
          severity: 'block',
          messageKey: 'm.low',
        }),
      ],
    );
    const result = compile(source(declaredDoc));
    if (result.ok) throw new Error('one rule id named two rules');

    const diagnostic = result.diagnostics.find((entry) => entry.path === '$.fields[0].minimum');
    expect(diagnostic?.code).toBe('SCHEMA_INVALID');
    expect(diagnostic?.detail).toContain('r_f_age_minimum');
    expect(diagnostic?.detail).toContain('one id must name one rule');
  });

  it('accepts the same bound under another id as a second rule: the model states no precedence', () => {
    // `MODEL-2.1.16` says the bound compiles to the hand-written rule; it does not say a field may
    // not also carry a differently-named rule that happens to state the same condition, and the
    // compiler keeps both. The `ruleId` collision above is the one spelling it can see.
    const schema = compileOk(
      doc(
        [{ ...AGE, minimum: 2, minimumMessageKey: 'm.low' }],
        [
          rule('r_age_floor', 'validate', 'f_age', 'empty(f_age) or f_age >= 2', {
            severity: 'block',
            messageKey: 'm.low',
          }),
        ],
      ),
    );

    expect(schema.rules?.map((entry) => entry.ruleId)).toEqual(['r_age_floor', 'r_f_age_minimum']);
    const state = describeFormState(schema, { values: { f_age: 1 } });
    expect(state.blockers).toEqual([
      { kind: 'rule', ruleId: 'r_age_floor', fieldId: 'f_age', messageKey: 'm.low' },
      { kind: 'rule', ruleId: 'r_f_age_minimum', fieldId: 'f_age', messageKey: 'm.low' },
    ]);
  });
});

describe('a bound is held to the domain the hand-written literal is held to', () => {
  it.each([
    ['date', 'date', '2026-02-30'],
    ['instant', 'datetime', '2026-02-30T00:00:00.000Z'],
  ])(
    'refuses an impossible %s bound as the written literal is refused',
    (primitive, control, bound) => {
      // The metaschema's pattern bounds the shape, and February the 30th has the shape. Only the
      // calendar refuses it, and the declaration must ask the same calendar the literal parser asks.
      const declaredResult = compile(
        source(
          doc([
            {
              fieldId: 'f_bound',
              primitive,
              control,
              minimum: bound,
              minimumMessageKey: 'm.low',
            },
          ]),
        ),
      );
      const writtenResult = compile(
        source(
          doc(
            [{ fieldId: 'f_bound', primitive, control }],
            [
              rule(
                'r_f_bound_minimum',
                'validate',
                'f_bound',
                `f_bound >= ${primitive} "${bound}"`,
                { severity: 'block', messageKey: 'm.low' },
              ),
            ],
          ),
        ),
      );

      if (declaredResult.ok || writtenResult.ok) throw new Error('an impossible bound compiled');
      const declaredDiagnostic = declaredResult.diagnostics.find(
        (entry) => entry.path === '$.fields[0].minimum',
      );
      expect(declaredDiagnostic?.code).toBe('SCHEMA_INVALID');
      expect(declaredDiagnostic?.detail).toContain(
        `not a real ${primitive === 'date' ? 'civil date' : 'instant'}`,
      );
      // The literal form is the same refusal at the rule's own slot, so neither spelling can mint
      // a comparison against a day that does not exist.
      expect(writtenResult.diagnostics.map((entry) => entry.code)).toContain('EXPR_PARSE_ERROR');
    },
  );
});

describe('decimal bounds compare as numbers, not as text', () => {
  const decimalBounds = (minimum: number | string, maximum: number | string): Doc =>
    doc([
      {
        ...AMOUNT,
        minimum,
        maximum,
        minimumMessageKey: 'm.low',
        maximumMessageKey: 'm.high',
      },
    ]);

  it('accepts "9" at or below "10", which text would order the other way', () => {
    const schema = compileOk(decimalBounds('9', '10'));
    expect(schema.rules?.map((entry) => entry.ruleId)).toEqual([
      'r_f_amount_minimum',
      'r_f_amount_maximum',
    ]);
  });

  it('refuses "10" above "9", which text would accept', () => {
    const result = compile(source(decimalBounds('10', '9')));
    if (result.ok) throw new Error('minimum above maximum compiled');
    expect(result.diagnostics.map((entry) => entry.path)).toContain('$.fields[0].minimum');
  });

  it('orders a whole number bound against a fractional text bound', () => {
    const schema = compileOk(decimalBounds(2, '2.5'));
    expect(schema.rules).toHaveLength(2);
  });
});

const ROWS_ARRAY: Field = {
  fieldId: 'f_rows',
  primitive: 'array',
  rowKey: { mode: 'natural', fieldId: 'f_key' },
  fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }],
};

const COUNT_VALUES = { f_rows: [{ f_key: 'a' }] };

describe('minItems and maxItems are decided facts, not rules', () => {
  it('minItems: 2 blocks one row with the count and the limit stated', () => {
    const schema = compileOk(doc([{ ...ROWS_ARRAY, minItems: 2 }]));
    const state = describeFormState(schema, { values: COUNT_VALUES });

    // `MODEL-2.1.17`: the count is a fact of the shape, so the artifact carries no rule for it.
    expect(schema.rules).toBeUndefined();
    expect(schema.fields[0]?.minItems).toBe(2);
    expect(state.blockers).toEqual([
      { kind: 'cardinality', fieldId: 'f_rows', bound: 'minItems', count: 1, limit: 2 },
    ]);
  });

  it('maxItems: 1 blocks two rows with the count and the limit stated', () => {
    const schema = compileOk(doc([{ ...ROWS_ARRAY, maxItems: 1 }]));
    const state = describeFormState(schema, {
      values: { f_rows: [{ f_key: 'a' }, { f_key: 'b' }] },
    });

    expect(schema.rules).toBeUndefined();
    expect(state.blockers).toEqual([
      { kind: 'cardinality', fieldId: 'f_rows', bound: 'maxItems', count: 2, limit: 1 },
    ]);
  });

  it('reaches the one submission door, where a rule that decided nothing could not', () => {
    const schema = compileOk(doc([{ ...ROWS_ARRAY, minItems: 2 }]));
    expect(submissionVerdict(schema, { values: COUNT_VALUES }).outcome).toBe('BLOCKED');
    // An absent array is zero entries, so it blocks exactly as an empty one does.
    expect(submissionVerdict(schema, { values: {} }).outcome).toBe('BLOCKED');
    expect(submissionVerdict(schema, { values: { f_rows: [] } }).outcome).toBe('BLOCKED');
    expect(
      submissionVerdict(schema, { values: { f_rows: [{ f_key: 'a' }, { f_key: 'b' }] } }).outcome,
    ).toBe('SUBMIT');
  });

  it('the guarded len rule an author writes reaches the same verdict through a rule blocker', () => {
    // `len(field ?? [])` is the documented hand-written spelling of the same requirement: the
    // `?? []` makes an absent array count zero, so the rule is decided rather than undecided.
    const written = compileOk(
      doc(
        [ROWS_ARRAY],
        [
          rule('r_f_rows_min_items', 'validate', 'f_rows', 'len(f_rows ?? []) >= 2', {
            severity: 'block',
            messageKey: 'm.short',
          }),
        ],
      ),
    );

    expect(submissionVerdict(written, { values: COUNT_VALUES }).outcome).toBe('BLOCKED');
    expect(submissionVerdict(written, { values: {} }).outcome).toBe('BLOCKED');
    const state = describeFormState(written, { values: COUNT_VALUES });
    expect(state.blockers).toEqual([
      { kind: 'rule', ruleId: 'r_f_rows_min_items', fieldId: 'f_rows', messageKey: 'm.short' },
    ]);
  });

  it('states the count on the field, so the two spellings are not byte-identical artifacts', () => {
    const declared = compileOk(doc([{ ...ROWS_ARRAY, minItems: 2 }]));
    const written = compileOk(
      doc(
        [ROWS_ARRAY],
        [
          rule('r_f_rows_min_items', 'validate', 'f_rows', 'len(f_rows ?? []) >= 2', {
            severity: 'block',
            messageKey: 'm.short',
          }),
        ],
      ),
    );

    // `MODEL-2.1.17` makes the count a fact of the shape rather than a rule, so the artifact has
    // one representation for it and the hand-written rule is a second spelling of the decision
    // rather than of the artifact: the declared form carries the member and no rule, the written
    // form the rule and no member. This is the one pair of the six whose artifacts cannot be the
    // same bytes without changing what the artifact states; the decision they reach is the same.
    expect(declared.rules).toBeUndefined();
    expect(declared.fields[0]?.minItems).toBe(2);
    expect(written.fields[0]?.minItems).toBeUndefined();
    expect(written.rules?.map((entry) => entry.ruleId)).toEqual(['r_f_rows_min_items']);
    expect(canonicalizeRestricted(evaluate(declared, { values: COUNT_VALUES }))).not.toBe(
      canonicalizeRestricted(evaluate(written, { values: COUNT_VALUES })),
    );
    const submitValues = { f_rows: [{ f_key: 'a' }, { f_key: 'b' }] };
    expect(submissionVerdict(declared, { values: submitValues }).outcome).toBe('SUBMIT');
    expect(submissionVerdict(written, { values: submitValues }).outcome).toBe('SUBMIT');
  });
});
