import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  canonicalizeRestricted,
  createCancellationPort,
  createEngine,
  deriveFormState,
  describeFormState,
  evaluateForm,
  evaluateGate,
  evaluateReadiness,
  evaluateSubmission,
  exportSubmission,
  fieldKey,
  ineligibleOptionValue,
  optionEligibility,
  submissionVerdict,
} from '@azx-pbc/axiom-runtime';
import type {
  CancellationPort,
  CompiledField,
  CompiledSchema,
  EvaluationInput,
  FormStateOptions,
  OptionDomain,
  OptionDomainEntry,
  OptionDomains,
  OptionItem,
  OptionPage,
  OptionPageMeta,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/** The option domain's one comparison, and the cancellation contract a page machine reads. */

describe('option page metadata types', () => {
  it('admits nested wire records and arrays and refuses unknown assignments', () => {
    expectTypeOf<OptionPageMeta>().toEqualTypeOf<Readonly<Record<string, WireValue>>>();
    expectTypeOf<OptionPage['meta']>().toEqualTypeOf<OptionPageMeta | undefined>();

    const meta: OptionPageMeta = {
      eventZone: 'Europe/Paris',
      slots: ['a', 'b'],
      nested: { count: 2, flags: [true, false], deeper: { ok: null } },
    };
    expect(meta['eventZone']).toBe('Europe/Paris');

    const unknownValue: unknown = { payload: 1 };
    // @ts-expect-error an OptionPageMeta carries canonical wire values, never unknown
    const refused: OptionPageMeta = { payload: unknownValue };
    expect(refused).toBeDefined();
  });
});

describe('option domain completeness types', () => {
  it('pins OptionDomain, OptionDomainEntry, OptionDomains and OptionPage.domainComplete', () => {
    expectTypeOf<OptionDomain>().toEqualTypeOf<{
      readonly items: readonly OptionItem[];
      readonly complete: boolean;
    }>();
    expectTypeOf<OptionDomain<string>>().toEqualTypeOf<{
      readonly items: readonly OptionItem<string>[];
      readonly complete: boolean;
    }>();
    expectTypeOf<OptionDomainEntry>().toEqualTypeOf<readonly OptionItem[] | OptionDomain>();
    expectTypeOf<OptionDomainEntry<string>>().toEqualTypeOf<
      readonly OptionItem<string>[] | OptionDomain<string>
    >();
    expectTypeOf<OptionDomains>().toEqualTypeOf<ReadonlyMap<string, OptionDomainEntry>>();
    expectTypeOf<OptionPage['domainComplete']>().toEqualTypeOf<boolean | undefined>();

    const domains: OptionDomains = new Map<string, OptionDomainEntry>([
      ['bare', [stringOption('a')]],
      ['complete', { items: [stringOption('b')], complete: true }],
      ['partial', { items: [stringOption('c')], complete: false }],
    ]);
    expect(domains.size).toBe(3);
  });
});

const stringOption = (value: string): OptionItem => ({ value, labelKey: `label.${value}` });

const SLOT: WireValue = {
  slotId: 'slot-1',
  localDate: '2026-03-01',
  start: '2026-03-01T09:00:00.000Z',
  end: '2026-03-01T09:30:00.000Z',
};

const shiftedSlot: WireValue = { ...SLOT, start: '2026-03-01T09:15:00.000Z' };

describe('optionEligibility', () => {
  it('is the wire contract equality, not ===', () => {
    expect(optionEligibility('a', [stringOption('a')])).toBe(true);
    expect(optionEligibility('b', [stringOption('a')])).toBe(false);
    const textOne: OptionItem = { value: '1', labelKey: 'label.one' };
    const integerOne: OptionItem = { value: 1, labelKey: 'label.one' };
    expect(optionEligibility(1, [textOne])).toBe(false);
    expect(optionEligibility(1, [integerOne])).toBe(true);
  });

  it('treats an absent or authored-null selection as eligible', () => {
    expect(optionEligibility(undefined, [])).toBe(true);
    expect(optionEligibility(null, [])).toBe(true);
  });

  it('compares a money amount by its members', () => {
    const amount: WireValue = { minor: '120000', currency: 'USD', scale: 2 };
    const usd: OptionItem = { value: { ...amount }, labelKey: 'label.usd' };
    const eur: OptionItem = {
      value: { minor: '120000', currency: 'EUR', scale: 2 },
      labelKey: 'label.eur',
    };
    expect(optionEligibility(amount, [usd])).toBe(true);
    expect(optionEligibility(amount, [eur])).toBe(false);
  });

  it('compares a timeslot by its four members', () => {
    const offered: OptionItem = { value: { ...SLOT }, labelKey: 'label.slot' };
    const shifted: OptionItem = { value: shiftedSlot, labelKey: 'label.slot' };
    expect(optionEligibility(SLOT, [offered])).toBe(true);
    expect(optionEligibility(SLOT, [shifted])).toBe(false);
  });

  it('requires every member of a multi-select selection to be offered', () => {
    const items: readonly OptionItem[] = [stringOption('a'), stringOption('b')];
    expect(optionEligibility(['a', 'b'], items)).toBe(true);
    expect(optionEligibility(['a', 'c'], items)).toBe(false);
    expect(ineligibleOptionValue(['a', 'c'], items)).toBe('c');
  });
});

describe('a cancellation port', () => {
  it('cancels the previous signal when the next request begins', () => {
    const port = createCancellationPort();
    const first = port.begin();
    const second = port.begin();
    expect(first.aborted).toBe(true);
    expect(second.aborted).toBe(false);
  });

  it('keeps a request begun reentrantly by an abort listener as the live one', () => {
    const port = createCancellationPort();
    const first = port.begin();
    let reentrant: ReturnType<CancellationPort['begin']> | undefined;
    first.onAbort(() => {
      reentrant = port.begin();
    });

    const superseded = port.begin();

    expect(superseded.aborted).toBe(true);
    expect(reentrant?.aborted).toBe(false);
    port.begin();
    expect(reentrant?.aborted).toBe(true);
  });

  it('runs an abort listener once and releases it', () => {
    const port = createCancellationPort();
    const signal = port.begin();
    let runs = 0;
    const release = signal.onAbort(() => {
      runs += 1;
    });
    signal.abort();
    signal.abort();
    expect(runs).toBe(1);
    release();
    expect(runs).toBe(1);
  });

  it('runs a listener registered after the abort at once', () => {
    const port = createCancellationPort();
    const signal = port.begin();
    signal.abort();
    let ran = false;
    signal.onAbort(() => {
      ran = true;
    });
    expect(ran).toBe(true);
  });

  it('keeps two ports independent, so one row cancelling does not cancel another', () => {
    const left = createCancellationPort();
    const right = createCancellationPort();
    const leftSignal = left.begin();
    const rightSignal = right.begin();
    left.begin();
    expect(leftSignal.aborted).toBe(true);
    expect(rightSignal.aborted).toBe(false);
  });
});

const HOST_SOURCE: CompiledField = {
  fieldId: 'f_choice',
  primitive: 'string',
  control: 'select',
  optionSource: { kind: 'host', sourceId: 's_choice', dependsOn: [] },
};

const ROW_SOURCE: CompiledField = {
  fieldId: 'f_member',
  primitive: 'string',
  control: 'select',
  optionSource: { kind: 'host', sourceId: 's_member' },
};

const OPTIONS_SCHEMA: CompiledSchema = {
  schemaId: 'option_eligibility_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    HOST_SOURCE,
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [{ fieldId: 'f_row_key', primitive: 'string', control: 'text' }, ROW_SOURCE],
    },
  ],
};

