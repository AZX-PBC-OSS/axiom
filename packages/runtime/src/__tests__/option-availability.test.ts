import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  createEngine,
  describeFormState,
  evaluateForm,
  evaluateGate,
  evaluateSubmission,
  submissionVerdict,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  FieldOption,
  OptionDomainEntry,
  OptionItem,
} from '@azx-pbc/axiom-runtime';

/**
 * A declared option's availability, the held code's blocker and the alternatives it offers,
 * `RULES-7.1.1` to `RULES-7.1.6`.
 *
 * The condition is Expr v1, so it decides one of three states and never a fourth: available,
 * unavailable with the reason the declaration states, or undetermined with a cause. A held code
 * the domain offers and this record may not choose is a decided blocker that keeps the value;
 * a held code whose condition decided nothing is an open question that makes the form
 * undetermined. Neither is ever reported as an invalid code, and the engine never clears what
 * the user chose.
 */

const SCHEMA_ID = 'option_availability';

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const string = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });
const boolean = (value: boolean): ExprNode => ({ kind: 'literal', domain: 'boolean', value });
const atLeast = (fieldId: string, value: number): ExprNode => ({
  kind: 'compare',
  op: '>=',
  args: [path(fieldId), integer(value)],
});

const CORES: CompiledField = { fieldId: 'f_cores', primitive: 'integer', control: 'integer' };
const CPU: CompiledField = {
  fieldId: 'f_cpu',
  primitive: 'string',
  control: 'select',
  options: [
    { code: 'c40', labelKey: 'msg.cpu.c40' },
    { code: 'c24', labelKey: 'msg.cpu.c24' },
  ],
};
const NOTE: CompiledField = { fieldId: 'f_note', primitive: 'string', control: 'text' };
const SECRET: CompiledField = { fieldId: 'f_secret', primitive: 'string', control: 'text' };

/** The alternative a `gold` plan offers: switch the processor. */
const SWITCH_CPU: Partial<FieldOption>['suggests'] = [
  {
    labelKey: 'msg.alt.cpu',
    operations: [{ kind: 'value', ref: { fieldId: 'f_cpu' }, value: string('c40') }],
  },
];

/** The `f_plan` domain: `gold` needs eight cores, `bronze` needs nothing. */
function planField(members: Partial<FieldOption>): CompiledField {
  return {
    fieldId: 'f_plan',
    primitive: 'string',
    control: 'select',
    options: [
      { code: 'gold', labelKey: 'msg.plan.gold', ...members },
      { code: 'bronze', labelKey: 'msg.plan.bronze' },
    ],
  };
}

function schema(
  fields: readonly CompiledField[],
  rules: readonly CompiledRule[] = [],
): CompiledSchema {
  return { schemaId: SCHEMA_ID, schemaVersion: 1, exprVersion: 1, fields, rules };
}

describe('the three states of a declared option', () => {
  const REASON: Partial<FieldOption> = {
    availableWhen: atLeast('f_cores', 8),
    unavailableMessageKey: 'msg.plan.reason',
    unavailableParams: { cores: path('f_cores') },
  };

  it('offers a code whose condition decided true', () => {
    const state = describeFormState(schema([CORES, planField(REASON)]), {
      values: { f_cores: 8 },
    });
    // A decided-true condition states no answer at all: the code is simply offered.
    expect(state.fields.find((field) => field.fieldId === 'f_plan')?.unavailableOptions).toBe(
      undefined,
    );
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('states an offered code whose condition decided false, with its reason', () => {
    const state = describeFormState(schema([CORES, planField(REASON)]), {
      values: { f_cores: 4 },
    });
    // The record holds no plan, so the unavailable code blocks nothing: the domain states it may
    // not offer it, which is what a control paints as a disabled choice.
    expect(state.fields.find((field) => field.fieldId === 'f_plan')?.unavailableOptions).toEqual([
      {
        code: 'gold',
        state: 'unavailable',
        messageKey: 'msg.plan.reason',
        params: { cores: 4 },
      },
    ]);
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('blocks a held unavailable code with its reason and keeps the chosen value', () => {
    const compiled = schema([CORES, planField(REASON)]);
    const state = describeFormState(compiled, { values: { f_cores: 4, f_plan: 'gold' } });
    expect(state.blockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_plan',
        code: 'gold',
        messageKey: 'msg.plan.reason',
        params: { cores: 4 },
      },
    ]);
    expect(state.verdict).toBe('BLOCKED');
    // The value is retained: readiness states that the held code may not be used, and the engine
    // neither clears it nor rewrites the record.
    expect(state.fields.find((field) => field.fieldId === 'f_plan')?.value).toEqual({
      kind: 'value',
      value: 'gold',
    });
    // The code is in the offered domain, so it is never reported as invalid.
    expect(state.blockers.filter((blocker) => blocker.kind === 'invalidOption')).toEqual([]);
  });

  it('states an undetermined code and makes a held one an open question', () => {
    // The condition reads an unanswered field, so the comparison decides nothing.
    const compiled = schema([CORES, planField(REASON)]);
    const state = describeFormState(compiled, { values: { f_plan: 'gold' } });
    expect(state.fields.find((field) => field.fieldId === 'f_plan')?.unavailableOptions).toEqual([
      { code: 'gold', state: 'undetermined', cause: 'unknown' },
    ]);
    expect(state.undeterminedChecks).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_plan',
        code: 'gold',
        labelKey: 'msg.plan.gold',
        cause: 'unknown',
      },
    ]);
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('UNDETERMINED');
    // Never available, and never silently blocked as an invalid code.
    expect(state.blockers.filter((blocker) => blocker.kind === 'invalidOption')).toEqual([]);
  });

  it('leaves an unheld undetermined code out of the verdict', () => {
    const state = describeFormState(schema([CORES, planField(REASON)]), {
      values: { f_plan: 'bronze' },
    });
    expect(state.fields.find((field) => field.fieldId === 'f_plan')?.unavailableOptions).toEqual([
      { code: 'gold', state: 'undetermined', cause: 'unknown' },
    ]);
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('reports a server-deferred condition as a deferred cause', () => {
    const state = describeFormState(
      schema([CORES, planField(REASON)]),
      { values: { f_plan: 'gold' }, redacted: [{ fieldId: 'f_cores' }] },
      {},
    );
    expect(state.undeterminedChecks).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_plan',
        code: 'gold',
        labelKey: 'msg.plan.gold',
        cause: 'deferred',
      },
    ]);
    expect(state.verdict).toBe('UNDETERMINED');
  });

  it('answers a thrown condition as undetermined rather than available', () => {
    // `len()` of an integer raises. A hand-built artifact can carry it; the engine fails closed.
    const raising: Partial<FieldOption> = {
      availableWhen: { kind: 'call', op: 'len', args: [path('f_cores')] },
    };
    const state = describeFormState(schema([CORES, planField(raising)]), {
      values: { f_cores: 4, f_plan: 'gold' },
    });
    expect(state.undeterminedChecks).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_plan',
        code: 'gold',
        labelKey: 'msg.plan.gold',
        cause: 'unknown',
      },
    ]);
    expect(state.verdict).toBe('UNDETERMINED');
  });

  it('answers a non-boolean condition as undetermined', () => {
    const nonBoolean: Partial<FieldOption> = { availableWhen: integer(3) };
    const compiled = schema([CORES, planField(nonBoolean)]);
    const state = describeFormState(compiled, { values: { f_plan: 'gold' } });
    expect(state.undeterminedChecks).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_plan',
        code: 'gold',
        labelKey: 'msg.plan.gold',
        cause: 'unknown',
      },
    ]);
    expect(state.verdict).toBe('UNDETERMINED');
  });

  it('reads the value a computed writer produced before deciding availability', () => {
    const effective: CompiledField = {
      fieldId: 'f_effective_cores',
      primitive: 'integer',
      control: 'integer',
    };
    const compiled = schema(
      [CORES, effective, planField({ availableWhen: atLeast('f_effective_cores', 8) })],
      [
        {
          ruleId: 'r_effective_cores',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_effective_cores',
          evaluateOn: 'client',
          expr: path('f_cores'),
        },
      ],
    );
    const state = describeFormState(compiled, {
      values: { f_cores: 4, f_plan: 'gold' },
    });
    expect(state.fields.find((field) => field.fieldId === 'f_effective_cores')?.value).toEqual({
      kind: 'value',
      value: 4,
    });
    expect(state.blockers).toEqual([
      { kind: 'unavailableOption', fieldId: 'f_plan', code: 'gold' },
    ]);
  });
});

describe('an option code of each primitive keys the held value', () => {
  it('keys a boolean code as the declaration spells it', () => {
    const field: CompiledField = {
      fieldId: 'f_gift',
      primitive: 'boolean',
      control: 'radio',
      options: [
        { code: 'true', labelKey: 'msg.gift.yes' },
        { code: 'false', labelKey: 'msg.gift.no', availableWhen: atLeast('f_cores', 40) },
      ],
    };
    const state = describeFormState(schema([CORES, field]), {
      values: { f_cores: 4, f_gift: false },
    });
    expect(state.blockers).toEqual([
      { kind: 'unavailableOption', fieldId: 'f_gift', code: 'false' },
    ]);
    expect(state.fields.find((entry) => entry.fieldId === 'f_gift')?.value).toEqual({
      kind: 'value',
      value: false,
    });
  });

  it('keys an integer code as the number the declaration states', () => {
    const field: CompiledField = {
      fieldId: 'f_seats',
      primitive: 'integer',
      control: 'select',
      options: [
        { code: 1, labelKey: 'msg.seats.one', availableWhen: atLeast('f_cores', 40) },
        { code: 2, labelKey: 'msg.seats.two' },
      ],
    };
    const state = describeFormState(schema([CORES, field]), { values: { f_cores: 4, f_seats: 1 } });
    expect(state.blockers).toEqual([{ kind: 'unavailableOption', fieldId: 'f_seats', code: 1 }]);
    expect(state.fields.find((entry) => entry.fieldId === 'f_seats')?.value).toEqual({
      kind: 'value',
      value: 1,
    });
    // The code the answer states is the integer the declaration wrote, not a text spelling of the
    // wire value: the two are different option codes.
    expect(state.fields.find((entry) => entry.fieldId === 'f_seats')?.unavailableOptions).toEqual([
      { code: 1, state: 'unavailable' },
    ]);
  });

  it('keys a duration code as the amount in the declared unit', () => {
    const field: CompiledField = {
      fieldId: 'f_wait',
      primitive: 'duration',
      control: 'select',
      unit: 'minutes',
      options: [
        { code: 30, labelKey: 'msg.wait.thirty', availableWhen: atLeast('f_cores', 40) },
        { code: 60, labelKey: 'msg.wait.sixty' },
      ],
    };
    const state = describeFormState(schema([CORES, field]), {
      values: { f_cores: 4, f_wait: { amount: 30, unit: 'minutes' } },
    });
    expect(state.blockers).toEqual([{ kind: 'unavailableOption', fieldId: 'f_wait', code: 30 }]);
    // The value the record holds is a duration, and it is the one that stays.
    expect(state.fields.find((entry) => entry.fieldId === 'f_wait')?.value).toEqual({
      kind: 'value',
      value: { amount: 30, unit: 'minutes' },
    });
  });

  it('keys a duration code against the item value a multi-select holds', () => {
    const field: CompiledField = {
      fieldId: 'f_waits',
      primitive: 'array',
      items: { primitive: 'duration', unit: 'minutes' },
      control: 'multiselect',
      options: [
        { code: 30, labelKey: 'msg.wait.thirty', availableWhen: atLeast('f_cores', 40) },
        { code: 60, labelKey: 'msg.wait.sixty' },
      ],
    };
    const state = describeFormState(schema([CORES, field]), {
      values: { f_cores: 4, f_waits: [{ amount: 30, unit: 'minutes' }] },
    });
    expect(state.blockers).toEqual([{ kind: 'unavailableOption', fieldId: 'f_waits', code: 30 }]);
    expect(state.fields.find((entry) => entry.fieldId === 'f_waits')?.unavailableOptions).toEqual([
      { code: 30, state: 'unavailable' },
    ]);
  });
});

