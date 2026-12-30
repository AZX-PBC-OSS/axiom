// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AccessEntry,
  CompiledSchema,
  EngineOperation,
  EngineOutcome,
  ExprNode,
  FormBlocker,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory, useField, useForm, useWatch } from '@azx-pbc/axiom-react';
import type {
  FieldProps,
  FormHandle,
  FormSummary,
  Proposal,
  PublishTrace,
  WriteProposal,
} from '@azx-pbc/axiom-react';
import { FormStore } from '../form-store.js';

afterEach(cleanup);

/**
 * Staged user writes, `[ENGINE-8.2.1]`.
 *
 * With `onWriteProposed` installed the session previews every user write: one whose change set
 * adds a blocker that offers alternatives is staged and reported instead of committed, and every
 * other write commits as it always did. These cases drive the write through a control, because
 * the store's job is what a control's own keystroke does.
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const string = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });
const atLeast = (left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op: '>=',
  args: [left, right],
});

const SCHEMA: CompiledSchema = {
  schemaId: 'react_staged_write_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_cores', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    {
      fieldId: 'f_plan',
      primitive: 'string',
      control: 'select',
      options: [
        {
          code: 'gold',
          labelKey: 'm.gold',
          availableWhen: atLeast(path('f_cores'), integer(8)),
          unavailableMessageKey: 'm.reason',
          unavailableParams: { cores: path('f_cores') },
          suggests: [
            {
              labelKey: 'm.alt.gold',
              operations: [{ kind: 'value', ref: { fieldId: 'f_plan' }, value: string('bronze') }],
            },
          ],
        },
        {
          code: 'silver',
          labelKey: 'm.silver',
          availableWhen: atLeast(path('f_cores'), integer(4)),
          unavailableMessageKey: 'm.reason',
          unavailableParams: { cores: path('f_cores') },
          suggests: [
            {
              labelKey: 'm.alt.silver',
              operations: [{ kind: 'value', ref: { fieldId: 'f_plan' }, value: string('bronze') }],
            },
          ],
        },
        { code: 'bronze', labelKey: 'm.bronze' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_qty',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_qty',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.qty',
      expr: atLeast(path('f_qty'), integer(0)),
      suggests: [
        {
          labelKey: 'm.alt.qty',
          operations: [{ kind: 'value', ref: { fieldId: 'f_qty' }, value: integer(0) }],
        },
      ],
    },
  ],
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_cores', access: 'read_write' },
  { fieldId: 'f_qty', access: 'read_write' },
  { fieldId: 'f_plan', access: 'read_write' },
];

interface Log {
  readonly proposals: WriteProposal[];
  readonly traces: PublishTrace[];
  readonly fields: Map<string, FieldProps>;
  readonly handles: Map<string, FormHandle>;
  readonly renders: Map<string, number>;
}

/** The one bound control these cases type into, recording the props it painted. */
function PlanControl({ log }: { readonly log: Log }): ReactElement {
  const field = useField('f_plan');
  const form = useForm();
  log.fields.set('f_plan', field);
  log.handles.set('form', form);
  log.renders.set('f_plan', (log.renders.get('f_plan') ?? 0) + 1);
  return (
    <input
      aria-label="plan"
      value={typeof field.value === 'string' ? field.value : ''}
      onChange={(event) => {
        field.setValue(event.target.value);
      }}
    />
  );
}

/** A second control, so a rule's alternatives can be staged through the same door. */
function QtyControl({ log }: { readonly log: Log }): ReactElement {
  const field = useField('f_qty');
  log.fields.set('f_qty', field);
  log.renders.set('f_qty', (log.renders.get('f_qty') ?? 0) + 1);
  return (
    <input
      aria-label="qty"
      type="number"
      value={typeof field.value === 'number' ? String(field.value) : ''}
      onChange={(event) => {
        field.setValue(Number(event.target.value));
      }}
    />
  );
}

/** A control whose only store read is the value channel, independent of `FieldProps`. */
function WatchedPlanControl({ log }: { readonly log: Log }): ReactElement {
  const state = useWatch('f_plan');
  log.handles.set('form', useForm());
  log.renders.set('watched', (log.renders.get('watched') ?? 0) + 1);
  return (
    <input
      aria-label="watched plan"
      value={state.kind === 'value' && typeof state.value === 'string' ? state.value : ''}
      onChange={(event) => {
        log.handles.get('form')?.setValue('f_plan', event.target.value);
      }}
    />
  );
}

/** A write issued before the provider's first layout effect, through the stable public handle. */
function FirstLayoutWrite({ log }: { readonly log: Log }): null {
  const form = useForm();
  log.handles.set('form', form);
  useLayoutEffect(() => {
    form.setValue('f_plan', 'gold');
  }, [form]);
  return null;
}

interface Harness {
  readonly log: Log;
  readonly summary: () => FormSummary;
}

function renderForm(
  initialValues: Readonly<Record<string, WireValue>>,
  onWriteProposed?: (proposal: WriteProposal) => void,
): Harness {
  const log: Log = {
    proposals: [],
    traces: [],
    fields: new Map(),
    handles: new Map(),
    renders: new Map(),
  };
  const report = (proposal: WriteProposal): void => {
    log.proposals.push(proposal);
    onWriteProposed?.(proposal);
  };
  render(
    <FormProvider
      compiled={SCHEMA}
      initialValues={initialValues}
      access={ACCESS}
      onPublish={(trace) => {
        log.traces.push(trace);
      }}
      {...(onWriteProposed === undefined ? {} : { onWriteProposed: report })}
    >
      <PlanControl log={log} />
      <QtyControl log={log} />
    </FormProvider>,
  );
  return { log, summary: () => summaryOf(log) };
}

function summaryOf(log: Log): FormSummary {
  const handle = log.handles.get('form');
  if (handle === undefined) throw new Error('the form handle never rendered');
  return handle.getState();
}

function handleOf(log: Log): FormHandle {
  const handle = log.handles.get('form');
  if (handle === undefined) throw new Error('the form handle never rendered');
  return handle;
}

/** The committed value the plan control painted. */
function planValue(log: Log): WireValue | null | undefined {
  return log.fields.get('f_plan')?.value;
}

/** The option blocker the summary states for the held plan code, when one is stated. */
function optionBlocker(summary: FormSummary): FormBlocker | undefined {
  return summary.blockers.find((blocker) => blocker.kind === 'unavailableOption');
}