describe('derived eligibility', () => {
  it('reports a selection the loaded domain no longer offers, without wiping it', () => {
    const engine = createEngine(OPTIONS_SCHEMA, {
      input: { values: { f_choice: 'gone' } },
      ports: {
        optionDomains: new Map([
          [fieldKey({ fieldId: 'f_choice' }), [stringOption('a'), stringOption('b')]],
        ]),
      },
    });
    expect(engine.getField('f_choice').invalidValue).toBe('gone');
    expect(engine.getField('f_choice').value).toEqual({ kind: 'value', value: 'gone' });
  });

  it('decides nothing when no domain has been loaded', () => {
    const engine = createEngine(OPTIONS_SCHEMA, {
      input: { values: { f_choice: 'gone' } },
      ports: {},
    });
    expect(engine.getField('f_choice').invalidValue).toBeUndefined();
  });

  it('does not call a form with an ineligible selection ready', () => {
    const engine = createEngine(OPTIONS_SCHEMA, {
      input: { values: { f_choice: 'gone' } },
      ports: {
        optionDomains: new Map([[fieldKey({ fieldId: 'f_choice' }), [stringOption('a')]]]),
      },
    });
    expect(engine.getField('f_choice').invalidValue).toBe('gone');
    expect(engine.getFormState().ready).toBe(false);
  });

  it('accepts a selection the loaded domain still offers', () => {
    const engine = createEngine(OPTIONS_SCHEMA, {
      input: { values: { f_choice: 'a' } },
      ports: {
        optionDomains: new Map([[fieldKey({ fieldId: 'f_choice' }), [stringOption('a')]]]),
      },
    });
    expect(engine.getField('f_choice').invalidValue).toBeUndefined();
  });

  it('keys a row-scoped domain by the row, so one row does not answer another', () => {
    const engine = createEngine(OPTIONS_SCHEMA, {
      input: {
        values: {
          f_rows: [
            { f_row_key: 'r1', f_member: 'a' },
            { f_row_key: 'r2', f_member: 'a' },
          ],
        },
      },
      ports: {
        optionDomains: new Map([
          [fieldKey({ fieldId: 'f_member', rowKey: 'r1' }), [stringOption('a')]],
          [fieldKey({ fieldId: 'f_member', rowKey: 'r2' }), [stringOption('b')]],
        ]),
      },
    });
    expect(engine.getField('f_member', 'r1').invalidValue).toBeUndefined();
    expect(engine.getField('f_member', 'r2').invalidValue).toBe('a');
    expect(engine.getField('f_member', 'r2').value).toEqual({ kind: 'value', value: 'a' });
  });

  it('applies a scalar array’s loaded domain to each value-row binding', () => {
    const compiled: CompiledSchema = {
      schemaId: 'array_host_domain_fixture',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_choices',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'string' },
          optionSource: { kind: 'host', sourceId: 's_choices' },
        },
      ],
    };
    const engine = createEngine(compiled, {
      input: { values: { f_choices: ['a', 'gone'] } },
      ports: {
        optionDomains: new Map([[fieldKey({ fieldId: 'f_choices' }), [stringOption('a')]]]),
      },
    });
    expect(engine.getField('f_choices').invalidValue).toBe('gone');
    expect(engine.getField('f_choices', 'a').invalidValue).toBeUndefined();
    expect(engine.getField('f_choices', 'gone').invalidValue).toBe('gone');
  });

  it('compares a timeslot selection by its members', () => {
    const slotField: CompiledField = {
      fieldId: 'f_slot',
      primitive: 'timeslot',
      control: 'timeslot',
      optionSource: { kind: 'host', sourceId: 's_slots' },
    };
    const compiled: CompiledSchema = {
      schemaId: 'slot_fixture',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [slotField],
    };
    const engine = createEngine(compiled, {
      input: { values: { f_slot: SLOT } },
      ports: {
        optionDomains: new Map([
          [fieldKey({ fieldId: 'f_slot' }), [{ value: { ...SLOT }, labelKey: 'label.slot' }]],
        ]),
      },
    });
    expect(engine.getField('f_slot').invalidValue).toBeUndefined();
  });
});

