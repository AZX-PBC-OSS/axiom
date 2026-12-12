import { describe, expect, it } from 'vitest';
import { createEngine } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  Engine,
  EngineFieldState,
  ExprNode,
  FormBlocker,
  FormState,
  GateItemResult,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type { FieldError, GateFieldError } from '../field-error.js';
import type { FieldProps } from '../field-props.js';
import { FormStore } from '../form-store.js';
import { sameFieldErrors, sameFieldProps } from '../store/derive.js';
import { buildFormSummary, sameFormSummary } from '../store/form-channel.js';
import type { FormSummary } from '../store/form-channel.js';
import { sameGateView } from '../store/gates.js';
import type { GateView } from '../store/gates.js';
import { fieldFacts } from '../store/fields.js';
import { NO_VISIBILITY } from '../store/visibility.js';
import { SessionView } from '../store/view.js';

/**
 * The summary's failure lists are projections of one computation.
 *
 * The builder walks every visible binding once and partitions the engine's blocker list once,
 * then every list a host reads is a view of those two facts. This suite proves it from the two
 * directions a second derivation would show up:
 *
 * - it counts the engine reads: one per visible binding, never one more per blocker, so a
 *   blocker cannot be painted by asking the field a second time;
 * - it checks the views against each other on a form that has both painted and waiting
 *   blockers, so no two lists can state different answers about the same reason.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const FALSE: ExprNode = { kind: 'literal', domain: 'boolean', value: false };

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_a', primitive: 'string', control: 'text' },
  { fieldId: 'f_b', primitive: 'string', control: 'text' },
  { fieldId: 'f_c', primitive: 'string', control: 'text' },
];

function required(fieldId: string): CompiledRule {
  return {
    ruleId: `r_${fieldId}_required`,
    kind: 'required',
    scope: 'field',
    fieldId,
    evaluateOn: 'client',
    expr: TRUE,
  };
}

const SCHEMA: CompiledSchema = {
  schemaId: 'summary_derivation_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
  rules: [
    required('f_a'),
    required('f_b'),
    {
      ruleId: 'r_c_hidden',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_c',
      evaluateOn: 'client',
      expr: FALSE,
    },
  ],
};

/** One engine whose `getField` calls are counted; every other member is the engine's own. */
function countedEngine(engine: Engine): { readonly engine: Engine; readonly reads: () => number } {
  let reads = 0;
  const counted: Engine = new Proxy(engine, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (property === 'getField' && typeof value === 'function') {
        return (fieldId: string, rowKey?: string | number): EngineFieldState => {
          reads += 1;
          return target.getField(fieldId, rowKey);
        };
      }
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { engine: counted, reads: () => reads };
}

/** The summary one reveal policy builds over the same engine state. */
function summaryUnder(
  engine: Engine,
  form: FormState,
  reveal: 'touched' | 'always' | 'submit',
  submitCount: number,
  schema: CompiledSchema = SCHEMA,
): FormSummary {
  return buildFormSummary({
    engine,
    form,
    facts: fieldFacts(schema.fields),
    view: new SessionView(),
    submission: {
      submitCount,
      isSubmitting: false,
      submitSucceeded: false,
      verdictStated: false,
      verdictSequence: 0,
    },
    reveal,
    ruleReads: new Map(),
    visibilityOf: () => NO_VISIBILITY,
  });
}

/** Every surviving list, checked against the one list each of them projects. */
function assertOneComputation(summary: FormSummary): void {
  // The partition: visible and waiting are the same list split once, so their concatenation is
  // the blocker list (order preserved) and no blocker is in both.
  const visible = new Set(summary.visibleBlockers);
  expect(summary.unansweredBlockers.some((blocker) => visible.has(blocker))).toBe(false);
  expect([...summary.visibleBlockers, ...summary.unansweredBlockers]).toEqual([
    ...summary.blockers,
  ]);
  expect(summary.hasUnansweredBlockers).toBe(summary.unansweredBlockers.length > 0);

  // The required keys are read off each blocker list, not remembered beside it.
  const requiredKeys = (blockers: FormSummary['blockers']): readonly string[] =>
    blockers.flatMap((blocker) =>
      blocker.kind === 'required'
        ? [
            blocker.rowKey === undefined
              ? blocker.fieldId
              : `${blocker.fieldId}@${String(blocker.rowKey)}`,
          ]
        : [],
    );
  expect(summary.missingRequiredFields).toEqual(requiredKeys(summary.blockers));
  expect(summary.visibleMissingRequiredFields).toEqual(requiredKeys(summary.visibleBlockers));

  // The count a heading paints is the painted lists' own lengths.
  const formLevel = summary.visibleBlockers.filter(
    (blocker) =>
      blocker.kind === 'gate' ||
      blocker.kind === 'media' ||
      blocker.kind === 'rowCount' ||
      blocker.kind === 'scale' ||
      blocker.kind === 'unavailableOption' ||
      (blocker.kind === 'rule' && blocker.fieldId === undefined),
  ).length;
  expect(summary.visibleErrorCount).toBe(summary.visibleBlockingErrors.length + formLevel);

  // The flags beside a list are its emptiness, never a second decision.
  expect(summary.isDirty).toBe(summary.dirtyFields.length > 0);
  expect(summary.isSubmitted).toBe(summary.submitCount > 0);

  // A verdict that permits a submission permits every blocking list to be empty.
  if (summary.verdict === 'SUBMIT') {
    expect(summary.blockers).toEqual([]);
    expect(summary.errors).toEqual([]);
  }
}

/** Two fields are required and one value is present; only `f_a` is missing. */
function missingOne(): { readonly engine: Engine; readonly form: FormState } {
  const engine = createEngine(SCHEMA, { input: { values: { f_b: 'given' } } });
  return { engine, form: engine.getFormState() };
}

describe('the form summary is one derivation with named views', () => {
  it('reads every visible binding once, never once more per blocker', () => {
    const { engine, form } = missingOne();
    const counted = countedEngine(engine);
    const summary = summaryUnder(counted.engine, form, 'always', 1);

    // A painted required blocker exists, so a second walk would show up as an extra read. Every
    // addressed binding is asked exactly once — the hidden one included, so the walk can learn
    // it is hidden — and the blockers add none.
    expect(summary.visibleBlockers.length).toBeGreaterThan(0);
    expect(counted.reads()).toBe(FIELDS.length);
  });

  it('states the same partition at every reveal policy and submit count', () => {
    for (const reveal of ['touched', 'always', 'submit'] as const) {
      for (const submitCount of [0, 1]) {
        const { engine, form } = missingOne();
        const summary = summaryUnder(engine, form, reveal, submitCount);
        expect(summary.blockers.length).toBeGreaterThan(0);
        assertOneComputation(summary);
      }
    }
  });

  it('moves a required reason between painted and waiting, and never duplicates it', () => {
    const { engine, form } = missingOne();
    const waiting = summaryUnder(engine, form, 'touched', 0);
    const painted = summaryUnder(engine, form, 'always', 0);

    // Under `touched` an untouched requirement is a question, not a failure.
    expect(waiting.unansweredBlockers).toEqual([...waiting.blockers]);
    expect(waiting.visibleBlockers).toEqual([]);
    expect(waiting.visibleMissingRequiredFields).toEqual([]);
    expect(waiting.hasUnansweredBlockers).toBe(true);
    expect(waiting.visibleErrorCount).toBe(0);

    // Under `always` the same blocker is the painted requirement, with its own key.
    expect(painted.visibleBlockers).toEqual([...painted.blockers]);
    expect(painted.unansweredBlockers).toEqual([]);
    expect(painted.hasUnansweredBlockers).toBe(false);
    expect(painted.visibleMissingRequiredFields).toEqual(painted.missingRequiredFields);
    expect(painted.visibleErrorCount).toBe(painted.visibleBlockingErrors.length);
  });

  it('counts decided blockers that have no binding error projection', () => {
    const schema: CompiledSchema = {
      schemaId: 'summary_declared_fact_counts',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_choice',
          primitive: 'string',
          control: 'select',
          options: [{ code: 'gold', labelKey: 'option.gold', availableWhen: FALSE }],
        },
        {
          fieldId: 'f_amount',
          primitive: 'decimal',
          control: 'decimal',
          maxScale: 1,
          maxScaleMessageKey: 'validate.amount.scale',
        },
      ],
    };
    const engine = createEngine(schema, {
      input: { values: { f_choice: 'gold', f_amount: '1.25' } },
    });
    const summary = summaryUnder(engine, engine.getFormState(), 'always', 0, schema);
    expect(summary.visibleBlockers.map((blocker) => blocker.kind)).toEqual([
      'unavailableOption',
      'scale',
    ]);
    expect(summary.visibleBlockingErrors).toEqual([]);
    expect(summary.visibleErrorCount).toBe(2);
    expect(summary.isValid).toBe(false);
    assertOneComputation(summary);
  });

  it.each([
    {
      name: 'scale',
      schema: {
        schemaId: 'summary_scale_validity',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_amount',
            primitive: 'decimal',
            control: 'decimal',
            maxScale: 1,
            maxScaleMessageKey: 'validate.amount.scale',
          },
        ],
      } satisfies CompiledSchema,
      values: { f_amount: '1.25' },
    },
    {
      name: 'media',
      schema: {
        schemaId: 'summary_media_validity',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_photo',
            primitive: 'media_ref',
            control: 'media_capture',
            accept: ['image/png'],
          },
        ],
      } satisfies CompiledSchema,
      values: {
        f_photo: {
          id: 'm_1',
          sha256: 'a'.repeat(64),
          mime: 'application/zip',
          byteSize: 1,
          tags: [],
          status: 'CAPTURED',
        },
      },
    },
    {
      name: 'rowCount',
      schema: {
        schemaId: 'summary_row_count_validity',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_rows',
            primitive: 'array',
            control: 'tags',
            items: { primitive: 'string' },
            rowsFrom: { kind: 'literal', domain: 'integer', value: 2 },
            rowsFromSource: '2',
          },
        ],
      } satisfies CompiledSchema,
      values: { f_rows: ['one'] },
    },
  ] satisfies readonly {
    readonly name: string;
    readonly schema: CompiledSchema;
    readonly values: Readonly<Record<string, WireValue>>;
  }[])('does not call an unprojected $name failure valid', ({ schema, values }) => {
    const engine = createEngine(schema, { input: { values } });
    const summary = summaryUnder(engine, engine.getFormState(), 'always', 0, schema);
    expect(summary.visibleBlockers).toHaveLength(1);
    expect(summary.visibleBlockingErrors).toEqual([]);
    expect(summary.isValid).toBe(false);
  });

  it('counts a hidden binding nowhere and still names the visible requirement', () => {
    const { engine, form } = missingOne();
    const summary = summaryUnder(engine, form, 'always', 0);
    // `f_a` is the one missing requirement; `f_c` is hidden by its `visible` rule, so it
    // contributes no failure, no dirty key and no touched key.
    expect(summary.missingRequiredFields).toEqual(['f_a']);
    expect(
      summary.errors.every((error) => error.kind !== 'required' || error.fieldId === 'f_a'),
    ).toBe(true);
    // This session captured no baseline, so the one value the record holds reads as an edit and
    // the hidden field is named nowhere.
    expect(summary.dirtyFields).toEqual(['f_b']);
    expect(summary.touchedFields).toEqual([]);
  });
});