function planInput(): HTMLInputElement {
  return screen.getByLabelText('plan', { selector: 'input' });
}

describe('a write that adds a blocker offering alternatives', () => {
  it('is staged and reported instead of committed', () => {
    const { log, summary } = renderForm({ f_plan: 'bronze', f_cores: 0 }, () => undefined);

    act(() => {
      fireEvent.change(planInput(), { target: { value: 'gold' } });
    });

    expect(log.proposals).toHaveLength(1);
    const [proposal] = log.proposals;
    expect(proposal?.binding).toEqual({ fieldId: 'f_plan' });
    // The proposal states the blocker the write would add, with the alternative it offers.
    expect(proposal?.delta.addedBlockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_plan',
        code: 'gold',
        messageKey: 'm.reason',
        params: { cores: 0 },
        suggestions: [
          {
            labelKey: 'm.alt.gold',
            operations: [{ kind: 'value', ref: { fieldId: 'f_plan' }, value: 'bronze' }],
          },
        ],
      },
    ]);
    // Nothing was written: the held code, the dirty marks and the summary are as they were.
    expect(planValue(log)).toBe('bronze');
    expect(summary().dirtyFields).toEqual([]);
    expect(summary().blockers).toEqual([]);
    // A staged write runs no committed pass, so the trace stream states nothing; the
    // confirmation itself is announced on the form channel, which the pending-proposal
    // observable case proves.
    expect(log.traces).toEqual([]);
  });

  it('answers the handle with a write the record has not taken, and stages it the same way', () => {
    const { log } = renderForm({ f_plan: 'bronze', f_cores: 0 }, () => undefined);

    const outcome = handleOf(log).setValue('f_plan', 'gold');

    expect(outcome).toEqual({ outcome: 'queued' });
    expect(log.proposals).toHaveLength(1);
    expect(log.proposals[0]?.binding).toEqual({ fieldId: 'f_plan' });
    expect(planValue(log)).toBe('bronze');
    expect(summaryOf(log).dirtyFields).toEqual([]);
  });

  it('stages a rule alternative that a write would add', () => {
    const { log } = renderForm({ f_plan: 'bronze', f_cores: 0, f_qty: 2 }, () => undefined);

    act(() => {
      fireEvent.change(screen.getByLabelText('qty', { selector: 'input' }), {
        target: { value: '-1' },
      });
    });

    expect(log.proposals).toHaveLength(1);
    expect(log.proposals[0]?.delta.addedBlockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_qty',
        fieldId: 'f_qty',
        messageKey: 'm.qty',
        suggestions: [
          {
            labelKey: 'm.alt.qty',
            operations: [{ kind: 'value', ref: { fieldId: 'f_qty' }, value: 0 }],
          },
        ],
      },
    ]);
    expect(log.fields.get('f_qty')?.value).toBe(2);
    expect(summaryOf(log).dirtyFields).toEqual([]);
  });
});

describe('a write that adds no blocker offering alternatives', () => {
  it('commits immediately, even with the interceptor installed', () => {
    const { log, summary } = renderForm({ f_plan: 'gold', f_cores: 0 }, () => undefined);
    // The held code is unavailable from the start; the write clears that blocker.
    expect(optionBlocker(summary())).toMatchObject({ kind: 'unavailableOption', code: 'gold' });

    act(() => {
      fireEvent.change(planInput(), { target: { value: 'bronze' } });
    });

    expect(log.proposals).toEqual([]);
    expect(planValue(log)).toBe('bronze');
    expect(summary().blockers).toEqual([]);
    expect(summary().dirtyFields).toEqual(['f_plan']);
    expect(log.traces).toHaveLength(1);
  });
});

describe('a committing write with the interceptor installed', () => {
  it('answers with the same outcome and patches as a session that stages nothing', () => {
    const open = (): FormStore =>
      new FormStore(
        { compiled: SCHEMA, initialValues: { f_plan: 'gold', f_cores: 0 }, access: ACCESS },
        'staged',
      );
    const staged = open();
    staged.interceptWrites(() => undefined);
    const plain = open();

    // The write clears the held code, so it adds no blocker and commits: the previewed candidate
    // is installed and the engine's own answer is unchanged by the prop.
    expect(staged.handle().setValue('f_plan', 'bronze')).toEqual(
      plain.handle().setValue('f_plan', 'bronze'),
    );
    expect(staged.handle().getValues()).toEqual(plain.handle().getValues());
  });
});

describe('a write replacing one unavailable code with another', () => {
  it('stages the new code because the code is part of blocker identity', () => {
    const { log } = renderForm({ f_plan: 'gold', f_cores: 0 }, () => undefined);

    act(() => {
      fireEvent.change(planInput(), { target: { value: 'silver' } });
    });

    expect(log.proposals).toHaveLength(1);
    const delta = log.proposals[0]?.delta;
    const codes = (blockers: readonly FormBlocker[]): (string | number)[] =>
      blockers.flatMap((blocker) => (blocker.kind === 'unavailableOption' ? [blocker.code] : []));
    // Same field, same reason key, different code: one blocker cleared and one added.
    expect(codes(delta?.clearedBlockers ?? [])).toEqual(['gold']);
    expect(codes(delta?.addedBlockers ?? [])).toEqual(['silver']);
    expect(delta?.clearedBlockers[0]).toMatchObject({ messageKey: 'm.reason' });
    expect(delta?.addedBlockers[0]).toMatchObject({ messageKey: 'm.reason' });
    expect(planValue(log)).toBe('gold');
  });

  it('commits the same write when the host stages nothing', () => {
    const { log, summary } = renderForm({ f_plan: 'gold', f_cores: 0 });

    act(() => {
      fireEvent.change(planInput(), { target: { value: 'silver' } });
    });

    expect(planValue(log)).toBe('silver');
    expect(summary().dirtyFields).toEqual(['f_plan']);
    expect(optionBlocker(summary())).toMatchObject({ code: 'silver' });
  });
});