describe('a multi-select domain', () => {
  it('states one blocker for every held code the domain refuses', () => {
    const TAGS: CompiledField = {
      fieldId: 'f_tags',
      primitive: 'array',
      items: { primitive: 'string' },
      control: 'multiselect',
      options: [
        { code: 'a', labelKey: 'msg.tag.a', availableWhen: atLeast('f_cores', 8) },
        { code: 'b', labelKey: 'msg.tag.b', availableWhen: atLeast('f_cores', 8) },
        { code: 'c', labelKey: 'msg.tag.c' },
      ],
    };
    const state = describeFormState(schema([CORES, TAGS]), {
      values: { f_cores: 4, f_tags: ['a', 'c', 'b'] },
    });
    // Each held code is its own blocker, in declaration order, so a host can name the choice the
    // record may not keep. The offered, unheld code `c` blocks nothing.
    expect(state.blockers).toEqual([
      { kind: 'unavailableOption', fieldId: 'f_tags', code: 'a' },
      { kind: 'unavailableOption', fieldId: 'f_tags', code: 'b' },
    ]);
    expect(state.verdict).toBe('BLOCKED');
  });
});

describe("an unavailable option's alternatives", () => {
  const REASON: Partial<FieldOption> = {
    availableWhen: atLeast('f_cores', 8),
    suggests: SWITCH_CPU,
  };

  it('evaluates the held unavailable code into concrete operations', () => {
    const state = describeFormState(
      schema([CORES, CPU, planField(REASON)]),
      {
        values: { f_cores: 4, f_plan: 'gold' },
        access: [{ fieldId: 'f_cpu', access: 'read_write' }],
      },
      {},
    );
    expect(state.blockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_plan',
        code: 'gold',
        suggestions: [
          {
            labelKey: 'msg.alt.cpu',
            operations: [{ kind: 'value', ref: { fieldId: 'f_cpu' }, value: 'c40' }],
          },
        ],
      },
    ]);
    // Nothing is applied: the engine offers data and writes no value of its own.
    expect(state.fields.find((field) => field.fieldId === 'f_cpu')?.value).toEqual({
      kind: 'absent',
    });
  });

  it('offers no alternative for a code the record does not hold', () => {
    const others: FieldOption[] = [
      {
        code: 'silver',
        labelKey: 'msg.plan.silver',
        availableWhen: atLeast('f_cores', 8),
        suggests: [
          {
            labelKey: 'msg.alt.note',
            operations: [{ kind: 'value', ref: { fieldId: 'f_note' }, value: string('silver') }],
          },
        ],
      },
    ];
    const field: CompiledField = {
      fieldId: 'f_plan',
      primitive: 'string',
      control: 'select',
      options: [...(planField(REASON).options ?? []), ...others],
    };
    const state = describeFormState(schema([CORES, CPU, NOTE, field]), {
      values: { f_cores: 4, f_plan: 'gold' },
      access: [
        { fieldId: 'f_cpu', access: 'read_write' },
        { fieldId: 'f_note', access: 'read_write' },
      ],
    });
    const blocker = state.blockers.find((entry) => entry.kind === 'unavailableOption');
    if (blocker?.kind !== 'unavailableOption') throw new Error('no unavailable blocker');
    // The list of unavailable codes states both, and only the held code's alternative travels.
    expect(state.fields.find((entry) => entry.fieldId === 'f_plan')?.unavailableOptions).toEqual([
      { code: 'gold', state: 'unavailable' },
      { code: 'silver', state: 'unavailable' },
    ]);
    expect(blocker.suggestions?.map((suggestion) => suggestion.labelKey)).toEqual(['msg.alt.cpu']);
  });

  it('omits an alternative whose value expression reads a masked value', () => {
    const readsSecret: Partial<FieldOption> = {
      availableWhen: atLeast('f_cores', 8),
      suggests: [
        {
          labelKey: 'msg.alt.secret',
          operations: [{ kind: 'value', ref: { fieldId: 'f_note' }, value: path('f_secret') }],
        },
      ],
    };
    const state = describeFormState(
      schema([CORES, SECRET, NOTE, planField(readsSecret)]),
      {
        values: { f_cores: 4, f_plan: 'gold', f_secret: 'classified' },
        access: [{ fieldId: 'f_secret', access: 'masked' }],
      },
      {},
    );
    expect(state.blockers).toEqual([
      { kind: 'unavailableOption', fieldId: 'f_plan', code: 'gold' },
    ]);
    expect(JSON.stringify(state.blockers)).not.toContain('classified');
  });

  it('omits a masked value even when the overlay lets expressions read it', () => {
    const state = describeFormState(
      schema([
        SECRET,
        NOTE,
        planField({
          availableWhen: boolean(false),
          suggests: [
            {
              labelKey: 'msg.alt.secret',
              operations: [{ kind: 'value', ref: { fieldId: 'f_note' }, value: path('f_secret') }],
            },
          ],
        }),
      ]),
      {
        values: { f_plan: 'gold', f_secret: 'classified' },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
          allowMaskedRead: ['f_secret'],
        },
      },
    );
    // The read lift is for deciding expressions, never for delivering their operands as a write.
    expect(state.blockers).toEqual([
      { kind: 'unavailableOption', fieldId: 'f_plan', code: 'gold' },
    ]);
    expect(JSON.stringify(state.blockers)).not.toContain('classified');
  });

  it('omits an alternative that targets a hidden binding, whole', () => {
    const writesSecret: Partial<FieldOption> = {
      availableWhen: atLeast('f_cores', 8),
      suggests: [
        {
          labelKey: 'msg.alt.both',
          operations: [
            { kind: 'value', ref: { fieldId: 'f_cpu' }, value: string('c40') },
            { kind: 'value', ref: { fieldId: 'f_secret' }, value: string('overwritten') },
          ],
        },
      ],
    };
    const state = describeFormState(
      schema([CORES, CPU, SECRET, planField(writesSecret)]),
      {
        values: { f_cores: 4, f_plan: 'gold', f_secret: 'classified' },
        access: [{ fieldId: 'f_secret', access: 'hidden' }],
      },
      {},
    );
    // A disabled stub naming the hidden target would still be an answer about a value the reader
    // may not see, so the alternative is absent rather than partial.
    expect(state.blockers).toEqual([
      { kind: 'unavailableOption', fieldId: 'f_plan', code: 'gold' },
    ]);
    expect(JSON.stringify(state)).not.toContain('classified');
  });

  it('omits an alternative that targets a masked binding', () => {
    const writesSecret: Partial<FieldOption> = {
      availableWhen: atLeast('f_cores', 8),
      suggests: [
        {
          labelKey: 'msg.alt.secret',
          operations: [{ kind: 'value', ref: { fieldId: 'f_secret' }, value: string('x') }],
        },
      ],
    };
    const state = describeFormState(schema([CORES, SECRET, planField(writesSecret)]), {
      values: { f_cores: 4, f_plan: 'gold', f_secret: 'classified' },
      access: [{ fieldId: 'f_secret', access: 'masked' }],
    });
    expect(state.blockers).toEqual([
      { kind: 'unavailableOption', fieldId: 'f_plan', code: 'gold' },
    ]);
    expect(JSON.stringify(state.blockers)).not.toContain('classified');
  });

  it('omits an alternative that targets a redacted binding', () => {
    const writesSecret: Partial<FieldOption> = {
      availableWhen: atLeast('f_cores', 8),
      suggests: [
        {
          labelKey: 'msg.alt.secret',
          operations: [{ kind: 'value', ref: { fieldId: 'f_secret' }, value: string('x') }],
        },
      ],
    };
    const state = describeFormState(schema([CORES, SECRET, planField(writesSecret)]), {
      values: { f_cores: 4, f_plan: 'gold' },
      redacted: [{ fieldId: 'f_secret' }],
    });
    expect(state.blockers).toEqual([
      { kind: 'unavailableOption', fieldId: 'f_plan', code: 'gold' },
    ]);
  });

  it('keeps an alternative whose target is visibly read-only, marked disabled', () => {
    const state = describeFormState(
      schema([CORES, CPU, planField(REASON)]),
      {
        values: { f_cores: 4, f_plan: 'gold' },
        access: [{ fieldId: 'f_cpu', access: 'read_only' }],
      },
      {},
    );
    expect(state.blockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_plan',
        code: 'gold',
        suggestions: [
          {
            labelKey: 'msg.alt.cpu',
            operations: [{ kind: 'value', ref: { fieldId: 'f_cpu' }, value: 'c40' }],
            disabledReason: 'read_only',
          },
        ],
      },
    ]);
  });

  it('evaluates a value written to one scalar-array element against the item domain', () => {
    const scores: CompiledField = {
      fieldId: 'f_scores',
      primitive: 'array',
      items: { primitive: 'integer' },
      options: [
        { code: 0, labelKey: 'msg.score.zero' },
        { code: 1, labelKey: 'msg.score.one' },
      ],
    };
    const suggestion: Partial<FieldOption> = {
      availableWhen: boolean(false),
      suggests: [
        {
          labelKey: 'msg.alt.score',
          operations: [
            {
              kind: 'value',
              ref: { fieldId: 'f_scores', rowKey: 1 },
              value: integer(0),
            },
          ],
        },
      ],
    };
    const state = describeFormState(schema([scores, planField(suggestion)]), {
      values: { f_scores: [1], f_plan: 'gold' },
      access: [{ fieldId: 'f_scores', access: 'read_write' }],
    });
    expect(state.blockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_plan',
        code: 'gold',
        suggestions: [
          {
            labelKey: 'msg.alt.score',
            operations: [{ kind: 'value', ref: { fieldId: 'f_scores', rowKey: 1 }, value: 0 }],
          },
        ],
      },
    ]);
  });

  it('keeps a nested scalar-array member target at the whole-array domain', () => {
    const groups: CompiledField = {
      fieldId: 'f_groups',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_group_code' },
      fields: [
        { fieldId: 'f_group_code', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_group_scores',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'integer' },
        },
      ],
    };
    const suggestion: Partial<FieldOption> = {
      availableWhen: boolean(false),
      suggests: [
        {
          labelKey: 'msg.alt.scores',
          operations: [
            {
              kind: 'value',
              ref: { fieldId: 'f_group_scores', rowKey: 'g1' },
              value: { kind: 'list', items: [integer(1), integer(2)] },
            },
          ],
        },
      ],
    };
    const state = describeFormState(schema([groups, planField(suggestion)]), {
      values: {
        f_groups: [{ f_group_code: 'g1', f_group_scores: [0] }],
        f_plan: 'gold',
      },
      access: [
        { fieldId: 'f_groups', access: 'read_write' },
        { fieldId: 'f_group_scores', access: 'read_write' },
      ],
    });
    const blocker = state.blockers.find((entry) => entry.kind === 'unavailableOption');
    if (blocker?.kind !== 'unavailableOption') throw new Error('no unavailable blocker');
    expect(blocker.suggestions).toEqual([
      {
        labelKey: 'msg.alt.scores',
        operations: [
          {
            kind: 'value',
            ref: { fieldId: 'f_group_scores', rowKey: 'g1' },
            value: [1, 2],
          },
        ],
      },
    ]);
  });

  it('evaluates every operation kind into concrete data', () => {
    const EXTRA: CompiledField = { fieldId: 'f_extra', primitive: 'string', control: 'text' };
    const ITEMS: CompiledField = {
      fieldId: 'f_items',
      primitive: 'array',
      control: 'multiselect',
      rowKey: { mode: 'natural', fieldId: 'f_item_key' },
      fields: [
        { fieldId: 'f_item_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_item_value', primitive: 'string', control: 'text' },
      ],
    };
    const every: Partial<FieldOption> = {
      availableWhen: atLeast('f_cores', 8),
      suggests: [
        {
          labelKey: 'msg.alt.every',
          operations: [
            { kind: 'value', ref: { fieldId: 'f_cpu' }, value: string('c40') },
            { kind: 'null', ref: { fieldId: 'f_note' } },
            { kind: 'remove', ref: { fieldId: 'f_extra' } },
            {
              kind: 'append',
              fieldId: 'f_items',
              row: { f_item_key: string('new'), f_item_value: string('added') },
            },
            { kind: 'removeRow', fieldId: 'f_items', rowKey: 'old' },
          ],
        },
      ],
    };
    const state = describeFormState(
      schema([CORES, CPU, NOTE, EXTRA, ITEMS, planField(every)]),
      {
        values: { f_cores: 4, f_plan: 'gold' },
        access: [
          { fieldId: 'f_cpu', access: 'read_write' },
          { fieldId: 'f_note', access: 'read_write' },
          { fieldId: 'f_extra', access: 'read_write' },
          { fieldId: 'f_items', access: 'read_write' },
          { fieldId: 'f_item_key', access: 'read_write' },
          { fieldId: 'f_item_value', access: 'read_write' },
        ],
      },
      {},
    );
    const blocker = state.blockers.find((entry) => entry.kind === 'unavailableOption');
    if (blocker?.kind !== 'unavailableOption') throw new Error('no unavailable blocker');
    expect(blocker.suggestions).toEqual([
      {
        labelKey: 'msg.alt.every',
        operations: [
          { kind: 'value', ref: { fieldId: 'f_cpu' }, value: 'c40' },
          { kind: 'null', ref: { fieldId: 'f_note' } },
          { kind: 'remove', ref: { fieldId: 'f_extra' } },
          {
            kind: 'append',
            fieldId: 'f_items',
            row: { f_item_key: 'new', f_item_value: 'added' },
          },
          { kind: 'removeRow', fieldId: 'f_items', rowKey: 'old' },
        ],
      },
    ]);
  });
});