describe('sameComputation overridden propagation and gate fields comparators', () => {
  it('replaces FieldProps when a defaultCompute field flips overridden even for the same value', () => {
    const schema: CompiledSchema = {
      schemaId: 'react_overridden_default_compute',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_rate', primitive: 'string', control: 'text' },
        { fieldId: 'f_override', primitive: 'boolean', control: 'checkbox' },
      ],
      rules: [
        {
          ruleId: 'r_default_rate',
          kind: 'defaultCompute',
          scope: 'field',
          fieldId: 'f_rate',
          overrideFieldId: 'f_override',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'string', value: 'standard' },
        },
      ],
    };
    const store = new FormStore(
      {
        compiled: schema,
        initialValues: { f_rate: 'standard' },
        access: [
          { fieldId: 'f_rate', access: 'read_write' },
          { fieldId: 'f_override', access: 'read_write' },
        ],
      },
      'test',
    );
    const initial = store.getFieldProps('f_rate');
    expect(initial.computation).toEqual({ kind: 'value', value: 'standard' });

    // Setting the companion override record flips `computation.overridden` while the value stays `'standard'`.
    store.setValueFor('f_override')(true);
    const overridden = store.getFieldProps('f_rate');
    expect(overridden.computation).toEqual({
      kind: 'value',
      value: 'standard',
      overridden: true,
    });
    expect(overridden).not.toBe(initial);

    // Clearing the override record restores the un-overridden default computation.
    store.handle().setNull('f_override');
    const restored = store.getFieldProps('f_rate');
    expect(restored.computation).toEqual({ kind: 'value', value: 'standard' });
    expect(restored).not.toBe(overridden);
  });

  it('distinguishes overridden across value, undetermined, and withheld computation arms in sameFieldProps', () => {
    const schema: CompiledSchema = {
      schemaId: 'react_same_computation_arms',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_a', primitive: 'string', control: 'text' }],
    };
    const store = new FormStore(
      {
        compiled: schema,
        initialValues: { f_a: 'x' },
        access: [{ fieldId: 'f_a', access: 'read_write' }],
      },
      'test',
    );
    const base: FieldProps = store.getFieldProps('f_a');

    const cases: readonly (readonly [FieldProps['computation'], FieldProps['computation']])[] = [
      [
        { kind: 'value', value: 'x' },
        { kind: 'value', value: 'x', overridden: true },
      ],
      [
        { kind: 'undetermined', status: 'UNKNOWN' },
        { kind: 'undetermined', status: 'UNKNOWN', overridden: true },
      ],
      [{ kind: 'withheld' }, { kind: 'withheld', overridden: true }],
    ];

    for (const [plain, overridden] of cases) {
      expect(sameFieldProps({ ...base, computation: plain }, { ...base, computation: plain })).toBe(
        true,
      );
      expect(
        sameFieldProps({ ...base, computation: overridden }, { ...base, computation: overridden }),
      ).toBe(true);
      expect(
        sameFieldProps({ ...base, computation: plain }, { ...base, computation: overridden }),
      ).toBe(false);
    }
  });

  it('propagates gate blocker fields and compares fields in sameBlocker, sameItems, and sameError', () => {
    const schema: CompiledSchema = {
      schemaId: 'react_gate_fields_fixture',
      schemaVersion: 1,
      exprVersion: 1,
      primaryGateId: 'g_ready',
      fields: [
        { fieldId: 'f_a', primitive: 'string', control: 'text' },
        { fieldId: 'f_b', primitive: 'string', control: 'text' },
      ],
      rules: [
        {
          ruleId: 'g_ready',
          kind: 'gate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          expr: TRUE,
          gate: {
            hard: true,
            items: [
              {
                itemId: 'item_a',
                messageKey: 'gate.item_a',
                expr: {
                  kind: 'compare',
                  op: '==',
                  args: [
                    { kind: 'path', path: 'f_a' },
                    { kind: 'literal', domain: 'string', value: 'ok' },
                  ],
                },
              },
            ],
          },
        },
      ],
    };

    const store = new FormStore(
      {
        compiled: schema,
        initialValues: { f_a: 'bad', f_b: 'x' },
        access: [
          { fieldId: 'f_a', access: 'read_write' },
          { fieldId: 'f_b', access: 'read_write' },
        ],
      },
      'test',
    );
    const summary = store.getFormSummary();
    const gateBlocker = summary.blockers.find((blocker) => blocker.kind === 'gate');
    expect(gateBlocker).toEqual({
      kind: 'gate',
      gateId: 'g_ready',
      itemId: 'item_a',
      messageKey: 'gate.item_a',
      fields: [{ fieldId: 'f_a' }],
    });

    // `sameFormSummary` / `sameBlocker` distinguishes gate `fields`.
    const blockerNoFields: FormBlocker = {
      kind: 'gate',
      gateId: 'g_ready',
      itemId: 'item_a',
      messageKey: 'gate.item_a',
    };
    const blockerFieldA: FormBlocker = { ...blockerNoFields, fields: [{ fieldId: 'f_a' }] };
    const blockerFieldARow: FormBlocker = {
      ...blockerNoFields,
      fields: [{ fieldId: 'f_a', rowKey: 'r1' }],
    };
    const blockerFieldB: FormBlocker = { ...blockerNoFields, fields: [{ fieldId: 'f_b' }] };

    expect(
      sameFormSummary(
        { ...summary, blockers: [blockerFieldA] },
        { ...summary, blockers: [{ ...blockerFieldA, fields: [{ fieldId: 'f_a' }] }] },
      ),
    ).toBe(true);
    expect(
      sameFormSummary(
        { ...summary, blockers: [blockerNoFields] },
        { ...summary, blockers: [blockerFieldA] },
      ),
    ).toBe(false);
    expect(
      sameFormSummary(
        { ...summary, blockers: [blockerFieldA] },
        { ...summary, blockers: [blockerFieldB] },
      ),
    ).toBe(false);
    expect(
      sameFormSummary(
        { ...summary, blockers: [blockerFieldA] },
        { ...summary, blockers: [blockerFieldARow] },
      ),
    ).toBe(false);

    // `sameGateView` / `sameItems` distinguishes gate item `fields`.
    const baseItem: GateItemResult = {
      itemId: 'item_a',
      status: 'FAIL',
      messageKey: 'gate.item_a',
    };
    const viewOf = (item: GateItemResult): GateView => ({
      gateId: 'g_ready',
      hard: true,
      status: 'FAIL',
      outcome: 'BLOCKED',
      items: [item],
      open: false,
    });
    expect(
      sameGateView(
        viewOf({ ...baseItem, fields: [{ fieldId: 'f_a' }] }),
        viewOf({ ...baseItem, fields: [{ fieldId: 'f_a' }] }),
      ),
    ).toBe(true);
    expect(
      sameGateView(viewOf(baseItem), viewOf({ ...baseItem, fields: [{ fieldId: 'f_a' }] })),
    ).toBe(false);
    expect(
      sameGateView(
        viewOf({ ...baseItem, fields: [{ fieldId: 'f_a' }] }),
        viewOf({ ...baseItem, fields: [{ fieldId: 'f_b' }] }),
      ),
    ).toBe(false);
    expect(
      sameGateView(
        viewOf({ ...baseItem, fields: [{ fieldId: 'f_a', rowKey: 1 }] }),
        viewOf({ ...baseItem, fields: [{ fieldId: 'f_a', rowKey: '1' }] }),
      ),
    ).toBe(false);

    // `sameFieldErrors` / `sameError` distinguishes `GateFieldError.fields`.
    const errNoFields: GateFieldError = {
      kind: 'gate',
      blocking: true,
      gateId: 'g_ready',
      itemId: 'item_a',
      messageKey: 'gate.item_a',
    };
    const errFieldA: FieldError = { ...errNoFields, fields: [{ fieldId: 'f_a' }] };
    const errFieldB: FieldError = { ...errNoFields, fields: [{ fieldId: 'f_b' }] };
    const errFieldRow: FieldError = { ...errNoFields, fields: [{ fieldId: 'f_a', rowKey: 'r1' }] };

    expect(sameFieldErrors([errFieldA], [{ ...errNoFields, fields: [{ fieldId: 'f_a' }] }])).toBe(
      true,
    );
    expect(sameFieldErrors([errNoFields], [errFieldA])).toBe(false);
    expect(sameFieldErrors([errFieldA], [errFieldB])).toBe(false);
    expect(sameFieldErrors([errFieldA], [errFieldRow])).toBe(false);
  });
});