describe('one pending proposal at a time', () => {
  it('replaces the previous proposal with the newer write', () => {
    const { log } = renderForm({ f_plan: 'bronze', f_cores: 0 }, () => undefined);

    act(() => {
      fireEvent.change(planInput(), { target: { value: 'gold' } });
    });
    act(() => {
      fireEvent.change(planInput(), { target: { value: 'silver' } });
    });

    expect(log.proposals).toHaveLength(2);
    const [first, second] = log.proposals;
    expect(first?.delta.addedBlockers[0]).toMatchObject({ code: 'gold' });
    expect(second?.delta.addedBlockers[0]).toMatchObject({ code: 'silver' });
    if (first === undefined || second === undefined)
      throw new Error('both proposals were reported');
    // The store holds one pending proposal: the newer write is the one it states.
    expect(second.sequence).toBeGreaterThan(first.sequence);
    expect(handleOf(log).getState().pendingProposal).toEqual({
      sequence: second.sequence,
      binding: second.binding,
    });

    // The older write is no longer the one the session is confirming, so it commits nothing.
    expect(handleOf(log).applyProposal(first)).toMatchObject({
      outcome: 'refused',
      code: 'PROPOSAL_SUPERSEDED',
      sequence: first.sequence,
      latest: second.sequence,
    });
    expect(handleOf(log).getValues()['f_plan']).toBe('bronze');
    expect(handleOf(log).getState().pendingProposal).toEqual({
      sequence: second.sequence,
      binding: second.binding,
    });

    // Applying the newest commits it and clears the confirmation.
    expect(handleOf(log).applyProposal(second).outcome).toBe('committed');
    expect(handleOf(log).getValues()['f_plan']).toBe('silver');
    expect(handleOf(log).getState().pendingProposal).toBeUndefined();
  });
});

describe('declining a staged write', () => {
  it('repaints the committed value and records nothing', () => {
    const { log, summary } = renderForm({ f_plan: 'bronze', f_cores: 0 }, () => undefined);
    const renders = log.renders.get('f_plan') ?? 0;

    act(() => {
      fireEvent.change(planInput(), { target: { value: 'gold' } });
    });
    const [proposal] = log.proposals;
    if (proposal === undefined) throw new Error('the write was not staged');
    // Staging commits nothing, so no control paints an uncommitted value in the meantime.
    expect(planInput().value).toBe('bronze');

    act(() => {
      handleOf(log).discardProposal(proposal);
    });

    // The control re-rendered, and what it paints is the value the record still holds.
    expect(log.renders.get('f_plan') ?? 0).toBeGreaterThan(renders);
    expect(log.traces).toHaveLength(1);
    expect(planInput().value).toBe('bronze');
    expect(planValue(log)).toBe('bronze');
    expect(summary().dirtyFields).toEqual([]);
    expect(summary().touchedFields).toEqual([]);
  });

  it('repaints a control subscribed only through useWatch', () => {
    const log: Log = {
      proposals: [],
      traces: [],
      fields: new Map(),
      handles: new Map(),
      renders: new Map(),
    };
    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{ f_plan: 'bronze', f_cores: 0 }}
        access={ACCESS}
        onWriteProposed={(proposal) => {
          log.proposals.push(proposal);
        }}
      >
        <WatchedPlanControl log={log} />
      </FormProvider>,
    );
    const input: HTMLInputElement = screen.getByLabelText('watched plan', { selector: 'input' });

    fireEvent.change(input, { target: { value: 'gold' } });
    // React DOM restores a controlled input after the staged event. The value-only channel still
    // has to repaint for controlled hosts, including native controls outside React DOM.
    expect(input.value).toBe('bronze');
    const [proposal] = log.proposals;
    if (proposal === undefined) throw new Error('the watched write was not staged');
    act(() => {
      handleOf(log).discardProposal(proposal);
    });

    expect(input.value).toBe('bronze');
    expect(log.renders.get('watched') ?? 0).toBeGreaterThan(1);
  });

  it('commits the exact candidate when the host accepts it', () => {
    const { log, summary } = renderForm({ f_plan: 'bronze', f_cores: 0 }, () => undefined);

    act(() => {
      fireEvent.change(planInput(), { target: { value: 'gold' } });
    });
    const [proposal] = log.proposals;
    if (proposal === undefined) throw new Error('the write was not staged');

    act(() => {
      expect(handleOf(log).applyProposal(proposal).outcome).toBe('committed');
    });

    expect(log.traces).toHaveLength(1);
    expect(planInput().value).toBe('gold');
    expect(planValue(log)).toBe('gold');
    expect(summary().dirtyFields).toEqual(['f_plan']);
    expect(optionBlocker(summary())).toMatchObject({ code: 'gold' });
  });
});

/**
 * A list mutation is a user write too, so it is previewed through the same door: the row an
 * append would add is committed only once the host accepts the change set that adds it.
 */