describe('a host-loaded page that marks an item unavailable', () => {
  const HOST: CompiledField = {
    fieldId: 'f_choice',
    primitive: 'string',
    control: 'select',
    optionSource: { kind: 'host', sourceId: 's_choice' },
  };

  function domainOf(item: OptionItem): ReadonlyMap<string, readonly OptionItem[]> {
    return new Map([['f_choice', [item]]]);
  }

  it('states the item and blocks the held code, with the reason the host supplied', () => {
    const state = describeFormState(
      schema([HOST]),
      { values: { f_choice: 'a-first' } },
      {},
      {
        optionDomains: domainOf({
          value: 'a-first',
          labelKey: 'option.a',
          available: false,
          unavailableMessageKey: 'msg.host.reason',
          unavailableParams: { code: 'a-first' },
        }),
      },
    );
    expect(state.fields[0]?.unavailableOptions).toEqual([
      {
        code: 'a-first',
        state: 'unavailable',
        messageKey: 'msg.host.reason',
        params: { code: 'a-first' },
      },
    ]);
    expect(state.blockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_choice',
        code: 'a-first',
        messageKey: 'msg.host.reason',
        params: { code: 'a-first' },
      },
    ]);
    expect(state.verdict).toBe('BLOCKED');
    expect(state.fields[0]?.value).toEqual({ kind: 'value', value: 'a-first' });
  });

  it('states no message key when the host supplies no reason', () => {
    const state = describeFormState(
      schema([HOST]),
      { values: { f_choice: 'a-first' } },
      {},
      { optionDomains: domainOf({ value: 'a-first', labelKey: 'option.a', available: false }) },
    );
    // The host writes the sentence: the blocker states the code and no invented key.
    expect(state.blockers).toEqual([
      { kind: 'unavailableOption', fieldId: 'f_choice', code: 'a-first' },
    ]);
  });

  it('leaves an item the page does not mark unavailable out of the answer', () => {
    const state = describeFormState(
      schema([HOST]),
      { values: { f_choice: 'a-first' } },
      {},
      { optionDomains: domainOf({ value: 'a-first', labelKey: 'option.a' }) },
    );
    expect(state.fields[0]?.unavailableOptions).toBe(undefined);
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('keeps an unheld unavailable item out of the verdict', () => {
    const state = describeFormState(
      schema([HOST]),
      { values: { f_choice: 'b-second' } },
      {},
      {
        optionDomains: new Map([
          [
            'f_choice',
            [
              { value: 'a-first', labelKey: 'option.a', available: false },
              { value: 'b-second', labelKey: 'option.b' },
            ] as const,
          ],
        ]),
      },
    );
    expect(state.fields[0]?.unavailableOptions).toEqual([
      { code: 'a-first', state: 'unavailable' },
    ]);
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('maps a boolean page item on a string domain rather than dropping it', () => {
    // The metamodel refuses `optionSource` on a `boolean` declaration, so a compiler-admitted
    // artifact cannot state that shape. Host data is not schema-validated, though, and a
    // malformed page must not silently grant availability: the shape is mapped to the code the
    // declaration spells rather than dropped.
    const state = describeFormState(
      schema([HOST]),
      { values: { f_choice: 'a-first' } },
      {},
      {
        optionDomains: domainOf({
          value: true,
          labelKey: 'option.yes',
          available: false,
          unavailableMessageKey: 'msg.host.reason',
        }),
      },
    );
    expect(state.fields[0]?.unavailableOptions).toEqual([
      { code: 'true', state: 'unavailable', messageKey: 'msg.host.reason' },
    ]);
  });

  it('maps a duration page item on a string domain rather than dropping it', () => {
    const state = describeFormState(
      schema([HOST]),
      { values: { f_choice: 'a-first' } },
      {},
      {
        optionDomains: domainOf({
          value: { amount: 30, unit: 'minutes' },
          labelKey: 'option.thirty',
          available: false,
        }),
      },
    );
    expect(state.fields[0]?.unavailableOptions).toEqual([{ code: 30, state: 'unavailable' }]);
  });

  it('states no code for a record-valued page item the code contract cannot name', () => {
    // `UnavailableOption.code` is `string | number`, and a `money` item's value has no spelling
    // there, so the host's `available: false` is not stated for it. The limitation is real and
    // pinned deliberately: widening the code contract is a follow-up, not a silent guess.
    const state = describeFormState(
      schema([HOST]),
      { values: {} },
      {},
      {
        optionDomains: domainOf({
          value: { minor: '100', currency: 'USD', scale: 2 },
          labelKey: 'option.money',
          available: false,
        }),
      },
    );
    expect(state.fields[0]?.unavailableOptions).toBeUndefined();
    expect(state.blockers).toEqual([]);
  });

  it('still blocks a held code an incomplete domain marks unavailable', () => {
    const item: OptionItem = {
      value: 'a-first',
      labelKey: 'option.a',
      available: false,
      unavailableMessageKey: 'msg.host.reason',
    };
    const state = describeFormState(
      schema([HOST]),
      { values: { f_choice: 'a-first' } },
      {},
      {
        optionDomains: new Map<string, OptionDomainEntry>([
          ['f_choice', { items: [item], complete: false }],
        ]),
      },
    );
    expect(state.fields[0]?.unavailableOptions).toEqual([
      { code: 'a-first', state: 'unavailable', messageKey: 'msg.host.reason' },
    ]);
    expect(state.blockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_choice',
        code: 'a-first',
        messageKey: 'msg.host.reason',
      },
    ]);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('keeps the record-valued availability limitation on an incomplete domain', () => {
    const state = describeFormState(
      schema([HOST]),
      { values: {} },
      {},
      {
        optionDomains: new Map<string, OptionDomainEntry>([
          [
            'f_choice',
            {
              items: [
                {
                  value: { minor: '100', currency: 'USD', scale: 2 },
                  labelKey: 'option.money',
                  available: false,
                },
              ],
              complete: false,
            },
          ],
        ]),
      },
    );
    expect(state.fields[0]?.unavailableOptions).toBeUndefined();
    expect(state.blockers).toEqual([]);
  });

  it('blocks the close-out gate from the same host page', () => {
    const gated: CompiledSchema = {
      ...schema([HOST]),
      primaryGateId: 'g_close',
      rules: [
        {
          ruleId: 'g_close',
          kind: 'gate',
          scope: 'record',
          evaluateOn: 'client',
          messageKey: 'gate.close',
          expr: boolean(true),
          gate: { items: [], hard: false },
        },
      ],
    };
    const gate = evaluateGate(gated, { values: { f_choice: 'a-first' } }, {}, [], {
      optionDomains: domainOf({
        value: 'a-first',
        labelKey: 'option.a',
        available: false,
      }),
    });
    expect(gate.hasGate && gate.outcome).toBe('BLOCKED');
  });

  it('states a row member its page marks unavailable, keyed by the row', () => {
    const ROWS: CompiledField = {
      fieldId: 'f_rows',
      primitive: 'array',
      control: 'multiselect',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_pick',
          primitive: 'string',
          control: 'select',
          optionSource: { kind: 'host', sourceId: 's_pick' },
        },
      ],
    };
    const state = describeFormState(
      schema([ROWS]),
      {
        values: {
          f_rows: [
            { f_row_key: 'a', f_pick: 'x' },
            { f_row_key: 'b', f_pick: 'y' },
          ],
        },
      },
      {},
      {
        // One page per row: the store keys a row member's domain by its binding key.
        optionDomains: new Map([
          [
            'f_pick@string:a',
            [
              {
                value: 'x',
                labelKey: 'option.a',
                available: false,
                unavailableMessageKey: 'msg.reason',
              },
            ],
          ],
          ['f_pick@string:b', [{ value: 'y', labelKey: 'option.b' }]],
        ]),
      },
    );
    expect(state.blockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_pick',
        rowKey: 'a',
        code: 'x',
        messageKey: 'msg.reason',
      },
    ]);
    const rows = state.fields.find((field) => field.fieldId === 'f_pick')?.rows ?? [];
    expect(rows.map((row) => row.rowKey)).toEqual(['a', 'b']);
    expect(rows[0]?.unavailableOptions).toEqual([
      { code: 'x', state: 'unavailable', messageKey: 'msg.reason' },
    ]);
    // The page for the other row states nothing unavailable, so that row states no answer.
    expect(rows[1]?.unavailableOptions).toBe(undefined);
  });

  it('blocks an unavailable code held by a multi-select member of a record array', () => {
    const rows: CompiledField = {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_tags',
          primitive: 'array',
          items: { primitive: 'string' },
          control: 'multiselect',
          optionSource: { kind: 'host', sourceId: 's_tags' },
        },
      ],
    };
    const state = describeFormState(
      schema([rows]),
      { values: { f_rows: [{ f_row_key: 'r1', f_tags: ['a', 'b'] }] } },
      {},
      {
        optionDomains: new Map([
          [
            'f_tags@string:r1',
            [
              { value: 'a', labelKey: 'option.a', available: false },
              { value: 'b', labelKey: 'option.b' },
            ],
          ],
        ]),
      },
    );
    expect(
      state.fields.find((field) => field.fieldId === 'f_tags')?.rows?.[0]?.unavailableOptions,
    ).toEqual([{ code: 'a', state: 'unavailable' }]);
    expect(state.blockers).toEqual([
      { kind: 'unavailableOption', fieldId: 'f_tags', rowKey: 'r1', code: 'a' },
    ]);
    expect(state.verdict).toBe('BLOCKED');
  });
});