const COMPLETENESS_SCHEMA: CompiledSchema = {
  schemaId: 'option_domain_completeness_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  primaryGateId: 'g_open',
  fields: [
    HOST_SOURCE,
    {
      fieldId: 'f_choices',
      primitive: 'array',
      control: 'multiselect',
      items: { primitive: 'string' },
      optionSource: { kind: 'host', sourceId: 's_choices' },
    },
    {
      fieldId: 'f_slot',
      primitive: 'timeslot',
      control: 'timeslot',
      optionSource: { kind: 'host', sourceId: 's_slots' },
    },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [{ fieldId: 'f_row_key', primitive: 'string', control: 'text' }, ROW_SOURCE],
    },
  ],
  rules: [
    {
      ruleId: 'g_open',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      messageKey: 'gate.open',
      expr: { kind: 'literal', domain: 'boolean', value: true },
      gate: { items: [], hard: false },
    },
  ],
};

const DOMAIN_VARIANTS: readonly {
  readonly label: string;
  readonly entry: (items: readonly OptionItem[]) => OptionDomainEntry;
  readonly complete: boolean;
}[] = [
  {
    label: 'an incomplete OptionDomain',
    entry: (items) => ({ items, complete: false }),
    complete: false,
  },
  {
    label: 'a complete OptionDomain',
    entry: (items) => ({ items, complete: true }),
    complete: true,
  },
  { label: 'a bare OptionItem array', entry: (items) => items, complete: true },
];

interface HeldSelectionCase {
  readonly label: string;
  readonly input: EvaluationInput;
  readonly key: string;
  readonly fieldId: string;
  readonly rowKey?: string;
  readonly items: readonly OptionItem[];
  readonly heldValue: WireValue;
  readonly invalidValue: WireValue;
}

const HELD_SELECTION_CASES: readonly HeldSelectionCase[] = [
  {
    label: 'scalar selection',
    input: { values: { f_choice: 'gone' } },
    key: fieldKey({ fieldId: 'f_choice' }),
    fieldId: 'f_choice',
    items: [stringOption('a')],
    heldValue: 'gone',
    invalidValue: 'gone',
  },
  {
    label: 'multi-select member',
    input: { values: { f_choices: ['a', 'gone'] } },
    key: fieldKey({ fieldId: 'f_choices' }),
    fieldId: 'f_choices',
    items: [stringOption('a')],
    heldValue: ['a', 'gone'],
    invalidValue: 'gone',
  },
  {
    label: 'row binding',
    input: { values: { f_rows: [{ f_row_key: 'r1', f_member: 'gone' }] } },
    key: fieldKey({ fieldId: 'f_member', rowKey: 'r1' }),
    fieldId: 'f_member',
    rowKey: 'r1',
    items: [stringOption('a')],
    heldValue: 'gone',
    invalidValue: 'gone',
  },
  {
    label: 'timeslot selection',
    input: { values: { f_slot: SLOT } },
    key: fieldKey({ fieldId: 'f_slot' }),
    fieldId: 'f_slot',
    items: [{ value: shiftedSlot, labelKey: 'label.slot' }],
    heldValue: SLOT,
    invalidValue: SLOT,
  },
];