describe('a structural write', () => {
  const ROW_SCHEMA: CompiledSchema = {
    schemaId: 'react_staged_rows_fixture',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_key' },
        fields: [
          { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_row_value', primitive: 'string', control: 'text' },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_one_row',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_rows',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.one_row',
        expr: {
          kind: 'compare',
          op: '<=',
          args: [{ kind: 'call', op: 'len', args: [path('f_rows')] }, integer(1)],
        },
        suggests: [
          {
            labelKey: 'm.alt.row',
            operations: [{ kind: 'removeRow', fieldId: 'f_rows', rowKey: 'r1' }],
          },
        ],
      },
    ],
  };

  const ROW_ACCESS: readonly AccessEntry[] = [
    { fieldId: 'f_rows', access: 'read_write' },
    { fieldId: 'f_row_key', access: 'read_write' },
    { fieldId: 'f_row_value', access: 'read_write' },
  ];

  const ORDER_SCHEMA: CompiledSchema = {
    ...ROW_SCHEMA,
    schemaId: 'react_staged_row_order_fixture',
    rules: [
      {
        ruleId: 'r_first_row',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_rows',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.first_row',
        expr: {
          kind: 'compare',
          op: '==',
          args: [
            {
              kind: 'call',
              op: 'first',
              args: [
                {
                  kind: 'comprehension',
                  binder: { name: 'r' },
                  source: path('f_rows'),
                  valueExpr: path('r.f_row_key'),
                },
              ],
            },
            string('r1'),
          ],
        },
        suggests: [
          {
            labelKey: 'm.alt.first_row',
            operations: [{ kind: 'removeRow', fieldId: 'f_rows', rowKey: 'r2' }],
          },
        ],
      },
    ],
  };

  it.each(['move', 'moveRow'] as const)(
    'stages a %s that adds an order-dependent blocker',
    (kind) => {
      const store = new FormStore(
        {
          compiled: ORDER_SCHEMA,
          initialValues: {
            f_rows: [
              { f_row_key: 'r1', f_row_value: 'one' },
              { f_row_key: 'r2', f_row_value: 'two' },
            ],
          },
          access: ROW_ACCESS,
        },
        'staged',
      );
      expect(store.handle().getState().blockers).toEqual([]);
      const proposals: WriteProposal[] = [];
      const traces: PublishTrace[] = [];
      store.interceptWrites((proposal) => {
        proposals.push(proposal);
      });
      store.observePublishes((trace) => {
        traces.push(trace);
      });

      if (kind === 'move') store.arrayControls('f_rows').move(0, 1);
      else store.arrayControls('f_rows').moveRow('r1', 1);

      expect(proposals).toHaveLength(1);
      expect(proposals[0]?.delta.addedBlockers).toEqual([
        expect.objectContaining({ kind: 'rule', ruleId: 'r_first_row' }),
      ]);
      expect(store.getArrayView('f_rows').rows.map((row) => row.rowKey)).toEqual(['r1', 'r2']);
      expect(traces).toEqual([]);
      const [proposal] = proposals;
      if (proposal === undefined) throw new Error('the reorder was not staged');
      expect(store.handle().applyProposal(proposal).outcome).toBe('committed');
      expect(store.getArrayView('f_rows').rows.map((row) => row.rowKey)).toEqual(['r2', 'r1']);
    },
  );

  it('does not bypass interception when a positional move cannot resolve a public row key', () => {
    const store = new FormStore(
      {
        compiled: ORDER_SCHEMA,
        initialValues: {
          f_rows: [
            { f_row_key: 'r1', f_row_value: 'one' },
            { f_row_key: 'r2', f_row_value: 'two' },
          ],
        },
        access: ROW_ACCESS.map((entry) =>
          entry.fieldId === 'f_rows' ? { ...entry, access: 'write_only' as const } : entry,
        ),
      },
      'staged',
    );
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });

    expect(() => store.arrayControls('f_rows').move(0, 1)).toThrow(/ROW_INDEX_OUT_OF_RANGE/u);
    expect(proposals).toEqual([]);
    expect(store.handle().getValues()['f_rows']).toEqual([
      { f_row_key: 'r1', f_row_value: 'one' },
      { f_row_key: 'r2', f_row_value: 'two' },
    ]);
  });

  it('clears a row refusal when an accepted container replace moves the rows', () => {
    const store = new FormStore(
      {
        compiled: ORDER_SCHEMA,
        initialValues: {
          f_rows: [
            { f_row_key: 'r1', f_row_value: 'one' },
            { f_row_key: 'r2', f_row_value: 'two' },
          ],
        },
        access: ROW_ACCESS,
      },
      'staged',
    );
    store.setValueFor('f_rows', 'r1')({ f_row_key: 'r2', f_row_value: 'duplicate' });
    expect(store.getFieldProps('f_rows', 'r1').errors).toContainEqual(
      expect.objectContaining({ kind: 'row-key', code: 'ROW_KEY_DUPLICATE' }),
    );
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });

    store.arrayControls('f_rows').replace([
      { f_row_key: 'r2', f_row_value: 'two' },
      { f_row_key: 'r1', f_row_value: 'one' },
    ]);

    expect(proposals).toHaveLength(1);
    const [proposal] = proposals;
    if (proposal === undefined) throw new Error('the reordering replace was not staged');
    expect(store.handle().applyProposal(proposal).outcome).toBe('committed');
    expect(store.getFieldProps('f_rows', 'r1').errors).not.toContainEqual(
      expect.objectContaining({ kind: 'row-key', code: 'ROW_KEY_DUPLICATE' }),
    );
  });

  it('stages an append that adds a blocker offering alternatives', () => {
    const store = new FormStore(
      {
        compiled: ROW_SCHEMA,
        initialValues: { f_rows: [{ f_row_key: 'r1', f_row_value: 'one' }] },
        access: ROW_ACCESS,
      },
      'staged',
    );
    const proposals: WriteProposal[] = [];
    const traces: PublishTrace[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });
    store.observePublishes((trace) => {
      traces.push(trace);
    });

    store.arrayControls('f_rows').append({ f_row_key: 'r2', f_row_value: 'two' });

    expect(proposals).toHaveLength(1);
    const [proposal] = proposals;
    expect(proposal?.binding).toEqual({ fieldId: 'f_rows' });
    expect(Object.isFrozen(proposal?.binding)).toBe(true);
    expect(proposal?.delta.structuralChanges).toEqual([
      { kind: 'append', fieldId: 'f_rows', rowKey: 'r2' },
    ]);
    expect(proposal?.delta.addedBlockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_one_row',
        fieldId: 'f_rows',
        messageKey: 'm.one_row',
        suggestions: [
          {
            labelKey: 'm.alt.row',
            operations: [{ kind: 'removeRow', fieldId: 'f_rows', rowKey: 'r1' }],
          },
        ],
      },
    ]);
    // The row is not in the record until the host accepts it, and nothing is announced.
    expect(store.getArrayView('f_rows').rows.map((row) => row.rowKey)).toEqual(['r1']);
    expect(traces).toEqual([]);

    if (proposal === undefined) throw new Error('the append was not staged');
    expect(store.handle().applyProposal(proposal).outcome).toBe('committed');
    expect(store.getArrayView('f_rows').rows.map((row) => row.rowKey)).toEqual(['r1', 'r2']);
  });

  it.each(['insert', 'move'] as const)(
    'clears a refused row entry when an accepted %s moves the rows it was about',
    (kind) => {
      const store = new FormStore(
        {
          compiled: ROW_SCHEMA,
          initialValues: {
            f_rows: [
              { f_row_key: 'r1', f_row_value: 'one' },
              { f_row_key: 'r2', f_row_value: 'two' },
            ],
          },
          access: ROW_ACCESS,
        },
        'staged',
      );
      // The refused container write leaves the valid rows in place and announces the bad entry.
      store.setValueFor('f_rows')([
        { f_row_key: 'same', f_row_value: 'one' },
        { f_row_key: 'same', f_row_value: 'two' },
      ]);
      expect(store.getFieldProps('f_rows').errors).toContainEqual(
        expect.objectContaining({ kind: 'row-key', code: 'ROW_KEY_DUPLICATE' }),
      );
      const proposed = store.handle().propose([
        kind === 'insert'
          ? {
              kind: 'insert',
              fieldId: 'f_rows',
              index: 1,
              value: { f_row_key: 'r3', f_row_value: 'three' },
              origin: 'user',
            }
          : { kind: 'move', fieldId: 'f_rows', rowKey: 'r1', toIndex: 1, origin: 'user' },
      ]);
      if (proposed.outcome === 'refused') throw new Error(`the ${kind} proposal was refused`);

      expect(store.handle().applyProposal(proposed).outcome).toBe('committed');

      expect(store.getFieldProps('f_rows').errors).not.toContainEqual(
        expect.objectContaining({ kind: 'row-key', code: 'ROW_KEY_DUPLICATE' }),
      );
    },
  );

  it('repaints the array channel when a staged structural write is declined', () => {
    const store = new FormStore(
      {
        compiled: ROW_SCHEMA,
        initialValues: { f_rows: [{ f_row_key: 'r1', f_row_value: 'one' }] },
        access: ROW_ACCESS,
      },
      'staged',
    );
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });
    store.getArrayView('f_rows');
    let repaints = 0;
    store.subscribeArray('f_rows', () => {
      repaints += 1;
    });

    store.arrayControls('f_rows').append({ f_row_key: 'r2', f_row_value: 'two' });
    const [proposal] = proposals;
    if (proposal === undefined) throw new Error('the append was not staged');
    store.handle().discardProposal(proposal);

    expect(repaints).toBe(1);
    expect(store.getArrayView('f_rows').rows.map((row) => row.rowKey)).toEqual(['r1']);
  });

  const ASSIGNED_SCHEMA: CompiledSchema = {
    schemaId: 'react_staged_assigned_rows_fixture',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        items: { primitive: 'string' },
      },
      { fieldId: 'f_other', primitive: 'string', control: 'text' },
    ],
    rules: [
      {
        ruleId: 'r_one_row',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_rows',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.one_row',
        expr: {
          kind: 'compare',
          op: '<=',
          args: [{ kind: 'call', op: 'len', args: [path('f_rows')] }, integer(1)],
        },
        suggests: [
          {
            labelKey: 'm.alt.row',
            operations: [{ kind: 'value', ref: { fieldId: 'f_other' }, value: string('fixed') }],
          },
        ],
      },
    ],
  };

  const openAssigned = (): FormStore =>
    new FormStore(
      {
        compiled: ASSIGNED_SCHEMA,
        initialValues: { f_rows: ['one'] },
        access: [
          { fieldId: 'f_rows', access: 'read_write' },
          { fieldId: 'f_other', access: 'read_write' },
        ],
        idFactory: seededIdFactory('assigned-staged-write'),
      },
      'staged',
    );

  it('records an accepted assigned-container write exactly like its direct control write', () => {
    const direct = openAssigned();
    direct.setValueFor('f_rows')(['one', 'two']);
    const confirmed = openAssigned();
    const proposals: WriteProposal[] = [];
    confirmed.interceptWrites((proposal) => {
      proposals.push(proposal);
    });

    confirmed.setValueFor('f_rows')(['one', 'two']);
    const [proposal] = proposals;
    if (proposal === undefined) throw new Error('the assigned replacement was not staged');
    expect(confirmed.handle().applyProposal(proposal).outcome).toBe('committed');

    expect(confirmed.handle().getValues()).toEqual(direct.handle().getValues());
    expect(direct.retainedBindings().written).toBe(2);
    expect(confirmed.retainedBindings().written).toBe(direct.retainedBindings().written);
    expect(direct.handle().getState().touchedFields).toEqual(['f_rows']);
    expect(confirmed.handle().getState().touchedFields).toEqual(
      direct.handle().getState().touchedFields,
    );
  });

  it('keeps the staged container write as provenance when a host rebuilt the proposal', () => {
    const direct = openAssigned();
    direct.setValueFor('f_rows')(['one', 'two']);
    const confirmed = openAssigned();
    const proposals: WriteProposal[] = [];
    confirmed.interceptWrites((proposal) => {
      proposals.push(proposal);
    });

    confirmed.setValueFor('f_rows')(['one', 'two']);
    const [proposal] = proposals;
    if (proposal === undefined) throw new Error('the assigned replacement was not staged');
    // The wrapper names no operations of its own: the candidate is what applying it commits, and
    // the high-level container write the session recorded while staging is what it records here.
    const rebuilt: Proposal = { ...proposal, operations: [] };
    expect(confirmed.handle().applyProposal(rebuilt).outcome).toBe('committed');

    expect(confirmed.handle().getValues()).toEqual(direct.handle().getValues());
    expect(direct.retainedBindings().written).toBe(2);
    expect(confirmed.retainedBindings().written).toBe(direct.retainedBindings().written);
    expect(confirmed.handle().getState().dirtyFields).toEqual(
      direct.handle().getState().dirtyFields,
    );
  });

  it('carries an assigned container write into a combined proposal', () => {
    const store = openAssigned();
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });
    store.setValueFor('f_rows')(['one', 'two']);
    const [pending] = proposals;
    if (pending === undefined) throw new Error('the assigned replacement was not staged');
    // The documented alternative flow derives a new candidate from the staged operations and an
    // additional write, then copies the original sequence and binding onto its public wrapper.
    const combined = store
      .handle()
      .propose([
        ...pending.operations,
        { kind: 'value', ref: { fieldId: 'f_other' }, value: 'fixed', origin: 'user' },
      ]);
    if (combined.outcome === 'refused') throw new Error('the combined proposal was refused');
    const accepted: WriteProposal = {
      outcome: combined.outcome,
      operations: combined.operations,
      candidate: combined.candidate,
      addedBlockers: combined.addedBlockers,
      get delta() {
        return combined.delta;
      },
      sequence: pending.sequence,
      binding: pending.binding,
    };

    expect(store.handle().applyProposal(accepted).outcome).toBe('committed');

    expect(store.handle().getValues()).toMatchObject({ f_rows: ['one', 'two'], f_other: 'fixed' });
    expect(new Set(store.handle().getState().touchedFields)).toEqual(
      new Set(['f_rows', 'f_other']),
    );
    expect(store.retainedBindings().written).toBe(3);
  });

  it('keeps a combined row write aligned with its lineage when inherited provenance precedes it', () => {
    const schema: CompiledSchema = {
      ...RENAME_SCHEMA,
      schemaId: 'react_combined_assigned_row_rename_fixture',
      fields: [
        ...RENAME_SCHEMA.fields,
        {
          fieldId: 'f_assigned',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'string' },
        },
      ],
      rules: [
        ...(RENAME_SCHEMA.rules ?? []),
        {
          ruleId: 'r_one_assigned',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_assigned',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.one_assigned',
          expr: {
            kind: 'compare',
            op: '<=',
            args: [{ kind: 'call', op: 'len', args: [path('f_assigned')] }, integer(1)],
          },
          suggests: [
            {
              labelKey: 'm.alt.one_assigned',
              operations: [{ kind: 'value', ref: { fieldId: 'f_qty' }, value: integer(0) }],
            },
          ],
        },
      ],
    };
    const store = new FormStore(
      {
        compiled: schema,
        initialValues: {
          f_qty: 1,
          f_rows: [{ f_row_key: 'r0', f_row_value: 'one' }],
          f_assigned: ['one'],
        },
        access: [...RENAME_ACCESS, { fieldId: 'f_assigned', access: 'read_write' }],
        idFactory: seededIdFactory('combined-row-rename'),
      },
      'staged',
    );
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });
    store.setValueFor('f_assigned')(['one', 'two']);
    const [pending] = proposals;
    if (pending === undefined) throw new Error('the assigned replacement was not staged');
    const combined = store.handle().propose([
      ...pending.operations,
      {
        kind: 'value',
        ref: { fieldId: 'f_row_key', rowKey: 'r0' },
        value: 'moved',
        origin: 'user',
      },
    ]);
    if (combined.outcome === 'refused') throw new Error('the combined proposal was refused');
    const accepted: WriteProposal = {
      outcome: combined.outcome,
      operations: combined.operations,
      candidate: combined.candidate,
      addedBlockers: combined.addedBlockers,
      get delta() {
        return combined.delta;
      },
      sequence: pending.sequence,
      binding: pending.binding,
    };

    expect(store.handle().applyProposal(accepted).outcome).toBe('committed');

    expect(store.getFieldProps('f_row_key', 'moved').value).toBe('moved');
    expect(store.handle().getState().touchedFields).toContain('f_row_key@string:moved');
    expect(store.handle().getState().touchedFields).toContain('f_assigned');
    expect(store.retainedBindings().written).toBe(3);
  });

  it('repaints the assigned container field when its staged replacement is declined', () => {
    const store = openAssigned();
    const before = store.getFieldProps('f_rows');
    let repaints = 0;
    store.subscribe('f_rows', () => {
      repaints += 1;
    });
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });

    store.setValueFor('f_rows')(['one', 'two']);
    const [proposal] = proposals;
    if (proposal === undefined) throw new Error('the assigned replacement was not staged');
    store.handle().discardProposal(proposal);

    expect(repaints).toBe(1);
    expect(store.getFieldProps('f_rows')).not.toBe(before);
    expect(store.getFieldProps('f_rows').value).toEqual(['one']);
    expect(store.handle().getState().touchedFields).toEqual([]);
  });

  it('stages a container replace that adds a blocker offering alternatives', () => {
    const store = new FormStore(
      {
        compiled: ROW_SCHEMA,
        initialValues: { f_rows: [{ f_row_key: 'r1', f_row_value: 'one' }] },
        access: ROW_ACCESS,
      },
      'staged',
    );
    const proposals: WriteProposal[] = [];
    const traces: PublishTrace[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });
    store.observePublishes((trace) => {
      traces.push(trace);
    });

    store.arrayControls('f_rows').replace([
      { f_row_key: 'r1', f_row_value: 'one' },
      { f_row_key: 'r2', f_row_value: 'two' },
    ]);

    expect(proposals).toHaveLength(1);
    // The replaced list is not in the record until the host accepts it, and nothing is announced.
    expect(store.getArrayView('f_rows').rows.map((row) => row.rowKey)).toEqual(['r1']);
    expect(traces).toEqual([]);

    const [proposal] = proposals;
    if (proposal === undefined) throw new Error('the replace was not staged');
    expect(store.handle().applyProposal(proposal).outcome).toBe('committed');
    expect(store.getArrayView('f_rows').rows.map((row) => row.rowKey)).toEqual(['r1', 'r2']);
  });

  const STAGED_TRY_CASES: readonly {
    readonly name: string;
    readonly schema: CompiledSchema;
    readonly initial: readonly WireValue[];
    readonly call: (store: FormStore) => EngineOutcome;
    readonly rowsBefore: readonly string[];
    readonly rowsAfter: readonly string[];
  }[] = [
    {
      name: 'tryAppend',
      schema: ROW_SCHEMA,
      initial: [{ f_row_key: 'r1', f_row_value: 'one' }],
      call: (store) =>
        store.arrayControls('f_rows').tryAppend({ f_row_key: 'r2', f_row_value: 'two' }),
      rowsBefore: ['r1'],
      rowsAfter: ['r1', 'r2'],
    },
    {
      name: 'tryInsert',
      schema: ROW_SCHEMA,
      initial: [{ f_row_key: 'r1', f_row_value: 'one' }],
      call: (store) =>
        store.arrayControls('f_rows').tryInsert(0, { f_row_key: 'r2', f_row_value: 'two' }),
      rowsBefore: ['r1'],
      rowsAfter: ['r2', 'r1'],
    },
    {
      name: 'tryRemove',
      schema: ORDER_SCHEMA,
      initial: [
        { f_row_key: 'r1', f_row_value: 'one' },
        { f_row_key: 'r2', f_row_value: 'two' },
      ],
      call: (store) => store.arrayControls('f_rows').tryRemove('r1'),
      rowsBefore: ['r1', 'r2'],
      rowsAfter: ['r2'],
    },
    {
      name: 'tryMove',
      schema: ORDER_SCHEMA,
      initial: [
        { f_row_key: 'r1', f_row_value: 'one' },
        { f_row_key: 'r2', f_row_value: 'two' },
      ],
      call: (store) => store.arrayControls('f_rows').tryMove(0, 1),
      rowsBefore: ['r1', 'r2'],
      rowsAfter: ['r2', 'r1'],
    },
    {
      name: 'tryMoveRow',
      schema: ORDER_SCHEMA,
      initial: [
        { f_row_key: 'r1', f_row_value: 'one' },
        { f_row_key: 'r2', f_row_value: 'two' },
      ],
      call: (store) => store.arrayControls('f_rows').tryMoveRow('r1', 1),
      rowsBefore: ['r1', 'r2'],
      rowsAfter: ['r2', 'r1'],
    },
    {
      name: 'tryReplace',
      schema: ROW_SCHEMA,
      initial: [{ f_row_key: 'r1', f_row_value: 'one' }],
      call: (store) =>
        store.arrayControls('f_rows').tryReplace([
          { f_row_key: 'r1', f_row_value: 'one' },
          { f_row_key: 'r2', f_row_value: 'two' },
        ]),
      rowsBefore: ['r1'],
      rowsAfter: ['r1', 'r2'],
    },
  ];

  it.each(STAGED_TRY_CASES)(
    'stages $name as queued and commits its side effects once through applyProposal',
    ({ schema, initial, call, rowsBefore, rowsAfter }) => {
      const store = new FormStore(
        { compiled: schema, initialValues: { f_rows: [...initial] }, access: ROW_ACCESS },
        'staged',
      );
      const proposals: WriteProposal[] = [];
      const traces: PublishTrace[] = [];
      store.interceptWrites((proposal) => {
        proposals.push(proposal);
      });
      store.observePublishes((trace) => {
        traces.push(trace);
      });

      const outcome = call(store);

      expect(outcome).toEqual({ outcome: 'queued' });
      expect(proposals).toHaveLength(1);
      expect(store.getArrayView('f_rows').rows.map((row) => row.rowKey)).toEqual(rowsBefore);
      expect(traces).toEqual([]);

      const [proposal] = proposals;
      if (proposal === undefined) throw new Error('the write was not staged');
      expect(store.handle().applyProposal(proposal).outcome).toBe('committed');
      expect(store.getArrayView('f_rows').rows.map((row) => row.rowKey)).toEqual(rowsAfter);
      expect(traces).toHaveLength(1);
    },
  );
});