describe('a declared option on a record-array member', () => {
  const LINES: CompiledField = {
    fieldId: 'f_lines',
    primitive: 'array',
    control: 'multiselect',
    rowKey: { mode: 'natural', fieldId: 'f_code' },
    fields: [
      { fieldId: 'f_code', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_size',
        primitive: 'string',
        control: 'select',
        options: [
          { code: 's', labelKey: 'msg.size.small' },
          {
            code: 'm',
            labelKey: 'msg.size.medium',
            availableWhen: {
              kind: 'compare',
              op: '!=',
              args: [path('$it.f_code'), string('FREE')],
            },
            unavailableMessageKey: 'msg.size.reason',
            suggests: [
              {
                labelKey: 'msg.alt.size',
                operations: [
                  {
                    kind: 'value',
                    ref: { fieldId: 'f_size', rowKey: 'current' },
                    value: string('s'),
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  it('states availability per row and names the row its blocker belongs to', () => {
    const state = describeFormState(schema([LINES]), {
      values: {
        f_lines: [
          { f_code: 'FREE', f_size: 'm' },
          { f_code: 'PAID', f_size: 'm' },
        ],
      },
      access: [
        { fieldId: 'f_lines', access: 'read_write' },
        { fieldId: 'f_size', access: 'read_write' },
      ],
    });
    const size = state.fields.find((field) => field.fieldId === 'f_size');
    // A member holds one domain per row, so the field-level entry states no answer of its own.
    expect(size?.unavailableOptions).toBe(undefined);
    expect(size?.rows?.map((row) => row.unavailableOptions)).toEqual([
      [{ code: 'm', state: 'unavailable', messageKey: 'msg.size.reason' }],
      undefined,
    ]);
    expect(state.blockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_size',
        rowKey: 'FREE',
        code: 'm',
        messageKey: 'msg.size.reason',
        suggestions: [
          {
            labelKey: 'msg.alt.size',
            operations: [{ kind: 'value', ref: { fieldId: 'f_size', rowKey: 'FREE' }, value: 's' }],
          },
        ],
      },
    ]);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('exposes one row’s availability through the engine binding snapshot', () => {
    const session = createEngine(schema([LINES]), {
      input: {
        values: {
          f_lines: [
            { f_code: 'FREE', f_size: 'm' },
            { f_code: 'PAID', f_size: 'm' },
          ],
        },
        access: [
          { fieldId: 'f_lines', access: 'read_write' },
          { fieldId: 'f_size', access: 'read_write' },
        ],
      },
      ports: {},
    });
    expect(session.getField('f_size', 'FREE').unavailableOptions).toEqual([
      { code: 'm', state: 'unavailable', messageKey: 'msg.size.reason' },
    ]);
    expect(session.getField('f_size', 'PAID').unavailableOptions).toBe(undefined);
  });

  it('reads an item writer’s value when deciding which code the row holds', () => {
    const computedLines: CompiledField = {
      ...LINES,
      fields: (LINES.fields ?? []).map((member) =>
        member.fieldId === 'f_size'
          ? {
              ...member,
              options: (member.options ?? []).map((option) => {
                const { suggests: _suggestions, ...withoutSuggestions } = option;
                return withoutSuggestions;
              }),
            }
          : member,
      ),
    };
    const state = describeFormState(
      schema(
        [computedLines],
        [
          {
            ruleId: 'r_size',
            kind: 'compute',
            scope: 'item',
            fieldId: 'f_lines',
            targetFieldId: 'f_size',
            evaluateOn: 'client',
            expr: string('m'),
          },
        ],
      ),
      {
        values: { f_lines: [{ f_code: 'FREE' }] },
        access: [
          { fieldId: 'f_lines', access: 'read_write' },
          { fieldId: 'f_size', access: 'read_write' },
        ],
      },
    );
    expect(state.fields.find((field) => field.fieldId === 'f_size')?.rows?.[0]?.value).toEqual({
      kind: 'value',
      value: 'm',
    });
    expect(state.blockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_size',
        rowKey: 'FREE',
        code: 'm',
        messageKey: 'msg.size.reason',
      },
    ]);
  });

  it('leaves the row values untouched', () => {
    const input = {
      values: {
        f_lines: [
          { f_code: 'FREE', f_size: 'm' },
          { f_code: 'PAID', f_size: 'm' },
        ],
      },
    };
    const state = describeFormState(schema([LINES]), input);
    expect(state.fields.find((field) => field.fieldId === 'f_size')?.rows?.[0]?.value).toEqual({
      kind: 'value',
      value: 'm',
    });
    // The record is not rewritten: the engine states the refusal and nothing else.
    expect(input.values.f_lines[0]?.f_size).toBe('m');
  });

  it('states one row-less open question when no row can be keyed', () => {
    // Two rows sharing a natural key identify neither, so no row carries an availability answer
    // and no blocker can name the row the value lives in. A declared condition still cannot be
    // read as available: the member states one row-less undetermined check, and the verdict is
    // undetermined rather than a silent `SUBMIT`.
    const values = {
      f_lines: [
        { f_code: 'DUP', f_size: 'm' },
        { f_code: 'DUP', f_size: 'm' },
      ],
    };
    const state = describeFormState(schema([LINES]), { values });
    expect(state.fields.find((field) => field.fieldId === 'f_size')?.rows).toEqual([]);
    // The member has no row, so its answer is stated beside the field's domain rather than on
    // a row: the state must not leave `unavailableOptions` undefined, which reads as "every
    // code is available" while the verdict is `UNDETERMINED` (`ENGINE-7.1.7`).
    expect(state.fields.find((field) => field.fieldId === 'f_size')?.unavailableOptions).toEqual([
      { code: 'm', state: 'undetermined', cause: 'unknown' },
    ]);
    expect(state.blockers).toEqual([]);
    expect(state.undeterminedChecks).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_size',
        code: 'm',
        labelKey: 'msg.size.medium',
        cause: 'unknown',
      },
    ]);
    expect(state.verdict).toBe('UNDETERMINED');
    const session = createEngine(schema([LINES]), { input: { values }, ports: {} });
    expect(session.getField('f_size').unavailableOptions).toEqual([
      { code: 'm', state: 'undetermined', cause: 'unknown' },
    ]);
    expect(session.getFormState().undeterminedChecks).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_size',
        code: 'm',
        labelKey: 'msg.size.medium',
        cause: 'unknown',
      },
    ]);
  });

  it('records the row-less cause when a refused cell sits beside duplicate keys', () => {
    // The list read raises on the refused `f_gate` cell, and the rows-beside-refusal fallback
    // cannot key the duplicated natural keys either. Neither cause may leave the conditioned
    // code silently absent: the member states one row-less open question and the verdict is
    // `UNDETERMINED`, never `SUBMIT`.
    const state = describeFormState(schema([GATED]), {
      values: {
        f_lines: [
          { f_code: 'DUP', f_gate: 42, f_size: 'm' },
          { f_code: 'DUP', f_gate: 'open', f_size: 'm' },
        ],
      },
    });
    expect(state.fields.find((field) => field.fieldId === 'f_size')?.rows).toEqual([]);
    expect(state.fields.find((field) => field.fieldId === 'f_size')?.unavailableOptions).toEqual([
      { code: 'm', state: 'undetermined', cause: 'unknown' },
    ]);
    expect(state.blockers.filter((blocker) => blocker.kind === 'unavailableOption')).toEqual([]);
    expect(state.undeterminedChecks).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_size',
        code: 'm',
        labelKey: 'msg.size.medium',
        cause: 'unknown',
      },
    ]);
    // The refused cell is its own decided `invalidOption` blocker, so the verdict is not
    // `SUBMIT` for that reason too; the answer this case restores is the row-less open question
    // the refused read would otherwise leave silently absent.
    expect(state.blockers.some((blocker) => blocker.kind === 'invalidOption')).toBe(true);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('keeps the verdict undetermined when the device cannot read a row holding an unconditioned code', () => {
    // The row read is `DEFERRED` because the server withheld a sibling, so the code the binding
    // holds is the value the device could not read. The binding therefore states every
    // conditioned code as held: even a code the record does hold unconditionally cannot make
    // readiness claim it is available, because the row it lives in was never read.
    const LINES_WITH_SECRET: CompiledField = {
      ...GATED,
      fields: [
        ...(GATED.fields ?? []),
        { fieldId: 'f_secret', primitive: 'string', control: 'text' },
      ],
    };
    const state = describeFormState(schema([LINES_WITH_SECRET]), {
      values: { f_lines: [{ f_code: 'FREE', f_gate: 'closed', f_size: 's', f_secret: 's' }] },
      redacted: [{ fieldId: 'f_secret' }],
    });
    expect(state.undeterminedChecks).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_size',
        rowKey: 'FREE',
        code: 'm',
        labelKey: 'msg.size.medium',
        cause: 'deferred',
      },
    ]);
    expect(state.verdict).toBe('UNDETERMINED');
  });

  /** A row member whose condition reads a declared sibling, so a row can be undecided. */
  const GATED: CompiledField = {
    fieldId: 'f_lines',
    primitive: 'array',
    control: 'multiselect',
    rowKey: { mode: 'natural', fieldId: 'f_code' },
    fields: [
      { fieldId: 'f_code', primitive: 'string', control: 'text' },
      { fieldId: 'f_gate', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_size',
        primitive: 'string',
        control: 'select',
        options: [
          { code: 's', labelKey: 'msg.size.small' },
          {
            code: 'm',
            labelKey: 'msg.size.medium',
            availableWhen: {
              kind: 'compare',
              op: '==',
              args: [path('$it.f_gate'), string('open')],
            },
          },
        ],
      },
    ],
  };

  it('names the row of a held undetermined code', () => {
    // The condition reads a declared sibling the record does not hold, so the device cannot say
    // whether the code may be used; the row, the code and the cause are all attributable.
    const state = describeFormState(schema([GATED]), {
      values: { f_lines: [{ f_code: 'FREE', f_size: 'm' }] },
    });
    expect(state.undeterminedChecks).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_size',
        rowKey: 'FREE',
        code: 'm',
        labelKey: 'msg.size.medium',
        cause: 'unknown',
      },
    ]);
    expect(state.verdict).toBe('UNDETERMINED');
  });

  it('leaves a row with a redacted sibling undetermined rather than available', () => {
    // The list read answers `DEFERRED` because one member is a value the server withheld, so no
    // condition on that row can be evaluated against the raw record: the row is incomplete. The
    // held code's condition would decide false on the raw cell, and absence from the binding map
    // used to read as available. Every conditioned option on the row is undetermined with the
    // read's own cause, and readiness is `UNDETERMINED` rather than `SUBMIT`.
    const LINES_WITH_SECRET: CompiledField = {
      ...GATED,
      fields: [
        ...(GATED.fields ?? []),
        { fieldId: 'f_secret', primitive: 'string', control: 'text' },
      ],
    };
    const state = describeFormState(schema([LINES_WITH_SECRET]), {
      values: { f_lines: [{ f_code: 'FREE', f_gate: 'closed', f_size: 'm', f_secret: 's' }] },
      redacted: [{ fieldId: 'f_secret' }],
    });
    expect(state.undeterminedChecks).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_size',
        rowKey: 'FREE',
        code: 'm',
        labelKey: 'msg.size.medium',
        cause: 'deferred',
      },
    ]);
    // No blocker states the held code or the row key as a decided failure.
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('UNDETERMINED');
  });

  it('reads a refused cell as undetermined rather than losing the rows beside it', () => {
    // One cell the declaration refuses refuses the whole-list read, so the rows would be lost with
    // it. They are not: the rows the record still addresses keep their answers, and the refused
    // cell is undetermined — never available, never absent — so a condition reading it answers
    // `UNKNOWN` (`RULES-7.1.1`).
    const state = describeFormState(schema([GATED]), {
      values: {
        f_lines: [
          { f_code: 'FREE', f_gate: 'open', f_size: 'm' },
          { f_code: 'PAID', f_gate: 42, f_size: 's' },
        ],
      },
    });
    const size = state.fields.find((field) => field.fieldId === 'f_size');
    expect(size?.rows?.map((row) => row.rowKey)).toEqual(['FREE', 'PAID']);
    expect(size?.rows?.map((row) => row.unavailableOptions)).toEqual([
      // `$it.f_gate` is `open`, so the condition decided the row's `m` is available.
      undefined,
      [{ code: 'm', state: 'undetermined', cause: 'unknown' }],
    ]);
    // The second row holds `s`, so the undecided `m` is nothing the record holds: availability
    // states no blocker of its own. The refused cell states its own refusal, which is the
    // record's business and not availability's.
    expect(state.blockers.filter((blocker) => blocker.kind === 'unavailableOption')).toEqual([]);
    expect(state.blockers.some((blocker) => blocker.kind === 'invalidOption')).toBe(true);
  });

  it('states no row availability when a writer owns the natural row identity', () => {
    const keyed: CompiledField = {
      ...LINES,
      fields: [
        ...(LINES.fields ?? []),
        { fieldId: 'f_broken', primitive: 'string', control: 'text' },
      ],
    };
    const compiled = schema(
      [keyed],
      [
        {
          ruleId: 'r_rekey',
          kind: 'compute',
          scope: 'item',
          fieldId: 'f_lines',
          targetFieldId: 'f_code',
          evaluateOn: 'client',
          expr: string('REKEYED'),
        },
      ],
    );
    for (const broken of ['valid', 42]) {
      const snapshot = evaluateForm(compiled, {
        values: { f_lines: [{ f_code: 'FREE', f_size: 'm', f_broken: broken }] },
      });
      // `addressRows` states no mode when a writer owns the natural key: the submitted key and
      // the writer's key are not two identities a snapshot may choose between. Availability must
      // make the same answer on both the strict read and the rows-beside-refusal fallback.
      expect(snapshot.optionAvailability.size).toBe(0);
    }
  });

  it('reads a nested item writer beside a refused cell', () => {
    const nested: CompiledField = {
      ...GATED,
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_broken', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_details',
          primitive: 'record',
          fields: [{ fieldId: 'f_gate', primitive: 'string', control: 'text' }],
        },
        {
          fieldId: 'f_size',
          primitive: 'string',
          control: 'select',
          options: [
            { code: 's', labelKey: 'msg.size.small' },
            {
              code: 'm',
              labelKey: 'msg.size.medium',
              availableWhen: {
                kind: 'compare',
                op: '==',
                args: [path('$it.f_details.f_gate'), string('open')],
              },
            },
          ],
        },
      ],
    };
    const state = describeFormState(
      schema(
        [nested],
        [
          {
            ruleId: 'r_gate',
            kind: 'compute',
            scope: 'item',
            fieldId: 'f_lines',
            targetFieldId: 'f_gate',
            evaluateOn: 'client',
            expr: string('open'),
          },
        ],
      ),
      {
        values: {
          f_lines: [
            {
              f_code: 'FREE',
              f_details: { f_gate: 'closed' },
              f_broken: 42,
              f_size: 'm',
            },
          ],
        },
      },
    );
    // The refused list leaves the nested writer undetermined. Availability must read that same
    // answer, not turn the submitted `closed` value the writer owns into a decided refusal.
    expect(state.fields.find((field) => field.fieldId === 'f_gate')?.rows?.[0]).toMatchObject({
      value: { kind: 'absent' },
      computation: { kind: 'undetermined', status: 'UNKNOWN' },
    });
    expect(
      state.fields.find((field) => field.fieldId === 'f_size')?.rows?.[0]?.unavailableOptions,
    ).toEqual([{ code: 'm', state: 'undetermined', cause: 'unknown' }]);
    expect(state.blockers.filter((blocker) => blocker.kind === 'unavailableOption')).toEqual([]);
    expect(state.undeterminedChecks).toContainEqual({
      kind: 'unavailableOption',
      fieldId: 'f_size',
      rowKey: 'FREE',
      code: 'm',
      labelKey: 'msg.size.medium',
      cause: 'unknown',
    });
    expect(state.blockers.some((blocker) => blocker.kind === 'invalidOption')).toBe(true);
  });

  it('withholds a masked sibling of a refused cell without blocking its option', () => {
    // A row whose cell is refused is read beside access as well: the sibling it may not read is
    // removed before a condition can see it. That access-only `UNKNOWN` is skipped in readiness,
    // so it leaves the option available rather than opening a question (`RULES-2.1.1`).
    const state = describeFormState(schema([GATED]), {
      values: {
        f_lines: [
          { f_code: 'FREE', f_gate: 'open', f_size: 'm' },
          { f_code: 'PAID', f_gate: 'secret', f_size: 42 },
        ],
      },
      access: [
        { fieldId: 'f_gate', access: 'masked' },
        { fieldId: 'f_gate', rowKey: 'PAID', access: 'masked' },
      ],
    });
    expect(
      state.fields.find((field) => field.fieldId === 'f_size')?.rows?.[1]?.unavailableOptions,
    ).toBeUndefined();
    expect(state.undeterminedChecks).not.toContainEqual(
      expect.objectContaining({ kind: 'unavailableOption', rowKey: 'PAID' }),
    );
    expect(JSON.stringify(state)).not.toContain('secret');
  });

  it('keeps visible nested gates decidable beside a masked member and a refused cell', () => {
    const nested: CompiledField = {
      ...GATED,
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_broken', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_details',
          primitive: 'record',
          fields: [
            { fieldId: 'f_gate', primitive: 'string', control: 'text' },
            { fieldId: 'f_secret', primitive: 'string', control: 'text' },
          ],
        },
        {
          fieldId: 'f_size',
          primitive: 'string',
          control: 'select',
          options: [
            { code: 's', labelKey: 'msg.size.small' },
            {
              code: 'm',
              labelKey: 'msg.size.medium',
              availableWhen: {
                kind: 'compare',
                op: '==',
                args: [path('$it.f_details.f_gate'), string('open')],
              },
            },
          ],
        },
      ],
    };
    const state = describeFormState(schema([nested]), {
      values: {
        f_lines: [
          {
            f_code: 'FREE',
            f_details: { f_gate: 'open', f_secret: 'first' },
            f_size: 'm',
          },
          {
            f_code: 'PAID',
            f_details: { f_gate: 'closed', f_secret: 'second' },
            f_broken: 42,
            f_size: 'm',
          },
        ],
      },
      access: [
        { fieldId: 'f_secret', access: 'read_write' },
        { fieldId: 'f_secret', rowKey: 'PAID', access: 'masked' },
      ],
    });
    expect(
      state.fields
        .find((field) => field.fieldId === 'f_size')
        ?.rows?.map((row) => ({
          rowKey: row.rowKey,
          unavailableOptions: row.unavailableOptions,
        })),
    ).toEqual([
      { rowKey: 'FREE', unavailableOptions: undefined },
      {
        rowKey: 'PAID',
        unavailableOptions: [{ code: 'm', state: 'unavailable' }],
      },
    ]);
    expect(state.undeterminedChecks.filter((check) => check.kind === 'unavailableOption')).toEqual(
      [],
    );
    expect(JSON.stringify(state)).not.toContain('second');
  });

  it('does not key a fallback answer by a masked natural key', () => {
    const snapshot = evaluateForm(schema([GATED]), {
      values: {
        f_lines: [
          { f_code: 'secret-key', f_gate: 'open', f_size: 'm' },
          { f_code: 'PAID', f_gate: 42, f_size: 's' },
        ],
      },
      access: [{ fieldId: 'f_code', access: 'masked' }],
    });
    // The ordinary row reader cannot name a row whose identity is withheld. The fallback must
    // reach the same answer rather than spelling that identity in an availability map key.
    expect(snapshot.optionAvailability.size).toBe(0);
    expect(JSON.stringify([...snapshot.optionAvailability])).not.toContain('secret-key');
  });

  it('marks a removeRow alternative read-only when its resolved row is read-only', () => {
    const dropping: CompiledField = {
      ...LINES,
      fields: (LINES.fields ?? []).map((member) =>
        member.fieldId === 'f_size'
          ? {
              ...member,
              options: (member.options ?? []).map((option) =>
                option.code === 'm'
                  ? {
                      ...option,
                      suggests: [
                        {
                          labelKey: 'msg.alt.drop',
                          operations: [
                            { kind: 'removeRow', fieldId: 'f_lines', rowKey: 'current' },
                          ],
                        },
                      ],
                    }
                  : option,
              ),
            }
          : member,
      ),
    };
    const state = describeFormState(schema([dropping]), {
      values: { f_lines: [{ f_code: 'FREE', f_size: 'm' }] },
      access: [
        { fieldId: 'f_lines', access: 'read_write' },
        { fieldId: 'f_lines', rowKey: 'FREE', access: 'read_only' },
        { fieldId: 'f_size', access: 'read_write' },
      ],
    });
    expect(state.blockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_size',
        rowKey: 'FREE',
        code: 'm',
        messageKey: 'msg.size.reason',
        suggestions: [
          {
            labelKey: 'msg.alt.drop',
            operations: [{ kind: 'removeRow', fieldId: 'f_lines', rowKey: 'FREE' }],
            disabledReason: 'read_only',
          },
        ],
      },
    ]);
  });

  it('resolves the current row of a removeRow operation', () => {
    const dropping: CompiledField = {
      ...LINES,
      fields: (LINES.fields ?? []).map((member) =>
        member.fieldId === 'f_size'
          ? {
              ...member,
              options: (member.options ?? []).map((option) =>
                option.code === 'm'
                  ? {
                      ...option,
                      suggests: [
                        {
                          labelKey: 'msg.alt.drop',
                          operations: [
                            { kind: 'removeRow', fieldId: 'f_lines', rowKey: 'current' },
                          ],
                        },
                      ],
                    }
                  : option,
              ),
            }
          : member,
      ),
    };
    const state = describeFormState(schema([dropping]), {
      values: { f_lines: [{ f_code: 'FREE', f_size: 'm' }] },
      access: [
        { fieldId: 'f_lines', access: 'read_write' },
        { fieldId: 'f_size', access: 'read_write' },
      ],
    });
    const blocker = state.blockers.find((entry) => entry.kind === 'unavailableOption');
    if (blocker?.kind !== 'unavailableOption') throw new Error('no unavailable blocker');
    // The symbolic row is resolved before the report states it, so a host applies a key and not
    // a word only the engine understands.
    expect(blocker.suggestions).toEqual([
      {
        labelKey: 'msg.alt.drop',
        operations: [{ kind: 'removeRow', fieldId: 'f_lines', rowKey: 'FREE' }],
      },
    ]);
  });
});