describe('option domain completeness in derivation', () => {
  describe.each(HELD_SELECTION_CASES)('$label', (shape) => {
    it.each(DOMAIN_VARIANTS)('handles $label', ({ entry, complete }) => {
      const state = describeFormState(
        COMPLETENESS_SCHEMA,
        shape.input,
        {},
        { optionDomains: new Map([[shape.key, entry(shape.items)]]) },
      );
      const field = state.fields.find((candidate) => candidate.fieldId === shape.fieldId);
      const binding =
        shape.rowKey === undefined
          ? field
          : field?.rows?.find((row) => row.rowKey === shape.rowKey);

      if (!complete) {
        expect(binding?.invalidValue).toBeUndefined();
        expect(state.blockers).toEqual([]);
        expect(state.undeterminedChecks).toEqual([]);
        expect(state.verdict).toBe('SUBMIT');
        return;
      }
      expect(binding?.invalidValue).toEqual(shape.invalidValue);
      expect(binding?.value).toEqual({ kind: 'value', value: shape.heldValue });
      expect(state.blockers).toContainEqual({
        kind: 'invalidOption',
        fieldId: shape.fieldId,
        ...(shape.rowKey === undefined ? {} : { rowKey: shape.rowKey }),
        value: shape.invalidValue,
      });
      expect(state.undeterminedChecks).toEqual([]);
      expect(state.verdict).toBe('BLOCKED');
    });
  });

  it.each([
    {
      label: 'an incomplete empty OptionDomain',
      entry: { items: [], complete: false },
      complete: false,
    },
    {
      label: 'a complete empty OptionDomain',
      entry: { items: [], complete: true },
      complete: true,
    },
    { label: 'a bare empty array', entry: [], complete: true },
  ] satisfies readonly {
    readonly label: string;
    readonly entry: OptionDomainEntry;
    readonly complete: boolean;
  }[])('handles an absent held value on $label', ({ entry, complete }) => {
    const state = describeFormState(
      COMPLETENESS_SCHEMA,
      { values: { f_choice: 'gone' } },
      {},
      { optionDomains: new Map([[fieldKey({ fieldId: 'f_choice' }), entry]]) },
    );
    const field = state.fields.find((candidate) => candidate.fieldId === 'f_choice');
    expect(field?.invalidValue).toEqual(complete ? 'gone' : undefined);
    expect(state.blockers).toEqual(
      complete ? [{ kind: 'invalidOption', fieldId: 'f_choice', value: 'gone' }] : [],
    );
    expect(state.verdict).toBe(complete ? 'BLOCKED' : 'SUBMIT');
  });

  it('admits an authored null on a complete empty domain', () => {
    const state = describeFormState(
      COMPLETENESS_SCHEMA,
      { values: { f_choice: null } },
      {},
      {
        optionDomains: new Map([
          [fieldKey({ fieldId: 'f_choice' }), { items: [], complete: true }],
        ]),
      },
    );
    expect(state.fields.find((candidate) => candidate.fieldId === 'f_choice')?.invalidValue).toBe(
      undefined,
    );
    expect(state.verdict).toBe('SUBMIT');
  });

  it('keeps a schema-refused wire value blocked on an incomplete domain', () => {
    const state = describeFormState(
      COMPLETENESS_SCHEMA,
      { values: { f_choice: 42 } },
      {},
      {
        optionDomains: new Map([
          [fieldKey({ fieldId: 'f_choice' }), { items: [stringOption('a')], complete: false }],
        ]),
      },
    );
    const field = state.fields.find((candidate) => candidate.fieldId === 'f_choice');
    expect(field?.invalidValue).toBeUndefined();
    expect(field?.refusal?.path).toBe('$.values.f_choice');
    expect(state.blockers).toEqual([
      { kind: 'invalidOption', fieldId: 'f_choice', path: '$.values.f_choice' },
    ]);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('keeps a held value on export without clearing or rewriting it', () => {
    const input = { values: { f_choice: 'gone', f_choices: ['a', 'gone'] } };
    const exported = exportSubmission(COMPLETENESS_SCHEMA, input);
    expect(exported['f_choice']).toBe('gone');
    expect(exported['f_choices']).toEqual(['a', 'gone']);
  });
});

describe('option domain completeness across evaluation doors', () => {
  const input = { values: { f_choice: 'gone' } };
  const variants: readonly {
    readonly label: string;
    readonly entry: OptionDomainEntry;
    readonly refused: boolean;
  }[] = [
    {
      label: 'incomplete OptionDomain',
      entry: { items: [stringOption('a')], complete: false },
      refused: false,
    },
    {
      label: 'complete OptionDomain',
      entry: { items: [stringOption('a')], complete: true },
      refused: true,
    },
    { label: 'bare OptionItem array', entry: [stringOption('a')], refused: true },
  ];

  it.each(variants)('agrees for an $label', ({ entry, refused }) => {
    const options: FormStateOptions = {
      optionDomains: new Map([[fieldKey({ fieldId: 'f_choice' }), entry]]),
    };
    const expectedBlocker = { kind: 'invalidOption', fieldId: 'f_choice', value: 'gone' };

    const readiness = evaluateReadiness(COMPLETENESS_SCHEMA, input, {}, options);
    expect(readiness.verdict).toBe(refused ? 'BLOCKED' : 'SUBMIT');
    expect(readiness.blockers).toEqual(refused ? [expectedBlocker] : []);
    expect(readiness.undeterminedChecks).toEqual([]);

    const derived = deriveFormState(
      COMPLETENESS_SCHEMA,
      evaluateForm(COMPLETENESS_SCHEMA, input, {}, options),
      options,
    );
    expect(derived.verdict).toBe(readiness.verdict);
    expect(derived.blockers).toEqual(readiness.blockers);
    expect(derived.undeterminedChecks).toEqual(readiness.undeterminedChecks);

    const gate = evaluateGate(COMPLETENESS_SCHEMA, input, {}, [], options);
    expect(gate.hasGate && gate.outcome).toBe(refused ? 'BLOCKED' : 'OPEN');

    const verdict = submissionVerdict(
      COMPLETENESS_SCHEMA,
      input,
      {},
      {},
      { kind: 'unstated' },
      options,
    );
    expect(verdict.outcome).toBe(refused ? 'BLOCKED' : 'SUBMIT');
    if (verdict.outcome === 'BLOCKED') {
      expect(verdict.form.blockers).toContainEqual(expectedBlocker);
    }

    const submission = evaluateSubmission(
      COMPLETENESS_SCHEMA,
      input,
      {},
      {},
      { kind: 'unstated' },
      options,
    );
    expect(submission.outcome).toBe('evaluated');
    if (submission.outcome === 'evaluated') {
      expect(submission.readiness.verdict).toBe(readiness.verdict);
      expect(submission.readiness.blockers).toEqual(readiness.blockers);
    }

    const engine = createEngine(COMPLETENESS_SCHEMA, { input, ports: options });
    const field = engine.getField('f_choice');
    expect(field.invalidValue).toEqual(refused ? 'gone' : undefined);
    expect(field.value).toEqual({ kind: 'value', value: 'gone' });
    expect(engine.getFormState().verdict).toBe(readiness.verdict);
  });
});

/** An assigned array mints its row ids, so the session needs a counting factory. */
function ids(): () => string {
  let next = 0;
  return () => {
    next += 1;
    return `row-${String(next)}`;
  };
}

describe('a field option source', () => {
  // `[MODEL-3.1.8]`: "A `field` source's domain is the other field's own recorded array, so its
  // eligibility follows `options`-style reasoning with no loader involved." The ranking case it
  // names — rank a value, then delete it from the list — is the one a user can produce.
  const CHEESES: CompiledSchema = {
    schemaId: 'field_source_fixture',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_cheeses',
        primitive: 'array',
        control: 'multiselect',
        items: { primitive: 'string' },
        // The shape the compiler emits for an authored document that declares this source;
        // an array always states its row addressing.
        rowKey: { mode: 'assigned' },
      },
      {
        fieldId: 'f_ranked',
        primitive: 'string',
        control: 'select',
        optionSource: { kind: 'field', fieldId: 'f_cheeses' },
      },
    ],
  };

  it('refuses a selection the source array no longer holds', () => {
    const engine = createEngine(CHEESES, {
      // `brie` was ranked, then removed from the list it was ranked in.
      input: { values: { f_cheeses: ['cheddar'], f_ranked: 'brie' } },
      ports: { idFactory: ids() },
    });
    expect(engine.getField('f_ranked').invalidValue).toBe('brie');
    expect(engine.getField('f_ranked').value).toEqual({ kind: 'value', value: 'brie' });
  });

  it('accepts a selection the source array still holds', () => {
    const engine = createEngine(CHEESES, {
      input: { values: { f_cheeses: ['cheddar', 'brie'], f_ranked: 'brie' } },
      ports: { idFactory: ids() },
    });
    expect(engine.getField('f_ranked').invalidValue).toBeUndefined();
  });

  it('refuses a selection when the list it ranked was cleared', () => {
    const engine = createEngine(CHEESES, {
      input: { values: { f_cheeses: [], f_ranked: 'brie' } },
      ports: { idFactory: ids() },
    });
    expect(engine.getField('f_ranked').invalidValue).toBe('brie');
    expect(engine.getField('f_ranked').value).toEqual({ kind: 'value', value: 'brie' });
  });

  it('treats an authored-null source list as empty', () => {
    const engine = createEngine(CHEESES, {
      input: { values: { f_cheeses: null, f_ranked: 'brie' } },
      ports: { idFactory: ids() },
    });
    expect(engine.getField('f_ranked').invalidValue).toBe('brie');
    expect(engine.getField('f_ranked').value).toEqual({ kind: 'value', value: 'brie' });
  });

  it('decides nothing when the source array is withheld', () => {
    const engine = createEngine(CHEESES, {
      // The device may write the ranking but not read the list it names; judging the selection
      // would mean reading a value the access answer withholds.
      input: {
        values: { f_cheeses: ['cheddar'], f_ranked: 'brie' },
        access: [
          { fieldId: 'f_cheeses', access: 'masked' },
          { fieldId: 'f_ranked', access: 'read_write' },
        ],
      },
      ports: { idFactory: ids() },
    });
    expect(engine.getField('f_cheeses').value).toEqual({
      kind: 'withheld',
      reason: 'masked',
    });
    expect(engine.getField('f_ranked').invalidValue).toBeUndefined();
  });

  it('re-derives a reader when the source array is edited, and notifies it', () => {
    const ranked: CompiledSchema = {
      schemaId: 'editable_field_source_fixture',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_cheeses',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'string' },
        },
        {
          fieldId: 'f_ranked',
          primitive: 'string',
          control: 'select',
          optionSource: { kind: 'field', fieldId: 'f_cheeses' },
        },
      ],
    };
    const engine = createEngine(ranked, {
      input: {
        values: { f_cheeses: ['cheddar', 'brie'], f_ranked: 'brie' },
        access: [
          { fieldId: 'f_cheeses', access: 'read_write' },
          { fieldId: 'f_ranked', access: 'read_write' },
        ],
      },
      ports: {},
    });
    expect(engine.getField('f_ranked').invalidValue).toBeUndefined();

    // An edit to a field no rule expression names still decides the ranking's eligibility, so
    // the incremental pass must not reuse the reader's entry as "untouched".
    const removed = engine.setValue({ fieldId: 'f_cheeses' }, ['cheddar'], 'user');
    expect(removed.outcome).toBe('committed');
    expect(engine.getField('f_ranked').invalidValue).toBe('brie');
    expect(engine.lastPass().notified).toContain(fieldKey({ fieldId: 'f_ranked' }));

    engine.setValue({ fieldId: 'f_cheeses' }, ['cheddar', 'brie'], 'user');
    expect(engine.getField('f_ranked').invalidValue).toBeUndefined();
  });

  it('judges every member of a multi-select selection against the source array', () => {
    const ranked: CompiledSchema = {
      schemaId: 'multi_field_source_fixture',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_cheeses',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'string' },
        },
        {
          fieldId: 'f_ranked',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'string' },
          optionSource: { kind: 'field', fieldId: 'f_cheeses' },
        },
      ],
    };
    const engine = createEngine(ranked, {
      // `brie` is ranked but no longer offered; `cheddar` still is.
      input: { values: { f_cheeses: ['cheddar'], f_ranked: ['cheddar', 'brie'] } },
      ports: {},
    });
    expect(engine.getField('f_ranked').invalidValue).toBe('brie');
    expect(engine.getField('f_ranked').value).toEqual({
      kind: 'value',
      value: ['cheddar', 'brie'],
    });
  });

  it("reads a sibling array in the declaring row, never another row's", () => {
    const rows: CompiledSchema = {
      schemaId: 'row_field_source_fixture',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_list', primitive: 'array', items: { primitive: 'string' } },
            {
              fieldId: 'f_pick',
              primitive: 'string',
              control: 'select',
              optionSource: { kind: 'field', fieldId: 'f_list' },
            },
          ],
        },
      ],
    };
    const engine = createEngine(rows, {
      input: {
        values: {
          f_rows: [
            { f_key: 'r1', f_list: ['a'], f_pick: 'a' },
            { f_key: 'r2', f_list: ['b'], f_pick: 'a' },
          ],
        },
      },
      ports: {},
    });
    // The same selection is eligible in the row whose list holds it and refused in the other.
    expect(engine.getField('f_pick', 'r1').invalidValue).toBeUndefined();
    expect(engine.getField('f_pick', 'r2').invalidValue).toBe('a');
    expect(engine.getField('f_pick', 'r2').value).toEqual({ kind: 'value', value: 'a' });
  });

  it('re-derives a row reader when its sibling array is edited', () => {
    const rows: CompiledSchema = {
      schemaId: 'editable_row_field_source_fixture',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_list', primitive: 'array', items: { primitive: 'string' } },
            {
              fieldId: 'f_pick',
              primitive: 'string',
              control: 'select',
              optionSource: { kind: 'field', fieldId: 'f_list' },
            },
          ],
        },
      ],
    };
    const engine = createEngine(rows, {
      input: {
        values: {
          f_rows: [
            { f_key: 'r1', f_list: ['a'], f_pick: 'a' },
            { f_key: 'r2', f_list: ['b'], f_pick: 'a' },
          ],
        },
        access: [
          { fieldId: 'f_rows', access: 'read_write' },
          { fieldId: 'f_list', access: 'read_write' },
          { fieldId: 'f_pick', access: 'read_write' },
          { fieldId: 'f_key', access: 'read_only' },
        ],
      },
      ports: {},
    });
    expect(engine.getField('f_pick', 'r1').invalidValue).toBeUndefined();
    engine.setValue({ fieldId: 'f_list', rowKey: 'r1' }, ['b'], 'user');
    // The edited row's reader re-answers and the untouched sibling row does not move.
    expect(engine.getField('f_pick', 'r1').invalidValue).toBe('a');
    expect(engine.getField('f_pick', 'r2').invalidValue).toBe('a');
  });

  it('decides nothing when a top-level field names a row member it cannot address', () => {
    const mixed: CompiledSchema = {
      schemaId: 'unaddressable_field_source_fixture',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_list', primitive: 'array', items: { primitive: 'string' } },
          ],
        },
        {
          fieldId: 'f_ranked',
          primitive: 'string',
          control: 'select',
          optionSource: { kind: 'field', fieldId: 'f_list' },
        },
      ],
    };
    // The compiler refuses this source as `INVALID_RULE_SCOPE`; a hand-built artifact decides
    // nothing rather than reading an arbitrary row's list.
    const engine = createEngine(mixed, {
      input: { values: { f_rows: [{ f_key: 'r1', f_list: ['a'] }], f_ranked: 'brie' } },
      ports: {},
    });
    expect(engine.getField('f_ranked').invalidValue).toBeUndefined();
  });
});