/**
 * A rename previewed before it commits.
 *
 * Confirming a change set is the host's own act, so the rows it would move stay exactly where they
 * are until the host accepts it — including the per-binding facts a mounted control is holding.
 */
const RENAME_SCHEMA: CompiledSchema = {
  schemaId: 'react_staged_rename_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_row_value', primitive: 'string', control: 'text' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_qty',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_qty',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.qty',
      expr: atLeast(path('f_qty'), integer(0)),
      suggests: [
        {
          labelKey: 'm.alt.qty',
          operations: [{ kind: 'value', ref: { fieldId: 'f_qty' }, value: integer(0) }],
        },
      ],
    },
  ],
};

const RENAME_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_qty', access: 'read_write' },
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_key', access: 'read_write' },
  { fieldId: 'f_row_value', access: 'read_write' },
];

/** The batch a host previews: rename the row, and a write that makes the confirmation necessary. */
const RENAME_BATCH: readonly EngineOperation[] = [
  { kind: 'value', ref: { fieldId: 'f_row_key', rowKey: 'r0' }, value: 'moved', origin: 'user' },
  { kind: 'value', ref: { fieldId: 'f_qty' }, value: -1, origin: 'user' },
];

describe('a staged write that renames a row', () => {
  function openRenameStore(): { readonly store: FormStore; readonly proposals: WriteProposal[] } {
    const store = new FormStore(
      {
        compiled: RENAME_SCHEMA,
        initialValues: { f_qty: 1, f_rows: [{ f_row_key: 'r0', f_row_value: 'one' }] },
        access: RENAME_ACCESS,
      },
      'staged',
    );
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });
    // The row collects the facts a mounted control would give it before the host previews.
    store.setValueFor('f_row_value', 'r0')('mine');
    store.blurFor('f_row_value', 'r0')();
    return { store, proposals };
  }

  it('moves nothing while staged or after the host declines it', () => {
    const { store, proposals } = openRenameStore();
    const before = store.getArrayView('f_rows').rows;
    // Read the row and form state the way a mounted control does, so the count below measures what
    // the staged write moved rather than what this test's own reads derived.
    expect(store.getFieldProps('f_row_value', 'r0').touched).toBe(true);
    expect(store.handle().getState().pendingProposal).toBeUndefined();
    const retained = store.retainedBindings();

    store.handle().batch(RENAME_BATCH);
    expect(proposals).toHaveLength(1);
    const [proposal] = proposals;
    if (proposal === undefined) throw new Error('the rename was not staged');
    expect(store.handle().getState().pendingProposal).toEqual({
      sequence: proposal.sequence,
      binding: proposal.binding,
    });
    expect(store.getArrayView('f_rows').rows).toEqual(before);
    expect(store.getFieldProps('f_row_value', 'r0').value).toBe('mine');
    expect(store.getFieldProps('f_row_value', 'r0').touched).toBe(true);
    expect(store.retainedBindings()).toEqual(retained);

    store.handle().discardProposal(proposal);

    // Neither previewing nor declining is a commit: the row keeps its address, its identity and
    // every fact the session held for it.
    expect(store.handle().getState().pendingProposal).toBeUndefined();
    expect(store.getArrayView('f_rows').rows).toEqual(before);
    expect(store.getFieldProps('f_row_value', 'r0').value).toBe('mine');
    expect(store.getFieldProps('f_row_value', 'r0').touched).toBe(true);
    expect(store.retainedBindings()).toEqual(retained);
  });

  it('moves the row once, keeping its identity and what the user typed, when the host accepts', () => {
    const { store, proposals } = openRenameStore();
    const before = store.getArrayView('f_rows').rows[0];
    if (before === undefined) throw new Error('the row never rendered');

    store.handle().batch(RENAME_BATCH);
    const [proposal] = proposals;
    if (proposal === undefined) throw new Error('the rename was not staged');
    expect(store.handle().applyProposal(proposal).outcome).toBe('committed');

    const after = store.getArrayView('f_rows').rows[0];
    if (after === undefined) throw new Error('the row is gone');
    expect(after.rowKey).toBe('moved');
    expect(after.renderKey).toBe(before.renderKey);
    expect(store.getFieldProps('f_row_value', 'moved').value).toBe('mine');
    expect(store.getFieldProps('f_row_value', 'moved').touched).toBe(true);
    // The visit recorded before the rename is reported at the row's committed address, and the
    // address it left names nothing.
    expect(store.handle().getState().touchedFields).toContain('f_row_value@string:moved');
    expect(store.handle().getState().touchedFields).not.toContain('f_row_value@string:r0');
  });
});