describe('an availability condition that reads a withheld value', () => {
  it('leaves the option available and discloses nothing', () => {
    const field = planField({
      availableWhen: {
        kind: 'compare',
        op: '==',
        args: [path('f_secret'), string('open')],
      },
    });
    const state = describeFormState(
      schema([SECRET, field]),
      {
        values: { f_plan: 'gold', f_secret: 'classified' },
        access: [{ fieldId: 'f_secret', access: 'masked' }],
      },
      {},
    );
    // The condition's only undecided cause is a read this device may never perform, so it is
    // not a code it may refuse: no respondent action decides it, the option stays available as
    // far as this device can tell, and no blocker or open question names it (`RULES-7.1.1`).
    expect(state.fields.find((entry) => entry.fieldId === 'f_plan')?.unavailableOptions).toBe(
      undefined,
    );
    expect(state.blockers).toEqual([]);
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
    expect(JSON.stringify(state)).not.toContain('classified');
  });

  it('stays undetermined when a refused read does not explain a thrown condition', () => {
    const field = planField({
      availableWhen: {
        kind: 'and',
        args: [path('f_secret'), { kind: 'call', op: 'len', args: [path('f_cores')] }],
      },
    });
    const state = describeFormState(
      schema([SECRET, CORES, field]),
      {
        values: { f_plan: 'gold', f_secret: 'classified', f_cores: 4 },
        access: [{ fieldId: 'f_secret', access: 'masked' }],
      },
      {},
    );
    // The masked read is present, but `len(integer)` is the engine failure that left the
    // condition undecided. An access refusal must not turn that failure into availability.
    expect(state.undeterminedChecks).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_plan',
        code: 'gold',
        labelKey: 'msg.plan.gold',
        cause: 'unknown',
      },
    ]);
    expect(state.verdict).toBe('UNDETERMINED');
    expect(JSON.stringify(state)).not.toContain('classified');
  });

  it('stays undetermined when the condition also read a redacted input', () => {
    const field = planField({
      availableWhen: {
        kind: 'and',
        args: [
          {
            kind: 'compare',
            op: '==',
            args: [path('f_secret'), string('open')],
          },
          atLeast('f_cores', 8),
        ],
      },
    });
    const state = describeFormState(
      schema([SECRET, CORES, field]),
      {
        values: { f_plan: 'gold', f_secret: 'classified' },
        access: [{ fieldId: 'f_secret', access: 'masked' }],
        redacted: [{ fieldId: 'f_cores' }],
      },
      {},
    );
    // The redacted comparison is a server handoff, not proof that only an access refusal left
    // the condition undecided. The held code cannot become available on that basis.
    expect(state.undeterminedChecks).toContainEqual(
      expect.objectContaining({
        kind: 'unavailableOption',
        fieldId: 'f_plan',
        code: 'gold',
      }),
    );
    expect(state.verdict).toBe('UNDETERMINED');
    expect(JSON.stringify(state)).not.toContain('classified');
  });

  it('stays undetermined when the condition also read an unfilled input', () => {
    const field = planField({
      availableWhen: {
        kind: 'and',
        args: [
          {
            kind: 'compare',
            op: '==',
            args: [path('f_secret'), string('open')],
          },
          atLeast('f_cores', 8),
        ],
      },
    });
    const state = describeFormState(
      schema([SECRET, CORES, field]),
      {
        values: { f_plan: 'gold', f_secret: 'classified' },
        access: [{ fieldId: 'f_secret', access: 'masked' }],
      },
      {},
    );
    // `f_cores` is readable and holds nothing, so the record can still settle the condition.
    expect(state.undeterminedChecks).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_plan',
        code: 'gold',
        labelKey: 'msg.plan.gold',
        cause: 'unknown',
      },
    ]);
    expect(state.verdict).toBe('UNDETERMINED');
    expect(JSON.stringify(state)).not.toContain('classified');
  });
});