describe('a declared boolean domain', () => {
  // `[MODEL-3.1.5]`: a boolean field's option codes are the strings `true` and `false`, "which its
  // control maps to the boolean values". The value the record holds, and the value the domain
  // offers, is therefore the boolean — not its spelling.
  const CONSENT: CompiledSchema = {
    schemaId: 'boolean_options_fixture',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_consent',
        primitive: 'boolean',
        control: 'switch',
        options: [
          { code: 'true', labelKey: 'option.yes' },
          { code: 'false', labelKey: 'option.no' },
        ],
      },
    ],
  };

  it.each([true, false])('admits the declared value %s', (held) => {
    const engine = createEngine(CONSENT, { input: { values: { f_consent: held } }, ports: {} });
    expect(engine.getField('f_consent').invalidValue).toBeUndefined();
    expect(engine.getField('f_consent').value).toEqual({ kind: 'value', value: held });
  });

  it('refuses every selection when the artifact states no spelling a boolean holds', () => {
    // No document can declare this — the compiler admits only `true`/`false` on a boolean field —
    // so the arm exists to fail closed rather than to guess which boolean `yes` means.
    const stray: CompiledSchema = {
      ...CONSENT,
      fields: [
        {
          fieldId: 'f_consent',
          primitive: 'boolean',
          control: 'switch',
          options: [{ code: 'yes', labelKey: 'option.yes' }],
        },
      ],
    };
    const engine = createEngine(stray, { input: { values: { f_consent: true } }, ports: {} });
    expect(engine.getField('f_consent').invalidValue).toBe(true);
  });
});