describe('writes the host issues outside a control', () => {
  it('owns the binding reference it reports after the caller reuses its input', () => {
    const store = new FormStore(
      { compiled: SCHEMA, initialValues: { f_plan: 'bronze', f_cores: 0 }, access: ACCESS },
      'staged',
    );
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });
    const ref: { fieldId: string } = { fieldId: 'f_plan' };
    const operations: readonly EngineOperation[] = [
      { kind: 'value', ref, value: 'gold', origin: 'user' },
    ];

    expect(store.handle().batch(operations).outcome).toBe('queued');
    ref.fieldId = 'f_qty';

    expect(proposals[0]?.binding).toEqual({ fieldId: 'f_plan' });
    expect(proposals[0]?.operations).toEqual([
      { kind: 'value', ref: { fieldId: 'f_plan' }, value: 'gold', origin: 'user' },
    ]);
    const [proposal] = proposals;
    if (proposal === undefined) throw new Error('the write was not staged');
    expect(store.handle().applyProposal(proposal).outcome).toBe('committed');
    expect(store.handle().getValues()['f_plan']).toBe('gold');
    expect(store.handle().getState().touchedFields).toEqual(['f_plan']);
  });

  it('commits a system-origin capture instead of staging it as a user write', () => {
    const store = new FormStore(
      { compiled: SCHEMA, initialValues: { f_plan: 'bronze', f_cores: 0 }, access: ACCESS },
      'staged',
    );
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });

    const outcome = store
      .handle()
      .batch([{ kind: 'value', ref: { fieldId: 'f_plan' }, value: 'gold', origin: 'system' }]);

    expect(outcome.outcome).toBe('committed');
    expect(proposals).toEqual([]);
    expect(store.handle().getValues()['f_plan']).toBe('gold');
  });

  it('previews a mixed batch whole when one operation is a user write', () => {
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: { f_plan: 'bronze', f_cores: 0, f_qty: 2 },
        access: ACCESS,
      },
      'staged',
    );
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });

    const outcome = store.handle().batch([
      { kind: 'value', ref: { fieldId: 'f_qty' }, value: 3, origin: 'system' },
      { kind: 'value', ref: { fieldId: 'f_plan' }, value: 'gold', origin: 'user' },
    ]);

    expect(outcome.outcome).toBe('queued');
    expect(proposals).toHaveLength(1);
    expect(proposals[0]?.binding).toEqual({ fieldId: 'f_plan' });
    expect(store.handle().getValues()).toMatchObject({ f_plan: 'bronze', f_qty: 2 });
    const [proposal] = proposals;
    if (proposal === undefined) throw new Error('the mixed write was not staged');
    expect(store.handle().applyProposal(proposal).outcome).toBe('committed');
    expect(store.handle().getValues()).toMatchObject({ f_plan: 'gold', f_qty: 3 });
  });
});