describe('an artifact whose options declare no condition', () => {
  it('states no availability answer at all', () => {
    const state = describeFormState(schema([CPU, planField({})]), { values: { f_plan: 'gold' } });
    expect(state.fields.find((field) => field.fieldId === 'f_plan')?.unavailableOptions).toBe(
      undefined,
    );
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
    // Availability is snapshot state, never a report member: a domain whose codes all stand states
    // nothing in the sealed report either (`RULES-7.1.2`).
    expect(JSON.stringify(state.report)).not.toContain('unavailable');
  });
});

describe('the admission doors', () => {
  /** A close-out gate that passes on its own, so the held code is the only cause. */
  const DOOR: CompiledSchema = {
    ...schema([
      CORES,
      planField({ availableWhen: atLeast('f_cores', 8), unavailableMessageKey: 'msg.plan.reason' }),
    ]),
    primaryGateId: 'g_close',
    rules: [
      {
        ruleId: 'g_close',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'gate.close',
        expr: boolean(true),
        gate: { items: [], hard: false },
      },
    ],
  };

  it('blocks the submission and leaves the sealed report alone', () => {
    const outcome = evaluateSubmission(DOOR, { values: { f_cores: 4, f_plan: 'gold' } });
    expect(outcome.outcome).toBe('evaluated');
    if (outcome.outcome === 'refused') return;
    expect(outcome.readiness.verdict).toBe('BLOCKED');
    expect(outcome.readiness.blockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_plan',
        code: 'gold',
        messageKey: 'msg.plan.reason',
      },
    ]);
    // Availability is snapshot state, never a report member: the sealed report states the gate
    // and nothing about what a control may offer now (`RULES-7.1.2`).
    expect(outcome.report.status).toBe('PASS');
    expect(JSON.stringify(outcome.report)).not.toContain('unavailableOption');
  });

  it('states the same held-code blocker through submissionVerdict', () => {
    const decision = submissionVerdict(DOOR, { values: { f_cores: 4, f_plan: 'gold' } });
    expect(decision.outcome).toBe('BLOCKED');
    if (decision.outcome !== 'BLOCKED') return;
    expect(decision.form.blockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_plan',
        code: 'gold',
        messageKey: 'msg.plan.reason',
      },
    ]);
  });

  it('folds the held code into the close-out gate verdict', () => {
    const gate = evaluateGate(DOOR, { values: { f_cores: 4, f_plan: 'gold' } });
    expect(gate.hasGate && gate.outcome).toBe('BLOCKED');
  });

  it('leaves the gate open when every held code is available', () => {
    const gate = evaluateGate(DOOR, { values: { f_cores: 48, f_plan: 'gold' } });
    expect(gate.hasGate && gate.outcome).toBe('OPEN');
  });
});

describe('a session pass', () => {
  /** The laptop shape the reactive edge exists for: the processor decides which memory is offered. */
  const REACTIVE: CompiledSchema = schema([
    CORES,
    {
      fieldId: 'f_ram',
      primitive: 'string',
      control: 'select',
      options: [
        { code: 'r64', labelKey: 'msg.ram.r64' },
        {
          code: 'r128',
          labelKey: 'msg.ram.r128',
          availableWhen: atLeast('f_cores', 40),
          unavailableMessageKey: 'msg.ram.reason',
        },
      ],
    },
  ]);

  const ACCESS = [
    { fieldId: 'f_cores', access: 'read_write' as const },
    { fieldId: 'f_ram', access: 'read_write' as const },
  ];

  it('re-derives the availability a dependency write moved', () => {
    const session = createEngine(REACTIVE, {
      input: { values: { f_cores: 8 }, access: ACCESS },
      ports: {},
    });
    expect(session.getField('f_ram').unavailableOptions).toEqual([
      { code: 'r128', state: 'unavailable', messageKey: 'msg.ram.reason' },
    ]);

    // No rule reads the processor, so the rule closure cannot see this edge: the declaration's
    // own expression is what makes the entry stale, and a pass that reused it would offer a code
    // the record no longer supports.
    expect(session.setValue({ fieldId: 'f_cores' }, 48, 'user').outcome).toBe('committed');
    expect(session.getField('f_ram').unavailableOptions).toBe(undefined);
  });

  it('re-derives availability when a context root its condition reads moves', () => {
    const contextual: CompiledSchema = {
      ...schema([
        planField({
          availableWhen: {
            kind: 'compare',
            op: '==',
            args: [path('context.region'), string('north')],
          },
        }),
      ]),
      context: { roots: [{ path: 'region', primitive: 'string' }] },
    };
    const session = createEngine(contextual, {
      input: { values: { f_plan: 'gold' }, context: { region: 'north' } },
      ports: {},
    });
    expect(session.getField('f_plan').unavailableOptions).toBe(undefined);

    expect(session.setContext('region', 'south').outcome).toBe('committed');
    expect(session.getField('f_plan').unavailableOptions).toEqual([
      { code: 'gold', state: 'unavailable' },
    ]);
    expect(session.getFormState().blockers).toEqual([
      { kind: 'unavailableOption', fieldId: 'f_plan', code: 'gold' },
    ]);

    expect(session.setContext('region', 'north').outcome).toBe('committed');
    expect(session.getField('f_plan').unavailableOptions).toBe(undefined);
    expect(session.getFormState().blockers).toEqual([]);
  });

  it('states and then clears the blocker of a held code as the record moves', () => {
    const session = createEngine(REACTIVE, {
      input: { values: { f_cores: 8, f_ram: 'r128' }, access: ACCESS },
      ports: {},
    });
    expect(session.getFormState().blockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_ram',
        code: 'r128',
        messageKey: 'msg.ram.reason',
      },
    ]);
    expect(session.getFormState().verdict).toBe('BLOCKED');

    // Changing the processor makes the held code available, so the blocker clears and the value
    // stays exactly as the user chose it.
    expect(session.setValue({ fieldId: 'f_cores' }, 48, 'user').outcome).toBe('committed');
    expect(session.getFormState().blockers).toEqual([]);
    expect(session.getFormState().verdict).toBe('SUBMIT');
    expect(session.getField('f_ram').value).toEqual({ kind: 'value', value: 'r128' });
  });
});