describe('a field option source a writer owns', () => {
  /** An item writer owns each row's list, so the domain a rule reads is the written one. */
  function rowedSchema(evaluateOn: 'client' | 'server'): CompiledSchema {
    return {
      schemaId: 'computed_row_field_source',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_list',
              primitive: 'array',
              control: 'multiselect',
              items: { primitive: 'integer' },
              options: [1, 2, 3].map((code) => ({ code, labelKey: 'option.value' })),
            },
            {
              fieldId: 'f_pick',
              primitive: 'array',
              control: 'rank',
              items: { primitive: 'integer' },
              optionSource: { kind: 'field', fieldId: 'f_list' },
            },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_list',
          kind: 'compute',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_list',
          evaluateOn,
          expr: {
            kind: 'list',
            items: [
              { kind: 'literal', domain: 'integer', value: 1 },
              { kind: 'literal', domain: 'integer', value: 2 },
            ],
          },
        },
      ],
    };
  }

  const INPUT = { values: { f_rows: [{ f_key: 'r1', f_pick: [2] }] } };

  it('offers the domain the writer produced for the declared row', () => {
    const engine = createEngine(rowedSchema('client'), { input: INPUT, ports: {} });
    // The writer owns the cell, and the eligibility answer reads that same cell.
    expect(engine.getField('f_list', 'r1').computation).toEqual({
      kind: 'value',
      value: [1, 2],
    });
    expect(engine.getField('f_pick', 'r1').invalidValue).toBeUndefined();
    expect(engine.getField('f_pick', 'r1').value).toEqual({ kind: 'value', value: [2] });
  });

  it('refuses a stored pick the written domain does not offer', () => {
    const onlyOne: CompiledSchema = {
      ...rowedSchema('client'),
      rules: [
        {
          ...rowedSchema('client').rules![0]!,
          expr: { kind: 'list', items: [{ kind: 'literal', domain: 'integer', value: 1 }] },
        },
      ],
    };
    const engine = createEngine(onlyOne, { input: INPUT, ports: {} });
    expect(engine.getField('f_pick', 'r1').invalidValue).toBe(2);
  });

  it('decides nothing when the writer left the cell undecided', () => {
    const engine = createEngine(rowedSchema('server'), { input: INPUT, ports: {} });
    // An undecided writer states no domain: an empty one would refuse every selection.
    expect(engine.getField('f_list', 'r1').computation).toMatchObject({ kind: 'undetermined' });
    expect(engine.getField('f_pick', 'r1').invalidValue).toBeUndefined();
  });

  it('decides nothing when the access answer withholds the written cell', () => {
    const engine = createEngine(rowedSchema('client'), {
      input: {
        values: INPUT.values,
        access: [
          { fieldId: 'f_rows', access: 'read_write' },
          { fieldId: 'f_key', access: 'read_only' },
          { fieldId: 'f_list', access: 'masked' },
          { fieldId: 'f_pick', access: 'read_write' },
        ],
      },
      ports: {},
    });
    // The writer's value is not an oracle for a cell the device may not read.
    expect(engine.getField('f_list', 'r1').value).toEqual({ kind: 'withheld', reason: 'masked' });
    expect(engine.getField('f_pick', 'r1').invalidValue).toBeUndefined();
  });

  it('withdraws the refusal when a later overlay withholds the written cell', () => {
    const onlyOne: CompiledSchema = {
      ...rowedSchema('client'),
      rules: [
        {
          ...rowedSchema('client').rules![0]!,
          expr: { kind: 'list', items: [{ kind: 'literal', domain: 'integer', value: 1 }] },
        },
      ],
    };
    const engine = createEngine(onlyOne, {
      input: {
        values: INPUT.values,
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
      ports: {},
    });
    expect(engine.getField('f_pick', 'r1').invalidValue).toBe(2);
    expect(
      engine.setAccess({
        accessVersion: 2,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_list', access: 'masked' }],
      }).outcome,
    ).toBe('committed');
    // The written cell is no longer delivered, so it decides nothing about the selection.
    expect(engine.getField('f_list', 'r1').value).toEqual({ kind: 'withheld', reason: 'masked' });
    expect(engine.getField('f_pick', 'r1').invalidValue).toBeUndefined();
    expect(canonicalizeRestricted(engine.getField('f_list', 'r1'))).not.toContain('1,2');
  });

  it('reads the stored row domain when an item default is overridden', () => {
    const rowed = rowedSchema('client');
    const writer = rowed.rules?.[0];
    const rows = rowed.fields[0];
    if (writer === undefined || rows === undefined) {
      throw new Error('the fixture lost its row declaration or writer');
    }
    const compiled: CompiledSchema = {
      ...rowed,
      fields: [
        {
          ...rows,
          fields: [
            ...(rows.fields ?? []),
            { fieldId: 'f_override', primitive: 'boolean', control: 'checkbox' },
          ],
        },
      ],
      rules: [{ ...writer, kind: 'defaultCompute', overrideFieldId: 'f_override' }],
    };
    const engine = createEngine(compiled, {
      input: {
        values: {
          f_rows: [{ f_key: 'r1', f_list: [1], f_override: true, f_pick: [2] }],
        },
      },
      ports: {},
    });

    expect(engine.getField('f_list', 'r1').value).toEqual({ kind: 'value', value: [1] });
    expect(engine.getField('f_pick', 'r1').invalidValue).toBe(2);
  });

  it('reads the stored domain when a default writer is overridden', () => {
    const compiled: CompiledSchema = {
      schemaId: 'overridden_default_field_source',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_list',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'string' },
        },
        { fieldId: 'f_override', primitive: 'boolean', control: 'checkbox' },
        {
          fieldId: 'f_choice',
          primitive: 'string',
          control: 'select',
          optionSource: { kind: 'field', fieldId: 'f_list' },
        },
      ],
      rules: [
        {
          ruleId: 'r_list_default',
          kind: 'defaultCompute',
          scope: 'field',
          fieldId: 'f_list',
          overrideFieldId: 'f_override',
          evaluateOn: 'client',
          expr: { kind: 'list', items: [{ kind: 'literal', domain: 'string', value: 'brie' }] },
        },
      ],
    };
    const engine = createEngine(compiled, {
      input: { values: { f_list: ['brie'], f_override: true, f_choice: 'stilton' } },
      ports: {},
    });

    // An active override leaves the source's stored value in force and records no writer entry.
    // That is not an undecided domain: the stored list still refuses a selection it does not hold.
    expect(engine.getField('f_list').value).toEqual({ kind: 'value', value: ['brie'] });
    expect(engine.getField('f_choice').invalidValue).toBe('stilton');
  });

  it.each(['server', 'unreadable'] as const)(
    'reads the stored domain when a default is deferred or its override is unreadable (%s)',
    (mode) => {
      const compiled: CompiledSchema = {
        schemaId: 'undecided_default_field_source',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_list',
            primitive: 'array',
            control: 'multiselect',
            items: { primitive: 'string' },
          },
          { fieldId: 'f_override', primitive: 'boolean', control: 'checkbox' },
          {
            fieldId: 'f_choice',
            primitive: 'string',
            control: 'select',
            optionSource: { kind: 'field', fieldId: 'f_list' },
          },
        ],
        rules: [
          {
            ruleId: 'r_list_default',
            kind: 'defaultCompute',
            scope: 'field',
            fieldId: 'f_list',
            overrideFieldId: 'f_override',
            evaluateOn: mode === 'server' ? 'server' : 'client',
            expr: { kind: 'list', items: [{ kind: 'literal', domain: 'string', value: 'brie' }] },
          },
        ],
      };
      const engine = createEngine(compiled, {
        input: {
          values: {
            f_list: ['brie'],
            f_choice: 'stilton',
            ...(mode === 'unreadable' ? { f_override: true } : {}),
          },
          ...(mode === 'unreadable'
            ? {
                overlay: {
                  accessVersion: 1,
                  defaultAccess: 'read_write' as const,
                  rules: [
                    { kind: 'exact' as const, match: 'f_override', access: 'write_only' as const },
                  ],
                },
              }
            : {}),
        },
        ports: {},
      });

      // Neither case applied a default or proved an active override. The stored source remains in
      // force, so its domain still refuses a selection it does not hold.
      expect(engine.report().rules[0]?.status).toBe(mode === 'server' ? 'DEFERRED' : 'UNKNOWN');
      expect(engine.getField('f_list').value).toEqual({ kind: 'value', value: ['brie'] });
      expect(engine.getField('f_choice').invalidValue).toBe('stilton');
    },
  );

  it('reads a field-level computed source, not the submitted list', () => {
    const compiled: CompiledSchema = {
      schemaId: 'computed_field_source',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_list',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'string' },
        },
        {
          fieldId: 'f_choice',
          primitive: 'string',
          control: 'select',
          optionSource: { kind: 'field', fieldId: 'f_list' },
        },
      ],
      rules: [
        {
          ruleId: 'r_list',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_list',
          evaluateOn: 'client',
          expr: { kind: 'list', items: [{ kind: 'literal', domain: 'string', value: 'brie' }] },
        },
      ],
    };
    const held = createEngine(compiled, {
      input: { values: { f_choice: 'brie' } },
      ports: {},
    });
    expect(held.getField('f_choice').invalidValue).toBeUndefined();
    const refused = createEngine(compiled, {
      input: { values: { f_choice: 'stilton' } },
      ports: {},
    });
    expect(refused.getField('f_choice').invalidValue).toBe('stilton');
  });
});