/**
 * A change set that also moves a session input is still a control's edit when one operation is
 * a user write: it stages on the same condition, reports the user-written binding, and the
 * session input reaches the record only when the host commits the proposal.
 */
describe('a change set that moves a session input', () => {
  it('stages the user write and applies the session input only on commit', () => {
    const store = new FormStore(
      { compiled: SCHEMA, initialValues: { f_plan: 'bronze', f_cores: 0 }, access: ACCESS },
      'staged',
    );
    const proposals: WriteProposal[] = [];
    store.interceptWrites((proposal) => {
      proposals.push(proposal);
    });
    const pass = store.lastPass();

    // The value write adds a blocker offering alternatives, so the whole change set is staged;
    // the environment operation travels in the same candidate and is not applied either.
    const outcome = store.handle().batch([
      { kind: 'value', ref: { fieldId: 'f_plan' }, value: 'gold', origin: 'user' },
      { kind: 'env', env: { tier: 'server' } },
    ]);

    expect(outcome.outcome).toBe('queued');
    expect(proposals).toHaveLength(1);
    expect(proposals[0]?.binding).toEqual({ fieldId: 'f_plan' });
    expect(store.handle().getValues()['f_plan']).toBe('bronze');
    // No pass ran, so neither the value nor the environment is in committed state.
    expect(store.lastPass()).toBe(pass);

    const [proposal] = proposals;
    if (proposal === undefined) throw new Error('the mixed write was not staged');
    expect(store.handle().applyProposal(proposal).outcome).toBe('committed');
    expect(store.handle().getValues()['f_plan']).toBe('gold');
    expect(store.lastPass()).not.toBe(pass);
  });
});