describe('availability at a declared row scale', () => {
  // Hang guard for 5,000-10,000 row AST-budget cases under V8 coverage instrumentation.
  const ROW_SCALE_GUARD_MS = 30_000;

  it(
    'keeps every row decidable when two conditions spend their row-scaled allowance',
    () => {
      const conjuncts = Array.from({ length: 39 }, () => atLeast('f_cores', 0));
      const condition: ExprNode = {
        kind: 'and',
        args: [...conjuncts, atLeast('f_cores', 8)],
      };
      const rows: CompiledField = {
        fieldId: 'f_lines',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        fields: [
          { fieldId: 'f_code', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_size',
            primitive: 'string',
            control: 'select',
            options: [
              { code: 'm', labelKey: 'msg.size.medium', availableWhen: condition },
              { code: 'l', labelKey: 'msg.size.large', availableWhen: condition },
            ],
          },
        ],
      };
      const snapshot = evaluateForm(schema([CORES, rows]), {
        values: {
          f_cores: 4,
          f_lines: Array.from({ length: 10_000 }, (_, index) => ({
            f_code: `r${String(index)}`,
            f_size: 'm',
          })),
        },
      });
      // Each condition visits 121 nodes per row. The artifact's row-scaled budget is 1.28 million
      // nodes, so one condition fits and two must not charge one shared allowance and turn the
      // remaining rows UNKNOWN. This is a node-count contract, never a wall-clock assertion.
      expect(snapshot.optionAvailability.size).toBe(10_000);
      for (const binding of snapshot.optionAvailability.values()) {
        expect(binding.options.map((option) => option.kind)).toEqual([
          'unavailable',
          'unavailable',
        ]);
      }
    },
    ROW_SCALE_GUARD_MS,
  );

  it(
    'keeps the decided answer when its alternative crosses a node budget',
    () => {
      const predicate: ExprNode = {
        kind: 'and',
        args: Array.from({ length: 200 }, () => atLeast('row.f_qty', 0)),
      };
      const expensive: ExprNode = {
        kind: 'call',
        op: 'all',
        args: [
          {
            kind: 'comprehension',
            binder: { name: 'row' },
            source: path('f_rows'),
            predicate,
          },
        ],
      };
      const rows: CompiledField = {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        fields: [
          { fieldId: 'f_code', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        ],
      };
      const eligible: CompiledField = {
        fieldId: 'f_eligible',
        primitive: 'boolean',
        control: 'checkbox',
      };
      const plan = planField({
        availableWhen: boolean(false),
        suggests: [
          {
            labelKey: 'msg.alt.expensive',
            operations: [{ kind: 'value', ref: { fieldId: 'f_eligible' }, value: expensive }],
          },
        ],
      });
      const state = describeFormState(schema([rows, eligible, plan]), {
        values: {
          f_rows: Array.from({ length: 5_000 }, (_, index) => ({
            f_code: `r${String(index)}`,
            f_qty: 0,
          })),
          f_plan: 'gold',
        },
      });
      // The condition decided `FAIL` before the alternative was read. An auxiliary expression
      // that crossed the budget cannot un-decide it: the option stays unavailable with no
      // alternative, and the held code stays a decided blocker (`RULES-6.1.3`, `RULES-7.1.4`).
      expect(state.undeterminedChecks).toEqual([]);
      expect(state.blockers).toEqual([
        { kind: 'unavailableOption', fieldId: 'f_plan', code: 'gold' },
      ]);
      expect(state.verdict).toBe('BLOCKED');
    },
    ROW_SCALE_GUARD_MS,
  );
});

describe('a boolean literal condition', () => {
  it('keeps a decided-true option available and blocks a decided-false one', () => {
    const offered = describeFormState(schema([planField({ availableWhen: boolean(true) })]), {
      values: { f_plan: 'gold' },
    });
    expect(offered.fields.find((field) => field.fieldId === 'f_plan')?.unavailableOptions).toBe(
      undefined,
    );
    expect(offered.verdict).toBe('SUBMIT');

    const refused = describeFormState(schema([planField({ availableWhen: boolean(false) })]), {
      values: { f_plan: 'gold' },
    });
    expect(refused.blockers).toEqual([
      { kind: 'unavailableOption', fieldId: 'f_plan', code: 'gold' },
    ]);
  });
});

describe('delivery access decides the domain answer and the held code', () => {
  const REASON: Partial<FieldOption> = {
    availableWhen: atLeast('f_cores', 8),
    unavailableMessageKey: 'msg.plan.reason',
    unavailableParams: { cores: path('f_cores') },
  };
  const compiled = schema([CORES, planField(REASON)]);

  it('states the domain answer and no held code for a masked field the read lift opens', () => {
    const input = {
      values: { f_cores: 4, f_plan: 'gold' },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write' as const,
        rules: [{ kind: 'exact' as const, match: 'f_plan', access: 'masked' as const }],
        allowMaskedRead: ['f_plan'],
      },
    };
    // `allowMaskedRead` answers the condition, and the declaration's domain is still what a
    // control paints, so `gold` is stated unavailable with its reason. The value delivery
    // withholds names no held code, so readiness cannot block on it (`ACCESS-1.3.4`).
    const state = describeFormState(compiled, input);
    expect(state.fields.find((field) => field.fieldId === 'f_plan')?.unavailableOptions).toEqual([
      {
        code: 'gold',
        state: 'unavailable',
        messageKey: 'msg.plan.reason',
        params: { cores: 4 },
      },
    ]);
    const session = createEngine(compiled, { input, ports: {} });
    expect(session.getField('f_plan').unavailableOptions).toEqual([
      {
        code: 'gold',
        state: 'unavailable',
        messageKey: 'msg.plan.reason',
        params: { cores: 4 },
      },
    ]);
    expect(state.blockers).toEqual([]);
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('states the domain answer and no held code for a write-only field', () => {
    const input = {
      values: { f_cores: 4, f_plan: 'gold' },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write' as const,
        rules: [{ kind: 'exact' as const, match: 'f_plan', access: 'write_only' as const }],
      },
    };
    // A stored `write_only` field is delivered and fillable, so the reader may fill it and the
    // domain must still say `gold` is not choosable. Its held value is withheld, so no held
    // code is named and readiness states no blocker.
    const state = describeFormState(compiled, input);
    expect(state.fields.find((field) => field.fieldId === 'f_plan')?.unavailableOptions).toEqual([
      {
        code: 'gold',
        state: 'unavailable',
        messageKey: 'msg.plan.reason',
        params: { cores: 4 },
      },
    ]);
    expect(state.fields.find((field) => field.fieldId === 'f_plan')?.fillable).toBe(true);
    const session = createEngine(compiled, { input, ports: {} });
    expect(session.getField('f_plan').unavailableOptions).toEqual([
      {
        code: 'gold',
        state: 'unavailable',
        messageKey: 'msg.plan.reason',
        params: { cores: 4 },
      },
    ]);
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('states no domain answer for a hidden field', () => {
    const state = describeFormState(compiled, {
      values: { f_cores: 4, f_plan: 'gold' },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_plan', access: 'hidden' }],
      },
    });
    // A hidden field is not delivered at all: there is no control to paint a domain on.
    expect(state.fields.find((field) => field.fieldId === 'f_plan')?.unavailableOptions).toBe(
      undefined,
    );
    expect(state.blockers).toEqual([]);
  });

  it('states no domain answer for a redacted field', () => {
    const state = describeFormState(compiled, {
      values: { f_cores: 4, f_plan: 'gold' },
      redacted: [{ fieldId: 'f_plan' }],
    });
    expect(state.fields.find((field) => field.fieldId === 'f_plan')?.unavailableOptions).toBe(
      undefined,
    );
    expect(state.blockers).toEqual([]);
  });

  it('keys no row by a natural key delivery withholds', () => {
    const rows: CompiledField = {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_pick',
          primitive: 'string',
          control: 'select',
          options: [
            { code: 'gold', labelKey: 'msg.pick.gold', availableWhen: boolean(false) },
            { code: 'bronze', labelKey: 'msg.pick.bronze' },
          ],
        },
      ],
    };
    const compiled = schema([rows]);
    const input = {
      values: { f_rows: [{ f_row_key: 'secret-key', f_pick: 'gold' }] },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write' as const,
        rules: [{ kind: 'exact' as const, match: 'f_row_key', access: 'masked' as const }],
        allowMaskedRead: ['f_row_key'],
      },
    };
    const snapshot = evaluateForm(compiled, input);
    expect(snapshot.optionAvailability.size).toBe(0);
    const state = describeFormState(compiled, input);
    expect(state.blockers).toEqual([]);
    expect(JSON.stringify(state.blockers)).not.toContain('secret-key');
    expect(JSON.stringify(state.blockers)).not.toContain('"gold"');
  });
});

describe('a lifted row member a payload would quote', () => {
  const equal = (left: ExprNode, right: ExprNode): ExprNode => ({
    kind: 'compare',
    op: '==',
    args: [left, right],
  });

  const ROWS: CompiledField = {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_secret', primitive: 'string', control: 'text' },
      { fieldId: 'f_len', primitive: 'integer', control: 'integer' },
      {
        fieldId: 'f_pick',
        primitive: 'string',
        control: 'select',
        options: [
          {
            code: 'gold',
            labelKey: 'msg.pick.gold',
            availableWhen: boolean(false),
            unavailableMessageKey: 'msg.pick.reason',
            unavailableParams: { secret: path('$it.f_secret') },
            suggests: [
              {
                labelKey: 'msg.alt.secret',
                operations: [
                  { kind: 'value', ref: { fieldId: 'f_pick' }, value: path('$it.f_secret') },
                ],
              },
            ],
          },
          {
            code: 'silver',
            labelKey: 'msg.pick.silver',
            availableWhen: equal(path('$it.f_secret'), string('classified')),
          },
          { code: 'bronze', labelKey: 'msg.pick.bronze' },
        ],
      },
    ],
  };

  const COMPILED = schema(
    [ROWS],
    [
      {
        ruleId: 'r_len',
        kind: 'compute',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_len',
        evaluateOn: 'client',
        expr: { kind: 'call', op: 'len', args: [path('$it.f_secret')] },
      },
    ],
  );

  const OVERLAY = {
    accessVersion: 1,
    defaultAccess: 'read_write' as const,
    rules: [{ kind: 'exact' as const, match: 'f_secret', access: 'masked' as const }],
    allowMaskedRead: ['f_secret'],
  };

  const input = (fPick: string) => ({
    values: { f_rows: [{ f_key: 'a', f_secret: 'classified', f_pick: fPick }] },
    overlay: OVERLAY,
  });

  it('drops the reason, the blocker payload and the alternative that would quote it', () => {
    const state = describeFormState(COMPILED, input('gold'));
    const pick = state.fields.find((field) => field.fieldId === 'f_pick');
    expect(pick?.rows?.[0]?.unavailableOptions).toEqual([
      { code: 'gold', state: 'unavailable', messageKey: 'msg.pick.reason', paramsWithheld: true },
      { code: 'silver', state: 'undetermined', cause: 'unknown' },
    ]);
    const blocker = state.blockers.find((entry) => entry.kind === 'unavailableOption');
    if (blocker?.kind !== 'unavailableOption') throw new Error('no unavailable blocker');
    expect(blocker.params).toBeUndefined();
    expect(blocker.paramsWithheld).toBe(true);
    expect(blocker.suggestions).toBeUndefined();
    expect(JSON.stringify(state.blockers)).not.toContain('classified');
    // The read lift is still a read: an expression that computes with the value decides.
    expect(state.fields.find((field) => field.fieldId === 'f_len')?.rows?.[0]?.computation).toEqual(
      { kind: 'value', value: 10 },
    );

    const session = createEngine(COMPILED, { input: input('bronze'), ports: {} });
    const proposed = session.propose([
      { kind: 'value', ref: { fieldId: 'f_pick', rowKey: 'a' }, value: 'gold', origin: 'user' },
    ]);
    if (proposed.outcome !== 'proposed') throw new Error('the proposal was refused');
    const added = proposed.delta.addedBlockers.find((entry) => entry.kind === 'unavailableOption');
    if (added?.kind !== 'unavailableOption') throw new Error('no added unavailable blocker');
    expect(added.params).toBeUndefined();
    expect(added.suggestions).toBeUndefined();
    expect(JSON.stringify(proposed.delta)).not.toContain('classified');
  });
});

describe('an append suggestion and the access of the row it writes', () => {
  const ITEMS: CompiledField = {
    fieldId: 'f_items',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_item_key' },
    fields: [
      { fieldId: 'f_item_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_item_value', primitive: 'string', control: 'text' },
    ],
  };

  it('omits an alternative whose appended row carries a withheld member', () => {
    const state = describeFormState(
      schema([
        ITEMS,
        planField({
          availableWhen: boolean(false),
          suggests: [
            {
              labelKey: 'msg.alt.row',
              operations: [
                {
                  kind: 'append',
                  fieldId: 'f_items',
                  row: { f_item_key: string('new'), f_item_value: string('added') },
                },
              ],
            },
          ],
        }),
      ]),
      {
        values: { f_plan: 'gold' },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [
            { kind: 'exact', match: 'f_item_value', access: 'masked' },
            { kind: 'exact', match: 'f_items', access: 'read_write' },
          ],
        },
      },
    );
    expect(state.blockers).toEqual([
      { kind: 'unavailableOption', fieldId: 'f_plan', code: 'gold' },
    ]);
    expect(JSON.stringify(state.blockers)).not.toContain('added');
  });
});

describe('the row walk the availability pass performs', () => {
  it('refuses an over-cap row walk instead of deciding each row undetermined', () => {
    const rows: CompiledField = {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_pick',
          primitive: 'string',
          control: 'select',
          options: [
            { code: 'm', labelKey: 'msg.m', availableWhen: boolean(true) },
            { code: 'l', labelKey: 'msg.l', availableWhen: boolean(true) },
          ],
        },
      ],
    };
    const produced: ExprNode = {
      kind: 'list',
      items: Array.from({ length: 10_001 }, (_, index) => ({
        kind: 'literal' as const,
        domain: 'record' as const,
        value: { f_code: `r${String(index)}`, f_pick: 'm' },
      })),
    };
    const compiled: CompiledSchema = {
      ...schema([rows]),
      rules: [
        {
          ruleId: 'r_rows',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_rows',
          evaluateOn: 'client',
          expr: produced,
        },
      ],
    };
    // The submitted record declares no row, so the budget admits ten thousand. A writer that
    // produces more is the same over-cap source an item rule refuses before binding: the pass
    // stops rather than materialising a row it could not have admitted.
    let caught: unknown;
    try {
      evaluateForm(compiled, { values: {} });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AxiomError);
    if (!(caught instanceof AxiomError)) throw new Error('expected a budget refusal');
    expect(caught.code).toBe('COST_BUDGET_EXCEEDED');
    expect(caught.detail).toContain('more elements');
  });

  it('stops a session pass on the same refusal and leaves committed state unchanged', () => {
    const rows: CompiledField = {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_pick',
          primitive: 'string',
          control: 'select',
          options: [
            { code: 'm', labelKey: 'msg.m', availableWhen: path('f_big') },
            { code: 'l', labelKey: 'msg.l', availableWhen: path('f_big') },
          ],
        },
      ],
    };
    const small = (): ExprNode => ({
      kind: 'list',
      items: [{ kind: 'literal', domain: 'record', value: { f_code: 'r0', f_pick: 'm' } }],
    });
    const produced: ExprNode = {
      kind: 'list',
      items: Array.from({ length: 10_001 }, (_, index) => ({
        kind: 'literal' as const,
        domain: 'record' as const,
        value: { f_code: `r${String(index)}`, f_pick: 'm' },
      })),
    };
    const compiled: CompiledSchema = {
      ...schema([{ fieldId: 'f_big', primitive: 'boolean', control: 'checkbox' }, rows]),
      rules: [
        {
          ruleId: 'r_rows',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_rows',
          evaluateOn: 'client',
          expr: {
            kind: 'if',
            args: [path('f_big'), produced, small()],
          },
        },
      ],
    };
    const session = createEngine(compiled, {
      input: {
        values: { f_big: false },
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
      ports: {},
    });
    // The opening pass admitted the one-row branch, so the committed answer is the value a read
    // must still return after the refused write.
    expect(session.getField('f_rows').value).toEqual({
      kind: 'value',
      value: [{ f_code: 'r0', f_pick: 'm' }],
    });

    let caught: unknown;
    try {
      session.setValue({ fieldId: 'f_big' }, true, 'user');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AxiomError);
    if (!(caught instanceof AxiomError)) throw new Error('expected a budget refusal');
    expect(caught.code).toBe('COST_BUDGET_EXCEEDED');
    expect(caught.detail).toContain('more elements');
    // The refusal stopped the pass: the candidate state was never adopted, so the committed
    // record and its derived answer are the ones the caller read before the write.
    expect(session.getField('f_big').value).toEqual({ kind: 'value', value: false });
    expect(session.getField('f_rows').value).toEqual({
      kind: 'value',
      value: [{ f_code: 'r0', f_pick: 'm' }],
    });
    expect(session.values()).toEqual({ f_big: false });
  });
});