describe('the interceptor lifecycle', () => {
  it('uses the latest callback and commits directly after the prop is removed', () => {
    const log: Log = {
      proposals: [],
      traces: [],
      fields: new Map(),
      handles: new Map(),
      renders: new Map(),
    };
    const first: WriteProposal[] = [];
    const second: WriteProposal[] = [];
    const page = (onWriteProposed?: (proposal: WriteProposal) => void): ReactElement => (
      <FormProvider
        compiled={SCHEMA}
        initialValues={{ f_plan: 'bronze', f_cores: 0 }}
        access={ACCESS}
        {...(onWriteProposed === undefined ? {} : { onWriteProposed })}
      >
        <PlanControl log={log} />
      </FormProvider>
    );
    const view = render(
      page((proposal) => {
        first.push(proposal);
      }),
    );
    fireEvent.change(planInput(), { target: { value: 'gold' } });
    expect(first).toHaveLength(1);

    view.rerender(
      page((proposal) => {
        second.push(proposal);
      }),
    );
    fireEvent.change(planInput(), { target: { value: 'silver' } });
    expect(second).toHaveLength(1);
    expect(first).toHaveLength(1);

    view.rerender(page());
    fireEvent.change(planInput(), { target: { value: 'gold' } });
    expect(handleOf(log).getValues()['f_plan']).toBe('gold');
    expect(second).toHaveLength(1);
  });
});

describe('a write from the first descendant layout effect', () => {
  it('is intercepted before it can commit', () => {
    const log: Log = {
      proposals: [],
      traces: [],
      fields: new Map(),
      handles: new Map(),
      renders: new Map(),
    };
    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{ f_plan: 'bronze', f_cores: 0 }}
        access={ACCESS}
        onWriteProposed={(proposal) => {
          log.proposals.push(proposal);
        }}
      >
        <FirstLayoutWrite log={log} />
      </FormProvider>,
    );

    expect(log.proposals).toHaveLength(1);
    expect(handleOf(log).getValues()['f_plan']).toBe('bronze');
  });
});