describe('a scoped read delivery withholds under a lifted mask', () => {
  /** One masked list, read through `allowMaskedRead` for expressions but never for delivery. */
  const LIFTED = (fieldId: string) =>
    ({
      accessVersion: 1,
      defaultAccess: 'read_write' as const,
      rules: [{ kind: 'exact' as const, match: fieldId, access: 'masked' as const }],
      allowMaskedRead: [fieldId],
    }) as const;

  const PHOTO = {
    id: 'p_1',
    sha256: '1'.repeat(64),
    mime: 'image/jpeg',
    byteSize: 2048,
    tags: [],
    status: 'CAPTURED',
  };

  const PHOTOS: CompiledField = {
    fieldId: 'f_photos',
    primitive: 'array',
    items: { primitive: 'media_ref' },
    rowKey: { mode: 'assigned' },
    control: 'media_capture',
  };
  const COPY: CompiledField = { fieldId: 'f_copy', primitive: 'string', control: 'text' };

  it('withholds the element a value-mode array item rule would quote as a suggestion', () => {
    const scores: CompiledField = {
      fieldId: 'f_scores',
      primitive: 'array',
      items: { primitive: 'integer' },
      control: 'tags',
    };
    const copy: CompiledField = { fieldId: 'f_copy', primitive: 'integer', control: 'integer' };
    const compiled = schema(
      [scores, copy],
      [
        {
          ruleId: 'r_scores',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_scores',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'msg.scores',
          expr: boolean(false),
          suggests: [
            {
              labelKey: 'msg.alt.copy',
              operations: [{ kind: 'value', ref: { fieldId: 'f_copy' }, value: path('$it') }],
            },
          ],
        },
      ],
    );
    const report = evaluateForm(compiled, {
      values: { f_scores: [7, 8] },
      overlay: LIFTED('f_scores'),
    }).report;
    expect(report.rules).toHaveLength(2);
    // Each row's element is the value the container withholds, so the alternative that would
    // quote it is omitted whole rather than offered with a masked value.
    for (const result of report.rules) {
      expect(Object.hasOwn(result, 'suggestions')).toBe(false);
    }
    expect(JSON.stringify(report)).not.toContain('"value":7');
    expect(JSON.stringify(report)).not.toContain('"value":8');
  });

  it('withholds a media member a parameter reads through the element', () => {
    const compiled = schema(
      [PHOTOS, COPY],
      [
        {
          ruleId: 'r_photo',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_photos',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'msg.photo',
          params: { mime: path('$it.mime') },
          expr: boolean(false),
        },
      ],
    );
    const report = createEngine(compiled, {
      input: { values: { f_photos: [PHOTO] }, overlay: LIFTED('f_photos') },
      ports: { idFactory: () => 'p_1' },
    }).report();
    const result = report.rules[0];
    if (result === undefined) throw new Error('the item rule stated no result');
    // `mime` is intrinsic rather than declared, so the answer must come from the declaration
    // path that holds it: the masked `f_photos` array.
    expect(Object.hasOwn(result, 'params')).toBe(false);
    expect(JSON.stringify(report)).not.toContain('image/jpeg');
  });

  it('withholds the whole media element a parameter reads through `$it`', () => {
    const compiled = schema(
      [PHOTOS, COPY],
      [
        {
          ruleId: 'r_photo',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_photos',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'msg.photo',
          params: { photo: path('$it') },
          expr: boolean(false),
        },
      ],
    );
    const report = createEngine(compiled, {
      input: { values: { f_photos: [PHOTO] }, overlay: LIFTED('f_photos') },
      ports: { idFactory: () => 'p_1' },
    }).report();
    const result = report.rules[0];
    if (result === undefined) throw new Error('the item rule stated no result');
    expect(Object.hasOwn(result, 'params')).toBe(false);
    expect(JSON.stringify(report)).not.toContain('image/jpeg');
  });

  it('still delivers a row member the mask does not reach', () => {
    const rows: CompiledField = {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [
        { fieldId: 'f_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_public', primitive: 'string', control: 'text' },
        { fieldId: 'f_secret', primitive: 'string', control: 'text' },
      ],
    };
    const compiled = schema(
      [rows, NOTE],
      [
        {
          ruleId: 'r_public',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_public',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'msg.rows',
          params: { name: path('$it.f_public') },
          expr: boolean(false),
        },
      ],
    );
    const report = evaluateForm(compiled, {
      values: { f_rows: [{ f_key: 'a', f_public: 'visible', f_secret: 'classified' }] },
      overlay: LIFTED('f_secret'),
    }).report;
    const result = report.rules[0];
    if (result === undefined) throw new Error('the item rule stated no result');
    // The array and the member are delivered; only the sibling the mask names is withheld, so
    // the parameter stating the readable member is not dropped by the same rule.
    expect(result.params).toEqual({ name: 'visible' });
    expect(JSON.stringify(report)).not.toContain('classified');
  });
});

describe('a visibility exclusion withholds delivery', () => {
  const rows: CompiledField = {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_secret', primitive: 'string', control: 'text', onHide: 'exclude' },
    ],
  };
  const preserved: CompiledField = {
    ...rows,
    fields: [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_secret', primitive: 'string', control: 'text', onHide: 'preserve' },
    ],
  };
  const RULE: CompiledRule = {
    ruleId: 'r_secret',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_secret',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'msg.rows',
    params: { secret: path('$it.f_secret') },
    expr: boolean(false),
  };
  const HIDE: CompiledRule = {
    ruleId: 'r_hide',
    kind: 'visible',
    scope: 'field',
    fieldId: 'f_secret',
    evaluateOn: 'client',
    expr: boolean(false),
  };

  it('drops a parameter that would quote a member the visibility rule excludes', () => {
    const report = evaluateForm(schema([rows], [HIDE, RULE]), {
      values: { f_rows: [{ f_key: 'a', f_secret: 'classified' }] },
    }).report;
    const result = report.rules.find((entry) => entry.ruleId === 'r_secret');
    if (result === undefined) throw new Error('the item rule stated no result');
    expect(Object.hasOwn(result, 'params')).toBe(false);
    expect(JSON.stringify(report)).not.toContain('classified');
  });

  it('keeps the parameter when the same hidden field preserves its value', () => {
    const report = evaluateForm(schema([preserved], [HIDE, RULE]), {
      values: { f_rows: [{ f_key: 'a', f_secret: 'classified' }] },
    }).report;
    const result = report.rules.find((entry) => entry.ruleId === 'r_secret');
    if (result === undefined) throw new Error('the item rule stated no result');
    // Only `exclude` is unstateable to delivery; `preserve` keeps the captured value.
    expect(result.params).toEqual({ secret: 'classified' });
  });

  it('leaves an availability condition undecided when it reads an excluded value', () => {
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_secret', primitive: 'string', control: 'text', onHide: 'exclude' },
      planField({
        availableWhen: { kind: 'compare', op: '==', args: [path('f_secret'), string('open')] },
      }),
    ];
    const hide: CompiledRule = {
      ruleId: 'r_hide_secret',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_secret',
      evaluateOn: 'client',
      expr: boolean(false),
    };
    const state = describeFormState(schema(fields, [hide]), {
      values: { f_secret: 'open', f_plan: 'gold' },
    });
    // The condition would decide `true` from a value delivery excludes, so it decides nothing:
    // an availability answer is a read of the value, never a state of the form.
    expect(state.fields.find((field) => field.fieldId === 'f_plan')?.unavailableOptions).toEqual([
      { code: 'gold', state: 'undetermined', cause: 'unknown' },
    ]);
    expect(state.verdict).toBe('UNDETERMINED');
  });

  it('never discloses a row-redacted natural key through optionAvailability or readiness', () => {
    const secretKey = 'SECRET-OPT-KEY-7b2';
    const rowsField: CompiledField = {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [
        { fieldId: 'f_key', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_choice',
          primitive: 'string',
          control: 'select',
          options: [
            { code: 'a', labelKey: 'msg.a', availableWhen: boolean(false) },
            { code: 'b', labelKey: 'msg.b' },
          ],
        },
      ],
    };
    const snapshot = evaluateForm(schema([rowsField], []), {
      values: {
        f_rows: [
          { f_key: secretKey, f_choice: 'a' },
          { f_key: 'visible-row', f_choice: 'a' },
        ],
      },
      overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      redacted: [{ fieldId: 'f_key', rowKey: secretKey }],
    });
    expect(JSON.stringify([...snapshot.optionAvailability.entries()])).not.toContain(secretKey);
    expect(JSON.stringify(snapshot.report)).not.toContain(secretKey);

    const state = describeFormState(schema([rowsField], []), {
      values: {
        f_rows: [
          { f_key: secretKey, f_choice: 'a' },
          { f_key: 'visible-row', f_choice: 'a' },
        ],
      },
      overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      redacted: [{ fieldId: 'f_key', rowKey: secretKey }],
    });
    expect(JSON.stringify(state)).not.toContain(secretKey);

    // Row-scoped session-written write_only natural key passes the list read and must still be
    // withheld by per-row stateability in RowScopes.build without disclosing the key.
    const rowWriteOnlyInput = {
      values: {
        f_rows: [
          { f_key: secretKey, f_choice: 'a' },
          { f_key: 'visible-row', f_choice: 'a' },
        ],
      },
      access: [
        { fieldId: 'f_rows', access: 'read_write' as const },
        { fieldId: 'f_key', access: 'read_write' as const },
        { fieldId: 'f_key', rowKey: secretKey, access: 'write_only' as const },
        { fieldId: 'f_choice', access: 'read_write' as const },
      ],
      sessionWrites: [{ fieldId: 'f_key', rowKey: secretKey }],
    };
    const writeOnlySnapshot = evaluateForm(schema([rowsField], []), rowWriteOnlyInput);
    expect(JSON.stringify([...writeOnlySnapshot.optionAvailability.entries()])).not.toContain(
      secretKey,
    );
    expect(JSON.stringify(writeOnlySnapshot.report)).not.toContain(secretKey);
    const writeOnlyState = describeFormState(schema([rowsField], []), rowWriteOnlyInput);
    expect(
      writeOnlyState.fields.find((field) => field.fieldId === 'f_rows')?.addressableRows,
    ).toEqual([]);
    expect(writeOnlyState.fields.find((field) => field.fieldId === 'f_choice')?.rows).toEqual([]);
    // The session that wrote `f_key` legitimately receives its own delivered `f_rows.value`,
    // while every non-value surface (report, readiness, addressing, options, messages) must never
    // quote the unquotable natural key (`[ACCESS-1.3.4]`).
    const nonValueState = {
      ...writeOnlyState,
      fields: writeOnlyState.fields.map(({ value: _value, ...rest }) => rest),
    };
    expect(JSON.stringify(nonValueState)).not.toContain(secretKey);
  });
});
